// Package yenisurum: yayınlanan son sürümü bulur ve indirir. Sunucu, Windows ve Linux programları kendini bununla
// günceller: GitHub'daki son sürümün surum.json'ı (surum.sh yazar) ve dosyaları.
package yenisurum

import (
	"cmp"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"time"
)

// Bilgi: surum.json.
type Bilgi struct {
	Surum  string            `json:"surum"`
	Commit string            `json:"commit"`
	Sha256 map[string]string `json:"sha256"`
}

// Calisan: çalışan programın sürümü (derlemede -ldflags -X ile verilenler).
type Calisan struct{ Surum, Commit, Depo string }

// Gelistirme: depodan derlenmiş kopya; kendini güncellemez (git pull).
func (c Calisan) Gelistirme() bool { return c.Surum == "yerel" || c.Depo == "" }

// Adres: son sürümün dosyaları (DISZORT_INDIRME: başka bir yansı ya da deneme sunucusu).
func (c Calisan) Adres() string {
	if a := os.Getenv("DISZORT_INDIRME"); a != "" {
		return strings.TrimRight(a, "/")
	}
	return "https://github.com/" + c.Depo + "/releases/latest/download"
}

// Son: yayındaki son sürüm (çalışandan yeni olmayabilir: Yeni).
func (c Calisan) Son(sure time.Duration) (*Bilgi, error) {
	if c.Gelistirme() {
		return nil, errors.New("geliştirme kopyası güncellenmez (git pull)")
	}
	ist := &http.Client{Timeout: sure}
	y, err := ist.Get(c.Adres() + "/surum.json")
	if err != nil {
		return nil, err
	}
	defer y.Body.Close()
	if y.StatusCode != 200 {
		return nil, fmt.Errorf("sürüm bilgisi alınamadı (HTTP %d)", y.StatusCode)
	}
	var b Bilgi
	if err := json.NewDecoder(io.LimitReader(y.Body, 1<<16)).Decode(&b); err != nil {
		return nil, err
	}
	return &b, nil
}

// Yeni: b çalışandan yeni mi. Adlar vYY.AA.GG_SS_DD: sonraki sürümün adı metin olarak da büyüktür. "Son
// sürüm" eski bir sürümü gösterirse (yenisi yayından kaldırıldı) ona dönülmez.
func (c Calisan) Yeni(b *Bilgi) bool {
	return b != nil && b.Commit != "" && b.Commit != c.Commit && b.Surum > c.Surum
}

// Indir: sürümün dosyasını klasöre indirir (bkz. DosyaIndir).
func (c Calisan) Indir(b *Bilgi, dosya, klasor string) (string, error) {
	ozet := b.Sha256[dosya]
	if ozet == "" {
		return "", errors.New("sürüm bilgisinde dosyanın özeti yok")
	}
	return DosyaIndir(c.Adres()+"/"+dosya, ozet, klasor, io.Discard)
}

// DosyaIndir: adresteki dosyayı klasöre geçici bir adla indirir ve özetini denetler. Dönen dosyayı çağıran yerine koyar
// (ya da siler); hatada geride dosya kalmaz. inen: inenler ona da yazılır (ilerlemeyi göstermek için).
func DosyaIndir(adres, ozet, klasor string, inen io.Writer) (string, error) {
	ist := &http.Client{Timeout: 30 * time.Minute}
	y, err := ist.Get(adres)
	if err != nil {
		return "", err
	}
	defer y.Body.Close()
	if y.StatusCode != 200 {
		return "", fmt.Errorf("indirilemedi (HTTP %d)", y.StatusCode)
	}
	// Geçici dosya her indirmenin kendisinin: aynı anda güncellenen iki program aynı dosyaya yazsa ikisi de
	// bozulabilirdi.
	f, err := os.CreateTemp(klasor, ".diszort-*.yeni")
	if err != nil {
		return "", err
	}
	h := sha256.New()
	_, err = io.Copy(io.MultiWriter(f, h, inen), y.Body)
	err = cmp.Or(err, f.Chmod(0o755), f.Close())
	if err == nil && ozet != hex.EncodeToString(h.Sum(nil)) {
		err = errors.New("indirilen dosyanın özeti tutmuyor")
	}
	if err != nil {
		os.Remove(f.Name())
		return "", err
	}
	return f.Name(), nil
}
