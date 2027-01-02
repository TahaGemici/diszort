package main

import (
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

// Yollar: kullanıcının yazdığı, Tab'la tamamladığı, pencereye sürüklediği dosyalar ve indirilenlerin
// adları. Kabuk gibi okunur (\ kaçış, iki tür tırnak).

// yollariAyir: "/dosya a.txt 'b c.pdf' d\ e.png" → yollar.
func yollariAyir(s string) []string {
	var yollar []string
	var b strings.Builder
	tirnak := rune(0)
	kacis := false
	for _, r := range s {
		switch {
		case kacis:
			b.WriteRune(r)
			kacis = false
		case r == '\\' && tirnak != '\'':
			kacis = true
		case tirnak != 0 && r == tirnak:
			tirnak = 0
		case tirnak == 0 && (r == '\'' || r == '"'):
			tirnak = r
		case tirnak == 0 && (r == ' ' || r == '\t' || r == '\n'):
			if b.Len() > 0 {
				yollar = append(yollar, b.String())
				b.Reset()
			}
		default:
			b.WriteRune(r)
		}
	}
	if b.Len() > 0 {
		yollar = append(yollar, b.String())
	}
	return yollar
}

// yolAc: yollariAyir'dan çıkan yolun file:// ve ~/ başlangıcını açar.
func yolAc(s string) string {
	if y, ok := strings.CutPrefix(s, "file://"); ok {
		s = urlAc(y)
	}
	if strings.HasPrefix(s, "~/") {
		if ev, err := os.UserHomeDir(); err == nil {
			s = ev + s[1:]
		}
	}
	return s
}

// urlAc: %20 gibi kaçışlar ("+" olduğu gibi kalır: dosya adında boşluk demek değildir).
func urlAc(s string) string {
	if v, err := url.PathUnescape(s); err == nil {
		return v
	}
	return s
}

// hepsiDosyaMi: hepsi var olan düz dosyaların tam yolları mı (pencereye sürüklenince böyle gelir).
func hepsiDosyaMi(yollar []string) bool {
	for _, y := range yollar {
		y = yolAc(y)
		if !strings.HasPrefix(y, "/") {
			return false
		}
		b, err := os.Stat(y)
		if err != nil || !b.Mode().IsRegular() {
			return false
		}
	}
	return true
}

var yolKacisi = strings.NewReplacer(`\`, `\\`, " ", `\ `, "'", `\'`, `"`, `\"`)

// yolTamamla: yazılan yolların sonuncusunu tamamla (girdi: bütün satır; yollar: sonundaki yol listesi).
func yolTamamla(girdi, yollar string) (string, []string) {
	// Son yolun başı: tırnak dışındaki, kaçışsız son boşluktan sonrası.
	bas0, tirnak, tirnakYeri := 0, "", 0 // tirnak: kapanmamış
	for i := 0; i < len(yollar); i++ {
		switch h := yollar[i : i+1]; {
		case h == `\` && tirnak != "'":
			i++
		case h == tirnak:
			tirnak = ""
		case tirnak == "" && (h == "'" || h == `"`):
			tirnak, tirnakYeri = h, i
		case tirnak == "" && h == " ":
			bas0 = i + 1
		}
	}
	son := yollar[bas0:]
	acik := son
	if l := yollariAyir(son); len(l) > 0 {
		acik = l[0]
	}
	klasor, bas := filepath.Split(yolAc(acik))
	if klasor == "" {
		klasor = "."
	}
	girdiler, err := os.ReadDir(klasor)
	if err != nil {
		return girdi, nil
	}
	var adaylar []string
	for _, g := range girdiler {
		ad := g.Name()
		if !strings.HasPrefix(ad, bas) || strings.HasPrefix(ad, ".") && !strings.HasPrefix(bas, ".") {
			continue
		}
		if g.IsDir() {
			ad += "/"
		}
		adaylar = append(adaylar, ad)
	}
	if len(adaylar) == 0 {
		return girdi, nil
	}
	sort.Strings(adaylar)
	yeni, adinYeri := ortakBas(adaylar, false), strings.LastIndex(son, "/")+1
	if tirnak == "" {
		yeni = yolKacisi.Replace(yeni)
	} else if tirnakYeri >= bas0+adinYeri {
		yeni = tirnak + yeni // adın başındaki tırnak kaybolmasın
	}
	yeni = girdi[:len(girdi)-len(son)] + son[:adinYeri] + yeni
	if len(adaylar) > 1 {
		return yeni, adaylar
	}
	if !strings.HasSuffix(yeni, "/") {
		yeni += tirnak + " "
	}
	return yeni, nil
}

// yolunAdi: yolun son parçası (gösterilecek dosya adı).
func yolunAdi(yol string) string { return filepath.Base(yolAc(yol)) }

// temizAd: indirilen dosyanın adı klasörden çıkmasın (ad karşıdan gelir).
func temizAd(ad string) string {
	ad = strings.NewReplacer("/", "_", "\x00", "_").Replace(ad)
	if ad == "" || ad == "." || ad == ".." {
		return "dosya"
	}
	return ad
}
