package main

import (
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestGirmedenBosKomut(t *testing.T) {
	u := denemeUygulamasi(t)
	u.oturumVardi, u.bagli = false, false
	for _, s := range []string{"", "/", "/   "} {
		u.satirGeldi(s)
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

func TestDosyaYolundaArti(t *testing.T) {
	yol := filepath.Join(t.TempDir(), "C++ notları %20 (1).txt")
	if err := os.WriteFile(yol, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	if v := yolAc(dosyaAdresi(yol)); v != yol {
		t.Fatalf("%q", v)
	}
}

// dosyaAdresi: yolun file:// hali (dosya yöneticisinden yapıştırılınca böyle gelebilir).
func dosyaAdresi(yol string) string {
	if windowsMu {
		yol = "/" + filepath.ToSlash(yol)
	}
	return (&url.URL{Scheme: "file", Path: yol}).String()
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
		gun        float64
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
