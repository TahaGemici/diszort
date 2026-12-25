package main

import (
	"encoding/json"
	"fmt"
	"regexp"
	"slices"
	"strings"
	"syscall"
	"time"
)

// Yazılı kanallar, dosya paylaşımı, kanal işlemleri.

const (
	gecmisSayfasi = 50
	enUzunMesaj   = 2000
	enCokKanal    = 40
	enCokSunulan  = 500 // bir bağlantının aynı anda sunabileceği dosya
)

type kanal struct {
	ID  string `json:"id"`
	Ad  string `json:"ad"`
	Tur string `json:"tur"` // yazi | ses
}

// Yeni grubun kanalları; içeridekiler ekleyip silebilir.
var varsayilanKanallar = []kanal{
	{"genel", "genel", "yazi"},
	{"muhabbet", "muhabbet", "yazi"},
	{"sesli-sohbet", "Sesli Sohbet", "ses"},
	{"muzik", "Müzik", "ses"},
	{"oyun", "Oyun", "ses"},
}

func (g *grup) kanalVar(id, tur string) bool {
	return slices.ContainsFunc(g.kanallar, func(k kanal) bool { return k.ID == id && k.Tur == tur })
}

func yaziGonder(b *baglanti, m ileti) {
	// Sıradaki ilk mesaj kaydedilmedi: istemci onu "gönderilemedi" diye işaretler.
	red := func(neden string) { b.hataKodlu("yazi-red", neden) }
	k := m.metin("kanal")
	if !b.g.kanalVar(k, "yazi") {
		red("Bilinmeyen kanal.")
		return
	}
	// Kontrol karakterleri (satır sonu ve sekme hariç) metne karışmasın.
	metin := strings.TrimSpace(strings.Map(func(r rune) rune {
		if r < ' ' && r != '\n' && r != '\t' || r == 0x7f {
			return -1
		}
		return r
	}, m.metin("metin")))
	if metin == "" {
		return
	}
	if !b.hiz("yazi", 10*time.Second, 12) {
		red("Çok hızlı yazıyorsun; birkaç saniye bekle.")
		return
	}
	ms, err := b.g.db.mesajEkle(k, b.ad, kes(metin, enUzunMesaj))
	if err != nil {
		b.g.logla("mesaj yazılamadı: %v", err)
		red("Mesaj kaydedilemedi; tekrar dene.")
		return
	}
	b.g.herkes(o{"type": "yazi", "kanal": k, "mesaj": ms}, nil)
}

func gecmisGonder(b *baglanti, m ileti) {
	k := m.metin("kanal")
	if !b.g.kanalVar(k, "yazi") {
		b.hata("Bilinmeyen kanal.")
		return
	}
	once, _ := m.tamSayi("once")
	mesajlar, ilk, err := b.g.db.mesajlar(k, once, gecmisSayfasi)
	if err != nil {
		b.g.logla("geçmiş okunamadı: %v", err)
		b.hata("Sohbet geçmişi okunamadı.")
		return
	}
	b.gonder(o{"type": "gecmis", "kanal": k, "once": once, "mesajlar": mesajlar, "bitti": len(mesajlar) == 0 || mesajlar[0].ID <= ilk, "ilk": ilk})
}

func yaziyor(b *baglanti, m ileti) {
	if k := m.metin("kanal"); b.g.kanalVar(k, "yazi") {
		b.g.herkes(o{"type": "yaziyor", "kanal": k, "ad": b.ad}, b)
	}
}

// ---------------------------------------------------------------- dosyalar (P2P)
//
// Dosyanın kendisi sunucuya gelmez: sohbete yalnızca kaydı (ad, boyut, tür) yazılır; dosyayı isteyen,
// paylaşanın cihazıyla doğrudan (WebRTC veri kanalı) bağlantı kurar. Sunucu (1) kimin hangi dosyayı şu an
// sunduğunu herkese duyurur, (2) iki cihazın tanışma mesajlarını (dosya-sinyal) iletir. Boyut sınırı yoktur.

var dosyaKimligi = regexp.MustCompile(`^[a-f0-9]{24}$`)

func (g *grup) sunulanlar() []string {
	liste := []string{}
	for _, b := range g.icerde {
		for id := range b.sunulan {
			liste = append(liste, id)
		}
	}
	slices.Sort(liste)
	return slices.Compact(liste)
}

func (g *grup) sunulanlariYayinla() {
	g.herkes(o{"type": "dosya-durum", "sunulan": g.sunulanlar()}, nil)
}

// sunulanDegisti: herkese duyur (art arda değişiklikler tek yayında birleşir).
func (g *grup) sunulanDegisti() {
	if g.sunulanBekliyor {
		return
	}
	g.sunulanBekliyor = true
	time.AfterFunc(30*time.Millisecond, func() {
		g.s.kilit.Lock()
		defer g.s.kilit.Unlock()
		g.sunulanBekliyor = false
		g.sunulanlariYayinla()
	})
}

// dosyalarSilindi: mesajı silinen dosyalar artık sunulmaz.
func (g *grup) dosyalarSilindi(idler []string) {
	degisti := false
	for _, b := range g.icerde {
		for _, id := range idler {
			if b.sunulan[id] {
				delete(b.sunulan, id)
				degisti = true
			}
		}
	}
	if degisti {
		g.sunulanDegisti()
	}
}

func dosyaPaylas(b *baglanti, m ileti) {
	id := kes(m.metin("id"), 24)
	red := func(neden string) {
		b.gonder(o{"type": "hata", "message": neden, "kod": "dosya-red", "id": id})
	}
	if !dosyaKimligi.MatchString(id) {
		red("Dosya kimliği geçersiz.")
		return
	}
	k := m.metin("kanal")
	if !b.g.kanalVar(k, "yazi") {
		red("Bilinmeyen kanal.")
		return
	}
	boyut, olur := m.tamSayi("boyut")
	if !olur || boyut == 0 {
		red("Boş dosya paylaşılamaz.")
		return
	}
	if !b.hiz("dosya", 10*time.Second, 20) {
		red("Çok hızlı dosya paylaşıyorsun; birkaç saniye bekle.")
		return
	}
	d := &dosya{ID: id, Ad: guvenliAd(m.metin("ad")), Boyut: boyut}
	d.Tur = dosyaTuru(d.Ad, m.metin("tur"))
	ms, err := b.g.db.dosyaMesajiEkle(k, b.ad, d)
	if err != nil {
		b.g.logla("dosya kaydedilemedi: %v", err)
		red("Dosya paylaşılamadı; tekrar dene.")
		return
	}
	if len(b.sunulan) < enCokSunulan {
		b.sunulan[id] = true
	}
	b.g.sunulanlariYayinla() // iletisinden önce: yeni dosya "çevrimdışı" sanılmasın, hemen indirilebilsin
	b.g.herkes(o{"type": "yazi", "kanal": k, "mesaj": ms}, nil)
}

// dosyaSun: istemci şu an sunduğu dosyaları bildirir (yeniden bağlanınca, paylaşımı durdurunca). Yalnızca
// kendi paylaştığı ve mesajı hâlâ duran dosyalar kabul edilir.
func dosyaSun(b *baglanti, m ileti) {
	var gelen []string
	json.Unmarshal(m["idler"], &gelen)
	istenen := []string{}
	for _, id := range gelen {
		if dosyaKimligi.MatchString(id) && !slices.Contains(istenen, id) {
			istenen = append(istenen, id)
		}
	}
	// Sınırı aşanların en yenileri; sorulmayanlar "geçersiz" sayılmaz (istemci onları silinmiş sanıp bırakırdı).
	istenen = istenen[max(0, len(istenen)-enCokSunulan):]
	gecerli, err := b.g.db.sahipDosyalari(b.ad, istenen)
	if err != nil {
		panic(err)
	}
	b.sunulan = map[string]bool{}
	for _, id := range gecerli {
		b.sunulan[id] = true
	}
	// Sayılmayanlar ayrıca söylenir: istemci, bu yanıt yoldayken paylaştığı (burada sorulmamış) dosyayı
	// "geçersiz" sanıp bırakmasın.
	red := slices.DeleteFunc(istenen, func(id string) bool { return b.sunulan[id] })
	b.gonder(o{"type": "dosya-sun", "idler": gecerli, "red": red})
	b.g.sunulanDegisti()
}

// dosyaSinyal: iki cihazın P2P dosya bağlantısı için tanışma mesajları (teklif/yanıt/aday/kapat). Sesli
// kanaldan bağımsızdır: gruptaki herhangi iki çevrimiçi kişi arasında. Hedef yoksa gönderene hemen söylenir.
func dosyaSinyal(b *baglanti, m ileti) {
	var veri ileti
	if json.Unmarshal(m["veri"], &veri) != nil || veri == nil || !b.hiz("sinyal", 10*time.Second, 600) {
		return
	}
	hedefAd := m.metin("to")
	hedef := b.g.icerde[hedefAd]
	if hedef == nil || hedef == b {
		b.gonder(o{"type": "dosya-sinyal", "from": kes(hedefAd, enUzunAd), "veri": o{"tur": "ulasilamadi", "bag": kes(veri.metin("bag"), 40)}})
		return
	}
	hedef.gonder(o{"type": "dosya-sinyal", "from": b.ad, "veri": m["veri"]})
}

// ---------------------------------------------------------------- veritabanı bilgisi ve sohbet temizliği

// bosAlan: diskte boş yer (bayt); okunamazsa nil.
func bosAlan(klasor string) *int64 {
	var s syscall.Statfs_t
	if syscall.Statfs(klasor, &s) != nil {
		return nil
	}
	n := int64(s.Bavail) * s.Bsize
	return &n
}

func sunucuBilgisi(b *baglanti, _ ileti) {
	ms, d, err := b.g.db.sayilar()
	if err != nil {
		panic(err)
	}
	b.gonder(o{"type": "sunucu-bilgi", "veritabani": b.g.db.boyut(), "mesaj": ms, "dosya": d, "bosAlan": bosAlan(b.g.klasor), "surum": surum})
}

func sohbetTemizle(b *baglanti, m ileti) {
	k := m.metin("kanal")
	if k != "" && !b.g.kanalVar(k, "yazi") {
		b.hata("Bilinmeyen kanal.")
		return
	}
	// Bir haftadan eskiler zaten kendiliğinden silinir: hepsi ya da bir günden eskiler.
	gun, olur := m.tamSayi("gun")
	if !olur || gun > 1 {
		b.hata("Geçersiz süre (0: hepsi, 1: bir günden eskiler).")
		return
	}
	var once int64
	if gun == 1 {
		once = time.Now().Add(-24 * time.Hour).UnixMilli()
	}
	onceki := b.g.db.boyut()
	silinen, err := b.g.temizle(k, once, b.ad)
	if err != nil {
		b.g.logla("temizlenemedi: %v", err)
		b.hata("Sohbet temizlenemedi; tekrar dene.")
		return
	}
	b.g.logla("%s sohbeti temizledi (kanal %q, gün %d): %d mesaj; veritabanı %d → %d KB", b.ad, k, gun, silinen, onceki>>10, b.g.db.boyut()>>10)
	sunucuBilgisi(b, m)
}

// ---------------------------------------------------------------- kanal ekleme / silme (gruptaki herkes yapabilir)

func (b *baglanti) kanalHizi() bool {
	if b.hiz("kanal", time.Minute, 10) {
		return true
	}
	b.hata("Çok sık kanal işlemi; biraz bekle.")
	return false
}

func kanalEkle(b *baglanti, m ileti) {
	g := b.g
	k := kanal{Ad: sadeMetin(m.metin("ad"), 24), Tur: m.metin("tur")}
	switch {
	case k.Tur != "yazi" && k.Tur != "ses":
		b.hata("Kanal türü yazılı (yazi) ya da sesli (ses) olmalı.")
		return
	case k.Ad == "":
		b.hata("Kanal adı gerekli.")
		return
	case len(g.kanallar) >= enCokKanal:
		b.hata(fmt.Sprintf("En fazla %d kanal olabilir.", enCokKanal))
		return
	case slices.ContainsFunc(g.kanallar, func(x kanal) bool { return x.Tur == k.Tur && kucuk(x.Ad) == kucuk(k.Ad) }):
		b.hata("Bu adda bir kanal zaten var.")
		return
	case !b.kanalHizi():
		return
	}
	temel := kanalKimligi(k.Ad)
	k.ID = temel
	for i := 2; g.kanalVar(k.ID, "yazi") || g.kanalVar(k.ID, "ses"); i++ {
		k.ID = fmt.Sprintf("%s-%d", temel, i)
	}
	if err := g.db.kanalEkle(k); err != nil {
		g.logla("kanal eklenemedi: %v", err)
		b.hata("Kanal eklenemedi; tekrar dene.")
		return
	}
	g.kanallar = append(g.kanallar, k)
	g.logla("%s kanal ekledi: %s %q", b.ad, k.Tur, k.Ad)
	g.durumYayinla()
}

func kanalSil(b *baglanti, m ileti) {
	g, id := b.g, m.metin("kanal")
	n := slices.IndexFunc(g.kanallar, func(k kanal) bool { return k.ID == id })
	if n < 0 {
		b.hata("Kanal bulunamadı.")
		return
	}
	k, ayniTur := g.kanallar[n], 0
	for _, x := range g.kanallar {
		if x.Tur == k.Tur {
			ayniTur++
		}
	}
	if ayniTur <= 1 {
		b.hata(fmt.Sprintf("Son %s kanal silinemez.", map[string]string{"yazi": "yazılı", "ses": "sesli"}[k.Tur]))
		return
	}
	if !b.kanalHizi() {
		return
	}
	dosyalar, err := g.db.kanalSil(id)
	if err != nil {
		g.logla("kanal silinemedi: %v", err)
		b.hata("Kanal silinemedi; tekrar dene.")
		return
	}
	g.kanallar = slices.Delete(g.kanallar, n, n+1)
	g.dosyalarSilindi(dosyalar)
	g.kanaliBosalt(id)
	g.logla("%s kanal sildi: %s %q", b.ad, k.Tur, k.Ad)
	g.durumYayinla()
}
