// Package web: sayfanın dosyaları sunucu programının içine gömülür (tek dosya indirilir, yanında
// başka bir şey gerekmez).
package web

import "embed"

//go:embed *.html *.js *.css *.svg *.ico *.png *.webmanifest *.wasm *.txt
var Dosyalar embed.FS
