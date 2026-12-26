// Diszort sunucusu: tek dosya, kurulumsuz. Çalıştırılınca yanındaki gruplar/ klasörünün her klasörü bir
// grup olur (grup.go);
//   - web sayfasını sunar (içine gömülüdür: web/),
//   - /rtc WebSocket'inde yazılı sohbeti iletir ve bir hafta saklar (SQLite), sesli kanallar için WebRTC
//     signaling yapar (mesh: ses ve ekran paylaşımı kişiler arasında P2P akar),
//   - dosya paylaşımında yalnızca aracıdır: dosya paylaşanın cihazında kalır, isteyen onu doğrudan
//     (WebRTC veri kanalıyla) alır; sunucu yalnızca sohbetteki kaydı (ad, boyut) tutar,
//   - içinde bir STUN/TURN sunucusu vardır (turn.go),
//   - kendini günceller, çökerse yeniden açar (bekci_linux.go).
//
// Yalnızca yazılı kanallar diske yazılır; ses/görüntü ve dosyaların içeriği sunucuya hiç gelmez.
// Kendi bilgisayarında:  go run ./sunucu  ->  http://127.0.0.1:8080
package main

import (
	"fmt"
	"log"
	"os"

	"github.com/TahaGemici/diszort/yenisurum"
)

// Derlemede verilir (sunucu/derle.sh).
var (
	surum  = "yerel"
	commit = ""
	depo   = "TahaGemici/diszort"
)

const yardim = `Diszort sunucusu %s

Çalıştır, http://127.0.0.1:8080'i aç. Bir gruba girmek isteyen bu terminalde sorulur (e/h); ilk kişi
buradan kabul edilir. Durdurmak: Ctrl+C.

Bu dosyanın yanında durur:
  gruplar/       her klasör bir gruptur; grup açmak: mkdir "gruplar/Grubun Adı"
  ayarlar.txt    isteğe bağlı ayarlar (AD=değer)

  --surum        sürümü yaz ve çık
`

func main() {
	if len(os.Args) > 1 {
		if os.Args[1] == "--surum" {
			fmt.Println(surum)
			return
		}
		fmt.Printf(yardim, surum)
		if os.Args[1] != "--yardim" && os.Args[1] != "--help" && os.Args[1] != "-h" {
			os.Exit(2)
		}
		return
	}
	klasor, err := programKlasoru()
	if err != nil {
		log.Fatal(err)
	}
	a, err := ayarlariOku(klasor)
	if bekciGerekli() {
		bekcilik(a, err, yenisurum.Calisan{Surum: surum, Commit: commit, Depo: depo})
		return
	}
	if err == nil {
		err = calistir(a)
	}
	if err != nil {
		log.Fatal(err)
	}
}
