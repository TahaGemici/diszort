package ses

import "math"

// Saat farkını ve titreşimi gideren yeniden örnekleyici.
//
// Gönderenin saati, bizim ses kartımızın saati ve ağın titreşimi aynı hızda akmaz: alıcı tamponu ya
// birikir ya boşalır. Ses çok az hızlandırılıp yavaşlatılarak (oran 1'e çok yakın) tampon hedefte
// tutulur. Ses çoğu zaman olduğu gibi kopyalanır; istenen oranın biriktirdiği fark bir örneği
// bulunca kısa bir "kayma" yapılır: pencereli sinc ile (32 dokunuş, 64 evre) yeniden örneklenerek bir
// örnek kazanılır ya da bırakılır. Fark yokken ses bit bit aynı geçer.

const (
	dokunus   = 32
	evre      = 64
	yari      = dokunus / 2
	kayma     = 2048
	kaymaEnaz = 20 // en hızlı kayma: %5 (titreşim sıçramasından sonra tamponu çabuk eritmek için)
)

var sincTablosu = func() []float32 {
	bessel := func(x float64) float64 {
		toplam, terim := 1.0, 1.0
		for k := 1; k < 30; k++ {
			terim *= (x / float64(2*k)) * (x / float64(2*k))
			toplam += terim
			if terim < 1e-12*toplam {
				break
			}
		}
		return toplam
	}
	t := make([]float32, (evre+1)*dokunus)
	const kesim = 0.94
	const beta = 9.0
	i0 := bessel(beta)
	for e := 0; e <= evre; e++ {
		kesir := float64(e) / evre
		toplam := 0.0
		for j := 0; j < dokunus; j++ {
			x := float64(j) - (yari - 1) - kesir
			s := kesim
			if x != 0 {
				s = math.Sin(math.Pi*kesim*x) / (math.Pi * x)
			}
			u := x / yari
			p := 0.0
			if math.Abs(u) < 1 {
				p = bessel(beta*math.Sqrt(1-u*u)) / i0
			}
			t[e*dokunus+j] = float32(s * p)
			toplam += s * p
		}
		for j := 0; j < dokunus; j++ {
			t[e*dokunus+j] /= float32(toplam)
		}
	}
	return t
}()

// Ornekleyici: iki kanalı iç içe (L R L R) ses.
type Ornekleyici struct {
	giris                []float32
	dolu                 int     // giris'teki çerçeve
	konum                float64 // bir sonraki çıkış örneğinin giris'teki yeri
	borc                 float64
	kayma                int
	kaymaBoyu, kaymaAdim int
	kaymaBasi            float64
}

func YeniOrnekleyici() *Ornekleyici {
	o := &Ornekleyici{giris: make([]float32, 2*8192)}
	o.Sifirla()
	return o
}

func (o *Ornekleyici) Sifirla() {
	clear(o.giris)
	o.dolu = yari - 1
	o.konum = yari - 1
	o.borc = 0
	o.kayma = 0
}

// Bekleyen: henüz çıkışa dönüşmemiş giriş (çerçeve).
func (o *Ornekleyici) Bekleyen() float64 {
	return math.Max(0, float64(o.dolu-yari-1)-o.konum)
}

func (o *Ornekleyici) Besle(veri []float32) {
	cerceve := len(veri) / 2
	if 2*(o.dolu+cerceve) > len(o.giris) {
		o.sikistir()
		if 2*(o.dolu+cerceve) > len(o.giris) {
			o.giris = append(o.giris, make([]float32, max(len(o.giris), 4*cerceve))...)
		}
	}
	copy(o.giris[2*o.dolu:], veri)
	o.dolu += cerceve
}

func (o *Ornekleyici) sikistir() {
	bas := o.konum
	if o.kayma != 0 {
		bas = o.kaymaBasi
	}
	at := int(math.Floor(bas)) - (yari - 1)
	if at <= 0 {
		return
	}
	copy(o.giris, o.giris[2*at:2*o.dolu])
	o.dolu -= at
	o.konum -= float64(at)
	o.kaymaBasi -= float64(at)
}

// Uret: hedef'e en çok enCok çerçeve üret; oran: çıkış örneği başına tüketilmek istenen giriş.
func (o *Ornekleyici) Uret(hedef []float32, enCok int, oran float64) int {
	son := float64(o.dolu - yari - 1)
	fark := oran - 1
	n := 0
	for n < enCok {
		if o.kayma == 0 && (o.borc >= 1 || o.borc <= -1) {
			if o.borc > 0 {
				o.kayma = 1
			} else {
				o.kayma = -1
			}
			o.borc -= float64(o.kayma)
			o.kaymaBoyu = max(kaymaEnaz, min(kayma, int(kayma/math.Max(1, math.Abs(o.borc)*8))))
			if math.Abs(fark) > 0 {
				o.kaymaBoyu = max(kaymaEnaz, min(o.kaymaBoyu, int(1/math.Abs(fark))))
			}
			o.kaymaAdim = 0
			o.kaymaBasi = o.konum
		}
		if o.kayma == 0 {
			i := int(o.konum)
			adet := min(enCok-n, int(son)-i+1, 128)
			if adet <= 0 {
				break
			}
			copy(hedef[2*n:], o.giris[2*i:2*(i+adet)])
			o.konum = float64(i + adet)
			o.borc += fark * float64(adet)
			n += adet
			continue
		}
		g := o.giris
		adim := 1 + float64(o.kayma)/float64(o.kaymaBoyu)
		for n < enCok && o.kaymaAdim < o.kaymaBoyu {
			konum := o.kaymaBasi + float64(o.kaymaAdim)*adim
			i := int(math.Floor(konum))
			if float64(i) > son {
				o.konum = konum
				return n
			}
			ev := (konum - float64(i)) * evre
			e0 := int(ev)
			a := float32(ev - float64(e0))
			t0 := e0 * dokunus
			t1 := t0 + dokunus
			bas := 2 * (i - (yari - 1))
			var sol, sag float32
			for j := 0; j < dokunus; j++ {
				c := sincTablosu[t0+j] + a*(sincTablosu[t1+j]-sincTablosu[t0+j])
				sol += g[bas+2*j] * c
				sag += g[bas+2*j+1] * c
			}
			hedef[2*n], hedef[2*n+1] = sol, sag
			o.kaymaAdim++
			o.borc += fark
			n++
		}
		if o.kaymaAdim >= o.kaymaBoyu {
			o.konum = o.kaymaBasi + float64(o.kaymaBoyu+o.kayma)
			o.kayma = 0
		} else {
			o.konum = o.kaymaBasi + float64(o.kaymaAdim)*adim
		}
	}
	if o.konum > 4096 {
		o.sikistir()
	}
	return n
}

// OranDenetimi: tampon doluluğundan oran. Doluluk önce yumuşatılır (~0,5 sn); hedeften ±4 ms sapmaya
// dokunulmaz, ötesi orantılı düzeltilir (en çok ±%5).
type OranDenetimi struct{ sapma, son float64 }

func (d *OranDenetimi) Sifirla() { *d = OranDenetimi{} }

func (d *OranDenetimi) Guncelle(doluMs, hedefMs, simdiMs float64) float64 {
	sapma := doluMs - hedefMs
	if d.son > 0 {
		dt := min(100, max(0, simdiMs-d.son))
		d.sapma += (sapma - d.sapma) * (1 - math.Exp(-dt/500))
	} else {
		d.sapma = sapma
	}
	d.son = simdiMs
	fazla := 0.0
	if d.sapma > 4 {
		fazla = d.sapma - 4
	} else if d.sapma < -4 {
		fazla = d.sapma + 4
	}
	return 1 + min(0.05, max(-0.05, fazla/1000))
}
