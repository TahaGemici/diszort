//go:build linux

package main

import (
	"os"
	"os/exec"
	"strings"
	"testing"
)

// Bölmelerdeki programa geçen ortam: tmux sunucusu eski bir oturumdan kalmışsa X yetkisi, vekil sunucu
// ve ses sunucusunun çerezi de şimdiki oturumunkidir (değerler kabuk için tırnaklanır).
func TestBolmeOrtami(t *testing.T) {
	for ad, deger := range map[string]string{"XAUTHORITY": "/run/user/1000/x auth", "https_proxy": "http://vekil:3128", "PULSE_COOKIE": "/k/c'erez"} {
		t.Setenv(ad, deger)
		cikti, err := exec.Command("env", "-i", "PATH="+os.Getenv("PATH"), "sh", "-c", tmuxOrtami()+"printenv "+ad).Output()
		if err != nil || strings.TrimSpace(string(cikti)) != deger {
			t.Errorf("%s: %q (%v), beklenen %q", ad, cikti, err, deger)
		}
	}
}
