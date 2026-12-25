package main

import (
	"fmt"
	"math"
	"slices"
	"strconv"
	"strings"
	"time"
)

// Debug: sesli kanaldaki her kişi çifti için, ikisinin birlikte kanalda olduğu sürede toplam paket kaybı, oranı
// ve ortalama ping. Paketler kişiler arasında doğrudan aktığı için sunucu bunları göremez: herkes kendine
// gelenleri sayıp bildirir ("olcum"), sunucu birleştirip bütün çiftleri verir ("olcumler"). Bkz. web/ana.js
// "debug paneli".

type paketler struct {
	Alinan int64 `json:"alinan"`
	Kayip  int64 `json:"kayip"`
}

type Cift struct {
	A    string    `json:"a"`
	B    string    `json:"b"`
	AB   *paketler `json:"ab"` // a'dan b'ye gidenler (nil: henüz bildirilmedi)
	BA   *paketler `json:"ba"`
	Ping *float64  `json:"ping"` // ms (nil: henüz ölçülmedi)
}

// esToplami: eşten gelen her şey (konuşması, paylaştığı ses ve ekran). Bağlantı yeniden kurulsa da birikir.
type esToplami struct {
	paketler
	ping       float64
	pingSayisi int
	sayaclar   map[string]paketler // şimdiki bağlantının akışları: en son okunan
}

// ekle: bağlantının yeni sayaçları. Kayıp azalabilir: geç gelen paket önce kayıp sayılmıştır.
func (t *esToplami) ekle(akislar map[string]paketler, ping float64) {
	if t.sayaclar == nil {
		t.sayaclar = map[string]paketler{}
	}
	for id, simdi := range akislar {
		onceki := t.sayaclar[id]
		t.Alinan += simdi.Alinan - onceki.Alinan
		t.Kayip += simdi.Kayip - onceki.Kayip
		t.sayaclar[id] = simdi
	}
	if ping > 0 {
		t.ping += ping
		t.pingSayisi++
	}
}

func (u *Uygulama) olcumBildir() {
	esler := map[string]any{}
	for ad, es := range u.esler {
		if t := &es.toplam; t.Alinan > 0 {
			o := map[string]any{"alinan": t.Alinan, "kayip": max(0, t.Kayip), "ping": nil}
			if t.pingSayisi > 0 {
				o["ping"] = t.ping / float64(t.pingSayisi)
			}
			esler[ad] = o
		}
	}
	if len(esler) > 0 {
		u.gonder(map[string]any{"type": "olcum", "esler": esler})
	}
}

func (u *Uygulama) kDebug(string) {
	if u.sesKanal == "" {
		u.durum("Sesli kanalda değilsin (/ses <kanal>).", true)
		return
	}
	if u.bagliMi() {
		u.gonder(map[string]any{"type": "olcumler"})
	}
}

func (u *Uygulama) olcumlerGeldi(m Gelen) {
	if u.sesKanal == "" || m.Kanal != u.sesKanal {
		return
	}
	u.ui.Yaz(u.ui.Kalin("Debug") + u.ui.Soluk(" · "+u.kanalAdi(u.sesKanal)+" · "+sureYaz(time.Since(u.sesGirisZamani))))
	if len(m.Ciftler) == 0 {
		u.ui.Yaz(u.ui.Soluk("  kanalda yalnızsın"))
		return
	}
	baskasinin := func(c Cift) int {
		if c.A == u.ben || c.B == u.ben {
			return 0
		}
		return 1
	}
	slices.SortStableFunc(m.Ciftler, func(a, b Cift) int { return baskasinin(a) - baskasinin(b) })
	for _, c := range m.Ciftler {
		u.ciftiYaz(c)
	}
}

func (u *Uygulama) ciftiYaz(c Cift) {
	ui := u.ui
	var toplam paketler
	var yonler []string
	for _, y := range []struct {
		gonderen, alan string
		p              *paketler
	}{{c.A, c.B, c.AB}, {c.B, c.A, c.BA}} {
		if y.p != nil {
			toplam.Alinan += y.p.Alinan
			toplam.Kayip += y.p.Kayip
			yonler = append(yonler, fmt.Sprintf("%s → %s: %s (%s)", y.gonderen, y.alan, sayiYaz(y.p.Kayip), kayipYaz(*y.p)))
		}
	}
	kayip := ui.Soluk("henüz ölçülmedi")
	if len(yonler) > 0 {
		oran := kayipYaz(toplam)
		if o := kayipOrani(toplam); o >= 0.05 {
			oran = ui.Kirmizi(oran)
		} else if o >= 0.01 {
			oran = ui.Sari(oran)
		}
		kayip = fmt.Sprintf("kayıp %s / %s (%s)", sayiYaz(toplam.Kayip), sayiYaz(toplam.Alinan+toplam.Kayip), oran)
	}
	ping := "ping —"
	if c.Ping != nil {
		ping = fmt.Sprintf("ping %d ms", int(math.Round(*c.Ping)))
	}
	ui.Yaz("  " + ui.Ad(c.A) + " ↔ " + ui.Ad(c.B) + " · " + kayip + " · " + ping)
	if len(yonler) > 0 {
		ui.Yaz(ui.Soluk("      " + strings.Join(yonler, " · ")))
	}
}

func kayipOrani(p paketler) float64 {
	if p.Alinan+p.Kayip <= 0 {
		return 0
	}
	return float64(p.Kayip) / float64(p.Alinan+p.Kayip)
}

// kayipYaz: "%0,24" (en çok iki basamak).
func kayipYaz(p paketler) string {
	s := strconv.FormatFloat(math.Round(kayipOrani(p)*1e4)/100, 'f', -1, 64)
	return "%" + strings.Replace(s, ".", ",", 1)
}

// sayiYaz: 1234567 → "1.234.567".
func sayiYaz(n int64) string {
	s := strconv.FormatInt(n, 10)
	for i := len(s) - 3; i > 0; i -= 3 {
		s = s[:i] + "." + s[i:]
	}
	return s
}

// sureYaz: "4:05", "1:02:03".
func sureYaz(d time.Duration) string {
	sn := int(d.Seconds())
	if sn >= 3600 {
		return fmt.Sprintf("%d:%02d:%02d", sn/3600, sn/60%60, sn%60)
	}
	return fmt.Sprintf("%d:%02d", sn/60, sn%60)
}
