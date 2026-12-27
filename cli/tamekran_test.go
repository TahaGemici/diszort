package main

import (
	"strings"
	"testing"
	"time"
)

func TestTamEkranDuzen(t *testing.T) {
	u := denemeUygulamasi(t)
	e := u.ekran
	for _, boy := range [][2]int{{120, 30}, {80, 24}, {60, 20}, {31, 9}} {
		e.gen, e.yuk = boy[0], boy[1]
		satirlar, _ := e.olustur()
		if len(satirlar) != e.yuk {
			t.Fatalf("%v: %d satır", boy, len(satirlar))
		}
		for i, s := range satirlar {
			if g := gorunur(s); g > e.gen {
				t.Fatalf("%v: satır %d taşıyor (%d): %q", boy, i, g, renksiz(s))
			}
		}
		ekran := renksiz(strings.Join(satirlar, "\n"))
		if boy[0] >= 60 && !strings.Contains(renksiz(satirlar[0]), "Diszort · Arkadaşlar") {
			t.Fatalf("%v: başlık: %q", boy, renksiz(satirlar[0]))
		}
		if !strings.Contains(ekran, "mesaj 59") {
			t.Fatalf("%v: son mesaj görünmüyor:\n%s", boy, ekran)
		}
		if !strings.Contains(renksiz(satirlar[e.yuk-1]), "#genel ›") {
			t.Fatalf("%v: yazma satırı: %q", boy, renksiz(satirlar[e.yuk-1]))
		}
		kenar := strings.Contains(ekran, "# oyun")
		if kenar != (boy[0] >= 72) {
			t.Fatalf("%v: kenar çubuğu görünürlüğü yanlış:\n%s", boy, ekran)
		}
		if kenar && (!strings.Contains(ekran, "♪ Sesli Sohbet") || !strings.Contains(ekran, "sessiz ekran") || !strings.Contains(ekran, "ÇEVRİMİÇİ · 3")) {
			t.Fatalf("%v: kenar çubuğu eksik:\n%s", boy, ekran)
		}
	}
	e.gen, e.yuk = 20, 5
	if s := ekrani(u); !strings.Contains(s, "küçük") {
		t.Fatalf("küçük pencere: %q", s)
	}
}

func TestTamEkranKaydirma(t *testing.T) {
	u := denemeUygulamasi(t)
	u.gecmisBitti = true
	e := u.ekran
	e.boyutla(160, 20)
	e.tus("sayfa-yukari")
	ekran := ekrani(u)
	if strings.Contains(ekran, "mesaj 59") || !strings.Contains(ekran, "geçmişe bakıyorsun") {
		t.Fatalf("yukarı kaymadı:\n%s", ekran)
	}
	// Yukarıdayken gelen mesaj görüneni kaydırmaz, sayılır.
	once := e.kaydirma
	u.mesajGeldi("k1", Mesaj{ID: 1000, Ad: "zeynep", Metin: "yeni gelen", Zaman: time.Now().UnixMilli()})
	if e.kaydirma <= once || e.yeniAltta != 1 {
		t.Fatalf("kaydırma %d→%d, yeni %d", once, e.kaydirma, e.yeniAltta)
	}
	// En başa kadar: kanalın başı yazar, daha yukarı gidilmez.
	e.tus("ctrl+bas")
	ekran = ekrani(u)
	if !strings.Contains(ekran, "kanalının başı") || !strings.Contains(ekran, "mesaj 0:") {
		t.Fatalf("başa gelinmedi:\n%s", ekran)
	}
	e.tus("esc")
	ekran = ekrani(u)
	if !strings.Contains(ekran, "yeni gelen") || e.kaydirma != 0 {
		t.Fatalf("Esc en alta indirmedi:\n%s", ekran)
	}
}

func TestTamEkranYazma(t *testing.T) {
	u := denemeUygulamasi(t)
	e := u.ekran
	e.boyutla(160, 20)
	e.yaz("@zey")
	e.tus("tab")
	if s := e.girdi.metin(); s != "@zeynep " {
		t.Fatalf("ad tamamlama: %q", s)
	}
	// Komut gibi yazılan ilk Enter'da gitmez, uyarılır.
	yaz(e, "/kanallar")
	if s := e.girdi.metin(); s != "/kanallar" || !strings.Contains(e.bildirim, "komut") {
		t.Fatalf("komut uyarısı yok: %q %q", s, e.bildirim)
	}
	// Kanallar arasında gezinme.
	e.tus("alt+asagi")
	if u.aktifKanal != "k2" {
		t.Fatalf("Alt+↓: %s", u.aktifKanal)
	}
	e.tus("alt+1")
	if u.aktifKanal != "k1" {
		t.Fatalf("Alt+1: %s", u.aktifKanal)
	}
	// Ctrl+C (satırda yazı olsa da) hemen hepsini kapatır.
	e.girdi.koy("yarım mesaj")
	e.tus("ctrl+c")
	if !u.durduruldu {
		t.Fatal("Ctrl+C kapatmadı")
	}
}
