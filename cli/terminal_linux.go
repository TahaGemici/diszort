package main

import (
	"os"
	"os/signal"
	"syscall"

	"golang.org/x/term"
)

// Terminal, Linux: ham kip (termios), boyut (SIGWINCH), tuşlar (kaçış dizileri, tus.go). Windows
// karşılığı: terminal_windows.go.

const (
	// Yapıştırılan metin tek parça gelsin (bracketed paste).
	yapistirmaAc    = "\x1b[?2004h"
	yapistirmaKapat = "\x1b[?2004l"

	solukKodu = "\x1b[2m"
	// satirIsareti: yazma satırında yeni satırın yerine görünen işaret.
	satirIsareti = "↵"
	tamamIsareti = "✓"
)

// tamRenkVar: terminal 24 bit renk biliyor mu.
func tamRenkVar(colorterm string) bool { return colorterm == "truecolor" || colorterm == "24bit" }

// hamKip: tuşlar tek tek, yankısız gelsin (tamEkran: ekranı bütünüyle biz çizeriz). Dönen işlev
// terminali eski haline getirir.
func hamKip(tamEkran bool) (func(), error) {
	durum, err := term.MakeRaw(int(os.Stdin.Fd()))
	if err != nil {
		return nil, err
	}
	return func() { term.Restore(int(os.Stdin.Fd()), durum) }, nil
}

// tuslariDinle: girdi kapanana kadar (kendi goroutine'inde çağrılır).
func tuslariDinle(a tusAlici) { tuslariOku(os.Stdin, a) }

// boyutuIzle: pencerenin boyutu değiştikçe f (başka bir goroutine'den).
func boyutuIzle(f func()) {
	isaret := make(chan os.Signal, 4)
	signal.Notify(isaret, syscall.SIGWINCH)
	go func() {
		for range isaret {
			f()
		}
	}()
}

// kapanisiIzle: pencere kapatılınca ya da süreçten çıkması istenince f.
func kapanisiIzle(f func()) {
	isaret := make(chan os.Signal, 4)
	signal.Notify(isaret, syscall.SIGTERM, syscall.SIGHUP)
	go func() {
		for range isaret {
			f()
		}
	}()
}
