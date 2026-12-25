package main

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/pion/webrtc/v4"
)

// sureli: f en çok sure kadar sürer (sonsuz döngü denemeyi kilitlemesin).
func sureli(t *testing.T, sure time.Duration, ne string, f func()) {
	t.Helper()
	bitti := make(chan struct{})
	go func() {
		defer close(bitti)
		f()
	}()
	select {
	case <-bitti:
	case <-time.After(sure):
		t.Fatalf("%s: %v içinde bitmedi", ne, sure)
	}
}

// İndirilen dosyanın adı: var olanın (ya da süren bir indirmenin) üstüne yazılmaz; dosya sistemine
// sığmayan ad kısalır, uzantısı kalır; klasöre bakılamıyorsa hata döner (eskiden sonsuz döngüydü).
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
	akt := &gelenAktarim{id: "x", bilgi: &dosyaKaydi{DosyaBilgi: DosyaBilgi{Ad: "film.mkv", Boyut: 4}}, hedef: hedef, f: f, alinan: 4}
	u.dosyalar.indirmeler["x"] = akt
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
		u.dosyalar.paylasimlarim[id] = &yerelDosya{PaylasilanDosya{ID: id, Ad: fmt.Sprintf("%d.txt", i%7), Zaman: int64(i)}}
	}
	u.dosyalar.oturumHazir(u, nil)
	g := turleri(gidenler(), "dosya-sun")
	if len(g) != 1 {
		t.Fatalf("bildirimler: %v", g)
	}
	idler := g[0]["idler"].([]string)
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
	akt := &gelenAktarim{id: "x", bilgi: &dosyaKaydi{}, kisi: "bora", hedef: filepath.Join(t.TempDir(), "x")}
	u.dosyalar.indirmeler["x"] = akt
	defer u.dosyalar.hepsiniKapat(u)
	sureli(t, 5*time.Second, "indirme başlatma", func() { u.indirmeKanaliAc(akt) })
	donene(t, u, "teklif gönderildi", func() bool {
		for _, m := range turleri(gidenler(), "dosya-sinyal") {
			if v := m["veri"].(map[string]any); v["tur"] == "teklif" {
				sdp := v["sdp"].(map[string]string)["sdp"]
				return strings.Contains(sdp, "webrtc-datachannel") // veri kanalı teklifin içinde
			}
		}
		return false
	})
	if akt.bag == nil || akt.bag.pc.SignalingState() != webrtc.SignalingStateHaveLocalOffer {
		t.Fatal("bağlantı kurulmuyor")
	}
}
