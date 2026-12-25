package main

import (
	"cmp"
	"crypto/rand"
	"crypto/subtle"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/gorilla/websocket"
	"golang.org/x/text/collate"
	"golang.org/x/text/language"
)

// Gruplar: programın yanındaki gruplar/ klasöründeki her klasör bir gruptur, klasörün adı grubun adıdır.
// Grup açmanın, adını değiştirmenin ve silmenin tek yolu budur; içeriden hiç kimse yapamaz. Klasöre birkaç
// saniyede bir bakılır: sunucuyu yeniden başlatmak gerekmez.
//
// Her grubun kişileri (beyaz liste), kanalları ve mesajları kendi klasöründeki sohbet.db'dedir; gruplar
// birbirinden habersizdir. Grupların listesini herkes görür, içini yalnızca beyaz listesindekiler.

const (
	klasoreBakma = 2 * time.Second
	// Mesajlar bir hafta saklanır; eskiler saatte bir silinir.
	mesajOmru     = 7 * 24 * time.Hour
	eskiSilmeSure = time.Hour

	enAzKisiLimiti  = 2
	enCokKisiLimiti = 50
	davetDosyasi    = "davet-kodu.txt"
)

type grup struct {
	s      *sunucu
	id     string // değişmeyen kimliği (klasörün adı değişse de)
	ad     string
	klasor string
	dosya  os.FileInfo // sohbet.db: klasör silinip aynı adla yeniden açılırsa fark edilsin
	db     *veritabani
	kapali bool

	kanallar   []kanal
	uyeler     []string // beyaz listedekiler (çevrimdışı olanlar da görünsün)
	kisiLimiti int
	davet      string // davet-kodu.txt'deki kod ("" = yok)

	baglantilar map[*baglanti]bool   // gruba açılmış bütün bağlantılar, kapıda bekleyenler dahil
	icerde      map[string]*baglanti // ad → bağlantı
	koltuklar   []*koltuk            // sesli kanallardakiler, giriş sırasıyla
	istekler    []*istek             // kapıda bekleyenler

	girisJetonu float64 // giriş freni (ayarlar.girisAralik)
	girisZamani time.Time

	sunulanBekliyor bool // dosya-durum yayını yolda
}

func turkceSirala[T any](liste []T, ad func(T) string) {
	c := collate.New(language.Turkish)
	slices.SortStableFunc(liste, func(a, b T) int { return cmp.Or(c.CompareString(ad(a), ad(b)), strings.Compare(ad(a), ad(b))) })
}

// klasoreBak: gruplar/ ile açık grupları eşitler.
func (s *sunucu) klasoreBak() {
	girdiler, err := os.ReadDir(s.grupKlasoru)
	if err != nil {
		s.birKez("gruplar", "gruplar klasörü okunamadı: "+err.Error()) // açık gruplar olduğu gibi kalır
		return
	}
	s.birKez("gruplar", "")
	klasorler := map[string]bool{}
	for _, g := range girdiler {
		if strings.HasPrefix(g.Name(), ".") {
			continue
		}
		if b, err := os.Stat(filepath.Join(s.grupKlasoru, g.Name())); err == nil && b.IsDir() {
			klasorler[g.Name()] = true
		}
	}

	s.kilit.Lock()
	defer s.kilit.Unlock()
	if s.kapaniyor {
		return
	}
	// Önce gidenler: adı değişen klasör eski adıyla kapanıp yenisiyle açılır, kimliği aynı kalır.
	acik := map[string]bool{}
	for _, g := range s.gruplar {
		ad := filepath.Base(g.klasor)
		if b, err := os.Stat(g.db.yol); klasorler[ad] && err == nil && os.SameFile(b, g.dosya) {
			acik[ad] = true
			g.davetBak()
			continue
		}
		log.Printf("[%s] klasörü yok ya da değişti; grup kapandı", g.ad)
		g.kapat()
	}
	for ad := range klasorler {
		if acik[ad] {
			continue
		}
		if err := s.grupAc(ad); err != nil {
			s.birKez("grup "+ad, fmt.Sprintf("[%s] grup açılamadı: %v", ad, err))
		} else {
			s.birKez("grup "+ad, "")
		}
	}
}

func (s *sunucu) grupAc(klasorAdi string) (err error) {
	g := &grup{
		s: s, ad: cmp.Or(sadeMetin(klasorAdi, 40), "grup"), klasor: filepath.Join(s.grupKlasoru, klasorAdi), kisiLimiti: s.a.kisiLimiti,
		baglantilar: map[*baglanti]bool{}, icerde: map[string]*baglanti{}, girisJetonu: float64(s.a.girisKova), girisZamani: time.Now(),
	}
	if g.db, err = veritabaniAc(filepath.Join(g.klasor, "sohbet.db")); err != nil {
		return err
	}
	defer func() {
		if err != nil {
			g.db.Close()
		}
	}()
	if g.dosya, err = os.Stat(g.db.yol); err != nil {
		return err
	}
	// Kimlik klasörün içindedir: adı değişse de aynı gruptur, içeridekilerin anahtarı geçerli kalır.
	// Kopyalanan klasör ayrı bir gruptur.
	if g.id, err = g.db.ayarOku("kimlik"); err != nil {
		return err
	}
	if g.id == "" || s.gruplar[g.id] != nil {
		g.id = rastgeleHex(6)
		if err = g.db.ayarYaz("kimlik", g.id); err != nil {
			return err
		}
	}
	if g.kanallar, err = g.db.kanallar(); err != nil {
		return err
	}
	if len(g.kanallar) == 0 {
		for _, k := range varsayilanKanallar {
			if err = g.db.kanalEkle(k); err != nil {
				return err
			}
			g.kanallar = append(g.kanallar, k)
		}
	}
	limit, err := g.db.ayarOku("kisi_limiti")
	if err != nil {
		return err
	}
	if n, _ := strconv.Atoi(limit); n >= enAzKisiLimiti && n <= enCokKisiLimiti {
		g.kisiLimiti = n
	}
	if err = g.uyeleriOku(); err != nil {
		return err
	}
	if err = g.eskileriSil(time.Now()); err != nil {
		return err
	}
	s.gruplar[g.id] = g
	mesaj, _, _ := g.db.sayilar()
	log.Printf("[%s] grup açık: %d kişi, %d kanal, %d mesaj", g.ad, len(g.uyeler), len(g.kanallar), mesaj)
	g.davetBak()
	return nil
}

func (g *grup) kapat() {
	g.kapali = true
	delete(g.s.gruplar, g.id)
	for _, k := range g.koltuklar {
		k.askiyiKaldir()
	}
	for b := range g.baglantilar {
		b.bitir(websocket.CloseServiceRestart, "grup kapandı")
	}
	g.db.Close()
	g.s.sesteDegisti()
}

func (g *grup) logla(bicim string, a ...any) { log.Printf("[%s] "+bicim, append([]any{g.ad}, a...)...) }

// herkes: içerideki herkese (haric dışında).
func (g *grup) herkes(ileti any, haric *baglanti) {
	veri := jsonYaz(ileti)
	for _, b := range g.icerde {
		if b != haric {
			b.yaz(veri)
		}
	}
}

func (g *grup) uyeleriOku() error {
	kisiler, err := g.db.kisiler()
	if err != nil {
		return err
	}
	g.uyeler = []string{}
	for _, k := range kisiler {
		g.uyeler = append(g.uyeler, k.Ad)
	}
	return nil
}

func (g *grup) uye(ad string) bool { return slices.Contains(g.uyeler, ad) }

type kimse struct {
	Ad     string  `json:"ad"`
	Sessiz bool    `json:"sessiz"`
	Sagir  bool    `json:"sagir"`
	Ses    *string `json:"ses"`
}

func (g *grup) kimler() []kimse {
	liste := []kimse{}
	for _, b := range g.icerde {
		k := kimse{Ad: b.ad, Sessiz: b.sessiz, Sagir: b.sagir}
		if b.koltuk != nil {
			k.Ses = &b.koltuk.kanal
		}
		liste = append(liste, k)
	}
	turkceSirala(liste, func(k kimse) string { return k.Ad })
	return liste
}

// durumYayinla: kim girdi/çıktı, hangi sesli kanalda kim var: herkese tek seferde.
func (g *grup) durumYayinla() {
	g.herkes(o{"type": "kanallar", "kanallar": g.kanalDurumu()}, nil)
	g.herkes(o{"type": "kimler", "kimler": g.kimler(), "beyazListeAdlari": g.uyeler, "maxKullanici": g.kisiLimiti}, nil)
}

// ---------------------------------------------------------------- davet kodu
//
// Yeni grubun beyaz listesi boştur: içeri alacak kimse yoktur. İlk giren, grubun klasöründeki davet kodunu
// yazar; kodu yalnızca sunucunun dosyalarına erişen görür. Kod bir kez kullanılır. Üyeleri olan bir gruba
// da (herkes anahtarını kaybettiyse) aynı yolla girilir: klasöre boş bir davet-kodu.txt konur, sunucu içine
// kod yazar.

func kodUret() string {
	const harfler = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789" // karışan 0-O, 1-I yok; 32 harf: bayttan sapmasız seçilir
	b := make([]byte, 16)
	rand.Read(b)
	kod := ""
	for i, x := range b {
		if i > 0 && i%4 == 0 {
			kod += "-"
		}
		kod += string(harfler[x%32])
	}
	return kod
}

func kodSade(kod string) string {
	return strings.ToUpper(strings.Map(func(r rune) rune {
		if r == '-' || r == ' ' || gorunmez(r) {
			return -1
		}
		return r
	}, kod))
}

func (g *grup) davetYolu() string { return filepath.Join(g.klasor, davetDosyasi) }

// davetBak: dosyadaki kodu oku; dosya boşsa ya da grupta hiç kimse yokken dosya da yoksa yeni kod yaz.
func (g *grup) davetBak() {
	konu := "davet " + g.ad
	icerik, err := os.ReadFile(g.davetYolu())
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		g.davet = ""
		g.s.birKez(konu, fmt.Sprintf("[%s] davet kodu okunamadı: %v", g.ad, err))
		return
	}
	ilk, _, _ := strings.Cut(strings.TrimSpace(string(icerik)), "\n")
	g.davet = kodSade(ilk)
	if g.davet != "" || err != nil && len(g.uyeler) > 0 {
		g.s.birKez(konu, "")
		return
	}
	kod := kodUret()
	metin := kod + "\n\nGruba girmek için siteyi aç, grubu seç, adını ve bu kodu yaz. Kod bir kez kullanılır.\n"
	if err := os.WriteFile(g.davetYolu(), []byte(metin), 0o600); err != nil {
		os.Remove(g.davetYolu()) // yarım kalmış olabilir
		g.s.birKez(konu, fmt.Sprintf("[%s] davet kodu yazılamadı: %v", g.ad, err))
		return
	}
	g.davet = kodSade(kod)
	g.s.birKez(konu, "")
	g.logla("davet kodu: %s (bir kez kullanılır; %s)", kod, g.davetYolu())
}

func (g *grup) davetTutuyor(kod string) bool {
	return g.davet != "" && subtle.ConstantTimeCompare([]byte(kodSade(kod)), []byte(g.davet)) == 1
}

// davetKullan: kod geçersiz olur. Dosya silinemezse kod kullanılmaz: aynı kodla başkası da girebilirdi.
func (g *grup) davetKullan() error {
	if err := os.Remove(g.davetYolu()); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	g.davet = ""
	return nil
}

// ---------------------------------------------------------------- eski mesajlar

// eskileriSil: bir haftadan eski mesajlar ve dosya kayıtları.
func (g *grup) eskileriSil(simdi time.Time) error {
	silinen, err := g.temizle("", simdi.Add(-mesajOmru).UnixMilli(), "")
	if err == nil && silinen > 0 {
		g.logla("bir haftadan eski %d mesaj silindi", silinen)
	}
	return err
}

// temizle: once'den (ms) eski mesajları siler ve içeridekilere söyler (açık sayfalardan da gitsinler).
// kanal: "" = hepsi. kim: "" = sunucu kendiliğinden.
func (g *grup) temizle(kanal string, once int64, kim string) (int64, error) {
	silinen, dosyalar, err := g.db.temizle(kanal, once)
	if err != nil || silinen == 0 && kim == "" {
		return 0, err
	}
	if err := g.db.kucult(); err != nil {
		g.logla("veritabanı küçültülemedi: %v", err) // mesajlar silindi; yeri sonraki temizlikte döner
	}
	g.dosyalarSilindi(dosyalar)
	g.herkes(o{"type": "sohbet-temizlendi", "kanal": kanal, "once": once, "ad": kim, "silinen": silinen}, nil)
	return silinen, nil
}
