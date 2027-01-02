//go:build windows

package main

import (
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
)

// Pencere: çerçevesi Windows'un, içi WebView2'nin.

const (
	wmDestroy    = 0x0002
	wmMove       = 0x0003
	wmSize       = 0x0005
	wmSetFocus   = 0x0007
	wmClose      = 0x0010
	wmDpiChanged = 0x02E0
	wmApp        = 0x8000 // isler'de bekleyen bir iş var

	wsOverlappedWindow = 0x00CF0000
	wsPopup            = 0x80000000
	wsVisible          = 0x10000000
	wsClipChildren     = 0x02000000

	swpCerceve = 0x0004 | 0x0020 | 0x0200 // NOZORDER | FRAMECHANGED | NOOWNERZORDER
	swpYerinde = 0x0001 | 0x0002          // NOSIZE | NOMOVE
)

type dikdortgen struct{ Sol, Ust, Sag, Alt int32 }

// yerlesim: WINDOWPLACEMENT.
type yerlesim struct {
	Boyut, Bayrak, Goster uint32 // Goster: 1 olağan, 2 küçültülmüş, 3 ekranı kaplıyor
	Kucukken, Buyukken    [2]int32
	Olagan                dikdortgen
}

type pencere struct {
	h      uintptr
	isler  chan func()
	onceki *yerlesim // tam ekrandan önceki yeri (nil: tam ekran değil)
}

var (
	user32   = windows.NewLazySystemDLL("user32.dll")
	sinifAdi = windows.StringToUTF16Ptr("Diszort")
)

// u32: user32.dll'in bir işlevi.
//
//go:uintptrescapes
func u32(ad string, arg ...uintptr) uintptr {
	s, _, _ := user32.NewProc(ad).Call(arg...)
	return s
}

// ac: pencereyi aç; iletileri islev'e gelir (false dönerse Windows'un olağan davranışı).
func (p *pencere) ac(yer *yerlesim, islev func(ileti, w, l uintptr) bool) {
	p.isler = make(chan func(), 64)
	var ornek windows.Handle
	windows.GetModuleHandleEx(0, nil, &ornek)
	// Arka plan, sayfanınki (#1e1f22): açılırken beyaz parlamasın.
	zemin, _, _ := windows.NewLazySystemDLL("gdi32.dll").NewProc("CreateSolidBrush").Call(0x221F1E)
	sinif := struct {
		boyut, stil                          uint32
		islev                                uintptr
		ekSinif, ekPencere                   int32
		ornek, simge, imlec, zemin, menu, ad uintptr
		kucukSimge                           uintptr
	}{
		islev: syscall.NewCallback(func(h, ileti, w, l uintptr) uintptr {
			p.h = h
			if ileti == wmApp {
				(<-p.isler)()
				return 0
			}
			if islev(ileti, w, l) {
				return 0
			}
			return u32("DefWindowProcW", h, ileti, w, l)
		}),
		ornek: uintptr(ornek),
		simge: u32("LoadIconW", uintptr(ornek), 1),
		imlec: u32("LoadCursorW", 0, 32512), // IDC_ARROW
		zemin: zemin,
		ad:    uintptr(unsafe.Pointer(sinifAdi)),
	}
	sinif.boyut = uint32(unsafe.Sizeof(sinif))
	u32("RegisterClassExW", uintptr(unsafe.Pointer(&sinif)))
	const windowsSecsin = 0x80000000 // CW_USEDEFAULT
	// Sayfanın başlığı gelene kadar: WebView2'nin ilk açılışı yavaş bilgisayarda uzun sürer.
	baslik := windows.StringToUTF16Ptr("Diszort açılıyor…")
	u32("CreateWindowExW", 0, uintptr(unsafe.Pointer(sinifAdi)), uintptr(unsafe.Pointer(baslik)), wsOverlappedWindow|wsClipChildren,
		windowsSecsin, windowsSecsin, windowsSecsin, windowsSecsin, 0, 0, uintptr(ornek), 0)
	koyu := int32(1)
	windows.NewLazySystemDLL("dwmapi.dll").NewProc("DwmSetWindowAttribute").Call(p.h, 20, uintptr(unsafe.Pointer(&koyu)), 4) // koyu başlık çubuğu
	if yer != nil {
		u32("SetWindowPlacement", p.h, uintptr(unsafe.Pointer(yer)))
	} else {
		u32("ShowWindow", p.h, 1)
	}
}

// dongu: pencere kapanana kadar iletileri dağıt.
func (p *pencere) dongu() {
	var ileti struct {
		h, ileti, w, l uintptr
		_              [4]uint32
	}
	for int32(u32("GetMessageW", uintptr(unsafe.Pointer(&ileti)), 0, 0, 0)) > 0 {
		u32("TranslateMessage", uintptr(unsafe.Pointer(&ileti)))
		u32("DispatchMessageW", uintptr(unsafe.Pointer(&ileti)))
	}
}

// yap: f'yi pencerenin iş parçacığında çalıştır (başka goroutine'lerden).
func (p *pencere) yap(f func()) {
	p.isler <- f
	u32("PostMessageW", p.h, wmApp, 0, 0)
}

// yeri: kapanınca saklanacak yeri (tam ekransa ondan önceki).
func (p *pencere) yeri() *yerlesim {
	if p.onceki != nil {
		return p.onceki
	}
	y := &yerlesim{}
	y.Boyut = uint32(unsafe.Sizeof(*y))
	u32("GetWindowPlacement", p.h, uintptr(unsafe.Pointer(y)))
	return y
}

func (p *pencere) kucultulmus() bool { return u32("IsIconic", p.h) != 0 }

// yerlestir: içindeki görünümü pencereye uydur; küçültülünce görünmez olur (tarayıcı resim çizmez, ses sürer).
func (p *pencere) yerlestir(denetleyici *nesne) {
	if p.kucultulmus() {
		denetleyici.cagir(denGorunur, 0)
		return
	}
	var ic dikdortgen
	u32("GetClientRect", p.h, uintptr(unsafe.Pointer(&ic)))
	denetleyici.cagir(denYer, uintptr(unsafe.Pointer(&ic)))
	denetleyici.cagir(denGorunur, 1)
}

// tamEkran: sayfa bir yayını tam ekran açınca pencere de çerçevesiz bütün ekranı kaplar.
func (p *pencere) tamEkran(ac bool) {
	if ac == (p.onceki != nil) {
		return
	}
	if !ac {
		stil(p.h, wsOverlappedWindow)
		u32("SetWindowPlacement", p.h, uintptr(unsafe.Pointer(p.onceki)))
		u32("SetWindowPos", p.h, 0, 0, 0, 0, 0, swpCerceve|swpYerinde)
		p.onceki = nil
		return
	}
	p.onceki = p.yeri()
	var ekran struct { // MONITORINFO
		boyut       uint32
		tamami, isi dikdortgen
		bayrak      uint32
	}
	ekran.boyut = uint32(unsafe.Sizeof(ekran))
	u32("GetMonitorInfoW", u32("MonitorFromWindow", p.h, 2), uintptr(unsafe.Pointer(&ekran)))
	stil(p.h, wsPopup)
	t := ekran.tamami
	u32("SetWindowPos", p.h, 0, uintptr(t.Sol), uintptr(t.Ust), uintptr(t.Sag-t.Sol), uintptr(t.Alt-t.Ust), swpCerceve)
}

func stil(h, s uintptr) {
	const gwlStyle = ^uintptr(15) // -16
	u32("SetWindowLongPtrW", h, gwlStyle, s|wsVisible|wsClipChildren)
}

func (p *pencere) baslikYaz(s string) {
	u32("SetWindowTextW", p.h, uintptr(unsafe.Pointer(windows.StringToUTF16Ptr(s))))
}

// yanipSon: pencere önde değilse görev çubuğundaki düğmesi yanıp söner, öne gelene kadar renkli kalır.
func (p *pencere) yanipSon() {
	if u32("GetForegroundWindow") == p.h {
		return
	}
	bilgi := struct { // FLASHWINFO
		boyut                uint32
		h                    uintptr
		bayrak, sayi, aralik uint32
	}{h: p.h, bayrak: 2, sayi: 4} // FLASHW_TRAY
	bilgi.boyut = uint32(unsafe.Sizeof(bilgi))
	u32("FlashWindowEx", uintptr(unsafe.Pointer(&bilgi)))
}

// acigiGoster: program zaten açıksa penceresini öne getir.
func acigiGoster() bool {
	h := u32("FindWindowW", uintptr(unsafe.Pointer(sinifAdi)), 0)
	if h == 0 {
		return false
	}
	if u32("IsIconic", h) != 0 {
		u32("ShowWindow", h, 9) // SW_RESTORE
	}
	u32("SetForegroundWindow", h)
	return true
}
