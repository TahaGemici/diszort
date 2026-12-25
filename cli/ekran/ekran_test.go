package ekran

import (
	"bytes"
	"encoding/binary"
	"fmt"
	"os"
	"testing"
	"time"

	"github.com/TahaGemici/diszort/cli/ekran/deneme"
	"github.com/godbus/dbus/v5"
)

// X sunucusundan (Xvfb) bütün ekranı yakalayıp VP8'e kodlar.
func TestX11Yakala(t *testing.T) {
	if os.Getenv("EKRAN_DENE") != "1" { // =1: bu makinenin gerçek ekranı (DISPLAY)
		deneme.Xvfb(t)
	}
	ml, err := X11Monitorler()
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

// Wayland masaüstü ve ekran paylaşım portalı gerekir (EKRAN_DENE=1, WAYLAND_DISPLAY): portal üzerinden
// PipeWire akışını yakalayıp VP8'e kodlar; ikinci açılış hatırlanan seçimle (sormadan) olmalı.
func TestWaylandYakala(t *testing.T) {
	if os.Getenv("EKRAN_DENE") != "1" || Oturum() != "wayland" {
		t.Skip("EKRAN_DENE=1 ve Wayland oturumu ile çalışır")
	}
	belirtec := ""
	for kez := 1; kez <= 2; kez++ {
		var kareler, bayt int
		p, err := Baslat(Secim{Kare: 30, IzinBelirteci: belirtec})
		if err != nil {
			t.Fatal(kez, err)
		}
		p.IzleyenVar = func() bool { return true }
		p.Gonder = func(k []byte, _ time.Duration) {
			kareler++
			bayt += len(k)
		}
		time.Sleep(2 * time.Second)
		p.Durdur()
		<-p.Bitti
		t.Logf("%d. açılış: %s: %d kare, %d KB, hatırlama belirteci %q", kez, p.Bilgi(), kareler, bayt/1024, p.IzinBelirteci)
		if p.Hata != nil {
			t.Fatal(p.Hata)
		}
		if kareler < 20 {
			t.Fatalf("yeterli kare yok: %d", kareler)
		}
		belirtec = p.IzinBelirteci
	}
}

// PipeWire okuyucusu (portalsız): PW_DUGUM'deki görüntü kaynağına bağlanıp kareleri kodlar.
func TestPipeWireOkuyucu(t *testing.T) {
	d := os.Getenv("PW_DUGUM")
	if d == "" {
		t.Skip("PW_DUGUM ile çalışır")
	}
	var dugum uint32
	fmt.Sscanf(d, "%d", &dugum)
	w, err := pipewireDogrudan(dugum, 30)
	if err != nil {
		t.Fatal(err)
	}
	var kareler, bayt int
	p := kaynaktan(w, Secim{Kare: 30}, "")
	p.IzleyenVar = func() bool { return true }
	p.Gonder = func(k []byte, _ time.Duration) {
		kareler++
		bayt += len(k)
	}
	time.Sleep(2 * time.Second)
	p.Durdur()
	<-p.Bitti
	t.Logf("%s: %d kare, %d KB", p.Bilgi(), kareler, bayt/1024)
	if p.Hata != nil {
		t.Fatal(p.Hata)
	}
	if kareler < 20 {
		t.Fatalf("yeterli kare yok: %d", kareler)
	}
}

// Portalın Start yanıtı gerçek bir D-Bus iletisi gibi kodlanıp çözülür (yapılar orada []any olur),
// sonra wayland.go'nun ayrıştırmasından geçer. Ekran ya da D-Bus gerekmez.
func TestPortalBaslatYaniti(t *testing.T) {
	type akis struct {
		Dugum uint32
		Oz    map[string]dbus.Variant
	}
	govde := map[string]dbus.Variant{
		"streams": dbus.MakeVariant([]akis{{42, map[string]dbus.Variant{
			"size":        dbus.MakeVariant(struct{ G, Y int32 }{2560, 1440}),
			"source_type": dbus.MakeVariant(uint32(1)),
		}}}),
		"restore_token": dbus.MakeVariant("belirtec-123"),
	}
	m := &dbus.Message{Type: dbus.TypeSignal, Headers: map[dbus.HeaderField]dbus.Variant{
		dbus.FieldPath:      dbus.MakeVariant(dbus.ObjectPath("/org/freedesktop/portal/desktop/request/1_2/diszort1")),
		dbus.FieldInterface: dbus.MakeVariant("org.freedesktop.portal.Request"),
		dbus.FieldMember:    dbus.MakeVariant("Response"),
		dbus.FieldSignature: dbus.MakeVariant(dbus.SignatureOf(uint32(0), govde)),
	}, Body: []any{uint32(0), govde}}
	var b bytes.Buffer
	if err := m.EncodeTo(&b, binary.LittleEndian); err != nil {
		t.Fatal(err)
	}
	c, err := dbus.DecodeMessage(&b)
	if err != nil {
		t.Fatal(err)
	}
	sonuc, _ := c.Body[1].(map[string]dbus.Variant)
	dugum, boyut, belirtec, err := baslatYaniti(sonuc)
	if err != nil || dugum != 42 || boyut != "2560×1440" || belirtec != "belirtec-123" {
		t.Fatalf("düğüm %d, boy %q, belirteç %q, hata %v", dugum, boyut, belirtec, err)
	}
	if _, _, _, err := baslatYaniti(map[string]dbus.Variant{}); err == nil {
		t.Fatal("akışsız yanıt hata vermeli")
	}
}
