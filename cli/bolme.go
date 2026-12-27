package main

import (
	"slices"
	"strings"
)

// Komut bölmesi: sohbetin sağında; üstte programın yazdıkları, en altta komut satırı. Yazılan mesaj
// olarak gitmez, başına "/" gerekmez.

type komutBolmesi struct {
	u        *Uygulama
	girdi    yaziSatiri
	gecmis   []string // verilen komutlar
	gecmisI  int      // ↑/↓ ile gelinen yer (len(gecmis): yazılmakta olan)
	taslak   string   // geçmişe bakılırken yazılmakta olan
	satirlar []string
	kaydirma int // alttan kaç satır yukarıda (0: en altta)
	gen      int // son çizimdeki genişlik
}

// yaz: alta satır(lar). Yukarı kaydırılmışken görünen yer kaymaz.
func (b *komutBolmesi) yaz(metin string) {
	yeni := strings.Split(strings.TrimRight(metin, "\n"), "\n")
	b.satirlar = append(b.satirlar, yeni...)
	if n := len(b.satirlar); n > 400 {
		b.satirlar = slices.Clone(b.satirlar[n-300:])
	}
	if b.kaydirma > 0 {
		for _, s := range yeni {
			b.kaydirma += len(sar(s, b.gen, 2))
		}
	}
}

// ciz: w×h: başlık, yazılanlar (alttan yukarı dolar), komut satırı. Dönüş: satırlar, imlecin sütunu.
func (b *komutBolmesi) ciz(w, h int, secili bool) ([]string, int) {
	if w < 10 || h < 4 {
		return make([]string, h), 0
	}
	ui := b.u.ui
	b.gen = w
	alan := h - 2
	var ters []string
	for i := len(b.satirlar) - 1; i >= 0 && len(ters) < alan+b.kaydirma; i-- {
		l := sar(b.satirlar[i], w, 2)
		slices.Reverse(l)
		ters = append(ters, l...)
	}
	b.kaydirma = min(b.kaydirma, max(0, len(ters)-alan))
	ipucu := "Alt+→"
	switch {
	case b.kaydirma > 0:
		ipucu = "Esc: en alta"
	case secili:
		ipucu = "Alt+←: sohbet"
	}
	satirlar := make([]string, h)
	satirlar[0] = ui.cubuk(ui.Kalin("Komutlar"), ipucu, w, secili)
	for r := range alan {
		if k := b.kaydirma + alan - 1 - r; k < len(ters) {
			satirlar[1+r] = ters[k]
		}
	}
	var imlec int
	satirlar[h-1], imlec = b.girdi.ciz(ui.renkler, b.istem(), w)
	return satirlar, imlec
}

// istem: komut satırının başı: bağlantı sorunu, kapıdakiler, mikrofon denemesi, açık kanal (gerisi
// sohbetin durum çubuğunda).
func (b *komutBolmesi) istem() string {
	u := b.u
	if u.ui.soru != nil {
		return u.ui.Sari("cevap") + "> "
	}
	kanal := ""
	if u.aktifKanal != "" {
		kanal = u.ui.Kalin("#" + u.kanalAdi(u.aktifKanal))
	}
	return strings.Join(dolular(u.baglantiParcasi(), u.kapidakiler(), u.denemeParcasi(), kanal), " ") + "> "
}

func (b *komutBolmesi) gonder() {
	s := b.girdi.metin()
	if b.u.ui.soru == nil && strings.TrimSpace(s) != "" && (len(b.gecmis) == 0 || b.gecmis[len(b.gecmis)-1] != s) {
		b.gecmis = append(b.gecmis, s)
	}
	b.gecmisI = len(b.gecmis)
	b.girdi.koy("")
	b.kaydirma = 0
	b.u.satirGeldi(s)
}

// tus: bölme seçiliyken basılan tuş (sayfa: bir seferde kaydırılacak satır).
func (b *komutBolmesi) tus(ad string, sayfa int) {
	if k, ok := kaydirmaTusu(ad, b.kaydirma, sayfa); ok {
		b.kaydirma = k
		return
	}
	soru := b.u.ui.soru != nil
	switch ad {
	case "enter":
		b.gonder()
	case "esc":
		if b.kaydirma > 0 {
			b.kaydirma = 0
			return
		}
		b.girdi.koy("")
		if soru {
			b.u.ui.soruyuAl().cevap("")
		}
	case "yukari", "asagi":
		i := b.gecmisI + 1
		if ad == "yukari" {
			i -= 2
		}
		if soru || i < 0 || i > len(b.gecmis) {
			return
		}
		if b.gecmisI == len(b.gecmis) {
			b.taslak = b.girdi.metin()
		}
		b.gecmisI = i
		if i < len(b.gecmis) {
			b.girdi.koy(b.gecmis[i])
		} else {
			b.girdi.koy(b.taslak)
		}
	case "tab":
		if soru {
			return
		}
		yeni, secenekler := b.u.tamamla(string(b.girdi.yazi[:b.girdi.imlec]))
		if len(secenekler) > 1 {
			b.yaz(b.u.ui.Soluk(strings.Join(secenekler, "  ")))
		}
		b.girdi.degistir(0, b.girdi.imlec, yeni)
	case "ctrl+l":
		b.satirlar, b.kaydirma = nil, 0
	default:
		b.girdi.duzenle(ad)
	}
}

// kaydirmaTusu: iki bölmenin ortak kaydırma tuşları. Dönüş: yeni yer (alttan kaç satır yukarıda; ne
// kadar çıkılabildiğini çizim sınırlar) ve kaydırma tuşu muydu.
func kaydirmaTusu(ad string, simdi, sayfa int) (int, bool) {
	switch ad {
	case "sayfa-yukari", "shift+yukari":
		return simdi + sayfa, true
	case "sayfa-asagi", "shift+asagi":
		return max(0, simdi-sayfa), true
	case "ctrl+bas":
		return 1 << 20, true
	case "ctrl+son":
		return 0, true
	}
	return simdi, false
}
