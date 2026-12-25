#!/bin/sh
# surum.json: sürümün adı ve yayınlanan dosyaların özetleri. Sunucu ve terminal istemcisi yeni sürüm var mı
# diye buna bakar, indirdiğini bununla doğrular (yenisurum.go).
# Kullanım: SURUM=… COMMIT=… sh yenisurum/surum.sh <klasör>
set -eu
cd "$1"
{
	printf '{\n\t"surum": "%s",\n\t"commit": "%s",\n\t"sha256": {\n' "$SURUM" "$COMMIT"
	sha256sum diszort-* | sed 's/^\([0-9a-f]*\)  \(.*\)$/\t\t"\2": "\1",/; $s/,$//'
	printf '\t}\n}\n'
} >surum.json
