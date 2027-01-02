#!/bin/sh
# Windows programını tek dosya olarak derler (Linux'ta da Windows'ta da): cikti/diszort-windows-x64.exe ve
# cikti/surum.json (özet).
# Gerekenler: Go ve windres (Ubuntu: sudo apt install binutils-mingw-w64-x86-64).
# Ortam değişkenleri: SURUM (vYY.AA.GG_SS_DD), COMMIT, DEPO (güncelleme için), CIKTI (klasör).
set -e
KOK=$(cd "$(dirname "$0")/../.." && pwd)
SURUM=${SURUM:-yerel}
COMMIT=${COMMIT:-$(git -C "$KOK" rev-parse --short=7 HEAD 2>/dev/null || true)}
DEPO=${DEPO:-TahaGemici/diszort}
CIKTI=${CIKTI:-$KOK/cikti}
mkdir -p "$CIKTI"
CIKTI=$(cd "$CIKTI" && pwd)
cd "$KOK/gui/windows"

# Dosyanın simgesi ve Özellikler penceresinde (Görev Yöneticisi'nde, görev çubuğunda) görünen adı.
# Sayı olarak sürüm: v26.12.05_09_30 → 26,12,5,930 (baştaki sıfırlar sekizlik sayı demektir: atılır).
SAYI=$(printf '%s\n' "$SURUM" | sed -n 's/^v\([0-9]*\)\.\([0-9]*\)\.\([0-9]*\)_\([0-9]*\)_\([0-9]*\)$/\1,\2,\3,\4\5/p' | sed 's/,0*\([0-9]\)/,\1/g')
WINDRES=$(command -v x86_64-w64-mingw32-windres || command -v windres)
"$WINDRES" --preprocessor=cat --preprocessor-arg= -c 65001 -O coff -o kaynak_windows_amd64.syso <<KAYNAK
1 ICON "../../web/favicon.ico"
1 24 "diszort.manifest"
1 VERSIONINFO
FILEVERSION ${SAYI:-0,0,0,0}
PRODUCTVERSION ${SAYI:-0,0,0,0}
FILEOS 0x40004
FILETYPE 1
{
	BLOCK "StringFileInfo"
	{
		BLOCK "041f04b0"
		{
			VALUE "CompanyName", "Diszort"
			VALUE "FileDescription", "Diszort"
			VALUE "FileVersion", "$SURUM"
			VALUE "OriginalFilename", "diszort-windows-x64.exe"
			VALUE "ProductName", "Diszort"
			VALUE "ProductVersion", "$SURUM ($COMMIT)"
		}
	}
	BLOCK "VarFileInfo"
	{
		VALUE "Translation", 0x41f, 1200
	}
}
KAYNAK

GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -trimpath \
	-ldflags "-s -w -H windowsgui -X main.surum=$SURUM -X main.commit=$COMMIT -X main.depo=$DEPO" -o "$CIKTI/diszort-windows-x64.exe" .
SURUM=$SURUM COMMIT=$COMMIT sh "$KOK/yenisurum/surum.sh" "$CIKTI"
echo "$CIKTI/diszort-windows-x64.exe: $(du -h "$CIKTI/diszort-windows-x64.exe" | cut -f1) ($SURUM, $COMMIT)"
