package main

import (
	"cmp"
	"encoding/json"
	"errors"
	"fmt"
	"mime"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/pion/webrtc/v4"
)

// P2P dosya paylaşımı (web: dosya.js). Dosyalar sunucuya yüklenmez: paylaşan tutar, sohbete yalnızca
// adı/boyutu yazılır; isteyen doğrudan bir WebRTC bağlantısı kurar (indiren teklif eder) ve dosya veri
// kanalından akar (aktarim.go). Paylaşılanlar ayar dosyasına yazılır: program yeniden açılınca da
// sunulmaya devam eder.

// enFazlaSunulan: sunucu bir bağlantının en yeni bu kadar dosyasını tutar.
const enFazlaSunulan = 500

// dosyaKaydi: sohbette görülen bir dosya.
type dosyaKaydi struct {
	DosyaBilgi
	sahip string
	no    int // /indir 3
}

type dosyaBagi struct {
	id, ad      string
	alici       bool // dosyayı isteyen biziz
	pc          *webrtc.PeerConnection
	adaylar     []webrtc.ICECandidateInit
	kapandi     bool
	sonKullanim time.Time
}

type dosyaDurumu struct {
	gorulenler    []*dosyaKaydi // numara sırasıyla
	sunulanlar    map[string]bool
	paylasimlarim map[string]*PaylasilanDosya
	yoldaki       map[string]map[string]any // sohbete düştüğü henüz görülmeyen paylaşımlar (ileti)
	baglar        map[string]*dosyaBagi
	indirmeler    map[string]*gelenAktarim
	gonderimler   map[*gidenAktarim]bool
}

func yeniDosyaDurumu() dosyaDurumu {
	return dosyaDurumu{
		sunulanlar:    map[string]bool{},
		paylasimlarim: map[string]*PaylasilanDosya{},
		yoldaki:       map[string]map[string]any{},
		baglar:        map[string]*dosyaBagi{},
		indirmeler:    map[string]*gelenAktarim{},
		gonderimler:   map[*gidenAktarim]bool{},
	}
}

// ---------------------------------------------------------------- sohbette görülenler

// dosyaGoruldu: ilk görülüşünde numara alır.
func (u *Uygulama) dosyaGoruldu(b DosyaBilgi, sahip string) *dosyaKaydi {
	d := &u.dosyalar
	if i := slices.IndexFunc(d.gorulenler, func(k *dosyaKaydi) bool { return k.ID == b.ID }); i >= 0 {
		d.gorulenler[i].sahip = sahip // bağlantım kopukken adını değiştirmiş olabilir
		return d.gorulenler[i]
	}
	k := &dosyaKaydi{DosyaBilgi: b, sahip: sahip, no: len(d.gorulenler) + 1}
	d.gorulenler = append(d.gorulenler, k)
	return k
}

func (u *Uygulama) dosyaSatiri(k *dosyaKaydi) string {
	d := &u.dosyalar
	durum := k.sahip + " çevrimdışı (açılınca indirilebilir)"
	switch {
	case d.paylasimlarim[k.ID] != nil:
		durum = "senin; sunuluyor"
	case d.indirmeler[k.ID] != nil:
		durum = "indiriliyor…"
	case d.sunulanlar[k.ID]:
		durum = fmt.Sprintf("/indir %d", k.no)
	case k.sahip == u.ben:
		durum = "senin; artık sunulmuyor"
	}
	return u.ui.Mavi(fmt.Sprintf("[%d] ", k.no)) + u.ui.Kalin(k.Ad) + u.ui.Soluk(" · "+boyutYaz(k.Boyut)+" · "+durum)
}

func (u *Uygulama) dosyaAdlari() (adlar []string) {
	for _, k := range u.dosyalar.gorulenler {
		adlar = append(adlar, k.Ad)
	}
	return adlar
}

// dosyaBul: numarasıyla ya da adıyla.
func (u *Uygulama) dosyaBul(ara string) (*dosyaKaydi, error) {
	ara = strings.TrimPrefix(strings.TrimSpace(ara), "#")
	i := adBul(u.dosyaAdlari(), ara)
	if no, err := strconv.Atoi(ara); err == nil {
		if i = no - 1; i < 0 || i >= len(u.dosyalar.gorulenler) {
			return nil, fmt.Errorf("%d numaralı dosya yok", no)
		}
	}
	if i < 0 {
		return nil, errors.New("böyle bir dosya görülmedi ya da birden çoğu uyuyor: numarasını yaz (sohbette, adının başında)")
	}
	return u.dosyalar.gorulenler[i], nil
}

// dosyayla: numarası ya da adı yazılan dosyayla yapılan iş.
func dosyayla(f func(*Uygulama, *dosyaKaydi)) func(*Uygulama, string) {
	return func(u *Uygulama, arg string) {
		if k, err := u.dosyaBul(arg); err != nil {
			u.durum(err.Error(), true)
		} else {
			f(u, k)
		}
	}
}

func boyutYaz(n int64) string {
	switch {
	case n < 1024:
		return fmt.Sprintf("%d B", n)
	case n < 1<<20:
		return fmt.Sprintf("%d KB", (n+512)/1024)
	case n < 1<<30:
		return strings.Replace(fmt.Sprintf("%.1f MB", float64(n)/(1<<20)), ".", ",", 1)
	}
	return strings.Replace(fmt.Sprintf("%.1f GB", float64(n)/(1<<30)), ".", ",", 1)
}

func (u *Uygulama) sunulanlarGeldi(idler []string) {
	u.dosyalar.sunulanlar = map[string]bool{}
	for _, id := range idler {
		u.dosyalar.sunulanlar[id] = true
	}
}

// ---------------------------------------------------------------- paylaşma

func (u *Uygulama) kDosya(arg string) {
	yollar := yollariAyir(arg)
	if len(yollar) == 0 {
		u.durum("Kullanım: /dosya <yol> [yol…] (Tab tamamlar; dosyayı terminale sürükleyebilirsin)", true)
		return
	}
	u.dosyalariPaylas(yollar)
}

func (u *Uygulama) dosyalariPaylas(yollar []string) {
	if u.aktifKanal == "" || !u.bagli {
		u.durum("Dosya paylaşmak için önce sunucuya bağlan ve bir yazılı kanal seç.", true)
		return
	}
	if len(yollar) > 20 {
		u.durum("Bir seferde en fazla 20 dosya paylaşılır.", true)
		yollar = yollar[:20]
	}
	adet := 0
	for _, yol := range yollar {
		yol = yolAc(yol)
		if mutlak, err := filepath.Abs(yol); err == nil {
			yol = mutlak
		}
		boyut, sorun := paylasilacakBoyut(yol)
		if sorun != "" {
			u.durum(yol+": "+sorun, true)
			continue
		}
		id, ad := rastgeleKimlik(24), filepath.Base(yol)
		tur, _, _ := strings.Cut(mime.TypeByExtension(strings.ToLower(filepath.Ext(ad))), ";")
		ileti := map[string]any{"type": "dosya-paylas", "kanal": u.aktifKanal, "id": id, "ad": ad, "boyut": boyut, "tur": tur}
		u.dosyalar.paylasimlarim[id] = &PaylasilanDosya{ID: id, Yol: yol, Ad: ad, Boyut: boyut, Zaman: time.Now().UnixMilli()}
		u.dosyalar.yoldaki[id] = ileti
		u.gonder(ileti)
		adet++
	}
	if adet > 0 {
		u.paylasimlariKaydet()
		u.durum(fmt.Sprintf("%d dosya paylaşıldı; program açık kaldıkça (sonraki açılışlarda da) indirilebilir. Sunmayı bırakmak: /bırak <no>", adet), false)
	}
}

func paylasilacakBoyut(yol string) (boyut int64, sorun string) {
	b, err := os.Stat(yol)
	switch {
	case err != nil:
		return 0, "bulunamadı."
	case !b.Mode().IsRegular():
		return 0, "düz bir dosya değil (klasör paylaşılamaz)."
	case b.Size() == 0:
		return 0, "boş dosya paylaşılamaz."
	}
	f, err := os.Open(yol)
	if err != nil {
		return 0, "okunamıyor."
	}
	f.Close()
	return b.Size(), ""
}

// paylasimlariYukle: ayar dosyasında, girilen gruptaki paylaşımlar (dosya hâlâ yerindeyse ve boyutu aynıysa).
func (u *Uygulama) paylasimlariYukle() {
	for _, p := range u.grupAyari().Paylasilanlar {
		if b, err := os.Stat(p.Yol); err == nil && b.Mode().IsRegular() && b.Size() == p.Boyut {
			u.dosyalar.paylasimlarim[p.ID] = &p
		}
	}
	u.grupAyari().Paylasilanlar = u.paylasimListesi()
}

func (u *Uygulama) paylasimlariKaydet() {
	u.grupAyari().Paylasilanlar = u.paylasimListesi()
	u.ayarKaydet()
}

// paylasimListesi: eskiden yeniye.
func (u *Uygulama) paylasimListesi() (liste []PaylasilanDosya) {
	for _, p := range u.dosyalar.paylasimlarim {
		liste = append(liste, *p)
	}
	slices.SortFunc(liste, func(a, b PaylasilanDosya) int {
		return cmp.Or(cmp.Compare(a.Zaman, b.Zaman), cmp.Compare(a.Ad, b.Ad), cmp.Compare(a.ID, b.ID))
	})
	return liste
}

// paylasimlariBildir: sunduğum dosyaları sunucuya söyle: en yeni enFazlaSunulan tanesi, yenisi sonda.
// Binlercesi tek iletiye sığmazdı (sunucu bağlantıyı kapatır, durmadan yeniden bağlanılırdı).
func (u *Uygulama) paylasimlariBildir() {
	liste := u.paylasimListesi()
	idler := []string{}
	for _, p := range liste[max(0, len(liste)-enFazlaSunulan):] {
		idler = append(idler, p.ID)
	}
	u.gonder(map[string]any{"type": "dosya-sun", "idler": idler})
}

// paylasimlarOnaylandi: sunucu yalnızca hâlâ sohbette duran ve benim paylaştığım dosyaları kabul eder; geri
// çevirdikleri (red) bırakılır. Yalnızca onlar: bu yanıt yoldayken paylaşılan dosya sorulanlar arasında
// yoktu. Bağlantı koptuğu için sunucuya hiç ulaşmamış paylaşım yeniden gönderilir.
func (u *Uygulama) paylasimlarOnaylandi(idler, red []string) {
	d := &u.dosyalar
	for _, id := range idler {
		delete(d.yoldaki, id) // sohbette: yankısı bağlantı kopunca görülmemiş olabilir
	}
	for _, id := range red {
		if ileti := d.yoldaki[id]; ileti != nil && u.kanalBilgi(ileti["kanal"].(string)) != nil {
			u.gonder(ileti)
		} else {
			u.paylasimiSil(id)
		}
	}
}

// paylasimiSil: dosya artık sunulmaz (sunucuya söylenmez).
func (u *Uygulama) paylasimiSil(id string) {
	d := &u.dosyalar
	delete(d.yoldaki, id)
	if d.paylasimlarim[id] == nil {
		return
	}
	delete(d.paylasimlarim, id)
	u.gonderimleriDurdur(id)
	u.paylasimlariKaydet()
}

func (u *Uygulama) paylasimiBirak(k *dosyaKaydi) {
	if u.dosyalar.paylasimlarim[k.ID] == nil {
		u.durum(k.Ad+" senin sunduğun bir dosya değil.", true)
		return
	}
	u.paylasimiSil(k.ID)
	u.paylasimlariBildir()
	u.durum(k.Ad+" artık sunulmuyor.", false)
}

// ---------------------------------------------------------------- bağlantılar

func (u *Uygulama) dosyaSinyali(ad string, veri map[string]any) {
	u.gonder(map[string]any{"type": "dosya-sinyal", "to": ad, "veri": veri})
}

func (u *Uygulama) bagOlustur(id, ad string, alici bool) *dosyaBagi {
	pc, err := webrtc.NewAPI(webrtc.WithSettingEngine(ayarMotoru())).NewPeerConnection(u.pcAyari())
	if err != nil {
		u.gunluk("dosya bağlantısı kurulamadı: " + err.Error())
		return nil
	}
	bag := &dosyaBagi{id: id, ad: ad, alici: alici, pc: pc, sonKullanim: time.Now()}
	u.dosyalar.baglar[id] = bag
	pc.OnICECandidate(func(c *webrtc.ICECandidate) {
		if c == nil {
			return
		}
		aday := c.ToJSON()
		u.calistir(func() {
			if !bag.kapandi {
				u.dosyaSinyali(bag.ad, map[string]any{"tur": "aday", "bag": id, "aday": aday})
			}
		})
	})
	pc.OnConnectionStateChange(func(d webrtc.PeerConnectionState) {
		if d == webrtc.PeerConnectionStateFailed || d == webrtc.PeerConnectionStateClosed {
			u.calistir(func() { u.bagKapat(bag, "Bağlantı koptu", false) })
		}
	})
	return bag
}

// aliciBagi: o kişiden dosya almak için bağlantı: açık olan ya da yenisi (yeni: teklif, ilk veri kanalı
// açıldıktan sonra gönderilmeli ki SCTP satırı teklife girsin).
func (u *Uygulama) aliciBagi(ad string) (bag *dosyaBagi, yeni bool) {
	for _, b := range u.dosyalar.baglar {
		if b.alici && b.ad == ad && b.pc.ConnectionState() <= webrtc.PeerConnectionStateConnected {
			return b, false
		}
	}
	return u.bagOlustur(rastgeleKimlik(16), ad, true), true
}

func (u *Uygulama) dosyaTeklifiVer(bag *dosyaBagi) {
	teklif, err := bag.pc.CreateOffer(nil)
	if err == nil {
		err = bag.pc.SetLocalDescription(teklif)
	}
	if err != nil {
		u.bagKapat(bag, "Bağlantı kurulamadı", false)
		return
	}
	u.dosyaSinyali(bag.ad, map[string]any{"tur": "teklif", "bag": bag.id, "sdp": bag.pc.LocalDescription()})
}

func (u *Uygulama) bagKapat(bag *dosyaBagi, neden string, karsiKapatti bool) {
	if bag.kapandi {
		return
	}
	bag.kapandi = true
	delete(u.dosyalar.baglar, bag.id)
	if !karsiKapatti {
		u.dosyaSinyali(bag.ad, map[string]any{"tur": "kapat", "bag": bag.id})
	}
	for _, akt := range u.dosyalar.indirmeler {
		if akt.bag == bag {
			u.aktarimKoptu(akt, neden)
		}
	}
	for akt := range u.dosyalar.gonderimler {
		if akt.bag == bag {
			u.gonderimBitti(akt, neden)
		}
	}
	go bag.pc.Close()
}

var bagKalibi = regexp.MustCompile(`^[a-z0-9]{8,40}$`)

func (u *Uygulama) dosyaSinyaliGeldi(ad string, ham json.RawMessage) {
	var v struct {
		Tur  string                     `json:"tur"`
		Bag  string                     `json:"bag"`
		Sdp  *webrtc.SessionDescription `json:"sdp"`
		Aday *webrtc.ICECandidateInit   `json:"aday"`
	}
	if ad == "" || json.Unmarshal(ham, &v) != nil {
		return
	}
	bag := u.dosyalar.baglar[v.Bag]
	if v.Tur == "teklif" && v.Sdp != nil && bagKalibi.MatchString(v.Bag) && (bag == nil || bag.ad == ad && !bag.alici) {
		u.dosyaTeklifiGeldi(ad, v.Bag, *v.Sdp, bag)
		return
	}
	if bag == nil || bag.ad != ad {
		return
	}
	switch {
	case v.Tur == "yanit" && bag.alici && v.Sdp != nil && bag.pc.SignalingState() == webrtc.SignalingStateHaveLocalOffer:
		if err := bag.uzakAciklama(*v.Sdp); err != nil {
			u.bagKapat(bag, "Bağlantı kurulamadı", false)
		}
	case v.Tur == "aday" && v.Aday != nil:
		if bag.pc.RemoteDescription() != nil {
			bag.pc.AddICECandidate(*v.Aday)
		} else if len(bag.adaylar) < 100 {
			bag.adaylar = append(bag.adaylar, *v.Aday)
		}
	case v.Tur == "kapat":
		u.bagKapat(bag, "Karşı taraf bağlantıyı kapattı", true)
	case v.Tur == "ulasilamadi" && bag.pc.ConnectionState() != webrtc.PeerConnectionStateConnected:
		u.bagKapat(bag, ad+" çevrimdışı", true)
	}
}

// uzakAciklama: karşının teklifi ya da yanıtı; ondan önce gelen adaylar da şimdi eklenir.
func (bag *dosyaBagi) uzakAciklama(sdp webrtc.SessionDescription) error {
	if err := bag.pc.SetRemoteDescription(sdp); err != nil {
		return err
	}
	for _, a := range bag.adaylar {
		bag.pc.AddICECandidate(a)
	}
	bag.adaylar = nil
	return nil
}

// dosyaTeklifiGeldi (gönderen): biri dosyalarımdan birini istemek için bağlanıyor.
func (u *Uygulama) dosyaTeklifiGeldi(ad, bagID string, sdp webrtc.SessionDescription, bag *dosyaBagi) {
	if bag == nil && len(u.dosyalar.paylasimlarim) > 0 {
		if bag = u.bagOlustur(bagID, ad, false); bag != nil {
			bag.pc.OnDataChannel(func(dc *webrtc.DataChannel) { u.gidenKanal(bag, dc) })
		}
	}
	if bag == nil {
		u.dosyaSinyali(ad, map[string]any{"tur": "kapat", "bag": bagID})
		return
	}
	err := bag.uzakAciklama(sdp)
	if err == nil {
		var yanit webrtc.SessionDescription
		if yanit, err = bag.pc.CreateAnswer(nil); err == nil {
			err = bag.pc.SetLocalDescription(yanit)
		}
	}
	if err != nil {
		u.gunluk("dosya teklifi: " + err.Error())
		u.bagKapat(bag, "Bağlantı kurulamadı", false)
		return
	}
	u.dosyaSinyali(ad, map[string]any{"tur": "yanit", "bag": bag.id, "sdp": bag.pc.LocalDescription()})
}

// dosyalardaAdDegisti: süren aktarımlar kesilmez.
func (u *Uygulama) dosyalardaAdDegisti(eski, yeni string) {
	for _, k := range u.dosyalar.gorulenler {
		if k.sahip == eski {
			k.sahip = yeni
		}
	}
	for _, bag := range u.dosyalar.baglar {
		if bag.ad == eski {
			bag.ad = yeni
		}
	}
}

// dosyaSaniyelik: boşta kalan bağlantıları kapat (indiren 1, gönderen 3 dakika sonra).
func (u *Uygulama) dosyaSaniyelik() {
	d := &u.dosyalar
	for _, akt := range d.indirmeler {
		if akt.bag != nil {
			akt.bag.sonKullanim = time.Now()
		}
	}
	for akt := range d.gonderimler {
		akt.bag.sonKullanim = time.Now()
	}
	for _, bag := range d.baglar {
		if bos := time.Since(bag.sonKullanim); bos > 3*time.Minute || bag.alici && bos > time.Minute {
			u.bagKapat(bag, "", false)
		}
	}
}

// dosyalariKapat: gruptan çıkılırken: süren aktarımlar biter (yarım kalan indirme silinir), bağlantılar kapanır.
func (u *Uygulama) dosyalariKapat() {
	for _, akt := range u.dosyalar.indirmeler {
		u.indirmeBitti(akt, "")
	}
	for _, bag := range u.dosyalar.baglar {
		u.bagKapat(bag, "", false)
	}
}
