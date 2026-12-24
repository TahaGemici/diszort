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
