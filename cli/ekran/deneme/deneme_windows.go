// Package deneme: Go denemelerinin yakalayacağı ekran (yalnızca _test.go dosyaları kullanır).
package deneme

import "testing"

// Ekran: Windows'ta denemeler açık masaüstünü yakalar.
func Ekran(t *testing.T) { t.Helper() }
