package main

import (
	"encoding/json"
	"fmt"
	"log"
	"math"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/gorilla/websocket"
	"github.com/pion/logging"
	"github.com/pion/turn/v5"
)

// Dışarıdan denenemeyen ya da uzun süren davranışlar; gerisi test/protokol.js ve test/sunucu.js'te.

func denemeSunucusu(t *testing.T) (*sunucu, *grup) {
	t.Helper()
	s := &sunucu{a: &ayarlar{kisiLimiti: 10, maxKisi: 10, sesAski: time.Minute}, turn: &turnSunucusu{sir: []byte("x")}, gruplar: map[string]*grup{}, dosyalar: webDosyalari(), grupKlasoru: t.TempDir()}
	s.birKezler.son = map[string]string{}
	s.turn.adresAyarla(netip.MustParseAddr("192.0.2.7"), nil)
	if err := os.Mkdir(filepath.Join(s.grupKlasoru, "deneme"), 0o700); err != nil {
		t.Fatal(err)
	}
	s.klasoreBak()
	for _, g := range s.gruplar {
		t.Cleanup(func() { g.db.Close() })
		return s, g
	}
	t.Fatal("grup açılmadı")
	return nil, nil
}

// baglantiEkle: ağsız bağlantı; giden iletiler kuyrukta birikir.
func baglantiEkle(g *grup) *baglanti {
	b := &baglanti{g: g, uyan: make(chan struct{}, 1), bitti: make(chan struct{}), acilis: time.Now(), sayaclar: map[string]*sayac{}}
	g.baglantilar[b] = true
	return b
}

func kisiEkle(g *grup, ad string) *baglanti {
	b := baglantiEkle(g)
	kapiCal(b, ad, false)
	g.karar(b.istek, true, "deneme")
	return b
}

// baglan: gerçek WebSocket bağlantısı, iki ucuyla. İstemcininki, sunucu bağlantıyı gruba eklemeden de açılmış
// olabilir: eklenmesi beklenir.
func baglan(t *testing.T, s *sunucu, g *grup) (*websocket.Conn, *baglanti) {
	t.Helper()
	h := httptest.NewServer(s)
	t.Cleanup(h.Close)
	c, _, err := websocket.DefaultDialer.Dial(strings.Replace(h.URL, "http", "ws", 1)+"/rtc?grup="+g.id, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { c.Close() })
	for range 1000 {
		s.kilit.Lock()
		for b := range g.baglantilar {
			s.kilit.Unlock()
			return c, b
		}
		s.kilit.Unlock()
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatal("bağlantı gruba eklenmedi")
	return nil, nil
}

func gidenler(b *baglanti) (liste []ileti) {
	b.kuyruk.Lock()
	defer b.kuyruk.Unlock()
	for _, v := range b.kuyruk.iletiler {
		var m ileti
		json.Unmarshal(v, &m)
		liste = append(liste, m)
	}
	b.kuyruk.iletiler, b.kuyruk.bayt = nil, 0
	return
}

func gonderilen(alanlar o) (m ileti) {
	json.Unmarshal(jsonYaz(alanlar), &m)
	return
}

// Terminale yazılan yanıt sorulan kişiye gider; kimin için olduğu belli değilse kimse kabul edilmez.
func TestKonsol(t *testing.T) {
	s, g := denemeSunucusu(t)
	var gunluk strings.Builder
	log.SetOutput(&gunluk)
	t.Cleanup(func() { log.SetOutput(os.Stderr) })
	yazildi := func(beklenen string) {
		t.Helper()
		if !strings.Contains(gunluk.String(), beklenen) {
			t.Fatalf("%q bekleniyordu:\n%s", beklenen, gunluk.String())
		}
		gunluk.Reset()
	}
	cal := func(ad string) *baglanti {
		b := baglantiEkle(g)
		b.ip = ad
		b.isle(gonderilen(o{"type": "giris", "ad": ad}))
		if b.istek == nil {
			t.Fatalf("%s kapıda değil: %s", ad, jsonYaz(gidenler(b)))
		}
		return b
	}
	okundu := func(b *baglanti) { b.istek.zaman = b.istek.zaman.Add(-konsolOkuma) }

	g.baglantiKoptu(cal("terminalsiz"))
	yazildi("terminalsiz girmek istiyor. Soracak kimse yok")
	s.konsol = true

	taha := cal("taha")
	yazildi("[deneme] taha girmek istiyor. Kabul edilsin mi? (e/h)")
	s.konsolSatiri("e") // soru daha yeni çıktı: okunmuş olamaz
	yazildi("e2 / h2  [deneme] taha")
	okundu(taha)
	for _, satir := range []string{"", "help", "exit", "e taha", "e1", "e22"} {
		s.konsolSatiri(satir)
	}
	if len(g.uyeler) != 0 || taha.istek == nil {
		t.Fatal("yanıt olmayan satır karar sayıldı", g.uyeler)
	}
	gunluk.Reset()
	s.konsolSatiri(" Evet ")
	yazildi("[deneme] taha kabul edildi (terminalden)")
	if taha.ad != "taha" || !g.uye("taha") {
		t.Fatal("kabul edilen içeride değil")
	}

	// İki kişi bekliyor: yanıta numara gerekir.
	ayse := cal("ayşe")
	yazildi("ayşe girmek istiyor. Kabul edilsin mi? (e/h)")
	ali := cal("ali")
	yazildi("ali girmek istiyor. Kabul edilsin mi? (e4/h4)")
	okundu(ayse)
	okundu(ali)
	s.konsolSatiri("e")
	yazildi("e3 / h3  [deneme] ayşe")
	// Yalın soru gidenindi; kalan numarasıyla sorulmuştu.
	g.baglantiKoptu(ayse)
	yazildi("ayşe girmekten vazgeçti")
	s.konsolSatiri("e")
	yazildi("e4 / h4  [deneme] ali")
	s.konsolSatiri("HAYIR 4")
	yazildi("ali reddedildi (terminalden)")
	s.konsolSatiri("e4")
	yazildi("Kapıda bekleyen yok")
	if slices.Contains(g.uyeler, "ayşe") || slices.Contains(g.uyeler, "ali") {
		t.Fatal(g.uyeler)
	}

	// Beyaz listedeki bir adla gelen ayrıca söylenir. Dolu listeye yeni kişi alınmaz.
	g.kisiLimiti = 1
	g.baglantiKoptu(taha)
	gunluk.Reset()
	okundu(cal("taha"))
	yazildi("Bu ad beyaz listede kayıtlı")
	s.konsolSatiri("e")
	yazildi("taha kabul edildi (terminalden) (eski anahtarı iptal)")
	g.kisiLimiti = 2
	okundu(cal("veli"))
	g.kisiLimiti = 1
	s.konsolSatiri("e")
	yazildi("veli: Beyaz liste dolu (1/1)")
}

func TestEskiMesajlarSaatteBirSilinir(t *testing.T) {
	_, g := denemeSunucusu(t)
	b := kisiEkle(g, "taha")
	b.isle(gonderilen(o{"type": "yazi", "kanal": "genel", "metin": "eski"}))
	b.isle(gonderilen(o{"type": "dosya-paylas", "kanal": "genel", "id": strings.Repeat("a", 24), "ad": "x", "boyut": 1}))
	gidenler(b)
	if err := g.eskileriSil(time.Now()); err != nil || len(gidenler(b)) != 0 {
		t.Fatal("silinecek bir şey yokken yayın yapılmamalı", err)
	}
	simdi := time.Now().Add(mesajOmru + time.Second)
	if err := g.eskileriSil(simdi); err != nil {
		t.Fatal(err)
	}
	m := gidenler(b)
	if len(m) != 1 || m[0].metin("type") != "sohbet-temizlendi" || m[0].metin("ad") != "" || m[0].metin("silinen") != "2" {
		t.Fatalf("açık sayfalara söylenmeli: %s", jsonYaz(m))
	}
	if once, _ := m[0].tamSayi("once"); once != simdi.Add(-mesajOmru).UnixMilli() {
		t.Fatal("once", once)
	}
	if len(b.sunulan) != 0 {
		t.Fatal("silinen dosya sunuluyor görünüyor")
	}
	if ms, d, _ := g.db.sayilar(); ms != 0 || d != 0 {
		t.Fatal(ms, d)
	}
}

func TestYazilamayanVeritabani(t *testing.T) {
	_, g := denemeSunucusu(t)
	b := kisiEkle(g, "taha")
	gidenler(b)
	if _, err := g.db.Exec("PRAGMA query_only=ON"); err != nil {
		t.Fatal(err)
	}
	b.isle(gonderilen(o{"type": "yazi", "kanal": "genel", "metin": "x"}))
	if m := gidenler(b); len(m) != 1 || m[0].metin("kod") != "yazi-red" {
		t.Fatalf("%s", jsonYaz(m))
	}
	// Kabul yazılamıyorsa kapıdaki beklemeye devam eder.
	yeni := baglantiEkle(g)
	kapiCal(yeni, "ayşe", false)
	if g.karar(yeni.istek, true, "deneme") == "" || yeni.istek == nil || yeni.ad != "" {
		t.Fatal("kaydedilemeyen kişi içeri alındı ya da isteği düştü")
	}
}

// Sunucu kapalıyken kopyalanan grup: kimlik (içeridekilerin anahtarı ona bağlıdır) asıl klasörde kalır.
func TestKapaliykenKopyalananGrup(t *testing.T) {
	s, g := denemeSunucusu(t)
	g.kapat()
	for i := range 5 {
		if err := os.CopyFS(filepath.Join(s.grupKlasoru, fmt.Sprintf("deneme %d", i+2)), os.DirFS(g.klasor)); err != nil {
			t.Fatal(err)
		}
	}
	s.klasoreBak()
	if asil := s.gruplar[g.id]; len(s.gruplar) != 6 || asil.ad != "deneme" {
		t.Errorf("%d grup; asıl kimlik %q klasöründe", len(s.gruplar), asil.ad)
	}
	for _, g := range s.gruplar {
		g.kapat()
	}
}

func TestDosyaKaydiVeMesajiBirlikte(t *testing.T) {
	_, g := denemeSunucusu(t)
	d := &dosya{ID: strings.Repeat("c", 24), Ad: "x", Boyut: 1, Tur: "a/b"}
	if _, err := g.db.dosyaMesajiEkle("genel", "taha", d); err != nil {
		t.Fatal(err)
	}
	// Aynı kimlikle ikinci dosya: kaydı yazılamaz, mesajı da kalmamalı.
	if _, err := g.db.dosyaMesajiEkle("genel", "taha", d); err == nil {
		t.Fatal("aynı kimlik ikinci kez yazıldı")
	}
	if ms, ds, _ := g.db.sayilar(); ms != 1 || ds != 1 {
		t.Fatal(ms, ds)
	}
}

func TestIletiHosgorusu(t *testing.T) {
	var m ileti
	json.Unmarshal([]byte(`{"bos":null,"sayi":5,"metin":"7","dizi":[1],"eksi":-1,"buyuk":9007199254740992,"kesir":1.5,"dogru":true,"yanlis":false,"sifir":0}`), &m)
	for alan, beklenen := range map[string]string{"bos": "", "yok": "", "sayi": "5", "metin": "7", "dizi": ""} {
		if m.metin(alan) != beklenen {
			t.Errorf("%s: %q", alan, m.metin(alan))
		}
	}
	for alan, beklenen := range map[string]bool{"sayi": true, "metin": true, "eksi": false, "buyuk": false, "kesir": false, "dizi": false, "yok": false, "sifir": true} {
		if _, olur := m.tamSayi(alan); olur != beklenen {
			t.Errorf("%s tam sayı: %v", alan, olur)
		}
	}
	for alan, beklenen := range map[string]bool{"dogru": true, "yanlis": false, "sifir": false, "bos": false, "yok": false, "sayi": true, "metin": true} {
		if m.evet(alan) != beklenen {
			t.Errorf("%s: %v", alan, m.evet(alan))
		}
	}
	// Beklenmeyen türde alanlar hiçbir işleyiciyi düşürmemeli.
	_, g := denemeSunucusu(t)
	b, c := kisiEkle(g, "a"), kisiEkle(g, "b")
	for _, x := range []*baglanti{b, c} {
		x.isle(gonderilen(o{"type": "ses-gir", "kanal": "oyun"}))
	}
	for tur := range isleyiciler {
		if tur == "at" || tur == "sohbet-temizle" || tur == "kanal-sil" {
			continue
		}
		for _, deger := range []any{nil, 5, "x", true, []any{1, nil}, o{"a": nil, "b": o{}}, math.MaxInt64} {
			m := gonderilen(o{"type": tur})
			for _, alan := range []string{"ad", "id", "anahtar", "ses", "kanal", "metin", "once", "to", "sdp", "ice", "veri", "idler", "yayin", "deger", "tur", "boyut", "kabul", "devam"} {
				m[alan] = jsonYaz(deger)
			}
			b.isle(m)
		}
	}
	for _, m := range gidenler(b) {
		if strings.Contains(m.metin("message"), "Sunucuda bir hata") {
			t.Errorf("%s", jsonYaz(m))
		}
	}
}

func TestMetin(t *testing.T) {
	for _, d := range [][2]string{
		{sadeMetin("  ta\u200bha \t\n x ", 32), "taha x"},
		{sadeMetin("e\u0301", 32), "é"},
		{sadeMetin(strings.Repeat("e", 31)+"😀", 32), strings.Repeat("e", 31)},
		{sadeMetin("ab  c", 3), "ab"},
		{kanalKimligi("Sesli Sohbet"), "sesli-sohbet"},
		{kanalKimligi("ÇAĞRI Işık İĞNE!"), "cagri-isik-igne"},
		{kanalKimligi("日本"), "kanal"},
		{guvenliAd("../..\\gizli\u202egnp.exe"), "_.._gizlignp.exe"},
		{guvenliAd("..."), "dosya"},
		{dosyaTuru("a.PNG", "text/html"), "image/png"},
		{dosyaTuru("a.html", "Text/HTML"), "text/html"},
		{dosyaTuru("a", "bozuk tür"), "application/octet-stream"},
	} {
		if d[0] != d[1] {
			t.Errorf("%q, beklenen %q", d[0], d[1])
		}
	}
}

// Adını değiştirenin eski adlarına yola çıkmış iletiler de ona gider; biraz sonra o adlar artık kimsenin değildir.
func TestEskiAdaGelen(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		_, g := denemeSunucusu(t)
		b, c := kisiEkle(g, "ayşe"), kisiEkle(g, "can")
		degistir := func(b *baglanti, ad string) { adDegistir(b, gonderilen(o{"ad": ad})) }
		alan := func(adlar ...string) (alanlar []*baglanti) {
			for _, ad := range adlar {
				alanlar = append(alanlar, g.alici(gonderilen(o{"to": ad})))
			}
			return
		}
		degistir(b, "derya")
		degistir(b, "deniz")
		if a := alan("ayşe", "derya", "deniz", "can", ""); !slices.Equal(a, []*baglanti{b, b, b, c, nil}) {
			t.Fatal("eski adlarına gelen ulaşmadı")
		}
		degistir(c, "ayşe")
		if a := alan("ayşe", "derya", "can"); !slices.Equal(a, []*baglanti{c, b, c}) {
			t.Fatal("ad başkasına geçti; gelen eski sahibine gitti")
		}
		degistir(c, "can")
		if a := alan("ayşe", "can"); !slices.Equal(a, []*baglanti{c, c}) {
			t.Fatal("adı son bırakana gitmedi")
		}
		time.Sleep(time.Minute)
		if a := alan("ayşe", "derya", "deniz"); !slices.Equal(a, []*baglanti{nil, nil, b}) {
			t.Fatal("eski adlar sahipsiz kalmadı")
		}
		degistir(b, "ece")
		if len(g.eskiAdlar) != 1 {
			t.Fatalf("bayatlar silinmedi: %d", len(g.eskiAdlar))
		}
	})
}

// Herkes birden kopunca (ör. vekil yeniden başladı) giriş freni dönenleri sırayla alır: sonuncunun da sesli kanaldaki yeri
// durur (yeri düşenin ötekilerle süren sesi kesilirdi).
func TestHerkesKopunca(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		s, g := denemeSunucusu(t)
		s.a.girisAralik = 10 * time.Second
		s.kilit.Lock()
		defer s.kilit.Unlock()
		kanal := g.kanallar[slices.IndexFunc(g.kanallar, func(k kanal) bool { return k.Tur == "ses" })].ID
		for i := range 10 {
			sesGir(kisiEkle(g, fmt.Sprintf("kişi%d", i)), gonderilen(o{"kanal": kanal}))
		}
		onceki := slices.Clone(g.koltuklar)
		for b := range g.baglantilar {
			g.baglantiKoptu(b)
		}
		for _, k := range onceki {
			for bekle := g.girisFreni(); bekle > 0; bekle = g.girisFreni() {
				s.kilit.Unlock()
				time.Sleep(bekle + time.Second)
				s.kilit.Lock()
			}
			b := baglantiEkle(g)
			g.oturumAc(b, k.ad, "", kanal)
			sesGir(b, gonderilen(o{"kanal": kanal, "devam": true}))
		}
		if !slices.Equal(onceki, g.koltuklar) {
			t.Fatalf("yerini koruyan: %d, olmalı: %d", len(slices.DeleteFunc(slices.Clone(onceki), func(k *koltuk) bool { return !slices.Contains(g.koltuklar, k) })), len(onceki))
		}
	})
}

// Telefon arka planda ağı bir süre bekletince (yoklamalara yanıt yok) bağlantı hemen düşmemeli.
func TestNabiz(t *testing.T) {
	s, g := denemeSunucusu(t)
	c, _ := baglan(t, s, g)
	yoklama := make(chan bool, 10)
	c.SetPingHandler(func(string) error { yoklama <- true; return nil }) // yanıt vermez
	kapandi := make(chan error, 1)
	go func() {
		for {
			if _, _, err := c.ReadMessage(); err != nil {
				kapandi <- err
				return
			}
		}
	}()
	yokla := func() {
		s.kilit.Lock()
		nabizYokla(g)
		s.kilit.Unlock()
	}
	for range nabizToleransi {
		yokla()
		<-yoklama
	}
	select {
	case err := <-kapandi:
		t.Fatal("erken düştü", err)
	case <-time.After(100 * time.Millisecond):
	}
	yokla()
	select {
	case <-kapandi:
	case <-time.After(2 * time.Second):
		t.Fatal("yanıt vermeyen bağlantı düşürülmedi")
	}
}

// Okumayan istemci sunucuyu bekletmez; biriken sınırı aşınca düşürülür.
func TestOkumayanIstemci(t *testing.T) {
	s, g := denemeSunucusu(t)
	_, b := baglan(t, s, g)
	bas, veri := time.Now(), []byte(`"`+strings.Repeat("x", 60000)+`"`)
	for range 1000 {
		b.yaz(veri)
	}
	if sure := time.Since(bas); sure > time.Second {
		t.Fatal("gönderen bekledi", sure)
	}
	select {
	case <-b.bitti:
	case <-time.After(3 * time.Second):
		t.Fatal("okumayan istemci düşürülmedi")
	}
}

func TestIstemciIP(t *testing.T) {
	for _, d := range [][3]string{
		{"127.0.0.1:5", "203.0.113.9, 10.0.0.1", "203.0.113.9"},
		{"127.0.0.1:5", "", "127.0.0.1"},
		{"198.51.100.4:5", "203.0.113.9", "198.51.100.4"}, // dışarıdan gelen başlığı kendisi yazmış olabilir
	} {
		r := httptest.NewRequest(http.MethodGet, "/rtc", nil)
		r.RemoteAddr = d[0]
		r.Header.Set("X-Forwarded-For", d[1])
		if ip := istemciIP(r); ip != d[2] {
			t.Errorf("%v: %s", d, ip)
		}
	}
}

// ---------------------------------------------------------------- TURN

func turnAc(t *testing.T) (*turnSunucusu, string) {
	t.Helper()
	bos, err := net.ListenUDP("udp4", nil)
	if err != nil {
		t.Fatal(err)
	}
	port := bos.LocalAddr().(*net.UDPAddr).Port
	bos.Close()
	s, err := turnBaslat(&ayarlar{turnPort: port, aktarimPortlar: [2]int{40000, 45000}})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(s.kapat)
	// Dış IP bu makinede yok (bulut sunucusu NAT'ın arkasındadır): aktarımdan aktarıma giden paket yine ulaşmalı.
	s.adresAyarla(netip.MustParseAddr("203.0.113.77"), kartlardakiAdresler())
	return s, fmt.Sprintf("127.0.0.1:%d", port)
}

func turnIstemcisi(t *testing.T, s *turnSunucusu, ag, adres string) *turn.Client {
	t.Helper()
	ice := s.iceSunuculari().(o)["iceServers"].([]any)[1].(o)
	return turnIstemcisiYap(t, ag, adres, ice["username"].(string), ice["credential"].(string))
}

func turnIstemcisiYap(t *testing.T, ag, adres, kullanici, sifre string) *turn.Client {
	t.Helper()
	var soket net.PacketConn
	var err error
	if ag == "tcp" {
		var c net.Conn
		if c, err = net.Dial("tcp4", adres); err == nil {
			soket = turn.NewSTUNConn(c)
		}
	} else {
		soket, err = net.ListenPacket("udp4", "127.0.0.1:0")
	}
	if err != nil {
		t.Fatal(err)
	}
	c, err := turn.NewClient(&turn.ClientConfig{STUNServerAddr: adres, TURNServerAddr: adres, Conn: soket, Username: kullanici, Password: sifre, Realm: turnBolgesi, LoggerFactory: &logging.DefaultLoggerFactory{DefaultLogLevel: logging.LogLevelDisabled}})
	if err != nil {
		t.Fatal(err)
	}
	if err := c.Listen(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { c.Close(); soket.Close() })
	return c
}

func alinan(t *testing.T, c net.PacketConn) (string, net.Addr) {
	t.Helper()
	b := make([]byte, 1500)
	c.SetReadDeadline(time.Now().Add(2 * time.Second))
	n, kimden, err := c.ReadFrom(b)
	if err != nil {
		t.Fatal(err)
	}
	return string(b[:n]), kimden
}

func TestTurnAktarimdanAktarima(t *testing.T) {
	for _, ag := range []string{"udp", "tcp"} { // tcp: ağı UDP'yi engelleyenler
		t.Run(ag, func(t *testing.T) { aktarimdanAktarima(t, ag) })
	}
}

func aktarimdanAktarima(t *testing.T, ag string) {
	s, adres := turnAc(t)
	istemci := turnIstemcisi(t, s, ag, adres)
	// STUN: tarayıcı dışarıdan görünen adresini buradan öğrenir.
	if gorunen, err := istemci.SendBindingRequest(); err != nil || !strings.HasPrefix(gorunen.String(), "127.0.0.1:") {
		t.Fatal(gorunen, err)
	}
	a, err := istemci.Allocate()
	if err != nil {
		t.Fatal(err)
	}
	b, err := turnIstemcisi(t, s, "udp", adres).Allocate()
	if err != nil {
		t.Fatal(err)
	}
	if ip := a.LocalAddr().(*net.UDPAddr).IP.String(); ip != "203.0.113.77" {
		t.Fatal("aktarım adresi dış IP olmalı", ip)
	}
	// İki taraf da TURN'den: adres olarak birbirinin aktarımını kullanır.
	for range 3 { // ilk gönderim iznin kurulmasını bekler, karşı tarafın izni yoksa paketi düşer
		a.WriteTo([]byte("a'dan"), b.LocalAddr())
		b.WriteTo([]byte("b'den"), a.LocalAddr())
	}
	if m, kimden := alinan(t, b); m != "a'dan" || kimden.String() != a.LocalAddr().String() {
		t.Fatal(m, kimden)
	}
	if m, kimden := alinan(t, a); m != "b'den" || kimden.String() != b.LocalAddr().String() {
		t.Fatal(m, kimden)
	}
	a.Close()
	b.Close()
	for i := 0; ; i++ {
		s.mu.Lock()
		kalan := len(s.aktarimlar) + len(s.sayi)
		s.mu.Unlock()
		if kalan == 0 {
			break
		}
		if i > 100 {
			t.Fatal("kapanan aktarım sayılmaya devam ediyor", kalan)
		}
		time.Sleep(20 * time.Millisecond)
	}
}

func TestTurnSunucununKendisineUlasamaz(t *testing.T) {
	s, adres := turnAc(t)
	kart := kartlardakiAdresler()
	if len(kart) == 0 {
		t.Skip("ağ kartı yok")
	}
	// Makinedeki başka bir hizmet, makinenin kendi adresinde.
	hizmet, err := net.ListenUDP("udp4", &net.UDPAddr{IP: kart[0].AsSlice()})
	if err != nil {
		t.Fatal(err)
	}
	defer hizmet.Close()
	a, err := turnIstemcisi(t, s, "udp", adres).Allocate()
	if err != nil {
		t.Fatal(err)
	}
	for range 3 {
		a.WriteTo([]byte("x"), hizmet.LocalAddr())
	}
	hizmet.SetReadDeadline(time.Now().Add(300 * time.Millisecond))
	if _, kimden, err := hizmet.ReadFromUDP(make([]byte, 10)); err == nil {
		t.Fatal("aktarım sunucudaki başka bir hizmete ulaştı", kimden)
	}
	for ip, beklenen := range map[string]bool{
		"127.0.0.1": false, "10.1.2.3": false, "172.20.0.1": false, "169.254.169.254": false, "224.0.0.1": false, "255.255.255.255": false, "::1": false,
		"192.168.1.5": true, "100.70.0.1": true, "203.0.113.77": true, "8.8.8.8": true, "::ffff:127.0.0.1": false,
	} {
		if !slices.Contains(kart, netip.MustParseAddr(ip)) && s.izin(nil, net.ParseIP(ip)) != beklenen {
			t.Errorf("%s için izin: %v", ip, !beklenen)
		}
	}
}

func TestTurnSifresiVeKotasi(t *testing.T) {
	s, adres := turnAc(t)
	if _, err := turnIstemcisiYap(t, "udp", adres, "9999999999:ab", "yanlis").Allocate(); err == nil {
		t.Fatal("yanlış şifreyle aktarım alındı")
	}
	eski := "1000:ab"
	if _, err := turnIstemcisiYap(t, "udp", adres, eski, s.sifre(eski)).Allocate(); err == nil {
		t.Fatal("süresi geçmiş şifreyle aktarım alındı")
	}
	s.mu.Lock()
	s.sayi["9999999999:ab"] = kullaniciAktarimi
	s.mu.Unlock()
	if _, err := turnIstemcisiYap(t, "udp", adres, "9999999999:ab", s.sifre("9999999999:ab")).Allocate(); err == nil {
		t.Fatal("kota aşıldı")
	}
	if _, err := turnIstemcisiYap(t, "udp", adres, "9999999999:cd", s.sifre("9999999999:cd")).Allocate(); err != nil {
		t.Fatal(err)
	}
}

func TestHizSiniri(t *testing.T) {
	var h hizSiniri
	gecen := 0
	for range 1000 {
		if h.gecer(1000) {
			gecen++
		}
	}
	if gecen < aktarimHizi/1000 || gecen > aktarimHizi/1000+50 {
		t.Fatal("bir anda geçen", gecen)
	}
	h.zaman = h.zaman.Add(-500 * time.Millisecond)
	if !h.gecer(aktarimHizi / 2) {
		t.Fatal("yarım saniyede yarısı boşalmalı")
	}
}
