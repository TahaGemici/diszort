//go:build windows

package main

import (
	"errors"
	"fmt"
	"path/filepath"
	"runtime"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

// WebView2: Edge'in (Chromium) programların içinde açılan hali; Windows'la gelir, kendini günceller. Arayüzü
// COM'dur: her nesnenin başında işlevlerinin tablosu durur. Kullanılan sayılar o tablodaki sıralardır
// (WebView2.idl'deki sıra + 3: ilk üçü IUnknown'un). Hepsi pencerenin iş parçacığında çağrılır, olaylar da orada gelir.

// Denetleyici (ICoreWebView2Controller): görünümün penceredeki yeri.
const (
	denGorunur  = 4  // put_IsVisible
	denYer      = 6  // put_Bounds
	denOdak     = 12 // MoveFocus
	denOynadi   = 23 // NotifyParentWindowPositionChanged
	denKapat    = 24 // Close
	denGorunumu = 25 // get_CoreWebView2
)

// Görünüm (ICoreWebView2): sayfanın kendisi.
const (
	gorAyarlari     = 3  // get_Settings
	gorAdres        = 4  // get_Source
	gorGit          = 5  // Navigate
	gorMetniAc      = 6  // NavigateToString
	gorBasliyor     = 7  // add_NavigationStarting
	gorBitti        = 15 // add_NavigationCompleted
	gorIzin         = 23 // add_PermissionRequested
	gorDustu        = 25 // add_ProcessFailed
	gorYenile       = 31 // Reload
	gorIleti        = 34 // add_WebMessageReceived
	gorYeniPencere  = 44 // add_NewWindowRequested
	gorBaslikOlay   = 46 // add_DocumentTitleChanged
	gorBaslik       = 48 // get_DocumentTitle
	gorTamEkranOlay = 52 // add_ContainsFullScreenElementChanged
	gorTamEkran     = 54 // get_ContainsFullScreenElement
)

// Olayların dinleyicileri (I…EventHandler).
var (
	iidBasliyor    = iid("{9ADBE429-F36D-432B-9DDC-F8881FBD76E3}")
	iidBitti       = iid("{D33A35BF-1C49-4F98-93AB-006E0533FE1C}")
	iidIzin        = iid("{15E1C6A3-C72A-4DF3-91D7-D097FBEC6BFD}")
	iidDustu       = iid("{79E0AEA4-990B-42D9-AA1D-0FCC2E5BC7F1}")
	iidIleti       = iid("{57213F19-00E6-49FA-8E07-898EA01ECBD2}")
	iidYeniPencere = iid("{D4C185FE-C81C-4989-97AF-2D3FA7AB5651}")
	iidBaslik      = iid("{F5F2B923-953E-4042-9F95-F3A118E1AFD4}")
	iidTamEkran    = iid("{E45D98B1-AFEF-45BE-8BAF-6C7728867F73}")

	iidOrtamHazir       = iid("{4E8A3389-C9D8-4BD2-B6B5-124FEE6CC14D}")
	iidDenetleyiciHazir = iid("{6C4819F3-C9B7-4260-8127-C9F5BDE7F68C}")
	iidSecenekler       = iid("{2FDE08A8-1E9A-4766-8C05-95A9CEB9D1C5}")
	iidBilinmeyen       = iid("{00000000-0000-0000-C000-000000000046}")
)

func iid(s string) windows.GUID {
	g, err := windows.GUIDFromString(s)
	if err != nil {
		panic(err)
	}
	return g
}

// ---------------------------------------------------------------- karşının nesneleri

type nesne struct{ tablo *[64]uintptr }

// cagir: nesnenin sira'ncı işlevi. (uintptrescapes: işaretçiyle verilenler çağrı bitene kadar yerinde durur.)
//
//go:uintptrescapes
func (n *nesne) cagir(sira int, arg ...uintptr) error {
	s, _, _ := syscall.SyscallN(n.tablo[sira], append([]uintptr{uintptr(unsafe.Pointer(n))}, arg...)...)
	return sonucu(s)
}

// sonucu: HRESULT.
func sonucu(h uintptr) error {
	if int32(h) < 0 {
		return windows.Errno(uint32(h))
	}
	return nil
}

func (n *nesne) tut()   { n.cagir(1) } // AddRef
func (n *nesne) birak() { n.cagir(2) } // Release

func (n *nesne) nesneAl(sira int) (*nesne, error) {
	var s *nesne
	err := n.cagir(sira, uintptr(unsafe.Pointer(&s)))
	return s, err
}

func (n *nesne) metinAl(sira int) string {
	var s *uint16
	if n.cagir(sira, uintptr(unsafe.Pointer(&s))) != nil || s == nil {
		return ""
	}
	defer windows.CoTaskMemFree(unsafe.Pointer(s))
	return windows.UTF16PtrToString(s)
}

func (n *nesne) sayiAl(sira int) (s int32) {
	n.cagir(sira, uintptr(unsafe.Pointer(&s)))
	return
}

func (n *nesne) metinVer(sira int, s string) error {
	p, err := windows.UTF16PtrFromString(s)
	if err != nil {
		return err
	}
	return n.cagir(sira, uintptr(unsafe.Pointer(p)))
}

// ---------------------------------------------------------------- bizim nesnelerimiz

// dinleyici: olayların ve biten işlerin haber verildiği nesne. Biten işte hata onun sonucudur (olayda gönderen).
type dinleyici struct {
	tablo *[4]uintptr
	tur   windows.GUID
	f     func(hata uintptr, sonuc *nesne)
}

// dinleyiciler: karşıya verilenler. Go'nun çöp toplayıcısı karşının tuttuğunu göremez; program bitene kadar dururlar.
var dinleyiciler []*dinleyici

var dinleyiciTablosu, secenekTablosu = func() (*[4]uintptr, *[11]uintptr) {
	ad := syscall.NewCallback
	sayac := ad(func(uintptr) uintptr { return 1 }) // AddRef, Release
	bos := ad(func(_, _ uintptr) uintptr { return 0 })
	dinleyen := [4]uintptr{
		ad(func(d *dinleyici, tur *windows.GUID, sonuc **dinleyici) uintptr {
			return turSor(d, *tur == d.tur, tur, sonuc)
		}),
		sayac, sayac,
		ad(func(d *dinleyici, hata uintptr, sonuc *nesne) uintptr {
			d.f(hata, sonuc)
			return 0
		}),
	}
	secenek := [11]uintptr{
		ad(func(s *secenekler, tur *windows.GUID, sonuc **secenekler) uintptr {
			return turSor(s, *tur == iidSecenekler, tur, sonuc)
		}),
		sayac, sayac,
		ad(func(s *secenekler, sonuc **uint16) uintptr { return metinDondur(s.argumanlar, sonuc) }), bos,
		ad(func(_ *secenekler, sonuc **uint16) uintptr { return metinDondur("", sonuc) }), bos, // dil: Windows'unki
		ad(func(_ *secenekler, sonuc **uint16) uintptr { return metinDondur("100.0.0.0", sonuc) }), bos, // en eski sürüm
		ad(func(_ *secenekler, sonuc *int32) uintptr { *sonuc = 0; return 0 }), bos, // Windows hesabıyla oturum açma
	}
	return &dinleyen, &secenek
}()

// turSor: QueryInterface.
func turSor[T any](n *T, benim bool, tur *windows.GUID, sonuc **T) uintptr {
	if !benim && *tur != iidBilinmeyen {
		*sonuc = nil
		return 0x80004002 // E_NOINTERFACE
	}
	*sonuc = n
	return 0
}

// metinDondur: karşının CoTaskMemFree ile bırakacağı metin.
func metinDondur(s string, sonuc **uint16) uintptr {
	u := windows.StringToUTF16(s)
	r, _, _ := windows.NewLazySystemDLL("ole32.dll").NewProc("CoTaskMemAlloc").Call(uintptr(len(u) * 2))
	*sonuc = *(**uint16)(unsafe.Pointer(&r))
	copy(unsafe.Slice(*sonuc, len(u)), u)
	return 0
}

func dinleyiciYap(tur windows.GUID, f func(hata uintptr, sonuc *nesne)) uintptr {
	d := &dinleyici{dinleyiciTablosu, tur, f}
	dinleyiciler = append(dinleyiciler, d)
	return uintptr(unsafe.Pointer(d))
}

// dinle: olaya abone ol (add_…).
func (n *nesne) dinle(sira int, tur windows.GUID, f func(olay *nesne)) {
	var belirtec int64
	n.cagir(sira, dinleyiciYap(tur, func(_ uintptr, olay *nesne) { f(olay) }), uintptr(unsafe.Pointer(&belirtec)))
}

// secenekler: ICoreWebView2EnvironmentOptions.
type secenekler struct {
	tablo      *[11]uintptr
	argumanlar string // tarayıcının komut satırına eklenecekler
}

// ---------------------------------------------------------------- açılış

var errWebView2Yok = errors.New("WebView2 kurulu değil")

// errBaskaAyar: veri klasörünü başka seçeneklerle açılmış bir tarayıcı kullanıyor (HRESULT_FROM_WIN32(ERROR_INVALID_STATE)).
const errBaskaAyar = windows.Errno(0x8007139F)

// webview2Dll: kurulu WebView2'nin bu programa yüklenecek dosyası.
func webview2Dll() (string, error) {
	for _, kok := range []registry.Key{registry.LOCAL_MACHINE, registry.CURRENT_USER} {
		k, err := registry.OpenKey(kok, `Software\Microsoft\EdgeUpdate\ClientState\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}`, registry.QUERY_VALUE|registry.WOW64_32KEY)
		if err != nil {
			continue
		}
		klasor, _, err := k.GetStringValue("EBWebView")
		k.Close()
		if err == nil && klasor != "" {
			return filepath.Join(klasor, "EBWebView", "x64", "EmbeddedBrowserWebView.dll"), nil
		}
	}
	return "", errWebView2Yok
}

// webview2Ac: pencerenin içinde bir görünüm aç. Açılınca ya da açılamayınca bitti çağrılır.
func webview2Ac(pencere uintptr, veriKlasoru, argumanlar string, bitti func(denetleyici *nesne, err error)) {
	err := func() error {
		yol, err := webview2Dll()
		if err != nil {
			return err
		}
		dll, err := windows.LoadLibraryEx(yol, 0, windows.LOAD_WITH_ALTERED_SEARCH_PATH)
		if err != nil {
			return fmt.Errorf("%w (%s: %v)", errWebView2Yok, yol, err)
		}
		ac, err := windows.GetProcAddress(dll, "CreateWebViewEnvironmentWithOptionsInternal")
		if err != nil {
			return err
		}
		klasor, err := windows.UTF16PtrFromString(veriKlasoru)
		if err != nil {
			return err
		}
		ortamHazir := dinleyiciYap(iidOrtamHazir, func(hata uintptr, ortam *nesne) {
			if err := sonucu(hata); err != nil {
				bitti(nil, err)
				return
			}
			// CreateCoreWebView2Controller
			err := ortam.cagir(3, pencere, dinleyiciYap(iidDenetleyiciHazir, func(hata uintptr, denetleyici *nesne) {
				err := sonucu(hata)
				if err == nil {
					denetleyici.tut()
				}
				bitti(denetleyici, err)
			}))
			if err != nil {
				bitti(nil, err)
			}
		})
		sec := &secenekler{secenekTablosu, argumanlar}
		// Microsoft'un WebView2Loader'ının yaptığı çağrı; 0: kurulu olan.
		s, _, _ := syscall.SyscallN(ac, 1, 0, uintptr(unsafe.Pointer(klasor)), uintptr(unsafe.Pointer(sec)), ortamHazir)
		runtime.KeepAlive(sec)
		return sonucu(s)
	}()
	if err != nil {
		bitti(nil, err)
	}
}
