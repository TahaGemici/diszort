package main

import (
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/TahaGemici/diszort/cli/ekran"
	"github.com/TahaGemici/diszort/cli/ses"
)

// Paylaşım (web'deki "yayın"): ekran ve/veya bilgisayarın sesi. Duyurulan durum: null ya da {goruntu, ses}
// (goruntu:false = ekransız). Ses herkese gider; görüntü yalnızca izleyene.

type yayinDurumu struct {
	ses      bool
	sesAygit string // "": uygulamaların sesi
	ekran    *ekran.Paylasim
	ekranAc  chan struct{} // ekran açılıyor (portalın seçim penceresi bekleniyor); kapanırsa vazgeçildi
	ekransiz bool          // ekran gizli: yalnızca ses gidiyor
}

var ekranBaslat = ekran.Baslat // denemeler değiştirir

func (u *Uygulama) yayinVar() bool { return u.yayin.ses || u.yayin.ekran != nil }

func (u *Uygulama) yayinBilgisi() any {
	if !u.yayinVar() {
		return nil
	}
	return map[string]bool{"goruntu": u.yayin.ekran != nil && !u.yayin.ekransiz, "ses": u.yayin.ses}
}

func (u *Uygulama) yayinOzeti() string {
	var p []string
	if u.yayin.ekran != nil && u.yayin.ekransiz {
		p = append(p, "ekran gizli")
	} else if u.yayin.ekran != nil {
		p = append(p, fmt.Sprintf("ekran (%d izliyor)", len(u.izler.Load().goruntu)))
	}
	if u.yayin.ses {
		p = append(p, "ses")
	}
	return "paylaşıyorsun: " + strings.Join(p, " + ")
}

func (u *Uygulama) yayinDegisti() {
	u.izleriKaydet()
	if u.sesKanal != "" {
		u.gonder(map[string]any{"type": "yayin", "yayin": u.yayinBilgisi()})
	}
}

// ---------------------------------------------------------------- başlatma

// paylasSes: bilgisayarın sesini paylaş. aygit "" = uygulamaların sesi (Diszort'un kendi çaldıkları hariç).
func (u *Uygulama) paylasSes(aygit string) {
	if u.sesKanal == "" {
		u.durum("Önce bir sesli kanala gir: /ses <kanal>", true)
		return
	}
	u.yayin.ses, u.yayin.sesAygit = true, aygit
	u.motor.Paylasim(true, aygit)
	u.yayinDegisti()
	if aygit != "" {
		u.durum("Ses aygıtı paylaşılıyor: "+ses.AygitAdi(aygit)+" (hoparlöründe çalanlarsa kanaldakiler kendi sesini duyabilir).", false)
		return
	}
	u.durum("Bilgisayarının sesi paylaşılıyor (Diszort'un çaldıkları hariç: kanaldakiler kendi sesini duymaz).", false)
	u.sonra(1500*time.Millisecond, func() {
		if !u.yayin.ses || u.yayin.sesAygit != "" || u.motor.PaylasimSorunu() != "" {
			return
		}
		if k := u.motor.PaylasimKaynaklari(); len(k) > 0 {
			u.durum("Şu an paylaşılan uygulamalar: "+strings.Join(k, ", "), false)
		} else {
			u.durum("Şu an ses çalan bir uygulama yok; çalmaya başlayınca kendiliğinden paylaşılır.", false)
		}
	})
}

// paylasEkran: ekranı paylaş. monitor: Wayland dışında monitör numarası (0 = birincil, -1 = tümü).
func (u *Uygulama) paylasEkran(monitor int) {
	oturum := ekran.Oturum()
	switch {
	case u.sesKanal == "":
		u.durum("Önce bir sesli kanala gir: /ses <kanal>", true)
		return
	case u.yayin.ekran != nil && u.yayin.ekransiz:
		u.ekranGizle(false)
		return
	case u.yayin.ekran != nil:
		u.durum("Ekranın zaten paylaşılıyor ("+u.yayin.ekran.Bilgi()+"). Bitirmek için /paylaş dur ekran.", false)
		return
	case u.yayin.ekranAc != nil:
		u.durum("Ekran seçimi bekleniyor (vazgeçmek: /paylaş dur ekran).", false)
		return
	case oturum == "":
		u.durum("Ekran paylaşılamıyor: masaüstü oturumu bulunamadı (DISPLAY ya da WAYLAND_DISPLAY yok).", true)
		return
	case oturum == "wayland" && u.ayar.EkranIzni == "":
		u.durum("Masaüstünün açtığı pencereden paylaşılacak ekranı (ya da pencereyi) seç…", false)
	}
	vazgec := make(chan struct{})
	u.yayin.ekranAc = vazgec
	secim := ekran.Secim{Monitor: monitor, Kare: u.ayar.Ses.Kare, IzinBelirteci: u.ayar.EkranIzni, Vazgec: vazgec,
		IzleyenVar: u.goruntuIzleyenVar, Gonder: u.goruntuGonder}
	go func() {
		p, err := ekranBaslat(secim)
		u.calistir(func() {
			if u.yayin.ekranAc != vazgec { // bu arada vazgeçildi (paylaşım bitirildi, kanaldan çıkıldı)
				if err == nil {
					p.Durdur()
				}
				return
			}
			u.yayin.ekranAc = nil
			if err != nil {
				u.durum("Ekran paylaşılamadı: "+err.Error(), true)
				return
			}
			u.ekranAcildi(p)
		})
	}()
}

func (u *Uygulama) ekranAcildi(p *ekran.Paylasim) {
	if p.IzinBelirteci != "" && p.IzinBelirteci != u.ayar.EkranIzni {
		u.ayar.EkranIzni = p.IzinBelirteci
		u.ayarKaydet()
	}
	u.yayin.ekran, u.yayin.ekransiz = p, false
	u.yayinDegisti()
	ek := " · bilgisayarın sesi için: /paylaş ses"
	if u.yayin.ses {
		ek = ""
	}
	u.durum("Ekranın paylaşılıyor: "+p.Bilgi()+ek, false)
	go func() {
		<-p.Bitti
		u.calistir(func() {
			if u.yayin.ekran != p {
				return // paylaşımı biz bitirdik
			}
			if p.Hata != nil {
				u.durum("Ekran paylaşımı bitti: "+p.Hata.Error(), true)
			}
			u.paylasimiBitir(true, false)
		})
	}()
}

// ekranGizle: ekranı gizle/göster (gizliyken yakalama durur; ses paylaşımı sürer).
func (u *Uygulama) ekranGizle(gizli bool) {
	switch {
	case u.yayin.ekran == nil:
		u.durum("Ekran paylaşılmıyor.", true)
		return
	case gizli && !u.yayin.ses:
		u.durum("Ekranı gizlemek için önce sesi paylaş (/paylaş ses) ya da paylaşımı bitir (/paylaş dur).", true)
		return
	}
	u.yayin.ekransiz = gizli
	u.yayin.ekran.Gizle(gizli)
	u.yayinDegisti()
	if gizli {
		u.durum("Ekranın gizlendi; yalnızca ses gidiyor.", false)
	} else {
		u.durum("Ekranın yeniden görünüyor.", false)
	}
}

// ---------------------------------------------------------------- bitirme

// paylasimiBitir: ekranın ve/veya sesin paylaşımını bitir, geriye kalanı söyle.
func (u *Uygulama) paylasimiBitir(ekran, ses bool) {
	if (!ekran || u.yayin.ekran == nil && u.yayin.ekranAc == nil) && (!ses || !u.yayin.ses) {
		u.durum("Paylaşılmıyor.", true)
		return
	}
	u.yayinBirak(ekran, ses)
	switch {
	case u.yayin.ses:
		u.durum("Ekran paylaşımı bitti; ses paylaşımı sürüyor.", false)
	case u.yayin.ekran != nil:
		u.durum("Ses paylaşımı bitti; ekranın paylaşılıyor.", false)
	case u.yayin.ekranAc != nil:
		u.durum("Ses paylaşımı bitti; ekran seçimi bekleniyor.", false)
	default:
		u.durum("Paylaşım bitti.", false)
	}
}

func (u *Uygulama) yayinBirak(ekran, ses bool) {
	y := &u.yayin
	if ses && y.ses {
		u.motor.Paylasim(false, "")
		y.ses = false
		ekran = ekran || y.ekransiz // gizli ekran tek başına paylaşılmaz
	}
	if ekran && y.ekranAc != nil {
		close(y.ekranAc) // seçim penceresi kapanır
		y.ekranAc = nil
	}
	if ekran && y.ekran != nil {
		y.ekran.Durdur()
		y.ekran, y.ekransiz = nil, false
	}
	if !u.yayinVar() {
		for _, es := range u.esler {
			es.izliyor = true // bir sonraki paylaşım herkese yine kendiliğinden gider
		}
	}
	u.yayinDegisti()
}

// ---------------------------------------------------------------- izleyenler

// izleGeldi: o, ekranımı izliyor mu.
func (u *Uygulama) izleGeldi(ad string, izle bool) {
	if es := u.esler[ad]; es != nil {
		es.izliyor = izle
		u.izleriKaydet()
	}
}

// izlemiyorum: terminal görüntü göstermez: paylaşan boşuna göndermesin (sesi yine gelir).
func (u *Uygulama) izlemiyorum(es *Es) {
	u.gonder(map[string]any{"type": "izle", "to": es.ad, "izle": false})
}

// yayinDurumlariDegisti: kanaldakilerin paylaşımı değişti (onceki: eski durumlar).
func (u *Uygulama) yayinDurumlariDegisti(onceki map[string]SesKisi) {
	yaz := func(ad, ne string) { u.ui.Yaz(u.ui.Soluk("· ") + u.ui.Ad(ad) + u.ui.Soluk(" "+ne)) }
	for ad, es := range u.esler {
		eski, yeni := onceki[ad].Yayin, u.sesDurumlari[ad].Yayin
		switch {
		case eski != nil && yeni == nil:
			u.izlemiyorum(es) // bir sonrakini herkese yeniden gönderir
			yaz(ad, "paylaşımı bitirdi")
			u.ton("kisi-cikti")
		case eski == nil && yeni != nil:
			if yeni.Goruntu {
				yaz(ad, "ekranını paylaşıyor (görüntüsü burada gösterilmez; sesi geliyor)")
			} else {
				yaz(ad, "ekransız paylaşıyor (yalnızca ses)")
			}
			u.ton("kisi-girdi")
		}
	}
}

// goruntuHiziAyarla: ekranın bit hızı izleyenlerin bant tahminlerinin en küçüğüdür; sunucu üzerinden (TURN)
// giden en çok 3 Mbit/s (sunucu fazlasını atar).
func (u *Uygulama) goruntuHiziAyarla() {
	if u.yayin.ekran == nil || u.yayin.ekransiz {
		return
	}
	hiz := 20000
	for _, es := range u.esler {
		if !es.izliyor || !es.bagli() {
			continue
		}
		tahmin := 2500 // daha ölçülmedi
		if r := es.remb.Load(); r > 0 {
			tahmin = int(r / 1000)
		}
		hiz = min(hiz, tahmin*85/100)
		if es.yol == "TURN" {
			hiz = min(hiz, 3000)
		}
	}
	u.yayin.ekran.BitHizi(max(300, hiz))
}

// ---------------------------------------------------------------- komutlar

func (u *Uygulama) kPaylas(arg string) {
	alt, kalan, _ := strings.Cut(arg, " ")
	kalan = strings.TrimSpace(kalan)
	switch sadelestir(alt) {
	case "":
		if u.yayin.ses && u.yayin.ekran != nil && !u.yayin.ekransiz {
			u.durum("Zaten ekranını ve sesini paylaşıyorsun. ("+u.yayinOzeti()+"; bitirmek: /paylaş dur)", false)
			return
		}
		if !u.yayin.ses {
			u.paylasSes(u.ayar.Ses.YayinAygit)
		}
		if u.yayin.ekran == nil {
			u.paylasEkran(0)
		} else if u.yayin.ekransiz {
			u.ekranGizle(false)
		}
	case "ekran":
		no, _ := strconv.Atoi(kalan) // yazılmadıysa 0: birincil monitör
		if strings.HasPrefix(sadelestir(kalan), "tum") {
			no = -1
		}
		u.paylasEkran(no)
	case "ses":
		aygit := u.ayar.Ses.YayinAygit
		if kalan != "" {
			var err error
			if aygit, err = u.aygitSec(kalan, false); err != nil {
				u.durum(err.Error(), true)
				return
			}
		}
		if u.yayin.ses {
			if u.yayin.sesAygit == aygit {
				u.durum("Ses zaten paylaşılıyor.", false)
				return
			}
			u.motor.Paylasim(false, "")
		}
		u.ayar.Ses.YayinAygit = aygit
		u.ayarKaydet()
		u.paylasSes(aygit)
	case "gizle":
		u.ekranGizle(true)
	case "goster":
		u.ekranGizle(false)
	case "dur", "bitir", "kapat":
		ne := sadelestir(kalan)
		u.paylasimiBitir(ne != "ses", ne != "ekran")
	default:
		u.durum("Kullanım: /paylaş · /paylaş ekran [no|tümü] · /paylaş ses [aygıt|uygulamalar] · /paylaş gizle|göster · /paylaş dur [ekran|ses]", true)
	}
}

func (u *Uygulama) kEkranlar(string) {
	switch ekran.Oturum() {
	case "wayland":
		u.ui.Yaz("Wayland: paylaşılacak ekranı (ya da pencereyi) masaüstünün seçim penceresi sorar; seçim hatırlanır." + u.ui.Soluk(" (başka bir ekran seçmek için: /ayar ekran-seçimi sıfırla)"))
	case "x11", "windows":
		ml, err := ekran.Monitorler()
		if err != nil {
			u.durum("Monitörler okunamadı: "+err.Error(), true)
			return
		}
		for _, m := range ml {
			u.ui.Yaz("  " + m.String())
		}
		u.ui.Yaz(u.ui.Soluk("  /paylaş ekran <no> (ya da tümü); numarasız: birincil monitör"))
	default:
		u.durum("Masaüstü oturumu bulunamadı.", true)
	}
}
