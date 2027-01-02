package main

import (
	"fmt"
	"math"
	"os"
	"regexp"
	"slices"
	"strings"
)

// renkler: yazıların rengi (NO_COLOR verilince renksiz).
type renkler struct {
	renk    bool
	tamRenk bool // 24 bit
}

func yeniRenkler() renkler {
	return renkler{
		renk:    os.Getenv("NO_COLOR") == "" && os.Getenv("TERM") != "dumb",
		tamRenk: slices.Contains([]string{"truecolor", "24bit"}, strings.ToLower(os.Getenv("COLORTERM"))),
	}
}

func (r renkler) boya(kod, s string) string {
	if !r.renk {
		return s
	}
	return kod + s + "\x1b[0m"
}

func (r renkler) Soluk(s string) string    { return r.boya("\x1b[2m", s) }
func (r renkler) Kalin(s string) string    { return r.boya("\x1b[1m", s) }
func (r renkler) Kirmizi(s string) string  { return r.boya("\x1b[31m", s) }
func (r renkler) Yesil(s string) string    { return r.boya("\x1b[32m", s) }
func (r renkler) Sari(s string) string     { return r.boya("\x1b[33m", s) }
func (r renkler) Mavi(s string) string     { return r.boya("\x1b[36m", s) }
func (r renkler) Vurgu(s string) string    { return r.boya("\x1b[1;43;30m", s) }
func (r renkler) Baglanti(s string) string { return r.boya("\x1b[4;36m", s) }

// Ad: kişinin adı kendi renginde: web'dekiyle (renkBul) aynı ton, hsl(ton 70% 74%).
func (r renkler) Ad(ad string) string {
	h := 0
	for _, k := range ad {
		h = (h*31 + int(k)) % 360
	}
	k, y, m := hslRgb(math.Round(25+float64(h)*0.85), 0.7, 0.74)
	if r.tamRenk {
		return r.boya(fmt.Sprintf("\x1b[38;2;%d;%d;%dm\x1b[1m", int(k*255), int(y*255), int(m*255)), ad)
	}
	alti := func(v float64) int { return int(math.Round(v * 5)) }
	return r.boya(fmt.Sprintf("\x1b[38;5;%dm\x1b[1m", 16+36*alti(k)+6*alti(y)+alti(m)), ad)
}

// cubuk: bölmenin durum çubuğu, w sütun; seçili bölmeninki belirgin.
func (r renkler) cubuk(sol, sag string, w int, secili bool) string {
	kod := "\x1b[48;5;236m\x1b[38;5;252m"
	switch {
	case r.renk && secili:
		kod = "\x1b[48;5;24m\x1b[38;5;255m"
	case secili:
		kod = "\x1b[1;7m"
	case !r.renk:
		kod = "\x1b[7m"
	}
	return kod + strings.ReplaceAll(" "+iki(sol, sag, w-2)+" ", "\x1b[0m", "\x1b[0m"+kod)
}

func hslRgb(h, s, l float64) (r, g, b float64) {
	kanal := func(n float64) float64 {
		k := math.Mod(n+h/30, 12)
		return l - s*min(l, 1-l)*max(-1, min(k-3, 9-k, 1))
	}
	return kanal(0), kanal(8), kanal(4)
}

var ansiKalibi = regexp.MustCompile(`\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07`)

func renksiz(s string) string { return ansiKalibi.ReplaceAllString(s, "") }
