//go:build linux

// Package deneme: Go denemeleri için geçici bir PulseAudio (yalnızca _test.go dosyaları kullanır).
package deneme

import (
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"
)

// PulseAudio: denemeye özel ses sunucusu (çıkış "hoparlor", giriş "mik"); deneme bitince kapanır.
// PulseAudio kurulu değilse deneme atlanır (CLI_ZORUNLU=1: patlar).
func PulseAudio(t *testing.T) {
	t.Helper()
	atla := t.Skipf
	if os.Getenv("CLI_ZORUNLU") == "1" {
		atla = t.Fatalf
	}
	if _, err := exec.LookPath("pulseaudio"); err != nil {
		atla("PulseAudio yok (sudo apt install pulseaudio pulseaudio-utils)")
	}
	k, err := os.MkdirTemp("", "diszort-pa-")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.RemoveAll(k) })
	soket := filepath.Join(k, "native")
	for _, ad := range []string{"XDG_RUNTIME_DIR", "PULSE_RUNTIME_PATH", "PULSE_STATE_PATH"} {
		t.Setenv(ad, k)
	}
	t.Setenv("PULSE_SERVER", "unix:"+soket)
	p := exec.Command("pulseaudio", "-n", "--daemonize=no", "--exit-idle-time=-1", "--use-pid-file=no",
		"--load=module-native-protocol-unix socket="+soket,
		"--load=module-null-sink sink_name=hoparlor rate=48000 channels=2",
		"--load=module-null-sink sink_name=mikkaynak rate=48000 channels=2",
		"--load=module-remap-source master=mikkaynak.monitor source_name=mik")
	if err := p.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		p.Process.Kill()
		p.Wait()
	})
	for son := time.Now().Add(10 * time.Second); ; time.Sleep(20 * time.Millisecond) {
		if c, err := net.Dial("unix", soket); err == nil {
			c.Close()
			break
		}
		if time.Now().After(son) {
			atla("PulseAudio başlamadı")
		}
	}
	for _, a := range [][]string{{"set-default-sink", "hoparlor"}, {"set-default-source", "mik"}} {
		if c, err := exec.Command("pactl", a...).CombinedOutput(); err != nil {
			t.Fatalf("pactl %v: %s", a, c)
		}
	}
}
