package ses

import (
	"math"
	"os"
	"os/exec"
	"sync"
	"syscall"
	"testing"
	"time"

	"golang.org/x/sys/windows"
)

// Windows'ta motor bilgisayarın kendi aygıtlarıyla denenir: varsayılan hoparlörün sesi varsayılan
// mikrofona dönmeli (sanal ses kablosu; Wine'da PulseAudio'nun "monitor"ü). Dönmüyorsa bu denemeler
// atlanır (SES_ZORUNLU=1: patlar).

func atla(t *testing.T, neden string, a ...any) {
	t.Helper()
	if os.Getenv("SES_ZORUNLU") == "1" {
		t.Fatalf(neden, a...)
	}
	t.Skipf(neden, a...)
}

// olcer: motorun verdiği Opus paketlerinin enerjisi.
type olcer struct {
	mu     sync.Mutex
	coz    *Cozucu
	pcm    []float32
	toplam float64
	paket  int
}

func yeniOlcer(t *testing.T) *olcer {
	t.Helper()
	c, err := YeniCozucu()
	if err != nil {
		t.Fatal(err)
	}
	return &olcer{coz: c, pcm: make([]float32, 5760*2)}
}

func (o *olcer) paketGeldi(p []byte, _ int, _ bool) {
	o.mu.Lock()
	defer o.mu.Unlock()
	if n, err := o.coz.Coz(p, o.pcm, 0, false); err == nil {
		o.toplam += enerji(o.pcm[:2*n])
		o.paket++
	}
}

// olc: bir saniyedeki paket başına enerji.
func (o *olcer) olc() float64 {
	o.mu.Lock()
	o.toplam, o.paket = 0, 0
	o.mu.Unlock()
	time.Sleep(time.Second)
	o.mu.Lock()
	defer o.mu.Unlock()
	return o.toplam / float64(max(1, o.paket))
}

// konusanMotor: varsayılan hoparlörde "konuşma" çalan motor; mik ve pay kanala giden sesi ölçer.
func konusanMotor(t *testing.T) (m *Motor, mik, pay *olcer) {
	t.Helper()
	m = YeniMotor()
	t.Cleanup(m.Kapat)
	girisler, cikislar, err := m.Aygitlar()
	if err != nil {
		atla(t, "ses aygıtları okunamadı: %v", err)
	}
	mikrofon := false
	for _, a := range girisler {
		mikrofon = mikrofon || !a.Monitor
	}
	if len(cikislar) == 0 || !mikrofon {
		atla(t, "hoparlör ya da mikrofon yok")
	}
	mik, pay = yeniOlcer(t), yeniOlcer(t)
	m.MikPaketi, m.PaylasimPaketi = mik.paketGeldi, pay.paketGeldi
	m.Gunluk = func(s string) { t.Log(s) }
	m.Bildir = func(s string, hata bool) { t.Log("bildirim: " + s) }
	m.mu.Lock()
	m.tonlar = append(m.tonlar, ikiKanal(konusma(6000)))
	m.mu.Unlock()
	m.Cikis(true, "")
	return m, mik, pay
}

// Çalınan ses mikrofona döner (çalma ve kayıt çalışıyor), yankı engelleme açılınca kanala gitmez; konuşma
// sürerken takılıp çıkış tamponu büyüyünce de.
func TestWindowsYanki(t *testing.T) {
	m, mik, _ := konusanMotor(t)
	ayar := MikAyari{Kazanc: 1, EsikDb: math.NaN()}
	m.Mikrofon(true, ayar)
	time.Sleep(1500 * time.Millisecond)
	kapali := mik.olc()
	if kapali < 0.1 {
		atla(t, "varsayılan hoparlörün sesi varsayılan mikrofona dönmüyor (%.3f)", kapali)
	}
	ayar.YankiEngel = true
	m.Mikrofon(true, ayar)
	for _, takilma := range []int{0, 4} {
		for range takilma {
			m.mu.Lock() // çalma döngüsü bekler: aygıtın tamponu boşalır
			time.Sleep(200 * time.Millisecond)
			m.mu.Unlock()
			time.Sleep(600 * time.Millisecond)
		}
		m.mu.Lock()
		tampon := m.cikisHedefMs
		m.mu.Unlock()
		if takilma > 0 && tampon <= 50 {
			t.Errorf("takılan çıkışın tamponu büyümeliydi (%d ms)", tampon)
		}
		// Süzgeç birkaç saniyede oturur; yankı en geç 12 saniyede 12 dB azalmış olmalı.
		enIyi := math.Inf(-1)
		for son := time.Now().Add(12 * time.Second); enIyi < 12 && time.Now().Before(son); {
			enIyi = max(enIyi, desibel(kapali, mik.olc()))
		}
		t.Logf("%d takılma, tampon %d ms: yankı %.1f dB bastırıldı", takilma, tampon, enIyi)
		if enIyi < 12 {
			t.Errorf("%d takılma: yankı yeterince bastırılmadı: %.1f dB (tampon %d ms)", takilma, enIyi, tampon)
		}
	}
}

// Bilgisayarın sesi paylaşılırken Diszort'un kendi çaldığı gitmez, başka bir programınki gider; hoparlör
// aygıt olarak paylaşılırsa hepsi gider.
func TestWindowsPaylasim(t *testing.T) {
	m, _, pay := konusanMotor(t)
	m.Paylasim(true, "")
	time.Sleep(1500 * time.Millisecond)
	if s := m.PaylasimSorunu(); s != "" {
		atla(t, "%s", s)
	}
	kendi := pay.olc()

	// Diszort'un başlattığı süreçler de onun sayılır: çalan program bu denemeninkinden başlatılmış görünsün.
	ust, err := windows.OpenProcess(windows.PROCESS_CREATE_PROCESS|windows.PROCESS_DUP_HANDLE, false, uint32(os.Getppid()))
	if err != nil {
		t.Fatal(err)
	}
	defer windows.CloseHandle(ust)
	baska := exec.Command(os.Args[0], "-test.run=^TestCalanProgram$")
	baska.Env = append(os.Environ(), "DENEME_CALAN=1")
	baska.SysProcAttr = &syscall.SysProcAttr{ParentProcess: syscall.Handle(ust)}
	if err := baska.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() {
		baska.Process.Kill()
		baska.Wait()
	}()
	time.Sleep(3 * time.Second)
	baskasi := pay.olc()

	_, cikislar, err := m.Aygitlar()
	if err != nil {
		t.Fatal(err)
	}
	for _, a := range cikislar {
		if a.Varsayilan {
			m.Paylasim(true, a.Ad)
		}
	}
	time.Sleep(1500 * time.Millisecond)
	hepsi := pay.olc()
	t.Logf("paylaşılan sesin enerjisi: Diszort'un kendisi çalarken %.4f, başka program da çalarken %.4f, aygıt olarak %.4f (%q)", kendi, baskasi, hepsi, m.PaylasimKaynaklari())
	if baskasi < 0.1 {
		t.Error("başka programın sesi paylaşılmıyor")
	}
	if kendi > baskasi/100 {
		t.Error("Diszort'un kendi çaldığı da paylaşılıyor")
	}
	if hepsi < 0.1 {
		t.Error("hoparlörde çalanlar paylaşılmıyor")
	}
}

// TestCalanProgram: TestWindowsPaylasim'in başlattığı "başka program".
func TestCalanProgram(t *testing.T) {
	if os.Getenv("DENEME_CALAN") == "" {
		t.Skip("TestWindowsPaylasim başlatır")
	}
	konusanMotor(t)
	time.Sleep(20 * time.Second)
}
