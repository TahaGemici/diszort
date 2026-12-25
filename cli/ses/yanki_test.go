package ses

import (
	"fmt"
	"math"
	"math/rand"
	"slices"
	"testing"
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
