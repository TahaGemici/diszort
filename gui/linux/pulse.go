//go:build linux

package main

// PulseAudio'nun yerel protokolü, bilgisayarın sesini paylaşmaya yetecek kadarı (ses.go): ses çalan uygulamaların
// listesi, listenin değişmesi, tek bir uygulamanın çaldığını kaydetmek. PipeWire da aynı protokolü aynı Unix soketinde
// konuşur; kitaplık gerekmez.
//
// Her paket 20 baytlık bir başlıkla başlar (uzunluk, kanal, konum ×2, bayraklar; büyük uçlu). Kanal 0xFFFFFFFF ise yük bir
// komuttur, her değerin önünde bir tür baytı vardır; değilse o kaydın ham sesidir. Sürüm 32 konuşulur (PulseAudio 6+ ve
// PipeWire).

import (
	"bytes"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"strings"
	"time"

	"golang.org/x/sys/unix"
)

const (
	pulseSurumu = 32
	yok         = 0xffffffff

	komutHata         = 0
	komutYanit        = 2
	komutKaydet       = 5
	komutKaydiBirak   = 6
	komutKimlik       = 8
	komutAd           = 9
	komutCikisBul     = 10
	komutCikis        = 21
	komutCalanlar     = 30
	komutDegisenleri  = 35
	komutKayitBitti   = 65
	komutDegisti      = 66
	calanlarVeSunucu  = 0x04 | 0x80 // haber verilecek değişiklikler: ses çalanlar, varsayılan çıkış
	float32KucukUclu  = 5
	pulseAkisNormal   = 0x10000 // ses düzeyi: %100
	pulseYanitSuresi  = 5 * time.Second
	kayitParcasi      = 480 * cerceve // 10 ms'lik parçalarla gelsin
	calanAlanSayisi   = 18            // listede her uygulama için
	calanCikisi       = 4
	calanOzellikleri  = 13
	cikisOzellikleri  = 13
	sesSunucusuKapali = "ses sunucusuyla bağlantı kesildi"
)

// ---------------------------------------------------------------- değerler

type degerler []byte

func (d degerler) sayi(v uint32) degerler  { return binary.BigEndian.AppendUint32(append(d, 'L'), v) }
func (d degerler) metin(s string) degerler { return append(append(append(d, 't'), s...), 0) }
func (d degerler) bayt(v []byte) degerler {
	return append(binary.BigEndian.AppendUint32(append(d, 'x'), uint32(len(v))), v...)
}
func (d degerler) hayir(kac int) degerler { return append(d, bytes.Repeat([]byte{'0'}, kac)...) }
func (d degerler) ozellik(ad, deger string) degerler {
	v := append([]byte(deger), 0)
	return append(append(d, 'P').metin(ad).sayi(uint32(len(v))).bayt(v), 'N')
}

// coz: yükteki değerler, sırayla: sayı, metin, özellikler; gerisinin yalnızca yeri tutulur (nil).
func coz(b []byte) (d []any, err error) {
	defer func() {
		if recover() != nil { // yarım kalmış bir değer
			err = errors.New("ses sunucusunun yanıtı anlaşılmadı")
		}
	}()
	for len(b) > 0 {
		var deger any
		tur, boy := b[0], 0
		b = b[1:]
		switch tur {
		case 'L':
			deger, boy = binary.BigEndian.Uint32(b), 4
		case 't':
			deger, boy = string(b[:bytes.IndexByte(b, 0)]), bytes.IndexByte(b, 0)+1
		case 'P':
			deger, b = ozellikler(b)
		case 'f': // ses biçimi: bir bayt ve özellikleri
			_, b = ozellikler(b[3:])
		case 'N', '0', '1':
		case 'B':
			boy = 1
		case 'V':
			boy = 4
		case 'a':
			boy = 6
		case 'T', 'U', 'R', 'r':
			boy = 8
		case 'm':
			boy = 1 + int(b[0])
		case 'v':
			boy = 1 + 4*int(b[0])
		case 'x':
			boy = 4 + int(binary.BigEndian.Uint32(b))
		default:
			return nil, fmt.Errorf("ses sunucusundan bilinmeyen değer türü: %q", tur)
		}
		d, b = append(d, deger), b[boy:]
	}
	return d, nil
}

// ozellikler: ad, uzunluk, değer üçlüleri; 'N' ile biter. Dönüşte gerisi de var.
func ozellikler(b []byte) (map[string]string, []byte) {
	o := map[string]string{}
	for b[0] == 't' {
		ad, kalan, _ := bytes.Cut(b[1:], []byte{0})
		kalan = kalan[6:] // uzunluk ('L' ve sayı) ve 'x'
		boy := binary.BigEndian.Uint32(kalan)
		o[string(ad)] = string(bytes.TrimRight(kalan[4:4+boy], "\x00"))
		b = kalan[4+boy:]
	}
	return o, b[1:]
}

// ---------------------------------------------------------------- bağlantı

type pulseYaniti struct {
	komut, sira uint32
	degerler    []any
}

// pulse: ses sunucusuyla bağlantı. Komutlar tek bir goroutine'den verilir.
type pulse struct {
	soket   *net.UnixConn
	sira    uint32
	yanit   chan pulseYaniti
	degisti chan struct{} // ses çalanlar ya da varsayılan çıkış değişti
	kapandi chan struct{}
	ses     func(kanal uint32, veri []byte) // kaydedilen ses geldi; veri boşsa kayıt bitti
}

func pulseBaglan(ses func(kanal uint32, veri []byte)) (*pulse, error) {
	yollar := []string{
		strings.TrimPrefix(os.Getenv("PULSE_SERVER"), "unix:"),
		filepath.Join(os.Getenv("PULSE_RUNTIME_PATH"), "native"),
		filepath.Join(os.Getenv("XDG_RUNTIME_DIR"), "pulse/native"),
		fmt.Sprintf("/run/user/%d/pulse/native", os.Getuid()),
	}
	for _, yol := range yollar {
		soket, err := net.DialUnix("unix", nil, &net.UnixAddr{Name: yol})
		if err != nil {
			continue
		}
		p := &pulse{soket: soket, yanit: make(chan pulseYaniti), degisti: make(chan struct{}, 1), kapandi: make(chan struct{}), ses: ses}
		go p.oku()
		if err = p.tanis(); err != nil {
			soket.Close()
			return nil, err
		}
		return p, nil
	}
	return nil, errors.New("ses sunucusu (PulseAudio ya da PipeWire) bulunamadı")
}

func (p *pulse) tanis() error {
	// Aynı kullanıcıyı sunucu, ilk paketle giden kimlikten tanır: anahtar dosyası gerekmez (yerine sıfırlar gider).
	kimlik := unix.UnixCredentials(&unix.Ucred{Pid: int32(os.Getpid()), Uid: uint32(os.Getuid()), Gid: uint32(os.Getgid())})
	d, err := p.komutVer(komutKimlik, degerler{}.sayi(pulseSurumu).bayt(make([]byte, 256)), kimlik)
	if err != nil {
		return err
	}
	if s, _ := d[0].(uint32); s&0xffff < pulseSurumu {
		return errors.New("ses sunucusu çok eski")
	}
	if _, err = p.komutVer(komutAd, degerler{}.ozellik("application.name", "Diszort"), nil); err != nil {
		return err
	}
	_, err = p.komutVer(komutDegisenleri, degerler{}.sayi(calanlarVeSunucu), nil)
	return err
}

func (p *pulse) komutVer(komut uint32, yuk degerler, kimlik []byte) ([]any, error) {
	p.sira++
	yuk = append(degerler{}.sayi(komut).sayi(p.sira), yuk...)
	paket := binary.BigEndian.AppendUint32(nil, uint32(len(yuk)))
	paket = binary.BigEndian.AppendUint32(paket, yok)
	paket = append(append(paket, make([]byte, 12)...), yuk...)
	if _, _, err := p.soket.WriteMsgUnix(paket, kimlik, nil); err != nil {
		return nil, err
	}
	sure := time.After(pulseYanitSuresi)
	for {
		select {
		case y := <-p.yanit:
			switch {
			case y.sira != p.sira: // süresi dolmuş bir komutunki
			case y.komut == komutHata:
				return nil, fmt.Errorf("ses sunucusu: hata %v", y.degerler)
			default:
				return y.degerler, nil
			}
		case <-p.kapandi:
			return nil, errors.New(sesSunucusuKapali)
		case <-sure:
			return nil, errors.New("ses sunucusu yanıt vermedi")
		}
	}
}

func (p *pulse) oku() {
	defer close(p.kapandi)
	bas := make([]byte, 20)
	for {
		if _, err := io.ReadFull(p.soket, bas); err != nil {
			return
		}
		yuk := make([]byte, binary.BigEndian.Uint32(bas))
		if _, err := io.ReadFull(p.soket, yuk); err != nil {
			return
		}
		if kanal := binary.BigEndian.Uint32(bas[4:]); kanal != yok {
			p.ses(kanal, yuk)
			continue
		}
		d, err := coz(yuk)
		if err != nil || len(d) < 2 {
			return
		}
		komut, _ := d[0].(uint32)
		sira, _ := d[1].(uint32)
		switch d = d[2:]; komut {
		case komutYanit, komutHata:
			p.yanit <- pulseYaniti{komut, sira, d}
		case komutKayitBitti, komutDegisti:
			if kanal, tamam := d[0].(uint32); tamam && komut == komutKayitBitti {
				p.ses(kanal, nil)
			}
			select {
			case p.degisti <- struct{}{}:
			default:
			}
		}
	}
}

// ---------------------------------------------------------------- ses çalanlar

type calan struct {
	no, cikis uint32
	uygulama  string
}

func (p *pulse) calanlar() (liste []calan, err error) {
	d, err := p.komutVer(komutCalanlar, nil, nil)
	for ; err == nil && len(d) >= calanAlanSayisi; d = d[calanAlanSayisi:] {
		no, _ := d[0].(uint32)
		cikis, _ := d[calanCikisi].(uint32)
		o, _ := d[calanOzellikleri].(map[string]string)
		liste = append(liste, calan{no, cikis, o["application.name"]})
	}
	return liste, err
}

func (p *pulse) varsayilanCikis() (uint32, error) {
	d, err := p.komutVer(komutCikisBul, degerler{}.metin("@DEFAULT_SINK@"), nil)
	if err != nil {
		return yok, err
	}
	no, _ := d[0].(uint32)
	return no, nil
}

// sanal: çıkış bir aygıt değil, sesi başka yere aktaran bir program mı (ör. EasyEffects).
func (p *pulse) sanal(cikis uint32) bool {
	d, err := p.komutVer(komutCikis, append(degerler{}.sayi(cikis), 'N'), nil)
	if err != nil || len(d) <= cikisOzellikleri {
		return true
	}
	o, _ := d[cikisOzellikleri].(map[string]string)
	return o["device.api"] == "" // alsa, bluez
}

// kaydet: uygulamanın çaldığını kaydetmeye başla (48 kHz, stereo, float32). Dönen, sesinin geleceği kanal.
func (p *pulse) kaydet(no uint32) (uint32, error) {
	y := append(degerler{}, 'a', float32KucukUclu, 2)
	y = binary.BigEndian.AppendUint32(y, ornekHizi)
	y = append(y, 'm', 2, 1, 2).sayi(yok) // kanallar: sol, sağ; kaynak: uygulamanınki
	y = append(y, 'N').sayi(yok).hayir(1).sayi(kayitParcasi)
	y = append(y.hayir(8), '1') // gecikmeyi parçaya göre ayarla
	y = y.ozellik("media.name", "Diszort paylaşım").sayi(no).hayir(3)
	y = append(y, 'B', 0, 'v', 2)
	for range 2 {
		y = binary.BigEndian.AppendUint32(y, pulseAkisNormal)
	}
	d, err := p.komutVer(komutKaydet, y.hayir(5), nil)
	if err != nil {
		return yok, err
	}
	kanal, _ := d[0].(uint32)
	return kanal, nil
}

func (p *pulse) kaydiBirak(kanal uint32) {
	p.komutVer(komutKaydiBirak, degerler{}.sayi(kanal), nil) // kendiliğinden bitmiş olabilir
}
