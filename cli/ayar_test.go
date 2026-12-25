package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// Her grubun anahtarı, kanalı ve paylaşımları kendi yerinde durur; dosya yalnızca kullanıcıya açıktır.
func TestAyarKaydi(t *testing.T) {
	yol := filepath.Join(t.TempDir(), "diszort.json")
	a, err := ayarOku(yol)
	if err != nil {
		t.Fatal(err)
	}
	a.Sunucu, a.Grup, a.Ad = "https://chat.ornek.com", "g1", "taha"
	a.Ses.MikSeviye = 120
	a.grup("g1").Anahtar, a.grup("g1").Kanal = "abc", "k1"
	a.grup("g2").Paylasilanlar = []PaylasilanDosya{{ID: "x", Yol: "/a.txt"}}
	a.grup("bakılıp geçilen")
	a.kisi("zeynep").Seviye = 40
	a.kisi("hep öntanımlı")
	if err := a.Kaydet(); err != nil {
		t.Fatal(err)
	}
	b, err := ayarOku(yol)
	if err != nil {
		t.Fatal(err)
	}
	if b.Sunucu != a.Sunucu || b.Grup != "g1" || b.Ad != "taha" || b.Ses.MikSeviye != 120 || b.kisi("zeynep").Seviye != 40 {
		t.Fatalf("%+v", b)
	}
	if b.grup("g1").Anahtar != "abc" || b.grup("g1").Kanal != "k1" || b.grup("g2").Anahtar != "" || len(b.grup("g2").Paylasilanlar) != 1 {
		t.Fatalf("%+v %+v", b.grup("g1"), b.grup("g2"))
	}
	if ham, _ := os.ReadFile(yol); strings.Contains(string(ham), "geçilen") || strings.Contains(string(ham), "öntanımlı") {
		t.Fatalf("boş kayıtlar da yazıldı: %s", ham)
	}
	if bilgi, _ := os.Stat(yol); !windowsMu && bilgi.Mode().Perm() != 0o600 {
		t.Fatalf("izin %v", bilgi.Mode().Perm())
	}
}

// Elle bozulmuş ayar dosyası (kişisi ya da grubu null) programı düşürmez.
func TestBosKisiAyari(t *testing.T) {
	yol := filepath.Join(t.TempDir(), "diszort.json")
	os.WriteFile(yol, []byte(`{"sunucu":"https://chat.ornek.com","gruplar":{"g1":null},"kisiler":{"ali":null,"zeynep":{"seviye":40,"yayinSeviye":100}}}`), 0o600)
	a, err := ayarOku(yol)
	if err != nil {
		t.Fatal(err)
	}
	if a.grup("g1") == nil || a.kisi("ali").Seviye != 100 || a.kisi("zeynep").Seviye != 40 {
		t.Fatalf("%+v %+v", a.kisi("ali"), a.kisi("zeynep"))
	}
	if err := a.Kaydet(); err != nil {
		t.Fatal(err)
	}
}

func TestAdresDuzelt(t *testing.T) {
	// Tarayıcının adres çubuğundan kopyalanan adres grubu da söyler (kanal sayılmaz).
	for a, beklenen := range map[string][2]string{
		"chat.ornek.com":                   {"https://chat.ornek.com", ""},
		"chat.ornek.com/#g1":               {"https://chat.ornek.com", "g1"},
		"https://chat.ornek.com/#g1/k%201": {"https://chat.ornek.com", "g1"},
		// Aynı sunucunun başka yazılışları aynı adrestir (yoksa anahtarlar unutulurdu).
		"https://Chat.Ornek.com/":    {"https://chat.ornek.com", ""},
		"HTTPS://chat.ornek.com:443": {"https://chat.ornek.com", ""},
		"chat.ornek.com:443/#g1":     {"https://chat.ornek.com", "g1"},
		"http://10.0.0.5:80":         {"http://10.0.0.5", ""},
		"http://10.0.0.5:3000":       {"http://10.0.0.5:3000", ""},
		"https://x.com:80":           {"https://x.com:80", ""},
		"http://[::1]:80/":           {"http://[::1]", ""},
	} {
		if k, g, ok := adresDuzelt(a); !ok || k != beklenen[0] || g != beklenen[1] {
			t.Errorf("%q → %q %q %v", a, k, g, ok)
		}
	}
	if _, _, ok := adresDuzelt("   "); ok {
		t.Fatal("boş adres kabul edildi")
	}
}
