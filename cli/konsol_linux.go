package main

import (
	"errors"
	"fmt"
	"net"
	"os"
	"syscall"

	"golang.org/x/sys/unix"
)

// Komut konsolunun soketi, Linux: soyut ad alanında unix soketi (dosya oluşmaz); karşı ucun kullanıcısı
// SO_PEERCRED ile sorulur.

// konsolAdi: soketin adı (başındaki @: soyut ad alanı).
func konsolAdi(ayarDosyasi string) string {
	return fmt.Sprintf("@diszort-%d-%s", os.Getuid(), ayarKimligi(ayarDosyasi))
}

// ayniYol: aynı dosyanın her yazılışı için aynı metin (Linux'ta yollar olduğu gibi karşılaştırılır).
func ayniYol(yol string) string { return yol }

func konsolAdresi(ad string) *net.UnixAddr { return &net.UnixAddr{Name: ad, Net: "unix"} }

// konsolDinle: dinlemeye başla. Aynı ayar dosyasıyla açık bir Diszort varsa errZatenAcik.
func konsolDinle(ad string) (net.Listener, error) {
	l, err := net.ListenUnix("unix", konsolAdresi(ad))
	if err == nil {
		return l, nil
	}
	if errors.Is(err, syscall.EADDRINUSE) {
		if c, e := konsolBaglan(ad); e == nil {
			c.Close()
			return nil, errZatenAcik
		}
	}
	return nil, err
}

// konsolBaglan: açık Diszort'un konsol soketine bağlan (başka bir kullanıcınınsa errBaskasinin).
func konsolBaglan(ad string) (net.Conn, error) {
	c, err := net.DialUnix("unix", nil, konsolAdresi(ad))
	if err != nil {
		return nil, err
	}
	if !bizimMi(c) {
		c.Close()
		return nil, errBaskasinin
	}
	return c, nil
}

// bizimMi: soketin öbür ucundaki süreç bu kullanıcının mı.
func bizimMi(c net.Conn) bool {
	uc, ok := c.(*net.UnixConn)
	if !ok {
		return false
	}
	ham, err := uc.SyscallConn()
	if err != nil {
		return false
	}
	var kim *unix.Ucred
	if err := ham.Control(func(fd uintptr) { kim, err = unix.GetsockoptUcred(int(fd), unix.SOL_SOCKET, unix.SO_PEERCRED) }); err != nil || kim == nil {
		return false
	}
	return int(kim.Uid) == os.Getuid()
}
