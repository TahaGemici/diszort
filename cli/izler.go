package main

import (
	"cmp"
	"math/rand"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/TahaGemici/diszort/cli/ses"
	"github.com/pion/rtcp"
	"github.com/pion/rtp"
	"github.com/pion/rtp/codecs"
	"github.com/pion/webrtc/v4"
)

// Giden izler: ses motorunun ve ekran kodlayıcısının çıkardıklarını eşlerin bağlantılarına yazar. Her eşin izi
// kendi SSRC'sini, sıra numarasını ve zaman damgasını taşır.

// izListesi: kanaldakilere giden izler. Motorlar kendi goroutine'lerinden okur; değişince yenisi konur.
type izListesi struct {
	mik, pay []*sesIzi
	goruntu  []*goruntuIzi // yalnızca ekranımı izleyenlere
}

func (u *Uygulama) izleriKaydet() {
	yeni := &izListesi{}
	goster := u.yayin.ekran != nil && !u.yayin.ekransiz
	for _, es := range u.esler {
		if es.mikIz == nil {
			continue
		}
		yeni.mik = append(yeni.mik, es.mikIz)
		if u.yayin.ses {
			yeni.pay = append(yeni.pay, es.payIz)
		}
		if goster && es.izliyor && es.bagli() {
			yeni.goruntu = append(yeni.goruntu, es.goruntuIz)
		}
	}
	if eski := u.izler.Swap(yeni); len(yeni.goruntu) > len(eski.goruntu) {
		u.anahtarKareIste()
	}
}

// anahtarKareIste: sıradaki kare tek başına çözülebilsin (yeni izleyen, kayıp).
func (u *Uygulama) anahtarKareIste() {
	if u.yayin.ekran != nil {
		u.yayin.ekran.AnahtarKare()
	}
}

func (u *Uygulama) motorlariBagla() {
	yaz := func(izler []*sesIzi, veri []byte, sure int, basla bool) {
		for _, iz := range izler {
			iz.gonder(veri, sure, basla)
		}
	}
	u.motor.MikPaketi = func(veri []byte, sure int, basla bool) { yaz(u.izler.Load().mik, veri, sure, basla) }
	u.motor.PaylasimPaketi = func(veri []byte, sure int, basla bool) { yaz(u.izler.Load().pay, veri, sure, basla) }
}

// ---------------------------------------------------------------- sayaç

// gidenSayac: bir izin gönderdiği paketler ve alıcının bildirdiği kayıp.
type gidenSayac struct {
	gonderilen, kayip atomic.Int64
	oran              atomic.Uint32 // son raporda (‰)
}

func (g *gidenSayac) rapor(r rtcp.ReceptionReport) {
	g.kayip.Store(int64(int32(r.TotalLost<<8) >> 8)) // 24 bit, işaretli: yinelenen paket eksiye düşürür
	g.oran.Store(uint32(r.FractionLost) * 1000 / 256)
}

func (g *gidenSayac) paketler() paketler {
	k := g.kayip.Load()
	return paketler{alinan: g.gonderilen.Load() - k, kayip: k}
}

// ---------------------------------------------------------------- ses

// sesIzi: Opus (karşı taraf da istiyorsa RED) gönderen iz.
type sesIzi struct {
	gidenSayac
	tur      string
	mu       sync.Mutex
	hedef    webrtc.TrackLocalWriter
	ssrc     uint32
	opusPT   uint8
	redPT    uint8 // 0: RED'siz
	seq      uint16
	ts       uint32
	sonZaman time.Time
	sonSure  uint32
	onceki   []byte // bir önceki çerçeve (RED'in yedeği); nil: yok
}

func yeniSesIzi(tur string) *sesIzi {
	return &sesIzi{tur: tur, seq: uint16(rand.Uint32()), ts: rand.Uint32()}
}

func (s *sesIzi) ID() string                { return s.tur }
func (s *sesIzi) RID() string               { return "" }
func (s *sesIzi) StreamID() string          { return "diszort-" + s.tur }
func (s *sesIzi) Kind() webrtc.RTPCodecType { return webrtc.RTPCodecTypeAudio }

func (s *sesIzi) Bind(c webrtc.TrackLocalContext) (webrtc.RTPCodecParameters, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.hedef, s.ssrc = c.WriteStream(), uint32(c.SSRC())
	s.opusPT, _ = yukTurleri(c.CodecParameters())
	for _, k := range c.CodecParameters() {
		if uint8(k.PayloadType) == s.opusPT {
			return k, nil
		}
	}
	return webrtc.RTPCodecParameters{}, webrtc.ErrUnsupportedCodec
}

func (s *sesIzi) Unbind(webrtc.TrackLocalContext) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.hedef = nil
	return nil
}

// yukTurleri: anlaşılan Opus ve RED'in yük türleri (0: yok).
func yukTurleri(kodekler []webrtc.RTPCodecParameters) (opus, red uint8) {
	for _, k := range kodekler {
		switch strings.ToLower(k.MimeType) {
		case "audio/opus":
			opus = cmp.Or(opus, uint8(k.PayloadType))
		case "audio/red":
			red = cmp.Or(red, uint8(k.PayloadType))
		}
	}
	return opus, red
}

// anlasilan: anlaşmadan sonra (karşı taraf RED'i bırakmış ya da eklemiş olabilir) ve ayar değişince. red: karşı
// taraf da istiyorsa yedekli gönderilsin.
func (s *sesIzi) anlasilan(kodekler []webrtc.RTPCodecParameters, red bool) {
	opus, redPT := yukTurleri(kodekler)
	if !red {
		redPT = 0
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.opusPT, s.redPT = cmp.Or(opus, s.opusPT), redPT
}

func (s *sesIzi) redGidiyor() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.redPT != 0
}

// gonder: bir Opus çerçevesi (sure: örnek). basla: sessizlikten sonraki ilk çerçeve: damga geçen süre kadar
// ilerler, RTP'nin işaret biti konur.
func (s *sesIzi) gonder(cerceve []byte, sure int, basla bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.hedef == nil {
		return
	}
	simdi := time.Now()
	adim := s.sonSure
	if ara := simdi.Sub(s.sonZaman); !s.sonZaman.IsZero() && (basla || ara > 200*time.Millisecond) {
		basla = true
		adim = max(adim, uint32(ara.Seconds()*48000)/960*960)
		s.onceki = nil
	}
	s.ts += adim
	s.sonZaman, s.sonSure = simdi, uint32(sure)
	pt, yuk := s.opusPT, cerceve
	if s.redPT != 0 {
		pt, yuk = s.redPT, ses.RedKur(s.opusPT, cerceve, s.onceki, adim)
	}
	s.onceki = cerceve
	s.seq++
	if _, err := s.hedef.WriteRTP(&rtp.Header{Version: 2, Marker: basla, PayloadType: pt, SequenceNumber: s.seq, Timestamp: s.ts, SSRC: s.ssrc}, yuk); err == nil {
		s.gonderilen.Add(1)
	}
}

// ---------------------------------------------------------------- görüntü

// goruntuIzi: ekran karelerini (VP8) RTP paketlerine bölüp gönderen iz. Damga karenin yakalandığı andır: kare
// atlanınca ya da yakalama duraklayınca (kimse izlemiyor, ekran gizli) da gerçek zamanla ilerler. Kare başına
// sabit süre eklense geride kalır; izleyen gecikmeyi büyütür, sesle görüntü ayrılır.
type goruntuIzi struct {
	*webrtc.TrackLocalStaticRTP
	gidenSayac
	mu  sync.Mutex
	bol codecs.VP8Payloader
	seq uint16
	bas uint32 // ilk karenin damgası (rastgele)
}

func yeniGoruntuIzi() *goruntuIzi {
	iz, _ := webrtc.NewTrackLocalStaticRTP(webrtc.RTPCodecCapability{MimeType: webrtc.MimeTypeVP8, ClockRate: 90000}, "goruntu", "diszort-goruntu")
	return &goruntuIzi{TrackLocalStaticRTP: iz, bol: codecs.VP8Payloader{EnablePictureID: true}, seq: uint16(rand.Uint32()), bas: rand.Uint32()}
}

func (g *goruntuIzi) gonder(kare []byte, an time.Duration) {
	g.mu.Lock()
	defer g.mu.Unlock()
	parcalar := g.bol.Payload(1200-12, kare)
	for i, p := range parcalar {
		g.seq++
		if g.WriteRTP(&rtp.Packet{Header: rtp.Header{Version: 2, Marker: i == len(parcalar)-1, SequenceNumber: g.seq, Timestamp: g.bas + uint32(an*90/time.Millisecond)}, Payload: p}) == nil {
			g.gonderilen.Add(1)
		}
	}
}

// goruntuGonder: kodlanmış kareyi izleyenlere gönder (ekran goroutine'inden). an: paylaşımın başından beri geçen.
func (u *Uygulama) goruntuGonder(kare []byte, an time.Duration) {
	for _, iz := range u.izler.Load().goruntu {
		iz.gonder(kare, an)
	}
}

func (u *Uygulama) goruntuIzleyenVar() bool { return len(u.izler.Load().goruntu) > 0 }
