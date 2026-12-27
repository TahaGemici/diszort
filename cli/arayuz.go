package main

import (
	"bufio"
	"errors"
	"fmt"
	"os"
	"strings"

	"golang.org/x/term"
)

// Arayuz: programın yazdıkları ve sordukları: terminalde komut bölmesine (bolme.go), betikte (girdi ya
// da çıktı terminal değilken) düz satırlara gider. Yalnızca olay döngüsünden kullanılır.
type Arayuz struct {
	renkler
	bolme *komutBolmesi // nil: betik
	soru  *soru         // bekleyen: sonraki satır onun cevabıdır
}

// soru: vazgec yalnızca sohbetin yazma satırında sorulanlarda (Esc).
type soru struct {
	metin  string
	cevap  func(string)
	vazgec func()
}

func (a *Arayuz) Yaz(metin string) {
	if a.bolme != nil {
		a.bolme.yaz(metin)
	} else {
		fmt.Println(renksiz(metin))
	}
}

func (a *Arayuz) Sor(metin string, cevap func(string)) {
	a.Yaz(a.Sari(metin))
	a.soru = &soru{metin: metin, cevap: cevap}
}

// soruyuAl: bekleyen soruyu kaldır (nil: yok); cevabı çağıran verir.
func (a *Arayuz) soruyuAl() *soru {
	s := a.soru
	a.soru = nil
	return s
}

func terminalMi() bool {
	return term.IsTerminal(int(os.Stdin.Fd())) && term.IsTerminal(int(os.Stdout.Fd()))
}

// satirOku: tam ekrana geçmeden önce düz bir satır.
func satirOku(istem string) (string, error) {
	fmt.Print(istem)
	s := bufio.NewScanner(os.Stdin)
	if !s.Scan() {
		return "", errors.New("girdi kapandı")
	}
	return strings.TrimSpace(s.Text()), nil
}
