//go:build linux

package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// Program hangi klasörde durursa dursun uygulama menüsünden açılır: yolundaki özel karakterler girdide kaçırılır.
func TestMenuyeKoy(t *testing.T) {
	dosya := filepath.Join(t.TempDir(), "applications/diszort.desktop")
	if err := menuyeKoy(dosya, "/a b/c\"d$e\\f`g`/%h/diszort", "/simge.png"); err != nil {
		t.Fatal(err)
	}
	girdi, err := os.ReadFile(dosya)
	if err != nil {
		t.Fatal(err)
	}
	for _, satir := range []string{
		"Exec=\"/a b/c\\\\\"d\\\\$e\\\\\\\\f\\\\`g\\\\`/%%h/diszort\"",
		"TryExec=/a b/c\"d$e\\\\f`g`/%h/diszort",
		"Icon=/simge.png",
	} {
		if !strings.Contains(string(girdi), "\n"+satir+"\n") {
			t.Errorf("%s yok:\n%s", satir, girdi)
		}
	}
}
