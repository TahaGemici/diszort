package ses

import (
	"fmt"
	"os"

	"github.com/TahaGemici/diszort/cli/pulse"
)

// Ses aygıtları, Linux: ses sunucusu PulseAudio ya da PipeWire'dır (cli/pulse). Windows'unki:
// aygit_windows.go; motor.go ikisini de bu adlarla kullanır.

type (
	sesBaglantisi = pulse.Baglanti
	sesOlayi      = pulse.Olay
	calmaAkisi    = pulse.Calma
	kayitAkisi    = pulse.Kayit
)

const (
	sesSunucusuAdi = "PulseAudio/PipeWire"
	tumAkislar     = pulse.TumAkislar
)

func sesBaglan() (*sesBaglantisi, error) { return pulse.Baglan("Diszort") }

// sesDinle: değişiklikler b.OlayGeldi'ye bildirilsin.
func sesDinle(b *sesBaglantisi) error { return b.AboneOl(pulse.MaskeHepsiBizimki) }

// olayNe: değişiklik paylaşılan uygulamaları mı, açık aygıtlarımızı mı ilgilendiriyor.
func olayNe(o sesOlayi) (uygulamalar, aygitlar bool) {
	uygulamalar = o.Tesis == pulse.TesisCalmaAkisi || o.Tesis == pulse.TesisSunucu || o.Tesis == pulse.TesisCikis
	aygitlar = o.Tesis == pulse.TesisSunucu || o.Tur == "silindi"
	return
}

func calmaAc(b *sesBaglantisi, aygit string, kanal, hedefMs int) (*calmaAkisi, error) {
	return b.CalmaAc(aygit, kanal, hedefMs, "Diszort", nil)
}

// kayitAc: 10 ms'lik parçalarla kayıt: aygıt ("" = varsayılan) ya da (akis tumAkislar değilse) bir
// uygulamanın sesi. ad: ses sunucusunda görünen adı.
func kayitAc(b *sesBaglantisi, aygit string, kanal int, akis uint32, ad string, veri func([]float32)) (*kayitAkisi, error) {
	return b.KayitAc(aygit, kanal, 10, akis, ad, veri)
}

func akisYokMu(err error) bool { return pulse.YokMu(err) }

// gorunenAd: ayardaki aygıt adının kullanıcıya gösterilecek hali.
func gorunenAd(aygit string) string { return aygit }

// uygulamaAkislari: bilgisayarın sesini paylaşırken kaydedilecek çalma akışları ve uygulamaların adları:
// Diszort'un kendisininkiler hariç, onun çaldığı çıkıştakiler.
func (m *Motor) uygulamaAkislari(pb *sesBaglantisi) (map[uint32]string, error) {
	cikis := m.cikisIndeksi(pb)
	akislar, err := pb.CalmaAkislari()
	if err != nil {
		return nil, err
	}
	istenen := map[uint32]string{}
	pid := fmt.Sprint(os.Getpid())
	for _, c := range akislar {
		if c.Istemci == pb.IstemciNo || c.Ozellikler["application.process.id"] == pid {
			continue
		}
		if cikis != pulse.TumAkislar && c.Cikis != cikis {
			continue
		}
		istenen[c.Indeks] = c.Uygulama()
	}
	return istenen, nil
}

// cikisIndeksi: Diszort'un çaldığı çıkışın dizini (paylaşılacak uygulamalar o çıkıştakiler).
func (m *Motor) cikisIndeksi(pb *sesBaglantisi) uint32 {
	m.mu.Lock()
	c := m.calma
	m.mu.Unlock()
	ad := ""
	if c != nil && !c.Kapali() {
		ad = c.Aygit()
	}
	if ad == "" {
		bilgi, err := pb.SunucuBilgisi()
		if err != nil {
			return pulse.TumAkislar
		}
		ad = bilgi.VarsayilanCikis
	}
	cikislar, err := pb.Cikislar()
	if err != nil {
		return pulse.TumAkislar
	}
	for _, a := range cikislar {
		if a.Ad == ad {
			return a.Indeks
		}
	}
	return pulse.TumAkislar
}
