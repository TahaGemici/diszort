#!/bin/sh
# Terminal istemcisinin Windows sürümü (tek dosya), Linux'ta mingw-w64 ile derlenir:
# cikti/diszort-windows-x64.exe ve cikti/surum.json (özet). Linux'unki: cli/derle.sh.
# Gerekenler (Ubuntu): Go ve
#   sudo apt install gcc-mingw-w64-x86-64 g++-mingw-w64-x86-64 dpkg-dev nasm make wabt
# Ortam değişkenleri: SURUM (vYY.AA.GG_SS_DD), COMMIT, DEPO (güncelleme için), CIKTI (klasör), KITAPLIK (gömülen C
# kitaplıkları; yoksa oraya derlenir), DENEME=1 (go vet + Windows'ta çalıştırılacak Go denemeleri:
# cikti/windows-deneme/*.test.exe).
set -e
KOK=$(cd "$(dirname "$0")/../.." && pwd)
SURUM=${SURUM:-yerel}
COMMIT=${COMMIT:-$(git -C "$KOK" rev-parse --short=7 HEAD 2>/dev/null || true)}
DEPO=${DEPO:-TahaGemici/diszort}
CIKTI=${CIKTI:-$KOK/cikti}
KITAPLIK=${KITAPLIK:-$CIKTI/windows-kitaplik}
H=x86_64-w64-mingw32
mkdir -p "$CIKTI"
CIKTI=$(cd "$CIKTI" && pwd)
sh "$KOK/cli/windows/kitapliklar.sh" "$KITAPLIK"
KITAPLIK=$(cd "$KITAPLIK" && pwd)
sh "$KOK/cli/gurultu/uret.sh"
cd "$KOK/cli"

# Dosyanın simgesi ve Özellikler penceresinde (ses karıştırıcısında, Görev Yöneticisi'nde) görünen adı.
# Sayı olarak sürüm: v26.12.05_09_30 → 26,12,5,930 (baştaki sıfırlar sekizlik sayı demektir: atılır).
SAYI=$(printf '%s\n' "$SURUM" | sed -n 's/^v\([0-9]*\)\.\([0-9]*\)\.\([0-9]*\)_\([0-9]*\)_\([0-9]*\)$/\1,\2,\3,\4\5/p' | sed 's/,0*\([0-9]\)/,\1/g')
$H-windres -c 65001 -O coff -o kaynak_windows_amd64.syso <<KAYNAK
1 ICON "$KOK/web/favicon.ico"
1 24 "$KOK/cli/windows/diszort.manifest"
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

export GOOS=windows GOARCH=amd64 CGO_ENABLED=1 CC=$H-gcc-posix CXX=$H-g++-posix
export CGO_CFLAGS="-O2 -I$KITAPLIK/include -I$KITAPLIK/include/opus" CGO_LDFLAGS="-O2 -L$KITAPLIK/lib"
EXE=$CIKTI/diszort-windows-x64.exe
go build -trimpath -ldflags "-s -w -X main.surum=$SURUM -X main.commit=$COMMIT -X main.depo=$DEPO -extldflags '-static'" -o "$EXE" .

# Açılışta yüklenen DLL'ler yalnızca Windows'un "KnownDLLs" listesinden olmalı: ötekiler önce programın kendi
# klasöründe aranır; orası çoğu zaman İndirilenler'dir, oraya bırakılmış bir DLL yüklenirdi. Başka bir DLL
# gerekiyorsa kodda System32'den yüklenir (LoadLibraryExW).
FAZLA=$($H-objdump -p "$EXE" | sed -n 's/^\tDLL Name: //p' | grep -Eixv 'kernel32\.dll|user32\.dll|gdi32\.dll|ole32\.dll|msvcrt\.dll|api-ms-win-crt-.*\.dll' || true)
if [ -n "$FAZLA" ]; then
	echo "beklenmeyen DLL:" $FAZLA >&2
	rm -f "$EXE"
	exit 1
fi

if [ "$DENEME" = 1 ]; then
	go vet ./...
	rm -rf "$CIKTI/windows-deneme"
	mkdir "$CIKTI/windows-deneme"
	go test -c -trimpath -ldflags "-extldflags '-static'" -o "$CIKTI/windows-deneme/" ./...
fi
SURUM=$SURUM COMMIT=$COMMIT sh "$KOK/yenisurum/surum.sh" "$CIKTI"
echo "$EXE: $(du -h "$EXE" | cut -f1) ($SURUM, $COMMIT)"
