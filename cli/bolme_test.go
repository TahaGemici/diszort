package main

import (
	"fmt"
	"io"
	"strings"
	"testing"
	"time"
)

// bolmeliUygulama: sohbet ve komut bölmesi, bu boyda bir pencerede.
func bolmeliUygulama(t *testing.T, gen, yuk int) *Uygulama {
	t.Helper()
	u := denemeUygulamasi(t)
	u.ekran.boyutla(gen, yuk)
	return u
}

func kareMetni(e *TamEkran) string { return renksiz(strings.Join(e.kare().satirlar, "\n")) }

func sagBolme(e *TamEkran) string {
	satirlar, _ := e.bolme.ciz(e.tamGen-e.gen-1, e.yuk, true)
	return renksiz(strings.Join(satirlar, "\n"))
}

// Geniş pencerede iki bölme yan yana, dar pencerede yalnızca seçili olan; satırlar taşmaz.
func TestBolmeDuzeni(t *testing.T) {
	for _, boy := range [][2]int{{120, 30}, {200, 50}, {90, 24}, {80, 24}, {40, 12}, {31, 9}, {12, 4}, {5, 2}} {
		u := bolmeliUygulama(t, boy[0], boy[1])
		e := u.ekran
		u.durum("uzunca bir bildirim ki komut bölmesinde satırlara bölünsün, taşmasın", false)
		for _, odak := range []bool{false, true} {
			e.bolmeOdak = odak
			k := e.kare()
			if len(k.satirlar) != boy[1] {
				t.Fatalf("%v: %d satır", boy, len(k.satirlar))
			}
			for i, s := range k.satirlar {
				if g := gorunur(s); g > boy[0] {
					t.Fatalf("%v: satır %d taşıyor (%d): %q", boy, i, g, renksiz(s))
				}
			}
			if k.imlecX >= boy[0] || k.imlecY >= boy[1] {
				t.Fatalf("%v: imleç dışarıda: %d,%d", boy, k.imlecX, k.imlecY)
			}
			if boy[0] < 30 {
				continue
			}
			m := kareMetni(e)
			sohbet, komutlar := strings.Contains(m, "mesaj 59"), strings.Contains(m, "Komutlar")
			if genis := boy[0] >= ikiBolmeG; sohbet != (genis || !odak) || komutlar != (genis || odak) {
				t.Fatalf("%v, komut bölmesi seçili %v: sohbet %v, komutlar %v:\n%s", boy, odak, sohbet, komutlar, m)
			}
		}
	}
}

// Tuşlar seçili bölmeye gider: solda yazılan mesaj, sağda yazılan komuttur.
func TestBolmeOdagi(t *testing.T) {
	u := bolmeliUygulama(t, 120, 30)
	e := u.ekran
	gidenler := gidenleriTut(u)
	e.yaz("selam")
	e.tus("alt+sag")
	e.yaz("yardım")
	if g := e.girdi.metin(); g != "selam" {
		t.Fatalf("komut sohbete yazıldı: %q", g)
	}
	if k := e.kare(); k.imlecX <= e.gen {
		t.Fatalf("imleç komut bölmesinde değil: %d", k.imlecX)
	}
	e.tus("enter")
	if m := kareMetni(e); !strings.Contains(m, "yazılan komut olarak gider") {
		t.Fatalf("komut çalışmadı:\n%s", m)
	}
	if l := turleri(gidenler(), "yazi"); len(l) != 0 {
		t.Fatalf("komut mesaj olarak gitti: %v", l)
	}
	e.tus("yukari") // önceki komut
	if m := kareMetni(e); !strings.Contains(m, "yardım") {
		t.Fatalf("geçmiş:\n%s", m)
	}
	e.tus("esc")
	e.yaz("yard")
	e.tus("tab")
	if s := e.bolme.girdi.metin(); s != "yardım " {
		t.Fatalf("Tab tamamlamadı: %q", s)
	}
	e.tus("f6")
	e.tus("enter")
	if l := turleri(gidenler(), "yazi"); len(l) != 1 || l[0]["metin"] != "selam" {
		t.Fatalf("mesaj gitmedi: %v", l)
	}
}

// Komutun sorusu bölmede sorulur ve oradan cevaplanır; cevap komut sayılmaz. Uzun soru kırpılmaz, bölünür.
func TestBolmedeSoru(t *testing.T) {
	u := bolmeliUygulama(t, 120, 30)
	e := u.ekran
	e.bolmeOdak = true
	cevap := ""
	u.ui.Sor("Bütün kanallardaki bütün mesajlar ve paylaşılan dosyaların kayıtları silinecek. Emin misin?", func(c string) { cevap = c })
	m := strings.Join(strings.Fields(strings.NewReplacer("│", "", "\n", " ").Replace(sagBolme(e))), " ")
	if !strings.Contains(m, "Bütün kanallardaki bütün mesajlar ve paylaşılan dosyaların kayıtları silinecek. Emin misin?") {
		t.Fatalf("soru görünmüyor:\n%s", m)
	}
	e.yaz("e")
	e.tus("enter")
	if cevap != "e" || u.ui.soru != nil || strings.Contains(kareMetni(e), "Bilinmeyen komut") {
		t.Fatalf("cevap %q, soru %v:\n%s", cevap, u.ui.soru, kareMetni(e))
	}
	// Esc: cevapsız.
	u.ui.Sor("Emin misin?", func(c string) { cevap = c })
	e.tus("esc")
	if cevap != "" || u.ui.soru != nil {
		t.Fatalf("Esc: %q", cevap)
	}
}

// Yukarı kaydırılmış komut bölmesinde yeni yazılanlar görüneni kaydırmaz; Esc en alta iner.
func TestBolmeKaydirma(t *testing.T) {
	u := bolmeliUygulama(t, 120, 20)
	e := u.ekran
	for i := range 100 {
		u.ui.Yaz(fmt.Sprintf("satır %d.", i))
	}
	e.bolmeOdak = true
	e.kare()
	e.tus("sayfa-yukari")
	once := kareMetni(e)
	if strings.Contains(once, "satır 99.") {
		t.Fatalf("yukarı kaymadı:\n%s", once)
	}
	u.ui.Yaz("uzunca yeni bir satır ki bu dar bölmede bir satıra sığmayıp ikiye bölünsün")
	if m := kareMetni(e); m != once {
		t.Fatalf("görünen kaydı:\n%s\n---\n%s", once, m)
	}
	e.tus("esc")
	if m := kareMetni(e); !strings.Contains(m, "ikiye bölünsün") {
		t.Fatalf("en alta inmedi:\n%s", m)
	}
}

// tikaliTerminal: açılana kadar yazdırmayan terminal (Windows konsolunda fareyle seçim).
type tikaliTerminal struct {
	ac  chan struct{}
	alt strings.Builder
}

func (w *tikaliTerminal) Write(b []byte) (int, error) {
	<-w.ac
	return w.alt.Write(b)
}

// Terminal yazdırmazken çizen beklemez; açılınca yalnızca son kare yazılır.
func TestTikananTerminal(t *testing.T) {
	w := &tikaliTerminal{ac: make(chan struct{})}
	y := yeniEkranYazici(w)
	sureli(t, time.Second, "tıkalı terminale çizim", func() {
		for i := range 1000 {
			y.gonder(ekranKaresi{satirlar: []string{"sabit", fmt.Sprintf("kare %d", i)}})
			if i == 0 {
				time.Sleep(20 * time.Millisecond) // ilk kare yazılmaya başlasın
			}
		}
	})
	sureli(t, time.Second, "tıkalı terminalde kapanış", func() {
		if y.kapat(50 * time.Millisecond) {
			t.Error("yazılmadan bitti")
		}
	})
	close(w.ac)
	if !y.kapat(time.Second) {
		t.Fatal("terminal açılınca bitmedi")
	}
	s := w.alt.String()
	if !strings.Contains(s, "kare 0") || !strings.Contains(s, "kare 999") || strings.Contains(s, "kare 500") {
		t.Fatalf("yazılan: %q", s)
	}
	if strings.Count(s, "sabit") != 1 {
		t.Fatalf("değişmeyen satır yeniden yazıldı: %q", s)
	}
}

var _ io.Writer = (*tikaliTerminal)(nil)
