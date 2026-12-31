package main

import (
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/pion/webrtc/v4"
)

// seslide: s1 kanalında, adı verilenlerle birlikte; ses aygıtı yok, giden iletiler tutulur.
func seslide(t *testing.T, adlar ...string) (*Uygulama, func() []map[string]any) {
	t.Helper()
	t.Setenv("PULSE_SERVER", "unix:/olmayan")
	u := denemeUygulamasi(t)
	gidenler := gidenleriTut(u)
	u.sesKanal = "s1"
	for _, ad := range adlar {
		u.esAl(ad)
	}
	return u, gidenler
}

// Kanala girerken vazgeçilir (/ses, hemen ardından /ayrıl): sunucunun yanıtı sonra gelirse girilmez.
func TestVazgecilenKanal(t *testing.T) {
	u, gidenler := seslide(t)
	u.sesKanal = ""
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

// Girişin yanıtı gelmezse bağlantı ölüdür: yenilenir, girişten vazgeçilir.
func TestYanitsizGiris(t *testing.T) {
	t.Setenv("PULSE_SERVER", "unix:/olmayan")
	defer func(s time.Duration) { canlilikYaniti = s }(canlilikYaniti)
	canlilikYaniti = 50 * time.Millisecond
	s := sahteSunucuAc(t)
	u := denemeUygulamasi(t)
	u.ayar.Sunucu, u.bagli = s.adres, false
	u.baglan()
	s.bekle(t, u, "giris")
	s.yolla(t, 0, hazirIletisi)
	donene(t, u, "giriş", func() bool { return u.bagli })
	u.sesAc("s1")
	s.bekle(t, u, "ses-gir")
	if u.sesGirisi != "s1" {
		t.Fatal("girilmiyor")
	}
	donene(t, u, "yeniden bağlanma", func() bool { n, _ := s.sayilar(); return n == 2 })
	if u.sesGirisi != "" || u.sesKanal != "" {
		t.Fatalf("girişten vazgeçilmedi: %q %q", u.sesGirisi, u.sesKanal)
	}
}

// Yeniden bağlanırken giriş "kanala dönüyorum" der. Yanıtı gelmeden kanaldan ayrılan, sunucudaki askıdaki
// yerini bırakır (bir dakika kanalda görünüyordu).
func TestBaglanirkenAyrilan(t *testing.T) {
	t.Setenv("PULSE_SERVER", "unix:/olmayan")
	s := sahteSunucuAc(t)
	for i, ayril := range []bool{true, false} {
		u := denemeUygulamasi(t)
		u.ayar.Sunucu, u.bagli = s.adres, false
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

// Yeniden bağlanınca yerim dolmuş ya da kanal silinmişse kanalda değilimdir; başka bir kanala geçerken
// girilemezse eskisinde kalınır.
func TestGirilemeyenKanal(t *testing.T) {
	const dolu = `{"type":"hata","kod":"ses-dolu","message":"Sesli kanal dolu."}`
	u, _ := seslide(t, "zeynep")
	u.kanallar = append(u.kanallar, Kanal{ID: "s2", Ad: "Öbürü", Tur: "ses"})
	u.sesAc("s2")
	gelsin(t, u, dolu)
	if u.sesKanal != "s1" || u.sesGirisi != "" || u.esler["zeynep"] == nil {
		t.Fatalf("geçilemeyince eskisinde kalınmalı: %q %q %v", u.sesKanal, u.sesGirisi, u.esler)
	}
	gelsin(t, u, dolu)
	if u.sesKanal != "" || len(u.esler) != 0 {
		t.Fatalf("dönülemeyen kanaldan çıkılmalı: %q %v", u.sesKanal, u.esler)
	}
}

// Girişin yanıtı beklenirken susturmak da sunucuya gider (kanaldakiler mikrofonu açık görüyordu).
func TestGirerkenSusturma(t *testing.T) {
	u, gidenler := seslide(t)
	u.sesKanal = ""
	u.sesAc("s1")
	gidenler()
	u.mikDegistir()
	if g := turleri(gidenler(), "sessiz"); len(g) != 1 || g[0]["sessiz"] != true {
		t.Fatalf("bildirilen: %v", g)
	}
	u.sesKapat(true)
}

// Sunucu yeniden başlayınca kanaldakiler sırayla döner: henüz dönmeyenin süren paylaşımı bitmiş sayılmaz.
func TestSunucuBaslarkenPaylasim(t *testing.T) {
	u, _ := seslide(t, "zeynep", "ali") // ali paylaşıyor
	kanal := func(kisiler string) {
		gelsin(t, u, `{"type":"kanallar","kanallar":[{"id":"k1","ad":"genel","tur":"yazi"},{"id":"s1","ad":"Sesli Sohbet","tur":"ses","kisiler":[%s]}]}`, kisiler)
	}
	kanal(`{"ad":"ali","yayin":{"goruntu":true}},{"ad":"zeynep"}`)
	komutlarda(u)
	kanal(`{"ad":"zeynep"}`)
	kanal(`{"ad":"ali","yayin":{"goruntu":true}},{"ad":"zeynep"}`)
	if s := komutlarda(u); s != "" {
		t.Fatalf("paylaşım bitip başlamış sayıldı: %q", s)
	}
	kanal(`{"ad":"ali"},{"ad":"zeynep"}`)
	if s := komutlarda(u); !strings.Contains(s, "ali paylaşımı bitirdi") {
		t.Fatalf("biten paylaşım yazılmadı: %q", s)
	}
}

// Sunucu yeniden başlayınca henüz dönmeyen beklenir. Sunucunun duyulmadığı süre sayılmaz: o sırada dönmüş olabilir.
// Beyaz listede artık olmayan (kopukken adını değiştirmiş ya da atılmış) beklenmez.
func TestDonmeyenBeklenir(t *testing.T) {
	u, _ := seslide(t, "ali", "bora")
	gelsin(t, u, hazirIletisi)
	if u.esler["bora"] != nil {
		t.Fatal("dönemeyecek kişi bekleniyor")
	}
	eskiden := time.Now().Add(-time.Minute)
	u.esler["ali"].bekleniyor, u.sonSunucu = eskiden, eskiden.Add(20*time.Second)
	u.kurtarmaTuru()
	if u.esler["ali"] == nil {
		t.Fatal("sunucunun duyulmadığı süre sayıldı")
	}
	u.sonSunucu = time.Now()
	gelsin(t, u, hazirIletisi)
	u.kurtarmaTuru()
	if u.esler["ali"] == nil {
		t.Fatal("yeniden bağlanınca kanaldakiler söylenmeden kapatıldı")
	}
	u.esler["ali"].bekleniyor = eskiden
	u.kurtarmaTuru()
	if u.esler["ali"] != nil {
		t.Fatal("dönmeyen kişi kaldı")
	}
}

// Terminal görüntü göstermez. Bunu kanaldakilere hem girince hem biri dönünce söyler: arada söylenen ulaşmamış, karşı
// taraf da bizi baştan eklemiş olabilir.
func TestIzlemedigiSoylenir(t *testing.T) {
	u, gidenler := seslide(t)
	soylenen := func(kime ...string) {
		t.Helper()
		var adlar []string
		for _, g := range turleri(gidenler(), "izle") {
			if g["izle"] != false {
				t.Fatalf("izliyor dendi: %v", g)
			}
			adlar = append(adlar, g["to"].(string))
		}
		if !slices.Equal(adlar, kime) {
			t.Fatalf("söylenen: %v, olmalı: %v", adlar, kime)
		}
	}
	gelsin(t, u, `{"type":"ses-girdi","kanal":"s1","kisiler":["zeynep","ali"],"devam":true}`)
	soylenen("zeynep", "ali")
	gelsin(t, u, `{"type":"ses-kisi-girdi","kanal":"s1","ad":"ali","devam":true}`)
	soylenen("ali")
	u.sesKapat(true)
}

// ikiKisi: aynı kanalda, bağlantısı kurulmuş iki uygulama: zeynep (teklifi o verir) ve ali. Yolladıkları (teklif, yanıt,
// adaylar) sunucudaki gibi o anki adlarıyla taşınır. kurulsun: ikisi de bağlı görene ve koşul olana kadar taşır.
func ikiKisi(t *testing.T) (a, b *Uygulama, kurulsun func(ne string, kosul func() bool)) {
	t.Helper()
	a, aGiden := seslide(t)
	b, bGiden := seslide(t)
	a.ben, b.ben = "zeynep", "ali" // adı büyük olan teklif verir
	a.ayar.Ses.MikRed, b.ayar.Ses.MikRed = true, true
	tasi := func(giden func() []map[string]any, kimden string, kime *Uygulama) {
		for _, m := range giden() {
			if m["to"] == kime.ben {
				m["from"] = kimden
				kime.iletiGeldi(coz[Gelen](m))
			}
		}
	}
	bagli := func(u *Uygulama, ad string) bool { return u.esler[ad] != nil && u.esler[ad].bagli() }
	kurulsun = func(ne string, kosul func() bool) {
		t.Helper()
		donene(t, a, ne, func() bool {
			islet(b)
			tasi(aGiden, a.ben, b)
			tasi(bGiden, b.ben, a)
			return bagli(a, b.ben) && bagli(b, a.ben) && (kosul == nil || kosul())
		})
	}
	a.esGirdi(b.ben, false)
	b.esGirdi(a.ben, false)
	kurulsun("bağlantı", nil)
	return a, b, kurulsun
}

func TestEsBaglantisi(t *testing.T) {
	a, b, kurulsun := ikiKisi(t)
	ea, eb := a.esler[b.ben], b.esler[a.ben]
	if !ea.mikIz.redGidiyor() || !eb.mikIz.redGidiyor() || ea.oturum != eb.oturum {
		t.Fatal("yedekli ses anlaşılmadı")
	}

	// Yanıtlayan sorun görürse ister; teklif eden ICE'yi yeniler, bağlantı aynı kalır.
	oturum, sdp := ea.oturum, ea.pc.LocalDescription().SDP
	b.onar(eb)
	kurulsun("ICE yenilendi", func() bool {
		return ea.pc.LocalDescription().SDP != sdp && ea.pc.SignalingState() == webrtc.SignalingStateStable
	})
	if ea.oturum != oturum {
		t.Fatal("bağlantı baştan kuruldu")
	}

	// Yanıtlayanın bağlantısı gitmiş (program yeniden açılmış): teklif eden baştan kurar.
	b.esKapat(a.ben)
	b.yenileIste(b.esAl(a.ben))
	kurulsun("baştan kuruldu", func() bool { return ea.oturum != oturum && b.esler[a.ben].oturum == ea.oturum })

	// İki kez onarılamayan da baştan kurulur.
	oturum, ea.kurtarma = ea.oturum, 2
	a.onar(ea)
	kurulsun("üçüncü denemede baştan", func() bool { return ea.oturum != oturum && b.esler[a.ben].oturum == ea.oturum })

	// Biri kopukken adı bir başkası almış: ikisi de bağlı görünür ama birbirine değil. Yeniden görüşünce anlaşılır.
	oturum, b.esler[a.ben].oturum = ea.oturum, "baskasininki"
	b.esGirdi(a.ben, true)
	kurulsun("birbirinin olmayan bağlantı", func() bool { return ea.oturum != oturum && b.esler[a.ben].oturum == ea.oturum })
	a.sesKapat(false)
	b.sesKapat(false)
}

// Teklif yanıt beklerken: karşıdaki aynı bağlantıdaysa yanıtı kaybolmuştur, teklif yinelenir. Onda bu bağlantı yoksa
// yenisi verilir: eskisini, kapattığı bir bağlantıyla yanıtlamış olabilir.
func TestYanitBekleyenTeklif(t *testing.T) {
	u, gidenler := seslide(t, "ali")
	es := u.esler["ali"]
	u.bastanKur(es)
	ilk := es.oturum
	gidenler()
	for _, d := range []struct {
		ileti  string
		teklif int
		yeni   bool
	}{
		{`{"type":"izle","from":"ali","oturum":"baska"}`, 0, false},
		{`{"type":"yenile","from":"ali","oturum":"` + ilk + `"}`, 1, false},
		{`{"type":"yenile","from":"ali"}`, 1, true},
	} {
		gelsin(t, u, `%s`, d.ileti)
		if n := len(turleri(gidenler(), "sdp")); n != d.teklif || (es.oturum != ilk) != d.yeni {
			t.Fatalf("%s: %d teklif, oturum %s → %s", d.ileti, n, ilk, es.oturum)
		}
	}
	u.sesKapat(false)
}

// Ad değişince: teklifi yine aynı kişi veriyorsa bağlantıya dokunulmaz; değişiyorsa iki taraf da bırakır, yenisi kurar.
func TestSesteAdDegisikligi(t *testing.T) {
	a, b, kurulsun := ikiKisi(t)
	ea, eb := a.esler["ali"], b.esler["zeynep"]
	degistir := func(eski, yeni string) {
		for _, u := range []*Uygulama{a, b} {
			gelsin(t, u, `{"type":"ad-degisti","eski":%q,"yeni":%q}`, eski, yeni)
		}
		if a.esler[b.ben] != ea || b.esler[a.ben] != eb || len(a.esler)+len(b.esler) != 2 {
			t.Fatalf("%s → %s: %v %v", eski, yeni, a.esler, b.esler)
		}
	}
	pc := ea.pc
	degistir("ali", "Ali V.")
	if ea.pc != pc || !ea.bagli() || !eb.bagli() {
		t.Fatal("teklif eden değişmediği halde bağlantı bırakıldı")
	}
	for _, d := range []struct {
		eski, yeni  string
		veren, alan *Uygulama // teklifi
	}{{"Ali V.", "şule", b, a}, {"zeynep", "şule b", a, b}} {
		oturum := ea.oturum
		degistir(d.eski, d.yeni)
		es := d.alan.esler[d.veren.ben]
		if es.teklifci || !d.veren.esler[d.alan.ben].teklifci {
			t.Fatalf("%s: teklifi yanlış kişi veriyor", d.yeni)
		}
		// Yön değişmeden önce yola çıkmış yanıt teklif sanılmaz.
		gelsin(t, d.alan, `{"type":"sdp","from":%q,"oturum":"eski","sdp":{"type":"answer","sdp":"v=0"}}`, d.veren.ben)
		if es.oturum == "eski" {
			t.Fatal("eski yönden kalan yanıt teklif sayıldı")
		}
		kurulsun(d.yeni+" ile yeniden", func() bool { return ea.oturum != oturum && eb.oturum == ea.oturum })
	}
	a.sesKapat(false)
	b.sesKapat(false)
}

// Yön değişince yanıtlayacak olan yeni teklifi bekler, hemen istemez. Süren paylaşımı yeni başlamış sayılmaz.
func TestAdDegisenBeklenir(t *testing.T) {
	u, gidenler := seslide(t, "ali")
	es := u.esler["ali"]
	u.bastanKur(es)
	es.olusturma = time.Now().Add(-time.Minute)
	paylasan := func(ad string) {
		gelsin(t, u, `{"type":"kanallar","kanallar":[{"id":"k1","ad":"genel","tur":"yazi"},{"id":"s1","ad":"Sesli","tur":"ses","kisiler":[{"ad":%q,"yayin":{"goruntu":true}}]}]}`, ad)
	}
	paylasan("ali")
	gidenler()
	gelsin(t, u, `{"type":"ad-degisti","eski":"ali","yeni":"şule"}`)
	komutlarda(u)
	paylasan("şule")
	if s := komutlarda(u); s != "" {
		t.Fatalf("paylaşım yeniden başlamış sayıldı: %s", s)
	}
	if u.esler["şule"] != es || es.teklifci || es.pc != nil {
		t.Fatalf("%v: %+v", u.esler, es)
	}
	u.kurtarmaTuru()
	if g := turleri(gidenler(), "yenile"); len(g) != 0 {
		t.Fatalf("teklif beklenmeden istendi: %v", g)
	}
	u.sesKapat(false)
}

// Adımı değiştirdiğimin haberi gelmeden bağlantım koparsa dönünce öğrenirim: seste teklifi verecek kişi de ona göredir.
func TestKopukkenDegisenAdim(t *testing.T) {
	u, _ := seslide(t, "zeynep")
	gelsin(t, u, `%s`, strings.Replace(hazirIletisi, `"taha"`, `"şule"`, 1))
	if es := u.esler["zeynep"]; u.ben != "şule" || !es.teklifci || es.pc == nil {
		t.Fatalf("%s: %+v", u.ben, es)
	}
	if s := ekrani(u); !strings.Contains(s, "şule: mesaj 59") || strings.Contains(s, "taha: ") {
		t.Fatalf("mesajlarım:\n%s", s)
	}
	u.sesKapat(false)
}
