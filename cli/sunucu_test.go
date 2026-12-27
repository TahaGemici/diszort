package main

import (
	"encoding/json"
	"runtime"
	"strings"
	"testing"
	"time"
)

// Çıkarken sesli kanaldan ayrılındığı sunucuya ulaşır (yoksa kanaldakiler "bağlantısı koptu" görür).
func TestCikarkenSesCik(t *testing.T) {
	s := sahteSunucuAc(t)
	for i := 0; i < 20; i++ {
		u := denemeUygulamasi(t)
		u.ayar.Sunucu = s.adres
		u.bagli, u.oturumVardi = false, false
		u.baglan()
		s.bekle(t, u, "giris")
		s.yolla(t, i, hazirIletisi)
		donene(t, u, "giriş", func() bool { return u.bagli })
		u.sesKanal = "s1"
		u.bitir(nil)
		s.bekle(t, u, "ses-cik")
	}
}

// Art arda iki bağlanma (ör. /bağlan ile yeniden bağlanma zamanlayıcısı): tek bağlantı kalır.
func TestCiftBaglanma(t *testing.T) {
	s := sahteSunucuAc(t)
	u := denemeUygulamasi(t)
	u.ayar.Sunucu = s.adres
	u.bagli, u.oturumVardi = false, false
	u.baglan()
	u.baglan()
	donene(t, u, "iki bağlantı", func() bool { n, _ := s.sayilar(); return n == 2 })
	donene(t, u, "fazlası kapandı", func() bool { _, a := s.sayilar(); return a == 1 })
	s.bekle(t, u, "giris")
	if u.ws == nil {
		t.Fatal("bağlantı yok")
	}
}

// Giriş yanıtı ya da kapıdaki karar beklenirken bağlantı ölürse (hiçbir şey gelmez) yoklanır, yeniden
// bağlanılır; TCP bunu dakikalarca fark etmeyebilir.
func TestGirmedenOlenBaglanti(t *testing.T) {
	eski := canlilikYaniti
	canlilikYaniti = 50 * time.Millisecond
	t.Cleanup(func() { canlilikYaniti = eski })
	s := sahteSunucuAc(t)
	u := denemeUygulamasi(t)
	u.ayar.Sunucu = s.adres
	u.bagli, u.oturumVardi = false, false
	u.baglan()
	s.bekle(t, u, "giris")
	u.canlilikDenetle()
	if u.canlilik != nil {
		t.Fatal("yeni açılan bağlantı hemen yoklandı")
	}
	u.sonSunucu = time.Now().Add(-26 * time.Second)
	u.canlilikDenetle()
	s.bekle(t, u, "ping")
	donene(t, u, "yeniden bağlanma", func() bool { n, _ := s.sayilar(); return n == 2 })

	// Kapıda beklerken: istek düşmüştür, ad yeniden sorulur.
	s.bekle(t, u, "giris")
	s.yolla(t, 1, `{"type":"bekleniyor","anahtarGecersiz":false}`)
	donene(t, u, "kapıda", func() bool { return u.bekleyenIstek })
	u.sonSunucu = time.Now().Add(-26 * time.Second)
	u.canlilikDenetle()
	s.bekle(t, u, "ping")
	donene(t, u, "istek düştü", func() bool { return !u.bekleyenIstek && u.ws == nil && u.ekran.soru != nil })
}

func TestTurnSifresiTazelenir(t *testing.T) {
	u := denemeUygulamasi(t)
	gidenler := gidenleriTut(u)
	u.iceAyarla(json.RawMessage(`{"iceServers":[{"urls":["stun:1.2.3.4:3478"]},{"urls":["turn:1.2.3.4:3478?transport=udp"],"username":"k","credential":"s"}]}`))
	if len(u.ice) != 2 || u.ice[1].Username != "k" || u.ice[1].Credential != "s" {
		t.Fatalf("%+v", u.ice)
	}
	u.iceTazele()
	if g := gidenler(); len(g) != 0 {
		t.Fatalf("şifre taze: %v", g)
	}
	// Bir günde geçersiz olur; program günlerce açık kalabilir.
	u.iceZamani = time.Now().Add(-7 * time.Hour)
	u.iceTazele()
	u.iceTazele()
	if g := turleri(gidenler(), "ice-iste"); len(g) != 1 {
		t.Fatalf("%d kez istendi", len(g))
	}
}

// Sunucu her güncellendiğinde sürüme bir kez bakılır (6 saatlik yeni bir denetim döngüsü başlamaz).
func TestSunucuGuncellenince(t *testing.T) {
	u := denemeUygulamasi(t)
	gidenleriTut(u)
	u.sunucuSurumu = "v0"
	once := runtime.NumGoroutine()
	for i := 1; i <= 20; i++ {
		gelsin(t, u, `{"type":"hazir","ad":"taha","surum":"v%d","grup":{"id":"g1","ad":"Arkadaşlar"},"anahtar":"a","kanallar":[{"id":"k1","ad":"genel","tur":"yazi"}],"kimler":[]}`, i)
	}
	donene(t, u, "denetimler bitmedi", func() bool { return runtime.NumGoroutine() <= once+2 })
}

// Aynı adla yeniden kapıyı çalınca eskisi "yeni-istek" ile düşer: ad yeniden sorulur.
func TestYeniIstekReddi(t *testing.T) {
	u := denemeUygulamasi(t)
	u.oturumVardi, u.bagli, u.bekleyenIstek, u.ws = false, false, true, nil
	gelsin(t, u, `{"type":"giris-red","kod":"yeni-istek","message":"Aynı adla yeni bir istek geldi."}`)
	if u.ekran.soru == nil || !strings.Contains(u.ekran.soru.metin, "Adın") {
		t.Fatal("ad sorulmadı")
	}
}
