package main

import (
	"cmp"
	"fmt"
	"maps"
	"net/url"
	"slices"
	"strings"
	"time"
)

// Sohbet bölmesinin görünümü: üstte durum çubuğu, solda kanallar ve kişiler, ortada açık kanalın
// mesajları, altta bildirim ve yazma satırı.

// olustur: sohbet bölmesi (e.gen × e.yuk). Dönüş: satırlar, imlecin sütunu.
func (e *TamEkran) olustur() ([]string, int) {
	g, y := e.gen, e.yuk
	satirlar := make([]string, y)
	if g < 30 || y < 8 {
		satirlar[0] = kes("Pencere çok küçük", g)
		return satirlar, 0
	}
	govde := y - 3
	kenarG := 0 // dar bölmede kenar çubuğu yok
	kenar := make([]string, govde)
	e.sohbetG = g - 2
	if g >= 72 {
		kenarG = min(28, max(20, g/5))
		e.sohbetG = g - kenarG - 3
		kenar = e.kenarCubugu(kenarG, govde)
	}
	satirlar[0] = e.baslik(g, kenarG == 0)
	for i, s := range e.sohbet(e.sohbetG, govde) {
		if kenarG > 0 {
			kenar[i] += e.u.ui.Soluk("│")
		}
		satirlar[1+i] = kenar[i] + " " + s
	}
	satirlar[y-2] = kes(e.bilgiSatiri(), g)
	var imlec int
	satirlar[y-1], imlec = e.girdi.ciz(e.u.ui.renkler, e.istem(), g)
	return satirlar, imlec
}

// baslik: durum çubuğu: Diszort · grup (yoksa sunucu) (· #kanal) … bağlantı, sesli kanal, paylaşım,
// aktarımlar.
func (e *TamEkran) baslik(g int, kanalDa bool) string {
	u := e.u
	sol := u.ui.Kalin("Diszort") + u.ui.Soluk(" · "+cmp.Or(u.grup.Ad, sunucuAdi(u.ayar.Sunucu)))
	if kanalDa && u.aktifKanal != "" {
		sol += " · " + u.ui.Kalin("#"+u.kanalAdi(u.aktifKanal))
	}
	sag := strings.Join(u.durumParcalari(), u.ui.Soluk(" · "))
	if sag == "" {
		sag = u.ui.Soluk(fmt.Sprintf("%d kişi çevrimiçi", len(u.kimler)))
	}
	return u.ui.cubuk(sol, sag, g, !e.bolmeOdak)
}

// durumParcalari: sohbetin durum çubuğunda: bağlantı, sesli kanal, kapıdakiler, aktarımlar, mikrofon
// denemesi, yeni sürüm.
func (u *Uygulama) durumParcalari() []string {
	var ses, aktarim, yeniSurum string
	if u.sesKanal != "" {
		durum := "mik açık"
		switch {
		case u.ayar.Ses.Sagir:
			durum = "sağır"
		case u.ayar.Ses.MikKapali:
			durum = "mik kapalı"
		case !u.mikVar:
			durum = "yalnızca dinliyor"
		}
		ses = fmt.Sprintf("[♪ %s · %s · %d kişi", u.kanalAdi(u.sesKanal), durum, u.esSayisi()+1)
		if u.yayinVar() {
			ses += " · " + u.yayinOzeti()
		}
		ses = u.ui.Yesil(ses + "]")
	} else if u.sesGirisi != "" {
		ses = u.ui.Soluk("[sesli kanala giriliyor…]")
	}
	if a := u.aktarimOzeti(); a != "" {
		aktarim = u.ui.Mavi("[" + a + "]")
	}
	if u.guncelleme != nil {
		yeniSurum = u.ui.Mavi("[yeni sürüm " + u.guncelleme.Surum + ": güncelle]")
	}
	return dolular(u.baglantiParcasi(), ses, u.kapidakiler(), aktarim, u.denemeParcasi(), yeniSurum)
}

func dolular(p ...string) []string {
	return slices.DeleteFunc(p, func(s string) bool { return s == "" })
}

// baglantiParcasi: bağlantıda bir sorun varsa ya da henüz girilmediyse.
func (u *Uygulama) baglantiParcasi() string {
	switch {
	case u.bekleyenIstek:
		return u.ui.Sari("[izin bekleniyor · iptal]")
	case u.bagli:
		return ""
	case u.oturumVardi:
		return u.ui.Sari("[bağlantı koptu]")
	case u.asama != "" || u.durduruldu:
		return u.ui.Soluk("[bağlı değil]")
	}
	return u.ui.Soluk("[bağlanıyor…]")
}

func (u *Uygulama) kapidakiler() string {
	if len(u.istekler) == 0 {
		return ""
	}
	return u.ui.Sari(fmt.Sprintf("[kapıda %d]", len(u.istekler)))
}

func sunucuAdi(adres string) string {
	if v, err := url.Parse(adres); err == nil && v.Host != "" {
		return v.Host
	}
	return adres
}

// kenarCubugu: yazılı kanallar (okunmamışlar), sesli kanallar ve içindekiler, çevrimiçi kişiler,
// kapıdakiler. Her satır tam w sütun.
func (e *TamEkran) kenarCubugu(w, h int) []string {
	u := e.u
	ui := u.ui
	if !u.oturumVardi {
		return slices.Repeat([]string{strings.Repeat(" ", w)}, h)
	}
	var s []string
	baslik := func(t string) { s = append(s, " "+ui.Soluk(ui.Kalin(t))) }
	if len(u.istekler) > 0 {
		s = append(s, " "+ui.Sari(ui.Kalin(fmt.Sprintf("KAPIDA · %d", len(u.istekler)))))
		for _, i := range u.istekler {
			s = append(s, "  "+ui.Ad(i.ad))
		}
		s = append(s, " "+ui.Soluk("komut: kabul <ad>"), "")
	}
	baslik("YAZILI")
	for _, k := range u.turdeki("yazi") {
		sag := ""
		if u.bahsedilen[k.ID] {
			sag = ui.Vurgu("@")
		} else if n := u.okunmamis[k.ID]; n > 0 {
			sag = ui.Sari(fmt.Sprint(n))
		}
		ad := "# " + k.Ad
		if k.ID == u.aktifKanal {
			s = append(s, "\x1b[1;7m"+doldur(" "+ad, w)+"\x1b[0m")
			continue
		}
		if sag != "" {
			ad = ui.Kalin(ad)
		}
		s = append(s, " "+iki(ad, sag, w-2))
	}
	s = append(s, "")
	baslik("SESLİ")
	for _, k := range u.turdeki("ses") {
		ad := "♪ " + k.Ad
		sag := ""
		if len(k.Kisiler) > 0 {
			sag = ui.Soluk(fmt.Sprint(len(k.Kisiler)))
		}
		if k.ID == u.sesKanal {
			ad = ui.Yesil(ui.Kalin(ad))
		}
		s = append(s, " "+iki(ad, sag, w-2))
		for _, p := range k.Kisiler {
			s = append(s, "   "+iki(e.kisiAdi(k.ID, p), ui.Soluk(kisiBayraklari(p)), w-4))
		}
	}
	s = append(s, "")
	baslik(fmt.Sprintf("ÇEVRİMİÇİ · %d", len(u.kimler)))
	for _, ad := range slices.SortedFunc(slices.Values(u.kimler), func(a, b string) int { return cmp.Compare(trKucuk(a), trKucuk(b)) }) {
		s = append(s, "  "+ui.Ad(ad))
	}
	s = sigdir(s, h, " "+ui.Soluk("…"))
	for i := range s {
		s[i] = doldur(s[i], w)
	}
	return s
}

// sigdir: tam h satır: fazlası yerine devam işareti, eksiği boş.
func sigdir(s []string, h int, devam string) []string {
	if len(s) > h {
		return append(s[:h-1], devam)
	}
	return append(s, make([]string, h-len(s))...)
}

// kisiAdi: sesli kanaldaki kişi; konuşuyorsa yeşil (yalnızca kendi kanalında bilinir).
func (e *TamEkran) kisiAdi(kanal string, p SesKisi) string {
	u := e.u
	if kanal == u.sesKanal {
		konusuyor := false
		if p.Ad == u.ben {
			konusuyor = !u.mikSessizMi() && u.motor.MikDurumu().Konusuyor
		} else if es := u.esler[p.Ad]; es != nil && es.mikKaynak != nil {
			konusuyor = es.mikKaynak.Ses.Durum().Konusuyor
		}
		if konusuyor {
			return u.ui.Yesil(u.ui.Kalin("● " + p.Ad))
		}
	}
	return u.ui.Soluk("○ ") + u.ui.Ad(p.Ad)
}

func kisiBayraklari(p SesKisi) string {
	var b []string
	switch {
	case p.Askida:
		b = append(b, "koptu")
	case p.Sagir:
		b = append(b, "sağır")
	case p.Sessiz:
		b = append(b, "sessiz")
	}
	if p.Yayin != nil {
		if p.Yayin.Goruntu {
			b = append(b, "ekran")
		} else {
			b = append(b, "ses")
		}
	}
	return strings.Join(b, " ")
}

// grupListesi: grup seçilirken sohbetin yerinde duran liste; sığmazsa sonu görünmez.
func (e *TamEkran) grupListesi(w, h int) []string {
	u := e.u
	ui := u.ui
	s := []string{"", ui.Kalin("Gruplar") + ui.Soluk(" · "+sunucuAdi(u.ayar.Sunucu)), ""}
	switch {
	case u.gruplar == nil:
		s = append(s, ui.Soluk("Gruplar alınıyor…"))
	case len(u.gruplar) == 0:
		s = append(s, sar(grupYok, w, 0)...)
	}
	for i, g := range u.gruplar {
		s = append(s, kes(ui.Soluk(fmt.Sprintf("%3d  ", i+1))+ui.Kalin(g.Ad)+ui.Soluk(" · "+u.grupOzeti(g)), w))
	}
	return sigdir(s, h, ui.Soluk("  …"))
}

// sohbet: açık kanalın mesajları: alttan yukarı, kaydırma kadar yukarıdan; h satır.
func (e *TamEkran) sohbet(w, h int) []string {
	u := e.u
	ui := u.ui
	gorunen := make([]string, h)
	orta := func(satirlar ...string) []string {
		for i, s := range satirlar[:min(h, len(satirlar))] {
			s = kes(s, w)
			gorunen[max(0, h-len(satirlar))/2+i] = strings.Repeat(" ", max(0, (w-gorunur(s))/2)) + s
		}
		return gorunen
	}
	switch {
	case u.bekleyenIstek:
		return orta(ui.Sari("Kapıyı çaldın; izin bekleniyor…") + ui.Soluk(" (vazgeçmek: komut bölmesinde iptal)"))
	case u.asama == "grup":
		return e.grupListesi(w, h)
	case u.asama != "":
		baslik := "Gruba giriliyor" // adı daha öğrenilmedi
		if u.grup.Ad != "" {
			baslik = ui.Kalin(u.grup.Ad) + " grubuna giriliyor"
		}
		return orta(baslik, "", girisNotu, "", ui.Soluk("Esc: gruplar"))
	case !u.oturumVardi && u.durduruldu:
		return orta(ui.Soluk("Bağlı değil · komut bölmesinde: bağlan · gruplar"))
	case !u.oturumVardi:
		return orta(ui.Soluk("bağlanıyor…"))
	case u.aktifKanal == "":
		return orta(ui.Soluk("Yazılı kanal yok (komut: kanal ekle yazı <ad>)"))
	case len(u.mesajlar) == 0 && u.istenenSayfa == 0:
		return orta(ui.Soluk("yükleniyor…"))
	case len(u.mesajlar) == 0:
		return orta(ui.Soluk("Henüz mesaj yok. İlk mesajı sen yaz."))
	}
	// Alttan yukarı: gereken kadar mesaj satıra çevrilir (ters sırada).
	gerek := h + e.kaydirma
	var ters []string
	ms := u.mesajlar
	i := len(ms) - 1
	for ; i >= 0 && len(ters) < gerek; i-- {
		satirlar := e.blok(ms, i, w)
		slices.Reverse(satirlar)
		ters = append(ters, satirlar...)
	}
	if i < 0 {
		// Yüklenen mesajların başı göründü.
		if u.gecmisBitti {
			ters = append(ters, ui.Soluk(kes("── #"+u.kanalAdi(u.aktifKanal)+" kanalının başı ──", w)))
		} else {
			ters = append(ters, ui.Soluk("daha eski mesajlar yükleniyor…"))
			if e.kaydirma+h >= len(ters) && u.istenenSayfa != ms[0].ID && u.bagli {
				u.gecmisIste(ms[0].ID)
			}
		}
		e.kaydirma = min(e.kaydirma, max(0, len(ters)-h))
	}
	if e.kaydirma == 0 {
		e.yeniAltta = 0
	}
	for r := range h {
		if k := e.kaydirma + (h - 1 - r); k < len(ters) {
			gorunen[r] = ters[k]
		}
	}
	return gorunen
}

// blok: i. mesajın satırları (günün ilkiyse üstünde gün ayracı).
func (e *TamEkran) blok(ms []Mesaj, i, w int) []string {
	satirlar := sar(e.u.mesajSatiri(ms[i]), w, 6)
	if gun := gunEtiketi(ms[i].Zaman); i == 0 || gunEtiketi(ms[i-1].Zaman) != gun {
		cizgi := max(2, (w-gorunur(gun)-2)/2)
		satirlar = slices.Insert(satirlar, 0, e.u.ui.Soluk(strings.Repeat("─", cizgi)+" "+gun+" "+strings.Repeat("─", cizgi)))
	}
	return satirlar
}

// bilgiSatiri: bildirim, geçmişte olduğun, yazanlar ya da tuş ipuçları.
func (e *TamEkran) bilgiSatiri() string {
	u := e.u
	ui := u.ui
	switch {
	case e.bildirim != "" && time.Since(e.bildirimZaman) < 6*time.Second:
		if e.bildirimHata {
			return " " + ui.Kirmizi("! "+e.bildirim)
		}
		return " " + ui.Soluk("· ") + e.bildirim
	case e.kaydirma > 0:
		s := " " + ui.Soluk("↑ geçmişe bakıyorsun")
		if e.yeniAltta > 0 {
			s += ui.Sari(fmt.Sprintf(" · %d yeni mesaj", e.yeniAltta))
		}
		return s + ui.Soluk(" · Esc: en alta")
	}
	if !u.oturumVardi {
		return " " + ui.Soluk("Alt+→ komutlar · Ctrl+C kapat")
	}
	if y := u.yazanlar(); y != "" {
		return " " + ui.Soluk(y)
	}
	return " " + ui.Soluk("Alt+→ komutlar · Alt+↑↓ kanal · PgUp/PgDn kaydır · Alt+M mik · Alt+D sağır · Ctrl+C kapat")
}

func (u *Uygulama) yazanlar() string {
	maps.DeleteFunc(u.yaziyorlar, func(_ string, z time.Time) bool { return time.Since(z) > 5*time.Second })
	adlar := slices.Sorted(maps.Keys(u.yaziyorlar))
	switch {
	case len(adlar) == 0:
		return ""
	case len(adlar) > 3:
		return strings.Join(adlar[:3], ", ") + " ve diğerleri yazıyor…"
	}
	return strings.Join(adlar, ", ") + " yazıyor…"
}

// istem: yazma satırının başı.
func (e *TamEkran) istem() string {
	u := e.u
	ui := u.ui
	istem := " "
	switch {
	case e.soru != nil:
		istem += ui.Sari(e.soru.metin) + " "
	case u.bekleyenIstek:
		istem += ui.Sari("[izin bekleniyor]") + " "
	case !u.oturumVardi && u.durduruldu:
		istem += ui.Soluk("[bağlı değil]") + " "
	case !u.oturumVardi:
		istem += ui.Soluk("[bağlanıyor…]") + " "
	}
	if e.soru == nil && u.aktifKanal != "" {
		istem += ui.Kalin("#"+u.kanalAdi(u.aktifKanal)) + " › "
	}
	return istem
}
