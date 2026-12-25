//go:build linux

package ses

import (
	"math"
	"os/exec"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/TahaGemici/diszort/cli/pulse/deneme"
)

func motorAc(t *testing.T) *Motor {
	t.Helper()
	deneme.PulseAudio(t)
	m := YeniMotor()
	t.Cleanup(m.Kapat)
	return m
}

func (m *Motor) acikOlanlar() (l []string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.mik != nil && !m.mik.bitti() {
		l = append(l, "mikrofon")
	}
	if m.pay != nil {
		l = append(l, "paylaşım")
	}
	if m.calma != nil && !m.calma.Kapali() {
		l = append(l, "hoparlör")
	}
	return l
}

// Açılırken vazgeçilen (kanala girip hemen çıkmak, mikrofonu hızlıca kapatıp açmak) açık kalmaz.
func TestAcilirkenVazgecme(t *testing.T) {
	m := motorAc(t)
	ayar := MikAyari{Kazanc: 1, EsikDb: math.NaN()}
	for i := 0; i < 30; i++ {
		m.Cikis(true, "")
		m.Mikrofon(true, ayar)
		m.Paylasim(true, "")
		time.Sleep(time.Duration(i) * 500 * time.Microsecond)
		m.Mikrofon(false, ayar)
		m.Paylasim(false, "")
		m.Cikis(false, "")
		time.Sleep(60 * time.Millisecond)
		if l := m.acikOlanlar(); len(l) > 0 {
			time.Sleep(1200 * time.Millisecond) // denetçi iki kez daha bakmış olur
			if l := m.acikOlanlar(); len(l) > 0 {
				t.Fatalf("%.1f ms sonra vazgeçildi; açık kalan: %s", float64(i)/2, strings.Join(l, ", "))
			}
		}
	}
}

// Açılırken değişen aygıt ve seviye de uygulanır.
func TestAcilirkenDegisenAygit(t *testing.T) {
	m := motorAc(t)
	for _, ad := range []string{"motor_a", "motor_b"} {
		no, err := exec.Command("pactl", "load-module", "module-null-sink", "sink_name="+ad).Output()
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { exec.Command("pactl", "unload-module", strings.TrimSpace(string(no))).Run() })
	}
	for i := 0; i < 20; i++ {
		m.Mikrofon(true, MikAyari{Aygit: "motor_a.monitor", Kazanc: 1, EsikDb: math.NaN()})
		m.Cikis(true, "motor_a")
		time.Sleep(time.Duration(i) * 500 * time.Microsecond)
		m.Mikrofon(true, MikAyari{Aygit: "motor_b.monitor", Kazanc: 1, EsikDb: math.NaN()})
		m.Cikis(true, "motor_b")
		var mik, cikis string
		for son := time.Now().Add(2 * time.Second); time.Now().Before(son); time.Sleep(10 * time.Millisecond) {
			mik = m.MikDurumu().Aygit
			m.mu.Lock()
			cikis = ""
			if m.calma != nil && !m.calma.Kapali() {
				cikis = m.calma.Aygit()
			}
			m.mu.Unlock()
			if mik == "motor_b.monitor" && cikis == "motor_b" {
				break
			}
		}
		if mik != "motor_b.monitor" || cikis != "motor_b" {
			t.Fatalf("%.1f ms sonra değişti; mikrofon %q, hoparlör %q", float64(i)/2, mik, cikis)
		}
		m.Mikrofon(false, MikAyari{Kazanc: 1})
		m.Cikis(false, "")
		time.Sleep(20 * time.Millisecond)
	}
}

// Aynı hata yeniden denenince yeniden söylenir.
func TestHataYenidenSoylenir(t *testing.T) {
	m := motorAc(t)
	var mu sync.Mutex
	var sozler []string
	m.Bildir = func(s string, hata bool) {
		mu.Lock()
		sozler = append(sozler, s)
		mu.Unlock()
	}
	for i := 1; i <= 2; i++ {
		m.Paylasim(true, "olmayan-aygit")
		time.Sleep(300 * time.Millisecond)
		m.Paylasim(false, "")
		time.Sleep(100 * time.Millisecond)
		mu.Lock()
		n := len(sozler)
		mu.Unlock()
		if n != i {
			t.Fatalf("%d. denemede %d kez söylendi: %q", i, n, sozler)
		}
	}
}

// Motorun bütünü: çaldığı ses mikrofonuna döner, kanala giden Opus paketlerinde duyulmamalı. Çıkış
// tamponu büyükken ve konuşma sürerken takılıp büyüyünce de (denetçi akışı yeniden açar).
func TestYankiMotor(t *testing.T) {
	deneme.PulseAudio(t)
	var wg sync.WaitGroup
	for _, d := range []struct {
		ad              string
		tampon, takilma int
	}{{"kucuk", 50, 0}, {"buyuk", 150, 0}, {"buyuyen", 50, 4}} {
		if c, err := exec.Command("pactl", "load-module", "module-null-sink", "sink_name="+d.ad, "rate=48000", "channels=2").CombinedOutput(); err != nil {
			t.Fatalf("pactl: %s", strings.TrimSpace(string(c)))
		}
		wg.Go(func() {
			m := YeniMotor()
			defer m.Kapat()
			coz, err := YeniCozucu()
			if err != nil {
				t.Error(err)
				return
			}
			defer coz.Kapat()
			var mu sync.Mutex
			var toplam float64
			var paket int
			cozulen := make([]float32, 5760*2)
			m.MikPaketi = func(p []byte, _ int, _ bool) {
				mu.Lock()
				defer mu.Unlock()
				if n, err := coz.Coz(p, cozulen, 0, false); err == nil {
					toplam += enerji(cozulen[:2*n])
					paket++
				}
			}
			// Kanala giden sesin bir saniyedeki paket başına enerjisi.
			olc := func() float64 {
				mu.Lock()
				toplam, paket = 0, 0
				mu.Unlock()
				time.Sleep(time.Second)
				mu.Lock()
				defer mu.Unlock()
				return toplam / float64(max(1, paket))
			}
			ayar := MikAyari{Aygit: d.ad + ".monitor", Kazanc: 1, EsikDb: math.NaN()}
			m.mu.Lock()
			m.cikisHedefMs = d.tampon
			m.tonlar = append(m.tonlar, ikiKanal(konusma(2500)))
			m.mu.Unlock()
			m.Cikis(true, d.ad)
			m.Mikrofon(true, ayar)
			time.Sleep(time.Second)
			kapali := olc()
			if kapali < 0.1 {
				t.Errorf("%s: engelleme kapalıyken yankı gitmeliydi (%.3f)", d.ad, kapali)
			}
			ayar.YankiEngel = true
			m.Mikrofon(true, ayar)
			for range d.takilma {
				m.mu.Lock() // çalma döngüsü bekler: ses sunucusunun kuyruğu boşalır
				time.Sleep(200 * time.Millisecond)
				m.mu.Unlock()
				time.Sleep(600 * time.Millisecond)
			}
			m.mu.Lock()
			tampon := m.cikisHedefMs
			m.mu.Unlock()
			if d.takilma > 0 && tampon < 100 {
				t.Errorf("%s: takılan çıkışın tamponu büyümeliydi (%d ms)", d.ad, tampon)
			}
			// Süzgeç birkaç saniyede oturur; yankı en geç 12 saniyede 12 dB azalmış olmalı.
			enIyi := math.Inf(-1)
			for son := time.Now().Add(12 * time.Second); enIyi < 12 && time.Now().Before(son); {
				enIyi = max(enIyi, desibel(kapali, olc()))
			}
			t.Logf("%s: tampon %d ms, yankı %.1f dB bastırıldı", d.ad, tampon, enIyi)
			if enIyi < 12 {
				t.Errorf("%s: yankı yeterince bastırılmadı: %.1f dB (tampon %d ms)", d.ad, enIyi, tampon)
			}
		})
	}
	wg.Wait()
}
