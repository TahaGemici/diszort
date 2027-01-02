package ses

import (
	"fmt"
	"os"

	"github.com/TahaGemici/diszort/cli/pulse"
)

const parcaMs = 10 // kaydedilen ses bu uzunlukta parçalarla gelir

// uygulamaAkislari: bilgisayarın sesini paylaşırken kaydedilecek çalma akışları ve uygulamaların adları:
// Diszort'un kendisininkiler hariç, onun çaldığı çıkıştakiler.
func (m *Motor) uygulamaAkislari(pb *pulse.Baglanti) (map[uint32]string, error) {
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
func (m *Motor) cikisIndeksi(pb *pulse.Baglanti) uint32 {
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
