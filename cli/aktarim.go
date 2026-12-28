package main

import (
	"cmp"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
	"unicode/utf8"

	"github.com/pion/webrtc/v4"
)

// Dosya aktarımı. Veri kanalının protokolü (alan açar): alan → {istek: id, baslangic}; gönderen →
// {tamam, boyut} ya da {hata: 'yok' | 'iptal' | 'okunamadi'}, sonra ikili parçalar ve {bitti}. Alan diske
// yazdıkça {onay: bayt} der; gönderen, alanın yazdığından en fazla pencere kadar ileri gider.

const (
	parca       = 64 * 1024
	okumaBoyu   = 1024 * 1024
	tamponUst   = 4 * 1024 * 1024
	pencere     = 32 * 1024 * 1024
	onayAraligi = 4 * 1024 * 1024
)

// yanitSuresi: paylaşana bağlanıp ilk yanıtı almak için en çok bu kadar beklenir (denemeler kısaltır).
var yanitSuresi = 25 * time.Second

func kanalaYaz(dc *webrtc.DataChannel, v any) {
	if dc.ReadyState() == webrtc.DataChannelStateOpen {
		b, _ := json.Marshal(v)
		dc.SendText(string(b))
	}
}

// ---------------------------------------------------------------- gönderen

type gidenAktarim struct {
	*PaylasilanDosya
	bag       *dosyaBagi
	kanal     *webrtc.DataChannel
	onaylanan atomic.Int64 // karşının diske yazdığı
	bitti     atomic.Bool
	uyandir   chan struct{}
}

func (akt *gidenAktarim) uyan() {
	select {
	case akt.uyandir <- struct{}{}:
	default:
	}
}

// gidenKanal: OnDataChannel'ın içinde çağrılır (olay döngüsünde değil): mesaj işleyicisi o dönmeden
// kurulmazsa kanal açılır açılmaz gelen istek sessizce atılır, isteyen boşuna bekler.
func (u *Uygulama) gidenKanal(bag *dosyaBagi, dc *webrtc.DataChannel) {
	var suren atomic.Pointer[gidenAktarim] // olay döngüsünde kurulur, veri kanalının goroutine'inde okunur
	dc.OnMessage(func(m webrtc.DataChannelMessage) {
		var v struct {
			Istek     string  `json:"istek"`
			Baslangic float64 `json:"baslangic"`
			Onay      float64 `json:"onay"`
		}
		if !m.IsString || json.Unmarshal(m.Data, &v) != nil {
			return
		}
		if v.Istek != "" {
			u.calistir(func() {
				if suren.Load() == nil {
					suren.Store(u.gonderimBaslat(bag, dc, v.Istek, int64(v.Baslangic)))
				}
			})
		} else if akt := suren.Load(); akt != nil {
			akt.onaylanan.Store(max(akt.onaylanan.Load(), int64(v.Onay)))
			akt.uyan()
			if akt.onaylanan.Load() >= akt.Boyut {
				u.calistir(func() { u.gonderimBitti(akt, "") })
			}
		}
	})
	dc.OnClose(func() {
		u.calistir(func() {
			if akt := suren.Load(); akt != nil {
				u.gonderimBitti(akt, "yarıda kaldı")
			}
		})
	})
}

func (u *Uygulama) gonderimBaslat(bag *dosyaBagi, dc *webrtc.DataChannel, id string, bas int64) *gidenAktarim {
	p := u.dosyalar.paylasimlarim[id]
	if p == nil {
		reddet(dc, "yok")
		return nil
	}
	akt := &gidenAktarim{PaylasilanDosya: p, bag: bag, kanal: dc, uyandir: make(chan struct{}, 1)}
	akt.onaylanan.Store(min(p.Boyut, max(0, bas)))
	u.dosyalar.gonderimler[akt] = true
	go func() {
		if err := akt.gonder(); err != nil {
			reddet(dc, "okunamadi")
			u.calistir(func() { u.gonderimBitti(akt, "dosya okunamadı: "+err.Error()) })
		}
	}()
	return akt
}

// reddet: nedenini yaz, kanalı kapat (yazılan gitsin diye biraz sonra).
func reddet(dc *webrtc.DataChannel, hata string) {
	kanalaYaz(dc, map[string]string{"hata": hata})
	time.AfterFunc(300*time.Millisecond, func() { dc.Close() })
}

// gonder: dosyayı parça parça gönder (kendi goroutine'inde). Hata: dosya okunamadı.
func (akt *gidenAktarim) gonder() error {
	f, err := os.Open(akt.Yol)
	if err != nil {
		return err
	}
	defer f.Close()
	dc := akt.kanal
	dc.SetBufferedAmountLowThreshold(tamponUst / 4)
	dc.OnBufferedAmountLow(akt.uyan)
	kanalaYaz(dc, map[string]any{"tamam": true, "boyut": akt.Boyut})
	blok := make([]byte, okumaBoyu)
	for bas := akt.onaylanan.Load(); bas < akt.Boyut; {
		if akt.bitti.Load() || dc.ReadyState() != webrtc.DataChannelStateOpen {
			return nil
		}
		if dc.BufferedAmount() > tamponUst || bas-akt.onaylanan.Load() > pencere {
			select {
			case <-akt.uyandir:
			case <-time.After(time.Second):
			}
			continue
		}
		b := blok[:min(okumaBoyu, akt.Boyut-bas)]
		if n, err := f.ReadAt(b, bas); n < len(b) {
			return err // bu arada kısalmış da olabilir
		}
		for p := range slices.Chunk(b, parca) {
			if dc.Send(p) != nil {
				return nil
			}
		}
		bas += int64(len(b))
	}
	kanalaYaz(dc, map[string]bool{"bitti": true})
	return nil
}

func (u *Uygulama) gonderimBitti(akt *gidenAktarim, hata string) {
	if akt.bitti.Swap(true) {
		return
	}
	delete(u.dosyalar.gonderimler, akt)
	akt.uyan()
	if akt.onaylanan.Load() >= akt.Boyut {
		u.durum(fmt.Sprintf("%s → %s gönderildi.", akt.Ad, akt.bag.ad), false)
	} else {
		u.gunluk(fmt.Sprintf("gönderim %s → %s: %s", akt.Ad, akt.bag.ad, hata))
	}
}

// gonderimleriDurdur: dosyanın süren gönderimleri. Dönüş: kaç taneydi.
func (u *Uygulama) gonderimleriDurdur(id string) (n int) {
	for akt := range u.dosyalar.gonderimler {
		if akt.ID == id {
			reddet(akt.kanal, "iptal")
			u.gonderimBitti(akt, "iptal edildi")
			n++
		}
	}
	return n
}

// ---------------------------------------------------------------- indiren

type gelenAktarim struct {
	*dosyaKaydi
	hedef     string // inerken sonunda ".part" var
	durum     string // "bağlanıyor", "iniyor", "bekliyor"
	bitti     bool
	bag       *dosyaBagi
	zaman     *time.Timer // yanıtın ya da yeniden denemenin süresi
	deneme    int         // art arda kaçıncı kopma (arada veri geldiyse baştan sayılır)
	bekleme   int         // paylaşanın dönmesi kaç kez beklendi (o da)
	sonKopma  int64       // önceki kopmada alınan bayt
	baslangic time.Time   // hız: bu andan ve hizBaz'dan beri
	hizBaz    int64
	alinan    atomic.Int64

	mu        sync.Mutex // veri kanalının goroutine'iyle ortak olanlar
	f         *os.File   // nil: bitti
	kanal     *webrtc.DataChannel
	onaylanan int64
}

// bosAd: klasörde var olmayan bir yol (ad.uzantı, ad (1).uzantı, …); inerken kullanılacak ".part"lı
// hali de yoktur. Dosya sistemine sığmayan ad (çoğunda 255 bayt; şifreli ev klasöründe 143) kısalır,
// uzantısı kalır.
func bosAd(klasor, ad string) (string, error) {
	ad = temizAd(ad, windowsMu)
	uz := filepath.Ext(ad)
	if len(uz) > 32 {
		uz = "" // uzantı değil, noktalı uzun bir ad
	}
	kok := strings.TrimSuffix(ad, uz)
	enUzun := 255
	for i := 0; i < 10000; i++ {
		ek := uz
		if i > 0 {
			ek = fmt.Sprintf(" (%d)%s", i, uz)
		}
		yol := filepath.Join(klasor, baytaKisalt(kok, enUzun-len(ek+".part"))+ek)
		_, err := os.Lstat(yol)
		if errors.Is(err, os.ErrNotExist) {
			_, err = os.Lstat(yol + ".part")
		}
		switch {
		case errors.Is(err, os.ErrNotExist):
			return yol, nil
		case errors.Is(err, syscall.ENAMETOOLONG) && enUzun > 143:
			enUzun = 143
			i--
		case err != nil:
			return "", err
		}
	}
	return "", errors.New("klasörde boş ad bulunamadı: " + ad)
}

// baytaKisalt: s'nin en çok n baytlık başı (harf ortasından kesilmez).
func baytaKisalt(s string, n int) string {
	if len(s) <= n {
		return s
	}
	for n > 0 && !utf8.RuneStart(s[n]) {
		n--
	}
	return s[:n]
}

func (u *Uygulama) dosyaIndir(k *dosyaKaydi) {
	d := &u.dosyalar
	switch {
	case d.indirmeler[k.ID] != nil:
		u.durum(k.Ad+" zaten indiriliyor.", false)
		return
	case d.paylasimlarim[k.ID] != nil:
		u.durum(k.Ad+" senin paylaştığın dosya.", false)
		return
	case !u.bagliMi():
		return
	case !d.sunulanlar[k.ID]:
		u.durum(k.sahip+" şu an bu dosyayı sunmuyor (programı ya da sayfası kapalı).", true)
		return
	}
	hedef, err := bosAd(indirmeKlasoru(), k.Ad)
	var f *os.File
	if err == nil {
		f, err = os.OpenFile(hedef+".part", os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o644)
	}
	if err != nil {
		u.durum("Dosya yazılamıyor: "+err.Error(), true)
		return
	}
	akt := &gelenAktarim{dosyaKaydi: k, hedef: hedef, f: f}
	d.indirmeler[k.ID] = akt
	u.durum(fmt.Sprintf("İndiriliyor: %s (%s) ← %s", k.Ad, boyutYaz(k.Boyut), k.sahip), false)
	u.indirmeKanaliAc(akt)
}

func (u *Uygulama) indirmeKanaliAc(akt *gelenAktarim) {
	bag, yeni := u.aliciBagi(akt.sahip)
	if bag == nil {
		u.indirmeBitti(akt, "Bağlantı kurulamadı.")
		return
	}
	dc, err := bag.pc.CreateDataChannel("dosya", nil)
	if err != nil {
		if yeni {
			u.bagKapat(bag, "", false)
		}
		u.indirmeBitti(akt, "Bağlantı kurulamadı.")
		return
	}
	akt.bag, akt.durum = bag, "bağlanıyor"
	akt.mu.Lock()
	akt.kanal = dc
	akt.mu.Unlock()
	dc.OnMessage(func(m webrtc.DataChannelMessage) { u.indirmeMesaji(akt, dc, m) })
	dc.OnClose(func() {
		u.calistir(func() {
			if akt.kanal == dc {
				u.aktarimKoptu(akt, "Bağlantı koptu")
			}
		})
	})
	dc.OnOpen(func() { // en son: bağlantı önceki indirmeden duruyorsa hemen çağrılır
		kanalaYaz(dc, map[string]any{"istek": akt.ID, "baslangic": akt.alinan.Load()})
	})
	// Kanal açılmazsa ya da açılır da paylaşan yanıt vermezse (programı donmuş) yeniden istenir.
	akt.zaman = u.sonra(yanitSuresi, func() {
		if akt.kanal != dc || akt.durum != "bağlanıyor" {
			return
		}
		if bag.pc.ConnectionState() != webrtc.PeerConnectionStateConnected {
			u.bagKapat(bag, akt.sahip+" ile bağlantı kurulamadı", false)
		} else {
			u.aktarimKoptu(akt, akt.sahip+" yanıt vermedi")
		}
	})
	if yeni {
		u.dosyaTeklifiVer(bag)
	}
}

// indirmeMesaji: veri kanalının goroutine'inde (parçalar doğrudan diske yazılır).
func (u *Uygulama) indirmeMesaji(akt *gelenAktarim, dc *webrtc.DataChannel, m webrtc.DataChannelMessage) {
	if !m.IsString {
		if err := akt.yaz(dc, m.Data); err != nil {
			u.calistir(func() { u.indirmeBitti(akt, err.Error()) })
		}
		return
	}
	var v struct {
		Hata  string  `json:"hata"`
		Tamam bool    `json:"tamam"`
		Boyut float64 `json:"boyut"`
		Bitti bool    `json:"bitti"`
	}
	if json.Unmarshal(m.Data, &v) != nil {
		return
	}
	u.calistir(func() {
		switch {
		case akt.kanal != dc:
		case v.Hata != "":
			neden := map[string]string{"yok": akt.sahip + " artık bu dosyayı sunmuyor.", "iptal": akt.sahip + " gönderimi durdurdu."}[v.Hata]
			u.indirmeBitti(akt, cmp.Or(neden, "Paylaşan dosyayı okuyamadı."))
		case v.Tamam && int64(v.Boyut) != akt.Boyut:
			u.indirmeBitti(akt, "Dosya değişmiş (boyutu farklı).")
		case v.Tamam:
			akt.durum, akt.baslangic, akt.hizBaz = "iniyor", time.Now(), akt.alinan.Load()
		case v.Bitti && akt.alinan.Load() != akt.Boyut:
			u.indirmeBitti(akt, "Dosya eksik geldi.")
		case v.Bitti:
			u.indirmeyiTamamla(akt)
		}
	})
}

// yaz: gelen parça diske; arada bir ne kadarının yazıldığı bildirilir.
func (akt *gelenAktarim) yaz(dc *webrtc.DataChannel, veri []byte) error {
	akt.mu.Lock()
	defer akt.mu.Unlock()
	if akt.kanal != dc {
		return nil // bitti ya da kaldığı yerden yeniden istendi
	}
	alinan := akt.alinan.Load()
	if alinan+int64(len(veri)) > akt.Boyut {
		return errors.New("Beklenenden fazla veri geldi.")
	}
	if _, err := akt.f.WriteAt(veri, alinan); err != nil {
		return fmt.Errorf("Diske yazılamadı: %w", err)
	}
	alinan = akt.alinan.Add(int64(len(veri)))
	if alinan-akt.onaylanan >= onayAraligi || alinan == akt.Boyut {
		akt.onaylanan = alinan
		kanalaYaz(dc, map[string]int64{"onay": alinan})
	}
	return nil
}

// kanaliBirak: bu kanaldan artık veri alınmaz. Son onay gitsin diye biraz sonra kapanır.
func (akt *gelenAktarim) kanaliBirak() {
	akt.mu.Lock()
	dc := akt.kanal
	akt.kanal = nil
	akt.mu.Unlock()
	akt.bag = nil
	if akt.zaman != nil {
		akt.zaman.Stop()
	}
	if dc != nil {
		time.AfterFunc(200*time.Millisecond, func() { dc.Close() })
	}
}

// aktarimKoptu: kanal ya da bağlantı koptu: paylaşan hâlâ sunuyorsa kaldığı yerden yeniden istenir.
func (u *Uygulama) aktarimKoptu(akt *gelenAktarim, neden string) {
	akt.kanaliBirak()
	if n := akt.alinan.Load(); n > akt.sonKopma {
		akt.sonKopma, akt.deneme, akt.bekleme = n, 0, 0
	}
	akt.deneme++
	if akt.deneme > 6 {
		u.indirmeBitti(akt, neden)
		return
	}
	akt.durum = "bekliyor"
	akt.zaman = u.sonra(time.Duration(akt.deneme)*time.Second, func() { u.yenidenIste(akt) })
}

func (u *Uygulama) yenidenIste(akt *gelenAktarim) {
	switch {
	case akt.bitti:
	case u.bagli && u.dosyalar.sunulanlar[akt.ID]:
		u.indirmeKanaliAc(akt)
	case akt.bekleme == 40:
		u.indirmeBitti(akt, akt.sahip+" geri gelmedi; aktarım durdu.")
	default:
		if u.bagli {
			akt.bekleme++ // benim bağlantım koptuysa paylaşan bekletmiş sayılmaz
		}
		akt.zaman = u.sonra(3*time.Second, func() { u.yenidenIste(akt) })
	}
}

// indirmeKapat: aktarım biter. Dönüş: inen dosya (nil: daha önce bitmiş).
func (u *Uygulama) indirmeKapat(akt *gelenAktarim) *os.File {
	akt.kanaliBirak()
	akt.bitti = true
	delete(u.dosyalar.indirmeler, akt.ID)
	f := akt.f
	akt.f = nil
	return f
}

func (u *Uygulama) indirmeyiTamamla(akt *gelenAktarim) {
	err := u.indirmeKapat(akt).Close()
	if err == nil {
		if _, e := os.Lstat(akt.hedef); !errors.Is(e, os.ErrNotExist) {
			// İnerken bu adda başka bir dosya belirdi: üstüne yazılmaz.
			if y, e := bosAd(filepath.Dir(akt.hedef), akt.Ad); e == nil {
				err = adDegistir(akt.hedef+".part", y+".part")
				akt.hedef = y
			}
		}
	}
	if err == nil {
		err = adDegistir(akt.hedef+".part", akt.hedef)
	}
	if err != nil {
		u.durum(akt.Ad+": kaydedilemedi: "+err.Error(), true)
		return
	}
	indirilenIsareti(akt.hedef)
	u.ui.Yaz(u.ui.Yesil(tamamIsareti+" İndirildi: ") + akt.hedef + u.ui.Soluk(akt.hiz()))
}

// indirmeBitti: yarıda kaldı (hata ""): kullanıcı durdurdu); inen silinir.
func (u *Uygulama) indirmeBitti(akt *gelenAktarim, hata string) {
	f := u.indirmeKapat(akt)
	if f == nil {
		return
	}
	f.Close()
	os.Remove(akt.hedef + ".part")
	if hata != "" {
		u.durum(akt.Ad+": "+hata, true)
	}
}

// hiz: " · 12 MB/sn" (ilk yarım saniyede boş).
func (akt *gelenAktarim) hiz() string {
	inen, sure := akt.alinan.Load()-akt.hizBaz, time.Since(akt.baslangic).Seconds()
	if inen <= 0 || sure < 0.5 {
		return ""
	}
	return " · " + boyutYaz(int64(float64(inen)/sure)) + "/sn"
}

// ---------------------------------------------------------------- gösterme

// aktarimOzeti: durum çubuğunda.
func (u *Uygulama) aktarimOzeti() string {
	var p []string
	for _, akt := range u.dosyalar.indirmeler {
		durum := akt.durum
		if durum == "iniyor" {
			durum = fmt.Sprintf("%%%d", akt.alinan.Load()*100/akt.Boyut)
		}
		p = append(p, fmt.Sprintf("↓%s %s", kisalt(akt.Ad, 16), durum))
	}
	for akt := range u.dosyalar.gonderimler {
		p = append(p, fmt.Sprintf("↑%s→%s %%%d", kisalt(akt.Ad, 12), akt.bag.ad, akt.onaylanan.Load()*100/akt.Boyut))
	}
	slices.Sort(p)
	if len(p) > 3 {
		p = append(p[:3], fmt.Sprintf("+%d", len(p)-3))
	}
	return strings.Join(p, " ")
}

// aktarimlariYaz: /aktarımlar.
func (u *Uygulama) aktarimlariYaz() {
	d := &u.dosyalar
	if len(d.indirmeler)+len(d.gonderimler) == 0 {
		u.ui.Yaz("Süren aktarım yok.")
	}
	for _, akt := range d.indirmeler {
		u.ui.Yaz(fmt.Sprintf("  ↓ [%d] %s ← %s · %s / %s%s · %s", akt.no, akt.Ad, akt.sahip, boyutYaz(akt.alinan.Load()), boyutYaz(akt.Boyut), akt.hiz(), akt.durum))
	}
	for akt := range d.gonderimler {
		u.ui.Yaz(fmt.Sprintf("  ↑ %s → %s · %s / %s", akt.Ad, akt.bag.ad, boyutYaz(akt.onaylanan.Load()), boyutYaz(akt.Boyut)))
	}
	if len(d.paylasimlarim) > 0 {
		var adlar []string
		for _, p := range u.paylasimListesi() {
			adlar = append(adlar, p.Ad)
		}
		u.ui.Yaz(u.ui.Soluk("  sunduğun dosyalar: " + strings.Join(adlar, ", ")))
	}
}

// aktarimIptal: süren indirmeyi ya da gönderimleri durdur.
func (u *Uygulama) aktarimIptal(k *dosyaKaydi) {
	if akt := u.dosyalar.indirmeler[k.ID]; akt != nil {
		u.indirmeBitti(akt, "")
		u.durum(k.Ad+" indirmesi durduruldu.", false)
	} else if u.gonderimleriDurdur(k.ID) == 0 {
		u.durum(k.Ad+" için süren aktarım yok.", true)
	}
}
