package main

import (
	"strings"
	"testing"
)

func TestDuzenle(t *testing.T) {
	var y yaziSatiri
	y.koy("merhaba dünya")
	y.duzenle("ctrl+w")
	if y.metin() != "merhaba " || y.imlec != 8 {
		t.Fatalf("ctrl+w: %q %d", y.metin(), y.imlec)
	}
	y.duzenle("sozcuk-sol")
	if y.imlec != 0 {
		t.Fatalf("sozcuk-sol: %d", y.imlec)
	}
	if y.duzenle("tab") {
		t.Fatal("tab düzenleme tuşu değil")
	}
}

// Satıra sığmayan yazı imleçle birlikte kayar: imlecin olduğu yer hep görünür, satır taşmaz.
func TestYaziSatiriKayar(t *testing.T) {
	var y yaziSatiri
	y.koy("0123456789 orta 0123456789")
	for _, d := range []struct{ tus, gorunen string }{{"son", "6789"}, {"bas", "0123"}, {"son", "6789"}} {
		y.duzenle(d.tus)
		s, imlec := y.ciz(renkler{}, "ad> ", 16)
		if g := gorunur(s); g > 16 || imlec >= 16 || !strings.Contains(s, d.gorunen) || !strings.HasPrefix(s, "ad> ") {
			t.Errorf("%s: %q (%d sütun, imleç %d)", d.tus, s, g, imlec)
		}
	}
}
