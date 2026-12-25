// Package wasapi: Windows'un ses arayüzü (WASAPI), PulseAudio istemcisiyle (cli/pulse) aynı biçimde:
// ses motoru (cli/ses) ikisini de aynı kodla kullanır. Aygıtın adı Windows'taki kimliğidir
// ({0.0.0.00000000}.{…}), kullanıcıya açıklaması gösterilir.
//
// Çalma: aygıtın tamponunda hedef kadar ses tutulur (Kredi). Kayıt: her akışın kendi iş parçacığı vardır.
// "" ile açılan akışlar varsayılan aygıttadır: varsayılan değişince kapanır, motor yenisinde açar.
//
//go:build windows

package wasapi

/*
#cgo CFLAGS: -O2
#cgo LDFLAGS: -lole32
#include "wasapi.h"
*/
import "C"

import (
	"errors"
	"fmt"
	"os"
	"runtime"
	"sync"
	"sync/atomic"
	"unsafe"

	"golang.org/x/sys/windows"
)

// TumAkislar: KayitAc'ta: aygıtın sesi (bir uygulama akışı değil).
const TumAkislar = 0xffffffff

// Hata: WASAPI'nin hata kodu (HRESULT).
type Hata struct{ Kod uint32 }

var hataAdlari = map[uint32]string{
	0x80070005: "Windows izin vermiyor (mikrofon için: Ayarlar → Gizlilik ve güvenlik → Mikrofon → masaüstü uygulamalarının erişimi)",
	0x80070490: "böyle bir ses aygıtı yok ya da takılı değil",
	0x88890004: "ses aygıtı çıkarıldı ya da ayarı değişti",
	0x88890008: "ses aygıtı bu biçimi desteklemiyor",
	0x8889000a: "ses aygıtını başka bir program tek başına kullanıyor",
	0x8889000f: "ses aygıtı açılamadı (sürücüsü yanıt vermiyor)",
	0x88890010: "Windows Ses hizmeti çalışmıyor",
}

func (h *Hata) Error() string {
	if s := hataAdlari[h.Kod]; s != "" {
		return s
	}
	return fmt.Sprintf("%v (0x%08x)", windows.Errno(h.Kod), h.Kod)
}

var errKapali = errors.New("çalma akışı kapalı")

func hata(h C.HRESULT) error {
	if h >= 0 {
		return nil
	}
	return &Hata{uint32(h)}
}

// YokMu: açılmak istenen akış artık yok mu (Windows'ta uygulamalar tek akıştır: olmaz).
func YokMu(error) bool { return false }

// ---------------------------------------------------------------- bağlantı

// Olay: ses aygıtlarında bir değişiklik (varsayılan değişti, aygıt takıldı ya da çıkarıldı).
type Olay struct{}

// Baglanti: açık akışlar ve değişiklik bildirimleri.
type Baglanti struct {
	// OlayGeldi: kendi goroutine'inden çağrılır.
	OlayGeldi func(Olay)
	Kapandi   func(error)

	mu       sync.Mutex
	kapali   atomic.Bool
	calmalar map[*Calma]bool
	kayitlar map[*Kayit]bool
}

var baslatMu sync.Mutex

// Baglan: Windows Ses hizmeti çalışmıyorsa hata.
func Baglan() (*Baglanti, error) {
	baslatMu.Lock()
	defer baslatMu.Unlock()
	if err := hata(C.dz_baslat()); err != nil {
		return nil, err
	}
	return &Baglanti{calmalar: map[*Calma]bool{}, kayitlar: map[*Kayit]bool{}}, nil
}

// Dinle: değişiklikleri bildirmeye başla (OlayGeldi atandıktan sonra).
func (b *Baglanti) Dinle() {
	go func() {
		for !b.kapali.Load() {
			ne := C.dz_degisen_bekle(1000)
			if ne == 0 || b.kapali.Load() {
				continue
			}
			var kapanacak []interface{ Kapat() }
			b.mu.Lock()
			for c := range b.calmalar {
				if c.varsayilan && ne&C.DZ_CIKIS_DEGISTI != 0 {
					kapanacak = append(kapanacak, c)
				}
			}
			for k := range b.kayitlar {
				if k.varsayilan && ne&C.DZ_GIRIS_DEGISTI != 0 {
					kapanacak = append(kapanacak, k)
				}
			}
			b.mu.Unlock()
			for _, k := range kapanacak {
				k.Kapat()
			}
			if b.OlayGeldi != nil {
				b.OlayGeldi(Olay{})
			}
		}
	}()
}

func (b *Baglanti) Kapali() bool { return b.kapali.Load() }

func (b *Baglanti) Kapat() {
	if !b.kapali.CompareAndSwap(false, true) {
		return
	}
	var acik []interface{ Kapat() }
	b.mu.Lock()
	for c := range b.calmalar {
		acik = append(acik, c)
	}
	for k := range b.kayitlar {
		acik = append(acik, k)
	}
	b.mu.Unlock()
	for _, k := range acik {
		k.Kapat()
	}
	if b.Kapandi != nil {
		b.Kapandi(nil)
	}
}

// ---------------------------------------------------------------- aygıtlar

// Aygit: bir çıkış (hoparlör) ya da giriş (mikrofon; MonitorMu: bir hoparlörde çalanlar).
type Aygit struct {
	Ad        string // kimliği
	Aciklama  string // görünen adı
	MonitorMu bool
}

type SunucuBilgisi struct{ VarsayilanCikis, VarsayilanGiris string }

func metin(w *[C.DZ_AD]C.wchar_t) string {
	return windows.UTF16ToString((*[C.DZ_AD]uint16)(unsafe.Pointer(w))[:])
}

// kimlik: "" = varsayılan (NULL).
func kimlik(ad string) *C.wchar_t {
	if ad == "" {
		return nil
	}
	w, err := windows.UTF16PtrFromString(ad)
	if err != nil {
		w, _ = windows.UTF16PtrFromString("?")
	}
	return (*C.wchar_t)(unsafe.Pointer(w))
}

func (b *Baglanti) SunucuBilgisi() (s SunucuBilgisi, err error) {
	var a C.dz_aygit
	if C.dz_varsayilan(1, &a) >= 0 {
		s.VarsayilanCikis = metin(&a.kimlik)
	}
	if C.dz_varsayilan(0, &a) >= 0 {
		s.VarsayilanGiris = metin(&a.kimlik)
	}
	return s, nil
}

func aygitlar(cikis C.int) ([]Aygit, error) {
	l := make([]C.dz_aygit, 64)
	var h C.HRESULT
	n := C.dz_aygitlar(cikis, &l[0], C.int(len(l)), &h)
	if err := hata(h); err != nil {
		return nil, err
	}
	var liste []Aygit
	for i := range l[:n] {
		liste = append(liste, Aygit{Ad: metin(&l[i].kimlik), Aciklama: metin(&l[i].ad)})
	}
	return liste, nil
}

// Cikislar: hoparlörler.
func (b *Baglanti) Cikislar() ([]Aygit, error) { return aygitlar(1) }

// Girisler: mikrofonlar ve hoparlörlerde çalanlar.
func (b *Baglanti) Girisler() ([]Aygit, error) {
	liste, err := aygitlar(0)
	if err != nil {
		return nil, err
	}
	cikislar, err := aygitlar(1)
	for _, a := range cikislar {
		a.MonitorMu = true
		liste = append(liste, a)
	}
	return liste, err
}

// AygitAdi: kimliği verilen aygıtın görünen adı (takılı olmasa da); bilinmiyorsa kimliği.
func AygitAdi(ad string) string {
	baslatMu.Lock()
	h := C.dz_baslat()
	baslatMu.Unlock()
	var a C.dz_aygit
	if ad == "" || h < 0 || C.dz_aygit_bul(kimlik(ad), &a) < 0 {
		return ad
	}
	return metin(&a.ad)
}

// ---------------------------------------------------------------- çalma

// Calma: çalma akışı (float32, 48 kHz).
type Calma struct {
	b          *Baglanti
	varsayilan bool
	aygit      string
	kanal      int
	hedef      int // aygıtın tamponunda tutulacak ses (çerçeve)
	Bosalma    atomic.Int64
	kapali     atomic.Bool
	Bitti      chan struct{}

	mu      sync.Mutex
	c       *C.dz_calma
	yazildi bool
}

// CalmaAc: çalma akışı aç. aygit "": varsayılan. hedefMs: tamponda tutulacak ses.
func (b *Baglanti) CalmaAc(aygit string, kanal, hedefMs int) (*Calma, error) {
	a := &Calma{b: b, varsayilan: aygit == "", kanal: kanal, yazildi: true, Bitti: make(chan struct{})}
	var bilgi C.dz_aygit
	var tampon C.UINT32
	if err := hata(C.dz_calma_ac(kimlik(aygit), C.int(kanal), C.int(max(300, 2*hedefMs)), &a.c, &bilgi, &tampon)); err != nil {
		return nil, err
	}
	a.aygit = metin(&bilgi.kimlik)
	a.hedef = min(48*hedefMs, int(tampon)-480)
	if err := hata(C.dz_calma_basla(a.c, C.UINT32(a.hedef))); err != nil {
		C.dz_calma_kapat(a.c)
		return nil, err
	}
	b.mu.Lock()
	b.calmalar[a] = true
	b.mu.Unlock()
	return a, nil
}

// Aygit: çaldığı çıkışın kimliği.
func (a *Calma) Aygit() string { return a.aygit }

// dolu: tamponda çalınmayı bekleyen ses (a.mu altında). Tamponun boş bulunması bir boşalmadır.
func (a *Calma) dolu() (int, error) {
	if a.c == nil {
		return 0, errKapali
	}
	var n C.UINT32
	if err := hata(C.dz_calma_dolu(a.c, &n)); err != nil {
		return 0, err
	}
	if n == 0 && a.yazildi {
		a.yazildi = false
		a.Bosalma.Add(1)
	}
	return int(n), nil
}

// Kredi: hedefe kadar yazılabilecek ses (çerçeve).
func (a *Calma) Kredi() int {
	a.mu.Lock()
	n, err := a.dolu()
	a.mu.Unlock()
	if err != nil {
		a.Kapat() // aygıt çıkarıldı, ses hizmeti durdu…
		return 0
	}
	return max(0, a.hedef-n)
}

// HedefCerceve: çalınmayı bekleyen ses (çerçeve).
func (a *Calma) HedefCerceve() int { return a.hedef }

// Yaz: araya geçmiş (interleaved) örnekler; en çok Kredi kadar.
func (a *Calma) Yaz(ornek []float32) error {
	if len(ornek) < a.kanal {
		return nil
	}
	a.mu.Lock()
	_, err := a.dolu() // ses hazırlanırken boşalmış olabilir
	if err == nil {
		err = hata(C.dz_calma_yaz(a.c, (*C.float)(unsafe.Pointer(&ornek[0])), C.UINT32(len(ornek)/a.kanal)))
		a.yazildi = true
	}
	a.mu.Unlock()
	if err != nil {
		a.Kapat()
	}
	return err
}

func (a *Calma) Kapali() bool { return a.kapali.Load() }

func (a *Calma) Kapat() {
	if !a.kapali.CompareAndSwap(false, true) {
		return
	}
	close(a.Bitti)
	a.b.mu.Lock()
	delete(a.b.calmalar, a)
	a.b.mu.Unlock()
	a.mu.Lock()
	defer a.mu.Unlock()
	C.dz_calma_kapat(a.c)
	a.c = nil
}

// ---------------------------------------------------------------- kayıt

// Kayit: kayıt akışı.
type Kayit struct {
	b          *Baglanti
	varsayilan bool
	Aygit      string // açıldığı aygıtın kimliği
	kapali     atomic.Bool
	Bitti      chan struct{}

	mu sync.Mutex
	k  *C.dz_kayit
}

// KayitAc: kayıt akışı aç. aygit "": varsayılan mikrofon; bir hoparlörün kimliğiyse orada çalanlar. akis
// TumAkislar değilse aygit yok sayılır: Diszort dışındaki bütün uygulamaların sesi. veri: akışın kendi iş
// parçacığında; dilimi sonraki çağrıda yeniden kullanılır.
func (b *Baglanti) KayitAc(aygit string, kanal int, akis uint32, veri func([]float32)) (*Kayit, error) {
	a := &Kayit{b: b, varsayilan: aygit == "" && akis == TumAkislar, Bitti: make(chan struct{})}
	if akis != TumAkislar {
		h := C.dz_kayit_uygulamalar(C.DWORD(os.Getpid()), C.int(kanal), &a.k)
		if err := hata(h); err != nil {
			if surum := windows.RtlGetVersion(); surum.BuildNumber < 19041 || uint32(h) == 0x80070002 {
				return nil, errors.New("uygulamaların sesi Windows 10 2004 ve sonrasında paylaşılabilir")
			}
			return nil, err
		}
	} else {
		var bilgi C.dz_aygit
		if err := hata(C.dz_kayit_ac(kimlik(aygit), C.int(kanal), &a.k, &bilgi)); err != nil {
			return nil, err
		}
		a.Aygit = metin(&bilgi.kimlik)
	}
	b.mu.Lock()
	b.kayitlar[a] = true
	b.mu.Unlock()
	go a.oku(kanal, veri)
	return a, nil
}

func (a *Kayit) oku(kanal int, veri func([]float32)) {
	runtime.LockOSThread() // bırakılmaz: önceliği verilen iş parçacığı akışla birlikte biter
	C.dz_kayit_oncelik()
	ornek := make([]float32, 4800*kanal)
	for {
		n := int(C.dz_kayit_bekle(a.k))
		if n <= 0 || a.kapali.Load() {
			break // kapatıldı ya da aygıt gitti
		}
		if n = min(n, 48000); n*kanal > len(ornek) {
			ornek = make([]float32, n*kanal)
		}
		if n = int(C.dz_kayit_oku(a.k, (*C.float)(unsafe.Pointer(&ornek[0])), C.int(n))); n < 0 {
			break
		}
		veri(ornek[:n*kanal])
	}
	a.mu.Lock()
	C.dz_kayit_kapat(a.k)
	a.k = nil
	a.mu.Unlock()
	a.Kapat()
}

func (a *Kayit) Kapali() bool { return a.kapali.Load() }

func (a *Kayit) Kapat() {
	if !a.kapali.CompareAndSwap(false, true) {
		return
	}
	close(a.Bitti)
	a.b.mu.Lock()
	delete(a.b.kayitlar, a)
	a.b.mu.Unlock()
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.k != nil {
		C.dz_kayit_dur(a.k)
	}
}
