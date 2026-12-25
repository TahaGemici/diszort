package main

import (
	"encoding/json"
	"math"
	"regexp"
	"strconv"
	"strings"
	"unicode"

	"golang.org/x/text/unicode/norm"
)

// Metin yardımcıları. Uzunluklar web istemcisindeki gibi UTF-16 birimiyle sayılır.

func birim(r rune) int {
	if r > 0xffff {
		return 2
	}
	return 1
}

func uzunluk(metin string) int {
	n := 0
	for _, r := range metin {
		n += birim(r)
	}
	return n
}

// kes: en çok n birim; bir emojinin (iki birimlik karakter) ortasından kesilmez.
func kes(metin string, n int) string {
	for i, r := range metin {
		if n -= birim(r); n < 0 {
			return metin[:i]
		}
	}
	return metin
}

// gorunmez: kontrol karakterleri ve görünmeyenler: sıfır genişlikli boşluk/birleştirici, yazı yönü
// değiştiriciler, boş görünen harfler. Kişi adında "taha" gibi görünen ikinci bir ad, dosya adında gizlenmiş
// bir uzantı ("resimexe.png" görünen "resim<ters yaz>gnp.exe") olamasın.
func gorunmez(r rune) bool {
	return unicode.In(r, unicode.Cc, unicode.Cf, unicode.Zl, unicode.Zp) ||
		strings.ContainsRune("\u034f\u115f\u1160\u17b4\u17b5\u2800\u3164\uffa0", r)
}

func gorunmezleriAt(metin string) string {
	return strings.Map(func(r rune) rune {
		if gorunmez(r) {
			return -1
		}
		return r
	}, metin)
}

// sadeMetin: kişi, kanal ve grup adları: görünmeyenler atılır, boşluklar teke iner, sonda boşluk kalmaz.
func sadeMetin(ham string, enCok int) string {
	metin := gorunmezleriAt(norm.NFC.String(ham))
	return strings.TrimSpace(kes(strings.Join(strings.Fields(metin), " "), enCok))
}

// kucuk: Türkçe küçük harf (I → ı, İ → i).
func kucuk(metin string) string { return strings.ToLowerSpecial(unicode.TurkishCase, metin) }

var (
	trHarf     = strings.NewReplacer("ç", "c", "ğ", "g", "ı", "i", "ö", "o", "ş", "s", "ü", "u", "â", "a", "î", "i", "û", "u")
	kimlikDisi = regexp.MustCompile(`[^a-z0-9]+`)
	uzantiSonu = regexp.MustCompile(`\.[^.\s]{1,10}$`)
	mimeKalibi = regexp.MustCompile(`^[a-z0-9][a-z0-9.+-]*/[a-z0-9][a-z0-9.+-]*$`)
)

// kanalKimligi: "Sesli Sohbet" → "sesli-sohbet"; Türkçe harfler sadeleşir, gerisi tireden oluşur.
func kanalKimligi(ad string) string {
	sade := strings.Trim(kimlikDisi.ReplaceAllString(trHarf.Replace(kucuk(ad)), "-"), "-")
	if sade = sade[:min(len(sade), 32)]; sade == "" {
		return "kanal"
	}
	return sade
}

// guvenliAd: paylaşılan dosyanın adı: klasör ayracı, baştaki nokta ve görünmeyenler olmaz; uzun adda uzantı
// korunur (yoksa indirilen dosya neyle açılacağını bilmez).
func guvenliAd(ham string) string {
	ad := strings.NewReplacer(`\`, "_", "/", "_").Replace(gorunmezleriAt(ham))
	ad = strings.TrimSpace(strings.TrimLeft(ad, "."))
	if uzunluk(ad) > 120 {
		uz := uzantiSonu.FindString(ad)
		ad = strings.TrimSpace(kes(ad, 120-uzunluk(uz))) + uz
	}
	if ad == "" {
		return "dosya"
	}
	return ad
}

// Önizlenen dosyaların (resim, ses, video) türü uzantıdan belirlenir, paylaşanın söylediğinden değil:
// önizlemeli bir adla betik çalıştırabilen bir tür (HTML/SVG) gönderilemez.
var onizlemeTurleri = map[string]string{
	"png":  "image/png",
	"jpg":  "image/jpeg",
	"jpeg": "image/jpeg",
	"gif":  "image/gif",
	"webp": "image/webp",
	"mp3":  "audio/mpeg",
	"ogg":  "audio/ogg",
	"oga":  "audio/ogg",
	"m4a":  "audio/mp4",
	"wav":  "audio/wav",
	"mp4":  "video/mp4",
	"webm": "video/webm",
}

func dosyaTuru(ad, soylenen string) string {
	if t := onizlemeTurleri[strings.ToLower(ad[strings.LastIndexByte(ad, '.')+1:])]; t != "" {
		return t
	}
	if t := strings.ToLower(strings.TrimSpace(soylenen)); len(t) <= 100 && mimeKalibi.MatchString(t) {
		return t
	}
	return "application/octet-stream"
}

// ---------------------------------------------------------------- gelen iletiler

// ileti: istemciden gelen JSON nesnesi. Alanlar istendikçe, hoşgörüyle okunur: beklenmeyen türde bir değer
// (ör. ad yerine sayı) iletiyi geçersiz kılmaz.
type ileti map[string]json.RawMessage

func (m ileti) metin(alan string) string {
	ham := m[alan]
	if len(ham) == 0 {
		return ""
	}
	switch ham[0] {
	case '"':
		var s string
		json.Unmarshal(ham, &s)
		return s
	case 'n', '{', '[': // null, nesne, dizi
		return ""
	}
	return string(ham)
}

// evet: true (ya da dolu bir değer) mi.
func (m ileti) evet(alan string) bool {
	switch s := string(m[alan]); s {
	case "", "null", "false", "0", `""`:
		return false
	}
	return true
}

func (m ileti) sayi(alan string) (float64, bool) {
	n, err := strconv.ParseFloat(strings.TrimSpace(m.metin(alan)), 64)
	return n, err == nil && !math.IsInf(n, 0) && !math.IsNaN(n)
}

// tamSayi: 0 ile 2⁵³-1 arasında (JavaScript'in tam gösterebildiği) bir tam sayı.
func (m ileti) tamSayi(alan string) (int64, bool) {
	n, var_ := m.sayi(alan)
	if !var_ || n != math.Trunc(n) || n < 0 || n > 1<<53-1 {
		return 0, false
	}
	return int64(n), true
}
