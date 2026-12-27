package main

import (
	"strings"
	"testing"
)

func TestSarGenislik(t *testing.T) {
	kirmizi := "\x1b[31m"
	metin := "15:04 " + kirmizi + "ali\x1b[0m: Türkçe harfler ığüşöç ve 中文字 ile 🙂 emojili, uzunca bir mesaj; sözcük arasından bölünmeli."
	for _, w := range []int{10, 17, 23, 40, 80} {
		satirlar := sar(metin, w, 6)
		toplam := 0
		for i, s := range satirlar {
			g := gorunur(s)
			if g > w {
				t.Fatalf("w=%d satır %d taşıyor (%d): %q", w, i, g, s)
			}
			if i > 0 && w >= 12 && !strings.HasPrefix(s, "      ") {
				t.Fatalf("w=%d satır %d girintisiz: %q", w, i, s)
			}
			toplam += g
		}
		if w >= 40 && len(satirlar) < 2 {
			t.Fatalf("w=%d bölünmedi: %q", w, satirlar)
		}
		// Hiçbir harf kaybolmasın (boşluklar dışında).
		duz := strings.ReplaceAll(renksiz(strings.Join(satirlar, "")), " ", "")
		if beklenen := strings.ReplaceAll(renksiz(metin), " ", ""); duz != beklenen {
			t.Fatalf("w=%d metin değişti:\n%q\n%q", w, duz, beklenen)
		}
	}
	// Renk bir sonraki satıra taşınır.
	s := sar("\x1b[32m"+strings.Repeat("yeşil ", 10)+"\x1b[0m son", 20, 0)
	if !strings.HasPrefix(s[1], "\x1b[32m") {
		t.Fatalf("renk taşınmadı: %q", s[1])
	}
	if strings.Contains(s[len(s)-1], "\x1b[32m") && !strings.Contains(s[len(s)-1], "\x1b[0m") {
		t.Fatalf("renk kapanmadı: %q", s[len(s)-1])
	}
	// Sözcük tam sığıyorsa ondan sonraki boşluktan bölünür; boşluk alt satırın başına geçmez.
	if s := sar("ab cde fgh", 6, 0); strings.Join(s, "|") != "ab cde|fgh" {
		t.Fatalf("tam sığan sözcük: %q", s)
	}
	// Satır sonları korunur.
	if n := len(sar("bir\niki\nüç", 40, 2)); n != 3 {
		t.Fatalf("satır sonu: %d satır", n)
	}
	// Çok uzun sözcük harften bölünür.
	for _, s := range sar(strings.Repeat("x", 50), 12, 0) {
		if gorunur(s) > 12 {
			t.Fatalf("uzun sözcük taştı: %q", s)
		}
	}
}

func TestKesDoldurIki(t *testing.T) {
	if s := kes("merhaba dünya", 7); gorunur(s) != 7 || !strings.HasSuffix(s, "…") {
		t.Fatalf("kes: %q (%d)", s, gorunur(s))
	}
	if s := kes("tam", 3); s != "tam" {
		t.Fatalf("sığan kırpılmamalı: %q", s)
	}
	if s := kes("中文中文", 5); gorunur(s) > 5 {
		t.Fatalf("geniş harf taştı: %q", s)
	}
	if s := doldur("\x1b[1mab\x1b[0m", 6); gorunur(s) != 6 {
		t.Fatalf("doldur: %q", s)
	}
	if s := iki("sol taraf uzun bir yazı", "sağ", 15); gorunur(s) != 15 || !strings.HasSuffix(s, "sağ") {
		t.Fatalf("iki: %q (%d)", s, gorunur(s))
	}
	// Bağlantı (OSC 8) ve denetim karakterleri ekrana gitmez.
	if s := kes("\x1b]8;;https://x\x07bağ\x1b]8;;\x07\x07\x01", 10); renksiz(s) != "bağ" {
		t.Fatalf("temizlenmedi: %q", s)
	}
}
