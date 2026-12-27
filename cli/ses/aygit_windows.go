package ses

import "github.com/TahaGemici/diszort/cli/wasapi"

// Ses aygıtları, Windows: WASAPI (cli/wasapi). Linux'unki: aygit_linux.go.

type (
	sesBaglantisi = wasapi.Baglanti
	calmaAkisi    = wasapi.Calma
	kayitAkisi    = wasapi.Kayit
)

const (
	sesSunucusuAdi = "Windows Ses hizmeti"
	tumAkislar     = wasapi.TumAkislar
)

func sesBaglan(degisti func(uygulamalar, aygitlar bool)) (*sesBaglantisi, error) {
	return wasapi.Baglan(func() { degisti(true, true) })
}

func calmaAc(b *sesBaglantisi, aygit string, kanal, hedefMs int) (*calmaAkisi, error) {
	return b.CalmaAc(aygit, kanal, hedefMs)
}

func kayitAc(b *sesBaglantisi, aygit string, kanal int, akis uint32, ad string, veri func([]float32)) (*kayitAkisi, error) {
	return b.KayitAc(aygit, kanal, akis, veri)
}

// akisYokMu: yakalanacak uygulama kapandı mı (Windows'ta uygulamalar tek akıştır: olmaz).
func akisYokMu(error) bool { return false }

func gorunenAd(aygit string) string { return wasapi.AygitAdi(aygit) }

// uygulamaAkislari: Windows Diszort dışındaki uygulamaların sesini karışmış tek bir akış olarak verir.
func (m *Motor) uygulamaAkislari(*sesBaglantisi) (map[uint32]string, error) {
	return map[uint32]string{payTek: "Diszort dışındaki bütün uygulamalar"}, nil
}
