//go:build linux

package main

import (
	"encoding/binary"
	"errors"
	"io"
	"math"
	"sync"
	"time"
)

const (
	ornekHizi = 48000
	cerceve   = 2 * 4 // bayt: iki kanal, float32
	// Bir kerede yazılan: 4096 bayt boruya bölünmeden girer, okuyan da hep tam parça alır.
	parcaCercevesi = 4096 / cerceve
	parcaSuresi    = time.Second * parcaCercevesi / ornekHizi
)

func cerceveSayisi(ms int) int { return ornekHizi * ms / 1000 }

// kaynak: kaydedilen bir uygulama.
type kaynak struct {
	no       uint32
	bitti    bool
	okunuyor bool
	ornek    []float32 // daha yazılmayanlar
}

// karisim: uygulamaların toplamı.
type karisim struct {
	mu        sync.Mutex
	kaynaklar map[uint32]*kaynak // kayıt kanalına göre
}

// sesiYaz: bilgisayarın sesini yazar (48 kHz, stereo, float32): uygulamaların çaldıkları, Diszort'unkiler hariç; yoksa
// kanaldakiler kendi sesini geri duyardı (Chromium'un kendi yakalaması Linux'ta ayıramıyor). Yazılamayınca biter.
func sesiYaz(cikis io.Writer) error {
	k := &karisim{kaynaklar: map[uint32]*kaynak{}}
	p, err := pulseBaglan(k.geldi)
	if err != nil {
		return err
	}
	if err := k.esitle(p); err != nil {
		return err
	}
	tik := time.NewTicker(parcaSuresi / 2)
	parca := make([]float32, 2*parcaCercevesi)
	var bayt []byte
	for siradaki := time.Now(); ; {
		select {
		case <-p.kapandi:
			return errors.New(sesSunucusuKapali)
		case <-p.degisti:
			if err := k.esitle(p); err != nil {
				return err
			}
		case <-tik.C:
		}
		if time.Since(siradaki) > 200*time.Millisecond { // bilgisayar uyudu ya da çok takıldı: kaçan yazılmaz
			siradaki = time.Now()
		}
		for ; !time.Now().Before(siradaki); siradaki = siradaki.Add(parcaSuresi) {
			k.al(parca)
			bayt, _ = binary.Append(bayt[:0], binary.LittleEndian, parca)
			if _, err := cikis.Write(bayt); err != nil {
				return err
			}
		}
	}
}

// esitle: kaydedilenleri çalanlarla eşitle: Diszort'un ve bilgisayarın varsayılan çıkışındaki öbür uygulamalar.
func (k *karisim) esitle(p *pulse) error {
	calanlar, err := p.calanlar()
	if err != nil {
		return err
	}
	varsayilan, err := p.varsayilanCikis()
	if err != nil {
		return err
	}
	bizim := func(c calan) bool { return c.uygulama == "Diszort" }
	cikislar := map[uint32]bool{varsayilan: true}
	for _, c := range calanlar {
		if bizim(c) {
			// Diszort'un sesi de bir programdan geçiyorsa varsayılan çıkışta çalan odur: içinde kanaldakiler de var.
			if c.cikis != varsayilan && p.sanal(c.cikis) {
				delete(cikislar, varsayilan)
			}
			cikislar[c.cikis] = true
		}
	}
	istenen := map[uint32]bool{}
	for _, c := range calanlar {
		istenen[c.no] = cikislar[c.cikis] && !bizim(c)
	}
	k.mu.Lock()
	var birakilacak []uint32
	for kanal, x := range k.kaynaklar {
		if istenen[x.no] && !x.bitti {
			delete(istenen, x.no) // zaten kaydediliyor
			continue
		}
		birakilacak = append(birakilacak, kanal)
		delete(k.kaynaklar, kanal)
	}
	k.mu.Unlock()
	for _, kanal := range birakilacak {
		p.kaydiBirak(kanal)
	}
	for no, iste := range istenen {
		if !iste {
			continue
		}
		if kanal, err := p.kaydet(no); err == nil { // yoksa bu arada susmuştur
			k.mu.Lock()
			k.kaynaklar[kanal] = &kaynak{no: no}
			k.mu.Unlock()
		}
	}
	return nil
}

// geldi: kaydedilen ses (veri boşsa: kayıt bitti).
func (k *karisim) geldi(kanal uint32, veri []byte) {
	k.mu.Lock()
	defer k.mu.Unlock()
	x := k.kaynaklar[kanal]
	if x == nil {
		return
	}
	x.bitti = len(veri) == 0
	yeni := make([]float32, len(veri)/4)
	binary.Decode(veri, binary.LittleEndian, yeni)
	x.ornek = append(x.ornek, yeni...)
}

// al: sıradaki parça, uygulamaların toplamı.
func (k *karisim) al(parca []float32) {
	clear(parca)
	k.mu.Lock()
	defer k.mu.Unlock()
	for _, x := range k.kaynaklar {
		// Ses parça parça gelir: 30 ms birikince okunmaya başlar, yetmeyince yeniden birikmesi beklenir.
		if !x.okunuyor && len(x.ornek) < 2*cerceveSayisi(30) {
			continue
		}
		// Saatler tam aynı hızda değil: 120 ms birikince 40 ms'ye inilir.
		if len(x.ornek) > 2*cerceveSayisi(120) {
			x.ornek = x.ornek[len(x.ornek)-2*cerceveSayisi(40):]
		}
		n := min(len(x.ornek), len(parca))
		for i, o := range x.ornek[:n] {
			parca[i] += o
		}
		x.ornek = x.ornek[n:]
		x.okunuyor = n == len(parca)
	}
	for i, o := range parca {
		if o > 0.98 || o < -0.98 { // toplam taştı: cızırdamasın
			parca[i] = float32(math.Tanh(float64(o)))
		}
	}
}
