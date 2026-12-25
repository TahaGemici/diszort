package ekran

import (
	"os"
	"testing"
	"time"

	"github.com/TahaGemici/diszort/cli/ekran/deneme"
)

// Birincil monitörü (Linux'ta Xvfb, Windows'ta masaüstü) yakalayıp VP8'e kodlar.
func TestEkranYakala(t *testing.T) {
	if os.Getenv("EKRAN_DENE") != "1" { // =1: bu makinenin gerçek ekranı (DISPLAY)
		deneme.Ekran(t)
	}
	ml, err := Monitorler()
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("monitörler: %v", ml)
	var kareler, anahtar, bayt int
	p, err := Baslat(Secim{Kare: 30})
	if err != nil {
		t.Fatal(err)
	}
	p.IzleyenVar = func() bool { return true }
	p.Gonder = func(k []byte, _ time.Duration) {
		kareler++
		bayt += len(k)
		if len(k) > 0 && k[0]&1 == 0 {
			anahtar++
		}
	}
	time.Sleep(2 * time.Second)
	p.Durdur()
	<-p.Bitti
	t.Logf("%s: %d kare, %d anahtar, %d KB", p.Bilgi(), kareler, anahtar, bayt/1024)
	if p.Hata != nil {
		t.Fatal(p.Hata)
	}
	if kareler < 30 || anahtar < 1 {
		t.Fatalf("yeterli kare yok: %d (anahtar %d)", kareler, anahtar)
	}
}

// kesikKaynak: bir süre kare vermeyen yakalama (yavaş ya da takılan masaüstü).
type kesikKaynak struct {
	bas       time.Time
	arada     [2]time.Duration
	veri      []byte
	birakilan int
}

func (k *kesikKaynak) kare() ([]byte, int, int, int, bool, error) {
	if g := time.Since(k.bas); g > k.arada[0] && g < k.arada[1] {
		return nil, 0, 0, 0, false, errKareYok
	}
	k.veri[time.Now().UnixNano()%int64(len(k.veri))]++
	return k.veri, 64 * 4, 64, 64, false, nil
}
func (k *kesikKaynak) birak()     { k.birakilan++ }
func (k *kesikKaynak) ad() string { return "deneme" }
func (k *kesikKaynak) kapat()     {}

// Karenin zamanı yakalandığı andır: arada kare gelmese de gerçek zamanla ilerler.
func TestKareZamani(t *testing.T) {
	bas := time.Now()
	p := kaynaktan(&kesikKaynak{bas: bas, arada: [2]time.Duration{200 * time.Millisecond, 800 * time.Millisecond}, veri: make([]byte, 64*64*4)}, Secim{Kare: 30}, "")
	var anlar []time.Duration
	p.IzleyenVar = func() bool { return true }
	p.Gonder = func(_ []byte, an time.Duration) {
		if fark := time.Since(bas) - an; fark < 0 || fark > 150*time.Millisecond {
			t.Errorf("karenin zamanı %v, gerçek %v", an, time.Since(bas))
		}
		anlar = append(anlar, an)
	}
	time.Sleep(1200 * time.Millisecond)
	p.Durdur()
	<-p.Bitti
	if len(anlar) < 8 || anlar[len(anlar)-1]-anlar[0] < 800*time.Millisecond {
		t.Fatalf("kare zamanları: %v", anlar)
	}
}
