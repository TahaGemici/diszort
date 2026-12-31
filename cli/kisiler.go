package main

import (
	"cmp"
	"fmt"
	"maps"
	"slices"
	"strconv"
	"strings"
)

// Kişiler: çevrimiçi olanlar, beyaz liste, kapıyı çalanlar, ad değiştirme, birinin sesi. Adların yazılandan bulunması.

// istek: kapıda bekleyen.
type istek struct{ id, ad string }

func (u *Uygulama) istekGeldi(id, ad string, kayitli bool) {
	if slices.Contains(u.istekler, istek{id, ad}) {
		return // yinelenen istek: adın sahibi adını değiştirdi ya da atıldı; istek aynı
	}
	u.istekler = append(u.istekler, istek{id, ad})
	satir := u.ui.Sari("! ") + u.ui.Ad(ad) + u.ui.Sari(" girmek istiyor") + u.ui.Soluk(" · /kabul "+ad+" · /reddet "+ad)
	if kayitli {
		satir += "\n  " + u.ui.Kirmizi("Bu ad beyaz listede kayıtlı. Kabul edersen eski cihazının anahtarı iptal olur; gerçekten o mu, emin ol.")
	}
	u.ui.Yaz(satir)
	if u.ekran != nil {
		u.ekran.bildir(u.ui.Ad(ad)+u.ui.Sari(" girmek istiyor")+u.ui.Soluk(" · komut bölmesinde: kabul "+ad+" ya da reddet "+ad), false)
	}
	u.zil()
	u.ton("kapi")
}

func (u *Uygulama) istekSil(id string) {
	u.istekler = slices.DeleteFunc(u.istekler, func(i istek) bool { return i.id == id })
}

func (u *Uygulama) istekAdlari() (adlar []string) {
	for _, i := range u.istekler {
		adlar = append(adlar, i.ad)
	}
	return adlar
}

func (u *Uygulama) kKarar(arg string, kabul bool) {
	if !u.bagliMi() {
		return
	}
	if len(u.istekler) == 0 {
		u.durum("Bekleyen giriş isteği yok.", false)
		return
	}
	adlar := u.istekAdlari()
	sec := adEsle(adlar, strings.TrimPrefix(arg, "@"))
	if arg == "" && len(adlar) == 1 {
		sec = 0
	}
	if sec < 0 {
		u.durum("Kimin? Bekleyenler: "+strings.Join(adlar, ", "), true)
		return
	}
	i := u.istekler[sec]
	u.gonder(map[string]any{"type": "giris-karari", "id": i.id, "kabul": kabul})
	u.istekSil(i.id)
	if !kabul {
		u.durum(i.ad+" reddedildi.", false)
	}
}

// ---------------------------------------------------------------- beyaz liste

func (u *Uygulama) kKisiler(string) {
	u.ui.Yaz(u.ui.Kalin(fmt.Sprintf("Çevrimiçi — %d", len(u.kimler))))
	for _, ad := range u.kimler {
		s := "  " + u.ui.Ad(ad)
		if ad == u.ben {
			s += " (sen)"
		}
		if d, seste := u.sesDurumlari[ad]; seste {
			s += u.ui.Soluk(" ♪ " + u.kanalAdi(d.Kanal))
		}
		u.ui.Yaz(s)
	}
	disarida := slices.Clone(u.beyazListeAdlari)
	disarida = slices.DeleteFunc(disarida, func(ad string) bool { return slices.Contains(u.kimler, ad) })
	slices.Sort(disarida)
	if len(disarida) > 0 {
		u.ui.Yaz(u.ui.Kalin(fmt.Sprintf("Çevrimdışı — %d", len(disarida))))
		for _, ad := range disarida {
			u.ui.Yaz("  " + u.ui.Soluk(ad))
		}
	}
	if n := len(u.beyazListeAdlari); n > 0 {
		u.ui.Yaz(u.ui.Soluk(fmt.Sprintf("Beyaz liste %d/%d · /limit <n> · /at <ad>", n, u.maxKullanici)))
	}
	for _, i := range u.istekler {
		u.ui.Yaz(u.ui.Sari("  ! "+i.ad+" girmek istiyor") + u.ui.Soluk(" · /kabul "+i.ad+" · /reddet "+i.ad))
	}
}

func (u *Uygulama) kAt(arg string) {
	if !u.bagliMi() {
		return
	}
	ad := u.kisiAdi(strings.TrimPrefix(arg, "@"))
	if ad == "" {
		u.durum("Kimi? /at <ad>", true)
		return
	}
	if ad == u.ben {
		u.durum("Kendini atamazsın.", true)
		return
	}
	u.onayla(fmt.Sprintf("\"%s\" beyaz listeden çıkarılacak ve anahtarı iptal edilecek; tekrar girmek için izin istemesi gerekir. Emin misin?", ad), func() {
		u.gonder(map[string]any{"type": "at", "ad": ad})
	})
}

func (u *Uygulama) kLimit(arg string) {
	if !u.bagliMi() {
		return
	}
	n, err := strconv.Atoi(arg)
	if err != nil {
		u.durum(fmt.Sprintf("Beyaz liste %d/%d. Değiştirmek: /limit <2-50>", len(u.beyazListeAdlari), u.maxKullanici), false)
		return
	}
	u.gonder(map[string]any{"type": "kisi-limiti", "deger": min(50, max(2, n))})
}

// ---------------------------------------------------------------- ad değiştirme

// kNick: olmazsa nedenini sunucu söyler ("hata").
func (u *Uygulama) kNick(arg string) {
	switch {
	case !u.bagliMi():
	case arg == "" || arg == u.ben:
		u.durum("Adın: "+u.ben+" · değiştirmek: /nick <yeni ad>", false)
	default:
		u.gonder(map[string]any{"type": "ad-degistir", "ad": arg})
	}
}

// adiDegisti: biri (belki ben) adını değiştirdi. Kişi her yerde adıyla bilinir: elde ne varsa yeni ada geçer. Kanal ve
// kişi listelerinin yenisi hemen ardından gelir.
func (u *Uygulama) adiDegisti(eski, yeni string) {
	metin := eski + " adını değiştirdi: " + yeni
	if eski == u.ben {
		metin = "Yeni adın: " + yeni
		u.ben, u.girisAdi, u.ayar.Ad = yeni, yeni, yeni
	} else {
		k := u.ayar.kisi(eski) // sesinin bende ayarı (kanalda olmasa da)
		delete(u.ayar.Kisiler, eski)
		u.ayar.Kisiler[yeni] = k
	}
	u.ayarKaydet()
	mesajlar := slices.Clone(u.mesajlar)
	for i := range mesajlar {
		if mesajlar[i].Ad == eski {
			mesajlar[i].Ad = yeni
		}
	}
	u.mesajlariKoy(mesajlar)
	anahtariDegis(u.yaziyorlar, eski, yeni)
	u.dosyalardaAdDegisti(eski, yeni)
	u.seslideAdDegisti(eski, yeni)
	u.durum(metin, false)
}

// anahtariDegis: haritadaki kaydı yeni anahtarına taşır.
func anahtariDegis[V any](harita map[string]V, eski, yeni string) {
	if v, ok := harita[eski]; ok {
		delete(harita, eski)
		harita[yeni] = v
	}
}

// ---------------------------------------------------------------- birinin sesi (yalnızca sende)

func (u *Uygulama) kSeviye(arg string) {
	ad, pay, kalan := u.kisiArgumani(arg)
	n, err := strconv.Atoi(strings.Trim(kalan, "%"))
	if ad == "" || err != nil || n < 0 || n > 100 {
		u.durum("Kullanım: /seviye <kişi> [paylaşım] <0-100> (kişiler: /kişiler)", true)
		return
	}
	k := u.ayar.kisi(ad)
	if pay {
		k.YayinSeviye = n
		ad += " paylaşımı"
	} else {
		k.Seviye = n
	}
	u.kisiSesiDegisti()
	u.durum(fmt.Sprintf("%s: %%%d (yalnızca sende).", ad, n), false)
}

func (u *Uygulama) kSustur(arg string) {
	ad, pay, _ := u.kisiArgumani(arg)
	if ad == "" {
		u.durum("Kullanım: /sustur <kişi> [paylaşım] (kişiler: /kişiler)", true)
		return
	}
	k := u.ayar.kisi(ad)
	sustur := &k.Sustur
	if pay {
		sustur = &k.YayinSustur
		ad += " paylaşımı"
	}
	*sustur = !*sustur
	u.kisiSesiDegisti()
	if *sustur {
		u.durum(ad+" senin için susturuldu.", false)
	} else {
		u.durum(ad+" yeniden duyuluyor.", false)
	}
}

func (u *Uygulama) kisiSesiDegisti() {
	u.ayarKaydet()
	for _, es := range u.esler {
		u.esSesUygula(es)
	}
}

// kisiArgumani: "<kişi> [paylaşım] <değer>" → kişi ("" = tanınmadı), paylaşım mı, kalan.
func (u *Uygulama) kisiArgumani(arg string) (string, bool, string) {
	parcalar := strings.Fields(strings.TrimPrefix(arg, "@"))
	// Adda boşluk olabilir: bilinen bir adla en uzun eşleşme.
	for n := len(parcalar); n >= 1; n-- {
		if ad := u.kisiBul(strings.Join(parcalar[:n], " ")); ad != "" {
			kalan := parcalar[n:]
			pay := len(kalan) > 0 && strings.HasPrefix(sadelestir(kalan[0]), "payl")
			if pay {
				kalan = kalan[1:]
			}
			return ad, pay, strings.Join(kalan, " ")
		}
	}
	return "", false, ""
}

// ---------------------------------------------------------------- yazılan ad

func (u *Uygulama) bilinenAdlar() []string {
	adlar := slices.Concat(u.kimler, u.beyazListeAdlari, u.istekAdlari(), slices.Collect(maps.Keys(u.esler)))
	slices.Sort(adlar)
	return slices.Compact(adlar)
}

// kisiBul: yazılan ad bilinen kişilerden hangisi ("" = kimse ya da hangisi olduğu belli değil).
func (u *Uygulama) kisiBul(ad string) string {
	adlar := u.bilinenAdlar()
	if i := adEsle(adlar, ad); i >= 0 {
		return adlar[i]
	}
	return ""
}

func (u *Uygulama) kisiAdi(ad string) string { return cmp.Or(u.kisiBul(ad), ad) }

// adEsle: ara hangi ad (dizini, yoksa -1): önce birebir, sonra büyük/küçük harf, en son Türkçe harf
// farkı gözetilmeden. Adları yalnızca o farkla ayrılanlar ("cagla", "çağla") karışmaz; hangisi olduğu
// belli değilse hiçbiri seçilmez.
func adEsle(adlar []string, ara string) int {
	for _, bicim := range []func(string) string{strings.TrimSpace, trKucuk, sadelestir} {
		bulunan := -1
		for i, a := range adlar {
			switch {
			case bicim(a) != bicim(ara):
			case bulunan < 0:
				bulunan = i
			case a != adlar[bulunan]:
				return -1
			}
		}
		if bulunan >= 0 {
			return bulunan
		}
	}
	return -1
}

// adBul: adEsle gibi; hiçbiri değilse yalnızca birinin başı da olabilir.
func adBul(adlar []string, ara string) int {
	if i := adEsle(adlar, ara); i >= 0 || strings.TrimSpace(ara) == "" {
		return i
	}
	bulunan := -1
	for i, a := range adlar {
		if strings.HasPrefix(sadelestir(a), sadelestir(ara)) {
			if bulunan >= 0 {
				return -1
			}
			bulunan = i
		}
	}
	return bulunan
}

var trKucukHarf = strings.NewReplacer("I", "ı", "İ", "i")

func trKucuk(s string) string { return strings.ToLower(trKucukHarf.Replace(s)) }

// sadelestir: karşılaştırma için: küçük harf, Türkçe harfler sadeleşir.
func sadelestir(s string) string {
	return strings.NewReplacer("ı", "i", "ç", "c", "ş", "s", "ğ", "g", "ü", "u", "ö", "o", "â", "a", "î", "i", "û", "u").Replace(trKucuk(strings.TrimSpace(s)))
}
