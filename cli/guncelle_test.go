package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/TahaGemici/diszort/yenisurum"
)

// surumVer: deneme boyunca çalışan sürüm ve yayının adresi.
func surumVer(t *testing.T, s, c, indirme string) {
	t.Helper()
	eskiSurum, eskiCommit, eskiDepo := surum, commit, depo
	surum, commit, depo = s, c, "deneme/diszort"
	t.Cleanup(func() { surum, commit, depo = eskiSurum, eskiCommit, eskiDepo })
	t.Setenv("DISZORT_INDIRME", indirme)
}

// Güncelleme: sürüm bilgisi, dosyanın indirilmesi, özetin denetlenmesi ve yerine konması; özet
// tutmazsa eski dosya yerinde kalır; aynı commit'te güncellenmez.
func TestGuncelleme(t *testing.T) {
	yeniIcerik := []byte("#!/bin/sh\necho yeni surum\n")
	ozet := sha256.Sum256(yeniIcerik)
	bilgi := yenisurum.Bilgi{Surum: "v99.01.01_10_00", Commit: "bbbbbbb", Sha256: map[string]string{varlikAdi(): hex.EncodeToString(ozet[:])}}
	sunucu := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch filepath.Base(r.URL.Path) {
		case "surum.json":
			json.NewEncoder(w).Encode(bilgi)
		case varlikAdi():
			w.Write(yeniIcerik)
		default:
			http.NotFound(w, r)
		}
	}))
	defer sunucu.Close()
	surumVer(t, "v26.12.25_18_30", "aaaaaaa", sunucu.URL)

	s, err := calisan().Son(5 * time.Second)
	if err != nil || !calisan().Yeni(s) || s.Surum != "v99.01.01_10_00" {
		t.Fatalf("sürüm bilgisi: %+v %v", s, err)
	}
	program := filepath.Join(t.TempDir(), "diszort")
	os.WriteFile(program, []byte("eski"), 0o755)
	if err := dosyayiGuncelle(s, program); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(program); string(b) != string(yeniIcerik) {
		t.Fatalf("dosya değişmedi: %q", b)
	}
	if fi, _ := os.Stat(program); !windowsMu && fi.Mode().Perm()&0o100 == 0 {
		t.Fatalf("çalıştırılabilir değil: %v", fi.Mode())
	}
	// Özet tutmazsa: eski dosya kalır, geçici dosya silinir.
	os.WriteFile(program, []byte("eski"), 0o755)
	bilgi.Sha256[varlikAdi()] = "00"
	s, _ = calisan().Son(5 * time.Second)
	if err := dosyayiGuncelle(s, program); err == nil {
		t.Fatal("özet tutmadığı hâlde güncellendi")
	}
	if b, _ := os.ReadFile(program); string(b) != "eski" {
		t.Fatalf("eski dosya bozuldu: %q", b)
	}
	if l, _ := os.ReadDir(filepath.Dir(program)); len(l) != 1 {
		t.Fatalf("geçici dosya kaldı: %v", l)
	}
	// Aynı commit: güncellenecek bir şey yok.
	commit = "bbbbbbb"
	if s, _ := calisan().Son(5 * time.Second); calisan().Yeni(s) {
		t.Fatal("aynı commit yeni sayıldı")
	}
	for son, yeni := range map[string]bool{
		"v26.12.25_18_31": true, "v26.12.25_23_05": true, "v26.12.26_00_10": true, "v27.01.02_09_00": true,
		"v26.12.25_18_30": false, "v26.12.25_09_45": false, "v26.12.24_23_59": false, "v26.11.30_20_00": false,
	} {
		if calisan().Yeni(&yenisurum.Bilgi{Surum: son, Commit: "ccccccc"}) != yeni {
			t.Errorf("çalışan %s, yayındaki %s (başka commit): yeni sayılması %v olmalıydı", surum, son, yeni)
		}
	}
}

// Aynı klasörde aynı anda iki güncelleme (iki terminalde açılış): biri yarıda kalsa da program bozulmaz.
func TestAyniAndaIkiGuncelleme(t *testing.T) {
	icerik := bytes.Repeat([]byte("yeni sürüm\n"), 10000)
	ozet := sha256.Sum256(icerik)
	s := &yenisurum.Bilgi{Surum: "v99.01.01_10_00", Sha256: map[string]string{varlikAdi(): hex.EncodeToString(ozet[:])}}
	var kacinci atomic.Int32
	geldi := [2]chan struct{}{make(chan struct{}), make(chan struct{})}
	birak := [2]chan struct{}{make(chan struct{}), make(chan struct{})}
	sunucu := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		i := int(kacinci.Add(1)) - 1
		if i == 0 {
			w.Write(icerik)
		} else {
			w.Write(icerik[:len(icerik)/2])
		}
		w.(http.Flusher).Flush()
		close(geldi[i])
		<-birak[i]
		if i == 1 {
			panic(http.ErrAbortHandler) // ikincisinin bağlantısı yarıda kopar
		}
	}))
	defer sunucu.Close()
	surumVer(t, "v26.12.25_18_30", "aaaaaaa", sunucu.URL)
	program := filepath.Join(t.TempDir(), "diszort")
	os.WriteFile(program, []byte("eski"), 0o755)
	sonuc := [2]chan error{make(chan error, 1), make(chan error, 1)}
	for i := range 2 {
		go func() { sonuc[i] <- dosyayiGuncelle(s, program) }()
		<-geldi[i]
		time.Sleep(200 * time.Millisecond) // gelen diske yazılsın
	}
	close(birak[0])
	if err := <-sonuc[0]; err != nil {
		t.Fatal(err)
	}
	close(birak[1])
	if err := <-sonuc[1]; err == nil {
		t.Fatal("yarıda kopan indirme başarılı sayıldı")
	}
	if b, _ := os.ReadFile(program); !bytes.Equal(b, icerik) {
		t.Fatalf("program bozuldu: %d bayt, beklenen %d", len(b), len(icerik))
	}
	if l, _ := os.ReadDir(filepath.Dir(program)); len(l) != 1 {
		t.Fatalf("geçici dosya kaldı: %v", l)
	}
}

// /güncelle ikinci kez yazılınca ikinci bir indirme başlamaz.
func TestIkiKezGuncelle(t *testing.T) {
	var istek atomic.Int32
	birak := make(chan struct{})
	sunucu := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		istek.Add(1)
		<-birak
		json.NewEncoder(w).Encode(yenisurum.Bilgi{Surum: "v26.12.25_18_30", Commit: "aaaaaaa"})
	}))
	defer sunucu.Close()
	bitir := sync.OnceFunc(func() { close(birak) })
	defer bitir() // deneme düşerse sunucu.Close() yanıtlanmamış isteği beklemesin
	surumVer(t, "v26.12.25_18_30", "aaaaaaa", sunucu.URL)
	u := denemeUygulamasi(t)
	u.satirGeldi("/güncelle")
	donene(t, u, "sürüme bakıldı", func() bool { return istek.Load() == 1 })
	u.satirGeldi("/güncelle")
	time.Sleep(200 * time.Millisecond)
	if n := istek.Load(); n != 1 {
		t.Fatalf("%d kez bakıldı", n)
	}
	bitir()
	donene(t, u, "sonuç", func() bool { return strings.Contains(u.ekran.bildirim, "Zaten son sürüm") })
	u.satirGeldi("/güncelle")
	donene(t, u, "bitince yeniden denenebilir", func() bool { return istek.Load() == 2 })
}
