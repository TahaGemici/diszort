package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

// Denemelerin ortak yardımcıları: terminalsiz bir uygulama, sahte sunucu, olay döngüsünü elle yürütme.

// denemeUygulamasi: terminalsiz, sunucusuz bir tam ekran uygulaması (çizim denemeleri için).
func denemeUygulamasi(t *testing.T) *Uygulama {
	t.Helper()
	t.Setenv("NO_COLOR", "")
	t.Setenv("TERM", "xterm-256color")
	u := yeniUygulama(&Ayar{Sunucu: "https://sohbet.ornek.com", Ses: varsayilanSes(), yol: filepath.Join(t.TempDir(), "diszort.json")}, false)
	u.grup = Grup{ID: "g1", Ad: "Arkadaşlar"}
	u.ben = "taha"
	u.bagli, u.oturumVardi = true, true
	u.kanallar = []Kanal{
		{ID: "k1", Ad: "genel", Tur: "yazi"},
		{ID: "k2", Ad: "oyun", Tur: "yazi"},
		{ID: "s1", Ad: "Sesli Sohbet", Tur: "ses", Kisiler: []SesKisi{{Ad: "zeynep"}, {Ad: "ali", Sessiz: true, Yayin: &YayinBilgi{Goruntu: true}}}},
	}
	u.kimler = []string{"taha", "zeynep", "ali"}
	u.aktifKanal = "k1"
	u.okunmamis["k2"] = 3
	simdi := time.Now().UnixMilli()
	for i := 0; i < 60; i++ {
		u.mesajlar = append(u.mesajlar, Mesaj{ID: int64(i + 1), Ad: []string{"zeynep", "ali", "taha"}[i%3], Metin: fmt.Sprintf("mesaj %d: biraz uzunca bir yazı ki satırlar bölünsün ve çizimin taşmadığı görülsün", i), Zaman: simdi - int64(60-i)*60000})
	}
	return u
}

// gidenleriTut: gerçek bağlantı olmadan, uygulamanın sunucuya yolladıkları.
func gidenleriTut(u *Uygulama) func() []map[string]any {
	s := &soket{gid: make(chan []byte, 1024), bitti: make(chan struct{})}
	u.ws = s
	return func() (liste []map[string]any) {
		for {
			select {
			case veri := <-s.gid:
				var m map[string]any
				json.Unmarshal(veri, &m)
				liste = append(liste, m)
			default:
				return liste
			}
		}
	}
}

func turleri(liste []map[string]any, tur string) (l []map[string]any) {
	for _, m := range liste {
		if m["type"] == tur {
			l = append(l, m)
		}
	}
	return l
}

// islet: olay döngüsünün işini yap (denemede döngü yok): sıradakiler bitene kadar.
func islet(u *Uygulama) {
	for {
		select {
		case f := <-u.is:
			f()
		default:
			return
		}
	}
}

// donene: koşul olana kadar olay döngüsünü çalıştır.
func donene(t *testing.T, u *Uygulama, ne string, kosul func() bool) {
	t.Helper()
	son := time.After(5 * time.Second)
	for !kosul() {
		select {
		case f := <-u.is:
			f()
		case <-time.After(5 * time.Millisecond):
		case <-son:
			t.Fatalf("olmadı: %s", ne)
		}
	}
}

// sureli: f en çok sure kadar sürer (sonsuz döngü denemeyi kilitlemesin).
func sureli(t *testing.T, sure time.Duration, ne string, f func()) {
	t.Helper()
	bitti := make(chan struct{})
	go func() {
		defer close(bitti)
		f()
	}()
	select {
	case <-bitti:
	case <-time.After(sure):
		t.Fatalf("%s: %v içinde bitmedi", ne, sure)
	}
}

// gelsin: sunucudan bu JSON gelmiş gibi.
func gelsin(t *testing.T, u *Uygulama, ham string, a ...any) {
	t.Helper()
	var m Gelen
	if err := json.Unmarshal([]byte(fmt.Sprintf(ham, a...)), &m); err != nil {
		t.Fatal(err)
	}
	u.iletiGeldi(m)
}

// coz: iletinin bir alanını türüne çevir.
func coz[T any](v any) (x T) {
	b, _ := json.Marshal(v)
	json.Unmarshal(b, &x)
	return x
}

// yaz: yazma satırına yazıp Enter.
func yaz(e *TamEkran, s string) {
	e.girdi.koy(s)
	e.gonder()
}

// ekrani: sohbet bölmesinde görünenler. komutlarda: komut bölmesine yazılanlar (sonra silinir).
func ekrani(u *Uygulama) string {
	satirlar, _ := u.ekran.olustur()
	return renksiz(strings.Join(satirlar, "\n"))
}

func komutlarda(u *Uygulama) string {
	s := renksiz(strings.Join(u.ekran.bolme.satirlar, "\n"))
	u.ekran.bolme.satirlar = nil
	return s
}

func gorunsun(t *testing.T, u *Uygulama, ne string) {
	t.Helper()
	son := ""
	defer func() {
		if t.Failed() {
			t.Logf("ekran:\n%s", son)
		}
	}()
	donene(t, u, "ekranda "+ne, func() bool { son = ekrani(u); return strings.Contains(son, ne) })
}

// sahteSunucu: /rtc: gelen iletileri verir, bağlantıları (hangi gruba açıldıklarını da) tutar; /gruplar:
// verilen liste.
type sahteSunucu struct {
	adres    string
	gelen    chan map[string]any
	mu       sync.Mutex
	baglar   []*websocket.Conn
	gruplari []string
	acik     int
	gruplar  string // "" : /gruplar yanıt vermez (503)
}

func sahteSunucuAc(t *testing.T) *sahteSunucu {
	t.Helper()
	s := &sahteSunucu{gelen: make(chan map[string]any, 256)}
	yukselt := websocket.Upgrader{CheckOrigin: func(*http.Request) bool { return true }}
	h := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/gruplar" {
			s.mu.Lock()
			defer s.mu.Unlock()
			if s.gruplar == "" {
				w.WriteHeader(http.StatusServiceUnavailable)
			}
			fmt.Fprintf(w, `{"gruplar":%s}`, s.gruplar)
			return
		}
		c, err := yukselt.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		s.mu.Lock()
		s.baglar = append(s.baglar, c)
		s.gruplari = append(s.gruplari, r.URL.Query().Get("grup"))
		s.acik++
		s.mu.Unlock()
		for {
			var m map[string]any
			if c.ReadJSON(&m) != nil {
				break
			}
			s.gelen <- m
		}
		c.Close()
		s.mu.Lock()
		s.acik--
		s.mu.Unlock()
	}))
	t.Cleanup(h.Close)
	s.adres = h.URL
	return s
}

func (s *sahteSunucu) grupListesi(json string) {
	s.mu.Lock()
	s.gruplar = json
	s.mu.Unlock()
}

// grubu: i. bağlantı hangi gruba açıldı.
func (s *sahteSunucu) grubu(i int) string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.gruplari[i]
}

func (s *sahteSunucu) sayilar() (toplam, acik int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.baglar), s.acik
}

func (s *sahteSunucu) yolla(t *testing.T, i int, ham string) {
	t.Helper()
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.baglar[i].WriteMessage(websocket.TextMessage, []byte(ham)); err != nil {
		t.Fatal(err)
	}
}

func (s *sahteSunucu) bekle(t *testing.T, u *Uygulama, tur string) map[string]any {
	t.Helper()
	var bulunan map[string]any
	donene(t, u, tur+" gelmedi", func() bool {
		for {
			select {
			case m := <-s.gelen:
				if m["type"] == tur {
					bulunan = m
					return true
				}
			default:
				return false
			}
		}
	})
	return bulunan
}

const hazirIletisi = `{"type":"hazir","ad":"taha","grup":{"id":"g1","ad":"Arkadaşlar"},"anahtar":"a","kanallar":[{"id":"k1","ad":"genel","tur":"yazi"},{"id":"s1","ad":"Sesli","tur":"ses"}],"kimler":[],"beyazListeAdlari":["ali","taha","zeynep"]}`
