//go:build linux

package main

import (
	"bytes"
	"encoding/binary"
	"errors"
	"io"
	"math"
	"os"
	"os/exec"
	"testing"
	"time"
)

// pulseAudio: denemeye özel ses sunucusu. hoparlor (varsayılan çıkış) ve kulaklik aygıt; islemci, sesi işleyip hoparlöre
// veren bir program (EasyEffects gibi). PulseAudio kurulu değilse deneme atlanır (ZORUNLU=1: patlar).
func pulseAudio(t *testing.T) {
	if _, err := exec.LookPath("pulseaudio"); err != nil && os.Getenv("ZORUNLU") != "1" {
		t.Skip("PulseAudio yok (sudo apt install pulseaudio pulseaudio-utils)")
	}
	klasor := t.TempDir()
	for _, ad := range []string{"XDG_RUNTIME_DIR", "PULSE_RUNTIME_PATH", "PULSE_STATE_PATH"} {
		t.Setenv(ad, klasor)
	}
	t.Setenv("PULSE_SERVER", "unix:"+klasor+"/native")
	cikis := "--load=module-null-sink norewinds=1 sink_name="
	p := exec.Command("pulseaudio", "-n", "--daemonize=no", "--exit-idle-time=-1", "--use-pid-file=no", "--load=module-native-protocol-unix",
		cikis+"hoparlor sink_properties=device.api=alsa", cikis+"kulaklik sink_properties=device.api=alsa", cikis+"islemci")
	if err := p.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		p.Process.Kill()
		p.Wait()
	})
	for son := time.Now().Add(10 * time.Second); exec.Command("pactl", "set-default-sink", "hoparlor").Run() != nil; time.Sleep(50 * time.Millisecond) {
		if time.Now().After(son) {
			t.Fatal("PulseAudio başlamadı")
		}
	}
}

// cal: uygulama, çıkışta bir ton çalar.
func cal(t *testing.T, uygulama, cikis string, hz float64) {
	ton := make([]float32, 2*10*ornekHizi)
	for i := range ton {
		ton[i] = float32(0.2 * math.Sin(2*math.Pi*hz*float64(i/2)/ornekHizi))
	}
	veri, _ := binary.Append(nil, binary.LittleEndian, ton)
	p := exec.Command("pacat", "--client-name="+uygulama, "--device="+cikis, "--format=float32le", "--rate=48000", "--channels=2")
	p.Stdin = bytes.NewReader(veri)
	if err := p.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		p.Process.Kill()
		p.Wait()
	})
}

// kayit: sesiYaz'ın yazdıkları; dolunca yazdırmaz.
type kayit struct {
	bytes.Buffer
	boy int
}

func (k *kayit) Write(b []byte) (int, error) {
	if k.Len() >= k.boy {
		return 0, io.ErrShortWrite
	}
	return k.Buffer.Write(b)
}

// Paylaşılan ses, Diszort'un ve bilgisayarın çaldığı çıkıştakilerdir; kanaldakilerin sesi hiç karışmaz.
func TestSesiYaz(t *testing.T) {
	type calan struct {
		uygulama, cikis string
		gitmeli         bool
	}
	for ad, calanlar := range map[string][]calan{
		"Diszort başka bir aygıtta":            {{"Diszort", "kulaklik", false}, {"oyun", "kulaklik", true}, {"muzik", "hoparlor", true}},
		"Diszort'un sesi bir programdan geçer": {{"Diszort", "islemci", false}, {"oyun", "islemci", true}, {"islemcininki", "hoparlor", false}},
		"Diszort çalmıyor":                     {{"muzik", "hoparlor", true}, {"oyun", "kulaklik", false}},
	} {
		t.Run(ad, func(t *testing.T) {
			pulseAudio(t)
			k := &kayit{boy: 2 * ornekHizi * cerceve}
			bitti := make(chan error)
			go func() { bitti <- sesiYaz(k) }()
			hz := func(i int) float64 { return 440 * math.Pow(2, float64(i)) }
			for i, c := range calanlar { // paylaşım başladıktan sonra çalmaya başlayanlar
				cal(t, c.uygulama, c.cikis, hz(i))
			}
			if err := <-bitti; !errors.Is(err, io.ErrShortWrite) {
				t.Fatal(err)
			}
			ses := make([]float32, 2*ornekHizi) // son bir saniye
			binary.Decode(k.Bytes()[k.Len()-ornekHizi*cerceve:], binary.LittleEndian, ses)
			for i, c := range calanlar {
				var x, y float64
				for j := range ornekHizi {
					sin, cos := math.Sincos(2 * math.Pi * hz(i) * float64(j) / ornekHizi)
					x += float64(ses[2*j]) * cos
					y += float64(ses[2*j]) * sin
				}
				if guc := 2 * math.Hypot(x, y) / ornekHizi; guc > 0.1 != c.gitmeli || guc > 0.005 != c.gitmeli {
					t.Errorf("%s (%s): %.4f, gitmesi %v olmalıydı", c.uygulama, c.cikis, guc, c.gitmeli)
				}
			}
		})
	}
}
