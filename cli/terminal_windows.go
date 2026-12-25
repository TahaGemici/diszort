package main

import (
	"errors"
	"os"
	"os/signal"
	"runtime"
	"strings"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/term"
)

// Terminal, Windows konsolu (Windows Terminal, conhost): çıktı kaçış dizileriyle (Windows 10+), girdi
// tuş olaylarıyla (wintus.go). Yapıştırma bildirilmesi istenmez: konsol metni tuş gibi verir.

const (
	yapistirmaAc    = ""
	yapistirmaKapat = ""

	solukKodu    = "\x1b[90m" // conhost soluk (2) yazıyı bilmez: gri
	satirIsareti = "¶"        // Consolas'ta ↵ yok
	tamamIsareti = "√"        // ✓ de
)

// tamRenkVar: Windows 10'un konsolu 24 bit renk bilir (COLORTERM vermez).
func tamRenkVar(string) bool { return true }

var (
	procReadConsoleInput = kernel32.NewProc("ReadConsoleInputW")
	procSetConsoleTitle  = kernel32.NewProc("SetConsoleTitleW")
	procGetConsoleTitle  = kernel32.NewProc("GetConsoleTitleW")
	procGlobalLock       = kernel32.NewProc("GlobalLock")
	procGlobalUnlock     = kernel32.NewProc("GlobalUnlock")
	procGlobalSize       = kernel32.NewProc("GlobalSize")
	user32               = windows.NewLazySystemDLL("user32.dll")
	procOpenClipboard    = user32.NewProc("OpenClipboard")
	procCloseClipboard   = user32.NewProc("CloseClipboard")
	procGetClipboardData = user32.NewProc("GetClipboardData")
)

// tusOkuyucu: tuslariDinle'nin beklediği (0: durdurma olayı, 1: konsolun girdisi); bitti: okuyucu durdu.
var tusOkuyucu struct {
	beklenen [2]windows.Handle
	bitti    chan struct{}
}

// hamKip: tuşlar tek tek, yankısız gelsin (Ctrl+C de tuştur); tamEkran: satır sonunda alta geçilmesin
// (düzen bozulmasın), pencerenin adı Diszort olsun. Dönen işlev konsolu eski haline getirir ve tuşların
// okunmasını durdurur: /güncelle'den sonra bu süreç aynı konsoldaki yeni sürümü bekler, okumayı
// sürdürse tuşların bir kısmı ona ulaşmazdı.
func hamKip(tamEkran bool) (func(), error) {
	gir, cik := windows.Handle(os.Stdin.Fd()), windows.Handle(os.Stdout.Fd())
	var eskiGir, eskiCik uint32
	if err := errors.Join(windows.GetConsoleMode(gir, &eskiGir), windows.GetConsoleMode(cik, &eskiCik)); err != nil {
		return nil, err
	}
	yeniCik := eskiCik | windows.ENABLE_PROCESSED_OUTPUT | windows.ENABLE_VIRTUAL_TERMINAL_PROCESSING | windows.DISABLE_NEWLINE_AUTO_RETURN
	if tamEkran {
		yeniCik &^= windows.ENABLE_WRAP_AT_EOL_OUTPUT
	}
	if windows.SetConsoleMode(cik, yeniCik) != nil {
		return nil, errors.New("bu konsol eski kipte (renkleri ve imleci bilmiyor): Windows 10 ya da sonrası gerekir; pencerenin Özellikler'inde \"eski konsolu kullan\" seçiliyse kaldır ya da Windows Terminal'de aç")
	}
	yeniGir := eskiGir &^ (windows.ENABLE_ECHO_INPUT | windows.ENABLE_LINE_INPUT | windows.ENABLE_PROCESSED_INPUT |
		windows.ENABLE_MOUSE_INPUT | windows.ENABLE_WINDOW_INPUT | windows.ENABLE_VIRTUAL_TERMINAL_INPUT)
	if err := windows.SetConsoleMode(gir, yeniGir); err != nil {
		windows.SetConsoleMode(cik, eskiCik)
		return nil, err
	}
	dur, err := windows.CreateEvent(nil, 1, 0, nil)
	if err != nil {
		windows.SetConsoleMode(gir, eskiGir)
		windows.SetConsoleMode(cik, eskiCik)
		return nil, err
	}
	bitti := make(chan struct{})
	tusOkuyucu.beklenen, tusOkuyucu.bitti = [2]windows.Handle{dur, gir}, bitti
	eskiAd := make([]uint16, 1024)
	if tamEkran {
		procGetConsoleTitle.Call(uintptr(unsafe.Pointer(&eskiAd[0])), uintptr(len(eskiAd)))
		if ad, err := windows.UTF16PtrFromString("Diszort"); err == nil {
			procSetConsoleTitle.Call(uintptr(unsafe.Pointer(ad)))
		}
	}
	return func() {
		windows.SetEvent(dur)
		select {
		case <-bitti:
		case <-time.After(300 * time.Millisecond):
		}
		windows.SetConsoleMode(gir, eskiGir)
		windows.SetConsoleMode(cik, eskiCik)
		if tamEkran && eskiAd[0] != 0 {
			procSetConsoleTitle.Call(uintptr(unsafe.Pointer(&eskiAd[0])))
		}
	}, nil
}

// girdiKaydi: INPUT_RECORD; tuş olayıysa (tur 1) gerisi KEY_EVENT_RECORD.
type girdiKaydi struct {
	tur       uint16
	_         uint16
	basildi   int32
	yineleme  uint16
	kod       uint16
	tarama    uint16
	harf      uint16
	degistiri uint32
}

// tuslariDinle: girdi kapanana ya da konsol eski haline gelene kadar (kendi goroutine'inde çağrılır).
// Kısa aralıklarla gelen olaylar birlikte çevrilir ki yapıştırılan metin tanınsın.
func tuslariDinle(a tusAlici) {
	defer close(tusOkuyucu.bitti)
	dur, gir := tusOkuyucu.beklenen[0], tusOkuyucu.beklenen[1]
	tus := a.Tus
	a.Tus = func(ad string) {
		if ad != "yapistir" {
			tus(ad)
		} else if s := panoMetni(); s != "" && a.Yapistir != nil {
			a.Yapistir(s)
		}
	}
	kayitlar := make([]girdiKaydi, 1024)
	// oku: en çok ms içinde gelen olayları l'ye ekler. Dönüş: geldi mi; okumayı sürdürmeli mi.
	oku := func(l []konsolTusu, ms uint32) (_ []konsolTusu, geldi, acik bool) {
		switch s, _ := windows.WaitForMultipleObjects(tusOkuyucu.beklenen[:], false, ms); s {
		case windows.WAIT_OBJECT_0 + 1:
		case uint32(windows.WAIT_TIMEOUT):
			return l, false, true
		default:
			return l, false, false
		}
		var n uint32
		r, _, _ := procReadConsoleInput.Call(uintptr(gir), uintptr(unsafe.Pointer(&kayitlar[0])), uintptr(len(kayitlar)), uintptr(unsafe.Pointer(&n)))
		if r == 0 {
			return l, false, false
		}
		for _, k := range kayitlar[:n] {
			if k.tur == 1 {
				l = append(l, konsolTusu{Basildi: k.basildi != 0, Yineleme: k.yineleme, Kod: k.kod, Harf: k.harf, Durum: k.degistiri})
			}
		}
		return l, true, true
	}
	var c konsolCevirici
	for acik := true; acik; {
		var olaylar []konsolTusu
		olaylar, _, acik = oku(nil, windows.INFINITE)
		for geldi := len(olaylar) > 0; geldi && acik && len(olaylar) < 1<<20; {
			aralik := grupAraligi
			if yapistirmaMi(olaylar) {
				aralik = yapistirmaAraligi
			}
			olaylar, geldi, acik = oku(olaylar, uint32(aralik/time.Millisecond))
		}
		c.cevir(olaylar, a)
	}
	if s, _ := windows.WaitForSingleObject(dur, 0); s != windows.WAIT_OBJECT_0 && a.Bitti != nil {
		a.Bitti() // konsol gitti
	}
}

// panoMetni: panodaki yazı ("" = yok).
func panoMetni() string {
	runtime.LockOSThread() // panoyu açan iş parçacığı okur ve kapatır
	defer runtime.UnlockOSThread()
	for i := 0; ; i++ {
		if r, _, _ := procOpenClipboard.Call(0); r != 0 {
			break
		}
		if i == 20 {
			return "" // başka bir program tutuyor
		}
		time.Sleep(10 * time.Millisecond)
	}
	defer procCloseClipboard.Call()
	h, _, _ := procGetClipboardData.Call(13) // CF_UNICODETEXT
	if h == 0 {
		return ""
	}
	yazi, _, _ := procGlobalLock.Call(h)
	if yazi == 0 {
		return ""
	}
	defer procGlobalUnlock.Call(h)
	boy, _, _ := procGlobalSize.Call(h)
	s := windows.UTF16ToString(unsafe.Slice(*(**uint16)(unsafe.Pointer(&yazi)), min(boy/2, 1<<20)))
	return strings.ReplaceAll(strings.ReplaceAll(s, "\r\n", "\n"), "\r", "\n")
}

// boyutuIzle: pencerenin boyutu değiştikçe f (konsol bunu yalnızca girdi olayı olarak bildirir; o da
// her terminalde gelmez: bakılır).
func boyutuIzle(f func()) {
	go func() {
		g0, y0, _ := term.GetSize(int(os.Stdout.Fd()))
		for range time.Tick(200 * time.Millisecond) {
			if g, y, err := term.GetSize(int(os.Stdout.Fd())); err == nil && (g != g0 || y != y0) {
				g0, y0 = g, y
				f()
			}
		}
	}()
}

// kapanisiIzle: pencere kapatılınca, oturum kapanınca (SIGTERM: Go kapanış olaylarını böyle verir) ya da
// Ctrl+Break'te f. Pencere kapanırken Windows en çok 5 sn bekler.
func kapanisiIzle(f func()) {
	isaret := make(chan os.Signal, 4)
	signal.Notify(isaret, syscall.SIGTERM, os.Interrupt)
	go func() {
		for range isaret {
			f()
		}
	}()
}
