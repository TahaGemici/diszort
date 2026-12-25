#!/bin/sh
# Windows programına gömülen C kitaplıkları (Opus, VP8, libyuv, SpeexDSP): mingw-w64 ile statik derlenir.
#   sh cli/windows/kitapliklar.sh <klasör>      → <klasör>/include, <klasör>/lib
# Kaynaklar Ubuntu'nun kaynak paketleri: Linux derlemesindekiyle aynı sürümler, güvenlik yamalarıyla (libvpx);
# imzalarını ve özetlerini apt denetler. Sistemin apt ayarlarına dokunulmaz, root gerekmez.
# Gerekenler (Ubuntu): gcc-mingw-w64-x86-64 g++-mingw-w64-x86-64 dpkg-dev nasm make
set -e
[ -n "$1" ] || { echo "kullanım: $0 <klasör>" >&2; exit 1; }
mkdir -p "$1"
HEDEF=$(cd "$1" && pwd)
if [ -f "$HEDEF/tamam" ]; then
	echo "Windows kitaplıkları hazır: $HEDEF"
	exit 0
fi
H=x86_64-w64-mingw32
command -v $H-gcc >/dev/null && command -v $H-g++ >/dev/null || { echo "mingw-w64 gerekir: sudo apt install gcc-mingw-w64-x86-64 g++-mingw-w64-x86-64" >&2; exit 1; }
command -v dpkg-source >/dev/null && command -v nasm >/dev/null || { echo "dpkg-dev ve nasm gerekir: sudo apt install dpkg-dev nasm make" >&2; exit 1; }
IS=$(nproc 2>/dev/null || echo 2)
KAYNAK=$HEDEF/kaynak
rm -rf "$KAYNAK" "$HEDEF/include" "$HEDEF/lib"
mkdir -p "$KAYNAK" "$HEDEF/include" "$HEDEF/lib"

# --- kaynaklar: kendi klasöründe ayrı bir apt durumu
APT=$KAYNAK/apt
mkdir -p "$APT/listeler/partial" "$APT/onbellek/archives/partial" "$APT/kaynaklar"
cat >"$APT/kaynaklar/ubuntu.sources" <<KAYNAKLAR
Types: deb-src
URIs: http://archive.ubuntu.com/ubuntu/
Suites: $(. /etc/os-release && echo "$VERSION_CODENAME $VERSION_CODENAME-updates $VERSION_CODENAME-security")
Components: main universe
Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg
KAYNAKLAR
cat >"$APT/ayar" <<AYAR
Dir::Etc::sourcelist "/dev/null";
Dir::Etc::sourceparts "$APT/kaynaklar";
Dir::State::lists "$APT/listeler";
Dir::Cache "$APT/onbellek";
APT::Sandbox::User "";
#clear APT::Update::Post-Invoke;
#clear APT::Update::Post-Invoke-Success;
AYAR
apt-get -c "$APT/ayar" -qq update
# kaynak_al: Ubuntu kaynak paketini indirip yamalarıyla $KAYNAK/<ad>'a açar.
kaynak_al() {
	mkdir "$KAYNAK/$1.paket"
	(cd "$KAYNAK/$1.paket" && apt-get -c "$APT/ayar" -qq source --download-only "$1")
	dpkg-source --no-check -x "$KAYNAK/$1.paket"/*.dsc "$KAYNAK/$1" >"$KAYNAK/$1.log"
	echo "$1 $(sed -n 's/^Version: //p' "$KAYNAK/$1.paket"/*.dsc | head -n 1)" | tee -a "$HEDEF/surumler"
}
: >"$HEDEF/surumler"
for P in opus speexdsp libvpx libyuv; do kaynak_al "$P"; done

# derle: komutların çıktısı günlüğe; hata olursa sonu gösterilir.
derle() {
	AD=$1
	shift
	(cd "$KAYNAK/$AD" && "$@") >>"$KAYNAK/$AD.log" 2>&1 || {
		tail -n 40 "$KAYNAK/$AD.log" >&2
		echo "$AD derlenemedi" >&2
		exit 1
	}
}

derle opus ./configure --host=$H --prefix="$HEDEF" --disable-shared --enable-static --disable-doc --disable-extra-programs CFLAGS=-O2
derle opus make -j"$IS" install
derle speexdsp ./configure --host=$H --prefix="$HEDEF" --disable-shared --enable-static --disable-examples CFLAGS=-O2
derle speexdsp make -j"$IS" install

# Yalnızca VP8 kodlayıcı. AVX kapalı: GCC Windows'ta 32 baytlık yerel değişkenleri hizalayamaz
# (gcc.gnu.org/bugzilla/54412), kodlayıcı çöker; VP8'in hızlı yolları SSE2-SSE4.1.
derle libvpx env CROSS=$H- ./configure --target=x86_64-win64-gcc --prefix="$HEDEF" --as=nasm \
	--enable-static --disable-shared --disable-vp9 --disable-vp8-decoder --disable-examples --disable-tools \
	--disable-docs --disable-unit-tests --disable-webm-io --disable-libyuv --disable-install-srcs \
	--disable-avx --disable-avx2 --disable-avx512
derle libvpx make -j"$IS" install

# libyuv'un kendi derlemesi program ve testlerini de ister: yalnızca kitaplığın kaynakları.
mkdir "$KAYNAK/libyuv/o"
for F in "$KAYNAK"/libyuv/source/*.cc; do
	basename "$F" .cc
done | (cd "$KAYNAK/libyuv" && xargs -P "$IS" -I{} $H-g++ -O2 -fomit-frame-pointer -fno-exceptions -fno-rtti -DNDEBUG -Iinclude -c source/{}.cc -o o/{}.o) >>"$KAYNAK/libyuv.log" 2>&1 || {
	tail -n 40 "$KAYNAK/libyuv.log" >&2
	echo "libyuv derlenemedi" >&2
	exit 1
}
$H-ar rcs "$HEDEF/lib/libyuv.a" "$KAYNAK"/libyuv/o/*.o
cp -r "$KAYNAK/libyuv/include/." "$HEDEF/include/"
rm -rf "$KAYNAK"
touch "$HEDEF/tamam"
echo "Windows kitaplıkları derlendi: $HEDEF"
