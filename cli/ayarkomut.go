package main

import (
	"cmp"
	"errors"
	"fmt"
	"math"
	"slices"
	"strconv"
	"strings"

	"github.com/TahaGemici/diszort/cli/gurultu"
	"github.com/TahaGemici/diszort/cli/ses"
)

// "ayar" komutu: listesi, değiştirilmesi ve Tab seçenekleri tek tabloda.

type ayarSatiri struct {
	ad, deger, acik string
	secenekler      []string // Tab
	koy             func(deger string) error
	uygula          func() // değişince (nil: gerekmez)
}

func (u *Uygulama) ayarlar() []ayarSatiri {
	s := &u.ayar.Ses
	aygit := func(ad string, alan *string, cikis bool, yoksa string, uygula func()) ayarSatiri {
		return ayarSatiri{ad: ad, deger: cmp.Or(ses.AygitAdi(*alan), yoksa), uygula: uygula, acik: "aygıtlar: /aygıtlar", koy: func(d string) error {
			a, err := u.aygitSec(d, cikis)
			if err == nil {
				*alan = a
			}
			return err
		}}
	}
	acKapa := func(ad string, simdi bool, acik string, koy func(bool), uygula func()) ayarSatiri {
		return ayarSatiri{ad: ad, deger: map[bool]string{true: "açık", false: "kapalı"}[simdi], acik: acik, secenekler: []string{"açık", "kapalı"}, uygula: uygula, koy: func(d string) error {
			d = sadelestir(d)
			if d != "acik" && d != "kapali" {
				return errors.New("Değer: açık ya da kapalı")
			}
			koy(d == "acik")
			return nil
		}}
	}
	// sayi: secenekler boşsa 0…enCok ("kapalı" = 0).
	sayi := func(ad string, alan *int, deger, acik string, enCok int, uygula func(), secenekler ...int) ayarSatiri {
		a := ayarSatiri{ad: ad, deger: deger, acik: acik, uygula: uygula, koy: func(d string) error {
			if sadelestir(d) == "kapali" {
				d = "0"
			}
			n, err := strconv.Atoi(strings.Trim(d, "%"))
			if err != nil || n < 0 || n > enCok || len(secenekler) > 0 && !slices.Contains(secenekler, n) {
				return fmt.Errorf("Geçersiz değer (%s: %s)", ad, acik)
			}
			*alan = n
			return nil
		}}
		for _, n := range secenekler {
			a.secenekler = append(a.secenekler, strconv.Itoa(n))
		}
		return a
	}
	hizlar := func() {
		u.bitHizlariniAyarla()
		u.opusYenile()
	}
	esik := "kapalı"
	if s.Esik > 0 {
		esik = fmt.Sprintf("%%%d (%.0f dBFS)", s.Esik, esikDb(s.Esik))
	}
	return []ayarSatiri{
		aygit("mikrofon", &s.Mik, false, "varsayılan", u.mikUygula),
		aygit("hoparlör", &s.Hoparlor, true, "varsayılan", func() {
			if u.sesKanal != "" {
				u.motor.Cikis(true, s.Hoparlor)
			}
		}),
		sayi("seviye", &s.MikSeviye, fmt.Sprintf("%%%d", s.MikSeviye), "mikrofonun gönderilen seviyesi, 0-200", 200, u.mikUygula),
		sayi("eşik", &s.Esik, esik, "konuşma eşiği: altında ses gitmez; 0-100 ya da kapalı", 100, u.mikUygula),
		sayi("kalite", &s.Kalite, fmt.Sprintf("%d kbps", s.Kalite), "mikrofon: 48, 96, 128", 128, hizlar, 48, 96, 128),
		sayi("paylaşım-kalite", &s.YayinSes, fmt.Sprintf("%d kbps", s.YayinSes), "paylaşılan ses: 96, 128, 192, 256, 320", 320, hizlar, yayinSesSecenekleri...),
		acKapa("red", s.MikRed, "mikrofonda kayıplara karşı yedek", func(v bool) { s.MikRed = v }, u.bitHizlariniAyarla),
		acKapa("paylaşım-red", s.YayinRed, fmt.Sprintf("paylaşılan seste yedek; en çok %d kbps'de", redSiganHiz), func(v bool) { s.YayinRed = v }, u.bitHizlariniAyarla),
		acKapa("sesler", s.Sesler, "giriş/çıkış sesleri", func(v bool) { s.Sesler = v }, nil),
		acKapa("yankı", s.YankiEngel, "yankı engelleme: hoparlörle konuşuyorsan aç; kulaklıkta gerekmez", func(v bool) { s.YankiEngel = v }, u.mikUygula),
		sayi("kare", &s.Kare, strconv.Itoa(s.Kare), "sonraki ekran paylaşımının kare hızı: 15, 30, 60", 60, nil, 15, 30, 60),
		aygit("paylaşım-aygıt", &s.YayinAygit, false, "uygulamaların sesi (Diszort hariç)", nil),
		{ad: "ekran-seçimi", deger: map[bool]string{true: "sorulur", false: "hatırlanıyor"}[u.ayar.EkranIzni == ""], acik: "Wayland'de paylaşılan ekran; unutmak: sıfırla",
			secenekler: []string{"sıfırla"}, koy: func(string) error { u.ayar.EkranIzni = ""; return nil }},
		acKapa("güncelleme", !u.ayar.OtoGuncellemeKapali, "açılışta yeni sürüm varsa kendiliğinden güncellenir", func(v bool) { u.ayar.OtoGuncellemeKapali = !v }, nil),
	}
}

func (u *Uygulama) ayarBul(ad string) *ayarSatiri {
	l := u.ayarlar()
	if i := adBul(ayarAdlari(l), ad); i >= 0 {
		return &l[i]
	}
	return nil
}

func ayarAdlari(l []ayarSatiri) (adlar []string) {
	for _, a := range l {
		adlar = append(adlar, a.ad)
	}
	return adlar
}

func (u *Uygulama) kAyar(arg string) {
	if arg == "" {
		u.ui.Yaz(u.ui.Kalin("Ayarlar") + u.ui.Soluk(" · değiştirmek: /ayar <ad> <değer> · "+u.ayar.yol))
		for _, a := range u.ayarlar() {
			u.ui.Yaz("  " + a.ad + ": " + a.deger + u.ui.Soluk(" ("+a.acik+")"))
		}
		return
	}
	ad, deger, _ := strings.Cut(arg, " ")
	a := u.ayarBul(ad)
	if a == nil {
		u.durum("Bilinmeyen ayar: "+ad+" (/ayar)", true)
		return
	}
	if err := a.koy(strings.TrimSpace(deger)); err != nil {
		u.durum(err.Error(), true)
		return
	}
	u.ayarKaydet()
	if a.uygula != nil {
		a.uygula()
	}
	u.durum("Kaydedildi.", false)
}

// aygitSec: yazılan ses aygıtının adı ("" = varsayılan mikrofon/hoparlör; paylaşımda uygulamaların sesi).
func (u *Uygulama) aygitSec(ara string, cikis bool) (string, error) {
	if s := sadelestir(ara); s == "" || s == "varsayilan" || strings.HasPrefix(s, "uygulama") {
		return "", nil
	}
	girisler, cikislar, err := u.motor.Aygitlar()
	if err != nil {
		return "", fmt.Errorf("Ses aygıtları okunamadı: %w", err)
	}
	if cikis {
		girisler = cikislar
	}
	a, err := ses.AygitBul(girisler, ara)
	if err != nil {
		return "", fmt.Errorf("%w (/aygıtlar)", err)
	}
	return a.Ad, nil
}

func (u *Uygulama) kAygitlar(string) {
	girisler, cikislar, err := u.motor.Aygitlar()
	if err != nil {
		u.durum("Ses aygıtları okunamadı: "+err.Error(), true)
		return
	}
	yaz := func(baslik string, l []ses.AygitBilgisi, secili string) {
		u.ui.Yaz(u.ui.Kalin(baslik))
		for i, a := range l {
			s := fmt.Sprintf("  %d. %s", i+1, a.Aciklama)
			if a.Ad == secili {
				s = u.ui.Kalin(s + " ◄")
			}
			if a.Varsayilan {
				s += u.ui.Soluk(" (varsayılan)")
			}
			if a.Monitor {
				s += u.ui.Soluk(" (bir hoparlörün sesi)")
			}
			u.ui.Yaz(s)
		}
	}
	yaz("Mikrofonlar (/ayar mikrofon <no>)", girisler, u.ayar.Ses.Mik)
	yaz("Hoparlörler (/ayar hoparlör <no>)", cikislar, u.ayar.Ses.Hoparlor)
}

func (u *Uygulama) kDene(string) {
	u.denemede = !u.denemede
	u.mikUygula()
	if u.denemede {
		u.durum("Mikrofon deneniyor: seviye, gürültü bastırma ve eşik giriş satırında. Bitirmek için /dene.", false)
	} else {
		u.durum("Deneme bitti.", false)
	}
}

// denemeParcasi: deneme sürerken komut satırının başında ("" = deneme yok).
func (u *Uygulama) denemeParcasi() string {
	if !u.denemede {
		return ""
	}
	md := u.motor.MikDurumu()
	if !md.Acik {
		return u.ui.Sari("[deneme: mikrofon açılıyor…]")
	}
	o := md.Olcum
	dolu := int(math.Round(math.Max(0, math.Min(1, (o.CikisDb+60)/50)) * 10))
	return u.ui.Mavi(fmt.Sprintf("[deneme %s%s konuşma %%%d · gürültü %+.0f dB%s]", strings.Repeat("█", dolu), strings.Repeat("░", 10-dolu),
		int(o.Konusma*100), math.Min(0, o.RnnDb-o.GirisDb), u.esikYazisi(o)))
}

// esikYazisi: ölçülen ses konuşma eşiğini geçiyor mu.
func (u *Uygulama) esikYazisi(o gurultu.Olcum) string {
	switch {
	case u.ayar.Ses.Esik == 0:
		return ""
	case o.Acik:
		return " · ses gidiyor"
	}
	return " · eşiğin altında"
}
