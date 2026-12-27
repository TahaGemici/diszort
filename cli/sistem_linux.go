package main

import (
	"os"
	"path/filepath"
	"strings"
	"syscall"
)

// İşletim sistemine bağlı küçük işler, Linux (Windows'unkiler: sistem_windows.go).

// programAdi: programı kullanıcı nasıl çağırır (iletilerde).
func programAdi() string { return "./diszort" }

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

func kapanmadanBekle() {} // Windows'ta programla birlikte penceresi de kapanabilir

func eskileriSil() {} // Windows'ta güncellemeden sonra eski program dosyası kalır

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

// indirilenIsareti: Linux'ta indirilen dosyaya işaret konmaz (Windows: internetten geldiği yazılır).
func indirilenIsareti(yol string) {}

// gizliYaz: yalnızca bu kullanıcının okuyabildiği dosya.
func gizliYaz(yol string, veri []byte) error {
	if err := os.WriteFile(yol, veri, 0o600); err != nil {
		return err
	}
	os.Chmod(yol, 0o600)
	return nil
}

// adDegistir: dosyayı yeni adına taşı (varsa üstüne).
func adDegistir(eski, yeni string) error { return os.Rename(eski, yeni) }

// yerineKoy: indirilen yeni sürümü program dosyasının yerine koy.
func yerineKoy(yeni, program string) error { return os.Rename(yeni, program) }

// yenidenBaslat: güncellenen programı aynı terminalde, aynı argümanlarla yeniden başlat. Yeni süreç
// açılışta yeniden güncellemeye bakmaz (bir şey ters giderse döngüye girmesin).
func yenidenBaslat() error {
	program, err := os.Executable()
	if err != nil {
		return err
	}
	return syscall.Exec(program, append([]string{program}, os.Args[1:]...), append(os.Environ(), "DISZORT_GUNCELLENDI=1"))
}
