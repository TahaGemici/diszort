//go:build windows

package main

import (
	"encoding/json"
	"os"
	"path/filepath"
)

// ayar: %LOCALAPPDATA%\Diszort\ayar.json. Gerisi (giriş anahtarları, ses ayarları) web arayüzünündür, yanındaki
// WebView2 klasöründe durur.
type ayar struct {
	Sunucu  string    `json:"sunucu"`
	Pencere *yerlesim `json:"pencere"`
}

func veriKlasoru() string {
	d, err := os.UserCacheDir()
	if err != nil {
		d = os.TempDir()
	}
	d = filepath.Join(d, "Diszort")
	os.MkdirAll(d, 0o700)
	return d
}

func ayarOku() (a ayar) {
	b, _ := os.ReadFile(filepath.Join(veriKlasoru(), "ayar.json"))
	json.Unmarshal(b, &a)
	if y := a.Pencere; y != nil && y.Goster == 2 { // küçültülmüşken kapatılmış
		y.Goster = 1 + y.Bayrak&2 // WPF_RESTORETOMAXIMIZED
	}
	return a
}

func (a ayar) kaydet() error {
	b, err := json.Marshal(a)
	if err != nil {
		return err
	}
	yol := filepath.Join(veriKlasoru(), "ayar.json")
	if err := os.WriteFile(yol+".yeni", b, 0o600); err != nil {
		return err
	}
	return os.Rename(yol+".yeni", yol) // yarım dosya kalmasın
}
