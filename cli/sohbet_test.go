package main

import (
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"
)

// mesajlar: bas..son numaralı.
func mesajlar(bas, son int) (l []Mesaj) {
	for i := bas; i <= son; i++ {
		l = append(l, Mesaj{ID: int64(i), Ad: "zeynep", Metin: fmt.Sprintf("mesaj %d", i), Zaman: time.Now().UnixMilli()})
	}
	return l
}

// sayfa: sunucunun yolladığı geçmiş sayfası (JSON).
func sayfa(bas, son int) string {
	b, _ := json.Marshal(mesajlar(bas, son))
	return string(b)
}

// yenidenHazir: aynı gruba yeniden bağlanıldı.
const yenidenHazir = `{"type":"hazir","ad":"taha","grup":{"id":"g1","ad":"Arkadaşlar"},"anahtar":"a","kanallar":[{"id":"k1","ad":"genel","tur":"yazi"}],"kimler":[],"beyazListeAdlari":["ali","taha","zeynep"]}`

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

// Kopukken biri adını değiştirdiyse elde eski adıyla mesajı kalmaz: eskiler yukarı kaydırınca yeni adıyla gelir. Zaten
// görülenler yeni mesaj sayılmaz.
func TestKopukkenAdDegisen(t *testing.T) {
	u := denemeUygulamasi(t)
	gidenleriTut(u)
	u.ekran.kaydirma = 5
	for _, d := range []struct {
		hazir string
		bas   int64
	}{{yenidenHazir, 1}, {strings.Replace(yenidenHazir, `"ali"`, `"Ali V."`, 1), 11}} {
		gelsin(t, u, `%s`, d.hazir)
		gelsin(t, u, `{"type":"gecmis","kanal":"k1","once":0,"ilk":1,"mesajlar":%s}`, sayfa(11, 60))
		if !aralikMi(u, d.bas, 60) || u.gecmisBitti != (d.bas == 1) || u.ekran.yeniAltta != 0 {
			t.Fatalf("%v, bitti %v, yeni %d", mesajNolari(u), u.gecmisBitti, u.ekran.yeniAltta)
		}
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
	u.gecmisIste(u.mesajlar[0].ID)
	if g := turleri(gidenler(), "gecmis"); len(g) != 1 || g[0]["once"] != 101.0 {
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

// Çok mesaj birikince eskiler bellekten atılır: atılanlar kanalın başı sanılmaz; o sırada beklenen eski
// sayfa gelince arada görünmeyen bir boşluk kalmaz, eskiler yeniden istenir.
func TestEskilerAtilinca(t *testing.T) {
	u := denemeUygulamasi(t)
	gidenler := gidenleriTut(u)
	u.mesajlar, u.gecmisBitti = mesajlar(101, 2100), false
	u.gecmisIste(101)
	u.mesajGeldi("k1", mesajlar(2101, 2101)[0])
	if !aralikMi(u, 102, 2101) || u.gecmisBitti {
		t.Fatalf("%d mesaj, bitti %v", len(u.mesajlar), u.gecmisBitti)
	}
	gelsin(t, u, `{"type":"gecmis","kanal":"k1","once":101,"ilk":1,"mesajlar":%s}`, sayfa(51, 100))
	if !aralikMi(u, 102, 2101) {
		t.Fatal("arada boşluk kaldı")
	}
	gidenler()
	u.ekran.tus("ctrl+bas")
	u.ekran.olustur()
	if g := turleri(gidenler(), "gecmis"); len(g) != 1 || g[0]["once"] != 102.0 {
		t.Fatalf("yeniden istenen: %v", g)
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
	kacirilanlar, _ := json.Marshal(slices.Concat(u.mesajlar[30:], mesajlar(61, 80)))
	gelsin(t, u, `{"type":"gecmis","kanal":"k1","once":0,"ilk":1,"mesajlar":%s}`, kacirilanlar)
	if sonra := govde(); sonra != once {
		t.Fatalf("görünen yer kaydı:\n%s\n---\n%s", once, sonra)
	}
	if e.yeniAltta != 20 {
		t.Fatalf("yeni mesaj sayısı %d", e.yeniAltta)
	}
}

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
