package main

import (
	"fmt"
	"io"
	"strings"
	"sync"
	"time"
)

// Tam ekranın çizimi kendi goroutine'inde yazılır: terminal bir süre yazdırmazsa (Windows konsolunda
// fareyle yazı seçilirken, tıkanan bir ssh'ta) olay döngüsü, yani ses ve bağlantı, onu beklemez.
// Yazılamamış kare yenisiyle değişir; yalnızca değişen satırlar yazılır.

type ekranKaresi struct {
	satirlar       []string
	imlecY, imlecX int
	tam            bool // bütün ekran yeniden çizilsin
	zil            bool
}

type ekranYazici struct {
	w      io.Writer
	mu     sync.Mutex
	son    *ekranKaresi // yazılmayı bekleyen
	kapali bool
	uyar   chan struct{}
	bitti  chan struct{}
}

func yeniEkranYazici(w io.Writer) *ekranYazici {
	y := &ekranYazici{w: w, uyar: make(chan struct{}, 1), bitti: make(chan struct{})}
	go y.dongu()
	return y
}

func (y *ekranYazici) gonder(k ekranKaresi) {
	y.mu.Lock()
	defer y.mu.Unlock()
	if y.kapali {
		return
	}
	if y.son != nil {
		k.tam, k.zil = k.tam || y.son.tam, k.zil || y.son.zil
	}
	y.son = &k
	select {
	case y.uyar <- struct{}{}:
	default:
	}
}

func (y *ekranYazici) dongu() {
	defer close(y.bitti)
	var onceki ekranKaresi
	for range y.uyar {
		y.mu.Lock()
		k := y.son
		y.son = nil
		y.mu.Unlock()
		if k == nil {
			continue
		}
		if s := kareFarki(&onceki, k); s != "" {
			io.WriteString(y.w, s)
		}
		onceki = *k
	}
}

// kapat: bekleyen kare yazılır; en çok sure beklenir. Dönüş false: terminal hâlâ yazdırmıyor.
func (y *ekranYazici) kapat(sure time.Duration) bool {
	y.mu.Lock()
	if !y.kapali {
		y.kapali = true
		close(y.uyar)
	}
	y.mu.Unlock()
	select {
	case <-y.bitti:
		return true
	case <-time.After(sure):
		return false
	}
}

// kareFarki: onceki kareden k'ya geçmek için yazılacaklar ("" = değişen yok).
func kareFarki(onceki, k *ekranKaresi) string {
	var b strings.Builder
	tam := k.tam || len(onceki.satirlar) != len(k.satirlar)
	if tam {
		b.WriteString("\x1b[H\x1b[2J")
	}
	for i, s := range k.satirlar {
		if !tam && onceki.satirlar[i] == s {
			continue
		}
		fmt.Fprintf(&b, "\x1b[%d;1H%s\x1b[0m\x1b[K", i+1, s)
	}
	if b.Len() > 0 || k.imlecX != onceki.imlecX || k.imlecY != onceki.imlecY {
		s := b.String()
		b.Reset()
		fmt.Fprintf(&b, "\x1b[?2026h\x1b[?25l%s\x1b[%d;%dH\x1b[?25h\x1b[?2026l", s, k.imlecY+1, k.imlecX+1)
	}
	if k.zil {
		b.WriteString("\a")
	}
	return b.String()
}

// kisalt: en çok n karakter.
func kisalt(s string, n int) string {
	r := []rune(s)
	return string(r[:min(n, len(r))])
}
