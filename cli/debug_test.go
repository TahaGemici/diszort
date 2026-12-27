package main

import (
	"testing"
	"time"

	"github.com/pion/rtcp"
)

// Bağlantı yeniden kurulunca sayaçlar sıfırdan başlar, toplam sürer; geç gelen paket kayıptan düşer; bir an
// raporda görünmeyen akış yeniden baştan sayılmaz.
func TestEsToplami(t *testing.T) {
	u := denemeUygulamasi(t)
	gidenleriTut(u)
	es := u.esYap("zeynep")
	es.toplam.ekle(map[string]paketler{"mik": {100, 5}}, map[string]paketler{"giden": {50, 1}}, 0)
	es.toplam.ekle(map[string]paketler{"mik": {200, 3}, "ekran": {50, 0}}, map[string]paketler{"giden": {60, 2}}, 20)
	es.toplam.ekle(map[string]paketler{"ekran": {60, 0}}, nil, 40)
	es.toplam.ekle(map[string]paketler{"mik": {210, 3}, "ekran": {60, 0}}, nil, 0)
	u.pcKapat(es)
	es.toplam.ekle(map[string]paketler{"mik": {30, 1}}, map[string]paketler{"giden": {10, 0}}, 60)
	if x := es.toplam; x.gelen != (paketler{300, 4}) || x.giden != (paketler{70, 2}) || x.ping != 120 || x.pingSayisi != 3 {
		t.Fatalf("%+v", x)
	}
}

// N kişilik kanalda N−1 satır: yalnızca bizimle ötekiler arasındaki bağlantılar.
func TestDebugKomutu(t *testing.T) {
	u := denemeUygulamasi(t)
	gidenleriTut(u)
	bekle := func(beklenen string) {
		t.Helper()
		u.satirGeldi("debug")
		if s := komutlarda(u); s != beklenen {
			t.Fatalf("yazılan:\n%s\nbeklenen:\n%s", s, beklenen)
		}
	}
	bekle("! Sesli kanalda değilsin (/ses <kanal>).")
	u.sesKanal, u.sesGirisZamani = "s1", time.Now().Add(-3725*time.Second)
	bekle("Debug · Sesli Sohbet · 1:02:05\n  kanalda yalnızsın")
	u.esler["zeynep"], u.esler["ali"] = u.esYap("zeynep"), u.esYap("ali")
	u.esler["ali"].toplam = esToplami{gelen: paketler{99000, 1000}, giden: paketler{1230, 4}, ping: 25, pingSayisi: 2}
	bekle(`Debug · Sesli Sohbet · 1:02:05
  ali · kayıp 1.004 / 101.234 (%0,99) · ping 12 ms
      gelen 1.000 / 100.000 (%1) · giden 4 / 1.234 (%0,32)
  zeynep · henüz ölçülmedi · ping —`)
}

// Alıcının bildirdiği toplam kayıp 24 bitlik ve işaretlidir: yinelenen paketler eksiye düşürebilir.
func TestGidenSayac(t *testing.T) {
	var g gidenSayac
	g.gonderilen.Store(1000)
	for kayip, beklenen := range map[uint32]paketler{0: {1000, 0}, 25: {975, 25}, 0xFFFFFE: {1002, -2}} {
		g.rapor(rtcp.ReceptionReport{TotalLost: kayip, FractionLost: 64})
		if p := g.paketler(); p != beklenen || g.oran.Load() != 250 {
			t.Errorf("%x → %+v (‰%d), beklenen %+v", kayip, p, g.oran.Load(), beklenen)
		}
	}
}
