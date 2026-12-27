package main

import (
	"bufio"
	"context"
	"fmt"
	"io"
	"log"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"syscall"
	"time"

	"github.com/TahaGemici/diszort/yenisurum"
)

// Bekçi: başlatılan program. Asıl sunucuyu kendi çocuğu olarak çalıştırır; çökerse yeniden açar, yeni
// sürüm çıkınca (kimse sesli kanalda değilken) indirip yerine geçer. Yeni sürüm açılamazsa öncekine döner.

const (
	acilmaSuresi  = time.Minute
	kapanmaSuresi = 5 * time.Second
	sunucuDosyasi = "diszort-sunucu-linux-x64"
)

// Bekçinin kendisine ve çocuğuna ortamla söyledikleri.
const (
	ortamCocuk  = "DISZORT_COCUK"  // 1: asıl sunucu; durumunu 3 numaralı dosyaya yazar
	ortamOnceki = "DISZORT_ONCEKI" // az önce güncellendi: önceki sürümün dosyası
	ortamAtla   = "DISZORT_ATLA"   // açılamadığı için geri dönülen sürümün commit'i
)

func cocukMu() bool { return os.Getenv(ortamCocuk) == "1" }

func bekciGerekli() bool { return !cocukMu() && os.Getenv("DISZORT_BEKCI") != "0" }

// bekciyeYaz: "hazir" (açıldı) ve "seste N" satırları.
func bekciyeYaz() io.Writer {
	if !cocukMu() {
		return nil
	}
	syscall.CloseOnExec(3)
	os.WriteFile("/proc/self/comm", []byte("diszort-sunucu"), 0) // ps ve top'ta "exe" görünmesin
	return os.NewFile(3, "bekci")
}

// terminalSinyalleri: Ctrl+C ve terminalin kapanması bekçiye de gelir; çocuğu o kapatır. Arka planda (&)
// terminali okumak programı durdurmasın, hata dönsün (konsol.go).
func terminalSinyalleri() {
	signal.Ignore(syscall.SIGTTIN)
	if cocukMu() {
		signal.Ignore(syscall.SIGINT, syscall.SIGHUP)
	}
}

func ortam(ekle ...string) []string {
	return append(slices.DeleteFunc(os.Environ(), func(s string) bool {
		ad, _, _ := strings.Cut(s, "=")
		return ad == ortamCocuk || ad == ortamOnceki || ad == ortamAtla
	}), ekle...)
}

type cocuk struct {
	surec    *os.Process
	satirlar chan string
	bitti    chan error
}

func cocukBaslat(program, klasor string) (*cocuk, error) {
	oku, yaz, err := os.Pipe()
	if err != nil {
		return nil, err
	}
	defer yaz.Close()
	k := exec.Command("/proc/self/exe") // dosya elle değiştirilmiş olsa da bu sürüm
	k.Args[0] = program
	k.Env = ortam(ortamCocuk+"=1", "DISZORT_KLASOR="+klasor)
	k.Stdin, k.Stdout, k.Stderr = os.Stdin, os.Stdout, os.Stderr
	k.ExtraFiles = []*os.File{yaz}
	k.SysProcAttr = &syscall.SysProcAttr{Pdeathsig: syscall.SIGTERM} // bekçi öldürülürse çocuk da kapansın
	if err := k.Start(); err != nil {
		oku.Close()
		return nil, err
	}
	c := &cocuk{surec: k.Process, satirlar: make(chan string, 16), bitti: make(chan error, 1)}
	go func() {
		defer oku.Close()
		for s := bufio.NewScanner(oku); s.Scan(); {
			c.satirlar <- s.Text()
		}
	}()
	go func() { c.bitti <- k.Wait() }()
	return c, nil
}

func (c *cocuk) durdur() {
	c.surec.Signal(syscall.SIGTERM)
	sure := time.After(kapanmaSuresi)
	for {
		select {
		case <-c.satirlar:
		case <-c.bitti:
			return
		case <-sure:
			c.surec.Kill()
			sure = nil
		}
	}
}

type bekci struct {
	calisan yenisurum.Calisan
	program string
	onceki  string // doluysa az önce güncellendi ve henüz açılmadı
	atla    string
	sonHata string
}

func bekcilik(a *ayarlar, ayarHatasi error, calisan yenisurum.Calisan) {
	runtime.LockOSThread() // Pdeathsig, çocuğu başlatan iş parçacığına bağlıdır
	program, err := programYolu()
	if err != nil {
		log.Fatal(err)
	}
	b := &bekci{calisan: calisan, program: program, onceki: os.Getenv(ortamOnceki), atla: os.Getenv(ortamAtla)}
	if ayarHatasi != nil {
		b.cik(ayarHatasi)
	}
	sinyal := make(chan os.Signal, 1)
	kapanmaSinyalleri(sinyal)

	yeni := make(chan string, 1) // indirilip denenen sürümün dosyası ("" = yok)
	bak := func(sure time.Duration) { yeni <- b.yeniSurum(sure) }
	hazirYeni, bakiliyor, sonBakis := "", false, time.Now()
	var arada <-chan time.Time // güncelleme kapalıysa hiç çalmaz
	if a.guncelleme > 0 && !calisan.Gelistirme() {
		arada = time.Tick(max(a.guncelleme/60, 100*time.Millisecond)) // varsayılanda dakikada bir
		if b.onceki == "" && b.atla == "" {
			// Açılışta: eski bir kopya baştan güncel açılsın. İnternet yoksa ya da yavaşsa çok beklenmez.
			go bak(5 * time.Second)
			select {
			case hazirYeni = <-yeni:
			case <-time.After(30 * time.Second):
				bakiliyor = true
			case <-sinyal:
				return
			}
		}
	}

	acildi, bekleme := false, time.Second
	for {
		if hazirYeni != "" {
			b.gec(hazirYeni)
			hazirYeni = ""
		}
		c, err := cocukBaslat(program, a.klasor)
		if err != nil {
			b.cik(err)
		}
		basladi, seste := time.Now(), 0
		var sure <-chan time.Time
		if b.onceki != "" {
			sure = time.After(acilmaSuresi)
		}
		calisiyor := true
		for calisiyor {
			select {
			case satir := <-c.satirlar:
				if satir == "hazir" {
					acildi = true
					b.acildi()
				}
				fmt.Sscanf(satir, "seste %d", &seste)
			case <-sure:
				if b.onceki != "" {
					c.durdur()
					b.cik(fmt.Errorf("%v içinde açılmadı", acilmaSuresi))
				}
			case <-sinyal:
				c.durdur()
				os.Exit(0)
			case hata := <-c.bitti:
				if !acildi {
					b.cik(hata)
				}
				if time.Since(basladi) > time.Minute {
					bekleme = time.Second
				}
				log.Printf("sunucu beklenmedik şekilde kapandı (%v); %v sonra yeniden açılacak", hata, bekleme)
				select {
				case <-time.After(bekleme):
				case <-sinyal:
					os.Exit(0)
				}
				bekleme = min(2*bekleme, time.Minute)
				calisiyor = false
			case dosya := <-yeni:
				hazirYeni, bakiliyor, sonBakis = dosya, false, time.Now()
			case <-arada:
				if hazirYeni != "" && seste == 0 {
					c.durdur()
					calisiyor = false
				} else if hazirYeni == "" && !bakiliyor && time.Since(sonBakis) >= a.guncelleme {
					bakiliyor = true
					go bak(30 * time.Second)
				}
			}
		}
	}
}

// cik: sunucu açılamadı. Az önce güncellendiyse önceki sürüme dönülür, yoksa program biter.
func (b *bekci) cik(hata error) {
	if b.onceki == "" {
		if _, cocuktan := hata.(*exec.ExitError); hata != nil && !cocuktan { // çocuk nedenini kendi yazdı
			log.Print(hata)
		}
		os.Exit(1)
	}
	log.Printf("yeni sürüm %s açılamadı (%v); önceki sürüme dönülüyor", b.calisan.Surum, hata)
	if err := os.Rename(b.onceki, b.program); err != nil {
		log.Fatal(err)
	}
	log.Fatal(syscall.Exec(b.program, []string{b.program}, ortam(ortamAtla+"="+b.calisan.Commit)))
}

func (b *bekci) acildi() {
	if b.onceki != "" {
		os.Remove(b.onceki)
		b.onceki = ""
		log.Printf("güncellendi: %s", b.calisan.Surum)
	}
}

func (b *bekci) hata(bicim string, a ...any) {
	if m := fmt.Sprintf(bicim, a...); m != b.sonHata {
		b.sonHata = m
		log.Print(m)
	}
}

// yeniSurum: daha yeni bir sürüm varsa indirir ve çalıştığını dener; dosyasını döndürür.
func (b *bekci) yeniSurum(sure time.Duration) string {
	son, err := b.calisan.Son(sure)
	if err != nil {
		b.hata("yeni sürüme bakılamadı: %v", err)
		return ""
	}
	if !b.calisan.Yeni(son) || son.Commit == b.atla {
		return ""
	}
	dosya, err := b.calisan.Indir(son, sunucuDosyasi, filepath.Dir(b.program))
	if err != nil {
		b.hata("yeni sürüm %s indirilemedi: %v", son.Surum, err)
		return ""
	}
	sinirli, bitir := context.WithTimeout(context.Background(), 10*time.Second)
	defer bitir()
	if cikti, err := exec.CommandContext(sinirli, dosya, "--surum").Output(); err != nil || strings.TrimSpace(string(cikti)) != son.Surum {
		os.Remove(dosya)
		b.hata("yeni sürüm %s bu makinede çalışmıyor: %v %s", son.Surum, err, cikti)
		return ""
	}
	log.Printf("yeni sürüm indirildi: %s (şu an %s)", son.Surum, b.calisan.Surum)
	return dosya
}

// gec: indirilen sürümü programın yerine koyup onunla devam et; başarıda dönmez.
func (b *bekci) gec(yeni string) {
	onceki := filepath.Join(filepath.Dir(b.program), ".diszort-sunucu.onceki")
	os.Remove(onceki)
	err := os.Link(b.program, onceki)
	if err != nil { // sabit bağ desteklemeyen disk
		err = os.Rename(b.program, onceki)
	}
	if err == nil {
		err = os.Rename(yeni, b.program)
	}
	if err == nil {
		err = syscall.Exec(b.program, []string{b.program}, ortam(ortamOnceki+"="+onceki))
	}
	os.Rename(onceki, b.program)
	os.Remove(yeni)
	log.Printf("güncellenemedi: %v", err)
}
