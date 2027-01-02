//go:build windows

package main

import (
	"fmt"
	"os"
	"path/filepath"
	"time"

	"github.com/TahaGemici/diszort/yenisurum"
)

const yayinDosyasi = "diszort-windows-x64.exe"

// guncelTut: yeni sürüm yayınlandıysa arka planda indirilir ve programın yerine konur; bir sonraki açılışta o çalışır.
func guncelTut() {
	program, err := os.Executable()
	if err != nil {
		return
	}
	artiklariSil(filepath.Dir(program))
	c := yenisurum.Calisan{Surum: surum, Commit: commit, Depo: depo}
	for ; !c.Gelistirme(); time.Sleep(6 * time.Hour) {
		if b, err := c.Son(30 * time.Second); err == nil && c.Yeni(b) && guncelle(c, b, program) == nil {
			c.Surum, c.Commit = b.Surum, b.Commit
		}
	}
}

func guncelle(c yenisurum.Calisan, b *yenisurum.Bilgi, program string) error {
	yeni, err := c.Indir(b, yayinDosyasi, filepath.Dir(program))
	if err != nil {
		return err
	}
	defer os.Remove(yeni) // yerine konduysa artık yok
	// Çalışan programın dosyası silinemez ama adı değişebilir: eskisi kenara alınır, sonraki açılışta silinir.
	eski := filepath.Join(filepath.Dir(program), fmt.Sprintf(".diszort-%d.eski", time.Now().UnixNano()))
	if err := adDegistir(program, eski); err != nil {
		return err
	}
	if err := adDegistir(yeni, program); err != nil {
		adDegistir(eski, program)
		return err
	}
	return nil
}

// artiklariSil: önceki güncellemeden kalan eski program ve yarıda kalmış indirmeler.
func artiklariSil(klasor string) {
	for _, kalip := range []string{".diszort-*.eski", ".diszort-*.yeni"} {
		dosyalar, _ := filepath.Glob(filepath.Join(klasor, kalip))
		for _, d := range dosyalar {
			os.Remove(d)
		}
	}
}

// adDegistir: dosyayı yeni adına taşı. Yeni yazılan dosyayı virüs tarayıcısı kısa bir süre açık tutabilir:
// biraz beklenip yeniden denenir.
func adDegistir(eski, yeni string) (err error) {
	for i := range 20 {
		if err = os.Rename(eski, yeni); err == nil || os.IsNotExist(err) {
			return err
		}
		time.Sleep(time.Duration(i) * 10 * time.Millisecond)
	}
	return err
}
