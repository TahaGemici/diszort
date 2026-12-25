package main

import (
	"encoding/json"
	"errors"
	"maps"
	"os"
	"path/filepath"
	"strings"
)

// Ayar dosyası: programın yanındaki diszort.json (grupların anahtarları da içinde: yalnızca kullanıcıya
// açık, 0600). Başka bir yere bir şey yazılmaz; mesajlar hiçbir yere yazılmaz.

type SesAyari struct {
	Mik        string `json:"mik"`      // ses sunucusundaki adı ("" = varsayılan)
	Hoparlor   string `json:"hoparlor"` // ("" = varsayılan)
	MikSeviye  int    `json:"mikSeviye"`
	Esik       int    `json:"esik"`     // % (0 = kapalı); dBFS = -60 + %/2
	Kalite     int    `json:"kalite"`   // mikrofonun Opus tavanı (kbps): 48, 96, 128
	YayinSes   int    `json:"yayinSes"` // paylaşılan sesin bit hızı (kbps)
	MikRed     bool   `json:"mikRed"`
	YayinRed   bool   `json:"yayinRed"`
	Sesler     bool   `json:"sesler"` // giriş/çıkış sesleri
	MikKapali  bool   `json:"mikKapali"`
	Sagir      bool   `json:"sagir"`
	YankiEngel bool   `json:"yankiEngel"`
	YayinAygit string `json:"yayinAygit"` // paylaşılan sesin aygıtı ("" = uygulamaların sesi)
	Kare       int    `json:"kare"`       // ekran paylaşımının kare hızı
}

type KisiAyari struct {
	Seviye      int  `json:"seviye"`
	Sustur      bool `json:"sustur,omitempty"`
	YayinSeviye int  `json:"yayinSeviye"`
	YayinSustur bool `json:"yayinSustur,omitempty"`
}

type PaylasilanDosya struct {
	ID    string `json:"id"`
	Yol   string `json:"yol"`
	Ad    string `json:"ad"`
	Boyut int64  `json:"boyut"`
	Tur   string `json:"tur"`
	Zaman int64  `json:"zaman,omitempty"` // paylaşıldığı an (ms): çok dosyada en yeniler sunulur
}

// GrupAyari: her grubun kendi anahtarı, en son açık kanalı ve paylaşılan dosyaları vardır.
type GrupAyari struct {
	Anahtar       string            `json:"anahtar,omitempty"`
	Kanal         string            `json:"kanal,omitempty"`
	Paylasilanlar []PaylasilanDosya `json:"paylasilanlar,omitempty"`
}

type Ayar struct {
	Sunucu    string                `json:"sunucu"`
	Grup      string                `json:"grup,omitempty"` // en son girilen grubun kimliği: açılışta oraya girilir
	Gruplar   map[string]*GrupAyari `json:"gruplar,omitempty"`
	Ad        string                `json:"ad,omitempty"` // en son yazılan ad (yeni gruba girerken önerilir)
	Ses       SesAyari              `json:"ses"`
	Kisiler   map[string]*KisiAyari `json:"kisiler,omitempty"`
	EkranIzni string                `json:"ekranIzni,omitempty"` // Wayland ekran seçiminin hatırlanması
	// OtoGuncellemeKapali: açılışta kendiliğinden güncellenmesin (öntanımlı: güncellenir).
	OtoGuncellemeKapali bool `json:"otoGuncellemeKapali,omitempty"`

	yol string
}

var yayinSesSecenekleri = []int{320, 256, 192, 128, 96}

const redSiganHiz = 192

func varsayilanSes() SesAyari {
	return SesAyari{MikSeviye: 100, Esik: 10, Kalite: 96, YayinSes: 192, MikRed: true, YayinRed: true, Sesler: true, Kare: 30}
}

func ayarYolu() string {
	if y := os.Getenv("DISZORT_AYAR"); y != "" {
		return y
	}
	exe, err := os.Executable()
	if err != nil {
		return "diszort.json"
	}
	if gercek, err := filepath.EvalSymlinks(exe); err == nil {
		exe = gercek
	}
	return filepath.Join(filepath.Dir(exe), "diszort.json")
}

func ayarOku(yol string) (*Ayar, error) {
	a := &Ayar{Ses: varsayilanSes(), yol: yol}
	b, err := os.ReadFile(yol)
	if errors.Is(err, os.ErrNotExist) {
		return a, nil
	}
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal(b, a); err != nil {
		return nil, errors.New("ayar dosyası bozuk: " + err.Error())
	}
	a.duzelt()
	return a, nil
}

func (a *Ayar) duzelt() {
	s := &a.Ses
	s.MikSeviye = min(200, max(0, (s.MikSeviye+2)/5*5))
	if s.Kalite != 48 && s.Kalite != 96 && s.Kalite != 128 {
		s.Kalite = 96
	}
	gecerli := false
	for _, v := range yayinSesSecenekleri {
		gecerli = gecerli || v == s.YayinSes
	}
	if !gecerli {
		s.YayinSes = 192
	}
	s.Esik = min(100, max(0, s.Esik))
	if s.Kare != 15 && s.Kare != 30 && s.Kare != 60 {
		s.Kare = 30
	}
	for ad, k := range a.Kisiler {
		if k == nil { // elle bozulmuş dosya: "ad": null
			delete(a.Kisiler, ad)
			continue
		}
		k.Seviye = min(100, max(0, k.Seviye))
		k.YayinSeviye = min(100, max(0, k.YayinSeviye))
	}
}

// grup: o grubun ayarları.
func (a *Ayar) grup(id string) *GrupAyari {
	if a.Gruplar == nil {
		a.Gruplar = map[string]*GrupAyari{}
	}
	g := a.Gruplar[id]
	if g == nil {
		g = &GrupAyari{}
		a.Gruplar[id] = g
	}
	return g
}

// kisi: o kişinin (yalnızca bende geçerli) ses ayarları.
func (a *Ayar) kisi(ad string) *KisiAyari {
	if a.Kisiler == nil {
		a.Kisiler = map[string]*KisiAyari{}
	}
	k := a.Kisiler[ad]
	if k == nil {
		k = &KisiAyari{Seviye: 100, YayinSeviye: 100}
		a.Kisiler[ad] = k
	}
	return k
}

// Kaydet: önce geçici dosyaya, sonra yerine (yarım dosya kalmasın).
func (a *Ayar) Kaydet() error {
	maps.DeleteFunc(a.Kisiler, func(_ string, k *KisiAyari) bool {
		return *k == KisiAyari{Seviye: 100, YayinSeviye: 100}
	})
	maps.DeleteFunc(a.Gruplar, func(id string, g *GrupAyari) bool {
		return id == "" || g == nil || g.Anahtar == "" && g.Kanal == "" && len(g.Paylasilanlar) == 0
	})
	b, err := json.MarshalIndent(a, "", "\t")
	if err != nil {
		return err
	}
	gecici := a.yol + ".yeni"
	if err := gizliYaz(gecici, append(b, '\n')); err != nil {
		return err
	}
	return adDegistir(gecici, a.yol)
}

// adresDuzelt: "chat.ornek.com" → "https://chat.ornek.com". Tarayıcının adres çubuğundan kopyalanan
// "https://chat.ornek.com/#grup/kanal" ise grubu da söyler.
func adresDuzelt(girdi string) (koken, grup string, ok bool) {
	s := strings.TrimSpace(girdi)
	if s == "" {
		return "", "", false
	}
	if !strings.HasPrefix(strings.ToLower(s), "http://") && !strings.HasPrefix(strings.ToLower(s), "https://") {
		s = "https://" + s
	}
	s, parca, _ := strings.Cut(s, "#")
	grup, _, _ = strings.Cut(parca, "/")
	u, err := urlCoz(s)
	if err != nil || u.Host == "" {
		return "", "", false
	}
	// Aynı sunucu hep aynı yazılsın: büyük harf ya da öntanımlı port ayarda duranla fark etmesin
	// (başka sunucu sanılır, anahtarlar unutulurdu).
	host := strings.TrimSuffix(strings.ToLower(u.Host), map[string]string{"https": ":443", "http": ":80"}[u.Scheme])
	return u.Scheme + "://" + host, urlAc(grup), true
}
