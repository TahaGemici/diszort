package main

import (
	"fmt"
	"os"
	"os/signal"
	"slices"
	"strings"
	"syscall"
	"time"

	"golang.org/x/term"
)

// Tam ekran: solda sohbet (yazılan, açık kanala mesaj olarak gider), sağda komut bölmesi (bolme.go).
// Fare yok. Durum da kare de olay döngüsünde değişir; terminale cizim.go yazar.

type TamEkran struct {
	u      *Uygulama
	bolme  *komutBolmesi
	yazici *ekranYazici
	eski   *term.State // terminalin açılıştan önceki hali

	tamGen, yuk   int  // pencerenin boyutu
	gen           int  // sohbet bölmesinin genişliği
	bolmeOdak     bool // tuşlar komut bölmesine gidiyor
	tamCiz        bool // sıradaki çizimde bütün ekran yenilensin
	zilCal        bool
	sonCizim      time.Time
	cizimBekliyor bool

	girdi        yaziSatiri
	soru         *soru             // yazma satırında sorulan
	taslak       string            // soru sorulurken kenara konan yazı
	taslaklar    map[string]string // gruptan çıkılınca yazılmakta olan mesaj (bir gruba yazılan öbürüne gitmesin)
	geriKonan    string            // yazma satırının başındaki, gönderilemeyip geri gelen mesajlar
	komutUyarisi string            // "/" ile başlayan, bir kez uyarılan yazı

	kaydirma  int // sohbet alttan kaç satır yukarıda (0: en altta)
	yeniAltta int // yukarıdayken gelen mesaj sayısı
	sohbetG   int // son çizimde mesajların genişliği

	bildirim      string
	bildirimHata  bool
	bildirimZaman time.Time
}

// ikiBolmeG: pencere bundan darsa sohbet ve komutlar yan yana sığmaz: yalnızca seçili olan görünür.
const ikiBolmeG = 90

func yeniTamEkran(u *Uygulama) *TamEkran {
	e := &TamEkran{u: u, bolme: u.ui.bolme, taslaklar: map[string]string{}}
	e.boyutla(80, 24)
	return e
}

// ---------------------------------------------------------------- terminal

func (e *TamEkran) Baslat() error {
	var err error
	if e.eski, err = term.MakeRaw(int(os.Stdin.Fd())); err != nil {
		return err
	}
	boyutAl := func() {
		if g, y, err := term.GetSize(int(os.Stdout.Fd())); err == nil && g > 0 && y > 0 {
			e.boyutla(g, y)
			e.tamCiz = true
		}
	}
	boyutAl()
	// Ayrı ekran (çıkınca terminal eski haline döner), satır taşması kapalı (düzen bozulmasın), yapıştırılan
	// metin tek parça gelsin.
	os.Stdout.WriteString("\x1b[?1049h\x1b[?7l\x1b[?2004h")
	e.yazici = yeniEkranYazici(os.Stdout)
	u := e.u
	kapat := func() { u.calistir(func() { u.bitir(nil) }) }
	isaretGelince(func() { u.calistir(boyutAl) }, syscall.SIGWINCH)
	isaretGelince(kapat, syscall.SIGTERM, syscall.SIGHUP)
	go tuslariOku(os.Stdin, tusAlici{
		Tus:      func(ad string) { u.calistir(func() { e.tus(ad) }) },
		Harf:     func(r rune) { u.calistir(func() { e.yaz(string(r)) }) },
		Yapistir: func(s string) { u.calistir(func() { e.yapistir(s) }) },
		Bitti:    kapat,
	})
	return nil
}

// isaretGelince: sinyallerden biri geldikçe f (başka bir goroutine'den).
func isaretGelince(f func(), sinyaller ...os.Signal) {
	gelen := make(chan os.Signal, 4)
	signal.Notify(gelen, sinyaller...)
	go func() {
		for range gelen {
			f()
		}
	}()
}

// Bitir: terminali eski haline getir. Terminal yazdırmıyorsa (tıkanan ssh, Ctrl+S) çıkış onu beklemez.
func (e *TamEkran) Bitir() {
	tamam := make(chan struct{})
	go func() {
		defer close(tamam)
		if e.yazici.kapat(time.Second) {
			os.Stdout.WriteString("\x1b[0m\x1b[?2004l\x1b[?7h\x1b[?25h\x1b[?1049l")
		}
	}()
	select {
	case <-tamam:
	case <-time.After(1500 * time.Millisecond):
	}
	term.Restore(int(os.Stdin.Fd()), e.eski)
}

// belkiCiz: her işten sonra: son çizimden 30 ms geçtiyse hemen, yoksa biraz sonra (en çok ~30 kare/sn).
func (e *TamEkran) belkiCiz() {
	if d := time.Since(e.sonCizim); d >= 30*time.Millisecond {
		k := e.kare()
		k.tam, k.zil = e.tamCiz, e.zilCal
		e.tamCiz, e.zilCal = false, false
		e.sonCizim = time.Now()
		e.yazici.gonder(k)
	} else if !e.cizimBekliyor {
		e.cizimBekliyor = true
		e.u.sonra(30*time.Millisecond-d, func() { e.cizimBekliyor = false })
	}
}

// ---------------------------------------------------------------- düzen

// boyutla: pencereyi bölmeler arasında paylaştır (%35'i komutların).
func (e *TamEkran) boyutla(g, y int) {
	e.tamGen, e.yuk, e.gen = g, y, g
	if g >= ikiBolmeG {
		e.gen -= g*35/100 + 1
	}
}

// kare: bütün pencere; dar pencerede yalnızca seçili bölme.
func (e *TamEkran) kare() ekranKaresi {
	k := ekranKaresi{imlecY: e.yuk - 1}
	if e.gen == e.tamGen && e.bolmeOdak {
		k.satirlar, k.imlecX = e.bolme.ciz(e.tamGen, e.yuk, true)
		return k
	}
	k.satirlar, k.imlecX = e.olustur()
	if e.gen == e.tamGen {
		return k
	}
	sag, imlec := e.bolme.ciz(e.tamGen-e.gen-1, e.yuk, e.bolmeOdak)
	for i := range k.satirlar {
		// Sağ bölme kendi sütunundan başlar: soldaki satır (emoji genişliği terminalden terminale
		// değişir) onu kaydırmasın.
		k.satirlar[i] += fmt.Sprintf("\x1b[0m\x1b[K\x1b[%dG", e.gen+1) + e.u.ui.Soluk("│") + sag[i]
	}
	if e.bolmeOdak {
		k.imlecX = e.gen + 1 + imlec
	}
	return k
}

// ---------------------------------------------------------------- olaylar (uygulamadan)

// bildir: bilgi satırında birkaç saniye (komut bölmesine ayrıca yazılır).
func (e *TamEkran) bildir(metin string, hata bool) {
	e.bildirim, e.bildirimHata, e.bildirimZaman = metin, hata, time.Now()
}

// kanalDegisti: başka bir kanala geçildi.
func (e *TamEkran) kanalDegisti() {
	e.kaydirma, e.yeniAltta = 0, 0
	e.komutUyarisi = ""
}

// grupDegisti: eski gruba yazılmakta olan, oraya dönülünce geri gelir.
func (e *TamEkran) grupDegisti(eski, yeni string) {
	if e.soru != nil {
		e.soruyuKapat()
	}
	e.taslaklar[eski] = e.girdi.metin()
	e.girdi.koy(e.taslaklar[yeni])
	e.geriKonan = ""
	e.kanalDegisti()
}

// yeriKoru: geçmişe bakılırken mesajlar değişiyor (yenisi, eskisi eklenir; silineni gider): alttaki satırın
// mesajı yine altta kalır.
func (e *TamEkran) yeriKoru(eski, yeni []Mesaj) {
	if e.kaydirma == 0 || len(eski) == 0 {
		return
	}
	w := max(10, e.sohbetG)
	i, kalan := len(eski)-1, e.kaydirma
	for ; i > 0; i-- {
		n := len(e.blok(eski, i, w))
		if kalan < n {
			break
		}
		kalan -= n
	}
	e.kaydirma = 0
	for j := len(yeni) - 1; j >= 0 && yeni[j].ID >= eski[i].ID; j-- {
		if yeni[j].ID == eski[i].ID {
			e.kaydirma += kalan
		} else {
			e.kaydirma += len(e.blok(yeni, j, w))
		}
	}
}

// altaEklendi: geçmişe bakılırken alta gelen mesajlar bilgi satırında sayılır.
func (e *TamEkran) altaEklendi(liste ...Mesaj) {
	for _, m := range liste {
		if e.kaydirma > 0 && m.Ad != e.u.ben {
			e.yeniAltta++
		}
	}
}

// yaziGeriKoy: gönderilemeyen mesaj yazma satırına döner: o arada yazılanın önüne, art arda gelenler
// sırayla.
func (e *TamEkran) yaziGeriKoy(metin string) {
	simdi := e.girdi.metin()
	if e.soru != nil {
		simdi = e.taslak
	}
	sonra, duruyor := strings.CutPrefix(simdi+"\n", e.geriKonan)
	if !duruyor {
		e.geriKonan = "" // geri konan bu arada değiştirilmiş
	}
	e.geriKonan += metin + "\n"
	yeni := strings.TrimRight(e.geriKonan+strings.TrimLeft(sonra, "\n"), "\n")
	if e.soru != nil {
		e.taslak = yeni
	} else {
		e.girdi.koy(yeni)
	}
}

// Sor: yazma satırında soru. O sırada yazılmakta olan mesaj cevaptan sonra geri gelir.
func (e *TamEkran) Sor(metin string, cevap func(string), vazgec func()) {
	if e.soru == nil {
		e.taslak = e.girdi.metin()
	}
	e.soru = &soru{metin, cevap, vazgec}
	e.girdi.koy("")
}

func (e *TamEkran) soruyuKapat() *soru {
	so := e.soru
	e.soru = nil
	e.girdi.koy(e.taslak)
	e.taslak = ""
	return so
}

// ---------------------------------------------------------------- tuşlar

// yaz: yazılan harf ya da yapıştırılan metin, seçili bölmeye.
func (e *TamEkran) yaz(s string) {
	if e.bolmeOdak {
		e.bolme.girdi.ekle(s)
		return
	}
	e.girdi.ekle(s)
	e.yaziyor()
}

func (e *TamEkran) yaziyor() {
	if e.soru == nil {
		e.u.girdiDegisti(e.girdi.metin())
	}
}

func (e *TamEkran) yapistir(s string) {
	s = strings.TrimRight(s, "\n")
	u := e.u
	// Terminale dosya sürüklendi (yalnızca var olan dosyaların yolları): paylaşılsın mı?
	if !e.bolmeOdak && e.soru == nil && len(e.girdi.yazi) == 0 && u.oturumVardi && u.aktifKanal != "" {
		if yollar := yollariAyir(s); len(yollar) > 0 && hepsiDosyaMi(yollar) {
			ne := fmt.Sprintf("%d dosya", len(yollar))
			if len(yollar) == 1 {
				ne = kisalt(yolunAdi(yollar[0]), 40)
			}
			e.Sor(fmt.Sprintf("%s #%s kanalında paylaşılsın mı? (Enter: evet · Esc: hayır)", ne, u.kanalAdi(u.aktifKanal)),
				func(string) { u.dosyalariPaylas(yollar) }, func() { e.girdi.koy(s) })
			return
		}
	}
	e.yaz(s)
}

func (e *TamEkran) gonder() {
	s := e.girdi.metin()
	if e.soru != nil {
		e.soruyuKapat().cevap(s)
		return
	}
	if strings.TrimSpace(s) == "" {
		return
	}
	// "/kanallar" gibi bir komut: yanlışlıkla herkese gitmesin (yeniden Enter: yine de gönder).
	if strings.HasPrefix(s, "/") && e.komutUyarisi != s {
		ad, _, _ := strings.Cut(strings.TrimSpace(s[1:]), " ")
		if komutBul(ad) != nil {
			e.komutUyarisi = s
			e.bildir("Bu bir komut; sağdaki komut bölmesine yaz (Alt+→). Mesaj olarak göndermek için yeniden Enter.", false)
			return
		}
	}
	e.komutUyarisi = ""
	if !e.u.sohbetMesaji(s) {
		return // gönderilmedi: yazılan durur
	}
	e.girdi.koy("")
	e.geriKonan = ""
	e.kaydirma = 0
}

// kanalaGec: yazılı kanallar arasında önceki (-1) ya da sonraki (+1).
func (e *TamEkran) kanalaGec(fark int) {
	yazili := e.u.turdeki("yazi")
	if n := len(yazili); n > 0 {
		acik := slices.IndexFunc(yazili, func(k *Kanal) bool { return k.ID == e.u.aktifKanal })
		e.u.kanalSec(yazili[(max(0, acik)+fark+n)%n].ID)
	}
}

func (e *TamEkran) tus(ad string) {
	u := e.u
	sayfa := max(1, e.yuk-6)
	switch ad { // hangi bölmede olursa
	case "alt+sol", "alt+sag":
		e.bolmeOdak = ad == "alt+sag"
		return
	case "f6":
		e.bolmeOdak = !e.bolmeOdak
		return
	case "alt+m":
		u.mikDegistir()
		return
	case "alt+d":
		u.sagirDegistir()
		return
	case "ctrl+c":
		u.bitir(nil)
		return
	}
	if e.bolmeOdak {
		e.bolme.tus(ad, sayfa)
		return
	}
	if k, ok := kaydirmaTusu(ad, e.kaydirma, sayfa); ok {
		e.kaydirma = k
		return
	}
	switch ad {
	case "enter":
		e.gonder()
	case "esc":
		if e.soru != nil {
			e.soruyuKapat().vazgec()
		} else {
			e.kaydirma = 0
		}
	case "yukari":
		e.kaydirma++
	case "asagi":
		e.kaydirma = max(0, e.kaydirma-1)
	case "alt+yukari", "ctrl+yukari", "shift+tab":
		e.kanalaGec(-1)
	case "alt+asagi", "ctrl+asagi":
		e.kanalaGec(1)
	case "alt+1", "alt+2", "alt+3", "alt+4", "alt+5", "alt+6", "alt+7", "alt+8", "alt+9":
		if i, yazili := int(ad[4]-'1'), u.turdeki("yazi"); i < len(yazili) {
			u.kanalSec(yazili[i].ID)
		}
	case "tab":
		e.adTamamla()
	case "ctrl+l":
		e.tamCiz = true
	default:
		if e.girdi.duzenle(ad) {
			e.yaziyor()
		}
	}
}

// adTamamla: imleçten önceki sözcük @ ile başlıyorsa kişi adını tamamla.
func (e *TamEkran) adTamamla() {
	y := &e.girdi
	once := string(y.yazi[:y.imlec])
	ad, bahsetme := strings.CutPrefix(once[strings.LastIndexAny(once, " \n")+1:], "@")
	if e.soru != nil || !bahsetme {
		return
	}
	yeni, adaylar := tamamlaListe(once, ad, e.u.bilinenAdlar())
	y.degistir(0, y.imlec, yeni)
	if len(adaylar) > 1 {
		e.bildir(strings.Join(adaylar, "  "), false)
	}
}
