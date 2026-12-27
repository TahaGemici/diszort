package ses

// Yankı engelleme (web'deki "yankı engelleme" seçeneği; tarayıcı bunu kendi yankı engelleyicisiyle
// yapar): hoparlörle konuşan birinin mikrofonu kanaldakilerin sesini de alır; engellenmezse onlar
// kendi seslerini geri duyar. CLI ne çaldığını tam olarak bilir: çalınan ses (karıştırıcının çıkışı)
// gecikmesine göre hizalanıp mikrofondan uyarlamalı süzgeçle çıkarılır (SpeexDSP, 200 ms kuyruk),
// kalan yankı ayrıca bastırılır. Varsayılan kapalı (kulaklıkta gerekmez, kapalıyken ses daha doğal).
//
// Süzgeç ancak çalınanla yankısı arasındaki süre sabitse ve yankı çalınandan sonra geliyorsa oturur
// (yankiEngeli.esle).

/*
#cgo linux LDFLAGS: -Wl,-Bstatic -lspeexdsp -Wl,-Bdynamic -lm
#cgo windows LDFLAGS: -lspeexdsp -lm
#include <stdlib.h>
#include <speex/speex_echo.h>
#include <speex/speex_preprocess.h>

typedef struct { SpeexEchoState *e; SpeexPreprocessState *p; } yanki;

static void yanki_kapat(yanki *y) {
	if (y->e) speex_echo_state_destroy(y->e);
	if (y->p) speex_preprocess_state_destroy(y->p);
	free(y);
}

static yanki *yanki_kur(int cerceve, int kuyruk, int hiz) {
	yanki *y = (yanki *)calloc(1, sizeof(yanki));
	if (!y) return NULL;
	y->e = speex_echo_state_init(cerceve, kuyruk);
	y->p = speex_preprocess_state_init(cerceve, hiz);
	if (!y->e || !y->p) {
		yanki_kapat(y);
		return NULL;
	}
	speex_echo_ctl(y->e, SPEEX_ECHO_SET_SAMPLING_RATE, &hiz);
	int kapali = 0;
	speex_preprocess_ctl(y->p, SPEEX_PREPROCESS_SET_DENOISE, &kapali); // gürültüyü RNNoise bastırır
	speex_preprocess_ctl(y->p, SPEEX_PREPROCESS_SET_AGC, &kapali);
	speex_preprocess_ctl(y->p, SPEEX_PREPROCESS_SET_ECHO_STATE, y->e);
	return y;
}

static void yanki_isle(yanki *y, const short *mik, const short *uzak, short *cikis) {
	speex_echo_cancellation(y->e, mik, uzak, cikis);
	speex_preprocess_run(y->p, cikis);
}
*/
import "C"

import (
	"errors"
	"slices"
	"sync"
	"unsafe"
)

const (
	yankiCerceve = 480 // 10 ms
	yankiPay     = 960 // çalınan ses süzgece kuyruğun gerektirdiğinden 20 ms erken verilir
)

// yankiEngeli: çalınan sesin halkası + Speex durumu.
type yankiEngeli struct {
	mu               sync.Mutex
	y                *C.yanki
	halka            [][]int16 // son ~1 sn'de çalınan bloklar (tek kanal)
	yazilan          int       // toplam yazılan blok
	gecikme          int       // yazılan blok en erken bu kadar blok sonra duyulur
	gelen            int       // mikrofondan gelen blok
	fark             int       // mikrofonun n. bloğuna çalınanın n+fark. bloğu verilir
	farklar          []int     // blokların varış anlarına göre fark (son ~1 sn)
	mik, uzak, cikis []int16
}

func yeniYankiEngeli() (*yankiEngeli, error) {
	y := C.yanki_kur(yankiCerceve, 48000/5, 48000)
	if y == nil {
		return nil, errors.New("yankı engelleyici kurulamadı")
	}
	e := &yankiEngeli{y: y, halka: make([][]int16, 100)}
	for i := range e.halka {
		e.halka[i] = make([]int16, yankiCerceve)
	}
	e.mik = make([]int16, yankiCerceve)
	e.uzak = make([]int16, yankiCerceve)
	e.cikis = make([]int16, yankiCerceve)
	return e, nil
}

func kirp16(v float32) int16 {
	x := v * 32767
	if x > 32767 {
		return 32767
	}
	if x < -32768 {
		return -32768
	}
	return int16(x)
}

// calindi: hoparlöre yazılan 10 ms (iki kanal, 480 çerçeve); kuyruk: ses sunucusunda çalınmayı bekleyen
// ses (çerçeve). Gecikmenin kesin bilinen kısmı yalnızca budur; çıkışın, havanın ve mikrofonunki süzgece
// kalır. Sunucu istenen tamponun hepsini kuyrukta tutmaz (150 ms isteyince 85 ms): istenene göre
// hizalamak, takılma yüzünden tampon büyüyünce çalınanı yankısından sonra veriyordu.
func (e *yankiEngeli) calindi(blok []float32, kuyruk int) {
	e.mu.Lock()
	defer e.mu.Unlock()
	h := e.halka[e.yazilan%len(e.halka)]
	for i := 0; i < yankiCerceve && 2*i+1 < len(blok); i++ {
		h[i] = kirp16((blok[2*i] + blok[2*i+1]) / 2)
	}
	e.yazilan++
	if g := min(max(0, kuyruk-yankiPay)/yankiCerceve, len(e.halka)/2); g != e.gecikme {
		e.gecikme = g
		e.farklar = e.farklar[:0]
	}
}

// esle: mikrofonun sıradaki bloğuna çalınanın kaçıncı bloğu verilecek? İki akış da kesintisiz ve aynı
// hızda akar: aralarındaki fark sabittir, her blokta bir sonrakine geçilir. Blokların bize varış anı ise
// oynar (ses sunucusu birkaçını birden ister ya da getirir, işlemci meşgulken geç kalınır); bloğu varış
// anına göre seçmek aynı bloğu iki kez verip sonrakini atlıyor, yankı her seferinde 10 ms yer
// değiştirdiği için süzgeç oturmuyordu. Varış anları yalnızca farkı bulmaya yarar: son bir saniyenin
// ortancası iki blok saparsa (çıkış yeniden açıldı, iki aygıtın saati ayrıştı) fark düzeltilir.
func (e *yankiEngeli) esle() int {
	const ilk, pencere = 20, 100
	e.gelen++
	f := e.yazilan - 1 - e.gecikme - e.gelen
	if len(e.farklar) == 0 {
		e.fark = f
	}
	if len(e.farklar) < pencere {
		e.farklar = append(e.farklar, f)
	} else {
		e.farklar[e.gelen%pencere] = f
	}
	if n := len(e.farklar); n == ilk || n == pencere && e.gelen%10 == 0 {
		sirali := slices.Sorted(slices.Values(e.farklar))
		if s := sirali[n/2] - e.fark; n == ilk || s >= 2 || s <= -2 {
			e.fark = sirali[n/2]
		}
	}
	return e.gelen + e.fark
}

// isle: mikrofonun 10 ms'si (tek kanal, yerinde).
func (e *yankiEngeli) isle(mik []float32) {
	if len(mik) != yankiCerceve {
		return
	}
	e.mu.Lock()
	if i := e.esle(); i >= 0 && i < e.yazilan && e.yazilan-i < len(e.halka) {
		copy(e.uzak, e.halka[i%len(e.halka)])
	} else {
		clear(e.uzak)
	}
	e.mu.Unlock()
	for k, v := range mik {
		e.mik[k] = kirp16(v)
	}
	C.yanki_isle(e.y, (*C.short)(unsafe.Pointer(&e.mik[0])), (*C.short)(unsafe.Pointer(&e.uzak[0])), (*C.short)(unsafe.Pointer(&e.cikis[0])))
	for k, v := range e.cikis {
		mik[k] = float32(v) / 32768
	}
}

func (e *yankiEngeli) kapat() {
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.y != nil {
		C.yanki_kapat(e.y)
		e.y = nil
	}
}
