package ses

// Kayıplara karşı yedek (RED, RFC 2198): her ses paketi bir önceki Opus çerçevesinin kopyasını da
// taşır. Tarayıcılar (libwebrtc) yalnızca bir önceki çerçeveyi taşır; paket 1200 baytı geçmez.

// RedBlok: RED paketinin bir bloğu.
type RedBlok struct {
	PT       uint8
	Geri     uint32 // birincil bloğa göre zaman farkı (örnek)
	Veri     []byte
	Birincil bool
}

// RedCoz: RED yükünü bloklarına ayır (yedekler önce, birincil en sonda).
func RedCoz(yuk []byte) ([]RedBlok, bool) {
	var bloklar []RedBlok
	var boylar []int // yedeklerin; birincil yükün sonuna kadardır
	i := 0
	for ; i < len(yuk) && yuk[i]&0x80 != 0; i += 4 {
		if i+4 > len(yuk) || len(bloklar) == 8 {
			return nil, false
		}
		bloklar = append(bloklar, RedBlok{PT: yuk[i] & 0x7f, Geri: uint32(yuk[i+1])<<6 | uint32(yuk[i+2])>>2})
		boylar = append(boylar, int(yuk[i+2]&0x03)<<8|int(yuk[i+3]))
	}
	if i >= len(yuk) {
		return nil, false
	}
	birincil := RedBlok{PT: yuk[i], Birincil: true}
	i++
	for k, boy := range boylar {
		if i+boy > len(yuk) {
			return nil, false
		}
		bloklar[k].Veri = yuk[i : i+boy]
		i += boy
	}
	birincil.Veri = yuk[i:]
	return append(bloklar, birincil), true
}

// RedKur: birincil çerçeve ve (varsa) bir önceki çerçeveden RED yükü. onceki nil ise ya da sığmıyorsa
// yalnızca birincil blok gider (tarayıcılar da böyle yapar).
func RedKur(pt uint8, birincil, onceki []byte, geri uint32) []byte {
	y := make([]byte, 0, 5+len(onceki)+len(birincil))
	if len(onceki) == 0 || geri == 0 || geri > 0x3fff || len(onceki) > 0x3ff || cap(y) > 1200 {
		return append(append(y, pt), birincil...)
	}
	y = append(y, 0x80|pt, byte(geri>>6), byte(geri&0x3f)<<2|byte(len(onceki)>>8), byte(len(onceki)), pt)
	return append(append(y, onceki...), birincil...)
}
