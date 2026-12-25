package main

import (
	"bufio"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"net/netip"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// Ayarlar: programın yanındaki ayarlar.txt (satır satır AD=değer), hepsi isteğe bağlı. Her ayar ortam
// değişkeniyle de verilebilir (DISZORT_PORT=9000 …): öneki, kabukta zaten duran HOST gibi adlar karışmasın.
type ayarlar struct {
	klasor string // programın klasörü: gruplar/, ayarlar.txt, tani.log

	host string
	port int

	turnPort       int
	aktarimPortlar [2]int
	disIP          netip.Addr // elle verilmişse; yoksa kendiliğinden bulunur (disip.go)

	maxKisi    int // bir sesli kanalda en fazla
	kisiLimiti int // yeni grubun beyaz liste sınırı (içeridekiler çalışırken değiştirir)

	// Giriş freni: bir gruptaki TÜM giriş denemeleri (tüm bağlantılar, tüm kişiler) tek bir jeton kovasından
	// düşer: kova her girisAralik'ta 1 dolar, en fazla girisKova jeton birikir. Varsayılanda art arda iki
	// deneme arası en az 10 saniyedir (üretimde böyle kalmalı). İlk deneme, yeni bağlantı, geçerli anahtar
	// ayrımı YOKTUR. Yalnızca sunucuda uygulanır; istemci kodu değiştirilerek aşılamaz. Reddedilen istemci
	// söylenen süre kadar bekleyip kendiliğinden yeniden dener.
	girisAralik time.Duration
	girisKova   int

	// Sesli kanaldayken bağlantısı beklenmedik şekilde kopan kişinin yeri bu süre kadar "askıda" tutulur.
	// Aynı kişi bu sürede geri bağlanıp kanala devam ederse diğerlerine çıktı/girdi denmez: P2P ses sunucudan
	// geçmediği için konuşma hiç kesilmeden sürer (ağ değişimi, sunucu güncellemesi, telefonun siteyi arka
	// planda bir süre uyutması).
	sesAski time.Duration

	tani       bool          // ses teşhisi (tani.log)
	guncelleme time.Duration // yeni sürüme bakma aralığı; 0: kendini güncellemez
}

// programKlasoru: verinin durduğu yer, programın yanı (DISZORT_KLASOR: denemeler ve geliştirme).
func programKlasoru() (string, error) {
	if k := os.Getenv("DISZORT_KLASOR"); k != "" {
		return filepath.Abs(k)
	}
	p, err := programYolu()
	return filepath.Dir(p), err
}

func programYolu() (string, error) {
	p, err := os.Executable()
	if err != nil {
		return "", err
	}
	return filepath.EvalSymlinks(p)
}

var ayarSatiri = regexp.MustCompile(`^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$`)

func ayarDosyasiniOku(yol string) (map[string]string, error) {
	sonuc := map[string]string{}
	f, err := os.Open(yol)
	if errors.Is(err, fs.ErrNotExist) {
		return sonuc, nil
	}
	if err != nil {
		return nil, err
	}
	defer f.Close()
	for s := bufio.NewScanner(f); s.Scan(); {
		m := ayarSatiri.FindStringSubmatch(strings.TrimPrefix(s.Text(), "\ufeff"))
		if m == nil {
			continue
		}
		deger, _, _ := strings.Cut(m[2], " #") // satır sonundaki açıklama
		sonuc[strings.ToUpper(m[1])] = strings.Trim(strings.TrimSpace(deger), `"'`)
	}
	return sonuc, nil
}

func ayarlariOku(klasor string) (*ayarlar, error) {
	dosya := filepath.Join(klasor, "ayarlar.txt")
	dosyadaki, err := ayarDosyasiniOku(dosya)
	if err != nil {
		return nil, err
	}
	var hatalar []error
	oku := func(ad, varsayilan string) string {
		deger := strings.TrimSpace(os.Getenv("DISZORT_" + ad))
		if deger == "" {
			deger = dosyadaki[ad]
		}
		delete(dosyadaki, ad)
		if deger == "" {
			return varsayilan
		}
		return deger
	}
	sayi := func(ad string, varsayilan, enAz, enCok int) int {
		metin := oku(ad, strconv.Itoa(varsayilan))
		n, err := strconv.Atoi(metin)
		if err != nil || n < enAz || n > enCok {
			hatalar = append(hatalar, fmt.Errorf("ayar hatası: %s=%s (%d..%d arası bir tam sayı olmalı; %s)", ad, metin, enAz, enCok, dosya))
		}
		return n
	}
	ms := func(ad string, varsayilan, enCok int) time.Duration {
		return time.Duration(sayi(ad, varsayilan, 0, enCok)) * time.Millisecond
	}
	a := &ayarlar{
		klasor:      klasor,
		host:        oku("HOST", "127.0.0.1"),
		port:        sayi("PORT", 8080, 1, 65535),
		turnPort:    sayi("TURN_PORT", 3478, 1, 65535),
		maxKisi:     sayi("MAX_KISI", 10, 2, 50),
		kisiLimiti:  sayi("MAX_KULLANICI", 10, enAzKisiLimiti, enCokKisiLimiti),
		girisAralik: ms("GIRIS_ARALIK_MS", 10000, 600000),
		girisKova:   sayi("GIRIS_KOVA", 1, 1, 100),
		sesAski:     ms("SES_ASKI_MS", 60000, 300000),
		tani:        oku("TANI", "1") != "0",
		guncelleme:  ms("GUNCELLEME_ARALIGI_MS", 3600000, 86400000),
	}
	if oku("OTOMATIK_GUNCELLEME", "1") == "0" {
		a.guncelleme = 0
	}
	a.aktarimPortlar[0] = sayi("RELAY_MIN_PORT", 49152, 1024, 65535)
	a.aktarimPortlar[1] = sayi("RELAY_MAX_PORT", max(61000, a.aktarimPortlar[0]), a.aktarimPortlar[0], 65535)
	if ip := oku("DIS_IP", ""); ip != "" {
		if a.disIP, err = netip.ParseAddr(ip); err != nil || !a.disIP.Is4() {
			hatalar = append(hatalar, fmt.Errorf("ayar hatası: DIS_IP=%s bir IPv4 adresi değil (%s)", ip, dosya))
		}
	}
	// Yanlış yazılmış bir ad sessizce yok sayılmasın.
	for ad := range dosyadaki {
		log.Printf("%s: %s diye bir ayar yok", dosya, ad)
	}
	return a, errors.Join(hatalar...)
}
