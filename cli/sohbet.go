package main

import (
	"fmt"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf16"
	"unicode/utf8"
)

// Yazılı kanaldaki mesajlar: geçmiş, gelenler, gönderilenler, temizlik (bkz. web/sohbet.js).

// sonNo: açık kanalda eldeki en yeni mesaj (0: yok).
func (u *Uygulama) sonNo() int64 {
	if n := len(u.mesajlar); n > 0 {
		return u.mesajlar[n-1].ID
	}
	return 0
}

// gecmisIste: açık kanalın once'den eski mesajları; 0: en yeniler (kanal açılınca ve yeniden bağlanınca).
func (u *Uygulama) gecmisIste(once int64) {
	u.istenenSayfa = once
	if once == 0 {
		u.gorulenSon = u.sonNo() // yanıt beklenirken canlı düşenler sayılmaz
	}
	u.gonder(map[string]any{"type": "gecmis", "kanal": u.aktifKanal, "once": once})
}

// gecmisGeldi: m.Ilk: kanalda duran en eski mesaj (0: yok); öncekiler silinmiştir.
func (u *Uygulama) gecmisGeldi(m Gelen) {
	u.gidenleriDenetle(m.Kanal, m.Mesajlar)
	if m.Kanal != u.aktifKanal {
		return
	}
	if m.Once > 0 {
		if len(u.mesajlar) == 0 || u.mesajlar[0].ID != m.Once {
			return // kanal bu arada yeniden açıldı ya da eldeki eskiler bırakıldı: arada boşluk kalırdı
		}
		u.mesajlariKoy(append(m.Mesajlar, u.mesajlar...))
	} else {
		yeniler := mesajSuz(m.Mesajlar, func(x Mesaj) bool { return x.ID > u.sonNo() })
		// Sayfa eldekilere değmiyorsa (kopukken çok mesaj gelmiş) eskiler bırakılır: arada görünmeyen boşluk
		// kalmasın.
		var eskiler []Mesaj
		if len(m.Mesajlar) > 0 && u.gorulenSon >= m.Mesajlar[0].ID {
			eskiler = mesajSuz(u.mesajlar, func(x Mesaj) bool { return x.ID >= m.Ilk && x.ID < m.Mesajlar[0].ID })
		}
		u.mesajlariKoy(append(eskiler, m.Mesajlar...))
		if u.ekran == nil {
			u.mesajlariYaz(yeniler[max(0, len(yeniler)-25):], "")
		} else if u.gorulenSon > 0 {
			u.ekran.altaEklendi(yeniler...)
		}
	}
	u.istenenSayfa = -1
	u.gecmisBitti = len(u.mesajlar) == 0 || u.mesajlar[0].ID <= m.Ilk
}

func mesajSuz(liste []Mesaj, kalsin func(Mesaj) bool) (l []Mesaj) {
	for _, x := range liste {
		if kalsin(x) {
			l = append(l, x)
		}
	}
	return l
}

// mesajlariKoy: açık kanalın mesajları değişti; geçmişe bakılıyorsa görünen yer kaymaz.
func (u *Uygulama) mesajlariKoy(yeni []Mesaj) {
	if u.ekran != nil {
		u.ekran.yeriKoru(u.mesajlar, yeni)
	}
	u.mesajlar = yeni
}

func (u *Uygulama) mesajGeldi(kanal string, m Mesaj) {
	if m.Dosya != nil {
		u.dosyaGoruldu(*m.Dosya, m.Ad)
	}
	benim := m.Ad == u.ben
	bahsetti := !benim && u.bahsediyorMu(m.Metin)
	if benim {
		u.yankiGeldi(kanal, m)
	}
	if bahsetti {
		u.zil()
	}
	if kanal != u.aktifKanal {
		if !benim {
			u.okunmamis[kanal]++
		}
		if bahsetti {
			u.bahsedilen[kanal] = true
			ad := u.kanalAdi(kanal)
			u.ui.Yaz(u.ui.Sari("@ #"+ad) + " " + u.mesajSatiri(m) + u.ui.Soluk("  (/git "+ad+")"))
			if u.ekran != nil {
				u.ekran.bildir(u.ui.Sari("@ #"+ad)+" "+u.ui.Ad(m.Ad)+": "+kisalt(m.Metin, 80)+u.ui.Soluk("  (Alt+↑↓ ile kanala geç)"), false)
			}
		}
		return
	}
	delete(u.yaziyorlar, m.Ad)
	oncekiGun := ""
	if n := len(u.mesajlar); n > 0 {
		oncekiGun = gunEtiketi(u.mesajlar[n-1].Zaman)
	}
	liste := append(u.mesajlar, m)
	// Çok birikince eskiler bellekten atılır (geçmişe bakılmıyorsa); istenince sunucudan yine gelir.
	if n := len(liste); n > 2000 && (u.ekran == nil || u.ekran.kaydirma == 0) {
		liste = liste[n-2000:]
		u.gecmisBitti = false
	}
	u.mesajlariKoy(liste)
	if u.ekran != nil {
		u.ekran.altaEklendi(m)
	} else {
		u.mesajlariYaz([]Mesaj{m}, oncekiGun)
	}
}

// sohbetTemizlendi: zamanı m.Once'den eski mesajlar (0: hepsi) sunucudan silindi (m.Ad boş: süresi doldu;
// sessizce kaldırılır).
func (u *Uygulama) sohbetTemizlendi(m Gelen) {
	if m.Ad != "" {
		kapsam := "tüm kanallar"
		if m.Kanal != "" {
			kapsam = "#" + u.kanalAdi(m.Kanal)
		}
		if m.Once > 0 {
			kapsam += ", 1 günden eski"
		}
		u.durum(fmt.Sprintf("%s sohbeti temizledi (%s): %d mesaj silindi.", m.Ad, kapsam, int64(m.Silinen)), false)
	}
	for _, k := range u.kanallar {
		if m.Once == 0 && (m.Kanal == "" || m.Kanal == k.ID) { // yalnızca eskiler silindiyse okunmamışlar duruyor
			delete(u.okunmamis, k.ID)
			delete(u.bahsedilen, k.ID)
		}
	}
	kalan := mesajSuz(u.mesajlar, func(x Mesaj) bool { return m.Once > 0 && x.Zaman >= m.Once })
	if (m.Kanal == "" || m.Kanal == u.aktifKanal) && len(kalan) < len(u.mesajlar) {
		u.mesajlariKoy(kalan)
		u.gecmisBitti = true // eldekilerin başı silinmişse ondan eskisi de yoktur
	}
	// Mesajı silinen dosyalar artık sunulmaz: sunucu geri çevirir.
	if len(u.dosyalar.paylasimlarim) > 0 {
		u.paylasimlariBildir()
	}
}

// ---------------------------------------------------------------- gösterme

// mesajSatiri: bir mesajın terminaldeki hali.
func (u *Uygulama) mesajSatiri(m Mesaj) string {
	bas := u.ui.Soluk(saatYaz(m.Zaman)) + " " + u.ui.Ad(m.Ad)
	if m.Dosya != nil {
		return bas + " " + u.dosyaSatiri(u.dosyaGoruldu(*m.Dosya, m.Ad))
	}
	return bas + ": " + strings.ReplaceAll(u.metinCiz(m.Metin), "\n", "\n      ")
}

// mesajlariYaz: betikte sohbet.
func (u *Uygulama) mesajlariYaz(liste []Mesaj, oncekiGun string) {
	for _, m := range liste {
		if gun := gunEtiketi(m.Zaman); gun != oncekiGun {
			u.ui.Yaz(u.ui.Soluk("── " + gun + " ──"))
			oncekiGun = gun
		}
		u.ui.Yaz(u.mesajSatiri(m))
	}
}

func saatYaz(z int64) string { return time.UnixMilli(z).Format("15:04") }

func gunEtiketi(z int64) string {
	d, simdi := time.UnixMilli(z), time.Now()
	switch d.Format(time.DateOnly) {
	case simdi.Format(time.DateOnly):
		return "Bugün"
	case simdi.AddDate(0, 0, -1).Format(time.DateOnly):
		return "Dün"
	}
	aylar := [...]string{"Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran", "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"}
	return fmt.Sprintf("%d %s %d", d.Day(), aylar[d.Month()-1], d.Year())
}

var baglantiKalibi = regexp.MustCompile(`(?i)https?://[^\s<>"']+`)

// baglantiKirp: cümlenin noktalaması bağlantıya katılmaz; kapanan parantez, bağlantının içinde açıldıysa
// kalır: "(bkz. https://ornek.com/a)" → …/a, "https://tr.wikipedia.org/wiki/Mersin_(il)" → olduğu gibi.
func baglantiKirp(adres string) string {
	for {
		son := adres[len(adres)-1:]
		fazla := strings.Contains(".,;:!?", son)
		if ac := map[string]string{")": "(", "]": "[", "}": "{"}[son]; ac != "" {
			fazla = strings.Count(adres, son) > strings.Count(adres, ac)
		}
		if !fazla {
			break
		}
		adres = adres[:len(adres)-1]
	}
	if _, kalan, _ := strings.Cut(adres, "://"); kalan == "" || kalan[0] == '/' {
		return ""
	}
	return adres
}

func harfMi(r rune) bool { return unicode.IsLetter(r) || unicode.IsNumber(r) || r == '_' }

// bahsetmeler: "@adım" geçen yerler (bayt konumları). Ad boşluk ya da nokta içerebilir; adın devamı
// ("@tahakan", "@taha.can") ve e-posta ("a@taha.com") sayılmaz, cümle noktalaması ("@taha.",
// "@taha'nın") sayılır.
func (u *Uygulama) bahsetmeler(metin string) (yerler [][2]int) {
	ad := trKucuk(u.ben)
	boy := utf8.RuneCountInString(u.ben)
	if boy == 0 {
		return nil
	}
	harfler := []rune(metin)
	konum := 0
	for i, r := range harfler {
		bas := konum
		konum += utf8.RuneLen(r)
		son := i + 1 + boy
		if r != '@' || son > len(harfler) || trKucuk(string(harfler[i+1:son])) != ad {
			continue
		}
		if i > 0 && harfMi(harfler[i-1]) {
			continue
		}
		devam := harfler[son:]
		if len(devam) > 1 && (devam[0] == '.' || devam[0] == '-') {
			devam = devam[1:]
		}
		if len(devam) > 0 && harfMi(devam[0]) {
			continue
		}
		yerler = append(yerler, [2]int{bas, bas + len(string(harfler[i:son]))})
	}
	return yerler
}

// metinParcasi: tur "yazi", "bahsetme" ya da "baglanti".
type metinParcasi struct{ tur, yazi string }

// metniBol: mesajın parçaları: bağlantılar, bahsetmeler (bağlantının içindeki sayılmaz) ve arada kalan
// yazı.
func (u *Uygulama) metniBol(metin string) (parcalar []metinParcasi) {
	ekle := func(tur, s string) {
		if s != "" {
			parcalar = append(parcalar, metinParcasi{tur, s})
		}
	}
	duzYazi := func(s string) {
		son := 0
		for _, y := range u.bahsetmeler(s) {
			ekle("yazi", s[son:y[0]])
			ekle("bahsetme", s[y[0]:y[1]])
			son = y[1]
		}
		ekle("yazi", s[son:])
	}
	son := 0
	for _, yer := range baglantiKalibi.FindAllStringIndex(metin, -1) {
		if adres := baglantiKirp(metin[yer[0]:yer[1]]); adres != "" {
			duzYazi(metin[son:yer[0]])
			ekle("baglanti", adres)
			son = yer[0] + len(adres)
		}
	}
	duzYazi(metin[son:])
	return parcalar
}

func (u *Uygulama) bahsediyorMu(metin string) bool {
	for _, p := range u.metniBol(metin) {
		if p.tur == "bahsetme" {
			return true
		}
	}
	return false
}

// metinCiz: bağlantılar ve adımın geçtiği yer vurgulanır.
func (u *Uygulama) metinCiz(metin string) string {
	var b strings.Builder
	for _, p := range u.metniBol(metin) {
		switch p.tur {
		case "baglanti":
			b.WriteString(u.ui.Baglanti(p.yazi))
		case "bahsetme":
			b.WriteString(u.ui.Vurgu(p.yazi))
		default:
			b.WriteString(p.yazi)
		}
	}
	return b.String()
}

// ---------------------------------------------------------------- yazma

const enUzunYazi = 2000

// gidenYazi: gönderilen, sunucudan yankısı gelmeyen mesaj. sinir: gönderilirken görülen en yeni mesaj;
// kopuk: önceki bağlantıda gönderildi (ulaştı mı, geçmişten anlaşılır).
type gidenYazi struct {
	kanal, metin string
	sinir        int64
	kopuk        bool
}

// yaziTemizle: sunucunun mesajda yaptığı sadeleştirmenin aynısı (yankısı gönderilenle eşleşsin).
func yaziTemizle(s string) string {
	return strings.TrimSpace(strings.Map(func(r rune) rune {
		if r < ' ' && r != '\n' && r != '\t' || r == 0x7f {
			return -1
		}
		return r
	}, strings.ToValidUTF8(s, "\uFFFD")))
}

// yaziGonder: açık kanala mesaj. Dönüş false: gönderilmedi (yazılan kaybolmasın).
func (u *Uygulama) yaziGonder(metin string) bool {
	metin = yaziTemizle(metin)
	switch {
	case metin == "":
		return true
	case u.aktifKanal == "":
		u.durum("Önce bir yazılı kanal seç: /git <kanal>", true)
		return false
	case !u.bagli:
		u.durum("Sunucuya bağlı değilsin; mesaj gönderilemedi.", true)
		return false
	}
	// Sunucu gibi sayılır (UTF-16; emoji iki sayılır): fazlasını sunucu keserdi.
	if n := len(utf16.Encode([]rune(metin))); n > enUzunYazi {
		u.durum(fmt.Sprintf("Mesaj en çok %d karakter olabilir (%d fazla); bölerek gönder.", enUzunYazi, n-enUzunYazi), true)
		return false
	}
	u.yaziyorZamani = time.Time{}
	u.gidenYazilar = append(u.gidenYazilar, gidenYazi{kanal: u.aktifKanal, metin: metin, sinir: u.sonNo()})
	u.gonder(map[string]any{"type": "yazi", "kanal": u.aktifKanal, "metin": metin})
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

// yankiGeldi: kendi gönderdiğim sohbete düştü. Sunucu gönderilenleri sırayla işler: yankısı gelenden
// öncekiler de sonuçlanmıştır.
func (u *Uygulama) yankiGeldi(kanal string, m Mesaj) {
	if m.Dosya != nil {
		delete(u.dosyalar.yoldaki, m.Dosya.ID)
		return
	}
	i := slices.IndexFunc(u.gidenYazilar, func(g gidenYazi) bool { return !g.kopuk && g.kanal == kanal && g.metin == m.Metin })
	var kalan []gidenYazi
	for j, g := range u.gidenYazilar {
		if g.kopuk || j > i {
			kalan = append(kalan, g)
		}
	}
	u.gidenYazilar = kalan
}

// yaziReddedildi: sunucu mesajı kaydetmedi (çok hızlı yazınca, kanal silinmişse): sıradaki ilk giden odur.
func (u *Uygulama) yaziReddedildi() {
	if i := slices.IndexFunc(u.gidenYazilar, func(g gidenYazi) bool { return !g.kopuk }); i >= 0 {
		g := u.gidenYazilar[i]
		u.gidenYazilar = slices.Delete(u.gidenYazilar, i, i+1)
		u.yaziGeriKoy(g.metin)
	}
}

// yaziGeriKoy: kaydedilmeyen mesaj yazma satırına döner (satır satır kipte yeniden yazılır).
func (u *Uygulama) yaziGeriKoy(metin string) {
	if u.ekran != nil {
		u.ekran.yaziGeriKoy(metin)
		return
	}
	u.ui.Yaz(u.ui.Kirmizi("! Gönderilemeyen mesaj: ") + metin)
}

// gidenleriSor: bağlantı koptuğunda yolda olan mesajlar: kanalın geçmişinde varsa ulaşmıştır, yoksa
// geri konur (gidenleriDenetle). Açık kanalın geçmişi zaten istendi.
func (u *Uygulama) gidenleriSor() {
	sorulan := map[string]bool{u.aktifKanal: true}
	for _, g := range slices.Clone(u.gidenYazilar) {
		if !g.kopuk || sorulan[g.kanal] {
			continue
		}
		sorulan[g.kanal] = true
		if u.kanalBilgi(g.kanal) == nil {
			u.gidenleriDenetle(g.kanal, nil) // kanal bu arada silinmiş
		} else {
			u.gonder(map[string]any{"type": "gecmis", "kanal": g.kanal, "once": 0})
		}
	}
}

func (u *Uygulama) gidenleriDenetle(kanal string, gecmis []Mesaj) {
	var kalan, ulasmayan []gidenYazi
	for _, g := range u.gidenYazilar {
		if !g.kopuk || g.kanal != kanal {
			kalan = append(kalan, g)
		} else if !slices.ContainsFunc(gecmis, func(m Mesaj) bool { return m.Ad == u.ben && m.Metin == g.metin && m.ID > g.sinir }) {
			ulasmayan = append(ulasmayan, g)
		}
	}
	u.gidenYazilar = kalan
	for _, g := range ulasmayan {
		u.yaziGeriKoy(g.metin)
	}
	if len(ulasmayan) > 0 && u.ekran != nil {
		u.durum("Bağlantı kopunca gitmeyen mesaj yazma satırına geri kondu.", true)
	}
}

// ---------------------------------------------------------------- komutlar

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
