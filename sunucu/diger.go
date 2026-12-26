//go:build !linux

package main

import (
	"io"

	"github.com/TahaGemici/diszort/yenisurum"
)

// Sunucu Linux içindir. Öbür sistemlerde yalnızca geliştirmek ve denemek için çalışır (go run ./sunucu):
// bekçi (çökünce yeniden açma, güncelleme) ve boş yer bilgisi yoktur.

func bekciGerekli() bool { return false }

func bekcilik(*ayarlar, error, yenisurum.Calisan) {}

func bekciyeYaz() io.Writer { return nil }

func terminalSinyalleri() {}

func bosAlan(string) *int64 { return nil }
