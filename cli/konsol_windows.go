package main

import (
	"errors"
	"net"
	"strings"
	"sync"
	"time"

	"github.com/Microsoft/go-winio"
	"golang.org/x/sys/windows"
)

// Komut konsolunun soketi, Windows: adlı boru (\\.\pipe\…). Boruya yalnızca bu kullanıcı bağlanabilir;
// bağlanan da borunun sahibinin kendisi olduğunu denetler (adı başka bir kullanıcı önceden almış olabilir).

func konsolAdi(ayarDosyasi string) string {
	kim := "?"
	if sid, err := kullaniciSid(); err == nil {
		kim = sid.String()
	}
	return `\\.\pipe\diszort-` + kim + "-" + ayarKimligi(ayarDosyasi)
}

// ayniYol: Windows'ta yolun büyük/küçük harfi ayrılmaz.
func ayniYol(yol string) string { return strings.ToLower(yol) }

// konsolDinle: dinlemeye başla. Aynı ayar dosyasıyla açık bir Diszort varsa errZatenAcik.
func konsolDinle(ad string) (net.Listener, error) {
	sid, err := kullaniciSid()
	if err != nil {
		return nil, err
	}
	s := sid.String()
	for son := time.Now().Add(3 * time.Second); ; time.Sleep(100 * time.Millisecond) {
		l, err := winio.ListenPipe(ad, &winio.PipeConfig{SecurityDescriptor: "O:" + s + "D:P(A;;GA;;;" + s + ")"})
		if err == nil {
			return boruDinleyici{l}, nil
		}
		c, e := konsolBaglan(ad)
		if e == nil {
			c.Close()
			return nil, errZatenAcik
		}
		// Kimse dinlemiyor ama ad alınmış: kapanan Diszort'un son bağlantısı daha kapanmadı.
		if errors.Is(e, errBaskasinin) || time.Now().After(son) {
			return nil, err
		}
	}
}

// boruDinleyici: kapatılan bağlantı borunun adını bırakır. Windows adı öbür uç da kapanana kadar tutar:
// takılmış bir konsol (penceresinde metin seçiliyken durur) yeni bir Diszort'un açılmasını engellerdi.
type boruDinleyici struct{ net.Listener }

func (d boruDinleyici) Accept() (net.Conn, error) {
	c, err := d.Listener.Accept()
	if b, ok := c.(winio.PipeConn); ok {
		return &boruUcu{PipeConn: b}, err
	}
	return c, err
}

type boruUcu struct {
	winio.PipeConn
	bir sync.Once
}

func (u *boruUcu) Close() (err error) {
	u.bir.Do(func() {
		okundu := make(chan struct{})
		go func() {
			u.Flush()
			close(okundu)
		}()
		select {
		case <-okundu:
		case <-time.After(300 * time.Millisecond):
		}
		u.Disconnect()
		err = u.PipeConn.Close()
	})
	return err
}

// konsolBaglan: açık Diszort'un borusuna bağlan (başka bir kullanıcınınsa errBaskasinin).
func konsolBaglan(ad string) (net.Conn, error) {
	sure := 2 * time.Second
	c, err := winio.DialPipe(ad, &sure)
	if err != nil {
		return nil, err
	}
	if !boruBizim(c) {
		c.Close()
		return nil, errBaskasinin
	}
	return c, nil
}

func boruBizim(c net.Conn) bool {
	b, ok := c.(interface{ Fd() uintptr })
	if !ok {
		return false
	}
	izin, err := windows.GetSecurityInfo(windows.Handle(b.Fd()), windows.SE_KERNEL_OBJECT, windows.OWNER_SECURITY_INFORMATION)
	if err != nil {
		return false
	}
	sahip, _, err := izin.Owner()
	if err != nil {
		return false
	}
	sid, err := kullaniciSid()
	return err == nil && sahip.Equals(sid)
}

// bizimMi: borunun izinleri başkasını içeri almaz.
func bizimMi(net.Conn) bool { return true }
