// Diszort terminal istemcisi (CLI): tarayıcı açmadan Diszort. Tek dosya, kurulum yok; ayarlar programın
// yanındaki diszort.json'da. Web istemcisiyle aynı protokolü konuşur. Solda sohbet, sağda komutlar
// (tamekran.go, bolme.go); terminal değilken (betik, deneme) satır satır okur ve yazar. İşletim
// sistemine göre değişenler: *_linux.go, *_windows.go.
package main

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"github.com/TahaGemici/diszort/yenisurum"
)

// Derlemede verilir (-ldflags -X).
var (
	surum  = "yerel"
	commit = ""
	depo   = "TahaGemici/diszort"
)

const yardimMetni = `%[1]s — terminalden Diszort

  %[2]s                      ayar dosyasındaki sunucuya bağlanır (ilk açılışta sorulur)
  %[2]s https://sunucu/…     o sunucuya bağlanır (grubun adresi, …/#grup da olur)
  %[2]s --guncelle           son sürüme günceller (açılışta zaten kendiliğinden güncellenir)
  %[2]s --surum              sürümü yazar

Solda sohbet (yazdığın mesaj olarak gider), sağda komutlar; aralarında Alt+←/→ ya da F6. Komut
bölmesinde "yardım" komutları listeler. Sohbette: Alt+↑/↓ kanal, ↑/↓ ve PgUp/PgDn kaydır, Esc en alta,
Alt+M mikrofon, Alt+D sağırlaştır. Ctrl+C: kapatır.
Ayarlar: %[3]s
`

func surumYazisi() string {
	if commit != "" {
		return fmt.Sprintf("Diszort %s (%s)", surum, commit)
	}
	return "Diszort " + surum
}

func main() {
	// Az iş parçacığı: goroutine'ler çoğunlukla bekler; çok çekirdekte boşuna dönen iş parçacıkları
	// (zamanlayıcı) işlemci harcamasın. Ekran kodlayıcısının kendi (C) iş parçacıkları bundan etkilenmez.
	runtime.GOMAXPROCS(min(2, runtime.NumCPU()))
	err := calistir(os.Args[1:], ayarYolu())
	if errors.Is(err, errYenidenBaslat) {
		err = yenidenBaslat()
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		kapanmadanBekle()
		os.Exit(1)
	}
}

var (
	errYenidenBaslat = errors.New("yeniden başlatılacak") // güncellendi: yeni sürüm aynı terminalde sürer
	errZatenAcik     = errors.New("Diszort bu klasörde zaten açık")
)

func calistir(argv []string, ayarDosyasi string) error {
	var sunucu, grup string
	for _, a := range argv {
		switch a {
		case "--surum", "-v", "--version":
			fmt.Println(surumYazisi())
			return nil
		case "--yardim", "-h", "--help":
			fmt.Printf(yardimMetni, surumYazisi(), programAdi(), ayarDosyasi)
			return nil
		case "--guncelle":
			yeni, err := guncelle(nil, func(m string) { fmt.Println(m) })
			if err != nil {
				return fmt.Errorf("Güncellenemedi: %w", err)
			}
			if yeni == "" {
				fmt.Println("Zaten son sürüm:", surum)
			} else {
				fmt.Println("Güncellendi:", yeni)
			}
			return nil
		}
		if strings.HasPrefix(a, "-") {
			return fmt.Errorf("bilinmeyen seçenek: %s (%s --yardim)", a, programAdi())
		}
		var ok bool
		if sunucu, grup, ok = adresDuzelt(a); !ok {
			return errors.New("geçersiz sunucu adresi: " + a)
		}
	}
	birak, err := tekKopya(ayarDosyasi)
	if err != nil {
		return err
	}
	defer birak()
	ayar, err := ayarOku(ayarDosyasi)
	if err != nil {
		return fmt.Errorf("ayar dosyası okunamadı (%s): %w", ayarDosyasi, err)
	}
	betik := os.Getenv("DISZORT_BETIK") == "1" || !terminalMi()
	if !betik {
		eskileriSil()
		if acilistaGuncelle(ayar) {
			return errYenidenBaslat
		}
	}
	if sunucu == "" && ayar.Sunucu == "" {
		if betik {
			return errors.New("sunucu adresi verilmeli: " + programAdi() + " https://sunucu")
		}
		fmt.Println("Diszort — ilk açılış.\nSunucunun adresini yapıştır (ör. https://chat.ornek.com).")
		satir, err := satirOku("Adres: ")
		if err != nil {
			return err
		}
		var ok bool
		if sunucu, grup, ok = adresDuzelt(satir); !ok {
			return errors.New("adres verilmedi")
		}
	}
	if sunucu != "" && sunucu != ayar.Sunucu {
		// Başka bir sunucu: öncekinin grupları ve anahtarları ona taşınmaz.
		ayar.Sunucu, ayar.Grup, ayar.Gruplar = sunucu, "", nil
	}
	if grup != "" {
		ayar.Grup = grup
	}
	if err := ayar.Kaydet(); err != nil {
		return fmt.Errorf("ayar dosyası yazılamıyor (%s): %w\nProgramı yazabildiğin bir klasöre taşı (ayarlar programın yanında tutulur)", ayarDosyasi, err)
	}
	return yeniUygulama(ayar, betik).Calis()
}

// ---------------------------------------------------------------- güncelleme

func calisan() yenisurum.Calisan {
	return yenisurum.Calisan{Surum: surum, Commit: commit, Depo: depo}
}

// varlikAdi: yayınlanan dosyalardan bu sisteminki.
func varlikAdi() string {
	ad := "diszort-" + runtime.GOOS + "-x64"
	if windowsMu {
		ad += ".exe"
	}
	return ad
}

// guncelle: programı son sürümle değiştir (s: önceden alınmış sürüm bilgisi; nil: şimdi sorulur).
// Dönüş: yeni sürümün adı ("" = zaten son sürüm).
func guncelle(s *yenisurum.Bilgi, bildir func(string)) (string, error) {
	if s == nil {
		var err error
		if s, err = calisan().Son(15 * time.Second); err != nil {
			return "", err
		}
	}
	if !calisan().Yeni(s) {
		return "", nil
	}
	program, err := programYolu()
	if err != nil {
		return "", err
	}
	bildir("İndiriliyor: " + s.Surum + "…")
	return s.Surum, dosyayiGuncelle(s, program)
}

// programYolu: programın dosyası (kısayolla açıldıysa asıl dosya).
func programYolu() (string, error) {
	program, err := os.Executable()
	if err != nil {
		return "", err
	}
	if asil, err := filepath.EvalSymlinks(program); err == nil {
		return asil, nil
	}
	return program, nil
}

// dosyayiGuncelle: sürümün dosyasını indirip program dosyasının yerine koy (olmazsa eskisi yerinde kalır).
func dosyayiGuncelle(s *yenisurum.Bilgi, program string) error {
	yeni, err := calisan().Indir(s, varlikAdi(), filepath.Dir(program))
	if err != nil {
		return err
	}
	defer os.Remove(yeni) // yerine konduysa artık yok
	return yerineKoy(yeni, program)
}

// acilistaGuncelle: yeni sürüm yayınlandıysa indirir, özetini denetler, kendini değiştirir. Dönüş:
// değişti, yeniden başlatılmalı. Ağ yoksa ya da bir şey ters giderse eski sürümle açılır. Kapatmak: komut
// bölmesinde "ayar güncelleme kapalı" (ya da DISZORT_GUNCELLEME=0).
func acilistaGuncelle(ayar *Ayar) bool {
	if ayar.OtoGuncellemeKapali || os.Getenv("DISZORT_GUNCELLEME") == "0" || os.Getenv("DISZORT_GUNCELLENDI") == "1" {
		return false
	}
	s, err := calisan().Son(5 * time.Second)
	if err != nil || !calisan().Yeni(s) {
		return false
	}
	fmt.Printf("Diszort güncelleniyor: %s → %s\n", surum, s.Surum)
	if _, err := guncelle(s, func(m string) { fmt.Println(m) }); err != nil {
		fmt.Fprintln(os.Stderr, "Güncellenemedi ("+err.Error()+"); bu sürümle açılıyor.")
		return false
	}
	return true
}
