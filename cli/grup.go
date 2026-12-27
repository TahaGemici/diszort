package main

import (
	"cmp"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"
)

// Gruplar: sunucudaki grupların listesi herkese açıktır (GET /gruplar); girmek için ad yazıp kapıyı çalmak
// gerekir. Her grubun anahtarı ayrıdır; aynı anda tek bir grupta olunur. Grup buradan açılamaz: sunucudaki
// gruplar klasörünün içindeki her klasör bir gruptur.

type Grup struct {
	ID        string `json:"id"`
	Ad        string `json:"ad"`
	Cevrimici int    `json:"cevrimici"`
}

const grupYok = "Henüz grup yok. Sunucudaki gruplar klasörünün içinde açılan her klasör bir grup olur."

func gruplariOku(sunucu string) ([]Grup, error) {
	istek, err := http.NewRequest("GET", sunucu+"/gruplar", nil)
	if err != nil {
		return nil, err
	}
	istek.Header.Set("User-Agent", "Diszort-CLI/"+surum)
	y, err := (&http.Client{Timeout: 10 * time.Second}).Do(istek)
	if err != nil {
		return nil, err
	}
	defer y.Body.Close()
	if y.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("HTTP %d", y.StatusCode)
	}
	var v struct {
		Gruplar []Grup `json:"gruplar"`
	}
	err = json.NewDecoder(io.LimitReader(y.Body, 1<<20)).Decode(&v)
	return v.Gruplar, err
}

// gruplariAl: listeyi sunucudan tazele; sonra: bitince (olay döngüsünde).
func (u *Uygulama) gruplariAl(sonra func(error)) {
	sunucu := u.ayar.Sunucu
	go func() {
		liste, err := gruplariOku(sunucu)
		u.calistir(func() {
			if err != nil {
				u.gunluk("gruplar alınamadı: " + err.Error())
			} else {
				u.gruplar = append([]Grup{}, liste...)
				if i := u.grupSirasi(u.grup.ID); i >= 0 {
					u.grup.Ad = liste[i].Ad
				}
			}
			sonra(err)
		})
	}()
}

func (u *Uygulama) grupSirasi(id string) int {
	return slices.IndexFunc(u.gruplar, func(g Grup) bool { return g.ID == id })
}

// grupBul: listedeki sırasıyla (1'den) ya da adıyla.
func (u *Uygulama) grupBul(ara string) *Grup {
	i := adBul(u.grupAdlari(), ara)
	if no, err := strconv.Atoi(ara); err == nil && no >= 1 && no <= len(u.gruplar) {
		i = no - 1
	}
	if i < 0 {
		return nil
	}
	return &u.gruplar[i]
}

func (u *Uygulama) grupAdlari() (adlar []string) {
	for _, g := range u.gruplar {
		adlar = append(adlar, g.Ad)
	}
	return adlar
}

func (u *Uygulama) grupAyari() *GrupAyari { return u.ayar.grup(u.grup.ID) }

// grupOzeti: listede grubun yanında yazan.
func (u *Uygulama) grupOzeti(g Grup) string {
	var p []string
	if u.oturumVardi && g.ID == u.grup.ID {
		p = append(p, "buradasın")
	} else if a := u.ayar.Gruplar[g.ID]; a != nil && a.Anahtar != "" {
		p = append(p, "üyesin")
	}
	if g.Cevrimici > 0 {
		p = append(p, fmt.Sprintf("%d çevrimiçi", g.Cevrimici))
	} else {
		p = append(p, "çevrimiçi kimse yok")
	}
	return strings.Join(p, " · ")
}

func (u *Uygulama) gruplariYaz() {
	u.ui.Yaz(u.ui.Kalin("Gruplar"))
	for i, g := range u.gruplar {
		u.ui.Yaz(fmt.Sprintf("  %d. %s", i+1, g.Ad) + u.ui.Soluk(" · "+u.grupOzeti(g)))
	}
	if len(u.gruplar) == 0 {
		u.ui.Yaz("  " + grupYok)
	}
}

// ---------------------------------------------------------------- giriş

func (u *Uygulama) basla() {
	if u.ayar.Grup == "" {
		u.grupSor("")
		return
	}
	u.grubaGir(Grup{ID: u.ayar.Grup})
}

// gruptanCik: sesli kanaldan çıkılır, aktarımlar ve bağlantı kapanır, bekleyen soru düşer.
func (u *Uygulama) gruptanCik() {
	u.grupNo++
	u.baglanma++
	u.ui.soruyuAl()
	if u.sesKanal != "" || u.sesGirisi != "" {
		u.gonder(map[string]any{"type": "ses-cik"})
	}
	u.sesKapat(false)
	u.dosyalariKapat()
	for _, z := range []*time.Timer{u.yenidenZaman, u.canlilik} {
		if z != nil {
			z.Stop()
		}
	}
	u.durduruldu = true
	if u.ws != nil {
		u.ws.bitir()
		u.ws = nil
	}
}

// grupDegistir: içinde bulunulan gruptan çıkılır, ona ait her şey bırakılır.
func (u *Uygulama) grupDegistir(g Grup) {
	u.gruptanCik()
	onceki := u.grup.ID
	u.grupDurumu = yeniGrupDurumu()
	u.grup = g
	if u.ekran != nil {
		u.ekran.grupDegisti(onceki, g.ID)
	}
}

// grubaGir: anahtarı varsa doğrudan girilir, yoksa ad sorulur.
func (u *Uygulama) grubaGir(g Grup) {
	u.grupDegistir(g)
	if u.grupSirasi(g.ID) < 0 {
		u.gruplariAl(func(error) {}) // adı listeden öğrenilir
	}
	u.paylasimlariYukle()
	if u.grupAyari().Anahtar == "" {
		u.adSor("")
		return
	}
	u.durum("Bağlanılıyor…", false)
	u.baglan()
}

// girisSor: girişin bir adımının (asama) sorusu; not: neden sorulduğu. Tam ekranda sohbetin yazma satırında
// sorulur, Esc gruplara döner; betikte cevap sıradaki satırdır. "/" ile başlayan cevap komuttur, soru durur.
func (u *Uygulama) girisSor(asama, soru, not string, cevap func(string)) {
	u.asama = asama
	if not != "" {
		u.durum(not, true)
	}
	bu := u.grupNo
	al := func(s string) {
		if s = strings.TrimSpace(s); !strings.HasPrefix(s, "/") {
			u.asama = ""
			cevap(s)
			return
		}
		u.satirGeldi(s)
		if bu == u.grupNo && u.asama == asama {
			u.girisSor(asama, soru, "", cevap)
		}
	}
	if u.ekran != nil {
		u.ekran.Sor(soru+":", al, func() { u.grupSor("") })
		u.ui.Yaz(u.ui.Soluk("· " + soru + " · sohbet bölmesinde cevapla (Alt+←)"))
		return
	}
	if asama != "grup" {
		u.ui.Yaz(girisNotu)
	}
	u.ui.Sor(soru+":", al)
}

// grupSor: hangi gruba girilecek? not: listeye neden dönüldüğü. Tam ekranda liste sohbetin yerinde durur ve
// tazelenir; betikte yazılır, ardından sorulur.
func (u *Uygulama) grupSor(not string) {
	u.grupDegistir(Grup{})
	u.asama = "grup"
	if not != "" {
		u.durum(not, true)
	}
	if u.ekran != nil {
		u.grupSorusu()
	}
	u.gruplariTazele(false)
}

func (u *Uygulama) grupSorusu() {
	u.girisSor("grup", "Hangi grup? (no ya da ad)", "", func(s string) {
		switch g := u.grupBul(s); {
		case s == "":
			u.grupSor("")
		case u.gruplar == nil:
			u.grupSor("Gruplar henüz alınamadı.")
		case g == nil:
			u.grupSor("Böyle bir grup yok: " + s)
		default:
			u.grubaGir(*g)
		}
	})
}

var listeAraligi = 4 * time.Second // seçim sürerken liste ne kadarda bir tazelenir (denemeler kısaltır)

func (u *Uygulama) gruplariTazele(ulasilamadi bool) {
	bu := u.grupNo
	u.gruplariAl(func(err error) {
		if bu != u.grupNo {
			return
		}
		if err != nil && !ulasilamadi {
			u.durum("Sunucuya ulaşılamadı; yeniden deneniyor…", true)
		}
		if err == nil && u.ekran == nil {
			u.gruplariYaz()
			u.grupSorusu()
			return
		}
		u.sonra(listeAraligi, func() {
			if bu == u.grupNo {
				u.gruplariTazele(err != nil)
			}
		})
	})
}

const girisNotu = "Kapıyı çalacaksın; kabul edilince girersin." // ad sorulurken

// adSor: grupta anahtarım yok: adım sorulur, kapı çalınır.
func (u *Uygulama) adSor(not string) {
	onceki := u.ayar.Ad
	soru := "Adın"
	if onceki != "" {
		soru = fmt.Sprintf("Adın [%s]", onceki)
	}
	u.girisSor("ad", soru, not, func(s string) {
		if s = kisalt(cmp.Or(s, onceki), 32); s == "" {
			u.adSor("Bir ad yaz.")
			return
		}
		u.girisAdi, u.ayar.Ad = s, s
		u.ayarKaydet()
		u.kapiyiCal("Kapı çalınıyor…")
	})
}

func (u *Uygulama) kapiyiCal(ne string) {
	u.frenDenemesi, u.yenidenDene = 0, 0
	u.durum(ne, false)
	u.baglan()
}

// ---------------------------------------------------------------- komutlar

// kGruplar: içerideyken liste yazılır; değilken listeye dönülür.
func (u *Uygulama) kGruplar(string) {
	if !u.oturumVardi {
		u.grupSor("")
		return
	}
	u.gruplariAl(func(err error) {
		if err != nil {
			u.durum("Gruplar alınamadı: "+err.Error(), true)
			return
		}
		u.gruplariYaz()
		u.ui.Yaz(u.ui.Soluk("  başka gruba geçmek: /grup <no|ad>"))
	})
}

func (u *Uygulama) kGrup(arg string) {
	if arg == "" {
		u.kGruplar("")
		return
	}
	if g := u.grupBul(arg); g != nil {
		u.grubaGec(*g)
		return
	}
	u.gruplariAl(func(err error) { // yeni açılmış olabilir
		if g := u.grupBul(arg); g != nil {
			u.grubaGec(*g)
		} else if err != nil {
			u.durum("Gruplar alınamadı: "+err.Error(), true)
		} else {
			u.durum("Böyle bir grup yok: "+arg+" (/gruplar)", true)
		}
	})
}

func (u *Uygulama) grubaGec(g Grup) {
	if u.oturumVardi && g.ID == u.grup.ID {
		u.durum("Zaten "+g.Ad+" grubundasın.", false)
		return
	}
	gec := func() {
		if n := len(u.dosyalar.paylasimlarim); n > 0 {
			u.durum(fmt.Sprintf("%s grubunda paylaştığın %d dosya, oraya dönene kadar indirilemez.", u.grup.Ad, n), false)
		}
		u.grubaGir(g)
	}
	var olacaklar []string
	if u.sesKanal != "" {
		olacaklar = append(olacaklar, "sesli kanaldan çıkarsın")
	}
	if len(u.dosyalar.indirmeler)+len(u.dosyalar.gonderimler) > 0 {
		olacaklar = append(olacaklar, "süren dosya aktarımları durur")
	}
	if len(olacaklar) == 0 {
		gec()
		return
	}
	u.onayla(fmt.Sprintf("%s grubuna geçince %s. Geçilsin mi?", g.Ad, strings.Join(olacaklar, " ve ")), gec)
}

func (u *Uygulama) sunucuBilgisiGeldi(m Gelen) {
	var mesajSayisi, dosyaSayisi float64
	json.Unmarshal(m.Mesaj, &mesajSayisi)
	json.Unmarshal(m.Dosya, &dosyaSayisi)
	bos := "bilinmiyor"
	if m.BosAlan != nil {
		bos = boyutYaz(int64(*m.BosAlan))
	}
	u.ui.Yaz(u.ui.Kalin(u.grup.Ad) + u.ui.Soluk(" · "+u.ayar.Sunucu))
	u.ui.Yaz(fmt.Sprintf("  veritabanı %s · %d mesaj · %d dosya kaydı · boş alan %s · sürüm %s", boyutYaz(int64(m.Veritabani)), int64(mesajSayisi), int64(dosyaSayisi), bos, m.Surum))
	u.ui.Yaz(u.ui.Soluk("  mesajlar yalnızca sunucuda, 1 hafta durur"))
}
