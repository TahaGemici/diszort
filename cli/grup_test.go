package main

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

const (
	ikiGrup = `[{"id":"g1","ad":"Arkadaşlar","cevrimici":2,"davet":false},{"id":"g2","ad":"Oyun Gecesi","cevrimici":0,"davet":true}]`
	hazirG2 = `{"type":"hazir","ad":"taha","grup":{"id":"g2","ad":"Oyun Gecesi"},"anahtar":"b","kanallar":[{"id":"k1","ad":"genel","tur":"yazi"},{"id":"s1","ad":"Sesli","tur":"ses"}],"kimler":[{"ad":"taha"}]}`
)

// yeniAcilan: hiçbir gruba girmemiş bir tam ekran uygulaması, sahte sunucuya bağlı.
func yeniAcilan(t *testing.T, s *sahteSunucu) *Uygulama {
	t.Helper()
	eski := listeAraligi
	listeAraligi = 20 * time.Millisecond
	t.Cleanup(func() { listeAraligi = eski })
	t.Setenv("PULSE_SERVER", "unix:/olmayan")
	u := yeniUygulama(&Ayar{Sunucu: s.adres, yol: filepath.Join(t.TempDir(), "diszort.json")}, false, true, nil)
	u.ekran.gen, u.ekran.yuk = 100, 24
	t.Cleanup(u.gruptanCik)
	return u
}

func ekrani(u *Uygulama) string { return renksiz(strings.Join(u.ekran.olustur(), "\n")) }

func gorunsun(t *testing.T, u *Uygulama, ne string) {
	t.Helper()
	son := ""
	defer func() {
		if t.Failed() {
			t.Logf("ekran:\n%s", son)
		}
	}()
	donene(t, u, "ekranda "+ne, func() bool { son = ekrani(u); return strings.Contains(son, ne) })
}

func TestGrupBul(t *testing.T) {
	u := denemeUygulamasi(t)
	u.gruplar = []Grup{{ID: "a", Ad: "Arkadaşlar"}, {ID: "b", Ad: "Oyun"}, {ID: "c", Ad: "Oyun Gecesi"}, {ID: "d", Ad: "1. Sınıf"}}
	for ara, id := range map[string]string{
		"1": "a", "4": "d", "5": "", "0": "", "1.": "d", "Arkadaşlar": "a", "arkadaslar": "a", "ark": "a",
		"oyun": "b", "OYUN G": "c", "oy": "", "yok": "",
	} {
		g := u.grupBul(ara)
		if (g == nil) != (id == "") || g != nil && g.ID != id {
			t.Errorf("%q → %+v, beklenen %q", ara, g, id)
		}
	}
}

// İlk açılış: gruplar görünür, seçilir, ad sorulur; boş gruba davet koduyla girilir. Sonraki açılışta doğrudan
// o gruba, anahtarıyla.
func TestGrubaIlkGiris(t *testing.T) {
	s := sahteSunucuAc(t)
	u := yeniAcilan(t, s)
	e := u.ekran
	u.basla()
	gorunsun(t, u, "Gruplar alınıyor…")
	donene(t, u, "ulaşılamadığı yazıldı", func() bool { return strings.Contains(e.bildirim, "ulaşılamadı") })
	s.grupListesi(ikiGrup)
	gorunsun(t, u, "1  Arkadaşlar · 2 çevrimiçi")
	gorunsun(t, u, "2  Oyun Gecesi · davet koduyla girilir")
	if ekran := ekrani(u); !strings.Contains(ekran, "Hangi grup?") || strings.Contains(ekran, "YAZILI") {
		t.Fatalf("seçim ekranı:\n%s", ekran)
	}
	// Liste kendiliğinden tazelenir; yazılmakta olan cevap silinmez.
	e.harf('4')
	s.grupListesi(strings.Replace(ikiGrup, "]", `,{"id":"g3","ad":"Yeni Açılan","cevrimici":0,"davet":true}]`, 1))
	gorunsun(t, u, "3  Yeni Açılan")
	if string(e.girdi) != "4" {
		t.Fatalf("yazılan silindi: %q", string(e.girdi))
	}
	yaz(e, "4")
	gorunsun(t, u, "Böyle bir grup yok: 4")
	yaz(e, "oyun gecesi")
	gorunsun(t, u, "Oyun Gecesi grubuna giriliyor")
	gorunsun(t, u, "Adın")
	yaz(e, "  ")
	gorunsun(t, u, "Bir ad yaz.")
	yaz(e, "taha")
	gorunsun(t, u, "Davet kodu")
	if n, _ := s.sayilar(); n != 0 {
		t.Fatal("kod yazılmadan bağlanıldı")
	}
	yaz(e, "yanlış")
	if g := s.bekle(t, u, "giris"); s.grubu(0) != "g2" || g["ad"] != "taha" || g["davet"] != "yanlış" || g["anahtar"] != "" {
		t.Fatalf("grup %q, giriş %v", s.grubu(0), g)
	}
	s.yolla(t, 0, `{"type":"giris-red","kod":"davet","message":"Davet kodu yanlış."}`)
	gorunsun(t, u, "Davet kodu yanlış.")
	yaz(e, "ABCD-EFGH")
	if g := s.bekle(t, u, "giris"); g["ad"] != "taha" || g["davet"] != "ABCD-EFGH" {
		t.Fatalf("giriş %v", g)
	}
	s.yolla(t, 1, hazirG2)
	gorunsun(t, u, "Girdin: Oyun Gecesi · taha")
	gorunsun(t, u, "ÇEVRİMİÇİ · 1")

	a, err := ayarOku(u.ayar.yol)
	if err != nil || a.Grup != "g2" || a.Ad != "taha" || a.grup("g2").Anahtar != "b" {
		t.Fatalf("ayar: %+v %v", a, err)
	}
	u.gruptanCik()
	u = yeniUygulama(a, false, true, nil)
	t.Cleanup(u.gruptanCik)
	u.basla()
	if g := s.bekle(t, u, "giris"); s.grubu(2) != "g2" || g["anahtar"] != "b" || g["davet"] != "" || u.ekran.soru != nil {
		t.Fatalf("yeniden açılış: grup %q, giriş %v", s.grubu(2), g)
	}
}

// Adres grubu da söylüyorsa liste sorulmaz; grup artık yoksa listeye dönülür. Esc de listeye döner.
func TestGrupAdresten(t *testing.T) {
	s := sahteSunucuAc(t)
	s.grupListesi(ikiGrup)
	u := yeniAcilan(t, s)
	u.ayar.Grup = "g1"
	u.basla()
	gorunsun(t, u, "Adın")
	gorunsun(t, u, "Arkadaşlar grubuna giriliyor") // adı listeden öğrenildi
	u.ekran.tus("esc")
	gorunsun(t, u, "Hangi grup?")
	yaz(u.ekran, "1")
	yaz(u.ekran, "taha")
	s.bekle(t, u, "giris")
	s.yolla(t, 0, `{"type":"giris-red","kod":"grup-yok","message":"Bu grup artık yok."}`)
	gorunsun(t, u, "Bu grup artık yok.")
	gorunsun(t, u, "2  Oyun Gecesi")
}

// Boş bir gruba girerken bu arada başkası girmiş: kapı çalınır; içeridekiler kabul edince girilir.
func TestKapidaBekleyen(t *testing.T) {
	s := sahteSunucuAc(t)
	s.grupListesi(ikiGrup)
	u := yeniAcilan(t, s)
	u.basla()
	gorunsun(t, u, "2  Oyun Gecesi")
	yaz(u.ekran, "2")
	yaz(u.ekran, "taha")
	gorunsun(t, u, "Davet kodu")
	yaz(u.ekran, "") // boş Enter soruyu cevaplar: kod yok
	if g := s.bekle(t, u, "giris"); g["davet"] != "" {
		t.Fatalf("giriş %v", g)
	}
	s.yolla(t, 0, `{"type":"bekleniyor","ad":"taha"}`)
	gorunsun(t, u, "izin bekleniyor")
	// Vazgeçilir: sunucuya söylenir; yeniden istenebilir.
	u.konsolSatiri("iptal")
	s.bekle(t, u, "giris-iptal")
	gorunsun(t, u, "Bağlı değil")
	u.konsolSatiri("bağlan")
	gorunsun(t, u, "Adın [taha]")
	yaz(u.ekran, "")
	gorunsun(t, u, "Davet kodu")
	yaz(u.ekran, "")
	s.bekle(t, u, "giris")
	s.yolla(t, 1, `{"type":"bekleniyor","ad":"taha"}`)
	s.yolla(t, 1, hazirG2)
	gorunsun(t, u, "Girdin: Oyun Gecesi")
}

// Gruplar arası geçiş: her grubun anahtarı, mesajları ve yarım kalan yazısı ayrı; eskisinden hiçbir şey
// yenisine sızmaz.
func TestGrupGecisi(t *testing.T) {
	s := sahteSunucuAc(t)
	s.grupListesi(ikiGrup)
	u := yeniAcilan(t, s)
	u.ayar.Grup = "g1"
	u.ayar.grup("g1").Anahtar, u.ayar.grup("g2").Anahtar = "a", "b"
	k := &sahteKonsol{}
	u.ui.konsol = k
	u.basla()
	if g := s.bekle(t, u, "giris"); g["anahtar"] != "a" {
		t.Fatalf("giriş %v", g)
	}
	s.yolla(t, 0, hazirIletisi)
	gorunsun(t, u, "Girdin: Arkadaşlar")
	s.yolla(t, 0, `{"type":"yazi","kanal":"k1","mesaj":{"id":1,"ad":"ali","metin":"birinci grubun mesajı","zaman":1}}`)
	gorunsun(t, u, "birinci grubun mesajı")
	yol := filepath.Join(t.TempDir(), "a.txt")
	os.WriteFile(yol, []byte("x"), 0o600)
	u.dosyalariPaylas([]string{yol})
	s.bekle(t, u, "dosya-paylas")
	u.konsolSatiri("gruplar")
	donene(t, u, "liste konsola yazıldı", func() bool {
		return strings.Contains(renksiz(k.String()), "1. Arkadaşlar · buradasın · 2 çevrimiçi") && strings.Contains(renksiz(k.String()), "2. Oyun Gecesi · üyesin · davet koduyla girilir")
	})
	u.konsolSatiri("grup 1")
	if !strings.Contains(u.ekran.bildirim, "Zaten Arkadaşlar") {
		t.Fatalf("aynı grup: %s", u.ekran.bildirim)
	}
	u.ekran.girdiKoy("yarım kalan")
	u.konsolSatiri("temizle") // onayı beklenirken geçilir
	temizlik := u.ui.soru.cevap
	eski := u.ws
	u.konsolSatiri("grup oyun")
	if s := renksiz(k.String()); !strings.Contains(s, "paylaştığın 1 dosya, oraya dönene kadar indirilemez") {
		t.Fatalf("paylaşım uyarısı yok:\n%s", s)
	}
	if g := s.bekle(t, u, "giris"); s.grubu(1) != "g2" || g["anahtar"] != "b" {
		t.Fatalf("grup %q, giriş %v", s.grubu(1), g)
	}
	if !eski.kapandi.Load() || u.ui.soru != nil {
		t.Fatal("eski grubun bağlantısı ya da sorusu duruyor")
	}
	s.yolla(t, 1, hazirG2)
	gorunsun(t, u, "Girdin: Oyun Gecesi")
	temizlik("e")
	islet(u)
	if ekran := ekrani(u); strings.Contains(ekran, "birinci grubun") || strings.Contains(ekran, "yarım kalan") || len(u.dosyalar.paylasimlarim) != 0 {
		t.Fatalf("önceki gruptan kalan var:\n%s", ekran)
	}
	u.ekran.girdiKoy("ikinciye")
	u.konsolSatiri("grup 1")
	s.bekle(t, u, "giris")
	s.yolla(t, 2, hazirIletisi)
	donene(t, u, "geri dönüldü", func() bool { return u.bagli })
	if s.grubu(2) != "g1" || string(u.ekran.girdi) != "yarım kalan" || len(u.dosyalar.paylasimlarim) != 1 {
		t.Fatalf("grup %q, yazı %q, %d paylaşım", s.grubu(2), string(u.ekran.girdi), len(u.dosyalar.paylasimlarim))
	}
	for len(s.gelen) > 0 {
		if m := <-s.gelen; m["type"] == "sohbet-temizle" {
			t.Fatal("bir grupta sorulan temizlik ötekinde yapıldı")
		}
	}
}

// Sesli kanaldayken geçiş sorulur; geçilince eski gruba kanaldan çıkıldığı söylenir.
func TestSesliykenGrupGecisi(t *testing.T) {
	s := sahteSunucuAc(t)
	s.grupListesi(ikiGrup)
	u := yeniAcilan(t, s)
	u.ayar.Grup = "g1"
	u.ayar.grup("g1").Anahtar, u.ayar.grup("g2").Anahtar = "a", "b"
	u.basla()
	s.bekle(t, u, "giris")
	s.yolla(t, 0, hazirIletisi)
	donene(t, u, "giriş", func() bool { return u.bagli && u.grupSirasi("g2") >= 0 })
	u.sesAc("s1")
	s.bekle(t, u, "ses-gir")
	s.yolla(t, 0, `{"type":"ses-girdi","kanal":"s1","kisiler":[]}`)
	donene(t, u, "sesli kanal", func() bool { return u.sesKanal == "s1" })
	for _, d := range []struct{ cevap, kanal string }{{"h", "s1"}, {"e", ""}} {
		u.konsolSatiri("grup 2")
		if u.ui.soru == nil || !strings.Contains(u.ui.soru.metin, "Oyun Gecesi grubuna geçince sesli kanaldan çıkarsın") {
			t.Fatalf("sorulmadı: %+v", u.ui.soru)
		}
		u.ui.UzakSatir(d.cevap)
		islet(u)
		if u.sesKanal != d.kanal {
			t.Fatalf("%q dendi, sesli kanal %q", d.cevap, u.sesKanal)
		}
	}
	gelenler := map[any]bool{} // iki ayrı bağlantıdan: hangisinin önce okunacağı belli değil
	donene(t, u, "ses-cik ve giris gelmedi", func() bool {
		for len(s.gelen) > 0 {
			gelenler[(<-s.gelen)["type"]] = true
		}
		return gelenler["ses-cik"] && gelenler["giris"]
	})
	if s.grubu(1) != "g2" {
		t.Fatalf("grup %q", s.grubu(1))
	}
}

// Atılan: oturum biter, o grubun anahtarı silinir (öbürlerininki durur); sorulmadan ad yazılmaz.
func TestGruptanAtilan(t *testing.T) {
	u := denemeUygulamasi(t)
	gidenleriTut(u)
	u.ws = nil
	u.ayar.grup("g1").Anahtar, u.ayar.grup("g2").Anahtar = "a", "b"
	gelsin(t, u, `{"type":"atildi","message":"Gruptan atıldın; tekrar girmek için izin istemen gerek."}`)
	a, err := ayarOku(u.ayar.yol)
	if err != nil || a.grup("g1").Anahtar != "" || a.grup("g2").Anahtar != "b" {
		t.Fatalf("%+v %+v %v", a.grup("g1"), a.grup("g2"), err)
	}
	if u.oturumVardi || u.ekran.soru != nil || !strings.Contains(u.ekran.bildirim, "Gruptan atıldın") {
		t.Fatalf("oturum %v, soru %v, bildirim %s", u.oturumVardi, u.ekran.soru, u.ekran.bildirim)
	}
	u.konsolSatiri("bağlan")
	if u.ekran.soru == nil || !strings.Contains(u.ekran.soru.metin, "Adın") {
		t.Fatal("ad sorulmadı")
	}
}

// Satır satır kip (betik): liste yazılır, sorular sırayla gelir; girişten önce "/" komuttur.
func TestBetikteGrupSecimi(t *testing.T) {
	s := sahteSunucuAc(t)
	s.grupListesi(ikiGrup)
	u := yeniUygulama(&Ayar{Sunucu: s.adres, yol: filepath.Join(t.TempDir(), "diszort.json")}, true, false, nil)
	t.Cleanup(u.gruptanCik)
	soru := func(metin string) {
		t.Helper()
		donene(t, u, metin, func() bool { return u.ui.soru != nil && strings.Contains(u.ui.soru.metin, metin) })
	}
	u.basla()
	soru("Hangi grup?")
	u.ui.UzakSatir("1")
	soru("Adın")
	u.ui.UzakSatir("/durum")
	soru("Adın")
	u.ui.UzakSatir("/gruplar")
	soru("Hangi grup?")
	u.ui.UzakSatir("1")
	soru("Adın")
	u.ui.UzakSatir("taha")
	if g := s.bekle(t, u, "giris"); s.grubu(0) != "g1" || g["ad"] != "taha" {
		t.Fatalf("grup %q, giriş %v", s.grubu(0), g)
	}
}

// Süresi dolan mesajlar (1 hafta) sessizce kaybolur; okunmamış sayıları durur.
func TestSuresiDolanlar(t *testing.T) {
	u := denemeUygulamasi(t)
	gidenleriTut(u)
	k := &sahteKonsol{}
	u.ui.konsol = k
	bildirim := u.ekran.bildirim
	gelsin(t, u, `{"type":"sohbet-temizlendi","kanal":"","once":%d,"ad":"","silinen":10}`, u.mesajlar[10].Zaman)
	if len(u.mesajlar) != 50 || u.mesajlar[0].ID != 11 || !u.gecmisBitti {
		t.Fatalf("%d mesaj kaldı, bitti %v", len(u.mesajlar), u.gecmisBitti)
	}
	if u.okunmamis["k2"] != 3 || k.String() != "" || u.ekran.bildirim != bildirim {
		t.Fatalf("okunmamış %d, yazılan %q", u.okunmamis["k2"], k.String())
	}
	gelsin(t, u, `{"type":"sohbet-temizlendi","kanal":"k1","once":0,"ad":"ali","silinen":50}`)
	if len(u.mesajlar) != 0 || !strings.Contains(k.String(), "ali sohbeti temizledi (#genel): 50 mesaj silindi.") {
		t.Fatalf("%d mesaj kaldı, yazılan %q", len(u.mesajlar), k.String())
	}
}

func TestTabGrup(t *testing.T) {
	u := denemeUygulamasi(t)
	u.gruplar = []Grup{{ID: "a", Ad: "Arkadaşlar"}, {ID: "c", Ad: "Oyun Gecesi"}}
	if y, _ := u.tamamlaIc("/grup oyun g"); y != "/grup Oyun Gecesi" {
		t.Fatal(fmt.Sprintf("%q", y))
	}
}
