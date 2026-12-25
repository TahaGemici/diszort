package main

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha1"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	mrand "math/rand/v2"
	"net"
	"net/netip"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/pion/logging"
	"github.com/pion/stun/v4"
	"github.com/pion/turn/v5"
)

// STUN/TURN sunucusu programın içindedir (pion/turn): tarayıcılara dış adreslerini söyler, doğrudan
// bağlanamayan iki kişinin sesini, görüntüsünü ve dosyasını aktarır. Şifresi yalnızca bir gruba girmiş
// olanlara verilir (iceSunuculari); dışarıya açık olsaydı herkes sunucuyu ücretsiz aktarıcı olarak
// kullanabilirdi. Yalnızca IPv4.

const (
	turnBolgesi = "diszort"
	turnSuresi  = 24 * time.Hour

	// Kötüye kullanıma karşı: kullanıcı başına ve toplam aktarım sayısı. Bir kişinin sesli kanaldaki her eşi
	// ve her dosya aktarımı (UDP + TCP yedeği) birer aktarım açabildiği için kullanıcı başına 64.
	kullaniciAktarimi = 64
	toplamAktarim     = 640
	// Aktarım başına bant genişliği, bayt/saniye (gelen ve giden ayrı): ≈ 4 Mbit/s. Ses (paylaşılan müzik
	// dahil ≤ ~0,7 Mbit/s) ve ekran paylaşımı (istemci TURN'den giden bağlantıda ≤ 3 Mbit/s'ye iner) için
	// yeterli; doğrudan bağlanamayan iki kişi arasındaki dosya aktarımı bu yüzden ~0,5 MB/sn ile sınırlı
	// kalır (sunucunun bant genişliği korunur).
	aktarimHizi = 512000

	// TCP yedeği (UDP'nin kapalı olduğu ağlar): bağlantı sayısı ve sessiz kalabileceği süre. Aktarım zaten en
	// çok 10 dakikada bir tazelenir.
	enCokTcp       = 512
	enCokTcpIP     = 64
	tcpIlkSure     = 30 * time.Second
	tcpSessizlik   = 11 * time.Minute
	tcpYazmaSuresi = 10 * time.Second
)

// Aktarım yapılmayacak adresler: sunucunun iç ağı ve kendisi. ANCAK 192.168/16 (ev ağı) ve 100.64/10 (CGNAT)
// BİLEREK AÇIK: aynı ev ağındaki iki kişi ya da operatörü CGNAT kullanan telefon, aksi hâlde TURN üzerinden
// ses alamıyor (tek yönlü ses ya da bağlantı hiç kurulmuyor). Bulutların iç ağı 10.x ve 172.16/12.
var turnYasak = func() (l []netip.Prefix) {
	for _, a := range []string{"0.0.0.0/8", "10.0.0.0/8", "127.0.0.0/8", "169.254.0.0/16", "172.16.0.0/12", "192.0.0.0/24", "198.18.0.0/15", "224.0.0.0/3"} {
		l = append(l, netip.MustParsePrefix(a))
	}
	return
}()

type turnSunucusu struct {
	port       int
	portlar    [2]int
	sir        []byte // şifreler bundan türetilir; her açılışta yenisi (diskte saklanacak sır yoktur)
	ustSunucu  *turn.Server
	mu         sync.Mutex
	disIP      netip.Addr // tarayıcılara söylenen adres
	kendi      map[netip.Addr]bool
	aktarimlar map[int]*aktarim // port → aktarım
	sayi       map[string]int   // kullanıcı → aktarım sayısı
	// nesil: bu açılışın (ve bu dış IP'nin) etiketi. İstemci yeniden bağlanınca değiştiğini görürse TURN
	// yeniden başlamıştır: TURN üzerinden akan bağlantılarını ölmelerini beklemeden taze şifreyle yeniler.
	nesil string
}

func rastgeleHex(bayt int) string {
	b := make([]byte, bayt)
	rand.Read(b)
	return hex.EncodeToString(b)
}

func turnBaslat(a *ayarlar) (*turnSunucusu, error) {
	t := &turnSunucusu{port: a.turnPort, portlar: a.aktarimPortlar, sir: []byte(rastgeleHex(32)), aktarimlar: map[int]*aktarim{}, sayi: map[string]int{}}
	udp, err := net.ListenUDP("udp4", &net.UDPAddr{Port: t.port})
	if err != nil {
		return nil, err
	}
	udp.SetReadBuffer(4 << 20)
	udp.SetWriteBuffer(4 << 20)
	tcp, err := net.Listen("tcp4", fmt.Sprintf(":%d", t.port))
	if err != nil {
		udp.Close()
		return nil, err
	}
	t.ustSunucu, err = turn.NewServer(turn.ServerConfig{
		Realm:             turnBolgesi,
		AuthHandler:       t.dogrula,
		QuotaHandler:      func(kullanici, _ string, _ net.Addr) bool { return t.kotaVar(kullanici) },
		PacketConnConfigs: []turn.PacketConnConfig{{PacketConn: udpDinleyici{udp}, RelayAddressGenerator: t, PermissionHandler: t.izin}},
		ListenerConfigs:   []turn.ListenerConfig{{Listener: &tcpDinleyici{Listener: tcp, sayi: map[string]int{}}, RelayAddressGenerator: t, PermissionHandler: t.izin}},
		LoggerFactory:     &logging.DefaultLoggerFactory{Writer: io.Discard, DefaultLogLevel: logging.LogLevelDisabled},
	})
	if err != nil {
		udp.Close()
		tcp.Close()
		return nil, err
	}
	return t, nil
}

func (t *turnSunucusu) kapat() { t.ustSunucu.Close() }

// adresAyarla: dış IP bulundu ya da değişti. kendi: bu makinenin ağ kartlarındaki adresler.
func (t *turnSunucusu) adresAyarla(disIP netip.Addr, kendi []netip.Addr) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.kendi = map[netip.Addr]bool{disIP: true}
	for _, ip := range kendi {
		t.kendi[ip] = true
	}
	if t.disIP != disIP {
		t.disIP, t.nesil = disIP, rastgeleHex(6)
	}
}

func (t *turnSunucusu) adres() (netip.Addr, string) {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.disIP, t.nesil
}

// iceSunuculari: STUN/TURN adresleri + bir günlük geçici TURN şifresi. YALNIZCA içeridekilere verilir.
func (t *turnSunucusu) iceSunuculari() any {
	ip, _ := t.adres()
	kullanici := fmt.Sprintf("%d:%s", time.Now().Add(turnSuresi).Unix(), rastgeleHex(6))
	adres := fmt.Sprintf("%s:%d", ip, t.port)
	return map[string]any{"iceServers": []any{
		map[string]any{"urls": []string{"stun:" + adres}},
		// UDP önce; UDP'nin kapalı olduğu ağlar (bazı okul/iş/otel ağları) için aynı portta TCP yedeği.
		map[string]any{"urls": []string{"turn:" + adres + "?transport=udp", "turn:" + adres + "?transport=tcp"}, "username": kullanici, "credential": t.sifre(kullanici)},
	}}
}

func (t *turnSunucusu) sifre(kullanici string) string {
	h := hmac.New(sha1.New, t.sir)
	io.WriteString(h, kullanici)
	return base64.StdEncoding.EncodeToString(h.Sum(nil))
}

// dogrula: kullanıcı adı "<bitiş saniyesi>:<rastgele>". Süresi dolan şifreyle yeni aktarım alınmaz; süren
// aktarım (24 saatten uzun konuşma) ise tazelenmeye devam eder.
func (t *turnSunucusu) dogrula(ra *turn.RequestAttributes) (string, []byte, bool) {
	bitis, _, _ := strings.Cut(ra.Username, ":")
	sn, err := strconv.ParseInt(bitis, 10, 64)
	if err != nil || ra.Method == stun.MethodAllocate && sn < time.Now().Unix() {
		return "", nil, false
	}
	return ra.Username, turn.GenerateAuthKey(ra.Username, ra.Realm, t.sifre(ra.Username)), true
}

func (t *turnSunucusu) kotaVar(kullanici string) bool {
	t.mu.Lock()
	defer t.mu.Unlock()
	return len(t.aktarimlar) < toplamAktarim && t.sayi[kullanici] < kullaniciAktarimi
}

func ipv4(ip net.IP) netip.Addr {
	a, _ := netip.AddrFromSlice(ip)
	return a.Unmap()
}

func (t *turnSunucusu) kendiAdresi(ip netip.Addr) bool {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.kendi[ip]
}

// izin: aktarımın karşı ucu olabilecek adresler. Sunucunun kendi adresine yalnızca oradaki başka bir
// aktarıma ulaşmak için izin verilir (aktarim.WriteTo).
func (t *turnSunucusu) izin(_ net.Addr, hedef net.IP) bool {
	ip := ipv4(hedef)
	if t.kendiAdresi(ip) {
		return true
	}
	for _, y := range turnYasak {
		if y.Contains(ip) {
			return false
		}
	}
	return ip.Is4()
}

// ---------------------------------------------------------------- aktarım

// aktarim: bir istemciye ayrılan UDP kapısı. Tarayıcılara dış IP'yle duyurulur. İki taraf da TURN
// kullanıyorsa biri ötekinin aktarımına, yani sunucunun kendi dış IP'sine gönderir; bulut sunucusu kendi dış
// IP'sine ulaşamayabildiği için (NAT) bu paketler makinenin içinden geçirilir ve geldiği yer yine dış IP
// olarak gösterilir. Aynı denetim, aktarımın sunucudaki başka bir hizmete ulaşmasını da engeller.
type aktarim struct {
	*net.UDPConn
	t            *turnSunucusu
	kullanici    string
	ilan         net.UDPAddr // istemciye söylenen adres
	bag          net.IP      // bağlandığı yerel adres (nil: hepsi)
	gelen, giden hizSiniri
	kapandi      sync.Once
}

var errYalnizcaUDP = errors.New("yalnızca IPv4 UDP aktarımı var")

func (t *turnSunucusu) Validate() error { return nil }

func (t *turnSunucusu) AllocateListener(turn.AllocateListenerConfig) (net.Listener, net.Addr, error) {
	return nil, nil, errYalnizcaUDP
}

func (t *turnSunucusu) AllocateConn(turn.AllocateConnConfig) (net.Conn, error) {
	return nil, errYalnizcaUDP
}

func (t *turnSunucusu) AllocatePacketConn(istek turn.AllocateListenerConfig) (net.PacketConn, net.Addr, error) {
	if istek.Network != "udp4" {
		return nil, nil, errYalnizcaUDP
	}
	disIP, _ := t.adres()
	// Dış IP makinenin kendi kartındaysa oradan gönderilir: birden çok adresi olan makinede karşı taraf
	// duyurulandan başka bir adres görmesin.
	bag := net.IP(disIP.AsSlice())
	if s, err := net.ListenUDP("udp4", &net.UDPAddr{IP: bag}); err != nil {
		bag = nil
	} else {
		s.Close()
	}
	var err error
	for range 50 {
		port := istek.RequestedPort
		if port == 0 {
			port = t.portlar[0] + mrand.IntN(t.portlar[1]-t.portlar[0]+1)
		}
		var s *net.UDPConn
		if s, err = net.ListenUDP("udp4", &net.UDPAddr{IP: bag, Port: port}); err != nil {
			if istek.RequestedPort != 0 {
				break
			}
			continue
		}
		a := &aktarim{UDPConn: s, t: t, kullanici: istek.UserID, ilan: net.UDPAddr{IP: disIP.AsSlice(), Port: port}, bag: bag}
		t.mu.Lock()
		t.aktarimlar[port] = a
		t.sayi[a.kullanici]++
		t.mu.Unlock()
		ilan := a.ilan
		return a, &ilan, nil
	}
	return nil, nil, err
}

func (a *aktarim) Close() error {
	a.kapandi.Do(func() {
		a.t.mu.Lock()
		defer a.t.mu.Unlock()
		if a.t.aktarimlar[a.ilan.Port] == a {
			delete(a.t.aktarimlar, a.ilan.Port)
		}
		if a.t.sayi[a.kullanici]--; a.t.sayi[a.kullanici] <= 0 {
			delete(a.t.sayi, a.kullanici)
		}
	})
	return a.UDPConn.Close()
}

func (t *turnSunucusu) aktarimBul(port int) *aktarim {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.aktarimlar[port]
}

func (a *aktarim) WriteTo(p []byte, hedef net.Addr) (int, error) {
	u, ok := hedef.(*net.UDPAddr)
	if !ok || !a.giden.gecer(len(p)) {
		return len(p), nil // düşen paket: UDP'de kayıp gibi görünür
	}
	if a.t.kendiAdresi(ipv4(u.IP)) {
		diger := a.t.aktarimBul(u.Port)
		if diger == nil {
			return len(p), nil
		}
		u = &net.UDPAddr{IP: diger.bag, Port: u.Port}
		if u.IP == nil {
			u.IP = net.IPv4(127, 0, 0, 1)
		}
	}
	return a.UDPConn.WriteToUDP(p, u)
}

func (a *aktarim) ReadFrom(p []byte) (int, net.Addr, error) {
	for {
		n, u, err := a.UDPConn.ReadFromUDP(p)
		if err != nil {
			return n, nil, err
		}
		if !a.gelen.gecer(n) {
			continue
		}
		if u.IP.IsLoopback() || a.t.kendiAdresi(ipv4(u.IP)) {
			diger := a.t.aktarimBul(u.Port)
			if diger == nil {
				continue
			}
			ilan := diger.ilan
			u = &ilan
		}
		return n, u, nil
	}
}

// hizSiniri: saniyede aktarimHizi bayt; bir saniyelik birikebilir.
type hizSiniri struct {
	mu    sync.Mutex
	dolu  float64 // son bir saniyede geçen bayt
	zaman time.Time
}

func (h *hizSiniri) gecer(bayt int) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	simdi := time.Now()
	h.dolu = max(0, h.dolu-simdi.Sub(h.zaman).Seconds()*aktarimHizi)
	h.zaman = simdi
	if h.dolu+float64(bayt) > aktarimHizi {
		return false
	}
	h.dolu += float64(bayt)
	return true
}

// ---------------------------------------------------------------- dinleyiciler
// pion ilk hatada dinlemeyi bırakır: geçici bir hata (dosya tanıtıcısı kalmadı…) TURN'ü sessizce
// kapatmasın diye yalnızca kapatılınca hata dönerler.

type udpDinleyici struct{ *net.UDPConn }

func (d udpDinleyici) ReadFrom(p []byte) (int, net.Addr, error) {
	for {
		n, a, err := d.UDPConn.ReadFrom(p)
		if err == nil || errors.Is(err, net.ErrClosed) {
			return n, a, err
		}
		time.Sleep(10 * time.Millisecond)
	}
}

type tcpDinleyici struct {
	net.Listener
	mu     sync.Mutex
	toplam int
	sayi   map[string]int // IP → açık bağlantı
}

func (d *tcpDinleyici) Accept() (net.Conn, error) {
	for {
		c, err := d.Listener.Accept()
		if errors.Is(err, net.ErrClosed) {
			return nil, err
		}
		if err != nil {
			time.Sleep(50 * time.Millisecond)
			continue
		}
		ip, _, _ := net.SplitHostPort(c.RemoteAddr().String())
		d.mu.Lock()
		dolu := d.toplam >= enCokTcp || d.sayi[ip] >= enCokTcpIP
		if !dolu {
			d.toplam++
			d.sayi[ip]++
		}
		d.mu.Unlock()
		if dolu {
			c.Close()
			continue
		}
		return &tcpBaglantisi{Conn: c, sure: tcpIlkSure, birak: sync.OnceFunc(func() {
			d.mu.Lock()
			defer d.mu.Unlock()
			d.toplam--
			if d.sayi[ip]--; d.sayi[ip] <= 0 {
				delete(d.sayi, ip)
			}
		})}, nil
	}
}

// tcpBaglantisi: sessiz kalan ya da okumayan karşı taraf sonsuza dek açık durmaz.
type tcpBaglantisi struct {
	net.Conn
	sure  time.Duration
	birak func()
}

func (c *tcpBaglantisi) Read(p []byte) (int, error) {
	c.SetReadDeadline(time.Now().Add(c.sure))
	n, err := c.Conn.Read(p)
	if n > 0 {
		c.sure = tcpSessizlik
	}
	return n, err
}

func (c *tcpBaglantisi) Write(p []byte) (int, error) {
	c.SetWriteDeadline(time.Now().Add(tcpYazmaSuresi))
	n, err := c.Conn.Write(p)
	if err != nil {
		c.Conn.Close() // yarım yazılmış ileti akışı bozar
	}
	return n, err
}

func (c *tcpBaglantisi) Close() error {
	c.birak()
	return c.Conn.Close()
}
