package main

import (
	"encoding/json"
	"fmt"
	"regexp"
	"slices"
	"time"
)

// Sesli kanallar: sunucu yalnızca kimin hangi kanalda olduğunu tutar ve WebRTC tanışma mesajlarını iletir;
// ses ve görüntü kişiler arasında P2P akar.

// koltuk: sesli kanaldaki kişi. Bağlantısı kopunca yeri sesAski boyunca askıda bekler (b, kopan bağlantı
// olarak kalır); bu sürede dönüp kanala devam eden aynı yere oturur.
type koltuk struct {
	kanal, ad string
	b         *baglanti
	aski      *time.Timer // doluysa askıda
	yayin     *yayin
}

// yayin: ekran paylaşımı, ekranlı ya da ekransız (yalnızca ses). Sunucu yalnızca kimin paylaştığını ve
// neyin gittiğini duyurur.
type yayin struct {
	Goruntu bool `json:"goruntu"`
	Ses     bool `json:"ses"`
}

func (k *koltuk) askiyiKaldir() {
	if k.aski != nil {
		k.aski.Stop()
		k.aski = nil
	}
}

func (g *grup) koltukBul(ad string) *koltuk {
	for _, k := range g.koltuklar {
		if k.ad == ad {
			return k
		}
	}
	return nil
}

// askidaki: bu adın askıdaki yeri (varsa).
func (g *grup) askidaki(ad string) *koltuk {
	if k := g.koltukBul(ad); k != nil && k.aski != nil {
		return k
	}
	return nil
}

func (g *grup) kanaldakiler(kanal string) (liste []*koltuk) {
	for _, k := range g.koltuklar {
		if k.kanal == kanal {
			liste = append(liste, k)
		}
	}
	return
}

func (g *grup) kanalHerkes(kanal string, ileti any, haric *baglanti) {
	veri := jsonYaz(ileti)
	for _, k := range g.kanaldakiler(kanal) {
		if k.b != haric && k.aski == nil {
			k.b.yaz(veri)
		}
	}
}

type kisiDurumu struct {
	Ad     string `json:"ad"`
	Sessiz bool   `json:"sessiz"`
	Sagir  bool   `json:"sagir"`
	Askida bool   `json:"askida,omitempty"` // bağlantısı koptu, geri dönmesi bekleniyor
	Yayin  *yayin `json:"yayin,omitempty"`
}

type kanalDurumu struct {
	kanal
	Kisiler *[]kisiDurumu `json:"kisiler,omitempty"` // yalnızca sesli kanalda
}

func (g *grup) kanalDurumu() []kanalDurumu {
	liste := []kanalDurumu{}
	for _, k := range g.kanallar {
		d := kanalDurumu{kanal: k}
		if k.Tur == "ses" {
			kisiler := []kisiDurumu{}
			for _, x := range g.kanaldakiler(k.ID) {
				kisiler = append(kisiler, kisiDurumu{x.ad, x.b.sessiz, x.b.sagir, x.aski != nil, x.yayin})
			}
			d.Kisiler = &kisiler
		}
		liste = append(liste, d)
	}
	return liste
}

// koltukBirak: sesli kanaldan kalıcı olarak çıkar (kendi isteğiyle, kanal değiştirince ya da askı süresi
// dolunca).
func (g *grup) koltukBirak(k *koltuk) {
	k.askiyiKaldir()
	if k.b.koltuk == k {
		k.b.koltuk = nil
	}
	g.koltuklar = slices.DeleteFunc(g.koltuklar, func(x *koltuk) bool { return x == k })
	g.kanalHerkes(k.kanal, o{"type": "ses-kisi-cikti", "kanal": k.kanal, "ad": k.ad}, nil)
	g.s.sesteDegisti()
}

func (g *grup) sesCikar(b *baglanti) {
	if k := b.koltuk; k != nil {
		g.koltukBirak(k)
		g.logla("[ses] %s: %s çıktı", k.kanal, k.ad)
	}
}

// askiyaAl: bağlantısı kopan kişinin sesli kanal yeri hemen boşaltılmaz. Kişi bu sürede geri bağlanıp
// {type:'ses-gir', devam:true} derse yerine oturur (sesGir).
func (g *grup) askiyaAl(b *baglanti) {
	sure := g.s.a.sesAski
	if sure == 0 {
		g.sesCikar(b)
		return
	}
	// Giriş freni dönenleri sırayla alır: herkes birden koptuysa (ör. vekil yeniden başladı) sonuncuya da yetsin.
	sure = max(sure, time.Duration(len(g.koltuklar)+1)*g.s.a.girisAralik)
	k := b.koltuk
	b.koltuk = nil
	k.aski = time.AfterFunc(sure, func() {
		g.s.kilit.Lock()
		defer g.s.kilit.Unlock()
		if k.aski != nil && !g.kapali {
			g.koltukBirak(k)
			g.logla("[ses] %s: %s geri dönmedi, çıkarıldı", k.kanal, k.ad)
			g.durumYayinla()
		}
	})
	g.logla("[ses] %s: %s bağlantısı koptu, %v askıda", k.kanal, k.ad, sure)
}

// sesGir: devam:true → istemcinin eşlerle WebRTC bağlantıları ayakta (sunucuya bağlantısı koptu ve geri
// geldi, ya da sunucu yeniden başladı); bu bayrak diğerlerine de iletilir ki onlar da bağlantıyı yeniden
// kurmak yerine sürdürsün. Askıda bir yeri varsa ona oturur.
func sesGir(b *baglanti, m ileti) {
	g, id, devam := b.g, m.metin("kanal"), m.evet("devam")
	if !g.kanalVar(id, "ses") {
		b.hataKodlu("ses-kanal-yok", "Bilinmeyen sesli kanal.")
		return
	}
	digerleri := []string{}
	for _, k := range g.kanaldakiler(id) {
		if k.ad != b.ad {
			digerleri = append(digerleri, k.ad)
		}
	}
	girdi := func(devam bool) {
		b.gonder(o{"type": "ses-girdi", "kanal": id, "kisiler": digerleri, "ice": g.s.turn.iceSunuculari(), "devam": devam})
	}
	k := g.koltukBul(b.ad)
	if k != nil && k.aski == nil && k.kanal == id {
		girdi(true) // zaten orada
		return
	}
	if k != nil && k.aski != nil && k.kanal == id && devam {
		k.askiyiKaldir()
		k.b, k.yayin = b, nil
	} else {
		// Doluluk, bulunduğu kanaldan çıkarılmadan önce denetlenir: yenisine giremeyen eskisinde kalır.
		if len(digerleri) >= g.s.a.maxKisi {
			b.hataKodlu("ses-dolu", fmt.Sprintf("Sesli kanal dolu (en fazla %d kişi).", g.s.a.maxKisi))
			return
		}
		if k != nil {
			g.koltukBirak(k)
		}
		k = &koltuk{kanal: id, ad: b.ad, b: b}
		g.koltuklar = append(g.koltuklar, k)
		g.s.sesteDegisti()
	}
	b.koltuk = k
	b.sessiz, b.sagir = m.evet("sessiz"), m.evet("sagir")
	k.yayin = yayinOku(m) // yeniden bağlanan kişinin süren ekran paylaşımı da geri gelir
	g.logla("[ses] %s: %s girdi (%d/%d)", id, b.ad, len(digerleri)+1, g.s.a.maxKisi)
	girdi(devam)
	g.kanalHerkes(id, o{"type": "ses-kisi-girdi", "kanal": id, "ad": b.ad, "devam": devam}, b)
	g.durumYayinla()
}

func sesCik(b *baglanti, _ ileti) {
	g := b.g
	g.sesCikar(b)
	// Bağlantısı kopukken ayrılanın yeri hâlâ askıdadır: girişte kanala döneceğini söylemiş, yanıtı
	// gelmeden vazgeçmiştir. Diğerleri onu süre dolana kadar kanalda görmesin.
	if k := g.askidaki(b.ad); k != nil {
		g.koltukBirak(k)
		g.logla("[ses] %s: %s geri dönmeden ayrıldı", k.kanal, k.ad)
	}
	g.durumYayinla()
}

// kanaliBosalt: silinen sesli kanaldakiler çıkar (askıdakiler dahil). İstemciler silindiğini kanal listesinden
// anlar.
func (g *grup) kanaliBosalt(id string) {
	for _, k := range g.kanaldakiler(id) {
		k.askiyiKaldir()
		k.b.koltuk = nil
	}
	g.koltuklar = slices.DeleteFunc(g.koltuklar, func(k *koltuk) bool { return k.kanal == id })
	g.s.sesteDegisti()
}

func sessizlik(b *baglanti, m ileti) {
	b.sessiz, b.sagir = m.evet("sessiz"), m.evet("sagir")
	b.g.durumYayinla()
}

func yayinOku(m ileti) *yayin {
	var y ileti
	json.Unmarshal(m["yayin"], &y)
	if yeni := (yayin{y.evet("goruntu"), y.evet("ses")}); yeni != (yayin{}) {
		return &yeni
	}
	return nil
}

func yayinDurumu(b *baglanti, m ileti) {
	k := b.koltuk
	if k == nil {
		return
	}
	yeni := yayinOku(m)
	if yeni == nil && k.yayin == nil || yeni != nil && k.yayin != nil && *yeni == *k.yayin {
		return
	}
	k.yayin = yeni
	b.g.durumYayinla()
}

// ---------------------------------------------------------------- WebRTC tanışması

var oturumKalibi = regexp.MustCompile(`^[A-Za-z0-9_-]{1,40}$`)

// eseIlet: aynı sesli kanaldaki kişiye. oturum: eş bağlantısının kimliği (teklif eden üretir); alıcı eski
// bir bağlantıya ait aday/yanıtları bununla ayırır.
func eseIlet(b *baglanti, m ileti) {
	hedef := b.g.alici(m)
	if hedef == nil || hedef == b || hedef.koltuk == nil || b.koltuk == nil || hedef.koltuk.kanal != b.koltuk.kanal {
		return
	}
	tur := m.metin("type")
	giden := o{"type": tur, "from": b.ad}
	if ot := m.metin("oturum"); oturumKalibi.MatchString(ot) {
		giden["oturum"] = ot
	}
	switch tur {
	case "sdp", "ice":
		giden[tur] = m[tur]
	case "izle":
		giden["izle"] = m.evet("izle")
	case "yenile":
		for _, alan := range []string{"tam", "teklif"} {
			if string(m[alan]) == "true" {
				giden[alan] = true
			}
		}
	}
	hedef.gonder(giden)
}

func iceIste(b *baglanti, _ ileti) {
	b.gonder(o{"type": "ice-sunuculari", "ice": b.g.s.turn.iceSunuculari()})
}

// ---------------------------------------------------------------- ses teşhisi

// taniKaydet: istemcinin ses teşhisi: 10 saniyede bir (ve önemli olaylarda: arka plana geçiş/dönüş,
// bağlantı durumu, çalmayan ses…) gelir, YALNIZCA tani.log'a yazılır; kimseye dağıtılmaz. Bağlantı başına
// saniyede 1 satır; olaylar art arda gelirse 8 satıra kadar birikebilir (hepsi görünsün).
func taniKaydet(b *baglanti, m ileti) {
	if !b.g.s.a.tani || !b.hiz("tani", 8*time.Second, 8) || len(m["veri"]) == 0 {
		return
	}
	b.g.s.taniGunlugu.Printf("[%s] %s: %s", b.g.ad, b.ad, kes(string(m["veri"]), 6000))
}
