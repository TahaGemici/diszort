package main

import "strings"

// Tab tamamlama.

// tamamla: komut satırında Tab (girdi: imlece kadar olan).
func (u *Uygulama) tamamla(girdi string) (string, []string) {
	ad, arg, argVar := strings.Cut(strings.TrimPrefix(girdi, "/"), " ")
	if !argVar {
		var adlar []string
		for _, b := range komutlar {
			for _, k := range b.komutlar {
				adlar = append(adlar, k.adlar[0])
			}
		}
		return tamamlaListe(girdi, ad, adlar)
	}
	k := komutBul(ad)
	if k == nil {
		return girdi, nil
	}
	alt, kalan, altBitti := strings.Cut(arg, " ")
	alt = sadelestir(alt)
	son := arg[strings.LastIndex(arg, " ")+1:] // yazılmakta olan sözcük
	switch k.adlar[0] {
	// Adlarda boşluk olabilir ("git Film Ge"): argümanın bütünü tamamlanır.
	case "grup":
		return tamamlaListe(girdi, arg, u.grupAdlari())
	case "git", "temizle":
		return tamamlaListe(girdi, arg, u.kanalAdlari("yazi"))
	case "ses":
		return tamamlaListe(girdi, arg, u.kanalAdlari("ses"))
	case "kabul", "reddet":
		return tamamlaListe(girdi, arg, u.istekAdlari())
	case "indir", "bırak", "iptal":
		return tamamlaListe(girdi, arg, u.dosyaAdlari())
	case "at", "seviye", "sustur":
		if y, l := tamamlaListe(girdi, arg, u.bilinenAdlar()); y != girdi || l != nil || !altBitti {
			return y, l
		}
		return tamamlaListe(girdi, son, []string{"paylaşım"})
	case "dosya":
		return yolTamamla(girdi, arg)
	case "kanal":
		switch {
		case !altBitti:
			return tamamlaListe(girdi, arg, []string{"ekle", "sil"})
		case alt == "sil":
			return tamamlaListe(girdi, kalan, u.kanalAdlari(""))
		case !strings.Contains(kalan, " "):
			return tamamlaListe(girdi, kalan, []string{"yazı", "ses"})
		}
	case "paylaş":
		if !altBitti {
			return tamamlaListe(girdi, arg, []string{"ekran", "ses", "gizle", "göster", "dur"})
		} else if alt == "dur" {
			return tamamlaListe(girdi, kalan, []string{"ekran", "ses"})
		}
	case "ayar":
		if !altBitti {
			return tamamlaListe(girdi, arg, ayarAdlari(u.ayarlar()))
		} else if a := u.ayarBul(alt); a != nil {
			return tamamlaListe(girdi, kalan, a.secenekler)
		}
	}
	return girdi, nil
}

// tamamlaListe: girdinin sonundaki son'u adaylardan tamamla. Dönüş: yeni girdi ve (birden çoksa)
// seçenekler.
func tamamlaListe(girdi, son string, adaylar []string) (string, []string) {
	var uyan []string
	for _, a := range adaylar {
		if strings.HasPrefix(sadelestir(a), sadelestir(son)) {
			uyan = append(uyan, a)
		}
	}
	bas := girdi[:len(girdi)-len(son)]
	if len(uyan) == 1 {
		return bas + uyan[0] + " ", nil
	}
	if o := ortakBas(uyan, true); len([]rune(o)) > len([]rune(son)) {
		return bas + o, uyan
	}
	return girdi, uyan
}

// ortakBas: adayların ortak başı. duyarsiz: büyük/küçük harf ayrılmaz (adlar, komutlar).
func ortakBas(adaylar []string, duyarsiz bool) string {
	if len(adaylar) == 0 {
		return ""
	}
	bas := []rune(adaylar[0])
	for _, a := range adaylar[1:] {
		r := []rune(a)
		n := 0
		for n < len(bas) && n < len(r) && (bas[n] == r[n] || duyarsiz && strings.EqualFold(string(bas[n]), string(r[n]))) {
			n++
		}
		bas = bas[:n]
	}
	return string(bas)
}
