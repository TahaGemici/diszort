package main

import (
	"fmt"
	"maps"
	"slices"
	"strings"
	"time"
)

// Yazılı ve sesli kanallar: listesi, seçilmesi, eklenip silinmesi.

func (u *Uygulama) kanalBilgi(id string) *Kanal {
	if i := slices.IndexFunc(u.kanallar, func(k Kanal) bool { return k.ID == id }); i >= 0 {
		return &u.kanallar[i]
	}
	return nil
}

func (u *Uygulama) kanalAdi(id string) string {
	if k := u.kanalBilgi(id); k != nil {
		return k.Ad
	}
	return id
}

func (u *Uygulama) turdeki(tur string) (kanallar []*Kanal) {
	for i := range u.kanallar {
		if k := &u.kanallar[i]; tur == "" || k.Tur == tur {
			kanallar = append(kanallar, k)
		}
	}
	return kanallar
}

func (u *Uygulama) kanalAdlari(tur string) (adlar []string) {
	for _, k := range u.turdeki(tur) {
		adlar = append(adlar, k.Ad)
	}
	return adlar
}

// kanalBul: ad (yalnızca başı da olabilir) ya da kimlikle; başında # olabilir. tur "": hepsi.
func (u *Uygulama) kanalBul(ara, tur string) *Kanal {
	return u.kanalSecici(ara, tur, adBul)
}

// kanalTam: adı (yalnızca başı değil) ya da kimliği bu olan kanal.
func (u *Uygulama) kanalTam(ara, tur string) *Kanal {
	return u.kanalSecici(ara, tur, adEsle)
}

func (u *Uygulama) kanalSecici(ara, tur string, sec func(adlar []string, ara string) int) *Kanal {
	ara = strings.TrimPrefix(strings.TrimSpace(ara), "#")
	kanallar := u.turdeki(tur)
	i := slices.IndexFunc(kanallar, func(k *Kanal) bool { return k.ID == ara })
	if i < 0 {
		i = sec(u.kanalAdlari(tur), ara)
	}
	if i < 0 {
		return nil
	}
	return kanallar[i]
}

// ilkKanal: gruba girince açılacak yazılı kanal: en son açık olan, yoksa ilki.
func (u *Uygulama) ilkKanal() string {
	yazili := u.turdeki("yazi")
	if len(yazili) == 0 {
		return ""
	}
	i := slices.IndexFunc(yazili, func(k *Kanal) bool { return k.ID == u.grupAyari().Kanal })
	return yazili[max(0, i)].ID
}

func (u *Uygulama) kanallarGeldi(liste []Kanal) {
	u.kanallar = liste
	onceki := u.sesDurumlari
	u.sesDurumlari = map[string]SesKisi{}
	for _, k := range liste {
		for _, p := range k.Kisiler {
			p.Kanal = k.ID
			u.sesDurumlari[p.Ad] = p
		}
	}
	// Sunucu yeniden başlayınca kanaldakiler sırayla döner: bağlantısı süren, dönene kadar olduğu gibi sayılır.
	for ad := range u.esler {
		if d, vardi := onceki[ad]; vardi && u.sesDurumlari[ad].Ad == "" {
			u.sesDurumlari[ad] = d
		}
	}
	u.yayinDurumlariDegisti(onceki)
	// Silinen kanalın okunmamışları: açılıp okunamaz, toplamda sonsuza dek kalırdı.
	silinen := func(id string) bool { return u.kanalBilgi(id) == nil }
	maps.DeleteFunc(u.okunmamis, func(id string, _ int) bool { return silinen(id) })
	maps.DeleteFunc(u.bahsedilen, func(id string, _ bool) bool { return silinen(id) })
	if u.aktifKanal != "" && silinen(u.aktifKanal) {
		u.aktifKanal = ""
		u.kanalSec(u.ilkKanal())
	}
	if u.sesKanal != "" && silinen(u.sesKanal) {
		u.durum("Kanal silindi; sesli kanaldan çıkarıldın.", true)
		u.sesKapat(false)
	}
}

func (u *Uygulama) kanalSec(id string) {
	k := u.kanalBilgi(id)
	if k == nil || k.Tur != "yazi" {
		return
	}
	u.aktifKanal = id
	delete(u.okunmamis, id)
	delete(u.bahsedilen, id)
	u.mesajlar = nil
	u.yaziyorlar = map[string]time.Time{}
	u.gecmisBitti = true
	u.grupAyari().Kanal = id
	u.ayarKaydet()
	if u.ekran != nil {
		u.ekran.kanalDegisti()
	} else {
		u.ui.Yaz(u.ui.Kalin("── #" + k.Ad + " ──"))
	}
	u.gecmisIste(0)
}

// ---------------------------------------------------------------- komutlar

func (u *Uygulama) kKanallar(string) {
	u.ui.Yaz(u.ui.Kalin("Yazılı kanallar"))
	for _, k := range u.turdeki("yazi") {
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
	for _, k := range u.turdeki("ses") {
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
