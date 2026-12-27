package main

import (
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
)

// Yollar: kullanıcının yazdığı, Tab'la tamamladığı, pencereye sürüklediği dosyalar ve indirilenlerin
// adları. Linux'ta kabuk gibi okunur (\ kaçış, iki tür tırnak); Windows'ta \ yolun parçasıdır: boşluklu
// yol tırnak içinde yazılır. İşlevlerin sistemi parametreyle alan halleri iki kuralı da her sistemde
// denetlemek içindir (yol_test.go).

const windowsMu = runtime.GOOS == "windows"

// yollariAyir: "/dosya a.txt 'b c.pdf' d\ e.png" → yollar.
func yollariAyir(s string) []string { return yollariAyirIc(s, windowsMu) }

func yollariAyirIc(s string, win bool) []string {
	var yollar []string
	var b strings.Builder
	tirnak := rune(0)
	kacis, basta := false, true // basta: bir yolun ilk harfinde
	for i, r := range s {
		switch {
		case kacis:
			b.WriteRune(r)
			kacis = false
		case r == '\\' && tirnak != '\'' && !win:
			kacis = true
		case tirnak != 0 && r == tirnak:
			tirnak = 0
		case tirnak == 0 && (r == '"' || r == '\'' && (!win || basta && tekTirnakKapaniyor(s[i+1:]))):
			tirnak = r
		case tirnak == 0 && (r == ' ' || r == '\t' || r == '\n'):
			if b.Len() > 0 {
				yollar = append(yollar, b.String())
				b.Reset()
			}
			basta = true
			continue
		default:
			b.WriteRune(r)
		}
		basta = false
	}
	if b.Len() > 0 {
		yollar = append(yollar, b.String())
	}
	return yollar
}

// tekTirnakKapaniyor: Windows'ta ' dosya adında olabilir (Ali'nin notları.txt): yalnızca yolun
// başındaysa ve sonunda da varsa tırnaktır (PowerShell'in yazdığı 'C:\Program Files\…').
func tekTirnakKapaniyor(kalan string) bool {
	i := strings.IndexByte(kalan, '\'')
	return i > 0 && (i+1 == len(kalan) || strings.ContainsRune(" \t\n", rune(kalan[i+1])))
}

// yolAc: yollariAyir'dan çıkan yolun file:// ve ~/ başlangıcını açar.
func yolAc(s string) string {
	ev, _ := os.UserHomeDir()
	return yolAcIc(s, ev, windowsMu)
}

// urlAc: %20 gibi kaçışlar ("+" olduğu gibi kalır: dosya adında boşluk demek değildir).
func urlAc(s string) string {
	if v, err := url.PathUnescape(s); err == nil {
		return v
	}
	return s
}

func yolAcIc(s, ev string, win bool) string {
	if y, ok := strings.CutPrefix(s, "file://"); ok {
		s = urlAc(y)
		if win {
			s = strings.ReplaceAll(s, "/", `\`)
			if tamYolMu(strings.TrimPrefix(s, `\`), true) {
				s = s[1:] // file:///C:/…
			} else if !strings.HasPrefix(s, `\`) {
				s = `\\` + s // file://sunucu/paylaşım/…
			}
		}
	}
	if ev != "" && (strings.HasPrefix(s, "~/") || win && strings.HasPrefix(s, `~\`)) {
		s = ev + s[1:]
	}
	return s
}

// tamYolMu: bir diskteki tam yol mu. Windows'ta ağ yolları (\\sunucu\…) sayılmaz: yapıştırılan bir
// metin dosya mı diye bakılırken o sunucuya bağlanılmasın (kimlik bilgisi gider, bekletir). Onlar da
// "dosya" komutuyla paylaşılabilir.
func tamYolMu(s string, win bool) bool {
	if !win {
		return strings.HasPrefix(s, "/")
	}
	return len(s) >= 3 && (s[0]|0x20 >= 'a' && s[0]|0x20 <= 'z') && s[1] == ':' && (s[2] == '\\' || s[2] == '/')
}

// hepsiDosyaMi: hepsi var olan düz dosyaların tam yolları mı (pencereye sürüklenince böyle gelir).
func hepsiDosyaMi(yollar []string) bool {
	for _, y := range yollar {
		y = yolAc(y)
		if !tamYolMu(y, windowsMu) {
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
	ev, _ := os.UserHomeDir()
	return yolTamamlaIc(girdi, yollar, ev, windowsMu, os.ReadDir)
}

func yolTamamlaIc(girdi, yollar, ev string, win bool, oku func(string) ([]os.DirEntry, error)) (string, []string) {
	ayraclar := "/"
	if win {
		ayraclar = `\/`
	}
	// Son yolun başı: tırnak dışındaki, kaçışsız son boşluktan sonrası.
	bas0, tirnak := 0, ""
	for i := 0; i < len(yollar); i++ {
		switch h := yollar[i : i+1]; {
		case h == `\` && tirnak != "'" && !win:
			i++
		case h == tirnak:
			tirnak = ""
		case tirnak == "" && (h == `"` || h == "'" && (!win || i == bas0)):
			tirnak = h
		case tirnak == "" && h == " ":
			bas0 = i + 1
		}
	}
	son := yollar[bas0:]
	acik := son
	if win {
		// Tırnak kapanmamış olabilir; " dosya adında olamaz.
		if acik = strings.ReplaceAll(son, `"`, ""); tirnak == "'" {
			acik = son[1:]
		}
	} else if l := yollariAyirIc(son, win); len(l) > 0 {
		acik = l[0]
	}
	acik = yolAcIc(acik, ev, win)
	kes := strings.LastIndexAny(acik, ayraclar) + 1
	klasor, bas := acik[:kes], acik[kes:]
	if klasor == "" {
		klasor = "."
	}
	girdiler, err := oku(klasor)
	if err != nil {
		return girdi, nil
	}
	ayrac := "/"
	if win && !strings.Contains(son, "/") {
		ayrac = `\`
	}
	var adaylar []string
	for _, g := range girdiler {
		ad := g.Name()
		if strings.HasPrefix(ad, ".") && !strings.HasPrefix(bas, ".") {
			continue
		}
		if !strings.HasPrefix(ad, bas) && !(win && len(ad) >= len(bas) && strings.EqualFold(ad[:len(bas)], bas)) {
			continue
		}
		if g.IsDir() {
			ad += ayrac
		}
		adaylar = append(adaylar, ad)
	}
	if len(adaylar) == 0 {
		return girdi, nil
	}
	sort.Strings(adaylar)
	yeni := adaylar[0]
	if len(adaylar) > 1 {
		if yeni = ortakBas(adaylar, win); len(yeni) < len(bas) {
			yeni = bas
		}
	}
	onEk, yazilan := girdi[:len(girdi)-len(son)], son[:strings.LastIndexAny(son, ayraclar)+1]
	switch {
	case win && tirnak == "" && strings.Contains(yazilan+yeni, " "):
		// Boşluklu yol tırnak ister: başına konur (yazılmışsa ve kapanmışsa yeniden açılır).
		tirnak = `"`
		yazilan = tirnak + strings.ReplaceAll(yazilan, tirnak, "")
	case !win && tirnak == "":
		yeni = yolKacisi.Replace(yeni)
	}
	if len(adaylar) > 1 {
		return onEk + yazilan + yeni, adaylar
	}
	if !strings.HasSuffix(yeni, ayrac) {
		yeni += tirnak + " "
	}
	return onEk + yazilan + yeni, nil
}

// yolunAdi: yolun son parçası (gösterilecek dosya adı).
func yolunAdi(yol string) string { return filepath.Base(yolAc(yol)) }

// windowsAdlari: dosya adı olamayan aygıt adları (uzantıyla da olmaz: "nul.txt").
var windowsAdlari = map[string]bool{"con": true, "prn": true, "aux": true, "nul": true, "conin$": true, "conout$": true}

func init() {
	for _, a := range []string{"com", "lpt"} {
		for _, n := range "0123456789¹²³" {
			windowsAdlari[a+string(n)] = true
		}
	}
}

// temizAd: indirilen dosyanın adı bu sistemde geçerli olsun (ad karşıdan gelir). Windows'ta ":" olan ad
// başka bir dosyanın gizli akışına yazardı, sondaki nokta ve boşluk atılırdı, "nul" aygıttır.
func temizAd(ad string, win bool) string {
	ad = strings.Map(func(r rune) rune {
		if r == '/' || r == 0 || win && (r < 32 || strings.ContainsRune(`<>:"\|?*`, r)) {
			return '_'
		}
		return r
	}, ad)
	if win {
		ad = strings.TrimRight(ad, ". ")
		kok, _, _ := strings.Cut(ad, ".")
		if windowsAdlari[strings.ToLower(strings.TrimRight(kok, " "))] {
			ad = "_" + ad
		}
	}
	if ad == "" || ad == "." || ad == ".." {
		return "dosya"
	}
	return ad
}
