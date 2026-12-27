package main

import (
	"encoding/json"
	"math/rand"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

// Sunucuyla bağlantı (/rtc WebSocket'i; tek bir gruba açılır). Koparsa ses bağlantıları kapatılmaz (ses P2P
// akar); yeniden bağlanınca sesli kanala "devam" denir.

// soket: gidenler sırayla, tek bir goroutine'den yazılır: olay döngüsü ağı beklemez.
type soket struct {
	c     *websocket.Conn
	gid   chan []byte // nil: buraya kadar yazılınca kapan
	kapan sync.Once
	bitti chan struct{}
}

func yeniSoket(c *websocket.Conn) *soket {
	s := &soket{c: c, gid: make(chan []byte, 1024), bitti: make(chan struct{})}
	go func() {
		defer s.kapat()
		for {
			select {
			case veri := <-s.gid:
				s.c.SetWriteDeadline(time.Now().Add(10 * time.Second))
				if veri == nil || s.c.WriteMessage(websocket.TextMessage, veri) != nil {
					return
				}
			case <-s.bitti:
				return
			}
		}
	}()
	return s
}

func (s *soket) gonder(v map[string]any) {
	if veri, err := json.Marshal(v); err == nil {
		s.sirala(veri)
	}
}

func (s *soket) sirala(veri []byte) {
	select {
	case s.gid <- veri:
	default:
		s.kapat() // bağlantı tıkandı: yeniden bağlanılır
	}
}

func (s *soket) kapat() {
	s.kapan.Do(func() {
		close(s.bitti)
		s.c.Close()
	})
}

// bitir: sıradakiler (yazılan mesaj, kanaldan çıkış) yazılınca kapat; en çok yarım saniye beklenir.
func (s *soket) bitir() {
	s.sirala(nil)
	select {
	case <-s.bitti:
	case <-time.After(500 * time.Millisecond):
		s.kapat()
	}
}

func (u *Uygulama) wsAdresi() string {
	a := u.ayar.Sunucu
	yol := "/rtc?grup=" + url.QueryEscape(u.grup.ID)
	if strings.HasPrefix(a, "https://") {
		return "wss://" + strings.TrimPrefix(a, "https://") + yol
	}
	return "ws://" + strings.TrimPrefix(a, "http://") + yol
}

func (u *Uygulama) baglan() {
	if u.yenidenZaman != nil {
		u.yenidenZaman.Stop()
		u.yenidenZaman = nil
	}
	if u.ws != nil {
		u.ws.kapat()
		u.ws = nil
	}
	u.durduruldu = false
	u.baglanma++
	bu := u.baglanma
	adres := u.wsAdresi()
	koken := u.ayar.Sunucu
	go func() {
		d := websocket.Dialer{Proxy: http.ProxyFromEnvironment, HandshakeTimeout: 10 * time.Second}
		baslik := http.Header{}
		baslik.Set("Origin", koken)
		baslik.Set("User-Agent", "Diszort-CLI/"+surum)
		c, _, err := d.Dial(adres, baslik)
		u.calistir(func() {
			if bu != u.baglanma || u.durduruldu {
				// Bu arada yeni bir denemeye başlandı ya da vazgeçildi.
				if err == nil {
					c.Close()
				}
				return
			}
			if err != nil {
				u.gunluk("bağlanılamadı: " + err.Error())
				u.baglantiKoptu()
				return
			}
			c.SetReadLimit(1 << 20)
			s := yeniSoket(c)
			u.ws = s
			u.sonSunucu = time.Now()
			s.gonder(map[string]any{"type": "giris", "ad": u.girisAdi, "id": u.sekme, "anahtar": u.grupAyari().Anahtar, "ses": u.sesKanal})
			go u.oku(s)
		})
	}()
}

func (u *Uygulama) oku(s *soket) {
	for {
		_, veri, err := s.c.ReadMessage()
		if err != nil {
			u.calistir(func() {
				if u.ws == s {
					u.ws = nil
					u.baglantiKoptu()
				}
			})
			return
		}
		var m Gelen
		if json.Unmarshal(veri, &m) != nil || m.Type == "" {
			continue
		}
		u.calistir(func() {
			if u.ws == s {
				u.iletiGeldi(m)
			}
		})
	}
}

// gonder: sunucuya ileti (bağlı değilse düşer).
func (u *Uygulama) gonder(v map[string]any) {
	if u.ws != nil && u.bagli {
		u.ws.gonder(v)
	}
}

func (u *Uygulama) baglantiKoptu() {
	onceki := u.bagli
	u.bagli = false
	if u.durduruldu {
		return
	}
	if u.sesGirisi != "" {
		u.sesGirisiBasarisiz() // yanıtı artık gelmez
	}
	if u.bekleyenIstek {
		u.bekleyenIstek = false
		u.adSor("Bağlantı koptu; istek düştü. Tekrar dene.")
		return
	}
	if onceki {
		ek := ""
		if u.sesKanal != "" {
			ek = " (ses sürüyor)"
		}
		u.durum("Sunucu bağlantısı koptu; yeniden bağlanılıyor…"+ek, true)
	}
	u.yenidenBaglanmayiPlanla(0)
}

var yenidenTakvim = []int{500, 1000, 1000, 2000, 2000, 4000, 8000, 15000}

func (u *Uygulama) yenidenBaglanmayiPlanla(bekle time.Duration) {
	if u.yenidenZaman != nil {
		u.yenidenZaman.Stop()
	}
	if bekle == 0 {
		ms := yenidenTakvim[min(u.yenidenDene, len(yenidenTakvim)-1)]
		u.yenidenDene++
		bekle = time.Duration(float64(ms)*(0.8+rand.Float64()*0.4)) * time.Millisecond
	}
	if !u.oturumVardi && u.yenidenDene > 3 {
		u.durum("Sunucuya ulaşılamıyor; yeniden deneniyor…", true)
	}
	bu := u.baglanma
	u.yenidenZaman = u.sonra(bekle, func() {
		if !u.durduruldu && bu == u.baglanma {
			u.baglan()
		}
	})
}

var canlilikYaniti = 10 * time.Second // yoklamanın yanıtına tanınan süre

// canlilikDenetle: sunucudan uzun süre ses çıkmadıysa yokla. Girişin yanıtı ve kapıdaki karar beklenirken de:
// o sırada kopan bağlantıyı TCP dakikalarca fark etmeyebilir.
func (u *Uygulama) canlilikDenetle() {
	if time.Since(u.sonSunucu) > 25*time.Second {
		u.yokla()
	}
}

// yokla: yanıt gelmezse bağlantı ölüdür; bırakılıp yeniden kurulur.
func (u *Uygulama) yokla() {
	if u.ws == nil || u.canlilik != nil {
		return
	}
	s, bas := u.ws, time.Now()
	s.gonder(map[string]any{"type": "ping"})
	u.canlilik = u.sonra(canlilikYaniti, func() {
		u.canlilik = nil
		if u.ws == s && u.sonSunucu.Before(bas) {
			s.kapat()
			u.ws = nil
			u.baglantiKoptu()
		}
	})
}
