package main

import (
	"encoding/json"
	"log"
	"net"
	"net/http"
	"net/netip"
	"runtime/debug"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode/utf8"

	"github.com/gorilla/websocket"
)

const (
	enUzunIleti = 64 << 10
	// Giriş yapmayan ve kapıda da beklemeyen bağlantı bu kadar durabilir (boş bağlantı birikmesin).
	girissizSure = time.Minute
	// Kopan bağlantılar (telefon uykuya geçti, ağ değişti…) bu aralıkla yoklanır. Telefonlar arka planda ağı
	// bir süre bekletebilir (pil tasarrufu): tek kaçırılan yoklamada düşürmek sesli kanaldakini gereksiz yere
	// koparırdı. Art arda nabizToleransi yoklamaya (~45 sn) hiç yanıt vermeyen düşürülür (sesli kanaldaysa
	// yeri sesAski boyunca askıda kalır).
	nabizAraligi   = 15 * time.Second
	nabizToleransi = 3
	// Okumayan istemciye birikebilecek ileti (bayt); aşan düşürülür.
	enCokBirikme = 4 << 20
)

// o: istemciye giden ileti (JSON nesnesi).
type o = map[string]any

// baglanti: bir istemcinin WebSocket bağlantısı. Hangi gruba açıldığı baştan bellidir (/rtc?grup=…) ve
// değişmez. ad doluysa kişi içeridedir. Alanları sunucunun kilidi altındadır; canli ve kuyruk hariç.
type baglanti struct {
	ws     *websocket.Conn
	g      *grup
	ip     string
	acilis time.Time

	ad       string // "" = giriş yapmadı
	kimlik   string // istemcinin sekmesi
	istek    *istek // kapıda bekleyen isteği
	sessiz   bool
	sagir    bool
	koltuk   *koltuk         // sesli kanaldaki yeri
	sunulan  map[string]bool // şu an sunduğu dosyalar (P2P)
	sayaclar map[string]*sayac
	kacirdi  int // yanıtsız kalan yoklama

	canli atomic.Bool
	// Giden iletiler: sunucu kilidi tutulurken ağ beklenmez.
	kuyruk struct {
		sync.Mutex
		iletiler [][]byte // nil = yoklama
		bayt     int
		kapanis  []byte // doluysa: kuyruk boşalınca bununla kapat
	}
	uyan  chan struct{}
	bitti chan struct{}
}

var yukseltici = websocket.Upgrader{
	HandshakeTimeout: 10 * time.Second,
	// Kimlik çerezle değil iletideki anahtarla taşınır: başka bir sitenin açtığı bağlantı bir şeye erişemez.
	CheckOrigin: func(*http.Request) bool { return true },
}

// istemciIP: ters vekilin (Caddy) arkasındayken ziyaretçinin adresi vekilin yazdığı başlıktadır. Başlığa
// yalnızca bağlantı bu makineden ya da iç ağdan geliyorsa bakılır (dışarıdan gelen kendisi yazabilir).
func istemciIP(r *http.Request) string {
	ip, _, _ := net.SplitHostPort(r.RemoteAddr)
	if a, err := netip.ParseAddr(ip); err == nil && (a.Unmap().IsLoopback() || a.Unmap().IsPrivate()) {
		if ilk, _, _ := strings.Cut(r.Header.Get("X-Forwarded-For"), ","); strings.TrimSpace(ilk) != "" {
			return strings.TrimSpace(ilk)
		}
	}
	return ip
}

func (s *sunucu) rtc(w http.ResponseWriter, r *http.Request) {
	ws, err := yukseltici.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	b := &baglanti{ws: ws, ip: istemciIP(r), acilis: time.Now(), sayaclar: map[string]*sayac{}, uyan: make(chan struct{}, 1), bitti: make(chan struct{})}
	b.canli.Store(true)
	go b.yazici()

	s.kilit.Lock()
	b.g = s.gruplar[r.URL.Query().Get("grup")]
	if b.g != nil && !s.kapaniyor {
		b.g.baglantilar[b] = true
	}
	s.kilit.Unlock()
	if b.g == nil {
		// Tarayıcı, kurulamayan WebSocket'in nedenini sayfaya söylemez: önce kurulur, sonra söylenir.
		b.gonder(o{"type": "giris-red", "kod": "grup-yok", "message": "Bu grup artık yok."})
		b.bitir(websocket.ClosePolicyViolation, "grup yok")
	}
	b.oku()
}

func (b *baglanti) oku() {
	defer func() {
		close(b.bitti)
		b.ws.Close()
		if b.g != nil {
			b.g.s.kilit.Lock()
			defer b.g.s.kilit.Unlock()
			b.g.baglantiKoptu(b)
		}
	}()
	b.ws.SetReadLimit(enUzunIleti)
	b.ws.SetPongHandler(func(string) error { b.canli.Store(true); return nil })
	for {
		tur, veri, err := b.ws.ReadMessage()
		if err != nil {
			return
		}
		b.canli.Store(true) // istemciden gelen her ileti de yaşadığını gösterir
		// Geçersiz UTF-8 ötekilere olduğu gibi iletilse onların bağlantısını kapatırdı.
		var m ileti
		if tur != websocket.TextMessage || b.g == nil || !utf8.Valid(veri) || json.Unmarshal(veri, &m) != nil {
			continue
		}
		b.isle(m)
	}
}

// girissizIletiler: bunların dışındaki her ileti oturum ister; denetim tek yerdedir (isle), yeni eklenen
// bir ileti türü yanlışlıkla herkese açık kalmasın.
var girissizIletiler = map[string]bool{"giris": true, "giris-iptal": true, "ping": true}

// Girişsiz gelince yanıtsız atlananlar: kullanıcının isteği değil, arka planda akanlar (WebRTC tanışması,
// durum bildirimleri). Yeniden bağlanan istemci bunları 'hazir' gelmeden yollayabilir; hata görmesin.
var sessizceAtlananlar = map[string]bool{
	"sdp": true, "ice": true, "yenile": true, "izle": true, "yayin": true, "sessiz": true, "yaziyor": true, "ses-cik": true,
	"dosya-sun": true, "dosya-sinyal": true, "ice-iste": true, "tani": true, "olcum": true, "olcumler": true,
}

func (b *baglanti) isle(m ileti) {
	tur := m.metin("type")
	is := isleyiciler[tur]
	if is == nil {
		return
	}
	b.g.s.kilit.Lock()
	defer b.g.s.kilit.Unlock()
	if b.g.kapali {
		return
	}
	if b.ad == "" && !girissizIletiler[tur] {
		if !sessizceAtlananlar[tur] {
			b.gonder(o{"type": "hata", "message": "Önce giriş yap.", "kod": "giris-gerekli"})
		}
		return
	}
	// Bir iletideki beklenmedik hata sunucuyu (ve herkesin bağlantısını) düşürmesin.
	defer func() {
		if h := recover(); h != nil {
			log.Printf("[%s] %s: beklenmeyen hata: %v\n%s", b.g.ad, tur, h, debug.Stack())
			b.hata("Sunucuda bir hata oldu; tekrar dene.")
		}
	}()
	is(b, m)
}

// ---------------------------------------------------------------- gönderme

func jsonYaz(v any) []byte {
	veri, err := json.Marshal(v)
	if err != nil {
		panic(err)
	}
	return veri
}

func (b *baglanti) gonder(ileti any) { b.yaz(jsonYaz(ileti)) }

// hata: kullanıcıya gösterilecek ileti; ek: istemcinin ayrıca davranacağı kod.
func (b *baglanti) hata(ileti string) { b.gonder(o{"type": "hata", "message": ileti}) }

func (b *baglanti) hataKodlu(kod, ileti string) {
	b.gonder(o{"type": "hata", "message": ileti, "kod": kod})
}

func (b *baglanti) yaz(veri []byte) {
	b.kuyruk.Lock()
	defer b.kuyruk.Unlock()
	if b.kuyruk.kapanis != nil {
		return
	}
	if b.kuyruk.bayt += len(veri); b.kuyruk.bayt > enCokBirikme {
		b.kopar()
		return
	}
	b.kuyruk.iletiler = append(b.kuyruk.iletiler, veri)
	b.uyandir()
}

func (b *baglanti) uyandir() {
	select {
	case b.uyan <- struct{}{}:
	default:
	}
}

// bitir: kuyruktakiler gittikten sonra bağlantıyı kapat.
func (b *baglanti) bitir(kod int, neden string) {
	b.kuyruk.Lock()
	defer b.kuyruk.Unlock()
	if b.kuyruk.kapanis == nil {
		b.kuyruk.kapanis = websocket.FormatCloseMessage(kod, neden)
	}
	b.uyandir()
}

// kopar: bağlantıyı hemen, beklemeden kapat.
func (b *baglanti) kopar() { b.ws.UnderlyingConn().Close() }

func (b *baglanti) yazici() {
	defer b.kopar()
	for {
		select {
		case <-b.uyan:
		case <-b.bitti:
			return
		}
		b.kuyruk.Lock()
		iletiler, kapanis := b.kuyruk.iletiler, b.kuyruk.kapanis
		b.kuyruk.iletiler, b.kuyruk.bayt = nil, 0
		b.kuyruk.Unlock()
		for _, veri := range iletiler {
			b.ws.SetWriteDeadline(time.Now().Add(nabizToleransi * nabizAraligi))
			tur := websocket.TextMessage
			if veri == nil {
				tur = websocket.PingMessage
			}
			if b.ws.WriteMessage(tur, veri) != nil {
				return
			}
		}
		if kapanis != nil {
			b.ws.WriteControl(websocket.CloseMessage, kapanis, time.Now().Add(time.Second))
			// Karşı taraf da kapatsın; kapatmazsa bekleme.
			select {
			case <-b.bitti:
			case <-time.After(time.Second):
			}
			return
		}
	}
}

// ---------------------------------------------------------------- hız sınırı

// sayac: son pencere içindeki deneme sayısı.
type sayac struct {
	bas  time.Time
	adet int
}

// hiz: bu türden işlem pencere içinde sınırı aşmadıysa true.
func (b *baglanti) hiz(ad string, pencere time.Duration, sinir int) bool {
	s := b.sayaclar[ad]
	if s == nil || time.Since(s.bas) > pencere {
		s = &sayac{bas: time.Now()}
		b.sayaclar[ad] = s
	}
	s.adet++
	return s.adet <= sinir
}
