package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
	"unicode/utf8"
	"unsafe"

	"github.com/TahaGemici/diszort/yenisurum"
	"github.com/mattn/go-runewidth"
	"golang.org/x/sys/windows"
)

// Yayınlanan program (CLI_IKILI) gerçek bir Windows konsolunda: cmd'den başlatılır, tuşlara basılır,
// ekranda görünene bakılır. Konsol sözdedir (ConPTY): Windows Terminal de konsolu böyle açar.

// ---------------------------------------------------------------- konsol

// sanalEkran: konsolun çizdiğinden ekranı kurar (yalnızca konsolun kullandığı diziler).
type sanalEkran struct {
	g, y    int
	hucre   [][]rune
	sx, sy  int  // imleç
	tasacak bool // satır doldu: sıradaki harf alta geçer
	yarim   []byte
}

var (
	csiKalibi = regexp.MustCompile(`^\x1b\[([0-?]*)[ -/]*([@-~])`)
	oscKalibi = regexp.MustCompile(`^\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)`)
	escKalibi = regexp.MustCompile(`^\x1b(?:[()*+#%][0-9A-Za-z]|[^\[\]()*+#%])`)
)

func (e *sanalEkran) boyut(g, y int) {
	yeni := make([][]rune, y)
	for i := range yeni {
		yeni[i] = []rune(strings.Repeat(" ", g))
		if i < len(e.hucre) {
			copy(yeni[i], e.hucre[i])
		}
	}
	e.g, e.y, e.hucre = g, y, yeni
	e.sx, e.sy, e.tasacak = min(e.sx, g-1), min(e.sy, y-1), false
}

func (e *sanalEkran) altaGec() {
	if e.sy++; e.sy == e.y {
		e.hucre = append(e.hucre[1:], []rune(strings.Repeat(" ", e.g)))
		e.sy--
	}
}

func (e *sanalEkran) sil(satir, bas, son int) {
	for x := max(0, bas); x < min(son, e.g); x++ {
		e.hucre[satir][x] = ' '
	}
}

// yaz: dönüş: konsolun sorularına terminalin cevabı.
func (e *sanalEkran) yaz(b []byte) (cevap string) {
	b = append(e.yarim, b...)
	e.yarim = nil
	for len(b) > 0 {
		if b[0] == 0x1b {
			if m := csiKalibi.FindSubmatch(b); m != nil {
				cevap += e.csi(string(m[1]), m[2][0])
				b = b[len(m[0]):]
			} else if m := oscKalibi.Find(b); m != nil {
				b = b[len(m):]
			} else if m := escKalibi.Find(b); m != nil {
				b = b[len(m):]
			} else {
				e.yarim = append([]byte(nil), b...)
				return cevap
			}
			continue
		}
		if !utf8.FullRune(b) {
			e.yarim = append([]byte(nil), b...)
			return cevap
		}
		r, n := utf8.DecodeRune(b)
		b = b[n:]
		switch {
		case r == '\r':
			e.sx, e.tasacak = 0, false
		case r == '\n':
			e.altaGec()
			e.tasacak = false
		case r == '\b':
			e.sx, e.tasacak = max(0, e.sx-1), false
		case r >= ' ' && r != 0x7f:
			w := runewidth.RuneWidth(r)
			if w == 0 {
				continue
			}
			if e.tasacak {
				e.sx, e.tasacak = 0, false
				e.altaGec()
			}
			e.sil(e.sy, e.sx, e.sx+w)
			e.hucre[e.sy][e.sx] = r
			if e.sx += w; e.sx >= e.g {
				e.sx, e.tasacak = e.g-1, true
			}
		}
	}
	return cevap
}

func (e *sanalEkran) csi(parametreler string, son byte) string {
	var p []int
	for _, s := range strings.Split(strings.TrimLeft(parametreler, "?>="), ";") {
		n, _ := strconv.Atoi(s)
		p = append(p, n)
	}
	n := max(1, p[0])
	e.tasacak = false
	switch son {
	case 'H', 'f':
		e.sy = min(n, e.y) - 1
		e.sx = 0
		if len(p) > 1 {
			e.sx = min(max(1, p[1]), e.g) - 1
		}
	case 'A':
		e.sy = max(0, e.sy-n)
	case 'B':
		e.sy = min(e.y-1, e.sy+n)
	case 'C':
		e.sx = min(e.g-1, e.sx+n)
	case 'D':
		e.sx = max(0, e.sx-n)
	case 'G':
		e.sx = min(n, e.g) - 1
	case 'd':
		e.sy = min(n, e.y) - 1
	case 'X':
		e.sil(e.sy, e.sx, e.sx+n)
	case 'K':
		e.sil(e.sy, []int{e.sx, 0, 0}[p[0]], []int{e.g, e.sx + 1, e.g}[p[0]])
	case 'J':
		for i := range e.y {
			switch {
			case p[0] >= 2, p[0] == 0 && i > e.sy, p[0] == 1 && i < e.sy:
				e.sil(i, 0, e.g)
			case i == e.sy:
				e.sil(i, []int{e.sx, 0}[p[0]], []int{e.g, e.sx + 1}[p[0]])
			}
		}
	case 'c':
		return "\x1b[?61c"
	case 'n':
		return fmt.Sprintf("\x1b[%d;%dR", e.sy+1, e.sx+1)
	}
	return ""
}

func (e *sanalEkran) metin() string {
	l := make([]string, e.y)
	for i, s := range e.hucre {
		l[i] = strings.TrimRight(string(s), " ")
	}
	return strings.Join(l, "\n")
}

type denemeKonsolu struct {
	t      *testing.T
	pc     windows.Handle
	surec  windows.Handle
	klavye *os.File
	kapa   sync.Once

	mu    sync.Mutex
	ekran sanalEkran
	ham   []byte // gelenlerin sonu (olmayınca bakmak için)
}

// konsolAc: g×y'lik yeni bir konsolda bu komut.
func konsolAc(t *testing.T, g, y int, klasor, komut string, ortam []string) *denemeKonsolu {
	t.Helper()
	olur := func(ne string, err error) {
		if err != nil {
			t.Fatalf("%s: %v", ne, err)
		}
	}
	var girOku, girYaz, cikOku, cikYaz windows.Handle
	olur("boru", windows.CreatePipe(&girOku, &girYaz, nil, 0))
	olur("boru", windows.CreatePipe(&cikOku, &cikYaz, nil, 0))
	k := &denemeKonsolu{t: t, klavye: os.NewFile(uintptr(girYaz), "klavye")}
	k.ekran.boyut(g, y)
	olur("CreatePseudoConsole", windows.CreatePseudoConsole(windows.Coord{X: int16(g), Y: int16(y)}, girOku, cikYaz, 0, &k.pc))
	windows.CloseHandle(girOku)
	windows.CloseHandle(cikYaz)

	oz, err := windows.NewProcThreadAttributeList(1)
	olur("öznitelik", err)
	defer oz.Delete()
	olur("öznitelik", oz.Update(windows.PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE, *(*unsafe.Pointer)(unsafe.Pointer(&k.pc)), unsafe.Sizeof(k.pc)))
	si := windows.StartupInfoEx{ProcThreadAttributeList: oz.List()}
	si.Cb = uint32(unsafe.Sizeof(si))
	si.Flags = windows.STARTF_USESTDHANDLES // denemenin kendi çıktısını (boru) devralmasın: konsolunkiler
	var blok []uint16
	for _, d := range ortam {
		u, err := windows.UTF16FromString(d)
		olur(d, err)
		blok = append(blok, u...)
	}
	blok = append(blok, 0)
	satir, err := windows.UTF16PtrFromString(komut)
	olur(komut, err)
	yer, err := windows.UTF16PtrFromString(klasor)
	olur(klasor, err)
	var pi windows.ProcessInformation
	olur(komut, windows.CreateProcess(nil, satir, nil, nil, false, windows.CREATE_UNICODE_ENVIRONMENT|windows.EXTENDED_STARTUPINFO_PRESENT,
		&blok[0], yer, &si.StartupInfo, &pi))
	windows.CloseHandle(pi.Thread)
	k.surec = pi.Process

	go func() {
		cikti := os.NewFile(uintptr(cikOku), "ekran")
		defer cikti.Close()
		b := make([]byte, 64<<10)
		for {
			n, err := cikti.Read(b)
			if err != nil {
				return
			}
			k.mu.Lock()
			cevap := k.ekran.yaz(b[:n])
			k.ham = append(k.ham, b[:n]...)
			k.ham = k.ham[max(0, len(k.ham)-3000):]
			k.mu.Unlock()
			if cevap != "" {
				k.klavye.WriteString(cevap)
			}
		}
	}()
	t.Cleanup(func() {
		k.kapat()
		if !k.bitsin(10 * time.Second) {
			windows.TerminateProcess(k.surec, 1)
		}
	})
	return k
}

// kapat: pencerenin kapatılması.
func (k *denemeKonsolu) kapat() { k.kapa.Do(func() { windows.ClosePseudoConsole(k.pc) }) }

func (k *denemeKonsolu) bitsin(sure time.Duration) bool {
	s, _ := windows.WaitForSingleObject(k.surec, uint32(sure/time.Millisecond))
	return s == windows.WAIT_OBJECT_0
}

func (k *denemeKonsolu) boyut(g, y int) {
	k.t.Helper()
	k.mu.Lock()
	k.ekran.boyut(g, y)
	k.mu.Unlock()
	if err := windows.ResizePseudoConsole(k.pc, windows.Coord{X: int16(g), Y: int16(y)}); err != nil {
		k.t.Fatal(err)
	}
}

func (k *denemeKonsolu) goruntu() string {
	k.mu.Lock()
	defer k.mu.Unlock()
	return k.ekran.metin()
}

// bekle: ekran koşula uyana kadar.
func (k *denemeKonsolu) bekle(ne string, kosul func(ekran string) bool) {
	k.t.Helper()
	for son := time.Now().Add(20 * time.Second); !kosul(k.goruntu()); time.Sleep(20 * time.Millisecond) {
		if time.Now().After(son) {
			k.mu.Lock()
			defer k.mu.Unlock()
			k.t.Fatalf("%s olmadı; ekran:\n%s\nson gelenler: %q", ne, k.ekran.metin(), k.ham)
		}
	}
}

func (k *denemeKonsolu) gorunsun(parcalar ...string) {
	k.t.Helper()
	for _, p := range parcalar {
		k.bekle(strconv.Quote(p)+" görünmesi", func(e string) bool { return strings.Contains(e, p) })
	}
}

func (k *denemeKonsolu) kaybolsun(p string) {
	k.t.Helper()
	k.bekle(strconv.Quote(p)+" kaybolması", func(e string) bool { return !strings.Contains(e, p) })
}

// bas: terminalin yolladığı gibi: harfler ya da bir tuşun dizisi (birden çok harf: yapıştırma).
func (k *denemeKonsolu) bas(s string) {
	k.t.Helper()
	if _, err := k.klavye.WriteString(s); err != nil {
		k.t.Fatal(err)
	}
	// Ayrı bir tuş: bir sonrakiyle birlikte yapıştırılmış sayılmasın.
	time.Sleep(80 * time.Millisecond)
}

// tusla: elle, harf harf.
func (k *denemeKonsolu) tusla(s string) {
	k.t.Helper()
	for _, r := range s {
		if _, err := k.klavye.WriteString(string(r)); err != nil {
			k.t.Fatal(err)
		}
		time.Sleep(20 * time.Millisecond)
	}
	time.Sleep(80 * time.Millisecond)
}

// olay: tek bir tuş olayı, bütün ayrıntısıyla (win32-input-mode: Windows Terminal böyle yollar).
func (k *denemeKonsolu) olay(kod uint16, harf rune, durum int) {
	k.t.Helper()
	k.bas(fmt.Sprintf("\x1b[%d;0;%d;1;%d;1_\x1b[%d;0;%d;0;%d;1_", kod, harf, durum, kod, harf, durum))
}

const (
	altSag = "\x1b[1;3C"
	altSol = "\x1b[1;3D"
	f6     = "\x1b[17~"
)

// ---------------------------------------------------------------- deneme

func TestWindowsKonsolu(t *testing.T) {
	ikili := os.Getenv("CLI_IKILI")
	if ikili == "" {
		if os.Getenv("CLI_ZORUNLU") == "1" {
			t.Fatal("CLI_IKILI verilmedi")
		}
		t.Skip("CLI_IKILI (denenecek program) verilmedi")
	}
	icerik, err := os.ReadFile(ikili)
	if err != nil {
		t.Fatal(err)
	}
	klasor := t.TempDir()
	program := filepath.Join(klasor, "diszort.exe")
	if err := os.WriteFile(program, icerik, 0o755); err != nil {
		t.Fatal(err)
	}

	// Yayın: önce yok; sonra aynı program (sonuna eklenen bayt çalışmasını etkilemez).
	yeniIcerik := append(slices.Clone(icerik), "yeni"...)
	ozet := sha256.Sum256(yeniIcerik)
	var yeniVar atomic.Bool
	yayin := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case !yeniVar.Load():
			http.NotFound(w, r)
		case r.URL.Path == "/surum.json":
			json.NewEncoder(w).Encode(yenisurum.Bilgi{Surum: "v99.01.01_10_00", Commit: "fffffff", Sha256: map[string]string{varlikAdi(): hex.EncodeToString(ozet[:])}})
		case r.URL.Path == "/"+varlikAdi():
			w.Write(yeniIcerik)
		default:
			http.NotFound(w, r)
		}
	}))
	defer yayin.Close()

	s := sahteSunucuAc(t)
	s.grupListesi(`[{"id":"g0","ad":"Oyun","cevrimici":0,"davet":true},{"id":"g1","ad":"Arkadaşlar","cevrimici":1,"davet":false}]`)
	al := func(tur string) map[string]any {
		t.Helper()
		son := time.After(20 * time.Second)
		for {
			select {
			case m := <-s.gelen:
				if m["type"] == tur {
					return m
				}
			case <-son:
				t.Fatalf("sunucuya %s gelmedi", tur)
			}
		}
	}
	baglanti := 0
	girsin := func(anahtar string) {
		t.Helper()
		if m := al("giris"); m["anahtar"] != anahtar || m["ad"] != "taha" && anahtar == "" || s.grubu(baglanti) != "g1" {
			t.Fatalf("giriş (grup %q): %v", s.grubu(baglanti), m)
		}
		s.yolla(t, baglanti, hazirIletisi)
		al("gecmis")
		s.yolla(t, baglanti, fmt.Sprintf(`{"type":"gecmis","kanal":"k1","once":0,"ilk":1,"bitti":true,"mesajlar":[{"id":1,"ad":"zeynep","metin":"Hoş geldin, çığ öşü ĞÜİ","zaman":%d}]}`, time.Now().UnixMilli()))
		baglanti++
	}
	yazi := func(beklenen string) {
		t.Helper()
		if m := al("yazi"); m["metin"] != beklenen {
			t.Fatalf("giden mesaj %q, beklenen %q", m["metin"], beklenen)
		}
	}

	ortam := slices.DeleteFunc(os.Environ(), func(d string) bool {
		ad, _, _ := strings.Cut(strings.ToUpper(d), "=")
		return strings.HasPrefix(ad, "DISZORT_") || ad == "PROMPT" || ad == "NO_COLOR" || ad == "TERM"
	})
	ortam = append(ortam, "DISZORT_INDIRME="+yayin.URL, "PROMPT=HAZIR$G", "NO_PROXY=127.0.0.1")
	k := konsolAc(t, 120, 30, klasor, "cmd.exe /d", ortam)
	istem := func() { // cmd yeni komut bekliyor: son satırda boş istemi
		t.Helper()
		k.bekle("cmd'nin istemi", func(e string) bool { return strings.HasSuffix(strings.TrimRight(e, "\n"), "HAZIR>") })
	}
	istem()

	// İlk açılış: adres sorulur. O sırada ikinci bir Diszort açılmaz.
	k.tusla("diszort")
	k.bas("\r")
	k.gorunsun("ilk açılış", "Adres:")
	ikinci := exec.Command(program, s.adres)
	ikinci.Env = append(slices.Clone(ortam), "DISZORT_BETIK=1")
	if cikti, err := ikinci.CombinedOutput(); err == nil || !strings.Contains(string(cikti), "zaten açık") {
		t.Fatalf("ikinci Diszort: %v %s", err, cikti)
	}
	k.bas(s.adres)
	k.bas("\r")
	k.gorunsun("Arkadaşlar · 1 çevrimiçi", "Hangi grup?")
	k.tusla("arkadaşlar")
	k.bas("\r")
	k.gorunsun("Adın")
	k.tusla("taha")
	k.bas("\r")
	girsin("")
	k.gorunsun("#genel", "Komutlar", "Hoş geldin, çığ öşü ĞÜİ", "Girdin: Arkadaşlar · taha")

	// Yazma: Türkçe harfler, AltGr'li harf, Shift+Enter, yapıştırılan satırlar.
	k.tusla("Merhaba çığ öşü İı")
	k.gorunsun("#genel › Merhaba çığ öşü İı")
	k.bas("\r")
	yazi("Merhaba çığ öşü İı")
	k.olay('Q', '@', sagAlt|solCtrl)
	k.olay(0x0d, '\r', shiftBasi)
	k.tusla("ali")
	k.gorunsun("› @¶ali")
	k.bas("\r")
	yazi("@\nali")
	k.bas("satır 1\rsatır 2\rsatır 3")
	k.gorunsun("satır 1¶satır 2¶satır 3")
	k.bas("\r")
	yazi("satır 1\nsatır 2\nsatır 3")
	if cikti, err := exec.Command("powershell", "-NoProfile", "-Command", `Set-Clipboard -Value "panodan çığ","ikinci satır"`).CombinedOutput(); err != nil {
		t.Fatalf("pano: %v %s", err, cikti)
	}
	k.olay('V', 0x16, solCtrl)
	k.gorunsun("› panodan çığ¶ikinci satır")
	k.bas("\r")
	yazi("panodan çığ\nikinci satır")
	uzun := strings.Repeat("uzun yapıştırma ", 100) + "son"
	k.bas(uzun)
	k.gorunsun("yapıştırma son")
	k.bas("\r")
	yazi(uzun)

	// Komut bölmesi.
	k.bas(altSag)
	k.gorunsun("Alt+←: sohbet")
	k.tusla("durum")
	k.bas("\r")
	k.gorunsun("grup: Arkadaşlar")
	k.bas(altSol)
	k.gorunsun("Alt+→")

	// Dar pencerede yalnızca seçili bölme.
	k.boyut(70, 20)
	k.kaybolsun("Komutlar")
	k.gorunsun("Hoş geldin")
	k.bas(f6)
	k.gorunsun("Komutlar", "grup: Arkadaşlar")
	k.kaybolsun("Hoş geldin")
	k.boyut(120, 30)
	k.gorunsun("Komutlar", "Hoş geldin")

	// Komutlar ayrı bir pencerede de verilir.
	ayri := konsolAc(t, 100, 25, klasor, `"`+program+`" komut`, ortam)
	ayri.gorunsun("Diszort'a bağlandı.")
	ayri.tusla("kanallar")
	ayri.bas("\r")
	ayri.gorunsun("♪ Sesli")

	// /güncelle: program kendini değiştirir, aynı konsolda yeniden başlar; hiçbir tuş kaybolmaz.
	yeniVar.Store(true)
	k.tusla("güncelle")
	k.bas("\r")
	girsin("a")
	ayri.gorunsun("yeniden başlıyor")
	k.gorunsun("#genel", "Komutlar", "Hoş geldin")
	k.tusla("0123456789 abcdefghijklmnopqrstuvwxyz 9876543210")
	k.gorunsun("› 0123456789 abcdefghijklmnopqrstuvwxyz 9876543210")
	k.bas("\r")
	yazi("0123456789 abcdefghijklmnopqrstuvwxyz 9876543210")
	if b, err := os.ReadFile(program); err != nil || sha256.Sum256(b) != ozet {
		t.Fatalf("program güncellenmedi (%v)", err)
	}

	// Ctrl+C: kapanır; konsol cmd'ye eski haliyle kalır.
	k.bas("\x03")
	istem()
	k.tusla("echo bitti%errorlevel%")
	k.bas("\r")
	k.bekle("cmd'nin sürmesi", func(e string) bool { return strings.Contains(e, "\nbitti0") })
	istem()
	ayri.gorunsun("Diszort kapandı.")
	if !ayri.bitsin(5 * time.Second) {
		t.Fatal("Diszort kapanınca komut konsolu kapanmadı")
	}

	// Yeniden açılış: ayarlar durur. Yeni programın içindeki sürüm eskisininki, yayındaki hâlâ daha yeni:
	// açılışta kendiliğinden bir kez daha güncellenir; önceki güncellemede kenara alınan program silinir.
	eskiler := func() []string {
		l, _ := filepath.Glob(filepath.Join(klasor, eskiKalibi))
		return l
	}
	acilsin := func() {
		t.Helper()
		k.tusla("diszort")
		k.bas("\r")
		girsin("a")
		k.gorunsun("#genel", "Komutlar", "Hoş geldin")
	}
	ilk := eskiler()
	if len(ilk) != 1 {
		t.Errorf("/güncelle'nin kenara aldığı eski sürüm: %v", ilk)
	}
	acilsin()
	if l := eskiler(); len(l) != 1 || slices.Equal(l, ilk) {
		t.Errorf("açılıştaki güncellemenin kenara aldığı eski sürüm: %v (önceki %v)", l, ilk)
	}
	k.bas("\x03")
	istem()
	k.gorunsun("Diszort güncelleniyor: ")

	// Yeni sürüm yokken: olduğu gibi açılır, kenarda bir şey kalmaz. Sesli kanaldayken pencere kapatılırsa
	// sunucuya haber gider.
	yeniVar.Store(false)
	acilsin()
	if l := eskiler(); len(l) != 0 {
		t.Errorf("eski sürüm silinmedi: %v", l)
	}
	k.bas(altSag)
	k.tusla("ses Sesli")
	k.bas("\r")
	al("ses-gir")
	s.yolla(t, baglanti-1, `{"type":"ses-girdi","kanal":"s1","kisiler":[]}`)
	k.gorunsun("kanalına girdin")
	go k.kapat()
	al("ses-cik")
	for son := time.Now().Add(5 * time.Second); ; time.Sleep(50 * time.Millisecond) {
		if f, err := os.OpenFile(program, os.O_RDWR, 0); err == nil { // çalışan programın dosyasına yazılamaz
			f.Close()
			break
		}
		if time.Now().After(son) {
			t.Fatal("pencere kapandı, Diszort kapanmadı")
		}
	}
}
