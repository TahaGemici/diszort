package main

import (
	"context"
	"io"
	"log"
	"net"
	"net/http"
	"net/netip"
	"strings"
	"time"
)

// Dış IP: TURN'ün tarayıcılara duyurduğu adres. Yanlışsa aktarım adayı hiç oluşmaz, doğrudan bağlanamayan
// kişilerin sesi kurulmaz. ayarlar.txt'te DIS_IP yoksa kendiliğinden bulunur ve değişirse yenisine geçilir.

// kartlardakiAdresler: bu makinenin ağ kartlarındaki IPv4 adresleri.
func kartlardakiAdresler() (liste []netip.Addr) {
	adresler, _ := net.InterfaceAddrs()
	for _, a := range adresler {
		if n, ok := a.(*net.IPNet); ok && n.IP.To4() != nil && !n.IP.IsLoopback() && !n.IP.IsLinkLocalUnicast() {
			liste = append(liste, ipv4(n.IP))
		}
	}
	return
}

// cikisAdresi: internete giden bağlantının kullandığı kendi adresi (paket gönderilmez).
func cikisAdresi() netip.Addr {
	c, err := net.Dial("udp4", "192.0.2.1:9")
	if err != nil {
		return netip.AddrFrom4([4]byte{127, 0, 0, 1})
	}
	defer c.Close()
	return ipv4(c.LocalAddr().(*net.UDPAddr).IP)
}

var ozelAglar = append([]netip.Prefix{netip.MustParsePrefix("192.168.0.0/16"), netip.MustParsePrefix("100.64.0.0/10")}, turnYasak...)

func genelMi(ip netip.Addr) bool {
	for _, o := range ozelAglar {
		if o.Contains(ip) {
			return false
		}
	}
	return ip.Is4()
}

// ipSor: adresi düz metin olarak söyleyen bir hizmete sor.
func ipSor(ist *http.Client, adres string, sure time.Duration) (ip netip.Addr) {
	ctx, bitir := context.WithTimeout(context.Background(), sure)
	defer bitir()
	istek, _ := http.NewRequestWithContext(ctx, "GET", adres, nil)
	istek.Header.Set("Metadata-Flavor", "Google")
	y, err := ist.Do(istek)
	if err != nil {
		return
	}
	defer y.Body.Close()
	veri, _ := io.ReadAll(io.LimitReader(y.Body, 64))
	if ip, _ = netip.ParseAddr(strings.TrimSpace(string(veri))); y.StatusCode != 200 || !ip.Is4() {
		return netip.Addr{}
	}
	return
}

// vekilsiz: bulutun iç hizmetine vekil ayarı atlanarak gidilir; seyrek sorulur, bağlantı açık tutulmaz.
var vekilsiz = &http.Client{Transport: &http.Transport{DisableKeepAlives: true}}

// disIPBul: Google Cloud'un kendi bilgi sunucusu, makinenin kartındaki genel adres, yoksa (AWS, Oracle, ev
// modemi: NAT'ın arkasında) dışarıdan soran iki hizmet. Bulunamazsa boş döner.
func disIPBul() netip.Addr {
	if ip := ipSor(vekilsiz, "http://metadata.google.internal/computeMetadata/v1/instance/network-interfaces/0/access-configs/0/external-ip", 1500*time.Millisecond); ip.IsValid() {
		return ip
	}
	if ip := cikisAdresi(); genelMi(ip) {
		return ip
	}
	for _, a := range []string{"https://api.ipify.org", "https://ifconfig.me/ip"} {
		if ip := ipSor(http.DefaultClient, a, 3*time.Second); ip.IsValid() {
			return ip
		}
	}
	return netip.Addr{}
}

const disIPAraligi = 10 * time.Minute

// disIPHazirla: açılışta dış IP'yi bul, sonra arada bir bak (bulutun geçici adresi, evdeki modemin adresi
// değişebilir). Elle verilmişse ona dokunulmaz.
func (t *turnSunucusu) disIPHazirla(elle netip.Addr) {
	kullan := func(ip netip.Addr, neden string) {
		if eski, _ := t.adres(); ip != eski {
			log.Printf("STUN/TURN: %s:%d UDP ve TCP, aktarım UDP %d-%d (%s)", ip, t.port, t.portlar[0], t.portlar[1], neden)
		}
		t.adresAyarla(ip, kartlardakiAdresler())
	}
	if elle.IsValid() {
		kullan(elle, "DIS_IP ayarı")
		return
	}
	bulundu := false
	bak := func() {
		if ip := disIPBul(); ip.IsValid() {
			bulundu = true
			kullan(ip, "kendiliğinden bulundu")
		} else if !bulundu {
			kullan(cikisAdresi(), "dış IP bulunamadı; yalnızca bu ağdan TURN kullanılabilir (DIS_IP ayarıyla verebilirsin)")
		}
	}
	bak()
	go func() {
		// Makineyle birlikte açıldıysa ağ henüz gelmemiş olabilir: bulunana kadar daha sık bakılır.
		for ara := 5 * time.Second; ; ara = min(2*ara, disIPAraligi) {
			if bulundu {
				ara = disIPAraligi
			}
			time.Sleep(ara)
			bak()
		}
	}()
}
