package ekran

import (
	"errors"
	"os"
	"strings"

	"golang.org/x/sys/unix"
)

// Oturum: masaüstünün türü.
func Oturum() string {
	if os.Getenv("WAYLAND_DISPLAY") != "" || strings.EqualFold(os.Getenv("XDG_SESSION_TYPE"), "wayland") {
		return "wayland"
	}
	if X11Var() {
		return "x11"
	}
	return ""
}

func kaynakAc(s Secim) (k kaynak, belirtec string, err error) {
	switch Oturum() {
	case "wayland":
		w, err := waylandAc(s)
		if err != nil {
			return nil, "", err
		}
		return w, w.belirtec, nil
	case "x11":
		x, err := x11Ac(s.Monitor)
		if err != nil {
			return nil, "", err
		}
		return x, "", nil
	}
	return nil, "", errors.New("masaüstü bulunamadı (ne Wayland ne X11): ekran paylaşımı ancak masaüstü oturumunda olur")
}

func closeFd(fd int) { unix.Close(fd) }
