package main

import (
	"fmt"
	"maps"
	"math"
	"slices"
	"strconv"
	"strings"
	"time"
)

// Debug: sesli kanaldaki her kişiyle aramızdaki bağlantı (N kişide N−1 satır): birlikte kanalda olduğumuz
// sürede toplam paket kaybı, oranı ve ortalama ping. Gelenleri kendimiz sayarız; gönderdiklerimizin kaybını
// karşı taraf bildirir (RTCP).

type paketler struct{ alinan, kayip int64 }

// esToplami: eşle aramızda akan her şey (konuşma, paylaşılan ses ve ekran). Bağlantı yeniden kurulsa da
// birikir.
type esToplami struct {
	gelen, giden paketler
	ping         float64
	pingSayisi   int
	sayaclar     map[string]paketler // şimdiki bağlantının akışları: en son okunan
}

// ekle: bağlantının yeni sayaçları. Kayıp azalabilir: geç gelen paket önce kayıp sayılmıştır.
func (t *esToplami) ekle(gelen, giden map[string]paketler, ping float64) {
	if t.sayaclar == nil {
		t.sayaclar = map[string]paketler{}
	}
	topla := func(toplam *paketler, akislar map[string]paketler) {
		for id, simdi := range akislar {
			onceki := t.sayaclar[id]
			toplam.alinan += simdi.alinan - onceki.alinan
			toplam.kayip += simdi.kayip - onceki.kayip
			t.sayaclar[id] = simdi
		}
	}
	topla(&t.gelen, gelen)
	topla(&t.giden, giden)
	if ping > 0 {
		t.ping += ping
		t.pingSayisi++
	}
}

func (u *Uygulama) kDebug(string) {
	if u.sesKanal == "" {
		u.durum("Sesli kanalda değilsin (/ses <kanal>).", true)
		return
	}
	ui := u.ui
	ui.Yaz(ui.Kalin("Debug") + ui.Soluk(" · "+u.kanalAdi(u.sesKanal)+" · "+sureYaz(time.Since(u.sesGirisZamani))))
	if len(u.esler) == 0 {
		ui.Yaz(ui.Soluk("  kanalda yalnızsın"))
	}
	for _, ad := range slices.Sorted(maps.Keys(u.esler)) {
		t := &u.esler[ad].toplam
		toplam := paketler{t.gelen.alinan + t.giden.alinan, t.gelen.kayip + t.giden.kayip}
		kayip, ping := ui.Soluk("henüz ölçülmedi"), "—"
		if toplam.alinan+toplam.kayip > 0 {
			kayip = "kayıp " + toplam.yaz()
			if o := toplam.oran(); o >= 0.05 {
				kayip = ui.Kirmizi(kayip)
			} else if o >= 0.01 {
				kayip = ui.Sari(kayip)
			}
		}
		if t.pingSayisi > 0 {
			ping = fmt.Sprintf("%.0f ms", t.ping/float64(t.pingSayisi))
		}
		ui.Yaz("  " + ui.Ad(ad) + " · " + kayip + " · ping " + ping)
		if toplam.alinan+toplam.kayip > 0 {
			ui.Yaz(ui.Soluk("      gelen " + t.gelen.yaz() + " · giden " + t.giden.yaz()))
		}
	}
}

func (p paketler) oran() float64 {
	return float64(max(0, p.kayip)) / float64(max(1, p.alinan+p.kayip))
}

// yaz: "4 / 1.234 (%0,32)".
func (p paketler) yaz() string {
	yuzde := strconv.FormatFloat(math.Round(p.oran()*1e4)/100, 'f', -1, 64)
	return fmt.Sprintf("%s / %s (%%%s)", sayiYaz(max(0, p.kayip)), sayiYaz(p.alinan+p.kayip), strings.Replace(yuzde, ".", ",", 1))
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
