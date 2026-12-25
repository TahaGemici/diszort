package ses

import (
	"fmt"
	"math"
	"math/rand"
	"os/exec"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/TahaGemici/diszort/cli/pulse/deneme"
)

const blok = yankiCerceve

// konusma: konuşmaya benzeyen n blok ses (tek kanal): hece zarflı, perdesi oynayan ton + biraz gürültü.
func konusma(n int) []float32 {
	r := rand.New(rand.NewSource(3))
	o := make([]float32, n*blok)
	faz := 0.0
	for i := range o {
		tt := float64(i) / 48000
		faz += 2 * math.Pi * (150 + 40*math.Sin(2*math.Pi*0.5*tt)) / 48000
		zarf := math.Max(0, math.Sin(2*math.Pi*3*tt))
		o[i] = float32(0.3*zarf*(math.Sin(faz)+0.5*math.Sin(2*faz)+0.3*math.Sin(3*faz)) + 0.02*r.NormFloat64())
	}
	return o
}

func ikiKanal(tek []float32) []float32 {
	o := make([]float32, 0, 2*len(tek))
	for _, v := range tek {
		o = append(o, v, v)
	}
	return o
}

func enerji(o []float32) (e float64) {
	for _, x := range o {
		e += float64(x) * float64(x)
	}
	return e
}

func desibel(giris, cikis float64) float64 { return 10 * math.Log10(giris/(cikis+1e-12)) }

// Çalınan ses 70 ms gecikip yarı şiddetle mikrofona dönüyor (hoparlör yankısı); mikrofonda başka ses
// yok. Süzgeç oturunca yankı en az 15 dB bastırılmalı: bloklar düzenli gelirken de, varış anları
// oynarken de (ses sunucusu ikişer üçer getirir, işlemci meşgulken geç kalınır).
func TestYankiEngeli(t *testing.T) {
	const sayi, gecikme = 800, 70 * 48 // 8 sn; örnek
	ses := konusma(sayi)
	for _, oynama := range []float64{0, 1, 3} {
		t.Run(fmt.Sprintf("oynama %.0f ms", oynama*10), func(t *testing.T) {
			e, err := yeniYankiEngeli()
			if err != nil {
				t.Fatal(err)
			}
			defer e.kapat()
			type varis struct {
				an  float64 // blok
				mik bool
				k   int
			}
			var varislar []varis
			r := rand.New(rand.NewSource(4))
			for _, mik := range []bool{false, true} {
				son := 0.0
				for k := range sayi {
					son = math.Max(son, float64(k)+oynama*r.Float64())
					varislar = append(varislar, varis{son, mik, k})
				}
			}
			slices.SortStableFunc(varislar, func(a, b varis) int {
				if a.an < b.an {
					return -1
				} else if a.an > b.an {
					return 1
				}
				return 0
			})
			var giris, cikis float64
			for _, v := range varislar {
				if !v.mik {
					e.calindi(ikiKanal(ses[v.k*blok:(v.k+1)*blok]), 60*48)
					continue
				}
				mik := make([]float32, blok)
				for i := range mik {
					if j := v.k*blok + i - gecikme; j >= 0 {
						mik[i] = 0.5 * ses[j]
					}
				}
				g := enerji(mik)
				e.isle(mik)
				if v.k > sayi/2 {
					giris += g
					cikis += enerji(mik)
				}
			}
			b := desibel(giris, cikis)
			t.Logf("yankı %.1f dB bastırıldı", b)
			if b < 15 {
				t.Fatalf("yankı yeterince bastırılmadı: %.1f dB", b)
			}
		})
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
