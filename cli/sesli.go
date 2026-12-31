package main

import (
	"cmp"
	"fmt"
	"maps"
	"math"
	"slices"
	"strings"
	"time"

	"github.com/TahaGemici/diszort/cli/ses"
	"github.com/pion/webrtc/v4"
)

// Sesli kanal: giriş/çıkış, mikrofon, sağırlık, kanaldakiler, bit hızları (bkz. web/sesli.js).

// ---------------------------------------------------------------- giriş / çıkış

func (u *Uygulama) sesAc(kanal string) {
	switch {
	case kanal == u.sesKanal:
		u.durum("Zaten bu kanaldasın.", false)
		return
	case u.sesGirisi != "":
		return
	case !u.bagli:
		u.durum("Sunucuya bağlanmadan sesli kanala girilmez.", true)
		return
	}
	u.sesGirisi = kanal
	u.motor.Cikis(true, u.ayar.Ses.Hoparlor)
	u.motor.Sagir(u.ayar.Ses.Sagir)
	u.mikUygula()
	u.gonder(map[string]any{"type": "ses-gir", "kanal": kanal, "sessiz": u.mikSessizMi(), "sagir": u.ayar.Ses.Sagir, "yayin": u.yayinBilgisi()})
	u.yokla() // yanıt gelmezse bağlantı ölüdür: yenilenir, girişten vazgeçilir (bkz. baglantiKoptu)
}

func (u *Uygulama) kSes(arg string) {
	if sesliler := u.kanalAdlari("ses"); arg == "" && len(sesliler) == 1 {
		arg = sesliler[0]
	}
	if k := u.kanalBul(arg, "ses"); k != nil {
		u.sesAc(k.ID)
	} else if arg == "" {
		u.durum("Hangi kanal? /ses <kanal> (/kanallar)", true)
	} else {
		u.durum("Böyle bir sesli kanal yok: "+arg+" (/kanallar)", true)
	}
}

// sesGirisiBasarisiz: kanal dolu ya da silinmiş, yanıt gelmedi. Başka bir kanaldayken yenisine girilemediyse
// eskisinde kalınır; yeniden bağlanınca yerim dolmuşsa çıkılır.
func (u *Uygulama) sesGirisiBasarisiz() {
	kanalimda := u.sesGirisi == ""
	u.sesGirisi = ""
	if kanalimda || u.sesKanal == "" {
		u.sesKapat(false)
	}
}

// sesKatil: sunucu kanala aldı. m.Devam: yeniden bağlandım, kişilerle bağlantılarım sürüyor.
func (u *Uygulama) sesKatil(m Gelen) {
	yeni := m.Kanal == u.sesGirisi
	if !yeni && m.Kanal != u.sesKanal {
		return // vazgeçilmişti; arkasından gönderilen "ses-cik" çıkarır
	}
	devam := !yeni && m.Devam
	u.iceAyarla(m.Ice)
	if !devam {
		for ad := range u.esler {
			u.esKapat(ad)
		}
	}
	u.sesKanal = m.Kanal
	// Listede olmayan birazdan dönebilir (sunucu yeniden başladı): bağlantısı hemen kapatılmaz.
	for ad, es := range u.esler {
		if !slices.Contains(m.Kisiler, ad) {
			es.bekleniyor = time.Now()
		}
	}
	for _, ad := range m.Kisiler {
		u.esGirdi(ad, devam)
	}
	if !yeni {
		return
	}
	u.sesGirisi = ""
	u.sesGirisZamani = time.Now()
	ek := ""
	if !u.ayar.Ses.MikKapali && !u.ayar.Ses.Sagir && !u.motor.MikDurumu().Acik {
		ek = " (mikrofon açılıyor…)"
	}
	u.ui.Yaz(u.ui.Yesil("♪ "+u.kanalAdi(m.Kanal)+" kanalına girdin") + u.ui.Soluk(ek+" · /mik · /sağır · /ayrıl · /paylaş"))
	if len(m.Kisiler) > 0 {
		u.ui.Yaz(u.ui.Soluk("  kanalda: " + strings.Join(slices.Sorted(slices.Values(m.Kisiler)), ", ")))
	}
	u.ton("giris")
}

// sesKapat: kanaldan (ya da girişten) çık. bildir: kullanıcı çıkıyor (değilse sunucu zaten çıkardı).
func (u *Uygulama) sesKapat(bildir bool) {
	vardi := u.sesKanal != ""
	if bildir && (vardi || u.sesGirisi != "") {
		u.gonder(map[string]any{"type": "ses-cik"})
	}
	if vardi {
		u.ton("cikis")
	}
	u.sesKanal, u.sesGirisi = "", ""
	u.mikVar = false // sonraki girişte mikrofon açılana kadar "mikrofon yok"
	for ad := range u.esler {
		u.esKapat(ad)
	}
	u.yayinBirak(true, true)
	u.mikUygula()
	// Çıkış sesi çalsın diye hoparlör biraz sonra kapanır.
	u.sonra(400*time.Millisecond, func() {
		if u.sesKanal == "" && u.sesGirisi == "" {
			u.motor.Cikis(false, "")
		}
	})
	if vardi && bildir {
		u.durum("Sesli kanaldan ayrıldın.", false)
	}
}

// ---------------------------------------------------------------- mikrofon ve sağırlık

// mikSessizMi: kanaldakilere ses gitmiyor (kapalı, sağır ya da mikrofon yok).
func (u *Uygulama) mikSessizMi() bool {
	return u.ayar.Ses.MikKapali || u.ayar.Ses.Sagir || !u.mikVar
}

// esikDb: konuşma eşiği; 0 = kapalı (NaN).
func esikDb(esik int) float64 {
	if esik <= 0 {
		return math.NaN()
	}
	return -60 + float64(esik)/2
}

// mikUygula: mikrofon kanaldayken (ya da denerken) açıktır; susturunca bırakılır (sistemde "kullanılıyor"
// görünmez).
func (u *Uygulama) mikUygula() {
	s := u.ayar.Ses
	acik := (u.sesKanal != "" || u.sesGirisi != "") && !s.MikKapali && !s.Sagir
	u.motor.Mikrofon(acik || u.denemede, ses.MikAyari{Aygit: s.Mik, Kazanc: float64(s.MikSeviye) / 100, EsikDb: esikDb(s.Esik), YankiEngel: s.YankiEngel})
}

func (u *Uygulama) mikDegistir() {
	s := &u.ayar.Ses
	s.MikKapali = !s.Sagir && !s.MikKapali // sağırken mikrofonu açmak sağırlığı da kaldırır
	s.Sagir = false
	u.sesAyariDegisti(s.MikKapali, map[bool]string{true: "Mikrofon kapalı.", false: "Mikrofon açık."}[s.MikKapali])
}

func (u *Uygulama) sagirDegistir() {
	s := &u.ayar.Ses
	s.Sagir = !s.Sagir
	u.sesAyariDegisti(s.Sagir, map[bool]string{true: "Sağırlaştırıldın: gelen sesler ve mikrofonun kapalı.", false: "Sesler açık."}[s.Sagir])
}

func (u *Uygulama) sesAyariDegisti(kapandi bool, metin string) {
	u.ayarKaydet()
	u.motor.Sagir(u.ayar.Ses.Sagir)
	u.mikUygula()
	u.sessizBildir()
	u.ton(map[bool]string{true: "sessiz", false: "acik"}[kapandi])
	u.durum(metin, false)
}

func (u *Uygulama) sessizBildir() {
	if u.sesKanal != "" || u.sesGirisi != "" {
		u.gonder(map[string]any{"type": "sessiz", "sessiz": u.mikSessizMi(), "sagir": u.ayar.Ses.Sagir})
	}
}

// ---------------------------------------------------------------- kanaldakiler

func (u *Uygulama) kisiGirdi(m Gelen) {
	if m.Kanal != u.sesKanal {
		return
	}
	u.esGirdi(m.Ad, m.Devam)
	if !m.Devam {
		u.ui.Yaz(u.ui.Soluk("· ") + u.ui.Ad(m.Ad) + u.ui.Soluk(" sesli kanala girdi"))
		u.ton("kisi-girdi")
	}
}

func (u *Uygulama) kisiCikti(m Gelen) {
	if m.Kanal != u.sesKanal || u.esler[m.Ad] == nil {
		return
	}
	u.esKapat(m.Ad)
	u.ui.Yaz(u.ui.Soluk("· ") + u.ui.Ad(m.Ad) + u.ui.Soluk(" sesli kanaldan çıktı"))
	u.ton("kisi-cikti")
}

// esGirdi: kişi kanalda. devam: o (ya da ben) yeniden bağlandı, aramızdaki bağlantı sürüyor olabilir.
func (u *Uygulama) esGirdi(ad string, devam bool) {
	if !devam {
		u.esKapat(ad)
	}
	es := u.esAl(ad)
	// Terminal görüntü göstermez: paylaşan boşuna göndermesin (sesi yine gelir).
	u.gonder(map[string]any{"type": "izle", "to": ad, "izle": false, "oturum": es.oturum})
	switch {
	case es.pc == nil:
		if es.teklifci {
			u.bastanKur(es)
		} else if devam {
			u.yenileIste(es) // onda eski bir bağlantı kalmış olabilir; yenisini kursun
		}
	case es.turnYenile:
		es.turnYenile = false
		if es.teklifci {
			u.iceYenile(es)
		}
	case es.bagli() || time.Since(es.olusturma) < 15*time.Second:
		// O yokken gönderilen teklif sunucuda düşmüştür.
		if es.teklifci && es.pc.SignalingState() == webrtc.SignalingStateHaveLocalOffer {
			u.aciklamaGonder(es)
		}
	default:
		u.onar(es)
	}
}

func (u *Uygulama) esKapat(ad string) {
	if es := u.esler[ad]; es != nil {
		delete(u.esler, ad)
		u.pcKapat(es)
	}
}

// seslideAdDegisti: çiftin teklif edeni değişmediyse bağlantı sürer, ses kesilmez; değiştiyse iki taraf da bağlantıyı
// bırakır, yeni teklif eden baştan kurar.
func (u *Uygulama) seslideAdDegisti(eski, yeni string) {
	if es := u.esler[eski]; es != nil {
		es.ad = yeni
	}
	anahtariDegis(u.esler, eski, yeni)
	anahtariDegis(u.sesDurumlari, eski, yeni)
	for _, es := range u.esler {
		if es.teklifci == adBuyukMu(u.ben, es.ad) {
			continue
		}
		es.teklifci = !es.teklifci
		u.pcKapat(es)
		es.olusturma = time.Now() // yanıtlayacaksam teklifi beklerim
		if es.teklifci {
			u.bastanKur(es)
		}
	}
}

func (u *Uygulama) esSayisi() (n int) {
	for _, es := range u.esler {
		if es.bekleniyor.IsZero() {
			n++
		}
	}
	return n
}

// ---------------------------------------------------------------- saniyelik işler

func (u *Uygulama) sesSaniyelik() {
	if u.sesKanal == "" {
		return
	}
	if acik := u.motor.MikDurumu().Acik; acik != u.mikVar {
		u.mikVar = acik
		u.sessizBildir()
	}
	u.kurtarmaTuru()
	u.bitHizlariniAyarla()
	if time.Since(u.sonOlcum) > 2*time.Second {
		u.sonOlcum = time.Now()
		for _, es := range u.esler {
			if es.pc != nil && es.mikIz != nil {
				go u.esiOlc(es, es.pc)
			}
		}
	}
	if time.Since(u.sonTani) > 10*time.Second {
		u.sonTani = time.Now()
		u.taniGonder(map[string]any{"istemci": "cli " + surum, "mikrofon": u.motor.MikDurumu(), "yayin": u.yayinBilgisi(), "esler": u.esOzetleri()})
	}
}

// bitHizlariniAyarla: herkese ayrı akış gider: kalabalıkta toplam artmasın diye kişi başına düşer (bkz.
// web/kodek.js). Kayıp yüzdesine göre Opus kendi yedeğini ekler.
func (u *Uygulama) bitHizlariniAyarla() {
	n := max(1, u.esSayisi())
	var mikKayip, payKayip uint32
	for _, es := range u.esler {
		if es.mikIz != nil {
			mikKayip = max(mikKayip, es.mikIz.oran.Load())
			payKayip = max(payKayip, es.payIz.oran.Load())
		}
		u.redleriAyarla(es)
	}
	u.motor.MikBitHizi(1000*min(u.ayar.Ses.Kalite, max(40, 640/n)), int(mikKayip/10))
	u.motor.PaylasimBitHizi(1000*min(u.ayar.Ses.YayinSes, max(64, 3000/n)), int(payKayip/10))
	u.goruntuHiziAyarla()
}

// ---------------------------------------------------------------- durum ve teşhis

// taniGonder: sunucu yalnızca günlüğüne yazar.
func (u *Uygulama) taniGonder(veri map[string]any) {
	u.gonder(map[string]any{"type": "tani", "veri": veri})
}

// esOzetleri: kanaldakilerle bağlantılar (teşhis ve denemeler).
func (u *Uygulama) esOzetleri() map[string]any {
	esler := map[string]any{}
	for ad, es := range u.esler {
		d := map[string]any{"durum": es.durum.String(), "yol": es.yol, "ms": math.Round(es.ms), "izliyor": es.izliyor, "gidenRed": es.mikIz != nil && es.mikIz.redGidiyor()}
		if es.mikKaynak != nil {
			d["mik"] = es.mikKaynak.Ses.Durum()
		}
		if es.payKaynak != nil {
			d["yayin"] = es.payKaynak.Ses.Durum()
		}
		esler[ad] = d
	}
	return esler
}

var pcDurumlari = map[webrtc.PeerConnectionState]string{
	webrtc.PeerConnectionStateConnected:    "bağlı",
	webrtc.PeerConnectionStateDisconnected: "kesiliyor…",
	webrtc.PeerConnectionStateFailed:       "koptu · yeniden deneniyor",
}

// sesDurumuYaz: /durum çıktısının sesli kanal kısmı.
func (u *Uygulama) sesDurumuYaz() {
	if u.sesKanal == "" {
		u.ui.Yaz("Sesli kanalda değilsin." + u.ui.Soluk(" (/ses <kanal>)"))
		return
	}
	md := u.motor.MikDurumu()
	mik := "kapalı"
	switch {
	case u.ayar.Ses.Sagir:
		mik = "sağır"
	case md.Acik:
		mik = fmt.Sprintf("açık (%s) · konuşma %%%d · gürültü %+.0f dB%s", cmp.Or(md.Aygit, "varsayılan"), int(md.Olcum.Konusma*100), math.Min(0, md.Olcum.RnnDb-md.Olcum.GirisDb), u.esikYazisi(md.Olcum))
	case !u.ayar.Ses.MikKapali:
		mik = "açılamadı (yalnızca dinliyorsun)"
	}
	u.ui.Yaz(u.ui.Kalin("♪ "+u.kanalAdi(u.sesKanal)) + u.ui.Soluk(" · mikrofon: ") + mik)
	for _, ad := range slices.Sorted(maps.Keys(u.esler)) {
		u.ui.Yaz("  " + u.ui.Ad(ad) + " " + u.ui.Soluk(strings.Join(u.esYazisi(u.esler[ad]), " · ")))
	}
	if len(u.esler) == 0 {
		u.ui.Yaz(u.ui.Soluk("  kanalda başka kimse yok"))
	}
	if u.yayinVar() {
		u.ui.Yaz("  " + u.ui.Mavi(u.yayinOzeti()))
	}
}

func (u *Uygulama) esYazisi(es *Es) []string {
	parca := []string{cmp.Or(pcDurumlari[es.durum], "bağlanıyor…")}
	if !es.bekleniyor.IsZero() {
		parca[0] = "geri dönmesi bekleniyor"
	} else if es.bagli() && es.yol != "" {
		parca[0] = fmt.Sprintf("%s · %.0f ms", es.yol, es.ms)
	}
	ekle := func(var_ bool, s string, a ...any) {
		if var_ {
			parca = append(parca, fmt.Sprintf(s, a...))
		}
	}
	d, k := u.sesDurumlari[es.ad], u.ayar.kisi(es.ad)
	ekle(d.Sagir, "sağır")
	ekle(d.Sessiz && !d.Sagir, "mikrofonu kapalı")
	if es.mikKaynak != nil {
		s := es.mikKaynak.Ses.Durum()
		ekle(s.Konusuyor, "%s", u.ui.Yesil("konuşuyor"))
		ekle(s.Alinan > 0, "tampon %.0f ms", s.TamponMs)
		ekle(s.Uydurulan+s.Kurtarilan > 0, "kayıp %d", s.Uydurulan+s.Kurtarilan)
	}
	ekle(k.Sustur, "sende susturulmuş")
	ekle(!k.Sustur && k.Seviye != 100, "seviye %%%d", k.Seviye)
	if d.Yayin != nil {
		ekle(d.Yayin.Goruntu, "ekranını paylaşıyor")
		ekle(!d.Yayin.Goruntu, "ekransız paylaşıyor")
		ekle(es.payKaynak != nil && es.payKaynak.Ses.Durum().Konusuyor, "paylaştığı ses geliyor")
		ekle(k.YayinSustur, "paylaşımı sende susturulmuş")
	}
	return parca
}
