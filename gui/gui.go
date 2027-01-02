// Package gui: Windows (windows/) ve Linux (linux/) programlarının ortak sayfası: sunucunun adresini sorar.
package gui

import _ "embed"

// Sayfa: {{adres}} kutuda hazır duracak adres, {{ileti}} altında yazacak olan (ikisi de HTML olarak kaçırılmış).
//
//go:embed sayfa.html
var Sayfa string
