package main

import (
	"encoding/json"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

// sayfa: bas..son numaralı mesajlar (JSON).
func sayfa(bas, son int) string {
	l := []Mesaj{}
	for i := bas; i <= son; i++ {
		l = append(l, Mesaj{ID: int64(i), Ad: "zeynep", Metin: fmt.Sprintf("mesaj %d", i), Zaman: 1_700_000_000_000 + int64(i)*60000})
	}
	b, _ := json.Marshal(l)
	return string(b)
}

// yenidenHazir: aynı gruba yeniden bağlanıldı.
const yenidenHazir = `{"type":"hazir","ad":"taha","grup":{"id":"g1","ad":"Arkadaşlar"},"anahtar":"a","kanallar":[{"id":"k1","ad":"genel","tur":"yazi"}],"kimler":[]}`

func mesajNolari(u *Uygulama) (l []int64) {
	for _, m := range u.mesajlar {
		l = append(l, m.ID)
	}
	return l
}

// aralikMi: mesajlar tam olarak bas..son mu (sıralı, eksiksiz).
func aralikMi(u *Uygulama, bas, son int64) bool {
	if int64(len(u.mesajlar)) != son-bas+1 {
		return false
	}
	for i, m := range u.mesajlar {
		if m.ID != bas+int64(i) {
			return false
		}
	}
	return true
}

// ---------------------------------------------------------------- komutlar

func TestGirmedenBosKomut(t *testing.T) {
	u := denemeUygulamasi(t)
	u.oturumVardi, u.bagli = false, false
	for _, s := range []string{"", "/", "/   "} {
		u.satirGeldi(s)
	}
}

// dosyaAdresi: yolun file:// hali (dosya yöneticisinden yapıştırılınca böyle gelebilir).
func dosyaAdresi(yol string) string {
	if windowsMu {
		yol = "/" + filepath.ToSlash(yol)
	}
	return (&url.URL{Scheme: "file", Path: yol}).String()
}

func TestDosyaYolundaArti(t *testing.T) {
	yol := filepath.Join(t.TempDir(), "C++ notları %20 (1).txt")
	if err := os.WriteFile(yol, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	if v := yolAc(dosyaAdresi(yol)); v != yol {
		t.Fatalf("%q", v)
	}
}

// Komut bölmesine sürüklenen dosya: bazı terminaller yolu tırnaksız yapıştırır ("/ev/resim.png").
func TestKomutBolmesineDosya(t *testing.T) {
	u := denemeUygulamasi(t)
	gidenleriTut(u)
	yol := filepath.Join(t.TempDir(), "resim.png")
	os.WriteFile(yol, []byte("x"), 0o600)
	for _, s := range []string{yol, "'" + yol + "'", yol + " "} {
		u.ui.soru = nil
		u.satirGeldi(s)
		if u.ui.soru == nil || !strings.Contains(u.ui.soru.metin, "paylaşılsın mı") {
			t.Fatalf("%q: sorulmadı (%s)", s, u.ekran.bildirim)
		}
	}
}

// Tab: boşluklu kanal adı, boşluklu ve kesme işaretli dosya yolları; tamamlanan yol doğru okunur.
func TestTamamlama(t *testing.T) {
	u := denemeUygulamasi(t)
	u.kanallar = append(u.kanallar, Kanal{ID: "k3", Ad: "Film Gecesi", Tur: "yazi"})
	u.kimler = append(u.kimler, "Ali Veli")
	for girdi, beklenen := range map[string]string{
		"kanall": "kanallar ", "/kanall": "/kanallar ", "git oy": "git oyun ", "ayar kal": "ayar kalite ",
		"/git Film G": "/git Film Gecesi ", "/git fi": "/git Film Gecesi ", "/kanal sil film ge": "/kanal sil Film Gecesi ",
		"/at Ali V": "/at Ali Veli ", "/seviye ali v": "/seviye Ali Veli ", "/seviye Ali Veli p": "/seviye Ali Veli paylaşım ",
	} {
		if y, _ := u.tamamla(girdi); y != beklenen {
			t.Errorf("%q → %q, beklenen %q", girdi, y, beklenen)
		}
	}
	// Büyük/küçük harfi farklı dosyalar: ortak baş uydurulmaz (yazılan yol var olmalı).
	harfler := t.TempDir()
	for _, ad := range []string{"Film1.mkv", "film2.mkv"} {
		os.WriteFile(filepath.Join(harfler, ad), nil, 0o600)
	}
	yolu, sayi := "/dosya "+harfler+"/", 2
	if windowsMu {
		yolu += "film" // orada harfin büyüğü küçüğü bir
	}
	if y, o := u.tamamla("/dosya " + harfler + "/"); !strings.EqualFold(y, yolu) || len(o) != sayi {
		t.Errorf("%q %v", y, o)
	}
	klasor := filepath.Join(t.TempDir(), "Ali'nin Arşivi")
	os.Mkdir(klasor, 0o755)
	dosya := filepath.Join(klasor, `tatil "2026" \ yaz.txt`)
	kacir := strings.NewReplacer(" ", `\ `, "'", `\'`).Replace
	girdiler := []string{"/dosya " + filepath.Dir(klasor) + "/Al", "/dosya " + kacir(klasor) + "/ta", "/dosya " + kacir(klasor[:len(klasor)-3]), `/dosya "` + klasor + `/ta`}
	if windowsMu {
		dosya = filepath.Join(klasor, "tatil 2026'da.txt")
		girdiler = []string{"/dosya " + filepath.Dir(klasor) + `\al`, `/dosya "` + klasor + `\TA`, `/dosya "` + klasor[:len(klasor)-3], `/dosya "` + klasor + `"\ta`}
	}
	os.WriteFile(dosya, []byte("x"), 0o600)
	for _, girdi := range girdiler {
		y, _ := u.tamamla(girdi)
		if strings.HasSuffix(y, "/") || strings.HasSuffix(y, `\`) { // klasör tamamlandı: içindeki dosya
			y, _ = u.tamamla(y)
		}
		yollar := yollariAyir(strings.TrimPrefix(y, "/dosya "))
		if len(yollar) != 1 || (yolAc(yollar[0]) != dosya && !strings.HasPrefix(girdi, `/dosya "`)) || !strings.HasPrefix(yolAc(yollar[0]), klasor) {
			t.Errorf("%q → %q → %q", girdi, y, yollar)
		}
	}
}

// Adları yalnızca Türkçe harfte ayrılan kişiler ve kanallar: yazılan hangisiyse o.
func TestBenzerAdlar(t *testing.T) {
	u := denemeUygulamasi(t)
	gidenler := gidenleriTut(u)
	u.kimler = []string{"taha", "cagla", "çağla"}
	u.kanallar = append(u.kanallar, Kanal{ID: "c1", Ad: "cay", Tur: "yazi"}, Kanal{ID: "c2", Ad: "çay", Tur: "yazi"})
	for _, ad := range []string{"cagla", "çağla", "ÇAĞLA"} {
		if v := u.kisiAdi(ad); trKucuk(v) != trKucuk(ad) {
			t.Errorf("kişi %q → %q", ad, v)
		}
	}
	for ad, id := range map[string]string{"cay": "c1", "çay": "c2", "#ÇAY": "c2"} {
		if k := u.kanalBul(ad, "yazi"); k == nil || k.ID != id {
			t.Errorf("kanal %q → %+v", ad, k)
		}
	}
	// Kapıdakilerden doğru kişi alınır.
	u.istekler = []istek{{id: "i1", ad: "Isil"}, {id: "i2", ad: "Işıl"}}
	u.satirGeldi("/kabul ışıl")
	if g := turleri(gidenler(), "giris-karari"); len(g) != 1 || g[0]["id"] != "i2" {
		t.Errorf("kabul: %v", g)
	}
	// Türkçe harf kullanmadan da bulunur (tek kişi uyuyorsa).
	u.istekler = []istek{{id: "i3", ad: "Şükrü"}}
	u.satirGeldi("/kabul sukru")
	if g := turleri(gidenler(), "giris-karari"); len(g) != 1 || g[0]["id"] != "i3" {
		t.Errorf("harfsiz kabul: %v", g)
	}
	// Hangisi olduğu belli değilse kimse seçilmez.
	u.istekler = []istek{{id: "i4", ad: "Çağla"}, {id: "i5", ad: "Cağla"}}
	u.satirGeldi("/kabul cagla")
	if g := turleri(gidenler(), "giris-karari"); len(g) != 0 || len(u.istekler) != 2 {
		t.Errorf("belirsiz kabul: %v", g)
	}
}

func TestTemizleKomutu(t *testing.T) {
	u := denemeUygulamasi(t)
	gidenler := gidenleriTut(u)
	u.kanallar = append(u.kanallar, Kanal{ID: "k3", Ad: "Film Gecesi", Tur: "yazi"}, Kanal{ID: "k4", Ad: "Oda", Tur: "yazi"}, Kanal{ID: "k5", Ad: "Oda 5", Tur: "yazi"})
	for _, d := range []struct {
		arg, kanal string
		gun        int
	}{
		{"", "", 0}, {"1", "", 1}, {"#oyun", "k2", 0}, {"oyun 1", "k2", 1}, {"1 oyun", "k2", 1},
		{"Film Gecesi", "k3", 0}, {"#Film Gecesi 1", "k3", 1}, {"Oda 5", "k5", 0}, {"Oda 1", "k4", 1}, {"Oda 5 1", "k5", 1},
	} {
		u.ui.soru = nil
		u.satirGeldi("/temizle " + d.arg)
		if u.ui.soru == nil {
			t.Errorf("%q: onay sorulmadı (%s)", d.arg, u.ekran.bildirim)
			continue
		}
		u.satirGeldi("e")
		islet(u)
		g := turleri(gidenler(), "sohbet-temizle")
		if len(g) != 1 || g[0]["kanal"] != d.kanal || g[0]["gun"] != d.gun {
			t.Errorf("%q: %v", d.arg, g)
		}
	}
	// Olmayan kanal; sunucunun kabul etmediği süre (onaydan sonra "geçersiz" demesin; -5 "bütün mesajlar"
	// gibi soruluyordu).
	for _, arg := range []string{"yokböylebirkanal 1", "-5", "7", "oyun 7", "7 oyun", "Oda 6"} {
		u.ui.soru = nil
		u.satirGeldi("/temizle " + arg)
		if u.ui.soru != nil {
			t.Errorf("%q: onay soruldu: %s", arg, u.ui.soru.metin)
		}
	}
}

// "/paylaş ses" (aygıtsız) /ayar paylaşım-aygıt ile seçileni kullanır, unutmaz.
func TestPaylasimAygiti(t *testing.T) {
	u := denemeUygulamasi(t)
	u.ayar.Ses.YayinAygit = "alsa_input.usb"
	u.satirGeldi("/paylaş ses")
	if u.ayar.Ses.YayinAygit != "alsa_input.usb" {
		t.Fatalf("seçili aygıt unutuldu: %q", u.ayar.Ses.YayinAygit)
	}
}

// ---------------------------------------------------------------- sohbet

func TestBahsetme(t *testing.T) {
	u := denemeUygulamasi(t)
	for _, d := range []struct {
		ben, metin string
		var_       bool
	}{
		{"taha", "selam @taha", true}, {"taha", "@taha.", true}, {"taha", "@taha, @ali", true}, {"taha", "@TAHA!", true},
		{"taha", "@taha'nın", true}, {"taha", "(@taha)", true}, {"taha", "@tahakan", false}, {"taha", "@taha.can", false}, {"taha", "@taha-2", false},
		{"taha", "ben@taha.com", false}, {"taha", "taha", false}, {"taha", "https://x.com/@taha", false},
		{"Ali Veli", "merhaba @Ali Veli nasılsın", true}, {"Ali Veli", "@Ali", false}, {"Işıl", "@ışıl", true}, {"İlk", "@ilk", true},
	} {
		u.ben = d.ben
		if u.bahsediyorMu(d.metin) != d.var_ {
			t.Errorf("%s: %q → %v", d.ben, d.metin, !d.var_)
		}
	}
	u.ben = "Ali Veli"
	if s := u.metinCiz("bak @ali veli."); !strings.Contains(s, u.ui.Vurgu("@ali veli")+".") {
		t.Errorf("vurgu: %q", s)
	}
}

func TestBaglantilar(t *testing.T) {
	u := denemeUygulamasi(t)
	for _, d := range [][2]string{
		{"https://tr.wikipedia.org/wiki/Mersin_(il)", "https://tr.wikipedia.org/wiki/Mersin_(il)"},
		{"(bkz. https://ornek.com/a)", "https://ornek.com/a"}, {"https://ornek.com/a, sonra", "https://ornek.com/a"},
		{"[https://ornek.com/x[1]]", "https://ornek.com/x[1]"}, {"https://ornek.com/@taha?a=1.", "https://ornek.com/@taha?a=1"},
	} {
		if s := u.metinCiz(d[0]); !strings.Contains(s, u.ui.Baglanti(d[1])) {
			t.Errorf("%q → %q", d[0], s)
		}
	}
	if s := u.metinCiz("http://) değil"); strings.Contains(s, "\x1b]8") {
		t.Errorf("boş adres bağlantı oldu: %q", s)
	}
}

// Bağlantı koptuğu sırada silinen mesajlar yeniden bağlanınca gider.
func TestKopukkenSilinenler(t *testing.T) {
	u := denemeUygulamasi(t)
	gidenleriTut(u)
	gelsin(t, u, yenidenHazir)
	gelsin(t, u, `{"type":"gecmis","kanal":"k1","once":0,"ilk":41,"mesajlar":%s}`, sayfa(41, 60))
	if !aralikMi(u, 41, 60) || !u.gecmisBitti {
		t.Fatalf("kalan: %v, bitti %v", mesajNolari(u), u.gecmisBitti)
	}
	// Kanal tümüyle temizlenmiş.
	gelsin(t, u, yenidenHazir)
	gelsin(t, u, `{"type":"gecmis","kanal":"k1","once":0,"ilk":0,"mesajlar":[]}`)
	if len(u.mesajlar) != 0 {
		t.Fatalf("kalan: %v", mesajNolari(u))
	}
}

// Yeniden bağlanınca kaçırılanların sayfasından önce canlı bir mesaj düşerse de hiçbiri kaybolmaz.
func TestKacirilanlarCanliyla(t *testing.T) {
	u := denemeUygulamasi(t)
	gidenleriTut(u)
	gelsin(t, u, yenidenHazir)
	gelsin(t, u, `{"type":"yazi","kanal":"k1","mesaj":{"id":71,"ad":"ali","metin":"canlı","zaman":%d}}`, time.Now().UnixMilli())
	gelsin(t, u, `{"type":"gecmis","kanal":"k1","once":0,"ilk":1,"mesajlar":%s}`, sayfa(22, 71))
	if !aralikMi(u, 1, 71) {
		t.Fatalf("%v", mesajNolari(u))
	}
}

// Kopukken bir sayfadan çok mesaj gelmiş: arada fark edilmeyen bir boşluk kalmaz.
func TestKacirilanlarCok(t *testing.T) {
	u := denemeUygulamasi(t)
	gidenler := gidenleriTut(u)
	u.gecmisBitti = true
	gelsin(t, u, yenidenHazir)
	gelsin(t, u, `{"type":"gecmis","kanal":"k1","once":0,"ilk":1,"mesajlar":%s}`, sayfa(101, 150))
	if !aralikMi(u, 101, 150) || u.gecmisBitti {
		t.Fatalf("%v, bitti %v", mesajNolari(u), u.gecmisBitti)
	}
	// Eskiler yukarı kaydırınca eksiksiz gelir.
	gidenler()
	u.gecmisIste(u.mesajlar[0].ID, 0)
	if g := turleri(gidenler(), "gecmis"); len(g) != 1 || g[0]["once"] != int64(101) {
		t.Fatalf("istek: %v", g)
	}
	gelsin(t, u, `{"type":"gecmis","kanal":"k1","once":101,"ilk":1,"mesajlar":%s}`, sayfa(51, 100))
	if !aralikMi(u, 51, 150) {
		t.Fatalf("%v", mesajNolari(u))
	}
}

// Eskisi var denmişken o arada silinmiş (1 haftayı doldurmuş): başa gelindiği anlaşılır, geçmiş durmadan
// yeniden istenmez.
func TestEskilerSilinince(t *testing.T) {
	u := denemeUygulamasi(t)
	gidenler := gidenleriTut(u)
	e := u.ekran
	e.boyutla(160, 120)
	u.kanalSec("k2")
	gelsin(t, u, `{"type":"gecmis","kanal":"k2","once":0,"ilk":1,"mesajlar":%s}`, sayfa(11, 60))
	gidenler()
	istek := 0
	for i := 0; i < 5; i++ {
		e.olustur()
		if g := turleri(gidenler(), "gecmis"); len(g) > 0 {
			istek++
			gelsin(t, u, `{"type":"gecmis","kanal":"k2","once":%v,"ilk":11,"mesajlar":[]}`, g[0]["once"])
		}
	}
	if istek != 1 || !u.gecmisBitti {
		t.Fatalf("%d kez istendi, bitti %v", istek, u.gecmisBitti)
	}
}

// Çok mesaj birikince eskiler bellekten atılır; atılanlar kanalın başı sanılmaz.
func TestEskilerAtilinca(t *testing.T) {
	u := denemeUygulamasi(t)
	u.mesajlar, u.gecmisBitti = nil, true
	for i := 1; i <= 2005; i++ {
		u.mesajGeldi("k1", Mesaj{ID: int64(i), Ad: "ali", Metin: "x", Zaman: time.Now().UnixMilli()})
	}
	if len(u.mesajlar) > 2000 || u.gecmisBitti {
		t.Fatalf("%d mesaj, bitti %v", len(u.mesajlar), u.gecmisBitti)
	}
}

// Geçmişe bakarken alta eklenen kaçırılmış mesajlar okunan yeri kaydırmaz.
func TestKaydirmaYeriKorunur(t *testing.T) {
	u := denemeUygulamasi(t)
	gidenleriTut(u)
	e := u.ekran
	e.boyutla(160, 20)
	e.olustur()
	e.tus("sayfa-yukari")
	govde := func() string {
		s, _ := e.olustur()
		return renksiz(strings.Join(s[1:len(s)-2], "\n"))
	}
	gelsin(t, u, yenidenHazir) // kenar çubuğu (kanallar, kişiler) değişir
	once := govde()
	gelsin(t, u, `{"type":"gecmis","kanal":"k1","once":0,"ilk":1,"mesajlar":%s}`, sayfa(31, 80))
	if sonra := govde(); sonra != once {
		t.Fatalf("görünen yer kaydı:\n%s\n---\n%s", once, sonra)
	}
	if e.yeniAltta != 20 {
		t.Fatalf("yeni mesaj sayısı %d", e.yeniAltta)
	}
}

// ---------------------------------------------------------------- yazılan kaybolmaz

func TestYazilanKaybolmaz(t *testing.T) {
	u := denemeUygulamasi(t)
	gidenler := gidenleriTut(u)
	e := u.ekran
	kutu := e.girdi.metin

	// Bağlantı yokken Enter: yazılan durur.
	u.bagli = false
	yaz(e, "kopukken yazdım")
	if kutu() != "kopukken yazdım" {
		t.Errorf("kopukken: %q", kutu())
	}
	// Kapıda beklerken de.
	u.oturumVardi, u.bekleyenIstek = false, true
	yaz(e, "kapıdayken yazdım")
	if kutu() != "kapıdayken yazdım" {
		t.Errorf("kapıda: %q", kutu())
	}
	u.bagli, u.oturumVardi, u.bekleyenIstek = true, true, false

	// Çok uzun: kesilmez, gönderilmez.
	uzun := strings.Repeat("a", 2001)
	yaz(e, uzun)
	if kutu() != uzun || len(turleri(gidenler(), "yazi")) != 0 {
		t.Errorf("uzun mesaj: kutuda %d harf", len(kutu()))
	}
	// Sınır sunucununki gibi (UTF-16): emoji iki sayılır.
	yaz(e, strings.Repeat("😀", 1001))
	if len(turleri(gidenler(), "yazi")) != 0 {
		t.Error("2002 birimlik mesaj gönderildi (sunucu sonunu keserdi)")
	}

	// Sunucu kaydetmedi (çok hızlı): geri gelir; o arada yazılmaya başlanan da durur.
	yaz(e, "bir")
	yaz(e, "iki")
	yaz(e, "üç")
	if g := turleri(gidenler(), "yazi"); len(g) != 3 {
		t.Fatalf("giden: %v", g)
	}
	e.girdi.koy("dört")
	gelsin(t, u, `{"type":"yazi","kanal":"k1","mesaj":{"id":900,"ad":"taha","metin":"bir","zaman":%d}}`, time.Now().UnixMilli())
	gelsin(t, u, `{"type":"hata","message":"Çok hızlı yazıyorsun; birkaç saniye bekle.","kod":"yazi-red"}`)
	gelsin(t, u, `{"type":"hata","message":"Çok hızlı yazıyorsun; birkaç saniye bekle.","kod":"yazi-red"}`)
	if kutu() != "iki\nüç\ndört" || e.girdi.imlec != len(e.girdi.yazi) {
		t.Errorf("reddedilenler: %q (imleç %d)", kutu(), e.girdi.imlec)
	}

	// Kutu boşken de sıra değişmez.
	e.girdi.koy("")
	yaz(e, "beş")
	yaz(e, "altı")
	gelsin(t, u, `{"type":"hata","message":"Çok hızlı yazıyorsun.","kod":"yazi-red"}`)
	gelsin(t, u, `{"type":"hata","message":"Çok hızlı yazıyorsun.","kod":"yazi-red"}`)
	if kutu() != "beş\naltı" {
		t.Errorf("boş kutuya geri konanlar: %q", kutu())
	}
	e.girdi.koy("")

	// Soru sorulurken (ör. ad) yazılmakta olan mesaj kenara konur, cevaptan sonra geri gelir.
	e.girdi.koy("yarım kalan")
	cevap := ""
	e.Sor("Adın:", func(c string) { cevap = c }, nil)
	e.yaz("a")
	e.tus("enter")
	if cevap != "a" || kutu() != "yarım kalan" {
		t.Errorf("soru: cevap %q, kutu %q", cevap, kutu())
	}
	e.Sor("Emin misin?", nil, func() { cevap = "vazgeçti" })
	e.tus("esc")
	if cevap != "vazgeçti" || kutu() != "yarım kalan" {
		t.Errorf("Esc: cevap %q, kutu %q", cevap, kutu())
	}
}

// Bağlantı koparken yolda olan mesaj: sohbete düştüyse tamam, düşmediyse kutuya geri gelir.
func TestYoldaKopan(t *testing.T) {
	u := denemeUygulamasi(t)
	gidenleriTut(u)
	e := u.ekran
	yaz(e, "ulaşan")
	yaz(e, "ulaşmayan")
	gelsin(t, u, yenidenHazir)
	gelsin(t, u, `{"type":"gecmis","kanal":"k1","once":0,"ilk":1,"mesajlar":[{"id":60,"ad":"zeynep","metin":"mesaj 60","zaman":1},{"id":61,"ad":"taha","metin":"ulaşan","zaman":2}]}`)
	if s := e.girdi.metin(); s != "ulaşmayan" {
		t.Fatalf("kutuda %q", s)
	}
}

// ---------------------------------------------------------------- sunucu bağlantısı

// Çıkarken sesli kanaldan ayrılındığı sunucuya ulaşır (yoksa kanaldakiler "bağlantısı koptu" görür).
func TestCikarkenSesCik(t *testing.T) {
	s := sahteSunucuAc(t)
	for i := 0; i < 20; i++ {
		u := denemeUygulamasi(t)
		u.ayar.Sunucu = s.adres
		u.bagli, u.oturumVardi = false, false
		u.baglan()
		s.bekle(t, u, "giris")
		s.yolla(t, i, hazirIletisi)
		donene(t, u, "giriş", func() bool { return u.bagli })
		u.sesKanal = "s1"
		u.bitir(nil)
		s.bekle(t, u, "ses-cik")
	}
}

// Art arda iki bağlanma (ör. /bağlan ile yeniden bağlanma zamanlayıcısı): tek bağlantı kalır.
func TestCiftBaglanma(t *testing.T) {
	s := sahteSunucuAc(t)
	u := denemeUygulamasi(t)
	u.ayar.Sunucu = s.adres
	u.bagli, u.oturumVardi = false, false
	u.baglan()
	u.baglan()
	donene(t, u, "iki bağlantı", func() bool { n, _ := s.sayilar(); return n == 2 })
	donene(t, u, "fazlası kapandı", func() bool { _, a := s.sayilar(); return a == 1 })
	s.bekle(t, u, "giris")
	if u.ws == nil {
		t.Fatal("bağlantı yok")
	}
}

// Giriş yanıtı ya da kapıdaki karar beklenirken bağlantı ölürse (hiçbir şey gelmez) yoklanır, yeniden
// bağlanılır; TCP bunu dakikalarca fark etmeyebilir.
func TestGirmedenOlenBaglanti(t *testing.T) {
	eski := canlilikYaniti
	canlilikYaniti = 50 * time.Millisecond
	t.Cleanup(func() { canlilikYaniti = eski })
	s := sahteSunucuAc(t)
	u := denemeUygulamasi(t)
	u.ayar.Sunucu = s.adres
	u.bagli, u.oturumVardi = false, false
	u.baglan()
	s.bekle(t, u, "giris")
	u.canlilikDenetle()
	if u.canlilik != nil {
		t.Fatal("yeni açılan bağlantı hemen yoklandı")
	}
	u.sonSunucu = time.Now().Add(-26 * time.Second)
	u.canlilikDenetle()
	s.bekle(t, u, "ping")
	donene(t, u, "yeniden bağlanma", func() bool { n, _ := s.sayilar(); return n == 2 })

	// Kapıda beklerken: istek düşmüştür, ad yeniden sorulur.
	s.bekle(t, u, "giris")
	s.yolla(t, 1, `{"type":"bekleniyor","anahtarGecersiz":false}`)
	donene(t, u, "kapıda", func() bool { return u.bekleyenIstek })
	u.sonSunucu = time.Now().Add(-26 * time.Second)
	u.canlilikDenetle()
	s.bekle(t, u, "ping")
	donene(t, u, "istek düştü", func() bool { return !u.bekleyenIstek && u.ws == nil && u.ekran.soru != nil })
}

// Kanala girerken vazgeçilir (/ses, hemen ardından /ayrıl): sunucunun yanıtı sonra gelirse girilmez.
func TestVazgecilenKanal(t *testing.T) {
	t.Setenv("PULSE_SERVER", "unix:/olmayan")
	u := denemeUygulamasi(t)
	gidenler := gidenleriTut(u)
	const girdi = `{"type":"ses-girdi","kanal":"s1","kisiler":[]}`
	u.sesAc("s1")
	u.sesKapat(true)
	gelsin(t, u, girdi)
	if u.sesKanal != "" || len(turleri(gidenler(), "ses-cik")) != 1 {
		t.Fatalf("vazgeçilen kanala girildi: %q", u.sesKanal)
	}
	u.sesAc("s1")
	gelsin(t, u, girdi)
	if u.sesKanal != "s1" {
		t.Fatal("sonra yeniden girilemedi")
	}
	u.sesKapat(true)
}

// Kanala girişten vazgeçip hemen yeniden girince, ilk girişin süresi dolduğunda ikincisi iptal olmaz
// (mikrofon ve hoparlör kapanıyordu).
func TestYenidenGirisSuresi(t *testing.T) {
	t.Setenv("PULSE_SERVER", "unix:/olmayan")
	defer func(s time.Duration) { girisSuresi = s }(girisSuresi)
	girisSuresi = 300 * time.Millisecond
	u := denemeUygulamasi(t)
	gidenleriTut(u)
	u.sesAc("s1")
	u.sesKapat(true)
	time.Sleep(200 * time.Millisecond)
	u.sesAc("s1")
	bas := time.Now()
	donene(t, u, "ilk girişin süresi doldu", func() bool { return time.Since(bas) > 200*time.Millisecond })
	if !u.sesGiriliyor {
		t.Fatal("ikinci giriş, ilkinin süresi dolunca iptal edildi")
	}
	donene(t, u, "yanıt gelmeyince vazgeçilir", func() bool { return !u.sesGiriliyor })
}

// Yeniden bağlanırken giriş "kanala dönüyorum" der. Yanıtı gelmeden kanaldan ayrılan, sunucudaki
// askıdaki yerini bırakır (bir dakika kanalda görünüyordu).
func TestBaglanirkenAyrilan(t *testing.T) {
	t.Setenv("PULSE_SERVER", "unix:/olmayan")
	s := sahteSunucuAc(t)
	for i, ayril := range []bool{true, false} {
		u := denemeUygulamasi(t)
		u.ayar.Sunucu = s.adres
		u.bagli = false
		u.sesKanal = "s1"
		u.baglan()
		if g := s.bekle(t, u, "giris"); g["ses"] != "s1" {
			t.Fatalf("giriş: %v", g)
		}
		tur := "ses-gir"
		if ayril {
			u.sesKapat(true)
			tur = "ses-cik"
		}
		s.yolla(t, i, hazirIletisi)
		s.bekle(t, u, tur)
		u.sesKapat(false)
	}
}

// Okunmamış mesajı olan kanal silinince sayısı da gider (sekme başlığındaki toplamda kalmasın).
func TestSilinenKanalinOkunmamislari(t *testing.T) {
	u := denemeUygulamasi(t)
	gidenleriTut(u)
	u.okunmamis["k2"], u.bahsedilen["k2"] = 3, true
	gelsin(t, u, `{"type":"kanallar","kanallar":[{"id":"k1","ad":"genel","tur":"yazi"},{"id":"s1","ad":"Sesli","tur":"ses"}]}`)
	if len(u.okunmamis) != 0 || len(u.bahsedilen) != 0 {
		t.Fatalf("silinen kanalın okunmamışları duruyor: %v %v", u.okunmamis, u.bahsedilen)
	}
}

func TestTurnSifresiTazelenir(t *testing.T) {
	u := denemeUygulamasi(t)
	gidenler := gidenleriTut(u)
	u.iceAyarla(json.RawMessage(`{"iceServers":[{"urls":["stun:1.2.3.4:3478"]},{"urls":["turn:1.2.3.4:3478?transport=udp"],"username":"k","credential":"s"}]}`))
	if len(u.ice) != 2 || u.ice[1].Username != "k" || u.ice[1].Credential != "s" {
		t.Fatalf("%+v", u.ice)
	}
	u.iceTazele()
	if g := gidenler(); len(g) != 0 {
		t.Fatalf("şifre taze: %v", g)
	}
	// Bir günde geçersiz olur; program günlerce açık kalabilir.
	u.iceZamani = time.Now().Add(-7 * time.Hour)
	u.iceTazele()
	u.iceTazele()
	if g := turleri(gidenler(), "ice-iste"); len(g) != 1 {
		t.Fatalf("%d kez istendi", len(g))
	}
}

// Beyaz listenin sınırı sunucunun söylediğidir (küçültülünce eski, büyük sınır yazılıyordu).
func TestBeyazListeSiniri(t *testing.T) {
	u := denemeUygulamasi(t)
	gidenleriTut(u)
	u.maxKullanici = 20
	gelsin(t, u, `{"type":"kimler","kimler":["taha"],"beyazListeAdlari":["ali","taha"],"maxKullanici":5}`)
	u.kKisiler("")
	if s := komutlarda(u); !strings.Contains(s, "Beyaz liste 2/5") {
		t.Fatal(s)
	}
}

// Sunucu her güncellendiğinde sürüme bir kez bakılır (6 saatlik yeni bir denetim döngüsü başlamaz).
func TestSunucuGuncellenince(t *testing.T) {
	u := denemeUygulamasi(t)
	gidenleriTut(u)
	u.sunucuSurumu = "v0"
	once := runtime.NumGoroutine()
	for i := 1; i <= 20; i++ {
		gelsin(t, u, `{"type":"hazir","ad":"taha","surum":"v%d","grup":{"id":"g1","ad":"Arkadaşlar"},"anahtar":"a","kanallar":[{"id":"k1","ad":"genel","tur":"yazi"}],"kimler":[]}`, i)
	}
	donene(t, u, "denetimler bitmedi", func() bool { return runtime.NumGoroutine() <= once+2 })
}

// Yalnızca eskiler temizlendiyse okunmamış sayıları durur; her şey silindiyse sıfırlanır.
func TestTemizlikteOkunmamislar(t *testing.T) {
	u := denemeUygulamasi(t)
	gidenleriTut(u)
	u.okunmamis["k2"], u.bahsedilen["k2"] = 3, true
	gelsin(t, u, `{"type":"sohbet-temizlendi","kanal":"","once":1000,"ad":"ali","silinen":10}`)
	if u.okunmamis["k2"] != 3 || !u.bahsedilen["k2"] {
		t.Fatal("eskiler silinince okunmamışlar da silindi")
	}
	gelsin(t, u, `{"type":"sohbet-temizlendi","kanal":"k2","once":0,"ad":"ali","silinen":10}`)
	if u.okunmamis["k2"] != 0 || u.bahsedilen["k2"] {
		t.Fatal("temizlenen kanalın okunmamışları duruyor")
	}
}

// Aynı adla yeniden kapıyı çalınca eskisi "yeni-istek" ile düşer: ad yeniden sorulur.
func TestYeniIstekReddi(t *testing.T) {
	u := denemeUygulamasi(t)
	u.oturumVardi, u.bagli, u.bekleyenIstek, u.ws = false, false, true, nil
	gelsin(t, u, `{"type":"giris-red","kod":"yeni-istek","message":"Aynı adla yeni bir istek geldi."}`)
	if u.ekran.soru == nil || !strings.Contains(u.ekran.soru.metin, "Adın") {
		t.Fatal("ad sorulmadı")
	}
}
