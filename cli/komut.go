package main

import (
	"encoding/json"
	"fmt"
	"slices"
	"strings"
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
			{[]string{"nick", "ad"}, "<yeni ad>", "adını değiştir", (*Uygulama).kNick, false},
			{[]string{"kabul"}, "<ad>", "kapıyı çalanı içeri al", func(u *Uygulama, a string) { u.kKarar(a, true) }, false},
			{[]string{"reddet"}, "<ad>", "kapıyı çalanı reddet", func(u *Uygulama, a string) { u.kKarar(a, false) }, false},
			{[]string{"at"}, "<ad>", "beyaz listeden çıkar (anahtarı iptal olur)", (*Uygulama).kAt, false},
			{[]string{"limit"}, "<2-50>", "beyaz liste sınırı", (*Uygulama).kLimit, false},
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

// ---------------------------------------------------------------- genel komutlar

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

// durumJSON: makinece okunur durum (denemeler için): "DURUM {...}".
func (u *Uygulama) durumJSON() {
	y := map[string]any{"ses": u.yayin.ses, "ekran": u.yayin.ekran != nil, "uygulamalar": u.motor.PaylasimKaynaklari()}
	if u.yayin.ekran != nil {
		y["bilgi"] = u.yayin.ekran.Bilgi()
	}
	b, _ := json.Marshal(map[string]any{"bagli": u.bagli, "ses": u.sesKanal, "esler": u.esOzetleri(), "yayin": y})
	u.ui.Yaz("DURUM " + string(b))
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
		u.ws.kapat()
		u.ws = nil
		u.durduruldu = true
		u.bekleyenIstek = false
		u.durum("İstek geri çekildi. (yeniden istemek: /bağlan · başka grup: /gruplar)", false)
	default:
		u.durum("Neyi? /iptal <dosya no> (süren aktarımlar: /aktarımlar)", true)
	}
}
