// Diszort terminal istemcisi (CLI): tarayıcı açmadan Diszort. Tek dosya, kurulum yok; ayarlar
// programın yanındaki diszort.json'da. Web istemcisiyle aynı protokolü konuşur: yazılı ve sesli
// kanallar, RNNoise ve konuşma eşiği, kayıplara karşı yedek (RED), ekran ve ses paylaşımı, P2P
// dosya, giriş istekleri, beyaz liste, kanal ve sunucu yönetimi. Fare yok; başkalarının ekranı
// gösterilmez. İki bölme açılır: solda sohbet (yazılan mesaj olarak gider), sağda komut konsolu
// (Linux'ta tmux'ta: tmux.go; Windows'ta kendisi çizer: bolme.go). Açılışta yeni sürüm varsa kendini
// günceller. Terminal değilken (betik, deneme) satır satır okur ve yazar. İşletim sistemine göre
// değişenler: *_linux.go, *_windows.go.
package main

import (
	"cmp"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"runtime/pprof"
	"strings"
	"time"
)

// Derlemede verilir (-ldflags -X).
var (
	surum  = "yerel"
	commit = ""
	depo   = "TahaGemici/diszort"
)

func surumYazisi() string {
	if commit != "" {
		return fmt.Sprintf("Diszort %s (%s)", surum, commit)
	}
	return "Diszort " + surum
}

func main() {
	argv := os.Args[1:]
	bayrak := func(adlar ...string) bool {
		for _, a := range argv {
			for _, ad := range adlar {
				if a == ad {
					return true
				}
			}
		}
		return false
	}
	ayarDosyasi := ayarYolu()
	switch {
	case len(argv) > 0 && argv[0] == "komut":
		// Komut konsolu: tmux'taki komut bölmesi (başlatıcı açar) ya da elle açılan başka bir pencere.
		if err := konsolIstemcisi(ayarDosyasi); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		return
	case bayrak("--surum", "-v", "--version"):
		fmt.Println(surumYazisi())
		return
	case bayrak("--yardim", "-h", "--help"):
		fmt.Printf(yardimMetni, surumYazisi(), ayarDosyasi)
		return
	case bayrak("--guncelle"):
		yeni, err := guncelle(nil, func(m string) { fmt.Println(m) })
		if err != nil {
			fmt.Fprintln(os.Stderr, "Güncellenemedi:", err)
			os.Exit(1)
		}
		if yeni == "" {
			fmt.Println("Zaten son sürüm:", surum)
		} else {
			fmt.Println("Güncellendi:", yeni)
		}
		return
	}
	// Az iş parçacığı: goroutine'ler çoğunlukla bekler; çok çekirdekte boşuna dönen iş parçacıkları
	// (zamanlayıcı) işlemci harcamasın. Ekran kodlayıcısının kendi (C) iş parçacıkları bundan etkilenmez.
	runtime.GOMAXPROCS(min(2, runtime.NumCPU()))
	betik := os.Getenv("DISZORT_BETIK") == "1" || !terminalMi()
	if !betik && !bolmede() {
		// Kullanıcının açtığı ./diszort. Linux'ta tmux'ta iki bölme (başarıda buraya dönülmez: sohbet
		// kendi bölmesinde yeniden başlar); tek pencerede denetim ve güncellemeden sonra buradan sürer.
		if err := baslat(argv, ayarDosyasi); err != nil {
			fmt.Fprintln(os.Stderr, err)
			kapanmadanBekle()
			os.Exit(1)
		}
	}
	// Geliştirme: işlemci profili (DISZORT_PROFIL=dosya).
	if y := os.Getenv("DISZORT_PROFIL"); y != "" {
		if f, err := os.Create(y); err == nil {
			pprof.StartCPUProfile(f)
			defer pprof.StopCPUProfile()
		}
	}
	err := calistir(argv, ayarDosyasi, betik)
	if errors.Is(err, errYenidenBaslat) {
		pprof.StopCPUProfile()
		err = yenidenBaslat()
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		kapanmadanBekle()
	}
	bolmeleriKapat(ayarDosyasi)
	if err != nil {
		os.Exit(1)
	}
}

// kapanmadanBekle: programla birlikte penceresi de kapanacaksa hata okunabilsin.
func kapanmadanBekle() {
	if pencereKapanacak() {
		satirOku("\nKapatmak için Enter… ")
	}
}

// adresArgumanlari: kullanıcının verdiği argümanlar: yalnızca sunucu adresi (ya da giriş bağlantısı).
func adresArgumanlari(argv []string) ([]string, error) {
	var arg []string
	for _, a := range argv {
		if strings.HasPrefix(a, "-") {
			return nil, fmt.Errorf("bilinmeyen seçenek: %s (%s --yardim)", a, programAdi())
		}
		if _, _, ok := adresDuzelt(a); !ok {
			return nil, errors.New("geçersiz sunucu adresi: " + a)
		}
		arg = append(arg, a)
	}
	return arg, nil
}

// tekBaslat: tek pencerede açılıştan önce: zaten açık mı, yeni sürüm var mı (varsa güncellenip yeniden
// başlar).
func tekBaslat(ayarDosyasi string) error {
	if acikMi(ayarDosyasi) {
		return errors.New("Diszort bu klasörde zaten açık (başka bir pencerede)")
	}
	ayar, _ := ayarOku(ayarDosyasi)
	acilistaGuncelle(ayar)
	return nil
}

// errYenidenBaslat: /güncelle: program yeni sürümle aynı terminalde yeniden başlar.
var errYenidenBaslat = errors.New("yeniden başlatılacak")

func calistir(argv []string, ayarDosyasi string, betik bool) error {
	ayar, err := ayarOku(ayarDosyasi)
	if err != nil {
		return fmt.Errorf("ayar dosyası okunamadı (%s): %w", ayarDosyasi, err)
	}
	var adresArg string
	for _, a := range argv {
		if !strings.HasPrefix(a, "-") {
			adresArg = a
			break
		}
	}
	tamEkran := !betik
	// Komut konsolunun soketi: aynı ayar dosyasıyla açık bir Diszort varsa ikincisi açılmaz (ayar
	// dosyasına da dokunulmaz).
	dinleyici, err := konsolDinle(konsolAdi(ayarDosyasi))
	if errors.Is(err, errZatenAcik) {
		return errors.New("Diszort bu klasörde zaten açık")
	}
	if err != nil {
		if tamEkran && !tekPencere() { // komut bölmesi (tmux) ona bağlanır
			return fmt.Errorf("komut konsolunun soketi açılamadı: %w", err)
		}
		dinleyici = nil
	}
	onceki, _, _ := adresDuzelt(ayar.Sunucu)
	sunucu, anahtar := onceki, ""
	if adresArg != "" {
		k, an, ok := adresDuzelt(adresArg)
		if !ok {
			return errors.New("geçersiz sunucu adresi: " + adresArg)
		}
		sunucu, anahtar = k, an
	}
	if sunucu == "" {
		if betik {
			return errors.New("sunucu adresi verilmeli: " + programAdi() + " https://sunucu")
		}
		fmt.Println("Diszort — ilk açılış.\nSunucunun adresini ya da sana verilen giriş bağlantısını yapıştır (ör. https://chat.ornek.com).")
		satir, err := satirOku("Adres: ")
		if err != nil {
			return err
		}
		k, an, ok := adresDuzelt(satir)
		if !ok {
			return errors.New("adres verilmedi")
		}
		sunucu, anahtar = k, an
	}
	if onceki != sunucu {
		// Başka bir sunucu: eski sunucunun anahtarı ve kişileri taşınmaz.
		ayar.Anahtar, ayar.Ad, ayar.Kanal, ayar.Paylasilanlar = "", "", "", nil
	}
	ayar.Sunucu = sunucu
	if anahtar != "" {
		ayar.Anahtar = anahtar
	}
	if err := ayar.Kaydet(); err != nil {
		return fmt.Errorf("ayar dosyası yazılamıyor (%s): %w\nProgramı yazabildiğin bir klasöre taşı (ayarlar programın yanında tutulur)", ayarDosyasi, err)
	}
	u := yeniUygulama(ayar, betik, tamEkran, dinleyici)
	return u.Calis()
}

// ---------------------------------------------------------------- güncelleme

type surumBilgisi struct {
	Surum  string            `json:"surum"`
	Commit string            `json:"commit"`
	Sha256 map[string]string `json:"sha256"`
}

// indirmeAdresi: son sürümün dosyaları (DISZORT_INDIRME: başka bir yansı ya da deneme sunucusu).
func indirmeAdresi() string {
	if a := os.Getenv("DISZORT_INDIRME"); a != "" {
		return strings.TrimRight(a, "/")
	}
	return "https://github.com/" + depo + "/releases/latest/download"
}

func sonSurum() (*surumBilgisi, error) { return sonSurumSureli(15 * time.Second) }

func sonSurumSureli(sure time.Duration) (*surumBilgisi, error) {
	if depo == "" || surum == "yerel" {
		return nil, errors.New("geliştirme kopyası güncellenmez (git pull)")
	}
	ist := &http.Client{Timeout: sure}
	y, err := ist.Get(indirmeAdresi() + "/surum.json")
	if err != nil {
		return nil, err
	}
	defer y.Body.Close()
	if y.StatusCode != 200 {
		return nil, fmt.Errorf("sürüm bilgisi alınamadı (HTTP %d)", y.StatusCode)
	}
	var s surumBilgisi
	if err := json.NewDecoder(io.LimitReader(y.Body, 1<<16)).Decode(&s); err != nil {
		return nil, err
	}
	return &s, nil
}

// yeniMi: başka bir commit ve tarihi (sürüm adı) çalışanınkinden eski değil. Aynı gün ikinci kez
// yayınlanırken önceki sürüm silinir: ~20 sn "son sürüm" bir önceki günündür, ona dönülmez.
func yeniMi(s *surumBilgisi) bool {
	return s != nil && s.Commit != "" && s.Commit != commit && s.Surum >= surum
}

// varlikAdi: yayınlanan dosyalardan bu sisteminki.
func varlikAdi() string {
	ad := "diszort-" + runtime.GOOS + "-x64"
	if runtime.GOARCH == "arm64" {
		ad = "diszort-" + runtime.GOOS + "-arm64"
	}
	if windowsMu {
		ad += ".exe"
	}
	return ad
}

// guncelle: programı son sürümle değiştir (s: önceden alınmış sürüm bilgisi; nil: şimdi sorulur).
// Dönüş: yeni sürümün adı ("" = zaten son sürüm).
func guncelle(s *surumBilgisi, bildir func(string)) (string, error) {
	if s == nil {
		var err error
		if s, err = sonSurum(); err != nil {
			return "", err
		}
	}
	if !yeniMi(s) {
		return "", nil
	}
	program, err := os.Executable()
	if err != nil {
		return "", err
	}
	if g, err := filepath.EvalSymlinks(program); err == nil {
		program = g
	}
	if err := dosyayiGuncelle(s, program, bildir); err != nil {
		return "", err
	}
	return s.Surum, nil
}

// dosyayiGuncelle: sürümün dosyasını indir, özetini denetle, program dosyasının yerine koy (yarım
// kalırsa eski dosya yerinde kalır).
func dosyayiGuncelle(s *surumBilgisi, program string, bildir func(string)) error {
	ad := varlikAdi()
	if s.Sha256[ad] == "" {
		return errors.New("sürüm bilgisinde dosyanın özeti yok; güncellenmedi")
	}
	bildir("İndiriliyor: " + s.Surum + "…")
	ist := &http.Client{Timeout: 10 * time.Minute}
	y, err := ist.Get(indirmeAdresi() + "/" + ad)
	if err != nil {
		return err
	}
	defer y.Body.Close()
	if y.StatusCode != 200 {
		return fmt.Errorf("indirilemedi (HTTP %d)", y.StatusCode)
	}
	// Geçici dosya her güncellemenin kendisinin: aynı anda güncellenen iki Diszort (iki terminal) aynı
	// dosyaya yazsa program bozulabilirdi.
	f, err := os.CreateTemp(filepath.Dir(program), ".diszort-*.yeni")
	if err != nil {
		return err
	}
	gecici := f.Name()
	defer os.Remove(gecici) // yerine konduysa artık yok
	h := sha256.New()
	_, err = io.Copy(io.MultiWriter(f, h), y.Body)
	err = cmp.Or(err, f.Chmod(0o755), f.Close())
	if err != nil {
		return err
	}
	if beklenen := s.Sha256[ad]; beklenen != hex.EncodeToString(h.Sum(nil)) {
		return errors.New("indirilen dosyanın özeti tutmuyor; güncellenmedi")
	}
	return yerineKoy(gecici, program)
}

// acilistaGuncelle: başlatıcıda, sohbet açılmadan: yeni sürüm yayınlandıysa indirir, özetini denetler,
// kendini değiştirip yeniden başlar (başarıda geri dönmez). Ağ yoksa ya da bir şey ters giderse eski
// sürümle açılır. Kapatmak: komut bölmesinde "ayar güncelleme kapalı" (ya da DISZORT_GUNCELLEME=0).
func acilistaGuncelle(ayar *Ayar) {
	if surum == "yerel" || depo == "" || os.Getenv("DISZORT_GUNCELLEME") == "0" || os.Getenv("DISZORT_GUNCELLENDI") == "1" ||
		(ayar != nil && ayar.OtoGuncellemeKapali) {
		return
	}
	s, err := sonSurumSureli(5 * time.Second)
	if err != nil || !yeniMi(s) {
		return
	}
	fmt.Printf("Diszort güncelleniyor: %s → %s\n", surum, s.Surum)
	if _, err := guncelle(s, func(m string) { fmt.Println(m) }); err != nil {
		fmt.Fprintln(os.Stderr, "Güncellenemedi ("+err.Error()+"); bu sürümle açılıyor.")
		return
	}
	if err := yenidenBaslat(); err != nil {
		fmt.Fprintln(os.Stderr, "Yeniden başlatılamadı:", err)
	}
}

// ---------------------------------------------------------------- küçük yardımcılar

func urlCoz(s string) (*url.URL, error) { return url.Parse(s) }

// urlAc: %20 gibi kaçışlar ("+" olduğu gibi kalır: dosya adında ve anahtarda boşluk demek değildir).
func urlAc(s string) string {
	if v, err := url.PathUnescape(s); err == nil {
		return v
	}
	return s
}
