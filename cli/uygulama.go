package main

import (
	"bufio"
	crand "crypto/rand"
	"encoding/hex"
	"fmt"
	"os"
	"sync/atomic"
	"time"

	"github.com/TahaGemici/diszort/cli/ses"
	"github.com/TahaGemici/diszort/yenisurum"
	"github.com/pion/webrtc/v4"
)

type Uygulama struct {
	is    chan func()
	ayar  *Ayar
	ui    *Arayuz
	ekran *TamEkran // nil: betik
	motor *ses.Motor
	cikis chan error

	// sunucu
	sekme        string
	sunucuSurumu string
	turnNesli    string
	girisAraligi float64
	gruplar      []Grup // son alınan liste (nil: henüz alınmadı)

	// Kaçıncı grup ve bağlanma denemesi: eskisinin gecikmiş sonucu sayılmaz.
	grupNo   int
	baglanma int

	grupDurumu

	denemede bool // mikrofon deneniyor
	yayin    yayinDurumu
	izler    atomic.Pointer[izListesi] // bkz. izler.go
	sonOlcum time.Time
	sonTani  time.Time

	guncelleme    *yenisurum.Bilgi
	guncelleniyor bool // /güncelle sürüyor
}

// grupDurumu: girilen (ya da girilmekte olan) gruba ait her şey: başka gruba geçilince baştan başlar.
type grupDurumu struct {
	grup Grup // ID "": grup seçilmedi

	// bağlantı
	asama         string // girişte cevabı beklenen soru: "grup", "ad"
	girisAdi      string
	ws            *soket
	bagli         bool
	oturumVardi   bool
	durduruldu    bool
	bekleyenIstek bool
	yenidenDene   int
	frenDenemesi  int
	yenidenZaman  *time.Timer
	sonSunucu     time.Time
	canlilik      *time.Timer
	bekleyenler   []func() // girmeden yazılanlar (girince yapılır)

	// durum
	ben              string
	sunucuMax        int
	beyazListeAdlari []string
	maxKullanici     int
	kanallar         []Kanal
	kimler           []string
	ice              []webrtc.ICEServer
	iceZamani        time.Time
	aktifKanal       string
	mesajlar         []Mesaj
	gecmisBitti      bool  // kanalın başı eldekilerin içinde
	istenenSayfa     int64 // yanıtı beklenen geçmiş isteği (0: en yeniler, -1: yok)
	gorulenSon       int64 // en yeniler istenirken eldeki son mesaj
	gidenYazilar     []gidenYazi
	okunmamis        map[string]int
	bahsedilen       map[string]bool
	yaziyorlar       map[string]time.Time
	yaziyorZamani    time.Time
	istekler         []istek
	sesDurumlari     map[string]SesKisi

	// sesli kanal (sesli.go)
	sesKanal       string // içinde olduğum
	sesGirisi      string // girmekte olduğum (yanıt bekleniyor)
	sesGirisZamani time.Time
	esler          map[string]*Es
	mikVar         bool // mikrofon gerçekten açık

	// dosyalar (dosya.go)
	dosyalar dosyaDurumu
}

func yeniGrupDurumu() grupDurumu {
	return grupDurumu{
		sunucuMax:    10,
		maxKullanici: 10,
		okunmamis:    map[string]int{},
		bahsedilen:   map[string]bool{},
		yaziyorlar:   map[string]time.Time{},
		sesDurumlari: map[string]SesKisi{},
		esler:        map[string]*Es{},
		gecmisBitti:  true,
		istenenSayfa: -1,
		dosyalar:     yeniDosyaDurumu(),
	}
}

// yeniUygulama: betik: satır satır okur ve yazar; değilse tam ekran.
func yeniUygulama(ayar *Ayar, betik bool) *Uygulama {
	u := &Uygulama{
		is:           make(chan func(), 1024),
		ayar:         ayar,
		ui:           &Arayuz{},
		cikis:        make(chan error, 1),
		sekme:        rastgeleKimlik(16),
		girisAraligi: 10000,
		grupDurumu:   yeniGrupDurumu(),
	}
	if !betik {
		u.ui = &Arayuz{renkler: yeniRenkler(), bolme: &komutBolmesi{u: u, gen: 40}}
		u.ekran = yeniTamEkran(u)
	}
	u.izler.Store(&izListesi{})
	u.motor = ses.YeniMotor()
	u.motor.Bildir = func(m string, hata bool) {
		u.calistir(func() { u.durum(m, hata) })
	}
	u.motor.Gunluk = u.gunluk
	return u
}

// Calis: olay döngüsü; program bitene kadar dönmez.
func (u *Uygulama) Calis() error {
	u.motorlariBagla()
	yardim := "/yardım komutları listeler"
	var konusan <-chan time.Time // konuşanların işareti hızlı değişir
	if u.ekran == nil {
		go u.betikOku()
	} else {
		if err := u.ekran.Baslat(); err != nil {
			return err
		}
		defer u.ekran.Bitir() // çökünce de terminal ham kipte kalmasın
		if surum != "yerel" {
			go u.guncellemeDenetle()
		}
		yardim = "yardım: komutların listesi"
		konusan = time.Tick(200 * time.Millisecond)
	}
	u.ui.Yaz(u.ui.Kalin(surumYazisi()) + u.ui.Soluk(" · "+u.ayar.Sunucu+" · "+yardim))
	u.basla()
	saniye := time.Tick(time.Second)
	for {
		select {
		case f := <-u.is:
			f()
		case <-saniye:
			u.canlilikDenetle()
			u.iceTazele()
			u.sesSaniyelik()
			u.dosyaSaniyelik()
		case <-konusan:
			if u.sesKanal == "" {
				continue
			}
		case err := <-u.cikis:
			return err
		}
		if u.ekran != nil {
			u.ekran.belkiCiz()
		}
	}
}

// betikOku: girdinin her satırı komut ya da mesajdır; girdi bitince program da biter.
func (u *Uygulama) betikOku() {
	girdi := bufio.NewScanner(os.Stdin)
	girdi.Buffer(nil, 1<<20)
	for girdi.Scan() {
		s := girdi.Text()
		u.calistir(func() { u.satirGeldi(s) })
	}
	u.calistir(func() { u.bitir(nil) })
}

func (u *Uygulama) bitir(err error) {
	u.gruptanCik()
	u.motor.Kapat()
	u.ayarKaydet()
	select {
	case u.cikis <- err:
	default:
	}
}

// calistir: işi olay döngüsünde yap (durum yalnızca orada değişir).
func (u *Uygulama) calistir(f func()) { u.is <- f }

// sonra: ms sonra olay döngüsünde.
func (u *Uygulama) sonra(d time.Duration, f func()) *time.Timer {
	return time.AfterFunc(d, func() { u.calistir(f) })
}

func (u *Uygulama) ayarKaydet() {
	if err := u.ayar.Kaydet(); err != nil {
		u.gunluk("ayar yazılamadı: " + err.Error())
	}
}

// ---------------------------------------------------------------- bildirimler

func (u *Uygulama) durum(metin string, hata bool) {
	if metin == "" {
		return
	}
	if hata {
		u.ui.Yaz(u.ui.Kirmizi("! " + metin))
	} else {
		u.ui.Yaz(u.ui.Soluk("· " + metin))
	}
	if u.ekran != nil {
		u.ekran.bildir(metin, hata)
	}
}

// zil: adın geçince, kapı çalınınca.
func (u *Uygulama) zil() {
	if u.ekran != nil {
		u.ekran.zilCal = true
	}
}

func (u *Uygulama) ton(tur string) {
	if u.ayar.Ses.Sesler {
		u.motor.Ton(tur)
	}
}

// ---------------------------------------------------------------- günlük

// gunlukYazici: DISZORT_GUNLUK verildiyse o dosyaya ekler.
type gunlukYazici struct{}

func (gunlukYazici) Write(b []byte) (int, error) {
	yol := os.Getenv("DISZORT_GUNLUK")
	if yol == "" {
		return len(b), nil
	}
	f, err := os.OpenFile(yol, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600)
	if err != nil {
		return 0, err
	}
	defer f.Close()
	return f.Write(b)
}

func (u *Uygulama) gunluk(s string) {
	fmt.Fprintf(gunlukYazici{}, "%s %s\n", time.Now().Format("15:04:05.000"), s)
}

// ---------------------------------------------------------------- yeni sürüm

// guncellemeDenetle: program açıkken arada bir (Calis başlatır; tek döngü).
func (u *Uygulama) guncellemeDenetle() {
	time.Sleep(3 * time.Second)
	for {
		u.guncellemeyeBak()
		time.Sleep(6 * time.Hour)
	}
}

func (u *Uygulama) guncellemeyeBak() {
	s, err := calisan().Son(15 * time.Second)
	if err != nil || !calisan().Yeni(s) {
		return
	}
	u.calistir(func() {
		if u.guncelleme == nil || u.guncelleme.Commit != s.Commit {
			u.guncelleme = s
			u.durum("Yeni sürüm var: "+s.Surum+" · /güncelle", false)
		}
	})
}

// rastgeleKimlik: n haneli, onaltılık.
func rastgeleKimlik(n int) string {
	b := make([]byte, n/2)
	crand.Read(b)
	return hex.EncodeToString(b)
}
