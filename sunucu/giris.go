package main

import (
	"fmt"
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
// "kapıyı çalar": içerideki herkese sorulur, biri kabul ederse o kişiye özel yeni bir anahtar üretilir
// (istemci cihazında saklar). Reddedilirse ya da kimse içeride değilse giremez. Grubun ilk kişisi davet
// koduyla girer (grup.go).

const (
	// Kişiye özel anahtar: 64 rastgele bayt = 512 bit (128 hex karakter).
	anahtarBayt    = 64
	kapidaBekleme  = 2 * time.Minute // karar verilmezse istek düşer
	ayniIpdenIstek = 3               // aynı anda bekleyebilecek istek
	enUzunAd       = 32
)

var anahtarKalibi = regexp.MustCompile(`^[0-9a-f]{128}$`)

// istek: kapıda bekleyen biri.
type istek struct {
	id, ad string
	b      *baglanti
	zaman  time.Time
	// kayitli: bu ad zaten beyaz listede (yeni cihaz ya da adı taklit eden biri). Kabul edilirse eski anahtar
	// iptal olur; içeridekilere bu yüzden ayrıca gösterilir.
	kayitli bool
}

func (b *baglanti) girisRed(kod, neden string) {
	b.gonder(o{"type": "giris-red", "kod": kod, "message": neden})
}

// girisFreni: her deneme bir jeton harcar. Bekleme sunucuda tutulmaz: jeton yoksa istek hemen reddedilir ve
// ne kadar beklenmesi gerektiği söylenir. 0 = geçebilir.
func (g *grup) girisFreni() time.Duration {
	aralik := g.s.a.girisAralik
	if aralik == 0 {
		return 0
	}
	simdi := time.Now() // tekdüze saat: sistem saati geri alınsa da kova dolmaya devam eder
	g.girisJetonu = min(float64(g.s.a.girisKova), g.girisJetonu+simdi.Sub(g.girisZamani).Seconds()/aralik.Seconds())
	g.girisZamani = simdi
	if g.girisJetonu >= 1 {
		g.girisJetonu--
		return 0
	}
	return max(time.Millisecond, time.Duration((1-g.girisJetonu)*float64(aralik)))
}

func girisYap(b *baglanti, m ileti) {
	g := b.g
	ad := sadeMetin(m.metin("ad"), enUzunAd)
	kimlik := kes(m.metin("id"), 64)
	anahtar := strings.TrimSpace(m.metin("anahtar"))
	b.kimlik = kimlik

	// Önce fren: veritabanına bile gitmeden reddedilir.
	if kalan := g.girisFreni(); kalan > 0 {
		b.gonder(o{"type": "giris-red", "kod": "fren", "bekle": int64(math.Ceil(float64(kalan) / 1e6)),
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
			if err := g.db.kisiSonGiris(sahibi); err != nil {
				g.logla("son giriş zamanı yazılamadı: %v", err) // girişe engel değil
			}
			return
		}
	}

	// 2) Anahtarsız / geçersiz anahtar → davet kodu ya da kapıyı çalma.
	if ad == "" {
		if anahtar != "" {
			b.girisRed("anahtar", "Anahtar geçersiz; adını yazıp izin iste.")
		} else {
			b.girisRed("ad", "Ad gerekli.")
		}
		return
	}
	if davet := m.metin("davet"); davet != "" {
		davetleGir(b, ad, davet)
		return
	}
	if len(g.uyeler) == 0 {
		b.girisRed("davet", "Bu gruba henüz kimse girmemiş; ilk giren davet kodunu yazar.")
		return
	}
	if sahibi := g.icerde[ad]; sahibi != nil && sahibi != b && (kimlik == "" || sahibi.kimlik != kimlik) {
		b.girisRed("ad-kullaniliyor", fmt.Sprintf("\"%s\" adı şu anda kullanılıyor; başka bir ad seç.", ad))
		return
	}
	kapiCal(b, ad, anahtar != "")
}

func davetleGir(b *baglanti, ad, kod string) {
	g := b.g
	if !g.davetTutuyor(kod) {
		b.girisRed("davet", "Davet kodu yanlış ya da kullanılmış.")
		return
	}
	if !g.uye(ad) && len(g.uyeler) >= g.kisiLimiti {
		b.girisRed("dolu", fmt.Sprintf("Grup dolu (en fazla %d kişi); listedeki bir adla gir.", g.kisiLimiti))
		return
	}
	if err := g.davetKullan(); err != nil {
		g.logla("davet kodu silinemedi: %v", err)
		b.girisRed("davet", "Davet kodu şu an kullanılamıyor (sunucu günlüğüne bak).")
		return
	}
	if !g.uyeYap(b, ad, "davet koduyla girdi") {
		b.girisRed("davet", "Kaydedilemedin (sunucunun diski dolu olabilir). Bu kod kullanıldı; yenisi gerekiyor.")
	}
}

// uyeYap: kişiyi beyaz listeye al, anahtarını ver, içeri al.
func (g *grup) uyeYap(b *baglanti, ad, nasil string) bool {
	anahtar := rastgeleHex(anahtarBayt)
	if err := g.db.kisiKaydet(ad, anahtar); err != nil {
		g.logla("%s kaydedilemedi: %v", ad, err)
		return false
	}
	ek := ""
	if g.uye(ad) {
		ek = " (eski anahtarı iptal)"
	} else {
		g.uyeler = append(g.uyeler, ad)
	}
	if b.istek != nil {
		g.istekKapat(b.istek, true)
	}
	g.oturumAc(b, ad, anahtar, "")
	g.logla("%s %s%s", ad, nasil, ek)
	return true
}

// oturumAc: b artık ad olarak içeride. sesDevam: istemcinin döndüğünde süreceği sesli kanal.
func (g *grup) oturumAc(b *baglanti, ad, anahtar, sesDevam string) {
	// Aynı adla açık başka bir bağlantı varsa (sekme yenilendi / yeniden onaylandı) o bırakır. Başka
	// sekme/cihazsa ona haber verilir ve kendiliğinden yeniden bağlanmaz ("Burada devam et" düğmesi çıkar).
	// Sesli kanaldaki yeri askıya alınır: yeni bağlantı 'ses-gir {devam:true}' derse ses kesilmeden sürer.
	if eski := g.icerde[ad]; eski != nil && eski != b {
		g.ayril(eski)
		if b.kimlik == "" || eski.kimlik != b.kimlik {
			eski.gonder(o{"type": "oturum-devralindi", "message": "Bu gruba aynı kişi olarak başka bir sekmede ya da cihazda girildi."})
		}
		eski.bitir(websocket.CloseNormalClosure, "")
	}
	// Bu bağlantı içeride başka bir adlaydı: o ad çıkar. Sesli kanaldaki yeri askıda da tutulmaz, dönecek
	// kimse yok.
	if b.ad != "" && b.ad != ad {
		g.sesCikar(b)
		g.ayril(b)
	}
	if b.istek != nil {
		g.istekKapat(b.istek, false) // kapıyı çaldıktan sonra anahtarıyla girdi
	}
	b.ad, b.sessiz, b.sagir, b.sunulan = ad, false, false, map[string]bool{}
	delete(b.sayaclar, "yazi")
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
		// frenine göre hesaplar (fren sıkıysa son kişi dakikalar sonra dönebilir).
		"girisAralikMs": a.girisAralik.Milliseconds(),
		"girisKova":     a.girisKova,
	})
	// Bu kişi bağlı değilken kapıyı çalanlar da ona sorulsun (yeni gelen ya da bağlantısı kopup dönen).
	for _, i := range g.istekler {
		b.gonder(i.duyuru())
	}
	g.durumYayinla()
}

// ayril: bağlantı adı bırakır. Sesli kanaldaysa yeri askıya alınır (ses P2P olduğu için konuşma bu sürede
// kesilmeyebilir); kendi isteğiyle çıkan zaten 'ses-cik' göndermiştir.
func (g *grup) ayril(b *baglanti) {
	if b.ad == "" {
		return
	}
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
	g.durumYayinla()
}

func (g *grup) baglantiKoptu(b *baglanti) {
	delete(g.baglantilar, b)
	if g.kapali {
		return
	}
	if b.istek != nil {
		g.istekKapat(b.istek, false)
	}
	g.ayril(b)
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
	if len(g.icerde) == 0 {
		b.girisRed("kimse-yok", "Şu an içeride kimse yok; biraz sonra tekrar dene.")
		return
	}
	// Bu bağlantının ve bu adın eski isteği düşer (adını düzeltip yeniden çalan kendi sınırına takılmasın).
	// Aynı adla başka biri bekliyorsa ona söylenir; yoksa karşılığı hiç gelmeyecek bir yanıtı beklerdi.
	for _, i := range slices.Clone(g.istekler) {
		if i.b != b && i.ad != ad {
			continue
		}
		g.istekKapat(i, false)
		if i.b != b {
			i.b.girisRed("yeni-istek", "Aynı adla yeni bir istek geldi; bu istek düştü.")
		}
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
	i := &istek{id: rastgeleHex(6), ad: ad, b: b, zaman: time.Now(), kayitli: kayitli}
	b.istek = i
	g.istekler = append(g.istekler, i)
	b.gonder(o{"type": "bekleniyor", "ad": ad, "anahtarGecersiz": anahtarGecersiz})
	g.herkes(i.duyuru(), nil)
	g.logla("%s izin istiyor (%d kişiye soruldu)", ad, len(g.icerde))
}

func girisIptal(b *baglanti, _ ileti) {
	if b.istek != nil {
		b.g.istekKapat(b.istek, false)
	}
}

// girisKarari: içerideki biri kabul/red verir.
func girisKarari(b *baglanti, m ileti) {
	g, id := b.g, m.metin("id")
	n := slices.IndexFunc(g.istekler, func(i *istek) bool { return i.id == id })
	if n < 0 {
		b.hata("Bu giriş isteği artık geçerli değil.")
		return
	}
	i := g.istekler[n]
	if !m.evet("kabul") {
		g.istekKapat(i, false)
		i.b.girisRed("reddedildi", "Giriş isteğin reddedildi.")
		g.logla("%s reddedildi (%s)", i.ad, b.ad)
		return
	}
	select {
	case <-i.b.bitti: // kapıyı çalan az önce vazgeçti: anahtar kimseye ulaşmayacak
		g.istekKapat(i, false)
		return
	default:
	}
	if !g.uye(i.ad) && len(g.uyeler) >= g.kisiLimiti {
		b.hata(fmt.Sprintf("Beyaz liste dolu (%d/%d); önce birini at.", len(g.uyeler), g.kisiLimiti))
		g.istekKapat(i, false)
		i.b.girisRed("dolu", fmt.Sprintf("Grup dolu (en fazla %d kişi).", g.kisiLimiti))
		return
	}
	if !g.uyeYap(i.b, i.ad, "kabul edildi ("+b.ad+")") {
		b.hata("Kişi kaydedilemedi; tekrar dene.") // istek duruyor
	}
}

// kapiyaBak: karar verilmeyen istekler ve giriş yapmadan duran bağlantılar düşer.
func (g *grup) kapiyaBak() {
	for _, i := range slices.Clone(g.istekler) {
		if time.Since(i.zaman) >= kapidaBekleme {
			g.istekKapat(i, false)
			i.b.girisRed("zaman-asimi", "İstek zaman aşımına düştü; tekrar dene.")
		}
	}
	for b := range g.baglantilar {
		if b.ad == "" && b.istek == nil && time.Since(b.acilis) > girissizSure {
			b.kopar()
		}
	}
}

// ---------------------------------------------------------------- beyaz liste

func beyazListe(b *baglanti, _ ileti) {
	kisiler, err := b.g.db.kisiler()
	if err != nil {
		panic(err)
	}
	b.gonder(o{"type": "beyaz-liste", "kisiler": kisiler, "maxKullanici": b.g.kisiLimiti})
}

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
	g.durumYayinla()
}
