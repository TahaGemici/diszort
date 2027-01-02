package main

import (
	"os"
	"path/filepath"
	"slices"
	"testing"
)

func TestYollariAyir(t *testing.T) {
	for s, beklenen := range map[string][]string{
		`a.txt 'b c.pdf' d\ e.png`: {"a.txt", "b c.pdf", "d e.png"},
		`"iki\"tirnak" x`:          {`iki"tirnak`, "x"},
	} {
		if l := yollariAyir(s); !slices.Equal(l, beklenen) {
			t.Errorf("%s: %q, beklenen %q", s, l, beklenen)
		}
	}
}

func TestYolAc(t *testing.T) {
	t.Setenv("HOME", "/ev")
	for s, beklenen := range map[string]string{
		"~/a.txt": "/ev/a.txt", "file:///ev/a%20b.txt": "/ev/a b.txt", "a~/b.txt": "a~/b.txt",
	} {
		if y := yolAc(s); y != beklenen {
			t.Errorf("%s: %q, beklenen %q", s, y, beklenen)
		}
	}
}

func TestTemizAd(t *testing.T) {
	for ad, beklenen := range map[string]string{
		"a/b\x00c.txt": "a_b_c.txt", "a:b?.txt": "a:b?.txt", "..": "dosya", "": "dosya",
	} {
		if y := temizAd(ad); y != beklenen {
			t.Errorf("%q: %q, beklenen %q", ad, y, beklenen)
		}
	}
}

func TestYolTamamla(t *testing.T) {
	kok := t.TempDir()
	os.Mkdir(filepath.Join(kok, "Program Files"), 0o755)
	for _, ad := range []string{"resim 1.png", "Resim 2.png", "not.txt", "film 1.mkv", "film 2.mkv", ".gizli"} {
		os.WriteFile(filepath.Join(kok, ad), nil, 0o600)
	}
	t.Chdir(kok)
	for _, d := range []struct {
		yol, beklenen string
		aday          int
	}{
		{"n", "not.txt ", 0},
		{kok + "/n", kok + "/not.txt ", 0},
		{"Pro", `Program\ Files/`, 0},
		{"'Pro", "'Program Files/", 0},
		{"'r", "'resim 1.png' ", 0},
		{"'" + kok + "/r", "'" + kok + "/resim 1.png' ", 0},
		{kok + "/'r", kok + "/'resim 1.png' ", 0},
		{"'f", "'film ", 2},
		{"r", `resim\ 1.png `, 0},
		{"not.txt r", `not.txt resim\ 1.png `, 0},
		{"f", `film\ `, 2},
		{".", ".gizli ", 0},
		{"yok", "yok", 0},
	} {
		y, l := yolTamamla("/dosya "+d.yol, d.yol)
		if y != "/dosya "+d.beklenen || len(l) != d.aday {
			t.Errorf("%s: %q %q, beklenen %q", d.yol, y, l, d.beklenen)
		}
	}
}
