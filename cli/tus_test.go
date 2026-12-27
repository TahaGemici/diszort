package main

import (
	"io"
	"testing"
	"time"
)

func TestKacisCoz(t *testing.T) {
	durumlar := map[string]string{
		"\x1b[A": "yukari", "\x1b[1;3A": "alt+yukari", "\x1b[1;5B": "ctrl+asagi", "\x1b\x1b[A": "alt+yukari",
		"\x1b[5~": "sayfa-yukari", "\x1b[6~": "sayfa-asagi", "\x1b[1;5H": "ctrl+bas", "\x1b[Z": "shift+tab",
		"\x1b[1;3C": "alt+sag", "\x1b[1;5D": "sozcuk-sol", "\x1b[17~": "f6", "\x1bOA": "yukari", "\x1bm": "alt+m", "\x1b1": "alt+1", "\x1b\r": "alt+enter",
		"\x1b[3~": "sil", "\x1b[200~": "yapistir",
	}
	for dizi, beklenen := range durumlar {
		b := []byte(dizi)
		if !tamamMi(b) {
			t.Fatalf("%q bütün sayılmadı", dizi)
		}
		n, ad := kacisCoz(b)
		if ad != beklenen || n != len(b) {
			t.Fatalf("%q → %q (%d bayt), beklenen %q", dizi, ad, n, beklenen)
		}
	}
	if tamamMi([]byte("\x1b[1;")) || tamamMi([]byte("\x1b")) || tamamMi([]byte("\x1b\x1b[")) {
		t.Fatal("yarım dizi bütün sayıldı")
	}
}

// Tuş okuyucu: parça parça gelen baytlar (yarım UTF-8 harf, yarım kaçış dizisi), tek başına Esc,
// yapıştırma.
func TestTuslariOku(t *testing.T) {
	r, w := io.Pipe()
	olaylar := make(chan string, 64)
	go tuslariOku(r, tusAlici{
		Tus:      func(ad string) { olaylar <- "tus:" + ad },
		Harf:     func(h rune) { olaylar <- "harf:" + string(h) },
		Yapistir: func(s string) { olaylar <- "yap:" + s },
		Bitti:    func() { olaylar <- "bitti" },
	})
	yaz := func(s string) {
		w.Write([]byte(s))
		time.Sleep(5 * time.Millisecond)
	}
	yaz("a\xc4")      // "ı"nın ilk baytı
	yaz("\xb1\x1b[1") // ikinci baytı + yarım dizi
	yaz(";3A\r")
	yaz("\x1b") // tek başına Esc (40 ms sonra)
	time.Sleep(80 * time.Millisecond)
	yaz("\x1b[200~iki\nsatır\x1b[201~\x03")
	w.Close()
	beklenen := []string{"harf:a", "harf:ı", "tus:alt+yukari", "tus:enter", "tus:esc", "yap:iki\nsatır", "tus:ctrl+c", "bitti"}
	for _, b := range beklenen {
		select {
		case o := <-olaylar:
			if o != b {
				t.Fatalf("beklenen %q, gelen %q", b, o)
			}
		case <-time.After(time.Second):
			t.Fatalf("%q gelmedi", b)
		}
	}
}

// Yapıştırmanın bitiş işareti iki okumaya bölünebilir (uzun metin, ssh): klavye kilitlenmemeli.
func TestYapistirmaBolununce(t *testing.T) {
	for i := 1; i < len(yapistirmaSonu); i++ {
		r, w := io.Pipe()
		gelen := make(chan string, 8)
		go tuslariOku(r, tusAlici{
			Tus:      func(ad string) { gelen <- "tuş " + ad },
			Harf:     func(r rune) { gelen <- "harf " + string(r) },
			Yapistir: func(s string) { gelen <- "yapıştır " + s },
			Bitti:    func() {},
		})
		w.Write([]byte("\x1b[200~uzun\rmetin" + yapistirmaSonu[:i]))
		time.Sleep(5 * time.Millisecond)
		w.Write([]byte(yapistirmaSonu[i:] + "x\x03"))
		for _, beklenen := range []string{"yapıştır uzun\nmetin", "harf x", "tuş ctrl+c"} {
			select {
			case g := <-gelen:
				if g != beklenen {
					t.Fatalf("%d. bayttan bölününce: %q, beklenen %q", i, g, beklenen)
				}
			case <-time.After(2 * time.Second):
				t.Fatalf("%d. bayttan bölününce klavye kilitlendi (%q beklenirken)", i, beklenen)
			}
		}
		w.Close()
	}
}
