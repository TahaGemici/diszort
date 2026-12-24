#!/bin/sh
# surum.json: sürümün adı ve yayınlanan dosyaların özetleri. kur.sh ve terminal istemcisi yeni sürüm var
# mı diye buna bakar, indirdiklerini bununla doğrular. Kullanım: SURUM=… COMMIT=… sh kurulum/surum.sh <klasör>
set -eu
cd "$1"
{
	printf '{\n\t"surum": "%s",\n\t"commit": "%s",\n\t"sha256": {\n' "$SURUM" "$COMMIT"
	sha256sum diszort-* | sed 's/^\([0-9a-f]*\)  \(.*\)$/\t\t"\2": "\1",/; $s/,$//'
	printf '\t}\n}\n'
} >surum.json
