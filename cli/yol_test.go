package main

import (
	"errors"
	"io/fs"
	"os"
	"slices"
	"testing"
	"testing/fstest"
)

func TestYollariAyir(t *testing.T) {
	durumlar := []struct {
		win      bool
		s        string
		beklenen []string
	}{
		{false, `a.txt 'b c.pdf' d\ e.png`, []string{"a.txt", "b c.pdf", "d e.png"}},
		{false, `"iki\"tirnak" x`, []string{`iki"tirnak`, "x"}},
		{true, `C:\Belgeler\a.txt "C:\Program Files\b c.pdf"`, []string{`C:\Belgeler\a.txt`, `C:\Program Files\b c.pdf`}},
		{true, `C:\Ali'nin\not.txt C:\Veli'nin\not.txt`, []string{`C:\Ali'nin\not.txt`, `C:\Veli'nin\not.txt`}},
		{true, `'C:\Program Files\a.txt' x`, []string{`C:\Program Files\a.txt`, "x"}},
		{true, `'70ler.mp3`, []string{`'70ler.mp3`}},
		{true, `"C:\sonu ters bölü\"`, []string{`C:\sonu ters bölü\`}},
	}
	for _, d := range durumlar {
		if l := yollariAyirIc(d.s, d.win); !slices.Equal(l, d.beklenen) {
			t.Errorf("%s (windows %v): %q, beklenen %q", d.s, d.win, l, d.beklenen)
		}
	}
}

func TestYolAc(t *testing.T) {
	durumlar := []struct {
		win       bool
		s, beklen string
	}{
		{false, "~/a.txt", "/ev/a.txt"},
		{false, "file:///ev/a%20b.txt", "/ev/a b.txt"},
		{true, `~\a.txt`, `C:\ev\a.txt`},
		{true, "~/a.txt", `C:\ev/a.txt`},
		{true, "file:///C:/Users/a%20b+c.txt", `C:\Users\a b+c.txt`},
		{true, "file://sunucu/paylas/a.txt", `\\sunucu\paylas\a.txt`},
		{true, `D:\a.txt`, `D:\a.txt`},
	}
	for _, d := range durumlar {
		ev := "/ev"
		if d.win {
			ev = `C:\ev`
		}
		if y := yolAcIc(d.s, ev, d.win); y != d.beklen {
			t.Errorf("%s: %q, beklenen %q", d.s, y, d.beklen)
		}
	}
	// Ağ yolu yapıştırılınca o sunucuya bağlanılmaz (tam yol sayılmaz).
	for s, tam := range map[string]bool{`C:\a`: true, `c:/a`: true, `\\sunucu\a`: false, `//sunucu/a`: false, `C:a`: false, `a.txt`: false, `/komut`: false} {
		if tamYolMu(s, true) != tam {
			t.Errorf("%s: tam yol sayılması %v olmalıydı", s, tam)
		}
	}
}

func TestTemizAd(t *testing.T) {
	durumlar := []struct {
		win        bool
		ad, beklen string
	}{
		{false, "a/b\x00c.txt", "a_b_c.txt"},
		{false, "a:b?.txt", "a:b?.txt"},
		{false, "..", "dosya"},
		{true, "a:b?.txt", "a_b_.txt"},
		{true, `C:\x\"y".exe`, "C__x__y_.exe"},
		{true, "rapor.pdf.. ", "rapor.pdf"},
		{true, "nul.txt", "_nul.txt"},
		{true, "COM1", "_COM1"},
		{true, "lpt¹.log", "_lpt¹.log"},
		{true, "Console.txt", "Console.txt"},
		{true, "satır\nsonu\t.txt", "satır_sonu_.txt"},
		{true, " . ", "dosya"},
		{true, "", "dosya"},
	}
	for _, d := range durumlar {
		if ad := temizAd(d.ad, d.win); ad != d.beklen {
			t.Errorf("%q (windows %v): %q, beklenen %q", d.ad, d.win, ad, d.beklen)
		}
	}
}

func TestYolTamamla(t *testing.T) {
	dosyalar := fstest.MapFS{
		"kok/Program Files/Araç/oku beni.txt": {}, "kok/resim 1.png": {}, "kok/Resim 2.png": {}, "kok/not.txt": {}, "kok/.gizli": {},
	}
	oku := func(yazilan string) func(string) ([]os.DirEntry, error) {
		return func(k string) ([]os.DirEntry, error) {
			klasorler := map[string]string{`C:\`: "kok", "C:/": "kok", `C:\Program Files\`: "kok/Program Files", `C:\Program Files\Araç\`: "kok/Program Files/Araç", "/": "kok", "/Program Files/": "kok/Program Files"}
			if klasorler[k] == "" {
				return nil, errors.New("yok: " + k + " (" + yazilan + ")")
			}
			return fs.ReadDir(dosyalar, klasorler[k])
		}
	}
	durumlar := []struct {
		win         bool
		yol, beklen string
		aday        int
	}{
		{true, `C:\n`, `C:\not.txt `, 0},
		{true, `C:/n`, `C:/not.txt `, 0},
		{true, `C:\pro`, `"C:\Program Files\`, 0},
		{true, `"C:\Program Files\"`, `"C:\Program Files\Araç\`, 0},
		{true, `"C:\Program Files\Araç\o`, `"C:\Program Files\Araç\oku beni.txt" `, 0},
		{true, `C:\not.txt "C:\Program Files\`, `C:\not.txt "C:\Program Files\Araç\`, 0},
		{true, `C:\RES`, `"C:\Resim `, 2},
		{true, `C:\yok`, `C:\yok`, 0},
		{false, `/n`, `/not.txt `, 0},
		{false, `/Pro`, `/Program\ Files/`, 0},
		{false, `'/Pro`, `'/Program Files/`, 0},
		{false, `/r`, `/resim\ 1.png `, 0},
	}
	for _, d := range durumlar {
		girdi := "/dosya " + d.yol
		y, l := yolTamamlaIc(girdi, d.yol, "", d.win, oku(d.yol))
		if y != "/dosya "+d.beklen || len(l) != d.aday {
			t.Errorf("%s (windows %v): %q %q, beklenen %q", d.yol, d.win, y, l, d.beklen)
		}
	}
}
