//go:build windows

package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"
)

// sunucuBul: adreste (https://chat.ornek.com) bir Diszort sunucusu var mı; varsa asıl adresi.
func sunucuBul(bag context.Context, adres string) (string, error) {
	bag, birak := context.WithTimeout(bag, 10*time.Second)
	defer birak()
	istek, err := http.NewRequestWithContext(bag, http.MethodGet, adres+"/saglik", nil)
	if err != nil {
		return "", err
	}
	yanit, err := http.DefaultClient.Do(istek)
	if err != nil {
		return "", fmt.Errorf("%s yanıt vermiyor", adres)
	}
	defer yanit.Body.Close()
	var saglik struct{ Durum string }
	if json.NewDecoder(io.LimitReader(yanit.Body, 1<<16)).Decode(&saglik) != nil || saglik.Durum != "tamam" {
		return "", fmt.Errorf("%s bir Diszort sunucusu değil", adres)
	}
	son := yanit.Request.URL // yönlendirilmiş olabilir (http → https)
	return son.Scheme + "://" + son.Host, nil
}

// indirildigiSite: tarayıcılar indirilen dosyanın geldiği sayfayı yanına yazar (Zone.Identifier akışı). Program
// sunucunun sayfasından indirildiyse ilk açılışta adresi kutuda hazır durur.
func indirildigiSite() string {
	program, _ := os.Executable()
	b, _ := os.ReadFile(program + ":Zone.Identifier")
	for satir := range strings.Lines(string(b)) {
		if s, ok := strings.CutPrefix(strings.TrimSpace(satir), "ReferrerUrl="); ok {
			if u, err := url.Parse(s); err == nil && u.Host != "" && u.Host != "github.com" {
				return u.Scheme + "://" + u.Host
			}
		}
	}
	return ""
}
