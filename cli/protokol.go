package main

import (
	"encoding/json"
	"time"

	"github.com/pion/webrtc/v4"
)

// Sunucudan gelen iletiler (dili: sunucu/protokol.go).

type YayinBilgi struct {
	Goruntu bool `json:"goruntu"`
}

type SesKisi struct {
	Ad     string      `json:"ad"`
	Kanal  string      `json:"-"` // hangi sesli kanalda
	Sessiz bool        `json:"sessiz"`
	Sagir  bool        `json:"sagir"`
	Askida bool        `json:"askida"`
	Yayin  *YayinBilgi `json:"yayin"`
}

type Kanal struct {
	ID      string    `json:"id"`
	Ad      string    `json:"ad"`
	Tur     string    `json:"tur"` // "yazi" | "ses"
	Kisiler []SesKisi `json:"kisiler"`
}

type DosyaBilgi struct {
	ID    string `json:"id"`
	Ad    string `json:"ad"`
	Boyut int64  `json:"boyut"`
}

type Mesaj struct {
	ID    int64       `json:"id"`
	Ad    string      `json:"ad"`
	Metin string      `json:"metin"`
	Zaman int64       `json:"zaman"`
	Dosya *DosyaBilgi `json:"dosya"`
}

// Gelen: sunucudan gelen ileti (alanların anlamı türe göre; bkz. sunucu/protokol.go).
type Gelen struct {
	Type             string                     `json:"type"`
	Ad               string                     `json:"ad"`
	Eski             string                     `json:"eski"`
	Yeni             string                     `json:"yeni"`
	ID               string                     `json:"id"`
	Grup             Grup                       `json:"grup"`
	Kanal            string                     `json:"kanal"`
	Kanallar         []Kanal                    `json:"kanallar"`
	Kimler           []string                   `json:"kimler"`
	BeyazListeAdlari []string                   `json:"beyazListeAdlari"`
	MaxKullanici     int                        `json:"maxKullanici"`
	Max              int                        `json:"max"`
	Ice              json.RawMessage            `json:"ice"`
	Surum            string                     `json:"surum"`
	TurnNesli        string                     `json:"turnNesli"`
	GirisAralikMs    float64                    `json:"girisAralikMs"`
	SunulanDosyalar  []string                   `json:"sunulanDosyalar"`
	Anahtar          string                     `json:"anahtar"`
	AnahtarGecersiz  bool                       `json:"anahtarGecersiz"`
	Message          string                     `json:"message"`
	Kod              string                     `json:"kod"`
	Bekle            float64                    `json:"bekle"`
	Kayitli          bool                       `json:"kayitli"`
	Kabul            bool                       `json:"kabul"`
	Kisiler          []string                   `json:"kisiler"`
	Mesaj            json.RawMessage            `json:"mesaj"`
	Mesajlar         []Mesaj                    `json:"mesajlar"`
	Ilk              int64                      `json:"ilk"`  // geçmiş: kanalda duran en eski mesaj (0: yok)
	Once             int64                      `json:"once"` // geçmiş: hangi isteğin yanıtı; temizlik: bundan (ms) eskiler
	Devam            bool                       `json:"devam"`
	From             string                     `json:"from"`
	Sdp              *webrtc.SessionDescription `json:"sdp"`
	Oturum           string                     `json:"oturum"`
	Tam              bool                       `json:"tam"`
	Teklif           bool                       `json:"teklif"`
	Izle             bool                       `json:"izle"`
	Sunulan          []string                   `json:"sunulan"`
	Idler            []string                   `json:"idler"`
	Red              []string                   `json:"red"` // sunucunun kabul etmediği dosyalar
	Veri             json.RawMessage            `json:"veri"`
	Veritabani       float64                    `json:"veritabani"`
	Dosya            json.RawMessage            `json:"dosya"`
	BosAlan          *float64                   `json:"bosAlan"`
	Silinen          float64                    `json:"silinen"`
}

func (u *Uygulama) iletiGeldi(m Gelen) {
	u.sonSunucu = time.Now()
	switch m.Type {
	case "hazir":
		u.oturumHazir(m)
	case "bekleniyor":
		u.bekleyenIstek = true
		if m.AnahtarGecersiz {
			u.durum("Anahtar geçersiz; izin bekleniyor… (vazgeçmek için /iptal)", false)
		} else {
			u.durum("Kapıyı çaldın; izin bekleniyor… (vazgeçmek için /iptal)", false)
		}
	case "giris-red":
		u.girisReddi(m)
	case "oturum-devralindi":
		u.oturumuBitir(m.Message + " Burada sürdürmek için /bağlan.")
	case "atildi":
		u.grupAyari().Anahtar = ""
		u.ayarKaydet()
		u.oturumuBitir(m.Message + " (izin istemek: /bağlan · başka grup: /gruplar)")
	case "kanallar":
		u.kanallarGeldi(m.Kanallar)
	case "kimler":
		u.kimler, u.beyazListeAdlari, u.maxKullanici = m.Kimler, m.BeyazListeAdlari, m.MaxKullanici
	case "ad-degisti":
		u.adiDegisti(m.Eski, m.Yeni)
	case "giris-istegi":
		u.istekGeldi(m.ID, m.Ad, m.Kayitli)
	case "istek-kapandi":
		u.istekSil(m.ID)
		if m.Kabul {
			u.durum(m.Ad+" içeri alındı.", false)
		}
	case "yazi":
		var ms Mesaj
		if json.Unmarshal(m.Mesaj, &ms) == nil {
			u.mesajGeldi(m.Kanal, ms)
		}
	case "gecmis":
		u.gecmisGeldi(m)
	case "yaziyor":
		if m.Kanal == u.aktifKanal && m.Ad != u.ben {
			u.yaziyorlar[m.Ad] = time.Now()
		}
	case "ses-girdi":
		u.sesKatil(m)
	case "ses-kisi-girdi":
		u.kisiGirdi(m)
	case "ses-kisi-cikti":
		u.kisiCikti(m)
	case "sdp":
		u.sdpGeldi(m.From, m.Sdp, m.Oturum)
	case "ice":
		u.iceGeldi(m.From, m.Ice, m.Oturum)
	case "yenile":
		u.yenileGeldi(m.From, m.Oturum, m.Tam, m.Teklif)
	case "izle":
		u.izleGeldi(m.From, m.Izle, m.Oturum)
	case "dosya-durum":
		u.sunulanlarGeldi(m.Sunulan)
	case "dosya-sun":
		u.paylasimlarOnaylandi(m.Idler, m.Red)
	case "dosya-sinyal":
		u.dosyaSinyaliGeldi(m.From, m.Veri)
	case "sunucu-bilgi":
		u.sunucuBilgisiGeldi(m)
	case "sohbet-temizlendi":
		u.sohbetTemizlendi(m)
	case "ice-sunuculari":
		u.iceAyarla(m.Ice)
	case "hata":
		u.durum(m.Message, true)
		switch m.Kod {
		case "ses-dolu", "ses-kanal-yok":
			u.sesGirisiBasarisiz()
		case "yazi-red":
			u.yaziReddedildi()
		case "dosya-red":
			u.paylasimiSil(m.ID)
		}
	}
}
