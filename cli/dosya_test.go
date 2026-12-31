package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/pion/webrtc/v4"
)

// İndirilen dosyanın adı: var olanın (ya da süren bir indirmenin) üstüne yazılmaz; dosya sistemine
// sığmayan ad kısalır, uzantısı kalır; klasöre bakılamıyorsa hata döner.
func TestIndirilenDosyaninAdi(t *testing.T) {
	klasor := t.TempDir()
	for _, ad := range []string{"a.txt", "b.txt.part"} {
		os.WriteFile(filepath.Join(klasor, ad), []byte("x"), 0o600)
	}
	kopuk := "kopuk (1).txt"
	os.Symlink(filepath.Join(klasor, "yok"), filepath.Join(klasor, "kopuk.txt"))
	if _, err := os.Lstat(filepath.Join(klasor, "kopuk.txt")); err != nil {
		kopuk = "kopuk.txt" // Windows'ta sembolik bağ yetki ister: oluşmadı
	}
	uzun := strings.Repeat("日", 116) + ".txt" // 120 birim: sunucunun sınırı; UTF-8'de 352 bayt
	for ad, beklenen := range map[string]string{
		"a.txt": "a (1).txt", "b.txt": "b (1).txt", "c.txt": "c.txt", "kopuk.txt": kopuk,
		"../x": ".._x", "..": "dosya", "": "dosya",
		uzun: strings.Repeat("日", 82) + ".txt", // 246 + 4 + ".part" ≤ 255
		// Uzantı sayılamayacak kadar uzun "uzantı" da kısalır.
		"a." + strings.Repeat("日", 118): "a." + strings.Repeat("日", 82),
	} {
		sureli(t, 5*time.Second, ad, func() {
			yol, err := bosAd(klasor, ad)
			if err != nil || filepath.Base(yol) != beklenen {
				t.Errorf("%q → %q (%v), beklenen %q", ad, filepath.Base(yol), err, beklenen)
				return
			}
			if err := os.WriteFile(yol+".part", nil, 0o600); err != nil {
				t.Errorf("%q yazılamadı: %v", ad, err)
			}
			os.Remove(yol + ".part")
		})
	}
	// Uzun adın ikincisi de sığar.
	os.WriteFile(filepath.Join(klasor, strings.Repeat("日", 82)+".txt"), nil, 0o600)
	sureli(t, 5*time.Second, "uzun adın ikincisi", func() {
		yol, err := bosAd(klasor, uzun)
		if ad := filepath.Base(yol); err != nil || !strings.HasSuffix(ad, "日 (1).txt") || len(ad)+len(".part") > 255 {
			t.Errorf("%q (%v)", ad, err)
		}
	})
	sureli(t, 5*time.Second, "klasör değil", func() {
		if yol, err := bosAd(filepath.Join(klasor, "a.txt"), "x.txt"); err == nil && !windowsMu {
			t.Errorf("klasör olmayan yerde ad bulundu: %s", yol)
		}
	})
}

// İndirme sürerken aynı adda başka bir dosya belirirse üstüne yazılmaz.
func TestIndirilenUstuneYazmaz(t *testing.T) {
	u := denemeUygulamasi(t)
	hedef := filepath.Join(t.TempDir(), "film.mkv")
	f, err := os.Create(hedef + ".part")
	if err != nil {
		t.Fatal(err)
	}
	f.WriteString("inen")
	os.WriteFile(hedef, []byte("kullanıcının"), 0o600)
	akt := &gelenAktarim{dosyaKaydi: &dosyaKaydi{DosyaBilgi: DosyaBilgi{ID: "x", Ad: "film.mkv", Boyut: 4}}, hedef: hedef, f: f}
	u.indirmeyiTamamla(akt)
	if b, _ := os.ReadFile(hedef); string(b) != "kullanıcının" {
		t.Fatalf("var olan dosyanın üstüne yazıldı: %q", b)
	}
	if b, _ := os.ReadFile(filepath.Join(filepath.Dir(hedef), "film (1).mkv")); string(b) != "inen" {
		t.Fatalf("inen dosya: %q", b)
	}
	if _, err := os.Lstat(hedef + ".part"); err == nil {
		t.Fatal(".part kaldı")
	}
}

// Çok dosya sunan: sunucu en çok 500'ünü tutar, 64 KB'ı aşan iletide bağlantıyı kapatır (durmadan
// yeniden bağlanılırdı). En yeni 500 dosya bildirilir, hangileri olduğu değişmez.
func TestCokDosyaSunan(t *testing.T) {
	u := denemeUygulamasi(t)
	gidenler := gidenleriTut(u)
	for i := 0; i < 2500; i++ {
		id := fmt.Sprintf("%048x", i)
		u.dosyalar.paylasimlarim[id] = &PaylasilanDosya{ID: id, Ad: fmt.Sprintf("%d.txt", i%7), Zaman: int64(i)}
	}
	u.paylasimlariBildir()
	g := turleri(gidenler(), "dosya-sun")
	if len(g) != 1 {
		t.Fatalf("bildirimler: %v", g)
	}
	idler := coz[[]string](g[0]["idler"])
	if len(idler) != 500 || idler[0] != fmt.Sprintf("%048x", 2000) || idler[499] != fmt.Sprintf("%048x", 2499) {
		t.Fatalf("%d dosya bildirildi (en yeni 500 olmalıydı)", len(idler))
	}
	// Bildirilmeyenler bırakılmaz: ayar dosyasında kalır.
	gelsin(t, u, `{"type":"dosya-sun","idler":[],"red":[]}`)
	if n := len(u.dosyalar.paylasimlarim); n != 2500 {
		t.Fatalf("%d paylaşım kaldı", n)
	}
}

// Paylaşımın zamanı ayar dosyasına yazılır (yeniden açılınca da en yeniler sunulsun).
func TestPaylasimZamani(t *testing.T) {
	u := denemeUygulamasi(t)
	gidenleriTut(u)
	yol := filepath.Join(t.TempDir(), "a.txt")
	os.WriteFile(yol, []byte("x"), 0o600)
	bas := time.Now().UnixMilli()
	u.dosyalariPaylas([]string{yol})
	a, err := ayarOku(u.ayar.yol)
	if err != nil {
		t.Fatal(err)
	}
	if p := a.grup("g1").Paylasilanlar; len(p) != 1 || p[0].Zaman < bas {
		t.Fatalf("%+v", p)
	}
}

// Olay döngüsünün kuyruğu doluyken indirme başlatmak programı kilitlemez (döngü kendi kuyruğuna
// yazmaya çalışıp sonsuza dek beklerdi).
func TestKuyrukDoluykenIndirme(t *testing.T) {
	u := denemeUygulamasi(t)
	gidenler := gidenleriTut(u)
	for len(u.is) < cap(u.is) {
		u.is <- func() {}
	}
	akt := gelenIndirme(t, u, "bora")
	defer u.dosyalariKapat()
	sureli(t, 5*time.Second, "indirme başlatma", func() { u.indirmeKanaliAc(akt) })
	donene(t, u, "teklif gönderildi", func() bool {
		for _, m := range turleri(gidenler(), "dosya-sinyal") {
			if v := m["veri"].(map[string]any); v["tur"] == "teklif" {
				return strings.Contains(coz[webrtc.SessionDescription](v["sdp"]).SDP, "webrtc-datachannel") // veri kanalı teklifin içinde
			}
		}
		return false
	})
	if akt.bag == nil || akt.bag.pc.SignalingState() != webrtc.SignalingStateHaveLocalOffer {
		t.Fatal("bağlantı kurulmuyor")
	}
}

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

// gelenIndirme: kisi'den süren bir indirme (bağlantısı daha kurulmamış).
func gelenIndirme(t *testing.T, u *Uygulama, kisi string) *gelenAktarim {
	t.Helper()
	hedef := filepath.Join(t.TempDir(), "film.mkv")
	f, err := os.Create(hedef + ".part")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { f.Close() })
	akt := &gelenAktarim{dosyaKaydi: &dosyaKaydi{DosyaBilgi: DosyaBilgi{ID: "x", Ad: "film.mkv", Boyut: 1 << 30}, sahip: kisi}, hedef: hedef, f: f}
	u.dosyalar.indirmeler["x"] = akt
	return akt
}

// Uzun bir indirme, arada ilerledikçe kaç kez kopsa da bırakılmaz; hiç ilerlemezse 6 denemede bırakılır.
func TestKopaKopaIndirme(t *testing.T) {
	u := denemeUygulamasi(t)
	akt := gelenIndirme(t, u, "bora")
	for i := 0; i < 20; i++ {
		akt.alinan.Add(1 << 20)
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

	// Paylaşanın dönmesi iki dakika beklenir; bu arada benim bağlantım koptuysa o sayılmaz.
	akt = gelenIndirme(t, u, "bora")
	bekle := func(bagli bool) {
		u.bagli = bagli
		for range 41 {
			u.yenidenIste(akt)
		}
	}
	if bekle(false); akt.bitti {
		t.Fatal("kendi kopukluğum paylaşana sayıldı")
	}
	if bekle(true); !akt.bitti {
		t.Fatal("dönmeyen paylaşan beklenmeye devam edildi")
	}
}

// uzakEs: dosya bağlantısının öbür ucu (başka birinin programı). tasi: uygulamanın yolladığı sinyalleri
// ona iletir (teklifse yanıtlar).
func uzakEs(t *testing.T, u *Uygulama, gidenler func() []map[string]any) (uzak *webrtc.PeerConnection, tasi func()) {
	uzak, err := webrtc.NewPeerConnection(webrtc.Configuration{})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		uzak.Close()
		u.dosyalariKapat()
	})
	return uzak, func() {
		for _, m := range turleri(gidenler(), "dosya-sinyal") {
			veri := m["veri"].(map[string]any)
			switch veri["tur"] {
			case "teklif", "yanit":
				if err := uzak.SetRemoteDescription(coz[webrtc.SessionDescription](veri["sdp"])); err != nil {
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
				uzak.AddICECandidate(coz[webrtc.ICECandidateInit](veri["aday"]))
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
	u.dosyaTeklifiGeldi("bora", "abcdefgh", *yerelTanim(t, uzak, teklif), nil)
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

// Veri kanalı açıldı ama paylaşan yanıt vermiyor (programı donmuş): sonsuza dek beklenmez, yeniden istenir. Sunucu
// "çevrimdışı" derse beklenmez; kurulmuş bağlantı ise onsuz da sürer.
func TestYanitVermeyenPaylasan(t *testing.T) {
	defer func(s time.Duration) { yanitSuresi = s }(yanitSuresi)
	yanitSuresi = 3 * time.Second // kanal bu sürede açılmalı
	u := denemeUygulamasi(t)
	u.bagli = true
	gidenler := gidenleriTut(u)
	uzak, tasi := uzakEs(t, u, gidenler)
	uzak.OnDataChannel(func(*webrtc.DataChannel) {}) // kabul eder, yanıtlamaz (yoksa pion kapatır)
	akt := gelenIndirme(t, u, "bora")
	ulasilamadi := func() {
		u.dosyaSinyaliGeldi("bora", json.RawMessage(fmt.Sprintf(`{"tur":"ulasilamadi","bag":%q}`, akt.bag.id)))
	}
	u.indirmeKanaliAc(akt)
	if ulasilamadi(); akt.bag != nil || akt.durum != "bekliyor" {
		t.Fatal("çevrimdışı paylaşan beklendi")
	}
	akt.zaman.Stop()
	akt.deneme = 0
	gidenler()
	u.indirmeKanaliAc(akt)
	dc := akt.kanal
	donene(t, u, "kanal açıldı", func() bool {
		tasi()
		return dc.ReadyState() == webrtc.DataChannelStateOpen
	})
	if ulasilamadi(); akt.bag == nil {
		t.Fatal("kurulmuş bağlantı kapatıldı")
	}
	donene(t, u, "yanıt gelmeyince yeniden denenir", func() bool { return akt.deneme == 1 && akt.durum == "bekliyor" })
}

// Paylaşan, aktarım sürerken adını değiştirirse kesilmez: sinyaller yeni adıyla gidip gelir. Değiştirdiği sırada bağlantım
// kopuksa mesajı yeniden gelince öğrenilir.
func TestPaylasaninAdiDegisir(t *testing.T) {
	u := denemeUygulamasi(t)
	gidenler := gidenleriTut(u)
	akt := gelenIndirme(t, u, "bora")
	u.dosyalar.gorulenler = append(u.dosyalar.gorulenler, akt.dosyaKaydi)
	defer u.dosyalariKapat()
	u.indirmeKanaliAc(akt)
	gidenler()
	gelsin(t, u, `{"type":"ad-degisti","eski":"bora","yeni":"boran"}`)
	donene(t, u, "aday gönderildi", func() bool {
		g := turleri(gidenler(), "dosya-sinyal")
		if len(g) > 0 && g[0]["to"] != "boran" {
			t.Fatalf("eski adına gitti: %v", g[0])
		}
		return len(g) > 0
	})
	u.dosyaSinyaliGeldi("boran", json.RawMessage(fmt.Sprintf(`{"tur":"kapat","bag":%q}`, akt.bag.id)))
	if akt.bag != nil || akt.sahip != "boran" {
		t.Fatalf("yeni adıyla gelen sinyal işlenmedi (%s)", akt.sahip)
	}
	if k := u.dosyaGoruldu(akt.DosyaBilgi, "bora k."); k.sahip != "bora k." || len(u.dosyalar.gorulenler) != 1 {
		t.Fatalf("%+v", k)
	}
}

// Kapanırken yarım kalan indirmenin dosyası İndirilenler'de bırakılmaz (kaldığı yerden sürmez).
func TestYarimIndirmeSilinir(t *testing.T) {
	u := denemeUygulamasi(t)
	akt := gelenIndirme(t, u, "bora")
	u.bitir(nil)
	if _, err := os.Stat(akt.hedef + ".part"); err == nil {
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
