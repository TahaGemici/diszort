package main

import (
	"encoding/json"
	"fmt"
	"math/rand"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
	"github.com/pion/webrtc/v4"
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

// ---------------------------------------------------------------- oturum

func (u *Uygulama) oturumHazir(m Gelen) {
	if u.sunucuSurumu != "" && m.Surum != u.sunucuSurumu {
		u.durum("Sunucu güncellendi ("+m.Surum+").", false)
		if u.ekran != nil {
			go u.guncellemeyeBak()
		}
	}
	u.sunucuSurumu = m.Surum
	ilk := !u.oturumVardi
	turnYenilendi := u.turnNesli != "" && m.TurnNesli != u.turnNesli
	u.turnNesli = m.TurnNesli
	u.girisAraligi = m.GirisAralikMs
	u.asama = ""
	u.bagli = true
	u.oturumVardi = true
	u.durduruldu = false
	u.bekleyenIstek = false
	u.yenidenDene = 0
	u.frenDenemesi = 0
	u.iceAyarla(m.Ice)
	u.grup = m.Grup
	if !ilk && m.Ad != u.ben {
		u.adiDegisti(u.ben, m.Ad) // değiştirmiştim; haberi gelmeden bağlantı kopmuş
	}
	u.ben, u.girisAdi = m.Ad, m.Ad
	u.ayar.Grup, u.ayar.Ad = m.Grup.ID, m.Ad // sonraki açılışta doğrudan bu gruba
	u.grupAyari().Anahtar = m.Anahtar
	u.ayarKaydet()
	eksilen := slices.ContainsFunc(u.beyazListeAdlari, func(ad string) bool { return !slices.Contains(m.BeyazListeAdlari, ad) })
	u.kimler, u.beyazListeAdlari, u.maxKullanici = m.Kimler, m.BeyazListeAdlari, m.MaxKullanici
	u.sunucuMax = m.Max
	u.sunulanlarGeldi(m.SunulanDosyalar)
	u.istekler = nil
	for i := range u.gidenYazilar {
		u.gidenYazilar[i].kopuk = true // önceki bağlantıda gönderildi, yankısı gelmedi
	}
	u.kanallarGeldi(m.Kanallar)
	if ilk {
		u.ui.Yaz(u.ui.Yesil("Girdin: ") + u.ui.Kalin(u.grup.Ad) + " · " + u.ui.Ad(u.ben) + u.ui.Soluk(fmt.Sprintf(" · %d kişi çevrimiçi · /kanallar · /kişiler", len(u.kimler))))
		if u.ekran != nil {
			u.ekran.bildir(u.ui.Yesil("Girdin: ")+u.ui.Kalin(u.grup.Ad)+" · "+u.ui.Ad(u.ben), false)
		}
		u.kanalSec(u.ilkKanal())
		u.gidenleriSor()
		// Girmeden önce yazılanlar (betikte hemen gelir).
		bekleyen := u.bekleyenler
		u.bekleyenler = nil
		for _, f := range bekleyen {
			f()
		}
	} else {
		u.durum("Yeniden bağlandın.", false)
		if u.aktifKanal != "" {
			// Ben yokken adını değiştiren olduysa eldeki mesajlarda eskisiyle kalırdı: yukarı kaydırınca yeniden gelirler.
			if n := len(u.mesajlar); eksilen && n > 0 {
				u.mesajlariKoy(u.mesajlar[n-1:])
			}
			u.gecmisIste(0)
		}
		u.gidenleriSor()
		if u.sesKanal != "" {
			// TURN yeniden başladıysa üzerinden akan bağlantılar birazdan ölür: karşı taraf kanalda görününce yenilenir.
			for ad, es := range u.esler {
				if !slices.Contains(u.beyazListeAdlari, ad) {
					u.esKapat(ad) // ben yokken adını değiştirmiş ya da atılmış: dönmez
					continue
				}
				es.turnYenile = turnYenilendi && es.yol == "TURN"
				if !es.bekleniyor.IsZero() {
					es.bekleniyor = time.Now() // ben yokken dönmüş olabilir: birazdan söylenir
				}
			}
			u.gonder(map[string]any{"type": "ses-gir", "kanal": u.sesKanal, "devam": true, "sessiz": u.mikSessizMi(), "sagir": u.ayar.Ses.Sagir, "yayin": u.yayinBilgisi()})
		} else {
			u.gonder(map[string]any{"type": "ses-cik"}) // kopukken ayrıldıysam sunucu yerimi hâlâ tutuyordur
		}
	}
}

func (u *Uygulama) girisReddi(m Gelen) {
	u.bagli = false
	if u.ws != nil {
		u.ws.kapat()
		u.ws = nil
	}
	if m.Kod == "fren" {
		u.frenDenemesi++
		if u.frenDenemesi <= 30 {
			u.yenidenBaglanmayiPlanla(time.Duration(m.Bekle+150+rand.Float64()*1200) * time.Millisecond)
			return
		}
	}
	u.durduruldu = true
	u.bekleyenIstek = false
	switch {
	case m.Kod == "grup-yok":
		u.grupSor(m.Message)
	case u.oturumVardi:
		u.oturumuBitir(m.Message + " (yeniden denemek: /bağlan · başka grup: /gruplar)")
	default:
		if m.Kod == "anahtar" {
			u.grupAyari().Anahtar = ""
			u.ayarKaydet()
		}
		u.adSor(m.Message)
	}
}

// oturumuBitir: atıldın, başka yerde girildi, reddedildi: ses kapanır, bağlantı durur, bekleyen soru düşer.
func (u *Uygulama) oturumuBitir(metin string) {
	u.durduruldu, u.bagli, u.oturumVardi = true, false, false
	u.ui.soruyuAl()
	if u.ws != nil {
		u.ws.kapat()
		u.ws = nil
	}
	u.sesKapat(false)
	u.istekler = nil
	u.durum(metin, true)
}

// iceAyarla: sunucunun verdiği STUN/TURN.
func (u *Uygulama) iceAyarla(ham json.RawMessage) {
	var a webrtc.Configuration
	if json.Unmarshal(ham, &a) != nil {
		return
	}
	u.ice = a.ICEServers
	u.iceZamani = time.Now()
	// Açık bağlantılar da alsın: ICE yenilenirken iki taraf da yeniden aday toplar.
	for _, es := range u.esler {
		if es.pc != nil {
			es.pc.SetConfiguration(u.pcAyari())
		}
	}
}

// iceTazele: TURN şifresi bir günlüktür: uzun süre açık kalan program tazesini ister.
func (u *Uygulama) iceTazele() {
	if u.bagli && time.Since(u.iceZamani) > 6*time.Hour {
		u.iceZamani = time.Now()
		u.gonder(map[string]any{"type": "ice-iste"})
	}
}
