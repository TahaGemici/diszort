//go:build linux

// Diszort'un Linux programı: sunucunun web arayüzünü kendi penceresinde açar. Pencere Electron'un (Chromium onunla gelir):
// uygulama/main.js. Buradaki onun başlatıcısı: Electron'u ilk açılışta indirir, programı uygulama menüsüne koyar,
// günceller. Bilgisayarın sesini de o yakalar (ses.go).
package main

import (
	"archive/zip"
	"bytes"
	"cmp"
	"crypto/sha256"
	"embed"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"syscall"
	"time"

	"github.com/TahaGemici/diszort/gui"
	"github.com/TahaGemici/diszort/yenisurum"
	"golang.org/x/sys/unix"
)

// Derlemede verilir (-ldflags -X).
var (
	surum  = "yerel"
	commit = ""
	depo   = "TahaGemici/diszort"
)

const (
	yayinDosyasi = "diszort-linux-x64"

	// Yükseltirken: özet, aynı yayının SHASUMS256.txt dosyasında.
	motorSurumu  = "45.8.3"
	motorOzeti   = "274b637d90afc70e027efac2423161769b4ccc953c3af248d0287af6e6fe5d4c"
	motorBoyu    = 123816124
	motorAdresi  = "https://github.com/electron/electron/releases/download/v" + motorSurumu + "/electron-v" + motorSurumu + "-linux-x64.zip"
	motorKlasoru = "motor-" + motorSurumu
)

//go:embed uygulama
var uygulamaDosyalari embed.FS

func main() {
	var istek string
	if len(os.Args) > 1 {
		istek = os.Args[1]
	}
	var err error
	switch istek {
	case "--surum":
		fmt.Printf("Diszort %s (%s)\n", surum, commit)
	case "--ses": // ekran paylaşılırken (uygulama/main.js)
		err = sesiYaz(os.Stdout)
	case "--guncelle": // pencere açıkken arada bir (uygulama/main.js)
		err = guncelle()
	case "--hazirla": // yerine geçecek yeni sürüm (guncelle)
		_, err = motoruHazirla()
	case "--alan": // kendi kullanıcı alanında (korumaliAlanVar)
		err = unix.Unshare(unix.CLONE_NEWNET)
	default:
		if err = ac(os.Args[1:]); err != nil && !terminalde() {
			bildir("Açılamadı: " + err.Error())
		}
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "Diszort:", err)
		os.Exit(1)
	}
}

// terminalde: kullanıcı programı terminalden mi açtı; değilse (uygulama menüsü) yazılanı gören yok.
func terminalde() bool {
	_, err := unix.IoctlGetTermios(1, unix.TCGETS)
	return err == nil
}

// bildir: masaüstü bildirimi.
func bildir(metin string) {
	exec.Command("notify-send", "--app-name=Diszort", "Diszort", metin).Start()
}

// ---------------------------------------------------------------- açılış

// ac: pencereyi aç. arg: sunucunun adresi, Chromium'a verilecek seçenekler (ör. --disable-gpu).
func ac(arg []string) error {
	if os.Getenv("DISPLAY")+os.Getenv("WAYLAND_DISPLAY") == "" {
		return errors.New("bu oturumda pencere açılamıyor (masaüstü yok)")
	}
	veri, err := veriKlasoru()
	if err != nil {
		return err
	}
	if _, err := os.Stat(filepath.Join(veri, motorKlasoru)); err != nil && !terminalde() {
		bildir("İlk açılış için 118 MB indiriliyor; bitince pencere açılır.")
	}
	motor, err := motoruHazirla()
	if err != nil {
		return err
	}
	if eksik := eksikKitapliklar(motor); eksik != "" {
		return errors.New("açılması için şu sistem kitaplıkları da kurulu olmalı: " + eksik)
	}
	program, err := os.Executable()
	if err != nil {
		return err
	}
	uygulama, err := uygulamayiHazirla(program)
	if err != nil {
		return err
	}
	if err := menuyeKoy(filepath.Join(veri, "../applications/diszort.desktop"), program, filepath.Join(uygulama, "simge.png")); err != nil {
		fmt.Fprintln(os.Stderr, "Uygulama menüsüne konamadı:", err)
	}
	komut := []string{motor}
	if !korumaliAlanVar() {
		komut = append(komut, "--no-sandbox")
	}
	var adres []string
	for _, a := range arg {
		switch {
		case strings.HasPrefix(a, "-"):
			komut = append(komut, a)
		case strings.Contains(a, "://"):
			adres = append(adres, a)
		default:
			adres = append(adres, "https://"+a)
		}
	}
	komut = append(append(komut, uygulama), adres...)
	os.Setenv("DISZORT_PROGRAM", program)
	if !terminalde() {
		return syscall.Exec(motor, komut, os.Environ())
	}
	// Terminal kapanınca program da kapanmasın.
	pencere := exec.Command(motor, komut[1:]...)
	pencere.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
	if err := pencere.Start(); err != nil {
		return err
	}
	fmt.Println("Diszort açılıyor. Bundan sonra uygulama menüsünden açabilirsin.")
	return nil
}

// korumaliAlanVar: çekirdek, Chromium'un sayfaları kapattığı korumalı alanı (sandbox) kurmasına izin veriyor mu. Ubuntu
// 24.04'ten beri bunu yalnızca sistemin kurduğu programlara verir (ötekilere kullanıcı alanı açtırır ama içinde bir şey
// yaptırmaz); o zaman alansız açılır (yoksa hiç açılmazdı).
func korumaliAlanVar() bool {
	dene := exec.Command("/proc/self/exe", "--alan")
	dene.SysProcAttr = &syscall.SysProcAttr{
		Cloneflags:  syscall.CLONE_NEWUSER,
		UidMappings: []syscall.SysProcIDMap{{ContainerID: 0, HostID: os.Getuid(), Size: 1}},
		GidMappings: []syscall.SysProcIDMap{{ContainerID: 0, HostID: os.Getgid(), Size: 1}},
	}
	return os.Getuid() != 0 && dene.Run() == nil
}

// eksikKitapliklar: motorun istediği, sistemde olmayan paylaşımlı kitaplıklar (ya da libc'nin daha yeni bir sürümü).
func eksikKitapliklar(motor string) string {
	dene := exec.Command(motor)
	dene.Env = append(os.Environ(), "LD_TRACE_LOADED_OBJECTS=1") // çalıştırmaz, listeler
	liste, _ := dene.CombinedOutput()
	var eksik []string
	for _, m := range regexp.MustCompile("(\\S+) => not found|version `(.+)' not found").FindAllSubmatch(liste, -1) {
		eksik = append(eksik, string(m[1])+string(m[2]))
	}
	return strings.Join(eksik, ", ")
}

// menuyeKoy: programı uygulama menüsüne ekler (yeri değiştiyse düzeltir). Program silinince menüden kendiliğinden düşer
// (TryExec).
func menuyeKoy(dosya, program, simge string) error {
	yol := strings.NewReplacer(`\`, `\\`)
	komut := strings.NewReplacer(`\`, `\\\\`, `"`, `\\"`, "`", "\\\\`", `$`, `\\$`, `%`, `%%`)
	girdi := []byte(`[Desktop Entry]
Type=Application
Name=Diszort
Comment=Arkadaş grupları için sohbet
Exec="` + komut.Replace(program) + `"
TryExec=` + yol.Replace(program) + `
Icon=` + yol.Replace(simge) + `
Categories=Network;Chat;
StartupWMClass=diszort
`)
	if eski, err := os.ReadFile(dosya); err == nil && bytes.Equal(eski, girdi) {
		return nil
	}
	if err := os.MkdirAll(filepath.Dir(dosya), 0o755); err != nil {
		return err
	}
	return os.WriteFile(dosya, girdi, 0o644)
}

// ---------------------------------------------------------------- dosyalar

// veriKlasoru: ~/.local/share/diszort. Motor, pencerenin dosyaları; sunucunun adresi ve sayfanın sakladıkları da orada
// (uygulama/main.js).
func veriKlasoru() (string, error) {
	kok := os.Getenv("XDG_DATA_HOME")
	if kok == "" {
		ev, err := os.UserHomeDir()
		if err != nil {
			return "", err
		}
		kok = filepath.Join(ev, ".local/share")
	}
	klasor := filepath.Join(kok, "diszort")
	return klasor, os.MkdirAll(klasor, 0o700)
}

// hazirla: veri klasöründeki ad klasörü; yoksa doldur onu hazırlar. Yarım kalan görünmez, aynı anda açılan ikinci kopya
// ilkini bekler. Eskiyenleri pencere siler (uygulama/main.js).
func hazirla(ad string, doldur func(klasor string) error) (string, error) {
	veri, err := veriKlasoru()
	if err != nil {
		return "", err
	}
	klasor := filepath.Join(veri, ad)
	hazir := func() bool { _, err := os.Stat(klasor); return err == nil }
	if hazir() {
		return klasor, nil
	}
	kilit, err := os.Create(filepath.Join(veri, "kilit"))
	if err != nil {
		return "", err
	}
	defer kilit.Close()
	if err := unix.Flock(int(kilit.Fd()), unix.LOCK_EX); err != nil || hazir() {
		return klasor, err
	}
	yarim := klasor + ".yarim"
	if err := cmp.Or(os.RemoveAll(yarim), os.Mkdir(yarim, 0o700)); err != nil {
		return "", err
	}
	defer os.RemoveAll(yarim)
	if err := doldur(yarim); err != nil {
		return "", err
	}
	return klasor, os.Rename(yarim, klasor)
}

// motoruHazirla: Electron; ilk açılışta (ve sürümü yükselince) kendi yayınından iner. Dönen, programı.
func motoruHazirla() (string, error) {
	klasor, err := hazirla(motorKlasoru, func(klasor string) error {
		dosya, err := yenisurum.DosyaIndir(motorAdresi, motorOzeti, klasor, &ilerleme{})
		if err != nil {
			return fmt.Errorf("pencerenin motoru (Electron) indirilemedi: %w", err)
		}
		defer os.Remove(dosya)
		if err := zipAc(dosya, klasor); err != nil {
			return err
		}
		return os.Rename(filepath.Join(klasor, "electron"), filepath.Join(klasor, "diszort")) // süreç listesindeki adı
	})
	return filepath.Join(klasor, "diszort"), err
}

// ilerleme: indirilenin yüzdesi, terminalde.
type ilerleme struct{ inen, yuzde int }

func (i *ilerleme) Write(b []byte) (int, error) {
	i.inen += len(b)
	if y := i.inen * 100 / motorBoyu; y != i.yuzde && terminalde() {
		i.yuzde = y
		fmt.Printf("\rİlk açılış için indiriliyor (118 MB): %%%d", y)
		if y == 100 {
			fmt.Println()
		}
	}
	return len(b), nil
}

func zipAc(dosya, klasor string) error {
	z, err := zip.OpenReader(dosya)
	if err != nil {
		return err
	}
	defer z.Close()
	for _, d := range z.File {
		yol := filepath.Join(klasor, d.Name)
		if d.FileInfo().IsDir() {
			continue
		}
		if err := os.MkdirAll(filepath.Dir(yol), 0o755); err != nil {
			return err
		}
		if err := zipDosyasi(d, yol); err != nil {
			return err
		}
	}
	return nil
}

func zipDosyasi(d *zip.File, yol string) error {
	kaynak, err := d.Open()
	if err != nil {
		return err
	}
	defer kaynak.Close()
	f, err := os.OpenFile(yol, os.O_CREATE|os.O_EXCL|os.O_WRONLY, d.Mode().Perm())
	if err != nil {
		return err
	}
	if _, err := io.Copy(f, kaynak); err != nil {
		f.Close()
		return err
	}
	return f.Close()
}

// uygulamayiHazirla: pencerenin dosyaları ve sesi yakalayan program (bunun kopyası). Her sürümünki kendi klasöründe:
// güncelleme, açık pencerenin altındakileri değiştirmez.
func uygulamayiHazirla(program string) (string, error) {
	icerik, err := os.ReadFile(program)
	if err != nil {
		return "", err
	}
	return hazirla(fmt.Sprintf("uygulama-%.8x", sha256.Sum256(icerik)), func(klasor string) error {
		dosyalar, _ := fs.Sub(uygulamaDosyalari, "uygulama")
		return cmp.Or(os.CopyFS(klasor, dosyalar),
			os.WriteFile(filepath.Join(klasor, "sayfa.html"), []byte(gui.Sayfa), 0o644),
			os.WriteFile(filepath.Join(klasor, "diszort"), icerik, 0o755))
	})
}

// ---------------------------------------------------------------- güncelleme

// guncelle: yeni sürüm yayınlandıysa programın yerine konur; bir sonraki açılışta o çalışır.
func guncelle() error {
	c := yenisurum.Calisan{Surum: surum, Commit: commit, Depo: depo}
	if c.Gelistirme() {
		return nil
	}
	b, err := c.Son(30 * time.Second)
	if err != nil || !c.Yeni(b) {
		return err
	}
	program, err := os.Executable()
	if err != nil {
		return err
	}
	yeni, err := c.Indir(b, yayinDosyasi, filepath.Dir(program))
	if err != nil {
		return err
	}
	defer os.Remove(yeni) // yerine konduysa artık yok
	// Önce kendi motorunu hazırlasın: sonraki açılış indirmeyi beklemez, çalışmayan bir sürüm de yerine geçmez.
	if err := exec.Command(yeni, "--hazirla").Run(); err != nil {
		return err
	}
	return os.Rename(yeni, program)
}
