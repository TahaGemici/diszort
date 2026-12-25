package main

import (
	"strings"
	"testing"
	"time"
)

// Bağlantı yeniden kurulunca sayaçlar sıfırdan başlar, toplam sürer; geç gelen paket kayıptan düşer; bir an
// raporda görünmeyen akış yeniden baştan sayılmaz.
func TestOlcumToplami(t *testing.T) {
	u := denemeUygulamasi(t)
	gidenler := gidenleriTut(u)
	es := u.esYap("zeynep")
	u.esler["zeynep"], u.esler["ali"] = es, u.esYap("ali") // ali'den daha bir şey gelmedi
	es.toplam.ekle(map[string]paketler{"mik": {Alinan: 100, Kayip: 5}}, 0)
	es.toplam.ekle(map[string]paketler{"mik": {Alinan: 200, Kayip: 3}, "ekran": {Alinan: 50}}, 20)
	es.toplam.ekle(map[string]paketler{"ekran": {Alinan: 60}}, 40)
	es.toplam.ekle(map[string]paketler{"mik": {Alinan: 210, Kayip: 3}, "ekran": {Alinan: 60}}, 0)
	u.pcKapat(es)
	es.toplam.ekle(map[string]paketler{"mik": {Alinan: 30, Kayip: 1}}, 60)
	u.olcumBildir()
	g := turleri(gidenler(), "olcum")
	if len(g) != 1 {
		t.Fatalf("giden: %v", g)
	}
	esler := g[0]["esler"].(map[string]any)
	if o, _ := esler["zeynep"].(map[string]any); len(esler) != 1 || o["alinan"] != int64(300) || o["kayip"] != int64(4) || o["ping"] != 40.0 {
		t.Fatalf("%v", esler)
	}
}

func TestDebugKomutu(t *testing.T) {
	u := denemeUygulamasi(t)
	gidenler := gidenleriTut(u)
	k := &sahteKonsol{}
	u.ui.konsol = k
	u.konsolSatiri("debug")
	if len(turleri(gidenler(), "olcumler")) != 0 || !strings.Contains(u.ekran.bildirim, "Sesli kanalda değilsin") {
		t.Fatalf("kanalda değilken: %s", u.ekran.bildirim)
	}
	u.sesKanal, u.sesGirisZamani = "s1", time.Now().Add(-3725*time.Second)
	u.konsolSatiri("debug")
	if len(turleri(gidenler(), "olcumler")) != 1 {
		t.Fatal("ölçümler istenmedi")
	}
	k.Reset()
	gelsin(t, u, `{"type":"olcumler","kanal":"s1","ciftler":[
		{"a":"ali","b":"zeynep","ab":{"alinan":99000,"kayip":1000},"ba":{"alinan":100000,"kayip":0},"ping":12.4},
		{"a":"ali","b":"taha","ab":{"alinan":1230,"kayip":4},"ba":null,"ping":null},
		{"a":"taha","b":"zeynep","ab":null,"ba":null,"ping":35.6}]}`)
	beklenen := `Debug · Sesli Sohbet · 1:02:05
  ali ↔ taha · kayıp 4 / 1.234 (%0,32) · ping —
      ali → taha: 4 (%0,32)
  taha ↔ zeynep · henüz ölçülmedi · ping 36 ms
  ali ↔ zeynep · kayıp 1.000 / 200.000 (%0,5) · ping 12 ms
      ali → zeynep: 1.000 (%1) · zeynep → ali: 0 (%0)
`
	if s := renksiz(k.String()); s != beklenen {
		t.Fatalf("yazılan:\n%s\nbeklenen:\n%s", s, beklenen)
	}
	k.Reset()
	gelsin(t, u, `{"type":"olcumler","kanal":"s1","ciftler":[]}`)
	if !strings.Contains(k.String(), "kanalda yalnızsın") {
		t.Fatal(k.String())
	}
	// Yanıt gelene kadar kanaldan çıkıldı.
	k.Reset()
	u.sesKanal = ""
	gelsin(t, u, `{"type":"olcumler","kanal":"","ciftler":[]}`)
	if k.String() != "" {
		t.Fatal(k.String())
	}
}
