package main

import (
	"os"
	"path/filepath"
	"strings"
	"syscall"
)

// İşletim sistemine bağlı küçük işler, Linux (Windows'unkiler: sistem_windows.go).

const yardimMetni = `%s — terminalden Diszort

  ./diszort                      tmux'ta açılır: solda sohbet (yazdığın mesaj olarak gider), sağda
                                 komutlar; ayar dosyasındaki sunucuya bağlanır (ilk açılışta sorulur)
  ./diszort https://sunucu/…     o sunucuya bağlanır (giriş bağlantısı, #anahtar=… da olur)
  ./diszort --guncelle           son sürüme günceller (açılışta zaten kendiliğinden güncellenir)
  ./diszort --surum              sürümü yazar

tmux gerekir (sudo apt install tmux). Ayarlar: %s
Bölmeler arası Alt+←/→. Komut bölmesinde "yardım" komutları listeler. Sohbette: Alt+↑/↓ kanal,
↑/↓ ve PgUp/PgDn kaydır, Esc en alta, Alt+M mikrofon, Alt+D sağırlaştır. Ctrl+C: hepsini kapatır.
`

// programAdi: programı kullanıcı nasıl çağırır (iletilerde).
func programAdi() string { return "./diszort" }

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
