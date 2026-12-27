package main

import (
	"slices"
	"strings"
	"unicode"

	"github.com/mattn/go-runewidth"
)

// yaziSatiri: tek satırlık yazı kutusu: sohbetin yazma satırı ve komut satırı.
type yaziSatiri struct {
	yazi   []rune
	imlec  int
	kaydir int // görünen ilk harf (sığmayan yazı imleçle birlikte yatay kayar)
}

func (y *yaziSatiri) metin() string { return string(y.yazi) }

func (y *yaziSatiri) koy(s string) {
	y.yazi = []rune(s)
	y.imlec, y.kaydir = len(y.yazi), 0
}

// degistir: bas..son arasının yerine s; imleç onun sonuna gelir.
func (y *yaziSatiri) degistir(bas, son int, s string) {
	yeni := []rune(s)
	y.yazi = slices.Replace(y.yazi, bas, son, yeni...)
	y.imlec = bas + len(yeni)
}

func (y *yaziSatiri) ekle(s string) { y.degistir(y.imlec, y.imlec, s) }

// duzenle: düzenleme tuşları (imleç, silme, sözcük işleri). Dönüş: düzenleme tuşu muydu.
func (y *yaziSatiri) duzenle(tus string) bool {
	i := y.imlec
	switch tus {
	case "geri":
		y.degistir(max(0, i-1), i, "")
	case "sil", "ctrl+d":
		y.degistir(i, min(len(y.yazi), i+1), "")
	case "sol":
		y.imlec = max(0, i-1)
	case "sag":
		y.imlec = min(len(y.yazi), i+1)
	case "bas":
		y.imlec = 0
	case "son":
		y.imlec = len(y.yazi)
	case "sozcuk-sol", "alt+b":
		y.imlec = y.sozcukBasi()
	case "sozcuk-sag", "alt+f":
		for i < len(y.yazi) && !sozcukMu(y.yazi[i]) {
			i++
		}
		for i < len(y.yazi) && sozcukMu(y.yazi[i]) {
			i++
		}
		y.imlec = i
	case "ctrl+k":
		y.degistir(i, len(y.yazi), "")
	case "ctrl+u":
		y.degistir(0, i, "")
	case "ctrl+w", "alt+sil":
		y.degistir(y.sozcukBasi(), i, "")
	case "alt+enter":
		y.ekle("\n")
	default:
		return false
	}
	return true
}

func (y *yaziSatiri) sozcukBasi() int {
	i := y.imlec
	for i > 0 && !sozcukMu(y.yazi[i-1]) {
		i--
	}
	for i > 0 && sozcukMu(y.yazi[i-1]) {
		i--
	}
	return i
}

func sozcukMu(r rune) bool { return unicode.IsLetter(r) || unicode.IsDigit(r) }

// ciz: istem ve yazı, g sütunda. Dönüş: satır ve imlecin sütunu.
func (y *yaziSatiri) ciz(renk renkler, istem string, g int) (string, int) {
	if gorunur(istem) > g/2 {
		istem = kes(istem, g/2) + " "
	}
	bas := gorunur(istem)
	alan := max(5, g-bas-1)
	goster := func(r rune) (string, int) {
		switch {
		case r == '\n':
			return renk.Soluk(satirIsareti), 1
		case r < 32:
			return "^" + string(r+64), 2
		}
		return string(r), runewidth.RuneWidth(r)
	}
	y.kaydir = min(y.kaydir, y.imlec)
	for i, w := y.imlec, 0; i > y.kaydir; i-- { // imleçten geriye: sığan ilk harf
		_, n := goster(y.yazi[i-1])
		if w += n; w >= alan {
			y.kaydir = i
			break
		}
	}
	var b strings.Builder
	b.WriteString(istem)
	w, imlec := 0, 0
	for i := y.kaydir; i <= len(y.yazi); i++ {
		if i == y.imlec {
			imlec = w
		}
		if i == len(y.yazi) {
			break
		}
		s, n := goster(y.yazi[i])
		if w += n; w > alan {
			break
		}
		b.WriteString(s)
	}
	return b.String(), bas + imlec
}
