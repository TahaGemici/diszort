//go:build windows

// Diszort'un Windows programı: sunucunun web arayüzünü kendi penceresinde açar (WebView2). Arayüz hep sunucudan
// geldiği için burada yalnızca pencere, sunucunun adresi ve programın kendini güncellemesi var.
package main

import (
	"context"
	_ "embed"
	"errors"
	"fmt"
	"html"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

// Derlemede verilir (-ldflags -X).
var (
	surum  = "yerel"
	commit = ""
	depo   = "TahaGemici/diszort"
)

//go:embed sayfa.html
var adresSayfasi string

type uygulama struct {
	pencere
	ayar         ayar
	denetleyici  *nesne // pencerenin içindeki görünüm (nil: açılıyor)
	gorunum      *nesne
	seciliyor    bool // paylaşılacak ekran (bkz. baslikTazele)
	aramayiBirak context.CancelFunc
}

func main() {
	if len(os.Args) > 1 && os.Args[1] == "--surum" {
		fmt.Printf("Diszort %s (%s)\n", surum, commit)
		return
	}
	if acigiGoster() {
		return
	}
	runtime.LockOSThread() // pencere ve WebView2 açıldıkları iş parçacığına bağlıdır
	windows.CoInitializeEx(0, windows.COINIT_APARTMENTTHREADED)
	os.Setenv("WEBVIEW2_DEFAULT_BACKGROUND_COLOR", "FF1E1F22") // sayfa gelene kadar beyaz parlamasın
	u := &uygulama{ayar: ayarOku(), aramayiBirak: func() {}}
	u.ac(u.ayar.Pencere, u.ileti)
	u.gorunumuAc()
	go guncelTut()
	u.dongu()
}

const bosSayfa = "about:blank?kapan"

// ileti: pencerenin iletileri.
func (u *uygulama) ileti(ileti, w, l uintptr) bool {
	switch ileti {
	case wmDestroy:
		u32("PostQuitMessage", 0)
	case wmClose:
		u.ayar.Pencere = u.yeri()
		u.ayar.kaydet()
		// Sayfa önce boşaltılır: sesli kanaldan çıksın, süren dosya aktarımı varsa sorsun. Boşalınca pencere kapanır
		// (bkz. gezildi).
		return u.gorunum != nil && u.gorunum.metinVer(gorGit, bosSayfa) == nil
	case wmDpiChanged: // başka ölçekli bir ekrana taşındı: Windows'un önerdiği yere
		y := *(**dikdortgen)(unsafe.Pointer(&l))
		u32("SetWindowPos", u.h, 0, uintptr(y.Sol), uintptr(y.Ust), uintptr(y.Sag-y.Sol), uintptr(y.Alt-y.Ust), swpCerceve)
		return true
	}
	if u.denetleyici == nil {
		return false
	}
	switch ileti {
	case wmSize:
		u.yerlestir(u.denetleyici)
	case wmMove:
		u.denetleyici.cagir(denOynadi)
	case wmSetFocus:
		u.denetleyici.cagir(denOdak, 0)
	}
	return false
}

// ---------------------------------------------------------------- görünüm

// gorunumuAc: pencerenin içini (yeniden) aç: sunucunun sayfası, adresi bilinmiyorsa onu soran sayfa.
func (u *uygulama) gorunumuAc() {
	if u.denetleyici != nil {
		u.denetleyici.cagir(denKapat)
		u.gorunum.birak()
		u.denetleyici.birak()
		u.denetleyici, u.gorunum = nil, nil
	}
	bas := time.Now()
	var ac func()
	ac = func() {
		webview2Ac(u.h, filepath.Join(veriKlasoru(), "WebView2"), argumanlar(u.ayar.Sunucu), func(denetleyici *nesne, err error) {
			switch {
			case err == errBaskaAyar && time.Since(bas) < 15*time.Second:
				time.AfterFunc(200*time.Millisecond, func() { u.yap(ac) }) // öncekinin tarayıcısı daha kapanmadı
			case err != nil:
				u.acilamadi(err)
			default:
				u.acildi(denetleyici)
			}
		})
	}
	ac()
}

// argumanlar: tarayıcının komut satırına eklenenler.
func argumanlar(sunucu string) string {
	a := "--autoplay-policy=no-user-gesture-required" + // sayfa yenilenince ses tıklama beklemeden sürsün
		" --disable-background-timer-throttling --disable-renderer-backgrounding" // oyun öndeyken ses takılmasın
	if strings.HasPrefix(sunucu, "http://") {
		a += " --unsafely-treat-insecure-origin-as-secure=" + sunucu // yoksa https olmayan sunucuda mikrofon açılmaz
	}
	return a
}

func (u *uygulama) acilamadi(err error) {
	ileti, tur := "Pencere açılamadı: "+err.Error(), uint32(windows.MB_ICONERROR)
	if errors.Is(err, errWebView2Yok) {
		ileti = "Diszort, Microsoft Edge WebView2'yi kullanır; bu bilgisayarda kurulu değil. İndirilsin mi?"
		tur = windows.MB_ICONWARNING | windows.MB_YESNO
	}
	cevap, _ := windows.MessageBox(windows.HWND(u.h), windows.StringToUTF16Ptr(ileti), sinifAdi, tur)
	if cevap == 6 { // IDYES
		disaridaAc("https://go.microsoft.com/fwlink/p/?LinkId=2124703")
	}
	os.Exit(1)
}

func (u *uygulama) acildi(denetleyici *nesne) {
	g, err := denetleyici.nesneAl(denGorunumu)
	if err != nil {
		u.acilamadi(err)
	}
	u.denetleyici, u.gorunum = denetleyici, g
	if a, err := g.nesneAl(gorAyarlari); err == nil {
		a.cagir(20, 0) // put_IsBuiltInErrorPageEnabled: sunucuya ulaşılamazsa adres sayfası açılır
		a.birak()
	}
	g.dinle(gorBasliyor, iidBasliyor, func(o *nesne) {
		u.seciliyor = false
		if adres := o.metinAl(3); !u.bizim(adres) {
			o.cagir(8, 1) // put_Cancel
			disaridaAc(adres)
		}
	})
	g.dinle(gorYeniPencere, iidYeniPencere, func(o *nesne) {
		adres := o.metinAl(3)
		if strings.HasPrefix(adres, "blob:") {
			return // alınmış resmin aslı: küçük bir pencerede açılır
		}
		o.cagir(6, 1) // put_Handled
		if u.bizim(adres) {
			g.metinVer(gorGit, adres) // başka bir gruba ya da kanala bağlantı
		} else {
			disaridaAc(adres)
		}
	})
	g.dinle(gorBitti, iidBitti, func(o *nesne) { u.gezildi(o.sayiAl(3) != 0, o.sayiAl(4)) })
	g.dinle(gorIzin, iidIzin, func(o *nesne) {
		// Mikrofon gibi izinler sorulmadan: sunucu kullanıcının seçtiği.
		izin := uintptr(2) // DENY
		if u.bizim(o.metinAl(3)) {
			izin = 1 // ALLOW
		}
		o.cagir(7, izin)
	})
	g.dinle(gorIleti, iidIleti, func(o *nesne) { u.sayfadan(o.metinAl(5)) })
	g.dinle(gorBaslikOlay, iidBaslik, func(*nesne) { u.baslikTazele() })
	g.dinle(gorTamEkranOlay, iidTamEkran, func(*nesne) { u.tamEkran(g.sayiAl(gorTamEkran) != 0) })
	g.dinle(gorDustu, iidDustu, func(o *nesne) {
		switch o.sayiAl(3) {
		case 0: // tarayıcı süreci
			u.gorunumuAc()
		case 1: // sayfanın süreci
			g.cagir(gorYenile)
		}
	})
	u.yerlestir(denetleyici)
	denetleyici.cagir(denOdak, 0)
	if u.ayar.Sunucu == "" {
		u.adresSor(indirildigiSite(), "")
	} else {
		g.metinVer(gorGit, u.ayar.Sunucu+"/")
	}
}

// baslikTazele: pencerenin başlığı sayfanınki. Paylaşılacak ekran seçilirken boş: tarayıcının seçim penceresi başlığı
// olan her pencerenin küçük resmini çizdirir. Bizimkinin içini çizecek olan da tarayıcıdır; tam o sırada seçim yapılırsa
// kendini bekleyip donar.
func (u *uygulama) baslikTazele() {
	baslik := ""
	if !u.seciliyor {
		baslik = u.gorunum.metinAl(gorBaslik)
	}
	u.baslikYaz(baslik)
}

// bizim: bu programın penceresinde açılacak adres mi: sunucunun kendisi ya da adres sayfası.
func (u *uygulama) bizim(adres string) bool {
	if strings.HasPrefix(adres, "about:") || strings.HasPrefix(adres, "data:") {
		return true
	}
	return u.ayar.Sunucu != "" && strings.HasPrefix(strings.TrimPrefix(adres, "blob:")+"/", u.ayar.Sunucu+"/")
}

// disaridaAc: bağlantıyı varsayılan tarayıcıda aç.
func disaridaAc(adres string) {
	for _, s := range []string{"https://", "http://", "mailto:"} {
		if strings.HasPrefix(adres, s) {
			windows.ShellExecute(0, nil, windows.StringToUTF16Ptr(adres), nil, nil, windows.SW_SHOWNORMAL)
		}
	}
}

// ---------------------------------------------------------------- sunucu

// sayfadan: sayfanın yolladıkları (web/uygulamalar.js, web/yayin.js, sayfa.html).
func (u *uygulama) sayfadan(ileti string) {
	switch tur, adres, _ := strings.Cut(ileti, " "); tur {
	case "haber":
		u.yanipSon()
	case "ekran-seciliyor", "ekran-secildi":
		u.seciliyor = tur == "ekran-seciliyor"
		u.baslikTazele()
	case "sunucu-degistir":
		u.adresSor(u.ayar.Sunucu, "")
	case "baglan":
		u.baglan(adres, false)
	}
}

// adresSor: sunucunun adresini soran sayfa.
func (u *uygulama) adresSor(adres, ileti string) {
	u.gorunum.metinVer(gorMetniAc, strings.NewReplacer("{{adres}}", html.EscapeString(adres), "{{ileti}}", html.EscapeString(ileti)).Replace(adresSayfasi))
}

// gezildi: sayfa açıldı ya da açılamadı.
func (u *uygulama) gezildi(oldu bool, durum int32) {
	const vazgecildi = 14 // OPERATION_CANCELED
	if u.gorunum.metinAl(gorAdres) == bosSayfa {
		u32("DestroyWindow", u.h)
	} else if !oldu && durum != vazgecildi {
		u.adresSor(u.ayar.Sunucu, u.ayar.Sunucu+" yanıt vermiyor; yeniden deneniyor…")
		u.baglan(u.ayar.Sunucu, true)
	}
}

// baglan: adresteki sunucuyu ara, bulununca sayfasını aç. israrli: sunucu dönene kadar (kapanmış ya da ağ yok).
func (u *uygulama) baglan(adres string, israrli bool) {
	u.aramayiBirak()
	bag, birak := context.WithCancel(context.Background())
	u.aramayiBirak = birak
	go func() {
		for {
			sunucu, err := sunucuBul(bag, adres)
			if err != nil && israrli {
				select {
				case <-bag.Done():
					return
				case <-time.After(3 * time.Second):
					continue
				}
			}
			u.yap(func() {
				switch {
				case bag.Err() != nil || u.gorunum == nil: // bu arada başka bir adres yazıldı
				case err != nil:
					u.adresSor(adres, err.Error())
				case sunucu == u.ayar.Sunucu:
					u.gorunum.metinVer(gorGit, sunucu+"/")
				default:
					u.ayar.Sunucu = sunucu
					u.ayar.kaydet()
					u.gorunumuAc() // argumanlar değişebilir
				}
			})
			return
		}
	}()
}
