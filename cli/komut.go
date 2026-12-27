package main

import (
	"cmp"
	"encoding/json"
	"fmt"
	"maps"
	"math"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/TahaGemici/diszort/cli/ekran"
)

// Komutlar. Komut bölmesinde yazılan her satır komuttur (başına "/" gerekmez). Betikte "/" ile
// başlayanlar komut, gerisi açık kanala mesajdır ("//" ile başlayan tek "/" ile gider). Adlarda Türkçe
// harf şart değil (yardım = yardim).

type komut struct {
	adlar    []string
	arg      string
	acik     string
	fn       func(u *Uygulama, arg string)
	disarida bool // gruba girmeden de çalışır
}

type komutBolumu struct {
	ad       string
	komutlar []komut
}

var komutlar []komutBolumu

func init() {
	komutlar = []komutBolumu{
		{"Genel", []komut{
			{[]string{"yardım", "y", "?"}, "", "bu liste", (*Uygulama).kYardim, true},
			{[]string{"durum"}, "", "bağlantı, sesli kanal, eşler, paylaşım, aktarımlar", (*Uygulama).kDurum, true},
			{[]string{"çık", "q"}, "", "programdan çık", func(u *Uygulama, _ string) { u.bitir(nil) }, true},
			{[]string{"güncelle"}, "", "yeni sürüme güncelle ve yeniden başlat", (*Uygulama).kGuncelle, true},
			{[]string{"bağlan"}, "", "yeniden bağlan (başka yerde girildiyse burada sürdür)", (*Uygulama).kBaglan, true},
			{[]string{"iptal"}, "[no]", "giriş isteğini geri çek ya da bir aktarımı durdur", (*Uygulama).kIptal, true},
		}},
		{"Gruplar", []komut{
			{[]string{"gruplar"}, "", "sunucudaki gruplar", (*Uygulama).kGruplar, true},
			{[]string{"grup"}, "<no|ad>", "başka bir gruba geç", (*Uygulama).kGrup, true},
		}},
		{"Yazılı kanallar", []komut{
			{[]string{"kanallar", "k"}, "", "kanallar ve sesli kanallardakiler", (*Uygulama).kKanallar, false},
			{[]string{"git", "g"}, "<kanal>", "yazılı kanala geç", (*Uygulama).kGit, false},
			{[]string{"kanal"}, "ekle yazı|ses <ad> · sil <kanal>", "kanal ekle / sil", (*Uygulama).kKanal, false},
		}},
		{"Dosyalar", []komut{
			{[]string{"dosya", "f"}, "<yol>…", "dosya paylaş (Tab yolu tamamlar; sürükle-bırak da olur)", (*Uygulama).kDosya, false},
			{[]string{"indir"}, "<no|ad>", "dosyayı İndirilenler'e indir", dosyayla((*Uygulama).dosyaIndir), false},
			{[]string{"aktarımlar"}, "", "süren indirmeler/gönderimler, sunduğun dosyalar", func(u *Uygulama, _ string) { u.aktarimlariYaz() }, false},
			{[]string{"bırak"}, "<no>", "paylaştığın dosyayı artık sunma", dosyayla((*Uygulama).paylasimiBirak), false},
		}},
		{"Sesli kanal", []komut{
			{[]string{"ses", "s"}, "<kanal>", "sesli kanala gir", (*Uygulama).kSes, false},
			{[]string{"ayrıl", "a"}, "", "sesli kanaldan çık", func(u *Uygulama, _ string) { u.sesKapat(true) }, false},
			{[]string{"mik", "m"}, "", "mikrofonu aç/kapat (Alt+M)", func(u *Uygulama, _ string) { u.mikDegistir() }, false},
			{[]string{"sağır", "d"}, "", "gelen sesleri kapat/aç (Alt+D)", func(u *Uygulama, _ string) { u.sagirDegistir() }, false},
			{[]string{"seviye"}, "<kişi> [paylaşım] <0-100>", "birinin sesi (yalnızca sende)", (*Uygulama).kSeviye, false},
			{[]string{"sustur"}, "<kişi> [paylaşım]", "birini yalnızca kendin için sustur / aç", (*Uygulama).kSustur, false},
			{[]string{"paylaş", "p"}, "[ekran [no] | ses [aygıt|uygulamalar] | gizle | göster | dur [ekran|ses]]", "ekranını ve/veya bilgisayarının sesini paylaş", (*Uygulama).kPaylas, false},
			{[]string{"ekranlar"}, "", "paylaşılabilecek monitörler", (*Uygulama).kEkranlar, false},
			{[]string{"debug"}, "", "kanaldaki her kişiyle bağlantın: toplam paket kaybı, oranı, ortalama ping", (*Uygulama).kDebug, false},
		}},
		{"Kişiler ve grup", []komut{
			{[]string{"kişiler", "u"}, "", "çevrimiçi ve çevrimdışı kişiler", (*Uygulama).kKisiler, false},
			{[]string{"kabul"}, "<ad>", "kapıyı çalanı içeri al", func(u *Uygulama, a string) { u.kKarar(a, true) }, false},
			{[]string{"reddet"}, "<ad>", "kapıyı çalanı reddet", func(u *Uygulama, a string) { u.kKarar(a, false) }, false},
			{[]string{"at"}, "<ad>", "beyaz listeden çıkar (anahtarı iptal olur)", (*Uygulama).kAt, false},
			{[]string{"limit"}, "<2-50>", "beyaz liste sınırı", (*Uygulama).kLimit, false},
			{[]string{"beyazliste"}, "", "beyaz listedekiler ve son girişleri", func(u *Uygulama, _ string) { u.gonder(map[string]any{"type": "beyaz-liste"}) }, false},
			{[]string{"sunucu"}, "", "grubun veritabanı boyutu, mesaj/dosya sayısı, sürüm", func(u *Uygulama, _ string) { u.gonder(map[string]any{"type": "sunucu-bilgi"}) }, false},
			{[]string{"temizle"}, "[#kanal] [gün]", "sohbeti temizle (hepsi ya da 1 günden eskiler)", (*Uygulama).kTemizle, false},
		}},
		{"Ayarlar", []komut{
			{[]string{"ayar"}, "[ad değer]", "ses ayarları (mikrofon, hoparlör, seviye, eşik, kalite, RED…)", (*Uygulama).kAyar, true},
			{[]string{"aygıtlar"}, "", "mikrofonlar ve hoparlörler", (*Uygulama).kAygitlar, true},
			{[]string{"dene"}, "", "mikrofonu dene: seviye, gürültü bastırma, eşik (yeniden yaz: bitir)", (*Uygulama).kDene, true},
		}},
	}
}

func komutBul(ad string) *komut {
	for _, b := range komutlar {
		for i := range b.komutlar {
			if slices.ContainsFunc(b.komutlar[i].adlar, func(a string) bool { return sadelestir(a) == sadelestir(ad) }) {
				return &b.komutlar[i]
			}
		}
	}
	return nil
}

// satirGeldi: komut bölmesinden ya da (betikte) girdiden bir satır.
func (u *Uygulama) satirGeldi(s string) {
	if so := u.ui.soruyuAl(); so != nil {
		so.cevap(s)
		return
	}
	s = strings.TrimSpace(s)
	satir, komutMu := strings.CutPrefix(s, "/")
	if u.ekran == nil && (!komutMu || strings.HasPrefix(satir, "/")) {
		if satir != "" {
			u.girince(func() { u.yaziGonder(satir) })
		}
		return
	}
	// Bölmeye dosya sürüklendi (yalnızca var olan dosyaların yolları; "/ev/resim.png" de olabilir).
	if yollar := yollariAyir(s); len(yollar) > 0 && hepsiDosyaMi(yollar) {
		u.girince(func() {
			u.onayla(fmt.Sprintf("%d dosya #%s kanalında paylaşılsın mı?", len(yollar), u.kanalAdi(u.aktifKanal)), func() { u.dosyalariPaylas(yollar) })
		})
		return
	}
	ad, arg, _ := strings.Cut(satir, " ")
	arg = strings.TrimSpace(arg)
	switch k := komutBul(ad); {
	case ad == "":
	case k == nil:
		u.durum("Bilinmeyen komut: "+ad+" (liste: /yardım; mesajlar sohbetten yazılır)", true)
	case k.disarida:
		k.fn(u, arg)
	default:
		u.girince(func() { k.fn(u, arg) })
	}
}

// girince: gruptayken hemen, bağlanılıyorsa girince yapılır. Dönüş false: yapılmayacak.
func (u *Uygulama) girince(f func()) bool {
	switch {
	case u.oturumVardi:
		f()
	case u.grup.ID == "" || u.bekleyenIstek || u.durduruldu:
		u.durum("Önce bir gruba gir (/gruplar).", true)
		return false
	default:
		u.bekleyenler = append(u.bekleyenler, f)
		if u.ekran != nil {
			u.durum("Girince yapılacak (bağlanılıyor…).", false)
		}
	}
	return true
}

// sohbetMesaji: sohbet bölmesinde yazılan: her zaman mesaj. Dönüş false: gönderilmedi.
func (u *Uygulama) sohbetMesaji(s string) bool {
	if u.oturumVardi {
		return u.yaziGonder(s)
	}
	return u.girince(func() {
		if !u.yaziGonder(s) {
			u.yaziGeriKoy(s)
		}
	})
}

// girdiDegisti: mesaj yazılıyor (en çok 4 sn'de bir bildirilir).
func (u *Uygulama) girdiDegisti(s string) {
	if u.aktifKanal == "" || !u.bagli || strings.TrimSpace(s) == "" || strings.HasPrefix(s, "/") || time.Since(u.yaziyorZamani) < 4*time.Second {
		return
	}
	u.yaziyorZamani = time.Now()
	u.gonder(map[string]any{"type": "yaziyor", "kanal": u.aktifKanal})
}

// onayla: geri alınamayan işlerden önce sorulur.
func (u *Uygulama) onayla(soru string, f func()) {
	u.ui.Sor(soru+" (e/h)", func(c string) {
		if slices.Contains([]string{"e", "evet", "y", "yes", "tamam"}, sadelestir(c)) {
			f()
		} else {
			u.durum("Vazgeçildi.", false)
		}
	})
}

func (u *Uygulama) bagliMi() bool {
	if !u.bagli {
		u.durum("Sunucuya bağlı değilsin.", true)
	}
	return u.bagli
}

// ---------------------------------------------------------------- genel

func (u *Uygulama) kYardim(string) {
	for _, b := range komutlar {
		u.ui.Yaz(u.ui.Kalin(b.ad))
		for _, k := range b.komutlar {
			s := "  /" + k.adlar[0]
			if len(k.adlar) > 1 {
				s += u.ui.Soluk(" (/" + strings.Join(k.adlar[1:], " /") + ")")
			}
			if k.arg != "" {
				s += " " + k.arg
			}
			u.ui.Yaz(s + u.ui.Soluk(" — "+k.acik))
		}
	}
	u.ui.Yaz(u.ui.Soluk("Bu bölmede yazılan komut olarak gider (başına / gerekmez; dosya sürüklersen açık kanalda paylaşılır). Tab tamamlar, ↑/↓ önceki komutlar."))
	u.ui.Yaz(u.ui.Soluk("Sohbet (sol bölme): yazılan mesaj olarak gider (Alt+Enter yeni satır, Tab @ad tamamlar). Alt+↑/↓ ya da Alt+1…9 kanal, ↑/↓ ve PgUp/PgDn kaydır, Esc en alta, Alt+M mikrofon, Alt+D sağır."))
	u.ui.Yaz(u.ui.Soluk("Bölmeler arası Alt+← / → ya da F6; Ctrl+C (hangi bölmede olursa) kapatır."))
}

func (u *Uygulama) kDurum(arg string) {
	if arg == "json" {
		u.durumJSON()
		return
	}
	b := "bağlı"
	if !u.bagli {
		b = "bağlı değil"
	}
	u.ui.Yaz(u.ui.Kalin(surumYazisi()) + u.ui.Soluk(" · "+u.ayar.Sunucu+" · "+b))
	if u.oturumVardi {
		u.ui.Yaz("  grup: " + u.ui.Kalin(u.grup.Ad) + " · " + u.ui.Ad(u.ben))
	}
	u.sesDurumuYaz()
	if u.yayin.ekran != nil {
		u.ui.Yaz("  ekran: " + u.yayin.ekran.Bilgi())
	}
	if len(u.dosyalar.indirmeler)+len(u.dosyalar.gonderimler) > 0 {
		u.aktarimlariYaz()
	}
}

func (u *Uygulama) kGuncelle(string) {
	if u.guncelleniyor {
		u.durum("Güncelleme zaten sürüyor.", false)
		return
	}
	u.guncelleniyor = true
	u.durum("Yeni sürüm aranıyor…", false)
	go func() {
		yeni, err := guncelle(nil, func(m string) { u.calistir(func() { u.durum(m, false) }) })
		u.calistir(func() {
			u.guncelleniyor = false
			switch {
			case err != nil:
				u.durum("Güncellenemedi: "+err.Error(), true)
			case yeni == "":
				u.durum("Zaten son sürüm: "+surum, false)
			default:
				u.durum("Güncellendi: "+yeni+"; yeniden başlatılıyor…", false)
				u.bitir(errYenidenBaslat) // main başlatır (terminal eski haline döndükten sonra)
			}
		})
	}()
}

func (u *Uygulama) kBaglan(string) {
	switch {
	case u.bagli:
		u.durum("Zaten bağlısın.", false)
	case u.asama != "":
		u.durum("Önce sorulanı cevapla.", true)
	case u.grupAyari().Anahtar == "":
		u.adSor("")
	default:
		u.kapiyiCal("Bağlanılıyor…")
	}
}

func (u *Uygulama) kIptal(arg string) {
	switch {
	case arg != "":
		dosyayla((*Uygulama).aktarimIptal)(u, arg)
	case u.bekleyenIstek:
		if s := u.ws; s != nil {
			go s.yaz(map[string]any{"type": "giris-iptal"})
			time.AfterFunc(300*time.Millisecond, s.kapat)
		}
		u.durduruldu = true
		u.bekleyenIstek = false
		u.durum("İstek geri çekildi. (yeniden istemek: /bağlan · başka grup: /gruplar)", false)
	default:
		u.durum("Neyi? /iptal <dosya no> (süren aktarımlar: /aktarımlar)", true)
	}
}

// ---------------------------------------------------------------- yazılı kanallar

func (u *Uygulama) kKanallar(string) {
	u.ui.Yaz(u.ui.Kalin("Yazılı kanallar"))
	for _, k := range u.kanallar {
		if k.Tur != "yazi" {
			continue
		}
		s := "  #" + k.Ad
		if k.ID == u.aktifKanal {
			s = u.ui.Kalin(s + " ◄")
		}
		if n := u.okunmamis[k.ID]; n > 0 {
			s += u.ui.Sari(fmt.Sprintf(" (%d yeni)", n))
		}
		u.ui.Yaz(s)
	}
	u.ui.Yaz(u.ui.Kalin("Sesli kanallar"))
	for _, k := range u.kanallar {
		if k.Tur != "ses" {
			continue
		}
		s := "  ♪ " + k.Ad
		if len(k.Kisiler) > 0 {
			s += u.ui.Soluk(fmt.Sprintf(" %d/%d", len(k.Kisiler), u.sunucuMax))
		}
		if k.ID == u.sesKanal {
			s = u.ui.Yesil(s + " ◄")
		}
		u.ui.Yaz(s)
		for _, p := range k.Kisiler {
			u.ui.Yaz("      " + u.ui.Ad(p.Ad) + " " + u.ui.Soluk(kisiBayraklari(p)))
		}
	}
}

func (u *Uygulama) kGit(arg string) {
	k := u.kanalBul(arg, "yazi")
	if k == nil {
		u.durum("Böyle bir yazılı kanal yok: "+arg+" (/kanallar)", true)
		return
	}
	if k.ID == u.aktifKanal {
		u.durum("Zaten #"+k.Ad+" kanalındasın.", false)
		return
	}
	u.kanalSec(k.ID)
}

func (u *Uygulama) kKanal(arg string) {
	if !u.bagliMi() {
		return
	}
	alt, kalan, _ := strings.Cut(arg, " ")
	switch sadelestir(alt) {
	case "ekle":
		tur, ad, _ := strings.Cut(strings.TrimSpace(kalan), " ")
		t := map[string]string{"yazi": "yazi", "yazili": "yazi", "ses": "ses", "sesli": "ses"}[sadelestir(tur)]
		ad = strings.TrimSpace(ad)
		if t == "" || ad == "" {
			u.durum("Kullanım: /kanal ekle yazı <ad>  ya da  /kanal ekle ses <ad>", true)
			return
		}
		u.gonder(map[string]any{"type": "kanal-ekle", "tur": t, "ad": kisalt(ad, 24)})
	case "sil":
		k := u.kanalBul(kalan, "")
		if k == nil {
			u.durum("Böyle bir kanal yok: "+kalan, true)
			return
		}
		uyari := fmt.Sprintf("\"%s\" kanalı silinecek", k.Ad)
		if k.Tur == "yazi" {
			uyari += " ve içindeki mesajlar ile dosyalar da silinecek."
		} else if len(k.Kisiler) > 0 {
			uyari += "; içindeki kişiler kanaldan çıkarılacak."
		}
		u.onayla(uyari+" Emin misin?", func() { u.gonder(map[string]any{"type": "kanal-sil", "kanal": k.ID}) })
	default:
		u.durum("Kullanım: /kanal ekle yazı|ses <ad>  ·  /kanal sil <kanal>", true)
	}
}

// ---------------------------------------------------------------- dosyalar

func (u *Uygulama) kDosya(arg string) {
	yollar := yollariAyir(arg)
	if len(yollar) == 0 {
		u.durum("Kullanım: /dosya <yol> [yol…] (Tab tamamlar; dosyayı terminale sürükleyebilirsin)", true)
		return
	}
	u.dosyalariPaylas(yollar)
}

// dosyayla: numarası ya da adı yazılan dosyayla yapılan iş.
func dosyayla(f func(*Uygulama, *dosyaKaydi)) func(*Uygulama, string) {
	return func(u *Uygulama, arg string) {
		if k, err := u.dosyaBul(arg); err != nil {
			u.durum(err.Error(), true)
		} else {
			f(u, k)
		}
	}
}

// ---------------------------------------------------------------- sesli kanal

func (u *Uygulama) kSes(arg string) {
	if sesliler := u.kanalAdlari("ses"); arg == "" && len(sesliler) == 1 {
		arg = sesliler[0]
	}
	if k := u.kanalBul(arg, "ses"); k != nil {
		u.sesAc(k.ID)
	} else if arg == "" {
		u.durum("Hangi kanal? /ses <kanal> (/kanallar)", true)
	} else {
		u.durum("Böyle bir sesli kanal yok: "+arg+" (/kanallar)", true)
	}
}

// kisiArgumani: "<kişi> [paylaşım] <değer>" → kişi ("" = tanınmadı), paylaşım mı, kalan.
func (u *Uygulama) kisiArgumani(arg string) (string, bool, string) {
	parcalar := strings.Fields(arg)
	// Adda boşluk olabilir: bilinen bir adla en uzun eşleşme.
	for n := len(parcalar); n >= 1; n-- {
		ad := u.kisiBul(strings.TrimPrefix(strings.Join(parcalar[:n], " "), "@"))
		if ad == "" {
			continue
		}
		kalan := parcalar[n:]
		pay := len(kalan) > 0 && strings.HasPrefix(sadelestir(kalan[0]), "payl")
		if pay {
			kalan = kalan[1:]
		}
		return ad, pay, strings.Join(kalan, " ")
	}
	return "", false, ""
}

func (u *Uygulama) bilinenAdlar() []string {
	adlar := map[string]bool{}
	for _, k := range u.kimler {
		adlar[k.Ad] = true
	}
	for _, a := range u.beyazListeAdlari {
		adlar[a] = true
	}
	for a := range u.esler {
		adlar[a] = true
	}
	for _, i := range u.istekler {
		adlar[i.ad] = true
	}
	return slices.Sorted(maps.Keys(adlar))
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
	susturuldu := *sustur
	u.kisiSesiDegisti()
	if susturuldu {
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

func (u *Uygulama) kPaylas(arg string) {
	alt, kalan, _ := strings.Cut(arg, " ")
	kalan = strings.TrimSpace(kalan)
	switch sadelestir(alt) {
	case "":
		if u.yayin.ses && u.yayin.ekran != nil && !u.yayin.ekransiz {
			u.durum("Zaten ekranını ve sesini paylaşıyorsun. ("+u.yayinOzeti()+"; bitirmek: /paylaş dur)", false)
			return
		}
		if !u.yayin.ses {
			u.paylasSes(u.ayar.Ses.YayinAygit)
		}
		if u.yayin.ekran == nil {
			u.paylasEkran(0)
		} else if u.yayin.ekransiz {
			u.ekranGizle(false)
		}
	case "ekran":
		no, _ := strconv.Atoi(kalan) // yazılmadıysa 0: birincil monitör
		if strings.HasPrefix(sadelestir(kalan), "tum") {
			no = -1
		}
		u.paylasEkran(no)
	case "ses":
		aygit := u.ayar.Ses.YayinAygit
		if kalan != "" {
			var err error
			if aygit, err = u.aygitSec(kalan, false); err != nil {
				u.durum(err.Error(), true)
				return
			}
		}
		if u.yayin.ses {
			if u.yayin.sesAygit == aygit {
				u.durum("Ses zaten paylaşılıyor.", false)
				return
			}
			u.motor.Paylasim(false, "")
		}
		u.ayar.Ses.YayinAygit = aygit
		u.ayarKaydet()
		u.paylasSes(aygit)
	case "gizle":
		u.ekranGizle(true)
	case "goster":
		u.ekranGizle(false)
	case "dur", "bitir", "kapat":
		switch sadelestir(kalan) {
		case "ekran":
			u.ekranDurdur()
		case "ses":
			u.sesPaylasimiDurdur()
		default:
			if !u.yayin.var_() && u.yayin.ekranAc == nil {
				u.durum("Paylaşım yok.", false)
				return
			}
			u.yayinDurdur(true)
		}
	default:
		u.durum("Kullanım: /paylaş · /paylaş ekran [no|tümü] · /paylaş ses [aygıt|uygulamalar] · /paylaş gizle|göster · /paylaş dur [ekran|ses]", true)
	}
}

func (u *Uygulama) kEkranlar(string) {
	switch ekran.Oturum() {
	case "wayland":
		u.ui.Yaz("Wayland: paylaşılacak ekranı (ya da pencereyi) masaüstünün seçim penceresi sorar; seçim hatırlanır." + u.ui.Soluk(" (başka bir ekran seçmek için: /ayar ekran-seçimi sıfırla)"))
	case "x11", "windows":
		ml, err := ekran.Monitorler()
		if err != nil {
			u.durum("Monitörler okunamadı: "+err.Error(), true)
			return
		}
		for _, m := range ml {
			u.ui.Yaz("  " + m.String())
		}
		u.ui.Yaz(u.ui.Soluk("  /paylaş ekran <no> (ya da tümü); numarasız: birincil monitör"))
	default:
		u.durum("Masaüstü oturumu bulunamadı.", true)
	}
}

// ---------------------------------------------------------------- kişiler ve sunucu

func (u *Uygulama) kKisiler(string) {
	cevrimici := map[string]bool{}
	u.ui.Yaz(u.ui.Kalin(fmt.Sprintf("Çevrimiçi — %d", len(u.kimler))))
	for _, k := range u.kimler {
		cevrimici[k.Ad] = true
		ek := "çevrimiçi"
		if k.Ses != nil {
			ek = "♪ " + u.kanalAdi(*k.Ses)
		}
		ben := ""
		if k.Ad == u.ben {
			ben = " (sen)"
		}
		u.ui.Yaz("  " + u.ui.Ad(k.Ad) + ben + u.ui.Soluk(" "+ek))
	}
	var disarida []string
	for _, a := range u.beyazListeAdlari {
		if !cevrimici[a] {
			disarida = append(disarida, a)
		}
	}
	slices.Sort(disarida)
	if len(disarida) > 0 {
		u.ui.Yaz(u.ui.Kalin(fmt.Sprintf("Çevrimdışı — %d", len(disarida))))
		for _, a := range disarida {
			u.ui.Yaz("  " + u.ui.Soluk(a))
		}
	}
	if n := len(u.beyazListeAdlari); n > 0 {
		u.ui.Yaz(u.ui.Soluk(fmt.Sprintf("Beyaz liste %d/%d · /limit <n> · /at <ad>", n, u.maxKullanici)))
	}
	for _, i := range u.istekler {
		u.ui.Yaz(u.ui.Sari("  ! "+i.ad+" girmek istiyor") + u.ui.Soluk(" · /kabul "+i.ad+" · /reddet "+i.ad))
	}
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
	if arg == "" && len(u.istekler) == 1 {
		sec = 0
	} else if sec < 0 {
		sec = slices.IndexFunc(u.istekler, func(i istek) bool { return i.id == arg })
	}
	if sec < 0 {
		u.durum("Kimin? Bekleyenler: "+strings.Join(adlar, ", "), true)
		return
	}
	id, ad := u.istekler[sec].id, u.istekler[sec].ad
	u.gonder(map[string]any{"type": "giris-karari", "id": id, "kabul": kabul})
	u.istekSil(id)
	if !kabul {
		u.durum(ad+" reddedildi.", false)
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
	n = min(50, max(2, n))
	u.gonder(map[string]any{"type": "kisi-limiti", "deger": n})
}

// temizlikArgumani: "[#kanal] [gün]" (gün başta da olur). Kanalın adında boşluk ve sayı olabilir.
func (u *Uygulama) temizlikArgumani(arg string) (kanal string, gun int, ok bool) {
	if arg == "" {
		return "", 0, true
	}
	if n, err := strconv.Atoi(arg); err == nil {
		return "", n, true
	}
	if k := u.kanalTam(arg, "yazi"); k != nil {
		return k.ID, 0, true
	}
	p := strings.Fields(arg)
	for _, d := range [][2]string{{p[len(p)-1], strings.Join(p[:len(p)-1], " ")}, {p[0], strings.Join(p[1:], " ")}} {
		if n, err := strconv.Atoi(d[0]); err == nil {
			if k := u.kanalBul(d[1], "yazi"); k != nil {
				return k.ID, n, true
			}
		}
	}
	if k := u.kanalBul(arg, "yazi"); k != nil {
		return k.ID, 0, true
	}
	return "", 0, false
}

func (u *Uygulama) kTemizle(arg string) {
	if !u.bagliMi() {
		return
	}
	kanal, gun, ok := u.temizlikArgumani(arg)
	if !ok {
		u.durum("Böyle bir yazılı kanal yok: "+arg+" (kullanım: /temizle [#kanal] [gün])", true)
		return
	}
	if gun != 0 && gun != 1 {
		u.durum("Yalnızca 1 günden eskiler temizlenebilir (gün yazılmazsa hepsi); 1 haftadan eskiler kendiliğinden silinir.", true)
		return
	}
	kapsam := "Tüm yazılı kanallardaki"
	if kanal != "" {
		kapsam = "#" + u.kanalAdi(kanal) + " kanalındaki"
	}
	ne := "bütün mesajlar"
	if gun > 0 {
		ne = "1 günden eski mesajlar"
	}
	u.onayla(fmt.Sprintf("%s %s ve paylaşılan dosyaların kayıtları kalıcı olarak silinecek (geri alınamaz). Emin misin?", kapsam, ne), func() {
		u.gonder(map[string]any{"type": "sohbet-temizle", "kanal": kanal, "gun": gun})
	})
}

// ---------------------------------------------------------------- Tab tamamlama

// ortakBas: adayların ortak başı. duyarsiz: büyük/küçük harf ayrılmaz (adlar, komutlar).
func ortakBas(adaylar []string, duyarsiz bool) string {
	if len(adaylar) == 0 {
		return ""
	}
	bas := []rune(adaylar[0])
	for _, a := range adaylar[1:] {
		r := []rune(a)
		n := 0
		for n < len(bas) && n < len(r) && (bas[n] == r[n] || duyarsiz && strings.EqualFold(string(bas[n]), string(r[n]))) {
			n++
		}
		bas = bas[:n]
	}
	return string(bas)
}

// tamamlaListe: girdinin sonundaki son'u adaylardan tamamla. Dönüş: yeni girdi ve (birden çoksa)
// seçenekler.
func tamamlaListe(girdi, son string, adaylar []string) (string, []string) {
	var uyan []string
	for _, a := range adaylar {
		if strings.HasPrefix(sadelestir(a), sadelestir(son)) {
			uyan = append(uyan, a)
		}
	}
	bas := girdi[:len(girdi)-len(son)]
	if len(uyan) == 1 {
		return bas + uyan[0] + " ", nil
	}
	if o := ortakBas(uyan, true); len([]rune(o)) > len([]rune(son)) {
		return bas + o, uyan
	}
	return girdi, uyan
}

// tamamla: komut satırında Tab (girdi: imlece kadar olan).
func (u *Uygulama) tamamla(girdi string) (string, []string) {
	ad, arg, argVar := strings.Cut(strings.TrimPrefix(girdi, "/"), " ")
	if !argVar {
		var adlar []string
		for _, b := range komutlar {
			for _, k := range b.komutlar {
				adlar = append(adlar, k.adlar[0])
			}
		}
		return tamamlaListe(girdi, ad, adlar)
	}
	k := komutBul(ad)
	if k == nil {
		return girdi, nil
	}
	alt, kalan, altBitti := strings.Cut(arg, " ")
	alt = sadelestir(alt)
	son := arg[strings.LastIndex(arg, " ")+1:] // yazılmakta olan sözcük
	switch k.adlar[0] {
	// Adlarda boşluk olabilir ("git Film Ge"): argümanın bütünü tamamlanır.
	case "grup":
		return tamamlaListe(girdi, arg, u.grupAdlari())
	case "git", "temizle":
		return tamamlaListe(girdi, arg, u.kanalAdlari("yazi"))
	case "ses":
		return tamamlaListe(girdi, arg, u.kanalAdlari("ses"))
	case "kabul", "reddet":
		return tamamlaListe(girdi, arg, u.istekAdlari())
	case "indir", "bırak", "iptal":
		return tamamlaListe(girdi, arg, u.dosyaAdlari())
	case "at", "seviye", "sustur":
		if y, l := tamamlaListe(girdi, arg, u.bilinenAdlar()); y != girdi || l != nil || !altBitti {
			return y, l
		}
		return tamamlaListe(girdi, son, []string{"paylaşım"})
	case "dosya":
		return yolTamamla(girdi, arg)
	case "kanal":
		switch {
		case !altBitti:
			return tamamlaListe(girdi, arg, []string{"ekle", "sil"})
		case alt == "sil":
			return tamamlaListe(girdi, kalan, u.kanalAdlari(""))
		case !strings.Contains(kalan, " "):
			return tamamlaListe(girdi, kalan, []string{"yazı", "ses"})
		}
	case "paylaş":
		if !altBitti {
			return tamamlaListe(girdi, arg, []string{"ekran", "ses", "gizle", "göster", "dur"})
		} else if alt == "dur" {
			return tamamlaListe(girdi, kalan, []string{"ekran", "ses"})
		}
	case "ayar":
		if !altBitti {
			return tamamlaListe(girdi, arg, ayarAdlari(u.ayarlar()))
		} else if a := u.ayarBul(alt); a != nil {
			return tamamlaListe(girdi, kalan, a.secenekler)
		}
	}
	return girdi, nil
}

// durumJSON: makinece okunur durum (denemeler için): "DURUM {...}".
func (u *Uygulama) durumJSON() {
	esler := map[string]any{}
	for ad, es := range u.esler {
		d := map[string]any{"durum": es.durum.String(), "tip": es.sonTip, "rttMs": math.Round(es.rtt * 1000), "izliyor": es.izliyor}
		if es.mikKaynak != nil {
			s := es.mikKaynak.Ses.Durum()
			d["mik"] = map[string]any{"alinan": s.Alinan, "red": s.Red, "uydurulan": s.Uydurulan, "kurtarilan": s.Kurtarilan, "konusuyor": s.Konusuyor, "caliyor": s.Caliyor, "tamponMs": math.Round(s.TamponMs)}
		}
		if es.payKaynak != nil {
			s := es.payKaynak.Ses.Durum()
			d["yayin"] = map[string]any{"alinan": s.Alinan, "konusuyor": s.Konusuyor}
		}
		if es.mikIz != nil {
			d["gidenRed"] = es.mikIz.redGidiyor()
		}
		esler[ad] = d
	}
	md := u.motor.MikDurumu()
	y := map[string]any{"ses": u.yayin.ses, "ekran": u.yayin.ekran != nil, "gizli": u.yayin.ekransiz, "uygulamalar": u.motor.PaylasimKaynaklari()}
	if u.yayin.ekran != nil {
		y["bilgi"] = u.yayin.ekran.Bilgi()
	}
	v := map[string]any{"bagli": u.bagli, "grup": u.grup.Ad, "ben": u.ben, "ses": u.sesKanal, "kanal": u.aktifKanal, "mik": map[string]any{"acik": md.Acik, "konusuyor": md.Konusuyor, "aygit": md.Aygit}, "esler": esler, "yayin": y, "indirmeler": len(u.dosyalar.indirmeler), "paylasimlarim": len(u.dosyalar.paylasimlarim)}
	b, _ := json.Marshal(v)
	u.ui.Yaz("DURUM " + string(b))
}
