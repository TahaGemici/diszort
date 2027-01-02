package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path"
	"path/filepath"
	"strconv"
	"sync"
	"syscall"
	"time"

	"github.com/TahaGemici/diszort/web"
	"github.com/TahaGemici/diszort/yenisurum"
	"github.com/gorilla/websocket"
)

type sunucu struct {
	a           *ayarlar
	turn        *turnSunucusu
	grupKlasoru string
	dosyalar    map[string]*webDosyasi
	taniGunlugu *log.Logger
	bekci       io.Writer // başında bekçi varsa ona (bekci_linux.go)

	// kilit: bütün gruplar, bağlantılar ve veritabanları tek kilidin altındadır: her ileti baştan sona
	// tek başına işlenir. Kilit tutulurken ağ beklenmez (baglanti.yaz).
	kilit     sync.Mutex
	gruplar   map[string]*grup // kimlik → grup
	konsol    bool             // terminalden yanıt yazılabiliyor (konsol.go)
	istekNo   int              // kapıyı son çalanın numarası
	kapaniyor bool

	birKezler struct {
		sync.Mutex
		son map[string]string
	}
}

// birKez: aynı konuda aynı hata art arda günlüğe yazılmaz; "" = düzeldi.
func (s *sunucu) birKez(konu, metin string) {
	s.birKezler.Lock()
	defer s.birKezler.Unlock()
	if s.birKezler.son[konu] != metin {
		s.birKezler.son[konu] = metin
		if metin != "" {
			log.Print(metin)
		}
	}
}

// seste: sesli kanallardaki kişi sayısı (askıdakiler dahil).
func (s *sunucu) seste() (n int) {
	for _, g := range s.gruplar {
		n += len(g.koltuklar)
	}
	return
}

func (s *sunucu) sesteDegisti() {
	if s.bekci != nil {
		fmt.Fprintf(s.bekci, "seste %d\n", s.seste())
	}
}

// ---------------------------------------------------------------- HTTP

type webDosyasi struct {
	govde     []byte
	tur, etag string
}

var turler = map[string]string{
	".html": "text/html; charset=utf-8",
	".js":   "text/javascript; charset=utf-8",
	".css":  "text/css; charset=utf-8",
	".svg":  "image/svg+xml",
	".ico":  "image/x-icon",
	".png":  "image/png",
	".txt":  "text/plain; charset=utf-8",
	".wasm": "application/wasm",

	".webmanifest": "application/manifest+json",
}

// programlar: sayfadaki indirme bağlantıları (web/uygulamalar.js). Sunucunun kendini güncellediği yayına yönlenir.
var programlar = map[string]string{
	"/indir/linux":   "diszort-linux-x64",
	"/indir/windows": "diszort-windows-x64.exe",
}

func webDosyalari() map[string]*webDosyasi {
	sonuc := map[string]*webDosyasi{}
	girdiler, _ := fs.ReadDir(web.Dosyalar, ".")
	for _, g := range girdiler {
		govde, err := web.Dosyalar.ReadFile(g.Name())
		if err != nil {
			panic(err)
		}
		ozet := sha256.Sum256(govde)
		sonuc["/"+g.Name()] = &webDosyasi{govde, turler[path.Ext(g.Name())], `"` + base64.RawURLEncoding.EncodeToString(ozet[:16]) + `"`}
	}
	sonuc["/"] = sonuc["/index.html"]
	return sonuc
}

// betikOzeti: index.html'in içine yazılı tek betik (gerisi dosyalarda). Tarayıcı onu ancak özeti CSP'deyse çalıştırır.
func betikOzeti() string {
	sayfa, _ := web.Dosyalar.ReadFile("index.html")
	_, betik, _ := bytes.Cut(sayfa, []byte("<script>"))
	betik, _, _ = bytes.Cut(betik, []byte("</script>"))
	ozet := sha256.Sum256(betik)
	return "'sha256-" + base64.StdEncoding.EncodeToString(ozet[:]) + "'"
}

var guvenlikBasliklari = map[string]string{
	"X-Content-Type-Options": "nosniff",
	"Referrer-Policy":        "no-referrer",
	// camera=() bilerek yazılmadı: Chrome ekran paylaşımında (getDisplayMedia) kamera kuralına da bakıyor ve
	// her paylaşımda "Permissions policy violation: camera" hatası basıyor. Kamera hiç istenmez.
	"Permissions-Policy": "microphone=(self), display-capture=(self), geolocation=()",
	// 'wasm-unsafe-eval': yalnızca WebAssembly derlemesine izin verir (mikrofonun gürültü bastırması RNNoise,
	// web/gurultu.js); JavaScript eval'i yine kapalı.
	"Content-Security-Policy": "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' " + betikOzeti() + "; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; " +
		"media-src 'self' blob:; connect-src 'self' wss: ws:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
}

func (s *sunucu) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	for ad, deger := range guvenlikBasliklari {
		w.Header().Set(ad, deger)
	}
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		http.Error(w, "İzin yok", http.StatusMethodNotAllowed)
		return
	}
	switch r.URL.Path {
	case "/rtc":
		s.rtc(w, r)
		return
	case "/gruplar":
		s.kilit.Lock()
		liste := s.grupListesi()
		s.kilit.Unlock()
		jsonYanit(w, o{"gruplar": liste})
		return
	case "/saglik":
		s.kilit.Lock()
		govde := s.saglik()
		s.kilit.Unlock()
		jsonYanit(w, govde)
		return
	}
	if dosya := programlar[r.URL.Path]; dosya != "" {
		// Windows, inen dosyanın yanına geldiği siteyi yazar; program hangi sunucuya bağlanacağını ondan anlar
		// (gui/sunucu.go).
		w.Header().Set("Referrer-Policy", "origin")
		http.Redirect(w, r, yenisurum.Calisan{Depo: depo}.Adres()+"/"+dosya, http.StatusFound)
		return
	}
	d := s.dosyalar[r.URL.Path]
	if d == nil {
		http.Error(w, "Bulunamadı", http.StatusNotFound)
		return
	}
	// no-cache: tarayıcı saklar ama her seferinde sorar; güncellemeden sonra eski sayfa kalmaz.
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("ETag", d.etag)
	w.Header().Set("Content-Type", d.tur)
	if r.Header.Get("If-None-Match") == d.etag {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	w.Header().Set("Content-Length", strconv.Itoa(len(d.govde)))
	w.Write(d.govde) // HEAD'de gövde gönderilmez (net/http)
}

func jsonYanit(w http.ResponseWriter, govde any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Write(append(jsonYaz(govde), '\n'))
}

type grupOzeti struct {
	ID        string `json:"id"`
	Ad        string `json:"ad"`
	Cevrimici int    `json:"cevrimici"`
}

func (s *sunucu) grupListesi() []grupOzeti {
	liste := []grupOzeti{}
	for _, g := range s.gruplar {
		liste = append(liste, grupOzeti{g.id, g.ad, len(g.icerde)})
	}
	turkceSirala(liste, func(g grupOzeti) string { return g.Ad + "\x00" + g.ID })
	return liste
}

func (s *sunucu) saglik() o {
	cevrimici := 0
	for _, g := range s.gruplar {
		cevrimici += len(g.icerde)
	}
	disIP, _ := s.turn.adres()
	return o{
		"durum": "tamam", "surum": surum, "grup": len(s.gruplar), "cevrimici": cevrimici, "seste": s.seste(),
		"disIp": disIP, // STUN/TURN'ün duyurduğu adres (yanlışsa doğrudan bağlanamayanların sesi kurulmaz)
	}
}

// ---------------------------------------------------------------- zamanlı işler

func (s *sunucu) arada(sure time.Duration, is func(g *grup)) {
	for range time.Tick(sure) {
		s.kilit.Lock()
		if s.kapaniyor {
			s.kilit.Unlock()
			return
		}
		for _, g := range s.gruplar {
			is(g)
		}
		s.kilit.Unlock()
	}
}

func nabizYokla(g *grup) {
	for b := range g.baglantilar {
		if b.canli.Swap(false) {
			b.kacirdi = 0
		} else if b.kacirdi++; b.kacirdi >= nabizToleransi {
			b.kopar()
			continue
		}
		b.yaz(nil)
	}
}

// ---------------------------------------------------------------- açılış ve kapanış

// calistir: sunucu; kapanana kadar dönmez.
func calistir(a *ayarlar) error {
	s := &sunucu{a: a, gruplar: map[string]*grup{}, dosyalar: webDosyalari(), grupKlasoru: filepath.Join(a.klasor, "gruplar")}
	s.birKezler.son = map[string]string{}
	s.taniGunlugu = log.New(&sinirliDosya{yol: filepath.Join(a.klasor, "tani.log")}, "", log.LstdFlags)
	if _, err := os.Stat(s.grupKlasoru); errors.Is(err, fs.ErrNotExist) {
		if err := os.MkdirAll(s.grupKlasoru, 0o700); err != nil {
			return fmt.Errorf("gruplar klasörü açılamadı: %w", err)
		}
	}
	// Dinlemek ilk iş: bir kopyası zaten çalışıyorsa gruplara dokunmadan çıkılır.
	dinleyici, err := net.Listen("tcp", net.JoinHostPort(a.host, strconv.Itoa(a.port)))
	if err != nil {
		return fmt.Errorf("%w (başka bir Diszort çalışıyor olabilir; başka bir kapı için ayarlar.txt'e PORT=… yaz)", err)
	}
	if s.turn, err = turnBaslat(a); err != nil {
		return fmt.Errorf("STUN/TURN açılamadı: %w (başka bir Diszort ya da coturn çalışıyor olabilir)", err)
	}
	s.turn.disIPHazirla(a.disIP)
	terminalSinyalleri()
	if f := bekciyeYaz(); f != nil {
		s.bekci = f
	}

	s.konsol = true
	go s.konsoluOku()
	s.klasoreBak()
	h := &http.Server{Handler: s, ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 2 * time.Minute, ErrorLog: log.New(io.Discard, "", 0)}
	go h.Serve(dinleyici)
	go func() {
		for range time.Tick(klasoreBakma) {
			s.klasoreBak()
		}
	}()
	go s.arada(nabizAraligi, func(g *grup) { nabizYokla(g); g.kapiyaBak() })
	go s.arada(eskiSilmeSure, func(g *grup) {
		if err := g.eskileriSil(time.Now()); err != nil {
			g.logla("eski mesajlar silinemedi: %v", err)
		}
	})

	log.Printf("Diszort çalışıyor: http://%s  (sürüm %s)", dinleyici.Addr(), surum)
	s.kilit.Lock()
	grupYok := len(s.gruplar) == 0
	s.kilit.Unlock()
	if grupYok {
		log.Printf("Henüz grup yok. Açmak için: mkdir '%s'", filepath.Join(s.grupKlasoru, "Grubun Adı"))
	}
	if s.bekci != nil {
		fmt.Fprintln(s.bekci, "hazir")
	}

	sinyal := make(chan os.Signal, 1)
	kapanmaSinyalleri(sinyal)
	log.Printf("Kapanıyor (%s)", sinyalAdi(<-sinyal))
	s.kapat(h)
	return nil
}

func kapanmaSinyalleri(c chan os.Signal) {
	signal.Notify(c, syscall.SIGTERM)
	// Ctrl+C ve terminalin kapanması, yok sayılacaksa (nohup; bekçinin çocuğu) öyle kalsın.
	for _, s := range []os.Signal{syscall.SIGINT, syscall.SIGHUP} {
		if !signal.Ignored(s) {
			signal.Notify(c, s)
		}
	}
}

func sinyalAdi(s os.Signal) string {
	return map[os.Signal]string{syscall.SIGINT: "SIGINT", syscall.SIGTERM: "SIGTERM", syscall.SIGHUP: "SIGHUP"}[s]
}

func (s *sunucu) kapat(h *http.Server) {
	s.kilit.Lock()
	s.kapaniyor = true
	var acik []*baglanti
	for _, g := range s.gruplar {
		for b := range g.baglantilar {
			acik = append(acik, b)
			b.bitir(websocket.CloseGoingAway, "sunucu kapanıyor")
		}
		g.kapali = true
		g.db.Close()
	}
	s.kilit.Unlock()
	sure, bitir := context.WithTimeout(context.Background(), 1500*time.Millisecond)
	defer bitir()
	h.Shutdown(sure)
	for _, b := range acik {
		select {
		case <-b.bitti:
		case <-sure.Done():
		}
	}
	s.turn.kapat()
}

// ---------------------------------------------------------------- günlük dosyası

// sinirliDosya: büyüyünce baştan başlar; bir önceki .1 adıyla kalır.
type sinirliDosya struct {
	yol   string
	f     *os.File
	boyut int64
}

const enBuyukGunluk = 10 << 20

func (d *sinirliDosya) Write(p []byte) (int, error) {
	if d.f != nil && d.boyut+int64(len(p)) > enBuyukGunluk {
		d.f.Close()
		d.f = nil
		os.Rename(d.yol, d.yol+".1")
	}
	if d.f == nil {
		f, err := os.OpenFile(d.yol, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
		if err != nil {
			return 0, err
		}
		b, err := f.Stat()
		if err != nil {
			f.Close()
			return 0, err
		}
		d.f, d.boyut = f, b.Size()
	}
	n, err := d.f.Write(p)
	d.boyut += int64(n)
	return n, err
}
