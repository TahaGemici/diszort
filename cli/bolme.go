package main

import (
	"strings"
	"sync"
)

// Komut bölmesi, tek pencerede: tmux'un olmadığı yerde (Windows) komut konsolu sohbetin sağında, aynı
// pencerededir. Programa konsol.go'daki gibi bağlanır (konsolBag: yazılanlar, istem, sorular gelir;
// satırlar gider); satır düzenleme, geçmiş, Tab ve sorular Arayuz'ündür, ekrana TamEkran çizer. Ayrı
// pencerede açılan "diszort komut" da aynı anda bağlı olabilir.

type komutBolmesi struct {
	a        *Arayuz
	gidenler chan string // Enter'lanan satırlar ve cevaplar

	mu       sync.Mutex
	satirlar []string
	kaydirma int // alttan kaç satır yukarıda (0: en altta)
	gen      int // son çizimdeki genişlik
}

// cokluKonsol: birden çok konsola (penceredeki bölme ve soketten bağlananlar) aynı ileti.
type cokluKonsol []konsolBag

func (c cokluKonsol) yaz(metin string) {
	for _, k := range c {
		k.yaz(metin)
	}
}

func (c cokluKonsol) istem(s string) {
	for _, k := range c {
		k.istem(s)
	}
}

func (c cokluKonsol) sor(metin string, gizli bool) {
	for _, k := range c {
		k.sor(metin, gizli)
	}
}

func (c cokluKonsol) sorBitti() {
	for _, k := range c {
		k.sorBitti()
	}
}

func yeniKomutBolmesi(u *Uygulama) *komutBolmesi {
	b := &komutBolmesi{a: yeniArayuz(false), gidenler: make(chan string, 64), gen: 40}
	b.a.renk, b.a.tamRenk = u.ui.renk, u.ui.tamRenk
	b.a.cikis = b.ekle
	b.a.HemenCik = true
	b.a.Tamamla = konsolTamamlayicisi(u.tamamlaIc)
	b.a.Satir = b.gonder
	b.a.Tus = func(ad string) {
		if ad == "ctrl+c" || ad == "ctrl+d" {
			u.bitir(nil)
		}
	}
	// Satırlar soketten gelenler gibi olay döngüsünün dışından verilir (döngü kendini beklemesin).
	go func() {
		for s := range b.gidenler {
			u.ui.UzakSatir(s)
		}
	}()
	b.a.Yaz(b.a.Soluk("Yazdığın komut olarak gider (başına / gerekmez; mesajlar soldan). yardım: liste · " + bolmeGecisi() + " / ← ya da F6: bölme değiştir"))
	return b
}

func (b *komutBolmesi) gonder(s string) {
	select {
	case b.gidenler <- s:
	default:
		b.a.Yaz(b.a.Kirmizi("Program meşgul; komut gitmedi."))
	}
}

// ---------------------------------------------------------------- programdan gelenler (konsolBag)

func (b *komutBolmesi) yaz(metin string) { b.ekle(metin) }
func (b *komutBolmesi) istem(s string)   { b.a.Istem(s) }
func (b *komutBolmesi) sorBitti()        { b.a.SoruBitir() }
func (b *komutBolmesi) sor(metin string, gizli bool) {
	b.a.Sor(metin, gizli, b.gonder)
}

// ekle: alta satır(lar). Yukarı kaydırılmışken görünen yer kaymaz.
func (b *komutBolmesi) ekle(metin string) {
	b.mu.Lock()
	defer b.mu.Unlock()
	yeni := strings.Split(strings.TrimRight(metin, "\n"), "\n")
	b.satirlar = append(b.satirlar, yeni...)
	if len(b.satirlar) > 400 {
		b.satirlar = append([]string(nil), b.satirlar[len(b.satirlar)-300:]...)
	}
	if b.kaydirma > 0 {
		for _, s := range yeni {
			b.kaydirma += len(sar(s, b.gen, 2))
		}
	}
}

// ---------------------------------------------------------------- ekran ve tuşlar (olay döngüsünde)

// gorunen: son yazılanlardan w×h'lik görüntü (alttan yukarı dolar).
func (b *komutBolmesi) gorunen(w, h int) []string {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.gen = w
	var ters []string
	for i := len(b.satirlar) - 1; i >= 0 && len(ters) < h+b.kaydirma; i-- {
		l := sar(b.satirlar[i], w, 2)
		for j := len(l) - 1; j >= 0; j-- {
			ters = append(ters, l[j])
		}
	}
	b.kaydirma = min(b.kaydirma, max(0, len(ters)-h))
	satirlar := make([]string, h)
	for r := range h {
		if k := b.kaydirma + (h - 1 - r); k < len(ters) {
			satirlar[r] = ters[k]
		}
	}
	return satirlar
}

func (b *komutBolmesi) kaydir(n int) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.kaydirma = max(0, b.kaydirma+n)
}

func (b *komutBolmesi) yukarida() bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.kaydirma > 0
}

func (b *komutBolmesi) girdiSatiri(w int) (string, int) {
	b.a.mu.Lock()
	defer b.a.mu.Unlock()
	return b.a.girdiSatiri(w)
}

// tus: bölme seçiliyken basılan tuş (sayfa: bir seferde kaydırılacak satır).
func (b *komutBolmesi) tus(ad string, sayfa int) {
	switch ad {
	case "sayfa-yukari", "shift+yukari":
		b.kaydir(sayfa)
	case "sayfa-asagi", "shift+asagi":
		b.kaydir(-sayfa)
	case "ctrl+bas":
		b.kaydir(1 << 20)
	case "ctrl+son":
		b.kaydir(-1 << 20)
	case "ctrl+l":
		b.mu.Lock()
		b.satirlar, b.kaydirma = nil, 0
		b.mu.Unlock()
	case "esc":
		if b.yukarida() {
			b.kaydir(-1 << 20)
			return
		}
		b.a.tus(ad)
	case "enter":
		b.kaydir(-1 << 20)
		b.a.tus(ad)
	default:
		b.a.tus(ad)
	}
}
