//go:build windows

package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
)

// Pencerede yalnızca sunucunun sayfaları açılır; gerisi (ona benzeyen adresler de) tarayıcıya gider, izin alamaz.
func TestBizim(t *testing.T) {
	for sunucu, adresler := range map[string]map[string]bool{
		"https://a.com": {
			"https://a.com": true, "https://a.com/": true, "https://a.com/#grup/kanal": true, "blob:https://a.com/1-2": true, "about:blank": true,
			"http://a.com/": false, "https://a.com.b.com/": false, "https://a.com:444/": false, "https://a.com@b.com/": false, "https://b.com/https://a.com/": false,
			"blob:https://b.com/1-2": false, "file:///C:/a.html": false,
		},
		"": {"about:blank": true, "https://a.com/": false, "/": false},
	} {
		u := &uygulama{ayar: ayar{Sunucu: sunucu}}
		for adres, bizim := range adresler {
			if u.bizim(adres) != bizim {
				t.Errorf("sunucu %q, adres %s: bizim sayılması %v olmalıydı", sunucu, adres, bizim)
			}
		}
	}
}

func TestSunucuBul(t *testing.T) {
	sunucu := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`{"durum":"tamam","surum":"yerel"}`))
	}))
	defer sunucu.Close()
	yonlendiren := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, sunucu.URL+r.URL.Path, http.StatusMovedPermanently)
	}))
	defer yonlendiren.Close()
	baskasi := httptest.NewServer(http.NotFoundHandler())
	defer baskasi.Close()
	kapali := httptest.NewServer(http.NotFoundHandler())
	kapali.Close()
	for adres, beklenen := range map[string]string{sunucu.URL: sunucu.URL, yonlendiren.URL: sunucu.URL, baskasi.URL: "", kapali.URL: "", "null": "", "ftp://a.com": ""} {
		if s, err := sunucuBul(context.Background(), adres); s != beklenen || (err == nil) != (beklenen != "") {
			t.Errorf("%s: %q %v, beklenen %q", adres, s, err, beklenen)
		}
	}
}
