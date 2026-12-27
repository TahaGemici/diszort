package main

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

// İşletim sistemine bağlı küçük işler, Windows (Linux'unkiler: sistem_linux.go).

// programAdi: programı kullanıcı nasıl çağırır (iletilerde): dosyanın adı neyse.
func programAdi() string {
	if p, err := os.Executable(); err == nil {
		return filepath.Base(p)
	}
	return "diszort.exe"
}

// tekKopya: aynı klasörde ikinci bir Diszort açılmasın (ikisi de aynı ayar dosyasına yazardı). Kilit süreç
// bitince kendiliğinden kalkar; dönen işlev daha önce bırakır (yeniden başlatılırken bu süreç bekler).
func tekKopya(ayarDosyasi string) (func(), error) {
	yol, err := filepath.Abs(ayarDosyasi)
	if err != nil {
		return func() {}, nil
	}
	ad, err := windows.UTF16PtrFromString(fmt.Sprintf("Local\\diszort-%x", sha256.Sum256([]byte(strings.ToLower(yol)))))
	if err != nil {
		return func() {}, nil
	}
	h, err := windows.CreateMutex(nil, false, ad)
	if errors.Is(err, windows.ERROR_ALREADY_EXISTS) {
		windows.CloseHandle(h)
		return nil, errZatenAcik
	}
	return func() { windows.CloseHandle(h) }, nil
}

var (
	kernel32                 = windows.NewLazySystemDLL("kernel32.dll")
	procGetConsoleProcesList = kernel32.NewProc("GetConsoleProcessList")
)

// kapanmadanBekle: konsolda bizden başkası yoksa (dosyaya çift tıklandı) program bitince pencere de
// kapanır: hata okunabilsin.
func kapanmadanBekle() {
	var l [4]uint32
	if n, _, _ := procGetConsoleProcesList.Call(uintptr(unsafe.Pointer(&l[0])), uintptr(len(l))); n == 1 {
		satirOku("\nKapatmak için Enter… ")
	}
}

// ---------------------------------------------------------------- güncelleme

const eskiKalibi = ".diszort-*.eski"

// yerineKoy: çalışan programın dosyası silinemez ve üstüne yazılamaz ama adı değişebilir: eskisi kenara
// alınır, yenisi yerine konur; olmazsa eskisi geri gelir. Kenara alınan bir sonraki açılışta silinir.
func yerineKoy(yeni, program string) error {
	eski := filepath.Join(filepath.Dir(program), fmt.Sprintf(".diszort-%d.eski", time.Now().UnixNano()))
	if err := adDegistir(program, eski); err != nil {
		return err
	}
	if err := adDegistir(yeni, program); err != nil {
		if geri := adDegistir(eski, program); geri != nil {
			return fmt.Errorf("%w (eski sürüm %s adıyla kaldı: %v)", err, eski, geri)
		}
		return err
	}
	if os.Remove(eski) != nil {
		if ad, err := windows.UTF16PtrFromString(eski); err == nil {
			windows.SetFileAttributes(ad, windows.FILE_ATTRIBUTE_HIDDEN)
		}
	}
	return nil
}

// eskileriSil: önceki güncellemelerden kalan program dosyaları (hâlâ çalışan varsa kalır).
func eskileriSil() {
	program, err := programYolu()
	if err != nil {
		return
	}
	klasor := filepath.Dir(program)
	girdiler, _ := os.ReadDir(klasor)
	for _, g := range girdiler {
		if uyar, _ := filepath.Match(eskiKalibi, g.Name()); uyar && !g.IsDir() {
			os.Remove(filepath.Join(klasor, g.Name()))
		}
	}
}

// yenidenBaslat: güncellenen programı aynı konsolda, aynı argümanlarla başlat ve bitmesini bekle:
// Windows'ta süreç yerini bir başkasına bırakamaz, bu süreç bitse kabuk pencereyi geri alırdı. Yeni
// süreç açılışta yeniden güncellemeye bakmaz (bir şey ters giderse döngüye girmesin). Başarıda dönmez.
func yenidenBaslat() error {
	program, err := os.Executable()
	if err != nil {
		return err
	}
	// Ctrl+C ve Ctrl+Break konsoldaki bütün süreçlere gider: yeni süreç karar verir.
	signal.Notify(make(chan os.Signal, 1), os.Interrupt)
	k := exec.Command(program, os.Args[1:]...)
	k.Env = append(os.Environ(), "DISZORT_GUNCELLENDI=1")
	k.Stdin, k.Stdout, k.Stderr = os.Stdin, os.Stdout, os.Stderr
	if err := k.Run(); err != nil {
		var cikis *exec.ExitError
		if !errors.As(err, &cikis) {
			return err
		}
		kapanmadanBekle()
		os.Exit(max(1, cikis.ExitCode()))
	}
	os.Exit(0)
	return nil
}

// ---------------------------------------------------------------- dosyalar

// indirmeKlasoru: kullanıcının İndirilenler klasörü (başka bir yere taşınmış olabilir).
func indirmeKlasoru() string {
	if d, err := windows.KnownFolderPath(windows.FOLDERID_Downloads, windows.KF_FLAG_CREATE); err == nil {
		if bilgi, err := os.Stat(d); err == nil && bilgi.IsDir() {
			return d
		}
	}
	if ev, err := os.UserHomeDir(); err == nil {
		d := filepath.Join(ev, "Downloads")
		if os.MkdirAll(d, 0o755) == nil {
			return d
		}
	}
	return "."
}

// indirilenIsareti: tarayıcıların indirdiği gibi: dosya internetten geldi (Zone.Identifier akışı):
// program ya da makrolu belgeyse Windows açmadan önce uyarır. Desteklemeyen disklerde (FAT) bir şey olmaz.
func indirilenIsareti(yol string) {
	os.WriteFile(yol+":Zone.Identifier", []byte("[ZoneTransfer]\r\nZoneId=3\r\n"), 0o600)
}

// kullaniciSid: bu kullanıcının kimliği (S-1-5-…).
func kullaniciSid() (*windows.SID, error) {
	k, err := windows.GetCurrentProcessToken().GetTokenUser()
	if err != nil {
		return nil, err
	}
	return k.User.Sid, nil
}

// gizliYaz: yalnızca bu kullanıcının (ve sistemin, yöneticilerin) okuyabildiği dosya; klasörün
// izinlerini devralmaz.
func gizliYaz(yol string, veri []byte) error {
	sid, err := kullaniciSid()
	if err != nil {
		return err
	}
	izin, err := windows.SecurityDescriptorFromString("D:P(A;;FA;;;SY)(A;;FA;;;BA)(A;;FA;;;" + sid.String() + ")")
	if err != nil {
		return err
	}
	ad, err := windows.UTF16PtrFromString(yol)
	if err != nil {
		return err
	}
	os.Remove(yol) // yarım kalmış eskisi: izinleri yalnızca yeni dosyaya verilir
	oz := &windows.SecurityAttributes{SecurityDescriptor: izin}
	oz.Length = uint32(unsafe.Sizeof(*oz))
	h, err := windows.CreateFile(ad, windows.GENERIC_WRITE, 0, oz, windows.CREATE_ALWAYS, windows.FILE_ATTRIBUTE_NORMAL, 0)
	if err != nil {
		return &os.PathError{Op: "create", Path: yol, Err: err}
	}
	f := os.NewFile(uintptr(h), yol)
	_, err = f.Write(veri)
	return errors.Join(err, f.Close())
}

// adDegistir: dosyayı yeni adına taşı (varsa üstüne). Az önce yazılan dosyayı virüs tarayıcısı ya da
// dizinleyici kısa bir süre açık tutabilir: biraz beklenip yeniden denenir.
func adDegistir(eski, yeni string) error {
	var err error
	for i := range 12 {
		if err = os.Rename(eski, yeni); err == nil ||
			!errors.Is(err, syscall.Errno(windows.ERROR_SHARING_VIOLATION)) && !errors.Is(err, syscall.Errno(windows.ERROR_ACCESS_DENIED)) {
			return err
		}
		time.Sleep(time.Duration(10*(i+1)) * time.Millisecond)
	}
	return err
}
