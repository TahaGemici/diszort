package main

import (
	"encoding/json"
	"errors"
	"slices"
	"sync/atomic"
	"time"
	"unicode/utf16"

	"github.com/TahaGemici/diszort/cli/ses"
	"github.com/pion/interceptor"
	"github.com/pion/logging"
	"github.com/pion/rtcp"
	"github.com/pion/webrtc/v4"
)

// Kanaldaki herkesle ayrı bir bağlantı kurulur (mesh); işleyişi web'dekiyle aynıdır (web/sesli.js, eşler). Her
// çiftte teklifi adı büyük olan verir. Bağlantıda hep aynı sırayla üç kanal vardır: mikrofon, paylaşılan ses, ekran.

type bekleyenAday struct {
	oturum string
	aday   webrtc.ICECandidateInit
}

type Es struct {
	ad        string
	teklifci  bool
	pc        *webrtc.PeerConnection
	durum     webrtc.PeerConnectionState
	oturum    string         // bağlantının kimliği (teklif eden üretir): eskisine ait yanıt ve adaylar ayıklanır
	adaylar   []bekleyenAday // uzak açıklamayı bekleyen ICE adayları
	sonTeklif string         // yanıtlanan son teklif

	mikIz, payIz         *sesIzi // gönderdiklerim (nil: kanallar henüz kurulmadı)
	goruntuIz            *goruntuIzi
	trMik, trPay         *webrtc.RTPTransceiver
	mikKaynak, payKaynak *ses.Kaynak   // çaldıklarım: konuşması, paylaştığı ses
	izliyor              bool          // ekranımı izliyor
	remb                 atomic.Uint64 // ona giden görüntü için bant tahmini (bit/sn)

	bekleniyor   time.Time // kanalda görünmüyor, dönmesi bekleniyor (ne zamandır)
	olusturma    time.Time
	teklifZamani time.Time
	turnYenile   bool // TURN yeniden başladı: dönünce ICE yenilenir

	// Onarım (bkz. kurtarmaTuru): sorun ne zaman başladı, kaçıncı deneme.
	sorunBasi   time.Time
	kurtarma    int
	sonKurtarma time.Time
	sonYenile   time.Time

	// Ölçümler
	yol    string    // "P2P", "TURN" ya da "" (ölçülmedi)
	ms     float64   // gidiş-dönüş süresi
	toplam esToplami // bkz. debug.go
}

// esAl: kişi kanalda (yoksa eklenir); dönmesi bekleniyorduysa döndü.
func (u *Uygulama) esAl(ad string) *Es {
	es := u.esler[ad]
	if es == nil {
		es = &Es{ad: ad, teklifci: adBuyukMu(u.ben, ad), olusturma: time.Now(), izliyor: true}
		u.esler[ad] = es
	}
	es.bekleniyor = time.Time{}
	return es
}

// adBuyukMu: JavaScript'in dize karşılaştırması (UTF-16): web'le aynı sıra.
func adBuyukMu(a, b string) bool {
	return slices.Compare(utf16.Encode([]rune(a)), utf16.Encode([]rune(b))) > 0
}

func (es *Es) bagli() bool { return es.durum == webrtc.PeerConnectionStateConnected }

// ---------------------------------------------------------------- bağlantı

func webrtcAPI() (*webrtc.API, error) {
	me, ir := &webrtc.MediaEngine{}, &interceptor.Registry{}
	kodek := func(tur webrtc.RTPCodecType, no webrtc.PayloadType, k webrtc.RTPCodecCapability) error {
		return me.RegisterCodec(webrtc.RTPCodecParameters{RTPCodecCapability: k, PayloadType: no}, tur)
	}
	err := errors.Join(
		kodek(webrtc.RTPCodecTypeAudio, 111, webrtc.RTPCodecCapability{MimeType: webrtc.MimeTypeOpus, ClockRate: 48000, Channels: 2, SDPFmtpLine: "minptime=10;useinbandfec=1;stereo=1;sprop-stereo=1"}),
		kodek(webrtc.RTPCodecTypeAudio, 63, webrtc.RTPCodecCapability{MimeType: "audio/red", ClockRate: 48000, Channels: 2, SDPFmtpLine: "111/111"}),
		kodek(webrtc.RTPCodecTypeVideo, 96, webrtc.RTPCodecCapability{MimeType: webrtc.MimeTypeVP8, ClockRate: 90000, RTCPFeedback: []webrtc.RTCPFeedback{{Type: "goog-remb"}, {Type: "ccm", Parameter: "fir"}, {Type: "nack"}, {Type: "nack", Parameter: "pli"}}}),
		webrtc.ConfigureNack(me, ir),
		webrtc.ConfigureRTCPReports(ir),
		webrtc.ConfigureStatsInterceptor(ir),
	)
	return webrtc.NewAPI(webrtc.WithMediaEngine(me), webrtc.WithInterceptorRegistry(ir), webrtc.WithSettingEngine(ayarMotoru())), err
}

// ayarMotoru: ICE süreleri; kütüphanenin uyarıları terminale değil günlüğe.
func ayarMotoru() webrtc.SettingEngine {
	var se webrtc.SettingEngine
	se.SetICETimeouts(5*time.Second, 25*time.Second, 2*time.Second)
	f := logging.NewDefaultLoggerFactory()
	f.Writer, f.DefaultLogLevel = gunlukYazici{}, logging.LogLevelWarn
	se.LoggerFactory = f
	return se
}

func (u *Uygulama) pcAyari() webrtc.Configuration {
	return webrtc.Configuration{ICEServers: u.ice, BundlePolicy: webrtc.BundlePolicyMaxBundle, RTCPMuxPolicy: webrtc.RTCPMuxPolicyRequire}
}

// bastanKur (teklif eden): bağlantıyı (yeniden) kur ve teklif ver.
func (u *Uygulama) bastanKur(es *Es) {
	err := u.pcKur(es, rastgeleKimlik(12))
	if err == nil {
		err = u.kanallariKur(es)
	}
	if err != nil {
		u.gunluk("bağlantı kurulamadı: " + err.Error())
		return
	}
	u.teklifVer(es, false)
}

func (u *Uygulama) pcKur(es *Es, oturum string) error {
	u.pcKapat(es)
	es.oturum, es.sonTeklif = oturum, ""
	es.olusturma, es.sorunBasi = time.Now(), time.Now()
	api, err := webrtcAPI()
	if err != nil {
		return err
	}
	pc, err := api.NewPeerConnection(u.pcAyari())
	if err != nil {
		return err
	}
	es.pc = pc
	// Kütüphane kendi goroutine'lerinden çağırır; bu arada kapatılan bağlantınınkiler atlanır.
	olay := func(f func()) {
		u.calistir(func() {
			if es.pc == pc {
				f()
			}
		})
	}
	pc.OnICECandidate(func(c *webrtc.ICECandidate) {
		if c != nil {
			olay(func() { u.gonder(map[string]any{"type": "ice", "to": es.ad, "ice": c.ToJSON(), "oturum": oturum}) })
		}
	})
	pc.OnTrack(func(tr *webrtc.TrackRemote, r *webrtc.RTPReceiver) { olay(func() { u.izGeldi(es, tr, r) }) })
	pc.OnConnectionStateChange(func(d webrtc.PeerConnectionState) {
		olay(func() {
			es.durum = d
			u.esDurumDegisti(es)
		})
	})
	return nil
}

// kanallariKur: izlerimizi üç kanala bağla. Kanallar yanıtlayanda teklifle açılmıştır; iz bağlanmadan yanıt
// verilse karşı taraf "yalnızca alır" anlar, ses tek yöne düşerdi.
func (u *Uygulama) kanallariKur(es *Es) error {
	mik, pay, goruntu := yeniSesIzi("mik"), yeniSesIzi("pay"), yeniGoruntuIzi()
	for _, iz := range []webrtc.TrackLocal{mik, pay, goruntu} {
		if _, err := es.pc.AddTrack(iz); err != nil {
			return err
		}
	}
	tr := es.pc.GetTransceivers()
	es.trMik, es.trPay = tr[0], tr[1]
	es.mikIz, es.payIz, es.goruntuIz = mik, pay, goruntu
	for i, sayac := range []*gidenSayac{&mik.gidenSayac, &pay.gidenSayac, &goruntu.gidenSayac} {
		go u.rtcpOku(es, tr[i].Sender(), sayac)
	}
	u.izleriKaydet()
	return nil
}

func (u *Uygulama) pcKapat(es *Es) {
	if es.pc != nil {
		go es.pc.Close()
	}
	for _, k := range []*ses.Kaynak{es.mikKaynak, es.payKaynak} {
		if k != nil {
			u.motor.KaynakCikar(k)
		}
	}
	es.pc, es.durum, es.yol = nil, webrtc.PeerConnectionStateNew, ""
	es.trMik, es.trPay = nil, nil
	es.mikIz, es.payIz, es.goruntuIz = nil, nil, nil
	es.mikKaynak, es.payKaynak = nil, nil
	es.toplam.sayaclar = nil
	u.izleriKaydet()
}

// rtcpOku: karşı tarafın bildirdikleri (okunmazsa yeniden gönderim de işlemez): paket kaybı; görüntüde anahtar
// kare isteği ve bant tahmini.
func (u *Uygulama) rtcpOku(es *Es, s *webrtc.RTPSender, sayac *gidenSayac) {
	ssrc := uint32(s.GetParameters().Encodings[0].SSRC)
	for {
		paketler, _, err := s.ReadRTCP()
		if err != nil {
			return
		}
		for _, p := range paketler {
			var raporlar []rtcp.ReceptionReport
			switch p := p.(type) {
			case *rtcp.PictureLossIndication, *rtcp.FullIntraRequest:
				u.calistir(u.anahtarKareIste)
			case *rtcp.ReceiverEstimatedMaximumBitrate:
				es.remb.Store(uint64(p.Bitrate))
			case *rtcp.ReceiverReport:
				raporlar = p.Reports
			case *rtcp.SenderReport:
				raporlar = p.Reports
			}
			for _, r := range raporlar {
				if r.SSRC == ssrc { // aynı pakette öbür kanalların raporları da olur
					sayac.rapor(r)
				}
			}
		}
	}
}

// izGeldi: eşten gelen iz. Ses çalınır; görüntü burada gösterilmez, okunup atılır.
func (u *Uygulama) izGeldi(es *Es, tr *webrtc.TrackRemote, r *webrtc.RTPReceiver) {
	if tr.Kind() == webrtc.RTPCodecTypeVideo {
		go func() {
			for err := error(nil); err == nil; {
				_, _, err = tr.ReadRTP()
			}
		}()
		return
	}
	uzak, err := ses.YeniUzakSes()
	if err != nil {
		u.gunluk("gelen ses çözülemiyor: " + err.Error())
		return
	}
	k := &ses.Kaynak{Ses: uzak}
	if r == es.trPay.Receiver() {
		es.payKaynak = k
	} else {
		es.mikKaynak = k
	}
	u.esSesUygula(es)
	u.motor.KaynakEkle(k)
	opusPT, redPT := yukTurleri(r.GetParameters().Codecs)
	go func() {
		for {
			p, _, err := tr.ReadRTP()
			if err != nil {
				u.motor.KaynakCikar(k)
				uzak.Kapat()
				return
			}
			uzak.PaketGeldi(p.Timestamp, p.Payload, redPT != 0 && p.PayloadType == redPT, opusPT)
		}
	}()
}

// esSesUygula: kişinin ses seviyesi ve susturması (yalnızca bende).
func (u *Uygulama) esSesUygula(es *Es) {
	k := u.ayar.kisi(es.ad)
	uygula := func(kaynak *ses.Kaynak, seviye int, sustur bool) {
		if sustur {
			seviye = 0
		}
		if kaynak != nil {
			kaynak.Kazanc(float64(seviye) / 100)
		}
	}
	uygula(es.mikKaynak, k.Seviye, k.Sustur)
	uygula(es.payKaynak, k.YayinSeviye, k.YayinSustur)
}

// redleriAyarla: bu eşe yedekli (RED) gönderilsin mi: ayar ve karşının istediği.
func (u *Uygulama) redleriAyarla(es *Es) {
	if es.mikIz == nil {
		return
	}
	s := u.ayar.Ses
	es.mikIz.anlasilan(es.trMik.Sender().GetParameters().Codecs, s.MikRed)
	es.payIz.anlasilan(es.trPay.Sender().GetParameters().Codecs, s.YayinRed && s.YayinSes <= redSiganHiz)
}

// ---------------------------------------------------------------- anlaşma

func (u *Uygulama) aciklamaGonder(es *Es) {
	u.gonder(map[string]any{"type": "sdp", "to": es.ad, "sdp": es.pc.LocalDescription(), "oturum": es.oturum})
}

func (u *Uygulama) teklifVer(es *Es, iceYenile bool) {
	if es.pc.SignalingState() != webrtc.SignalingStateStable {
		return
	}
	teklif, err := es.pc.CreateOffer(&webrtc.OfferOptions{ICERestart: iceYenile})
	if err == nil {
		err = es.pc.SetLocalDescription(teklif)
	}
	if err != nil {
		u.taniGonder(map[string]any{"olay": "teklif-hata", "es": es.ad, "metin": kisalt(err.Error(), 200)})
		return
	}
	es.teklifZamani = time.Now()
	u.aciklamaGonder(es)
}

func (u *Uygulama) sdpGeldi(ad string, sdp *webrtc.SessionDescription, oturum string) {
	if u.sesKanal == "" || sdp == nil {
		return
	}
	es := u.esAl(ad)
	uygula, tur := u.teklifiYanitla, webrtc.SDPTypeOffer
	if es.teklifci {
		uygula, tur = u.yanitiUygula, webrtc.SDPTypeAnswer
	}
	if sdp.Type != tur {
		return // yön değişmeden önce yola çıkmış (bkz. seslideAdDegisti)
	}
	if err := uygula(es, sdp.SDP, oturum); err != nil {
		u.taniGonder(map[string]any{"olay": "sdp-hata", "es": ad, "tur": sdp.Type.String(), "metin": kisalt(err.Error(), 200)})
	}
}

func (u *Uygulama) teklifiYanitla(es *Es, sdp, oturum string) error {
	if es.pc == nil || es.oturum != oturum || es.pc.SignalingState() != webrtc.SignalingStateStable {
		if err := u.pcKur(es, oturum); err != nil {
			return err
		}
	}
	if es.sonTeklif == sdp { // yinelendi: yanıtımız kaybolmuş
		u.aciklamaGonder(es)
		return nil
	}
	if err := es.pc.SetRemoteDescription(webrtc.SessionDescription{Type: webrtc.SDPTypeOffer, SDP: sdp}); err != nil {
		return err
	}
	es.adaylariUygula()
	if es.mikIz == nil {
		if err := u.kanallariKur(es); err != nil {
			return err
		}
	}
	yanit, err := es.pc.CreateAnswer(nil)
	if err == nil {
		err = es.pc.SetLocalDescription(yanit)
	}
	if err != nil {
		return err
	}
	es.sonTeklif = sdp
	u.aciklamaGonder(es)
	u.redleriAyarla(es)
	return nil
}

func (u *Uygulama) yanitiUygula(es *Es, sdp, oturum string) error {
	if es.pc == nil || es.oturum != oturum || es.pc.SignalingState() != webrtc.SignalingStateHaveLocalOffer {
		return nil
	}
	if err := es.pc.SetRemoteDescription(webrtc.SessionDescription{Type: webrtc.SDPTypeAnswer, SDP: sdp}); err != nil {
		u.bastanKur(es) // ör. karşı taraf bağlantısını sıfırdan kurmuş
		return err
	}
	es.adaylariUygula()
	u.redleriAyarla(es)
	return nil
}

func (u *Uygulama) iceGeldi(ad string, ham json.RawMessage, oturum string) {
	var aday webrtc.ICECandidateInit
	es := u.esler[ad]
	if es == nil || json.Unmarshal(ham, &aday) != nil {
		return
	}
	es.adaylar = append(es.adaylar[max(0, len(es.adaylar)-200):], bekleyenAday{oturum, aday})
	es.adaylariUygula()
}

// adaylariUygula: uzak açıklamadan önce gelen adaylar onu, yeni oturumunkiler yeni teklifi bekler.
func (es *Es) adaylariUygula() {
	if es.pc == nil || es.pc.RemoteDescription() == nil {
		return
	}
	es.adaylar = slices.DeleteFunc(es.adaylar, func(a bekleyenAday) bool {
		if a.oturum != es.oturum {
			return false
		}
		es.pc.AddICECandidate(a.aday)
		return true
	})
}

// ---------------------------------------------------------------- onarım

// onar: teklif eden kendisi onarır: önce ICE'yi yeniler (yeni adaylar; DTLS korunur), iki kez olmazsa baştan
// kurar. Yanıtlayan ondan ister.
func (u *Uygulama) onar(es *Es) {
	es.sonKurtarma = time.Now()
	es.kurtarma++
	switch {
	case !es.teklifci:
		u.yenileIste(es)
	case es.kurtarma <= 2 && es.pc.RemoteDescription() != nil && es.pc.SignalingState() == webrtc.SignalingStateStable:
		u.iceYenile(es)
	default:
		u.bastanKur(es)
	}
}

func (u *Uygulama) iceYenile(es *Es) {
	u.taniGonder(map[string]any{"olay": "ice-yenile", "es": es.ad, "deneme": es.kurtarma})
	u.teklifVer(es, true)
}

func (u *Uygulama) yenileIste(es *Es) {
	es.sonYenile = time.Now()
	u.gonder(map[string]any{"type": "yenile", "to": es.ad, "oturum": es.oturum})
}

// yenileGeldi: yanıtlayanın isteği. tam: baştan kurulsun. teklif: yalnızca yeni teklif (ses kalitesini değiştirdi).
func (u *Uygulama) yenileGeldi(ad, oturum string, tam, teklif bool) {
	if u.sesKanal == "" {
		return
	}
	es := u.esAl(ad)
	if !es.teklifci {
		return
	}
	switch {
	case es.pc == nil || es.oturum != oturum || tam:
		// Onda bu bağlantı yok (yeniden açıldı) ya da baştan kurulmasını istiyor. Yanıt bekleyen teklif yinelenmez: önceki
		// bağlantısıyla yanıtlamışsa yenisiyle el sıkışılamıyor (bkz. web/sesli.js).
		if !teklif {
			u.bastanKur(es)
		}
	case es.pc.SignalingState() == webrtc.SignalingStateHaveLocalOffer:
		u.aciklamaGonder(es) // yanıtı kaybolmuş
	case teklif:
		u.teklifVer(es, false)
	default:
		u.onar(es)
	}
}

func (u *Uygulama) esDurumDegisti(es *Es) {
	u.taniGonder(map[string]any{"olay": "durum", "es": es.ad, "durum": es.durum.String()})
	if es.bagli() {
		es.sorunBasi, es.kurtarma = time.Time{}, 0
		go u.esiOlc(es, es.pc)
	} else if es.sorunBasi.IsZero() {
		es.sorunBasi = time.Now()
	}
	u.izleriKaydet()
	if es.durum == webrtc.PeerConnectionStateFailed {
		u.kurtarmaTuru()
	}
}

// kurtarmaTuru: saniyede bir: bozulan ya da kurulamayan bağlantılar onarılır; denemeler gittikçe seyrekleşir.
// Sunucuya bağlı değilken yapılacak bir şey yoktur.
func (u *Uygulama) kurtarmaTuru() {
	if !u.bagli {
		return
	}
	for _, es := range u.esler {
		koptu := es.pc == nil || es.durum == webrtc.PeerConnectionStateFailed || es.durum == webrtc.PeerConnectionStateClosed
		if !es.bekleniyor.IsZero() {
			// Bağlantısı sağlamsa ses sürer; giriş freni herkesi sırayla aldığı için dönmesi uzun sürebilir. Sunucuyu
			// duymadığımız süre sayılmaz: bu arada dönmüş olabilir.
			sure := 25 * time.Second
			if !koptu {
				sure = max(sure, time.Duration(u.girisAraligi*float64(len(u.esler)+1)+15000)*time.Millisecond)
			}
			if u.sonSunucu.Sub(es.bekleniyor) > sure {
				u.esKapat(es.ad)
			}
			continue
		}
		if es.pc == nil {
			// Yanıtlayan teklifi bekler; gelmezse ister.
			if es.teklifci {
				u.bastanKur(es)
			} else if time.Since(es.olusturma) > 8*time.Second && time.Since(es.sonYenile) > 6*time.Second {
				u.yenileIste(es)
			}
			continue
		}
		if es.bagli() {
			continue
		}
		if es.teklifci && es.pc.SignalingState() == webrtc.SignalingStateHaveLocalOffer && time.Since(es.teklifZamani) > 8*time.Second {
			es.teklifZamani = time.Now() // teklif yolda kaybolmuş (sunucu o sırada kapalıydı)
			u.aciklamaGonder(es)
		}
		sabir := 12 * time.Second
		if koptu {
			sabir = 0
		} else if es.durum == webrtc.PeerConnectionStateDisconnected {
			sabir = 5 * time.Second
		}
		ara := min(30*time.Second, 4*time.Second<<min(es.kurtarma, 3))
		if time.Since(es.sorunBasi) >= sabir && time.Since(es.sonKurtarma) >= ara {
			u.onar(es)
		}
	}
}

// ---------------------------------------------------------------- ölçüm

// esiOlc: yol, gidiş-dönüş süresi ve sayılan paketler. Kendi goroutine'inde çağrılır; es'e yalnızca olay
// döngüsünde dokunulur.
func (u *Uygulama) esiOlc(es *Es, pc *webrtc.PeerConnection) {
	rapor := pc.GetStats()
	var yol string
	var ms float64
	gelen := map[string]paketler{}
	for _, s := range rapor {
		switch s := s.(type) {
		case webrtc.InboundRTPStreamStats:
			gelen[s.ID] = paketler{alinan: int64(s.PacketsReceived), kayip: int64(s.PacketsLost)}
		case webrtc.ICECandidatePairStats:
			if !s.Nominated || s.State != webrtc.StatsICECandidatePairStateSucceeded {
				continue
			}
			yol, ms = "P2P", s.CurrentRoundTripTime*1000
			for _, id := range []string{s.LocalCandidateID, s.RemoteCandidateID} {
				if a, ok := rapor[id].(webrtc.ICECandidateStats); ok && a.CandidateType == webrtc.ICECandidateTypeRelay {
					yol = "TURN"
				}
			}
		}
	}
	u.calistir(func() {
		if es.pc != pc {
			return
		}
		if yol != "" {
			es.yol, es.ms = yol, ms
		}
		giden := map[string]paketler{"mik": es.mikIz.paketler(), "pay": es.payIz.paketler(), "goruntu": es.goruntuIz.paketler()}
		es.toplam.ekle(gelen, giden, ms)
	})
}
