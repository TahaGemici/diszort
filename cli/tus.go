package main

import (
	"bytes"
	"io"
	"strings"
	"time"
	"unicode/utf8"
)

// Tuş okuma: terminalden gelen baytlar tuş adlarına, harflere ve yapıştırılan metne çevrilir (Windows'ta
// tuş olayları: wintus.go).
//
// Tuş adları: enter, tab, shift+tab, esc, geri, sil, sol, sag, yukari, asagi, bas, son, sayfa-yukari,
// sayfa-asagi, f6; değiştiriciyle alt+, ctrl+, shift+ önekli (ör. alt+yukari, alt+m, ctrl+c);
// sozcuk-sol/sag: Ctrl+←/→.

type tusAlici struct {
	Tus      func(ad string)
	Harf     func(r rune) // yazılabilir harf
	Yapistir func(s string)
	Bitti    func() // girdi kapandı
}

const yapistirmaSonu = "\x1b[201~"

// tuslariOku: r kapanana kadar okur (kendi goroutine'inde çağrılır).
func tuslariOku(r io.Reader, a tusAlici) {
	defer a.Bitti()
	gelen := make(chan []byte, 16)
	go func() {
		defer close(gelen)
		b := make([]byte, 4096)
		for {
			n, err := r.Read(b)
			if n > 0 {
				gelen <- bytes.Clone(b[:n])
			}
			if err != nil {
				return
			}
		}
	}()
	var tampon []byte  // çözülmemiş baytlar: her turun başında boş ya da yarım (kaçış dizisi, UTF-8 harf)
	var yapisan []byte // yapıştırılmakta olan metin (nil: yapıştırma yok)
	for {
		var esc <-chan time.Time
		if len(tampon) > 0 && tampon[0] == 0x1b {
			esc = time.After(40 * time.Millisecond) // devamı gelmezse tek başına Esc
		}
		select {
		case d, acik := <-gelen:
			if !acik {
				return
			}
			tampon = append(tampon, d...)
		case <-esc:
			a.Tus("esc")
			tampon = tampon[1:]
		}
		for len(tampon) > 0 {
			if yapisan != nil {
				// Bitiş işareti iki okumaya bölünmüş olabilir: önceki parçanın sonuyla birlikte aranır.
				bas := max(0, len(yapisan)-len(yapistirmaSonu)+1)
				yapisan = append(yapisan, tampon...)
				tampon = nil
				if i := bytes.Index(yapisan[bas:], []byte(yapistirmaSonu)); i >= 0 {
					tampon = yapisan[bas+i+len(yapistirmaSonu):]
					a.Yapistir(satirSonlari(string(yapisan[:bas+i])))
					yapisan = nil
				}
				continue
			}
			if tampon[0] == 0x1b {
				if !tamamMi(tampon) {
					break
				}
				n, ad := kacisCoz(tampon)
				tampon = tampon[n:]
				if ad == "yapistir" {
					yapisan = []byte{}
				} else if ad != "" {
					a.Tus(ad)
				}
				continue
			}
			if !utf8.FullRune(tampon) {
				break
			}
			r, n := utf8.DecodeRune(tampon)
			tampon = tampon[n:]
			if ad := denetimTuslari[r]; ad != "" {
				a.Tus(ad)
			} else if r >= 32 {
				a.Harf(r)
			}
		}
	}
}

// satirSonlari: yapıştırılan metnin satır sonları "\n" olur.
func satirSonlari(s string) string {
	return strings.NewReplacer("\r\n", "\n", "\r", "\n").Replace(s)
}

// denetimTuslari: denetim harfleri (Ctrl+A/E/B/F/P/N: bas/son/sol/sag/yukari/asagi).
var denetimTuslari = map[rune]string{
	'\r': "enter", '\n': "enter", '\t': "tab", 0x7f: "geri", 0x08: "geri",
	0x01: "bas", 0x05: "son", 0x02: "sol", 0x06: "sag", 0x10: "yukari", 0x0e: "asagi",
	0x03: "ctrl+c", 0x04: "ctrl+d", 0x0b: "ctrl+k", 0x0c: "ctrl+l", 0x15: "ctrl+u", 0x17: "ctrl+w",
}

// kacisTuslari: kaçış dizisinin son harfi ("~" ile bitende önündeki sayıyla).
var kacisTuslari = map[string]string{
	"A": "yukari", "B": "asagi", "C": "sag", "D": "sol", "H": "bas", "F": "son", "Z": "shift+tab",
	"1~": "bas", "7~": "bas", "4~": "son", "8~": "son", "3~": "sil", "5~": "sayfa-yukari", "6~": "sayfa-asagi",
	"17~": "f6", "200~": "yapistir",
}

// degistiriciler: kaçış dizisinin ikinci sayısı (1;3A → alt+yukari).
var degistiriciler = map[string]string{
	"2": "shift+", "3": "alt+", "4": "alt+shift+", "5": "ctrl+", "6": "ctrl+shift+", "7": "ctrl+alt+", "8": "ctrl+alt+",
}

// tamamMi: kaçış dizisi bütün mü.
func tamamMi(b []byte) bool {
	if len(b) < 2 {
		return false
	}
	switch b[1] {
	case '[':
		return bytes.IndexFunc(b[2:], sonHarfMi) >= 0
	case 'O':
		return len(b) >= 3
	case 0x1b: // Esc + kaçış dizisi (bazı terminallerde Alt+ok): içteki bütün mü
		return len(b) >= 3 && (b[2] != '[' && b[2] != 'O' || tamamMi(b[1:]))
	}
	return true
}

func sonHarfMi(r rune) bool { return r >= 0x40 && r <= 0x7e }

// kacisCoz: bütün bir kaçış dizisini çöz. Dönüş: bayt sayısı ve tuş adı ("" = bilinmiyor).
func kacisCoz(b []byte) (int, string) {
	switch {
	case b[1] == 0x1b && len(b) >= 3 && (b[2] == '[' || b[2] == 'O'):
		n, ad := kacisCoz(b[1:])
		if ad != "" && !strings.HasPrefix(ad, "alt+") {
			ad = "alt+" + ad
		}
		return 1 + n, ad
	case b[1] == 0x1b: // Esc'nin ardından başka bir tuş: önce Esc
		return 1, "esc"
	case b[1] == 'O':
		return 3, kacisTuslari[string(b[2:3])]
	case b[1] == '[':
		i := 2 + bytes.IndexFunc(b[2:], sonHarfMi)
		no, degistirici, _ := strings.Cut(string(b[2:i]), ";")
		son := string(b[i : i+1])
		if son == "~" {
			son = no + son
		}
		ad := kacisTuslari[son]
		if ad != "" {
			ad = degistiriciler[degistirici] + ad
		}
		return i + 1, strings.Replace(strings.Replace(ad, "ctrl+sol", "sozcuk-sol", 1), "ctrl+sag", "sozcuk-sag", 1)
	}
	r, n := utf8.DecodeRune(b[1:])
	switch {
	case r == '\r' || r == '\n':
		return 1 + n, "alt+enter"
	case r == 0x7f || r == 0x08:
		return 1 + n, "alt+sil"
	case r < 32:
		return 1 + n, ""
	}
	return 1 + n, "alt+" + strings.ToLower(string(r))
}
