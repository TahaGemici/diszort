package main

import (
	"fmt"
	"maps"
	"math"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/gorilla/websocket"
)

// Giriş: beyaz liste + kapıyı çalma. Her grubun kendi beyaz listesi vardır.
//
// Anahtarı olan (beyaz listedeki) kişi doğrudan girer. Anahtarı olmayan ya da anahtarı geçersiz olan kişi
// "kapıyı çalar": içerideki herkese ve sunucunun terminaline (konsol.go) sorulur, biri kabul ederse o kişiye
// özel yeni bir anahtar üretilir (istemci cihazında saklar). Reddedilirse ya da kimse yanıt vermezse giremez.

const (
	// Kişiye özel anahtar: 64 rastgele bayt = 512 bit (128 hex karakter).
	anahtarBayt    = 64
	kapidaBekleme  = 2 * time.Minute // karar verilmezse istek düşer
	ayniIpdenIstek = 3               // aynı anda bekleyebilecek istek
	enUzunAd       = 32

	adUygunsuz     = "Bu ad uygun değil; başka bir ad seç."
	adKullaniliyor = "\"%s\" adı kullanılıyor; başka bir ad seç."
)

var anahtarKalibi = regexp.MustCompile(`^[0-9a-f]{128}$`)

// istek: kapıda bekleyen biri.
type istek struct {
	id, ad string
	no     int  // terminaldeki numarası
	yalin  bool // terminalde numarasız soruldu
	b      *baglanti
	zaman  time.Time
	// kayitli: bu ad zaten beyaz listede (yeni cihaz ya da adı taklit eden biri). Kabul edilirse eski anahtar
	// iptal olur; içeridekilere bu yüzden ayrıca gösterilir.
	kayitli bool
}

func (b *baglanti) girisRed(kod, neden string) {
	b.gonder(o{"type": "giris-red", "kod": kod, "message": neden})
}

// girisFreni: gruba girişler arasında en az girisAralik (ayarlar.go). Geçebilirse 0, değilse beklemesi gereken
// süre: bekleme sunucuda tutulmaz, istemci o kadar sonra yeniden dener.
func (g *grup) girisFreni() time.Duration {
	if kalan := g.s.a.girisAralik - time.Since(g.sonGiris); kalan > 0 {
		return kalan
	}
	g.sonGiris = time.Now()
	return 0
}

func girisYap(b *baglanti, m ileti) {
	if b.ad != "" || b.istek != nil {
		return // bir bağlantı bir kez girer
	}
	g := b.g
	ad := sadeMetin(m.metin("ad"), enUzunAd)
	anahtar := strings.TrimSpace(m.metin("anahtar"))
	b.kimlik = kes(m.metin("id"), 64)

	// Önce fren: veritabanına bile gitmeden reddedilir.
	if kalan := g.girisFreni(); kalan > 0 {
		b.gonder(o{"type": "giris-red", "kod": "fren", "bekle": kalan.Milliseconds() + 1,
			"message": fmt.Sprintf("Çok sık deneme; %.0f saniye sonra tekrar dene.", math.Ceil(kalan.Seconds()))})
		return
	}

	// 1) Geçerli anahtar → doğrudan giriş (ad, anahtarın sahibinden gelir).
	if anahtarKalibi.MatchString(anahtar) {
		sahibi, err := g.db.kisiAnahtarla(anahtar)
		if err != nil {
			panic(err)
		}
		if sahibi != "" {
			// Aynı anahtar başka bir bağlantıda açıksa son giren kazanır (oturumAc eskisini kapatır). Bir anahtar
			// tek cihaza aittir (yeni cihaz onaylanınca anahtar değişir); ikinci bağlantı ya aynı cihazın başka
			// sekmesidir ya da ağ değişince kopmuş eski bağlantının yerine gelendir.
			g.oturumAc(b, sahibi, anahtar, m.metin("ses"))
			g.logla("%s anahtarıyla girdi", sahibi)
			return
		}
	}

	// 2) Anahtarsız / geçersiz anahtar → kapıyı çalma.
	if ad == "" {
		if anahtar != "" {
			b.girisRed("anahtar", "Anahtar geçersiz; adını yazıp izin iste.")
		} else {
			b.girisRed("ad", "Ad gerekli.")
		}
		return
	}
	if uygunsuzSoz(ad) != "" { // içeridekilere sorulmaz: adı hiç görmesinler
		b.girisRed("ad-uygunsuz", adUygunsuz)
		return
	}
	if sahibi := g.icerde[ad]; sahibi != nil && (b.kimlik == "" || sahibi.kimlik != b.kimlik) {
		b.girisRed("ad-kullaniliyor", fmt.Sprintf(adKullaniliyor, ad))
		return
	}
	kapiCal(b, ad, anahtar != "")
}

// oturumAc: b artık ad olarak içeride. sesDevam: istemcinin sürdüreceği sesli kanal (bağlantısı kopup dönen).
func (g *grup) oturumAc(b *baglanti, ad, anahtar, sesDevam string) {
	// Aynı adla açık başka bir bağlantı varsa (sekme yenilendi / yeniden onaylandı) o bırakır. Başka
	// sekme/cihazsa ona haber verilir ve kendiliğinden yeniden bağlanmaz ("Burada devam et" düğmesi çıkar).
	// Sesli kanaldaki yeri askıya alınır: yeni bağlantı 'ses-gir {devam:true}' derse ses kesilmeden sürer.
	if eski := g.icerde[ad]; eski != nil {
		g.ayril(eski)
		if b.kimlik == "" || eski.kimlik != b.kimlik {
			eski.gonder(o{"type": "oturum-devralindi", "message": "Bu gruba aynı kişi olarak başka bir sekmede ya da cihazda girildi."})
		}
		eski.bitir(websocket.CloseNormalClosure, "")
	}
	b.ad, b.sunulan = ad, map[string]bool{}
	g.icerde[ad] = b
	// Askıdaki sesli kanal yeri: istemci o kanala devam etmeyecekse hemen bırak (diğerleri boşuna beklemesin).
	if k := g.askidaki(ad); k != nil && k.kanal != sesDevam {
		g.koltukBirak(k)
		g.logla("[ses] %s: %s geri döndü ama kanala devam etmedi", k.kanal, ad)
	}
	a := g.s.a
	_, nesil := g.s.turn.adres()
	b.gonder(o{
		"type":  "hazir",
		"ad":    ad,
		"grup":  o{"id": g.id, "ad": g.ad},
		"surum": surum, // istemci sürüm değişince (güncelleme) sayfayı yeniler
		// Anahtar her girişte gelir; istemci yalnızca değişmişse yazar.
		"anahtar":          anahtar,
		"kanallar":         g.kanalDurumu(),
		"kimler":           g.kimler(),
		"beyazListeAdlari": g.uyeler,
		"maxKullanici":     g.kisiLimiti,
		"max":              a.maxKisi,
		"sunulanDosyalar":  g.sunulanlar(),
		"ice":              g.s.turn.iceSunuculari(),
		"turnNesli":        nesil,
		// İstemci, sunucu yeniden başladıktan sonra henüz dönmemiş eşleri ne kadar bekleyeceğini giriş
		// frenine göre hesaplar (son kişi dakikalar sonra dönebilir).
		"girisAralikMs": a.girisAralik.Milliseconds(),
	})
	// Bu kişi bağlı değilken kapıyı çalanlar da ona sorulsun (yeni gelen ya da bağlantısı kopup dönen).
	for _, i := range g.istekler {
		b.gonder(i.duyuru())
	}
	g.durumYayinla()
}

// ayril: içerideki bağlantı adı bırakır (durumu çağıran yayınlar). Sesli kanaldaysa yeri askıya alınır (ses
// P2P olduğu için konuşma bu sürede kesilmeyebilir); kendi isteğiyle çıkan zaten 'ses-cik' göndermiştir.
func (g *grup) ayril(b *baglanti) {
	if b.koltuk != nil {
		g.askiyaAl(b)
	}
	delete(g.icerde, b.ad)
	b.ad = ""
	// Sunduğu dosyalar artık alınamaz (aynı istemci geri gelince yeniden bildirir).
	if len(b.sunulan) > 0 {
		b.sunulan = nil
		g.sunulanDegisti()
	}
}

func (g *grup) baglantiKoptu(b *baglanti) {
	delete(g.baglantilar, b)
	switch {
	case g.kapali:
	case b.istek != nil:
		g.logla("%s girmekten vazgeçti", b.istek.ad)
		g.istekKapat(b.istek, false)
	case b.ad != "":
		g.ayril(b)
		g.durumYayinla()
	}
}

// ---------------------------------------------------------------- kapı

func (i *istek) duyuru() o {
	return o{"type": "giris-istegi", "id": i.id, "ad": i.ad, "kayitli": i.kayitli}
}

// istekKapat: bekleyen isteği kapat ve herkese haber ver.
func (g *grup) istekKapat(i *istek, kabul bool) {
	g.istekler = slices.DeleteFunc(g.istekler, func(x *istek) bool { return x == i })
	i.b.istek = nil
	g.herkes(o{"type": "istek-kapandi", "id": i.id, "kabul": kabul, "ad": i.ad}, nil)
}

func kapiCal(b *baglanti, ad string, anahtarGecersiz bool) {
	g := b.g
	kayitli := g.uye(ad)
	if len(g.uyeler) >= g.kisiLimiti && !kayitli {
		b.girisRed("dolu", fmt.Sprintf("Grup dolu (en fazla %d kişi).", g.kisiLimiti))
		return
	}
	// Aynı adla bekleyen varsa yenisi yerine geçer. Eskisine söylenir; yoksa karşılığı hiç gelmeyecek bir
	// yanıtı beklerdi.
	if n := slices.IndexFunc(g.istekler, func(i *istek) bool { return i.ad == ad }); n >= 0 {
		eski := g.istekler[n]
		g.istekKapat(eski, false)
		eski.b.girisRed("yeni-istek", "Aynı adla yeni bir istek geldi; bu istek düştü.")
	}
	bekleyen := 0
	for _, i := range g.istekler {
		if i.b.ip == b.ip {
			bekleyen++
		}
	}
	if bekleyen >= ayniIpdenIstek {
		b.girisRed("cok-istek", "Çok fazla istek; biraz bekle.")
		return
	}
	g.s.istekNo++
	i := &istek{id: rastgeleHex(6), no: g.s.istekNo, ad: ad, b: b, zaman: time.Now(), kayitli: kayitli}
	b.istek = i
	g.istekler = append(g.istekler, i)
	b.gonder(o{"type": "bekleniyor", "anahtarGecersiz": anahtarGecersiz})
	g.herkes(i.duyuru(), nil)
	g.s.konsolaSor(i)
}

// girisKarari: içerideki biri kabul/red verir.
func girisKarari(b *baglanti, m ileti) {
	g, id := b.g, m.metin("id")
	n := slices.IndexFunc(g.istekler, func(i *istek) bool { return i.id == id })
	if n < 0 {
		b.hata("Bu giriş isteği artık geçerli değil.")
		return
	}
	if hata := g.karar(g.istekler[n], m.evet("kabul"), b.ad); hata != "" {
		b.hata(hata)
	}
}

// karar: kapıda bekleyene verilen yanıtı uygular: kabul edilen beyaz listeye yazılır, anahtarını alıp girer.
// Uygulanamadıysa nedenini döndürür. kim: yanıtlayan.
func (g *grup) karar(i *istek, kabul bool, kim string) string {
	if !kabul {
		g.istekKapat(i, false)
		i.b.girisRed("reddedildi", "Giriş isteğin reddedildi.")
		g.logla("%s reddedildi (%s)", i.ad, kim)
		return ""
	}
	select {
	case <-i.b.bitti: // az önce vazgeçti (baglantiKoptu sırada): anahtarı kimseye ulaşmaz
		return ""
	default:
	}
	kayitli := g.uye(i.ad)
	if !kayitli && len(g.uyeler) >= g.kisiLimiti {
		g.istekKapat(i, false)
		i.b.girisRed("dolu", fmt.Sprintf("Grup dolu (en fazla %d kişi).", g.kisiLimiti))
		return fmt.Sprintf("Beyaz liste dolu (%d/%d); önce birini at.", len(g.uyeler), g.kisiLimiti)
	}
	anahtar := rastgeleHex(anahtarBayt)
	if err := g.db.kisiKaydet(i.ad, anahtar); err != nil {
		g.logla("%s kaydedilemedi: %v", i.ad, err)
		return "Kişi kaydedilemedi; tekrar dene." // istek duruyor
	}
	ek := " (eski anahtarı iptal)"
	if !kayitli {
		g.uyeler = append(g.uyeler, i.ad)
		ek = ""
	}
	g.istekKapat(i, true)
	g.oturumAc(i.b, i.ad, anahtar, "")
	g.logla("%s kabul edildi (%s)%s", i.ad, kim, ek)
	return ""
}

// kapiyaBak: karar verilmeyen istekler ve giriş yapmadan duran bağlantılar düşer.
func (g *grup) kapiyaBak() {
	for _, i := range slices.Clone(g.istekler) {
		if time.Since(i.zaman) >= kapidaBekleme {
			g.istekKapat(i, false)
			i.b.girisRed("zaman-asimi", "Kimse yanıt vermedi; biraz sonra tekrar dene.")
			g.logla("%s yanıt alamadı", i.ad)
		}
	}
	for b := range g.baglantilar {
		if b.ad == "" && b.istek == nil && time.Since(b.acilis) > girissizSure {
			b.kopar()
		}
	}
}

// ---------------------------------------------------------------- beyaz liste

// kisiLimitiAyarla: beyaz listedekiler sınırı çalışırken arttırıp azaltabilir (veritabanına yazılır).
func kisiLimitiAyarla(b *baglanti, m ileti) {
	g := b.g
	n, olur := m.sayi("deger")
	deger := int(math.Round(max(-1, min(n, 1000))))
	if !olur || deger < enAzKisiLimiti || deger > enCokKisiLimiti {
		b.hata(fmt.Sprintf("Kişi limiti %d–%d arasında olmalı.", enAzKisiLimiti, enCokKisiLimiti))
		return
	}
	if deger == g.kisiLimiti {
		return
	}
	if err := g.db.ayarYaz("kisi_limiti", fmt.Sprint(deger)); err != nil {
		g.logla("kişi limiti yazılamadı: %v", err)
		b.hata("Kişi limiti kaydedilemedi; tekrar dene.")
		return
	}
	g.logla("%s kişi limitini %d → %d yaptı (kayıtlı kişi: %d)", b.ad, g.kisiLimiti, deger, len(g.uyeler))
	g.kisiLimiti = deger
	g.durumYayinla()
	if deger < len(g.uyeler) {
		b.hata(fmt.Sprintf("Limit %d; şu an %d kişi kayıtlı. Kimse atılmadı ama yeni girişler limitin altına inene kadar kapalı.", deger, len(g.uyeler)))
	}
}

// adDegistir: kişi kendi adını değiştirir. Anahtarı aynı kalır; mesajları ve sesli kanaldaki yeri yeni adla sürer.
func adDegistir(b *baglanti, m ileti) {
	g, eski, yeni := b.g, b.ad, sadeMetin(m.metin("ad"), enUzunAd)
	switch {
	case yeni == eski:
		return
	case !b.hiz("ad", time.Minute, 10):
		b.hata("Çok sık ad değiştirme; biraz bekle.")
		return
	case yeni == "":
		b.hata("Ad gerekli.")
		return
	case uygunsuzSoz(yeni) != "":
		b.hata(adUygunsuz)
		return
	case g.uye(yeni):
		b.hata(fmt.Sprintf(adKullaniliyor, yeni))
		return
	}
	if err := g.db.adDegistir(eski, yeni); err != nil {
		g.logla("%s adını değiştiremedi: %v", eski, err)
		b.hata("Ad değiştirilemedi; tekrar dene.")
		return
	}
	g.uyeler[slices.Index(g.uyeler, eski)] = yeni
	delete(g.icerde, eski)
	b.ad, g.icerde[yeni] = yeni, b
	maps.DeleteFunc(g.eskiAdlar, func(_ string, e eskiAd) bool { return !e.taze() })
	g.eskiAdlar[eski] = eskiAd{b, time.Now()}
	if k := g.koltukBul(eski); k != nil {
		k.ad = yeni
	}
	g.logla("%s adını %s yaptı", eski, yeni)
	g.herkes(o{"type": "ad-degisti", "eski": eski, "yeni": yeni}, nil)
	// Kapıda bu adla bekleyen kabul edilseydi artık sahibinin anahtarı iptal olurdu.
	if n := slices.IndexFunc(g.istekler, func(i *istek) bool { return i.ad == yeni }); n >= 0 {
		i := g.istekler[n]
		g.istekKapat(i, false)
		i.b.girisRed("ad-kullaniliyor", fmt.Sprintf(adKullaniliyor, yeni))
	}
	g.adBosaldi(eski)
	g.durumYayinla()
}

// eskiAd: b'nin bıraktığı ad.
type eskiAd struct {
	b     *baglanti
	zaman time.Time
}

func (e eskiAd) taze() bool { return time.Since(e.zaman) < 10*time.Second }

// alici: iletinin gideceği kişi. Adını az önce değiştirenin eski adına gelen de onundur: haberi gönderene ulaşmadan yola
// çıkmıştır. Yoksa kurulmakta olan bağlantının teklifi kaybolur, sesi saniyelerce gelmezdi. Adı bir başkası almışsa onundur
// (o an kopuk olsa da).
func (g *grup) alici(m ileti) *baglanti {
	ad := m.metin("to")
	if e := g.eskiAdlar[ad]; e.taze() && !g.uye(ad) {
		ad = e.b.ad
	}
	return g.icerde[ad]
}

// adBosaldi: ad beyaz listeden çıktı: kapıda bu adla bekleyen artık kimsenin anahtarını iptal ettirmez; uyarısı kalksın.
func (g *grup) adBosaldi(ad string) {
	for _, i := range g.istekler {
		if i.ad == ad {
			i.kayitli = false
			g.herkes(i.duyuru(), nil)
		}
	}
}

// kisiAt: beyaz listeden at: anahtar iptal edilir, bağlantı düşürülür.
func kisiAt(b *baglanti, m ileti) {
	g, ad := b.g, m.metin("ad")
	switch {
	case ad == "":
		b.hata("Kim atılacak?")
		return
	case ad == b.ad:
		b.hata("Kendini atamazsın.")
		return
	case !b.hiz("kisi", time.Minute, 60):
		b.hata("Çok sık atma işlemi; biraz bekle.")
		return
	case !g.uye(ad):
		b.hata("Bu kişi beyaz listede değil.")
		return
	}
	if err := g.db.kisiSil(ad); err != nil {
		g.logla("%s silinemedi: %v", ad, err)
		b.hata("Kişi silinemedi; tekrar dene.")
		return
	}
	g.uyeler = slices.DeleteFunc(g.uyeler, func(x string) bool { return x == ad })
	g.logla("%s → %s atıldı", b.ad, ad)
	if hedef := g.icerde[ad]; hedef != nil {
		hedef.gonder(o{"type": "atildi", "message": "Gruptan atıldın; tekrar girmek için izin istemen gerek."})
		g.sesCikar(hedef) // atılanın sesli kanal yeri askıda beklemesin
		g.ayril(hedef)
		hedef.bitir(websocket.CloseNormalClosure, "")
	}
	// Bağlantısı zaten kopmuşsa askıdaki sesli kanal yerini de hemen boşalt.
	if k := g.askidaki(ad); k != nil {
		g.koltukBirak(k)
	}
	g.adBosaldi(ad)
	g.durumYayinla()
}
