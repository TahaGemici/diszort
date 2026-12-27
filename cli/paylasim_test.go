package main

import (
	"strings"
	"testing"
	"time"

	"github.com/TahaGemici/diszort/cli/ekran"
	"github.com/TahaGemici/diszort/cli/ekran/deneme"
	"github.com/pion/interceptor"
	"github.com/pion/rtp"
	"github.com/pion/webrtc/v4"
)

// Ekran açılırken (masaüstünün seçim penceresi beklenirken) paylaşım bitirilir ya da kanaldan çıkılırsa
// sonradan seçilen ekran paylaşılmaz.
func TestAcilanEkrandanVazgecilir(t *testing.T) {
	deneme.Ekran(t)
	t.Setenv("PULSE_SERVER", "unix:/olmayan")
	asil := ekranBaslat
	defer func() { ekranBaslat = asil }()
	for _, komut := range []string{"/paylaş dur", "/paylaş dur ekran", "/ayrıl", ""} {
		sec := make(chan struct{})
		acilan := make(chan *ekran.Paylasim, 1)
		ekranBaslat = func(s ekran.Secim) (*ekran.Paylasim, error) {
			<-sec
			p, err := asil(s)
			acilan <- p
			return p, err
		}
		u := denemeUygulamasi(t)
		gidenler := gidenleriTut(u)
		u.sesKanal = "s1"
		u.satirGeldi("/paylaş ekran")
		if komut != "" {
			u.satirGeldi(komut)
		}
		close(sec)
		p := <-acilan
		if p == nil {
			t.Fatalf("ekran açılamadı: %s", u.ekran.bildirim)
		}
		if komut == "" { // vazgeçilmedi
			donene(t, u, "ekran paylaşılıyor", func() bool { return u.yayin.ekran == p })
			u.sesKapat(true)
		}
		donene(t, u, komut+": açılan ekran bırakıldı", func() bool {
			select {
			case <-p.Bitti:
				return true
			default:
				return false
			}
		})
		islet(u)
		if komut != "" {
			for _, m := range turleri(gidenler(), "yayin") {
				if m["yayin"] != nil {
					t.Errorf("%s: paylaşım duyuruldu: %v", komut, m)
				}
			}
		}
		if u.yayin.ekran != nil || u.yayin.ekranAc != nil {
			t.Errorf("%s: paylaşım sürüyor", komut)
		}
	}
}

// Ekranımı izlemeyi kapatan, ses paylaşımı sürerken ekran kapatılıp açılınca da izlemez (görüntü ona da
// gidiyordu); paylaşım tümüyle bitince bir sonraki yine herkese gider.
func TestIzlemeyenIzlemezKalir(t *testing.T) {
	deneme.Ekran(t)
	u, _ := seslide(t, "zeynep")
	es := u.esler["zeynep"]
	ekranAc := func() {
		t.Helper()
		u.satirGeldi("/paylaş ekran")
		donene(t, u, "ekran paylaşılıyor", func() bool { return u.yayin.ekran != nil })
	}
	u.satirGeldi("/paylaş ses")
	ekranAc()
	gelsin(t, u, `{"type":"izle","from":"zeynep","izle":false}`)
	u.satirGeldi("/paylaş dur ekran")
	if s := komutlarda(u); es.izliyor || !strings.Contains(s, "ses paylaşımı sürüyor") {
		t.Fatalf("ses sürerken: izliyor %v, %q", es.izliyor, s)
	}
	ekranAc()
	if es.izliyor {
		t.Fatal("ekran yeniden açılınca izlemeyene de gidiyor")
	}
	u.satirGeldi("/paylaş dur")
	if s := komutlarda(u); !es.izliyor || u.yayinVar() || !strings.Contains(s, "Paylaşım bitti.") {
		t.Fatalf("paylaşım bitince: izliyor %v, %q", es.izliyor, s)
	}
}

// Ekran gizliyken ses paylaşımı bitince ekranınki de biter (kimseye bir şey gitmeyen paylaşım kalmaz).
func TestGizliEkranSesleBiter(t *testing.T) {
	deneme.Ekran(t)
	u, gidenler := seslide(t)
	u.satirGeldi("/paylaş ses")
	u.satirGeldi("/paylaş ekran")
	donene(t, u, "ekran paylaşılıyor", func() bool { return u.yayin.ekran != nil })
	u.satirGeldi("/paylaş gizle")
	u.satirGeldi("/paylaş dur ses")
	if g := turleri(gidenler(), "yayin"); u.yayinVar() || g[len(g)-1]["yayin"] != nil {
		t.Fatalf("paylaşım sürüyor: %v", g)
	}
}

// sahteBaglam: izin yazdığı paketleri tutan bir "bağlantı".
type sahteBaglam struct {
	webrtc.TrackLocalContext
	paketler []rtp.Header
}

func (b *sahteBaglam) CodecParameters() []webrtc.RTPCodecParameters {
	return []webrtc.RTPCodecParameters{{RTPCodecCapability: webrtc.RTPCodecCapability{MimeType: webrtc.MimeTypeVP8, ClockRate: 90000}, PayloadType: 96}}
}
func (b *sahteBaglam) HeaderExtensions() []webrtc.RTPHeaderExtensionParameter { return nil }
func (b *sahteBaglam) SSRC() webrtc.SSRC                                      { return 1 }
func (b *sahteBaglam) SSRCRetransmission() webrtc.SSRC                        { return 0 }
func (b *sahteBaglam) SSRCForwardErrorCorrection() webrtc.SSRC                { return 0 }
func (b *sahteBaglam) WriteStream() webrtc.TrackLocalWriter                   { return b }
func (b *sahteBaglam) ID() string                                             { return "b" }
func (b *sahteBaglam) RTCPReader() interceptor.RTCPReader                     { return nil }
func (b *sahteBaglam) WriteRTP(h *rtp.Header, yuk []byte) (int, error) {
	b.paketler = append(b.paketler, *h)
	return len(yuk), nil
}
func (b *sahteBaglam) Write([]byte) (int, error) { return 0, nil }

// Ekran karesinin RTP damgası yakalandığı andır: kare atlanınca ya da yakalama duraklayınca (kimse
// izlemiyor, ekran gizli) damga geride kalmaz; bir karenin paketleri aynı damgayı taşır.
func TestGoruntuDamgasi(t *testing.T) {
	iz := yeniGoruntuIzi()
	b := &sahteBaglam{}
	if _, err := iz.Bind(b); err != nil {
		t.Fatal(err)
	}
	for _, an := range []time.Duration{0, 33 * time.Millisecond, 200 * time.Millisecond, 10 * time.Second} {
		iz.gonder(make([]byte, 3000), an)
	}
	if len(b.paketler) != 12 {
		t.Fatalf("%d paket", len(b.paketler))
	}
	bas := b.paketler[0]
	for i, p := range b.paketler {
		beklenen := []uint32{0, 2970, 18000, 900000}[i/3]
		if d := p.Timestamp - bas.Timestamp; d != beklenen {
			t.Errorf("%d. paket: damga +%d, beklenen +%d", i, d, beklenen)
		}
		if p.SequenceNumber != bas.SequenceNumber+uint16(i) || p.Marker != (i%3 == 2) || p.PayloadType != 96 || p.SSRC != 1 {
			t.Errorf("%d. paket: %+v", i, p)
		}
	}
}
