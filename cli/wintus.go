package main

import (
	"strings"
	"time"
	"unicode"
	"unicode/utf16"
)

// Windows'un konsolu bayt değil tuş olayı verir (ReadConsoleInput; terminal_windows.go okur). Burada
// olaylar tus.go'daki tuş adlarına, harflere ve yapıştırılan metne çevrilir:
//   - AltGr (Windows'ta Sağ Alt + Sol Ctrl) bir harf veriyorsa o harftir: Türkçe klavyede @, #, €…
//   - Alt + sayı takımı: harf, Alt bırakılınca gelir; aradaki rakamlar tuş sayılmaz.
//   - Yapıştırma diye bir şey bildirilmez: metin (sürüklenen dosyanın yolu da) hızla art arda basılmış
//     tuşlar gibi gelir. Kısa aralıklarla gelen olaylar bir grup olarak verilir; içindeki yazı tek
//     parça yapıştırılmış sayılır: satır sonları Enter gibi mesajı göndermez.

// konsolTusu: bir tuş olayı (KEY_EVENT_RECORD).
type konsolTusu struct {
	Basildi  bool
	Yineleme uint16
	Kod      uint16 // sanal tuş kodu (VK_…)
	Harf     uint16 // UTF-16
	Durum    uint32 // değiştiriciler
}

// Değiştiriciler (dwControlKeyState).
const (
	sagAlt    = 0x0001
	solAlt    = 0x0002
	sagCtrl   = 0x0004
	solCtrl   = 0x0008
	shiftBasi = 0x0010
	genisTus  = 0x0100 // ok ve düzenleme tuşlarının kendi takımı (sayı takımındaki eşleri değil)
)

const altTusu = 0x12 // VK_MENU

// konsolTuslari: harfi olmayan tuşlar.
var konsolTuslari = map[uint16]string{
	0x21: "sayfa-yukari", 0x22: "sayfa-asagi", 0x23: "son", 0x24: "bas",
	0x25: "sol", 0x26: "yukari", 0x27: "sag", 0x28: "asagi", 0x2e: "sil", 0x75: "f6",
}

const (
	// Bu kadar süre yeni olay gelmezse grup bitmiştir. İnsan bundan hızlı yazamaz; tuşun gecikmesi de
	// fark edilmez.
	grupAraligi = 8 * time.Millisecond
	// Yapıştırılan uzun metin (Windows Terminal, ssh) parça parça gelebilir.
	yapistirmaAraligi = 50 * time.Millisecond
	// Bu kadar yazılabilir tuş bir gruptaysa yapıştırılmıştır.
	yapistirmaSiniri = 3
)

// konsolCevirici: olay gruplarını çevirir (yarim: iki gruba bölünmüş harfin ilk yarısı).
type konsolCevirici struct{ yarim uint16 }

// cozulmusTus: ad: özel tuş; yazi: yazılan harf (Enter ve Tab'ın hem adı hem yazısı vardır).
type cozulmusTus struct {
	ad   string
	yazi rune
}

// coz: tek olay. Dönüş: tuş (ikisi de boşsa yok sayılır).
func (c *konsolCevirici) coz(o konsolTusu) cozulmusTus {
	alt, ctrl, shift := o.Durum&(solAlt|sagAlt) != 0, o.Durum&(solCtrl|sagCtrl) != 0, o.Durum&shiftBasi != 0
	if !o.Basildi {
		// Alt + sayı takımı (ve klavyede olmayan harflerin yapıştırılması): harf, Alt bırakılınca.
		if o.Kod == altTusu && o.Harf != 0 {
			return c.harf(o.Harf)
		}
		return cozulmusTus{}
	}
	if o.Durum&solAlt != 0 && !ctrl && sayiTakimi(o) {
		return cozulmusTus{} // Alt basılıyken sayı takımından yazılan kodun rakamı
	}
	on := ""
	switch {
	case ctrl && alt:
		on = "ctrl+alt+"
	case ctrl && shift:
		on = "ctrl+shift+"
	case alt && shift:
		on = "alt+shift+"
	case ctrl:
		on = "ctrl+"
	case alt:
		on = "alt+"
	case shift:
		on = "shift+"
	}
	switch o.Kod {
	case 0x08: // Backspace
		switch {
		case ctrl:
			return cozulmusTus{ad: "ctrl+w"}
		case alt:
			return cozulmusTus{ad: "alt+sil"}
		}
		return cozulmusTus{ad: "geri"}
	case 0x09: // Tab
		switch {
		case shift:
			return cozulmusTus{ad: "shift+tab"}
		case ctrl || alt:
			return cozulmusTus{}
		}
		return cozulmusTus{ad: "tab", yazi: '\t'}
	case 0x0d: // Enter; Alt+Enter konsolun kendisinindir (tam ekran): Shift ya da Ctrl ile yeni satır
		if ctrl || alt || shift {
			return cozulmusTus{ad: "alt+enter"}
		}
		return cozulmusTus{ad: "enter", yazi: '\n'}
	case 0x1b:
		return cozulmusTus{ad: "esc"}
	}
	// Ctrl+V (Shift+Insert): Windows Terminal kendisi yapıştırır, eski konsol ham kipte programa bırakır.
	if o.Harf == 0x16 || o.Kod == 0x2d && on == "shift+" {
		return cozulmusTus{ad: "yapistir"}
	}
	if ad := konsolTuslari[o.Kod]; ad != "" {
		if on == "ctrl+" && (ad == "sol" || ad == "sag") {
			return cozulmusTus{ad: "sozcuk-" + ad}
		}
		return cozulmusTus{ad: on + ad}
	}
	switch {
	case o.Harf == 0:
		return cozulmusTus{}
	case o.Harf == '\r' || o.Harf == '\n':
		return cozulmusTus{ad: "enter", yazi: '\n'}
	case o.Harf == 0x1b:
		return cozulmusTus{ad: "esc"}
	case o.Harf < 0x20 || o.Harf == 0x7f:
		return cozulmusTus{ad: denetimAdi(rune(o.Harf))}
	case alt && !ctrl:
		return cozulmusTus{ad: "alt+" + string(unicode.ToLower(rune(o.Harf)))}
	}
	return c.harf(o.Harf)
}

// harf: UTF-16 birimi; iki birimlik harfin (emoji) ilk yarısı ikincisini bekler.
func (c *konsolCevirici) harf(h uint16) cozulmusTus {
	r := rune(h)
	if utf16.IsSurrogate(r) {
		if r < 0xdc00 {
			c.yarim = h
			return cozulmusTus{}
		}
		r = utf16.DecodeRune(rune(c.yarim), r)
		c.yarim = 0
		if r == unicode.ReplacementChar {
			return cozulmusTus{}
		}
	}
	return cozulmusTus{yazi: r}
}

// sayiTakimi: sayı takımının tuşu mu (Num Lock kapalıyken ok, Home… gibi görünür ama genişTus değildir).
func sayiTakimi(o konsolTusu) bool {
	if o.Kod >= 0x60 && o.Kod <= 0x69 {
		return true
	}
	return o.Durum&genisTus == 0 && (o.Kod >= 0x21 && o.Kod <= 0x28 || o.Kod == 0x2d || o.Kod == 0x0c)
}

// yaziliyorMu: olay bir yazı tuşu mu (yalnızca saymak için; durumu değiştirmez).
func yaziliyorMu(o konsolTusu) bool {
	t := (&konsolCevirici{}).coz(o)
	return t.yazi != 0 || t.ad == "" && utf16.IsSurrogate(rune(o.Harf)) && o.Basildi
}

// yapistirmaMi: gruptaki olaylar yapıştırılmış metin mi (daha gelecek olabilir).
func yapistirmaMi(olaylar []konsolTusu) bool {
	n := 0
	for _, o := range olaylar {
		if yaziliyorMu(o) {
			if n++; n >= yapistirmaSiniri {
				return true
			}
		}
	}
	return false
}

// cevir: aralarında duraklama olmadan gelen olaylar.
func (c *konsolCevirici) cevir(olaylar []konsolTusu, a tusAlici) {
	var yazi []cozulmusTus
	bosalt := func() {
		liste := yazi
		yazi = nil
		// Enter'dan sonra hemen gelen yazı da yapıştırılmıştır (iki satırın ilki boş ya da ayrı gelmiş).
		if len(liste) >= yapistirmaSiniri || len(liste) == 2 && liste[0].ad == "enter" {
			var b strings.Builder
			for _, t := range liste {
				b.WriteRune(t.yazi)
			}
			if a.Yapistir != nil {
				a.Yapistir(b.String())
			}
			return
		}
		for _, t := range liste {
			if t.ad != "" {
				a.Tus(t.ad)
			} else if a.Harf != nil {
				a.Harf(t.yazi)
			}
		}
	}
	for _, o := range olaylar {
		t := c.coz(o)
		for range max(1, int(o.Yineleme)) {
			switch {
			case t.yazi != 0:
				yazi = append(yazi, t)
				if o.Yineleme > 1 {
					bosalt() // basılı tutulan tuş yapıştırma değildir
				}
			case t.ad != "":
				bosalt()
				a.Tus(t.ad)
			}
		}
	}
	bosalt()
}
