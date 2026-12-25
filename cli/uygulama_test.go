package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"github.com/pion/webrtc/v4"
)

// gidenleriTut: gerçek bağlantı olmadan, uygulamanın sunucuya yolladıkları.
func gidenleriTut(u *Uygulama) func() []map[string]any {
	s := &soket{gid: make(chan any, 1024), bitti: make(chan struct{})}
	u.ws = s
	return func() (liste []map[string]any) {
		for {
			select {
			case v := <-s.gid:
				if m, ok := v.(map[string]any); ok {
					liste = append(liste, m)
				}
			default:
				return liste
			}
		}
	}
}

// sahteKonsol: komut konsoluna yazılanlar.
type sahteKonsol struct{ strings.Builder }

func (k *sahteKonsol) yaz(metin string) { k.WriteString(metin + "\n") }
func (k *sahteKonsol) istem(string)     {}
func (k *sahteKonsol) sor(string, bool) {}
func (k *sahteKonsol) sorBitti()        {}

func turleri(liste []map[string]any, tur string) (l []map[string]any) {
	for _, m := range liste {
		if m["type"] == tur {
			l = append(l, m)
		}
	}
	return l
}

// islet: olay döngüsünün işini yap (denemede döngü yok): sıradakiler bitene kadar.
func islet(u *Uygulama) {
	for {
		select {
		case f := <-u.is:
			f()
		default:
			return
		}
	}
}

// donene: koşul olana kadar olay döngüsünü çalıştır.
func donene(t *testing.T, u *Uygulama, ne string, kosul func() bool) {
	t.Helper()
	son := time.After(5 * time.Second)
	for !kosul() {
		select {
		case f := <-u.is:
			f()
		case <-time.After(5 * time.Millisecond):
		case <-son:
			t.Fatalf("olmadı: %s", ne)
		}
	}
}

// gelsin: sunucudan bu JSON gelmiş gibi.
func gelsin(t *testing.T, u *Uygulama, ham string, a ...any) {
	t.Helper()
	var m Gelen
	if err := json.Unmarshal([]byte(fmt.Sprintf(ham, a...)), &m); err != nil {
		t.Fatal(err)
	}
	u.iletiGeldi(m)
}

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
	u.konsolSatiri("/")
	u.satirGeldi("/")
	u.satirGeldi("/   ")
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
func TestKonsoldaDosyaYolu(t *testing.T) {
	u := denemeUygulamasi(t)
	gidenleriTut(u)
	yol := filepath.Join(t.TempDir(), "resim.png")
	os.WriteFile(yol, []byte("x"), 0o600)
	for _, s := range []string{yol, "'" + yol + "'", yol + " "} {
		u.ui.soru = nil
		u.konsolSatiri(s)
		if u.ui.soru == nil || !strings.Contains(u.ui.soru.metin, "paylaşılsın mı") {
			t.Fatalf("%q: sorulmadı (%s)", s, u.ekran.bildirim)
		}
	}
}

// Komut bölmesinde "/" yazılmadan da Tab tamamlar.
func TestKonsoldaTab(t *testing.T) {
	u := denemeUygulamasi(t)
	tamamla := konsolTamamlayicisi(u.tamamla)
	for _, d := range [][2]string{{"kanall", "kanallar "}, {"/kanall", "/kanallar "}, {"git oy", "git oyun"}, {"at zey", "at zeynep "}} {
		sonuc := make(chan string, 1)
		go func() {
			y, _ := tamamla(d[0])
			sonuc <- y
		}()
		var y string
		donene(t, u, "tamamlama", func() bool {
			select {
			case y = <-sonuc:
				return true
			default:
				return false
			}
		})
		if y != d[1] {
			t.Errorf("%q → %q, beklenen %q", d[0], y, d[1])
		}
	}
}

// Tab: boşluklu kanal adı, boşluklu ve kesme işaretli dosya yolları; tamamlanan yol doğru okunur.
func TestTamamlama(t *testing.T) {
	u := denemeUygulamasi(t)
	u.kanallar = append(u.kanallar, Kanal{ID: "k3", Ad: "Film Gecesi", Tur: "yazi"})
	u.kimler = append(u.kimler, Kim{Ad: "Ali Veli"})
	for girdi, beklenen := range map[string]string{
		"/git Film G": "/git Film Gecesi", "/git fi": "/git Film Gecesi", "/kanal sil film ge": "/kanal sil Film Gecesi",
		"/at Ali V": "/at Ali Veli ", "/seviye ali v": "/seviye Ali Veli ", "/seviye Ali Veli p": "/seviye Ali Veli paylaşım ",
	} {
		if y, _ := u.tamamlaIc(girdi); y != beklenen {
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
	if y, o := u.tamamlaIc("/dosya " + harfler + "/"); !strings.EqualFold(y, yolu) || len(o) != sayi {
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
		y, _ := u.tamamlaIc(girdi)
		if strings.HasSuffix(y, "/") || strings.HasSuffix(y, `\`) { // klasör tamamlandı: içindeki dosya
			y, _ = u.tamamlaIc(y)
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
	u.kimler = []Kim{{Ad: "taha"}, {Ad: "cagla"}, {Ad: "çağla"}}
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
		u.ui.UzakSatir("e")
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
	gelsin(t, u, `{"type":"gecmis","kanal":"k1","once":0,"ilk":41,"mesajlar":%s,"bitti":true}`, sayfa(41, 60))
	if !aralikMi(u, 41, 60) || !u.gecmisBitti {
		t.Fatalf("kalan: %v, bitti %v", mesajNolari(u), u.gecmisBitti)
	}
	// Kanal tümüyle temizlenmiş.
	gelsin(t, u, yenidenHazir)
	gelsin(t, u, `{"type":"gecmis","kanal":"k1","once":0,"ilk":0,"mesajlar":[],"bitti":true}`)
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
	gelsin(t, u, `{"type":"gecmis","kanal":"k1","once":0,"ilk":1,"mesajlar":%s,"bitti":false}`, sayfa(22, 71))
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
	gelsin(t, u, `{"type":"gecmis","kanal":"k1","once":0,"ilk":1,"mesajlar":%s,"bitti":false}`, sayfa(101, 150))
	if !aralikMi(u, 101, 150) || u.gecmisBitti {
		t.Fatalf("%v, bitti %v", mesajNolari(u), u.gecmisBitti)
	}
	// Eskiler yukarı kaydırınca eksiksiz gelir.
	gidenler()
	u.eskiIste()
	if g := turleri(gidenler(), "gecmis"); len(g) != 1 || g[0]["once"] != int64(101) {
		t.Fatalf("istek: %v", g)
	}
	gelsin(t, u, `{"type":"gecmis","kanal":"k1","once":101,"ilk":1,"mesajlar":%s,"bitti":false}`, sayfa(51, 100))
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
	e.gen, e.yuk = 100, 120
	u.kanalSec("k2")
	gelsin(t, u, `{"type":"gecmis","kanal":"k2","once":0,"ilk":1,"mesajlar":%s,"bitti":false}`, sayfa(1, 50))
	gidenler()
	istek := 0
	for i := 0; i < 5; i++ {
		e.olustur()
		if g := turleri(gidenler(), "gecmis"); len(g) > 0 {
			istek++
			gelsin(t, u, `{"type":"gecmis","kanal":"k2","once":%v,"ilk":1,"mesajlar":[],"bitti":true}`, g[0]["once"])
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
	e.gen, e.yuk = 100, 20
	e.olustur()
	e.tus("sayfa-yukari")
	govde := func() string {
		s := e.olustur()
		return renksiz(strings.Join(s[1:len(s)-2], "\n"))
	}
	once := govde()
	gelsin(t, u, yenidenHazir)
	once = govde() // kenar çubuğu (kanallar, kişiler) değişti
	gelsin(t, u, `{"type":"gecmis","kanal":"k1","once":0,"ilk":1,"mesajlar":%s,"bitti":false}`, sayfa(31, 80))
	if sonra := govde(); sonra != once {
		t.Fatalf("görünen yer kaydı:\n%s\n---\n%s", once, sonra)
	}
	if e.yeniAltta != 20 {
		t.Fatalf("yeni mesaj sayısı %d", e.yeniAltta)
	}
}

// ---------------------------------------------------------------- yazılan kaybolmaz

func yaz(e *TamEkran, s string) {
	e.girdi, e.imlec = []rune(s), len([]rune(s))
	e.gonder()
}

func TestYazilanKaybolmaz(t *testing.T) {
	u := denemeUygulamasi(t)
	gidenler := gidenleriTut(u)
	e := u.ekran
	kutu := func() string { return string(e.girdi) }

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
	e.girdi, e.imlec = []rune("dört"), 4
	gelsin(t, u, `{"type":"yazi","kanal":"k1","mesaj":{"id":900,"ad":"taha","metin":"bir","zaman":%d}}`, time.Now().UnixMilli())
	gelsin(t, u, `{"type":"hata","message":"Çok hızlı yazıyorsun; birkaç saniye bekle.","kod":"yazi-red"}`)
	gelsin(t, u, `{"type":"hata","message":"Çok hızlı yazıyorsun; birkaç saniye bekle.","kod":"yazi-red"}`)
	if kutu() != "iki\nüç\ndört" || e.imlec != len(e.girdi) {
		t.Errorf("reddedilenler: %q (imleç %d)", kutu(), e.imlec)
	}

	// Kutu boşken de sıra değişmez.
	e.girdiKoy("")
	yaz(e, "beş")
	yaz(e, "altı")
	gelsin(t, u, `{"type":"hata","message":"Çok hızlı yazıyorsun.","kod":"yazi-red"}`)
	gelsin(t, u, `{"type":"hata","message":"Çok hızlı yazıyorsun.","kod":"yazi-red"}`)
	if kutu() != "beş\naltı" {
		t.Errorf("boş kutuya geri konanlar: %q", kutu())
	}
	e.girdiKoy("")

	// Soru sorulurken (ör. ad) yazılmakta olan mesaj kenara konur, cevaptan sonra geri gelir.
	e.girdiKoy("yarım kalan")
	cevap := ""
	e.Sor("Adın:", false, func(c string) { cevap = c })
	e.harf('a')
	e.tus("enter")
	if cevap != "a" || kutu() != "yarım kalan" {
		t.Errorf("soru: cevap %q, kutu %q", cevap, kutu())
	}
	e.Sor("Emin misin?", true, func(c string) { cevap = c })
	e.tus("esc")
	if cevap != "" || kutu() != "yarım kalan" {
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
	gelsin(t, u, `{"type":"gecmis","kanal":"k1","once":0,"ilk":1,"mesajlar":[{"id":60,"ad":"zeynep","metin":"mesaj 60","zaman":1},{"id":61,"ad":"taha","metin":"ulaşan","zaman":2}],"bitti":false}`)
	if s := string(e.girdi); s != "ulaşmayan" {
		t.Fatalf("kutuda %q", s)
	}
}

// ---------------------------------------------------------------- dosyalar

// dosya-sun yanıtı yoldayken paylaşılan dosya yanıtta yoktur; sunulmaya devam eder. Sunucunun geri
// çevirdiği bırakılır; kopukluk yüzünden hiç ulaşmamış paylaşım yeniden gönderilir.
func TestSunulanDosyalar(t *testing.T) {
	u := denemeUygulamasi(t)
	gidenler := gidenleriTut(u)
	klasor := t.TempDir()
	paylas := func(ad string) string {
		yol := filepath.Join(klasor, ad)
		os.WriteFile(yol, []byte("içerik"), 0o600)
		u.dosyalariPaylas([]string{yol})
		return turleri(gidenler(), "dosya-paylas")[0]["id"].(string)
	}
	eski := paylas("eski.txt")
	gelsin(t, u, `{"type":"yazi","kanal":"k1","mesaj":{"id":900,"ad":"taha","zaman":1,"dosya":{"id":%q,"ad":"eski.txt","boyut":7}}}`, eski)
	yolda := paylas("yolda.txt")
	gelsin(t, u, `{"type":"dosya-sun","idler":[%q],"red":[]}`, eski)
	if u.dosyalar.paylasimlarim[yolda] == nil || u.dosyalar.paylasimlarim[eski] == nil {
		t.Fatal("yanıt yoldayken paylaşılan dosya bırakıldı")
	}
	// Bağlantı koptu: "yolda.txt" sunucuya hiç ulaşmamış.
	gelsin(t, u, `{"type":"dosya-sun","idler":[],"red":[%q,%q]}`, eski, yolda)
	if u.dosyalar.paylasimlarim[eski] != nil || u.dosyalar.paylasimlarim[yolda] == nil {
		t.Fatalf("eski %v, yolda %v", u.dosyalar.paylasimlarim[eski], u.dosyalar.paylasimlarim[yolda])
	}
	if g := turleri(gidenler(), "dosya-paylas"); len(g) != 1 || g[0]["id"] != yolda {
		t.Fatalf("yeniden gönderilen: %v", g)
	}
	// Sunucu paylaşımı reddetti.
	gelsin(t, u, `{"type":"hata","message":"Bilinmeyen kanal.","kod":"dosya-red","id":%q}`, yolda)
	if u.dosyalar.paylasimlarim[yolda] != nil {
		t.Fatal("reddedilen paylaşım sunuluyor sanılıyor")
	}
}

// Uzun bir indirme, arada ilerledikçe kaç kez kopsa da bırakılmaz; hiç ilerlemezse 6 denemede bırakılır.
func TestKopaKopaIndirme(t *testing.T) {
	u := denemeUygulamasi(t)
	akt := &gelenAktarim{id: "x", bilgi: &dosyaKaydi{}, hedef: filepath.Join(t.TempDir(), "x")}
	u.dosyalar.indirmeler["x"] = akt
	for i := 0; i < 20; i++ {
		akt.alinan += 1 << 20
		u.aktarimKoptu(akt, "koptu")
	}
	if akt.bitti {
		t.Fatal("ilerleyen indirme bırakıldı")
	}
	for i := 0; i < 7; i++ {
		u.aktarimKoptu(akt, "koptu")
	}
	if !akt.bitti {
		t.Fatal("ilerlemeyen indirme bırakılmadı")
	}
}

// uzakEs: dosya bağlantısının öbür ucu (başka birinin programı). tasi: uygulamanın yolladığı sinyalleri
// ona iletir (teklifse yanıtlar).
func uzakEs(t *testing.T, u *Uygulama, gidenler func() []map[string]any) (uzak *webrtc.PeerConnection, tasi func()) {
	uzak, err := u.dosyaAPI().NewPeerConnection(webrtc.Configuration{})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		uzak.Close()
		u.dosyalar.hepsiniKapat(u)
	})
	return uzak, func() {
		for _, m := range turleri(gidenler(), "dosya-sinyal") {
			veri := m["veri"].(map[string]any)
			switch veri["tur"] {
			case "teklif", "yanit":
				s := veri["sdp"].(map[string]string)
				if err := uzak.SetRemoteDescription(webrtc.SessionDescription{Type: webrtc.NewSDPType(s["type"]), SDP: s["sdp"]}); err != nil {
					t.Fatal(err)
				}
				if veri["tur"] == "teklif" {
					yanit, err := uzak.CreateAnswer(nil)
					if err != nil {
						t.Fatal(err)
					}
					ham, _ := json.Marshal(map[string]any{"tur": "yanit", "bag": veri["bag"], "sdp": yerelTanim(t, uzak, yanit)})
					u.dosyaSinyaliGeldi(m["to"].(string), ham)
				}
			case "aday":
				uzak.AddICECandidate(veri["aday"].(webrtc.ICECandidateInit))
			}
		}
	}
}

// yerelTanim: SDP, bütün adresler toplandıktan sonra.
func yerelTanim(t *testing.T, pc *webrtc.PeerConnection, s webrtc.SessionDescription) *webrtc.SessionDescription {
	t.Helper()
	toplandi := webrtc.GatheringCompletePromise(pc)
	if err := pc.SetLocalDescription(s); err != nil {
		t.Fatal(err)
	}
	<-toplandi
	return pc.LocalDescription()
}

// Dosya isteyen, kanal açılır açılmaz ne istediğini yazar: olay döngüsü o sırada meşgulse istek
// kaybolmaz (kaybolunca isteyen, ör. resim önizlemesi bekleyen tarayıcı, sonsuza dek bekliyordu).
func TestDosyaIstegiKaybolmaz(t *testing.T) {
	u := denemeUygulamasi(t)
	gidenler := gidenleriTut(u)
	yol := filepath.Join(t.TempDir(), "a.txt")
	os.WriteFile(yol, []byte("içerik"), 0o600)
	u.dosyalariPaylas([]string{yol})
	id := turleri(gidenler(), "dosya-paylas")[0]["id"].(string)
	uzak, tasi := uzakEs(t, u, gidenler)
	iste := func() chan string {
		dc, err := uzak.CreateDataChannel("dosya", nil)
		if err != nil {
			t.Fatal(err)
		}
		gelen := make(chan string, 10)
		dc.OnMessage(func(m webrtc.DataChannelMessage) { gelen <- string(m.Data) })
		dc.OnOpen(func() { dc.SendText(fmt.Sprintf(`{"istek":%q,"baslangic":0}`, id)) })
		return gelen
	}
	ilk := iste()
	teklif, err := uzak.CreateOffer(nil)
	if err != nil {
		t.Fatal(err)
	}
	u.dosyaTeklifiGeldi("bora", "abcdefgh", yerelTanim(t, uzak, teklif), nil)
	donene(t, u, "ilk istek yanıtlandı", func() bool {
		tasi()
		return len(ilk) > 0
	})
	ikinci := iste()
	time.Sleep(300 * time.Millisecond) // olay döngüsü meşgul
	donene(t, u, "olay döngüsü meşgulken gelen istek yanıtlandı", func() bool { return len(ikinci) > 0 })
	if s := <-ikinci; !strings.Contains(s, `"tamam":true`) {
		t.Fatalf("yanıt: %s", s)
	}
}

// Veri kanalı açıldı ama paylaşan yanıt vermiyor (programı donmuş): sonsuza dek beklenmez, yeniden istenir.
func TestYanitVermeyenPaylasan(t *testing.T) {
	defer func(s time.Duration) { yanitSuresi = s }(yanitSuresi)
	yanitSuresi = 3 * time.Second // kanal bu sürede açılmalı
	u := denemeUygulamasi(t)
	u.bagli = true
	gidenler := gidenleriTut(u)
	uzak, tasi := uzakEs(t, u, gidenler)
	uzak.OnDataChannel(func(*webrtc.DataChannel) {}) // kabul eder, yanıtlamaz (yoksa pion kapatır)
	akt := &gelenAktarim{id: "x", bilgi: &dosyaKaydi{}, kisi: "bora", hedef: filepath.Join(t.TempDir(), "x")}
	u.dosyalar.indirmeler["x"] = akt
	u.indirmeKanaliAc(akt)
	dc := akt.kanal
	donene(t, u, "kanal açıldı", func() bool {
		tasi()
		return dc.ReadyState() == webrtc.DataChannelStateOpen
	})
	donene(t, u, "yanıt gelmeyince yeniden denenir", func() bool { return akt.deneme == 1 && akt.durum == "bekliyor" })
}

// Kapanırken yarım kalan indirmenin dosyası İndirilenler'de bırakılmaz (kaldığı yerden sürmez).
func TestYarimIndirmeSilinir(t *testing.T) {
	u := denemeUygulamasi(t)
	hedef := filepath.Join(t.TempDir(), "film.mkv")
	f, err := os.Create(hedef + ".part")
	if err != nil {
		t.Fatal(err)
	}
	u.dosyalar.indirmeler["x"] = &gelenAktarim{id: "x", bilgi: &dosyaKaydi{}, hedef: hedef, f: f}
	u.bitir(nil)
	if _, err := os.Stat(hedef + ".part"); err == nil {
		t.Fatal(".part kaldı")
	}
}

// Yankısı kopukken kaçan paylaşım: sohbet temizlenip yeniden bağlanınca kendiliğinden geri gelmez.
func TestTemizlenenPaylasim(t *testing.T) {
	u := denemeUygulamasi(t)
	gidenler := gidenleriTut(u)
	yol := filepath.Join(t.TempDir(), "a.txt")
	os.WriteFile(yol, []byte("x"), 0o600)
	u.dosyalariPaylas([]string{yol})
	id := gidenler()[0]["id"].(string)
	gelsin(t, u, `{"type":"dosya-sun","idler":[%q],"red":[]}`, id) // yeniden bağlanıldı: sunucuda var
	gelsin(t, u, `{"type":"dosya-sun","idler":[],"red":[%q]}`, id) // sohbet temizlendi, yine bağlanıldı
	if g := turleri(gidenler(), "dosya-paylas"); len(g) != 0 || len(u.dosyalar.paylasimlarim) != 0 {
		t.Fatalf("silinen dosya yeniden paylaşıldı: %v", g)
	}
}

// ---------------------------------------------------------------- sunucu bağlantısı

// sahteSunucu: /rtc: gelen iletileri verir, bağlantıları (hangi gruba açıldıklarını da) tutar; /gruplar:
// verilen liste.
type sahteSunucu struct {
	adres    string
	gelen    chan map[string]any
	mu       sync.Mutex
	baglar   []*websocket.Conn
	gruplari []string
	acik     int
	gruplar  string // "" : /gruplar yanıt vermez (503)
}

func sahteSunucuAc(t *testing.T) *sahteSunucu {
	t.Helper()
	s := &sahteSunucu{gelen: make(chan map[string]any, 256)}
	yukselt := websocket.Upgrader{CheckOrigin: func(*http.Request) bool { return true }}
	h := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/gruplar" {
			s.mu.Lock()
			defer s.mu.Unlock()
			if s.gruplar == "" {
				w.WriteHeader(http.StatusServiceUnavailable)
			}
			fmt.Fprintf(w, `{"gruplar":%s}`, s.gruplar)
			return
		}
		c, err := yukselt.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		s.mu.Lock()
		s.baglar = append(s.baglar, c)
		s.gruplari = append(s.gruplari, r.URL.Query().Get("grup"))
		s.acik++
		s.mu.Unlock()
		for {
			var m map[string]any
			if c.ReadJSON(&m) != nil {
				break
			}
			s.gelen <- m
		}
		c.Close()
		s.mu.Lock()
		s.acik--
		s.mu.Unlock()
	}))
	t.Cleanup(h.Close)
	s.adres = h.URL
	return s
}

func (s *sahteSunucu) grupListesi(json string) {
	s.mu.Lock()
	s.gruplar = json
	s.mu.Unlock()
}

// grubu: i. bağlantı hangi gruba açıldı.
func (s *sahteSunucu) grubu(i int) string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.gruplari[i]
}

func (s *sahteSunucu) sayilar() (toplam, acik int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.baglar), s.acik
}

func (s *sahteSunucu) yolla(t *testing.T, i int, ham string) {
	t.Helper()
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.baglar[i].WriteMessage(websocket.TextMessage, []byte(ham)); err != nil {
		t.Fatal(err)
	}
}

func (s *sahteSunucu) bekle(t *testing.T, u *Uygulama, tur string) map[string]any {
	t.Helper()
	var bulunan map[string]any
	donene(t, u, tur+" gelmedi", func() bool {
		for {
			select {
			case m := <-s.gelen:
				if m["type"] == tur {
					bulunan = m
					return true
				}
			default:
				return false
			}
		}
	})
	return bulunan
}

const hazirIletisi = `{"type":"hazir","ad":"taha","grup":{"id":"g1","ad":"Arkadaşlar"},"anahtar":"a","kanallar":[{"id":"k1","ad":"genel","tur":"yazi"},{"id":"s1","ad":"Sesli","tur":"ses"}],"kimler":[]}`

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
	s.yolla(t, 1, `{"type":"bekleniyor","ad":"taha"}`)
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

// Okunmamış mesajı olan kanal silinince sayısı da gider (sekme başlığındaki toplamda kalıyordu).
func TestSilinenKanalinOkunmamislari(t *testing.T) {
	u := denemeUygulamasi(t)
	gidenleriTut(u)
	u.okunmamis["k2"], u.bahsedilen["k2"] = 3, true
	gelsin(t, u, `{"type":"kanallar","kanallar":[{"id":"k1","ad":"genel","tur":"yazi"},{"id":"s1","ad":"Sesli","tur":"ses"}]}`)
	if len(u.okunmamis) != 0 || len(u.bahsedilen) != 0 {
		t.Fatalf("silinen kanalın okunmamışları duruyor: %v %v", u.okunmamis, u.bahsedilen)
	}
}

// Beyaz listenin sınırı sunucunun söylediğidir (küçültülünce eski, büyük sınır yazılıyordu).
func TestBeyazListeSiniri(t *testing.T) {
	u := denemeUygulamasi(t)
	gidenleriTut(u)
	k := &sahteKonsol{}
	u.ui.konsol = k
	u.maxKullanici = 20
	gelsin(t, u, `{"type":"beyaz-liste","kisiler":[{"ad":"ali","son_giris":0}],"maxKullanici":5}`)
	if s := renksiz(k.String()); !strings.Contains(s, "Beyaz liste 1/5") {
		t.Fatal(s)
	}
}

// Sunucu her güncellendiğinde sürüme bir kez bakılır (6 saatlik yeni bir denetim döngüsü başlamaz).
func TestSunucuGuncellenince(t *testing.T) {
	u := denemeUygulamasi(t)
	gidenleriTut(u)
	u.betik = false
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
