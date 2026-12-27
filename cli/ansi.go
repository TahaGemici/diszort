package main

import (
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/clipperhouse/uax29/v2/graphemes"
	"github.com/mattn/go-runewidth"
)

// Renkli (ANSI) metin: tam ekranda satırlara bölme, kırpma, hizalama. Genişlik harf kümesine
// (grapheme) göre ölçülür: Türkçe harfler 1, Çince/Japonca ve emojiler 2 sütun. Renk (SGR) dışındaki
// kaçış dizileri (ör. bağlantılar) ve denetim karakterleri atılır: ekranın düzeni bozulmasın.

const renkBitti = "\x1b[0m"

// kume: bir harf kümesi, satır sonu ("\n") ya da renk kaçışı (g < 0); g: genişliği.
type kume struct {
	s string
	g int
}

func parcala(s string) (ps []kume) {
	for len(s) > 0 {
		if s[0] == 0x1b {
			n, renk := kacisBoyu(s)
			if renk {
				ps = append(ps, kume{s[:n], -1})
			}
			s = s[n:]
			continue
		}
		yazi, _, _ := strings.Cut(s, "\x1b")
		for k := graphemes.FromString(yazi); k.Next(); {
			switch h := k.Value(); {
			case h == "\n" || h == "\r\n":
				ps = append(ps, kume{"\n", 1})
			case h == "\t":
				ps = append(ps, kume{"    ", 4})
			case !denetimMi(h):
				ps = append(ps, kume{h, runewidth.StringWidth(h)})
			}
		}
		s = s[len(yazi):]
	}
	return ps
}

func denetimMi(h string) bool {
	r, n := utf8.DecodeRuneInString(h)
	return n == len(h) && unicode.IsControl(r)
}

// kacisBoyu: s'nin başındaki kaçış dizisinin boyu ve renk (SGR) olup olmadığı.
func kacisBoyu(s string) (int, bool) {
	switch {
	case strings.HasPrefix(s, "\x1b["):
		for i := 2; i < len(s); i++ {
			if s[i] >= '@' && s[i] <= '~' {
				return i + 1, s[i] == 'm'
			}
		}
	case strings.HasPrefix(s, "\x1b]"): // BEL ya da ESC \ ile biter
		for i := 2; i < len(s); i++ {
			if s[i] == 0x07 {
				return i + 1, false
			}
			if strings.HasPrefix(s[i:], "\x1b\\") {
				return i + 2, false
			}
		}
	default:
		return min(2, len(s)), false
	}
	return len(s), false
}

func genislik(ps []kume) (g int) {
	for _, p := range ps {
		g += max(0, p.g)
	}
	return g
}

// gorunur: renkli metnin ekrandaki genişliği.
func gorunur(s string) int { return genislik(parcala(s)) }

// sar: renkli metni en çok w sütunluk satırlara böl (sözcük arasından; sözcük sığmıyorsa harften).
// İlk satırdan sonrakiler girinti kadar boşlukla başlar; renk satırdan satıra taşınır.
func sar(s string, w, girinti int) []string {
	w = max(2, w)
	if girinti > w/2 {
		girinti = 0
	}
	var satirlar []string
	renk, sinir := "", w // satırın başında geçerli olan renk; satırın sütunları
	yaz := func(ps []kume) {
		var b strings.Builder
		b.WriteString(strings.Repeat(" ", w-sinir) + renk)
		renkli := renk != ""
		for _, p := range ps {
			b.WriteString(p.s)
			if p.g < 0 {
				renkli = true
				if renk += p.s; p.s == renkBitti || p.s == "\x1b[m" {
					renk = ""
				}
			}
		}
		if renkli {
			b.WriteString(renkBitti)
		}
		satirlar = append(satirlar, strings.TrimRight(b.String(), " "))
		sinir = w - girinti
	}
	var satir []kume
	g := 0
	for _, p := range parcala(s) {
		if p.s == "\n" {
			yaz(satir)
			satir, g = nil, 0
			continue
		}
		satir = append(satir, p)
		for g += max(0, p.g); g > sinir; g = genislik(satir) {
			sigan := len(satir)
			for g > sinir {
				sigan--
				g -= max(0, satir[sigan].g)
			}
			son, kalan := max(1, sigan), max(1, sigan) // çok dar: tek harf bile sığmasa da ilerlenir
			for i := sigan; i > 0; i-- {
				if satir[i].s == " " {
					son, kalan = i, i+1
					break
				}
			}
			yaz(satir[:son])
			satir = satir[kalan:]
		}
	}
	if len(satir) > 0 || len(satirlar) == 0 {
		yaz(satir)
	}
	return satirlar
}

// kes: renkli metni w sütuna kırp (sığmazsa sonuna …); satır sonları boşluk olur.
func kes(s string, w int) string {
	if w <= 0 {
		return ""
	}
	ps, sinir, devam := parcala(s), w, ""
	if genislik(ps) > w {
		sinir, devam = w-1, "…"
	}
	var b strings.Builder
	g := 0
	for _, p := range ps {
		if g += max(0, p.g); g > sinir {
			break
		}
		if p.g < 0 {
			devam = strings.TrimSuffix(devam, renkBitti) + renkBitti
		}
		b.WriteString(strings.ReplaceAll(p.s, "\n", " "))
	}
	return b.String() + devam
}

// doldur: tam w sütun (kırp ya da sağına boşluk).
func doldur(s string, w int) string {
	s = kes(s, w)
	return s + strings.Repeat(" ", max(0, w-gorunur(s)))
}

// iki: sol ve sağ parça tam w sütunda (sağdaki sağa yaslı; sığmazsa sol kırpılır).
func iki(sol, sag string, w int) string {
	sg := gorunur(sag)
	if sg >= w {
		return doldur(sag, w)
	}
	return doldur(sol, w-sg-1) + " " + sag
}

// kisalt: en çok n karakter.
func kisalt(s string, n int) string {
	r := []rune(s)
	return string(r[:min(n, len(r))])
}
