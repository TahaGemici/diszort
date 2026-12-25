package main

import (
	"slices"
	"strings"
	"testing"
	"unicode/utf16"
)

// basilan: bir tuşun basılması ve bırakılması.
func basilan(kod uint16, harf rune, durum uint32) []konsolTusu {
	return []konsolTusu{{Basildi: true, Yineleme: 1, Kod: kod, Harf: uint16(harf), Durum: durum}, {Kod: kod, Harf: uint16(harf), Durum: durum}}
}

// yapistirilan: konsolun yapıştırdığı metin: her harf basılmış tuş gibi.
func yapistirilan(s string) (l []konsolTusu) {
	for _, h := range utf16.Encode([]rune(strings.ReplaceAll(s, "\n", "\r"))) {
		kod := uint16(0)
		if h == '\r' {
			kod = 0x0d
		}
		l = append(l, basilan(kod, rune(h), 0)...)
	}
	return l
}

func TestKonsolTuslari(t *testing.T) {
	alt := func(kod uint16) konsolTusu { return konsolTusu{Basildi: true, Yineleme: 1, Kod: kod, Durum: solAlt} }
	durumlar := []struct {
		ad       string
		olaylar  []konsolTusu
		beklenen []string
	}{
		{"harf", basilan('A', 'a', 0), []string{"harf:a"}},
		{"Türkçe harf", basilan(0xba, 'ş', 0), []string{"harf:ş"}},
		{"AltGr ile @", basilan('Q', '@', sagAlt|solCtrl), []string{"harf:@"}},
		{"AltGr'nin harfi yok", basilan('Z', 0, sagAlt|solCtrl), nil},
		{"Alt+harf", basilan('M', 'M', solAlt|shiftBasi), []string{"tus:alt+m"}},
		{"Alt+sayı", basilan('2', '2', solAlt), []string{"tus:alt+2"}},
		{"Ctrl+C", basilan('C', 3, solCtrl), []string{"tus:ctrl+c"}},
		{"Ctrl+A satır başı", basilan('A', 1, solCtrl), []string{"tus:bas"}},
		{"Ctrl+V", basilan('V', 0x16, solCtrl), []string{"tus:yapistir"}},
		{"Shift+Insert", basilan(0x2d, 0, shiftBasi|genisTus), []string{"tus:yapistir"}},
		{"Enter", basilan(0x0d, '\r', 0), []string{"tus:enter"}},
		{"Shift+Enter yeni satır", basilan(0x0d, '\r', shiftBasi), []string{"tus:alt+enter"}},
		{"Ctrl+Enter yeni satır", basilan(0x0d, '\n', solCtrl), []string{"tus:alt+enter"}},
		{"Tab", basilan(0x09, '\t', 0), []string{"tus:tab"}},
		{"Shift+Tab", basilan(0x09, '\t', shiftBasi), []string{"tus:shift+tab"}},
		{"Backspace", basilan(0x08, 8, 0), []string{"tus:geri"}},
		{"Ctrl+Backspace", basilan(0x08, 0x7f, solCtrl), []string{"tus:ctrl+w"}},
		{"Esc", basilan(0x1b, 0x1b, 0), []string{"tus:esc"}},
		{"Alt+ok", basilan(0x25, 0, solAlt|genisTus), []string{"tus:alt+sol"}},
		{"Ctrl+ok", basilan(0x27, 0, solCtrl|genisTus), []string{"tus:sozcuk-sag"}},
		{"Alt+yukarı", basilan(0x26, 0, solAlt|genisTus), []string{"tus:alt+yukari"}},
		{"Shift+PgUp", basilan(0x21, 0, shiftBasi|genisTus), []string{"tus:shift+sayfa-yukari"}},
		{"Ctrl+Home", basilan(0x24, 0, solCtrl|genisTus), []string{"tus:ctrl+bas"}},
		{"Num Lock kapalı 8", basilan(0x26, 0, 0), []string{"tus:yukari"}},
		{"F6", basilan(0x75, 0, 0), []string{"tus:f6"}},
		{"değiştiricinin kendisi", basilan(0x10, 0, shiftBasi), nil},
		{"basılı tutulan harf", []konsolTusu{{Basildi: true, Yineleme: 4, Kod: 'A', Harf: 'a'}}, []string{"harf:a", "harf:a", "harf:a", "harf:a"}},
		{"ekran klavyesi (VK_PACKET)", basilan(0xe7, 'ğ', 0), []string{"harf:ğ"}},
		{"Alt+sayı takımı", []konsolTusu{alt(altTusu), alt(0x66), alt(0x64), {Kod: altTusu, Harf: '@'}}, []string{"harf:@"}},
		{"Alt+sayı takımı, Num Lock kapalı", []konsolTusu{alt(altTusu), alt(0x27), alt(0x25), {Kod: altTusu, Harf: '@'}}, []string{"harf:@"}},
		{"hızlı iki harf", append(basilan('A', 'a', 0), basilan('B', 'b', 0)...), []string{"harf:a", "harf:b"}},
		{"harf ve hemen Enter", append(basilan('A', 'a', 0), basilan(0x0d, '\r', 0)...), []string{"harf:a", "tus:enter"}},
		{"yapıştırma", yapistirilan("iki satır\nhazır"), []string{"yap:iki satır\nhazır"}},
		{"kısa yapıştırma", yapistirilan("a\nb"), []string{"yap:a\nb"}},
		{"yapıştırmanın ayrı gelen devamı", yapistirilan("\nb"), []string{"yap:\nb"}},
		{"yapıştırılan emoji", yapistirilan("tamam 😀"), []string{"yap:tamam 😀"}},
		{"yapıştırma ve tuş", append(yapistirilan("abc"), basilan(0x25, 0, genisTus)...), []string{"yap:abc", "tus:sol"}},
	}
	for _, d := range durumlar {
		var gelen []string
		(&konsolCevirici{}).cevir(d.olaylar, tusAlici{
			Tus:      func(ad string) { gelen = append(gelen, "tus:"+ad) },
			Harf:     func(r rune) { gelen = append(gelen, "harf:"+string(r)) },
			Yapistir: func(s string) { gelen = append(gelen, "yap:"+s) },
		})
		if !slices.Equal(gelen, d.beklenen) {
			t.Errorf("%s: %q, beklenen %q", d.ad, gelen, d.beklenen)
		}
	}
}

// İki birimlik harf (emoji) iki ayrı grupta da gelebilir.
func TestKonsolBolunenHarf(t *testing.T) {
	var c konsolCevirici
	gelen := ""
	a := tusAlici{Tus: func(ad string) { t.Fatal(ad) }, Harf: func(r rune) { gelen += string(r) }}
	h := utf16.Encode([]rune("😀"))
	c.cevir(basilan(0, rune(h[0]), 0), a)
	c.cevir(basilan(0, rune(h[1]), 0), a)
	if gelen != "😀" {
		t.Fatalf("%q", gelen)
	}
}

// Yapıştırma sürüyor mu (konsoldan okuyan biraz daha bekler): insanın yazdığı beklemez.
func TestYapistirmaMi(t *testing.T) {
	if yapistirmaMi(append(basilan('A', 'a', 0), basilan(0x0d, '\r', 0)...)) {
		t.Fatal("harf ve Enter yapıştırma sayıldı")
	}
	if !yapistirmaMi(yapistirilan("abc")) || !yapistirmaMi(yapistirilan("😀!")) {
		t.Fatal("yapıştırma tanınmadı")
	}
}
