// Package deneme: Go denemelerinin yakalayacağı ekran (yalnızca _test.go dosyaları kullanır).
package deneme

import (
	"bufio"
	"os"
	"os/exec"
	"strings"
	"testing"
	"time"
)

// Ekran: denemeye özel, 1280×720'lik görünmez bir ekran (Xvfb; DISPLAY ayarlanır); deneme bitince
// kapanır. Xvfb kurulu değilse deneme atlanır (CLI_ZORUNLU=1: patlar).
func Ekran(t *testing.T) {
	t.Helper()
	atla := t.Skipf
	if os.Getenv("CLI_ZORUNLU") == "1" {
		atla = t.Fatalf
	}
	oku, yaz, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	defer oku.Close()
	p := exec.Command("Xvfb", "-displayfd", "3", "-screen", "0", "1280x720x24", "-nolisten", "tcp", "-noreset")
	p.ExtraFiles = []*os.File{yaz}
	err = p.Start()
	yaz.Close()
	if err != nil {
		atla("Xvfb yok (sudo apt install xvfb)")
	}
	t.Cleanup(func() {
		p.Process.Kill()
		p.Wait()
	})
	oku.SetReadDeadline(time.Now().Add(20 * time.Second))
	no, err := bufio.NewReader(oku).ReadString('\n')
	if err != nil {
		atla("Xvfb başlamadı: %v", err)
	}
	t.Setenv("DISPLAY", ":"+strings.TrimSpace(no))
	t.Setenv("WAYLAND_DISPLAY", "")
	t.Setenv("XDG_SESSION_TYPE", "x11")
	t.Setenv("XAUTHORITY", "/dev/null")
}
