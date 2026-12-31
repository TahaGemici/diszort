package main

import (
	"bufio"
	"fmt"
	"log"
	"os"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"golang.org/x/term"
)

// Konsol: sunucunun çalıştığı terminal. Kapıyı çalan, içeridekilerle birlikte burada da sorulur. Yeni grupta
// içeride kimse olmadığı için ilk kişi buradan kabul edilir.

// Sorulalı bu kadar olmadıysa yazılan yanıt başkası içindir: soru, yazılırken değişmiştir.
const konsolOkuma = time.Second

var konsolYaniti = regexp.MustCompile(`(?i)^(e|evet|h|hay[ıi]r)\s*(\d*)$`) // (?i) ı ile I'yı eşlemez: "HAYIR"

// konsoluOku: terminale yazılan her satır bir yanıttır.
func (s *sunucu) konsoluOku() {
	for {
		for satirlar := bufio.NewScanner(os.Stdin); satirlar.Scan(); {
			s.konsolSatiri(satirlar.Text())
		}
		if !term.IsTerminal(int(os.Stdin.Fd())) { // nohup, cron
			break
		}
		time.Sleep(time.Second) // Ctrl+D ya da program arka planda (&): öne gelince (fg) yine okunur
	}
	s.kilit.Lock()
	s.konsol = false
	s.kilit.Unlock()
}

// kapidakiler: bütün gruplarda kapıda bekleyenler, geliş sırasıyla.
func (s *sunucu) kapidakiler() (liste []*istek) {
	for _, g := range s.gruplar {
		liste = append(liste, g.istekler...)
	}
	slices.SortFunc(liste, func(a, b *istek) int { return a.no - b.no })
	return
}

// konsolaSor: kapıyı çalanı terminalde sorar. Birden çok kişi bekliyorsa yanıta numarası da yazılır.
func (s *sunucu) konsolaSor(i *istek) {
	g, soru := i.b.g, "Kabul edilsin mi? (e/h)"
	switch {
	case !s.konsol && len(g.icerde) == 0:
		soru = "Soracak kimse yok: içeride kimse yok, sunucu da bir terminalde (ör. tmux) çalışmıyor."
	case !s.konsol:
		soru = fmt.Sprintf("İçerideki %d kişiye soruldu.", len(g.icerde))
	case len(s.kapidakiler()) > 1:
		soru = fmt.Sprintf("Kabul edilsin mi? (e%d/h%d)", i.no, i.no)
	default:
		i.yalin = true
	}
	if i.kayitli {
		soru = "Bu ad beyaz listede kayıtlı: kabul edilirse eski cihazının anahtarı iptal olur; gerçekten o mu, emin ol. " + soru
	}
	g.logla("%s girmek istiyor. %s", i.ad, soru)
}

func (s *sunucu) konsolSatiri(satir string) {
	satir = strings.TrimSpace(satir)
	if satir == "" {
		return
	}
	s.kilit.Lock()
	defer s.kilit.Unlock()
	kapida := s.kapidakiler()
	if yanit := konsolYaniti.FindStringSubmatch(satir); yanit != nil {
		n := slices.IndexFunc(kapida, func(i *istek) bool { return strconv.Itoa(i.no) == yanit[2] })
		if yanit[2] == "" && len(kapida) == 1 && kapida[0].yalin && time.Since(kapida[0].zaman) >= konsolOkuma {
			n = 0
		}
		if n >= 0 {
			i := kapida[n]
			if hata := i.b.g.karar(i, strings.EqualFold(yanit[1][:1], "e"), "terminalden"); hata != "" {
				i.b.g.logla("%s: %s", i.ad, hata)
			}
			return
		}
	}
	if len(kapida) == 0 {
		log.Print("Kapıda bekleyen yok; biri girmek isteyince burada sorulur.")
		return
	}
	log.Print("Kapıda bekleyenler (kabul / ret):")
	for _, i := range kapida {
		log.Printf("  e%d / h%d  [%s] %s", i.no, i.no, i.b.g.ad, i.ad)
	}
}
