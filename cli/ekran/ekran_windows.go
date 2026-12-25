package ekran

/*
#cgo windows LDFLAGS: -lgdi32 -luser32
#include "yakala_windows.h"
*/
import "C"

import (
	"errors"
	"fmt"
	"runtime"
	"strings"
	"sync/atomic"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

// Windows'ta ekran yakalama (yakala_windows.c): DXGI, olmazsa GDI.

// Oturum: masaüstünün türü.
func Oturum() string { return "windows" }

// isParcacigi: verilen işleri hep aynı iş parçacığında yapar.
type isParcacigi chan func()

func yeniIsParcacigi() isParcacigi {
	p := make(isParcacigi)
	go func() {
		runtime.LockOSThread() // bırakılmaz: ayarları (DPI) değişen iş parçacığı işle birlikte biter
		C.dz_dpi()
		for f := range p {
			f()
		}
	}()
	return p
}

func (p isParcacigi) yap(f func()) {
	bitti := make(chan struct{})
	p <- func() {
		defer close(bitti)
		f()
	}
	<-bitti
}

// wMonitor: Windows'un verdiği adıyla (\\.\DISPLAY1) bir monitör.
type wMonitor struct {
	Monitor
	aygit string
}

func (p isParcacigi) monitorler() (liste []wMonitor) {
	l := make([]C.dz_monitor, 32)
	p.yap(func() { l = l[:C.dz_monitorler(&l[0], C.int(len(l)))] })
	for i := range l {
		m := &l[i]
		aygit := windows.UTF16ToString((*[32]uint16)(unsafe.Pointer(&m.aygit))[:])
		ad := strings.TrimSpace(windows.UTF16ToString((*[64]uint16)(unsafe.Pointer(&m.ad))[:]))
		if ad == "" {
			ad = "Ekran " + strings.TrimPrefix(aygit, `\\.\DISPLAY`)
		}
		liste = append(liste, wMonitor{Monitor{No: i + 1, Ad: ad, X: int(m.x), Y: int(m.y), G: int(m.g), Y_: int(m.yuk), Birincil: m.birincil != 0}, aygit})
	}
	return liste
}

// Monitorler: paylaşılabilecek monitörler.
func Monitorler() ([]Monitor, error) {
	p := yeniIsParcacigi()
	defer close(p)
	var liste []Monitor
	for _, m := range p.monitorler() {
		liste = append(liste, m.Monitor)
	}
	if len(liste) == 0 {
		return nil, errors.New("monitör bulunamadı")
	}
	return liste, nil
}

type windowsEkrani struct {
	p    isParcacigi
	e    *C.dz_ekran
	m    string // monitörün adı
	son  time.Time
	dxgi atomic.Bool
	g, y atomic.Int64
}

func kaynakAc(s Secim) (kaynak, string, error) {
	p := yeniIsParcacigi()
	w := &windowsEkrani{p: p, m: "Bütün ekran", son: time.Now()}
	var aygit *C.wchar_t
	if s.Monitor >= 0 {
		var l []Monitor
		wl := p.monitorler()
		for _, m := range wl {
			l = append(l, m.Monitor)
		}
		m, err := monitorSec(l, s.Monitor)
		if err != nil {
			close(p)
			return nil, "", err
		}
		w.m = m.Ad
		ad, err := windows.UTF16PtrFromString(wl[m.No-1].aygit)
		if err != nil {
			close(p)
			return nil, "", err
		}
		aygit = (*C.wchar_t)(unsafe.Pointer(ad))
	}
	p.yap(func() { w.e = C.dz_ekran_ac(aygit) })
	if w.e == nil {
		close(p)
		return nil, "", errors.New("masaüstüne erişilemedi: ekran paylaşımı ancak açık bir masaüstü oturumunda olur")
	}
	w.kare() // boyu ve yolu (Bilgi) bilinsin
	return w, "", nil
}

// monitorBekle: monitör kaybolunca paylaşım hemen bitmez: uykudan dönen monitör birkaç saniye görünmez.
const monitorBekle = 10 * time.Second

func (w *windowsEkrani) kare() (veri []byte, adim, g, y int, rgb bool, err error) {
	var v unsafe.Pointer
	var cg, cy, sonuc C.int
	w.p.yap(func() {
		sonuc = C.dz_ekran_kare(w.e, &v, &cg, &cy)
		w.dxgi.Store(C.dz_ekran_dxgi(w.e) != 0)
	})
	if sonuc >= 0 {
		w.son = time.Now()
	} else if time.Since(w.son) > monitorBekle {
		return nil, 0, 0, 0, false, fmt.Errorf("paylaşılan monitör (%s) artık takılı değil", w.m)
	}
	if sonuc <= 0 {
		return nil, 0, 0, 0, false, errKareYok
	}
	g, y = int(cg), int(cy)
	w.g.Store(int64(g))
	w.y.Store(int64(y))
	return unsafe.Slice((*byte)(v), g*y*4), g * 4, g, y, false, nil
}

func (w *windowsEkrani) birak() {}

func (w *windowsEkrani) ad() string {
	yol := "GDI"
	if w.dxgi.Load() {
		yol = "DXGI"
	}
	return fmt.Sprintf("%s · %s %d×%d", yol, w.m, w.g.Load(), w.y.Load())
}

func (w *windowsEkrani) kapat() {
	w.p.yap(func() { C.dz_ekran_kapat(w.e) })
	close(w.p)
}
