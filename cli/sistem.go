package main

import (
	"os"
	"path/filepath"
	"strings"
	"syscall"
)

// tekKopya: aynı klasörde ikinci bir Diszort açılmasın (ikisi de aynı ayar dosyasına yazardı). Kilit süreç
// bitince kendiliğinden kalkar; dönen işlev daha önce bırakır.
func tekKopya(ayarDosyasi string) (func(), error) {
	d, err := os.Open(filepath.Dir(ayarDosyasi))
	if err != nil {
		return func() {}, nil
	}
	if syscall.Flock(int(d.Fd()), syscall.LOCK_EX|syscall.LOCK_NB) == syscall.EWOULDBLOCK {
		d.Close()
		return nil, errZatenAcik
	}
	return func() { d.Close() }, nil
}

// indirmeKlasoru: XDG İndirilenler klasörü (~/Downloads, ~/İndirilenler…).
func indirmeKlasoru() string {
	ev, _ := os.UserHomeDir()
	if b, err := os.ReadFile(filepath.Join(ev, ".config", "user-dirs.dirs")); err == nil {
		for _, s := range strings.Split(string(b), "\n") {
			if strings.HasPrefix(s, "XDG_DOWNLOAD_DIR=") {
				d := strings.Trim(strings.TrimPrefix(s, "XDG_DOWNLOAD_DIR="), `"`)
				d = strings.ReplaceAll(d, "$HOME", ev)
				if bilgi, err := os.Stat(d); err == nil && bilgi.IsDir() {
					return d
				}
			}
		}
	}
	for _, d := range []string{filepath.Join(ev, "Downloads"), filepath.Join(ev, "İndirilenler")} {
		if bilgi, err := os.Stat(d); err == nil && bilgi.IsDir() {
			return d
		}
	}
	d := filepath.Join(ev, "Downloads")
	if os.MkdirAll(d, 0o755) == nil {
		return d
	}
	return "."
}

// yenidenBaslat: güncellenen programı aynı terminalde, aynı argümanlarla yeniden başlat. Yeni süreç
// açılışta yeniden güncellemeye bakmaz (bir şey ters giderse döngüye girmesin).
func yenidenBaslat() error {
	program, err := os.Executable()
	if err != nil {
		return err
	}
	return syscall.Exec(program, append([]string{program}, os.Args[1:]...), append(os.Environ(), "DISZORT_GUNCELLENDI=1"))
}
