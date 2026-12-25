#!/bin/sh
# Kurulum betiğini (kurulum/kur.sh) gerçek systemd'de baştan sona dener: Docker'lı eski kurulumdan geçiş,
# açılmayan sürümden geri dönüş, otomatik güncelleme, belirli sürüm, bozuk paket, düzgün kapanma, kaldırma.
# GitHub yerine yerel bir HTTP sunucusundan indirilir.
#
#   sudo sh test/kurulum.sh cikti/diszort-sunucu-linux-x64.tar.gz
#
# Makineye Diszort'u kurar, bitince siler (/opt/diszort, /var/lib/chat); Docker'ı kapatıp yeniden açar:
# yalnızca CI'da ya da boş bir makinede çalıştır. Diszort kuruluysa ya da Docker'da başka konteyner varsa
# başlamaz. Docker yoksa geçiş denenmez.
set -eu
KOK=$(cd "$(dirname "$0")/.." && pwd)
SUNUCU_PAKETI=$1
unset PAKET # verilseydi kur.sh onu kurardı; burada hep indirmeli
IMAJ=${KONTEYNER_IMAJI:-debian:trixie-slim} # eski sunucunun içinde çalışacağı konteyner
VERI=/var/lib/chat
SAGLIK=http://127.0.0.1:8080/saglik
ILK_ANAHTAR=$(printf 'a1b2c3d4%.0s' 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16)
DOCKER=
! docker info >/dev/null 2>&1 || DOCKER=1
if [ -e "$VERI" ] || [ -e /opt/diszort ] || { [ -n "$DOCKER" ] && [ -n "$(docker ps -aq)" ]; }; then
	echo "Diszort kurulu ya da Docker'da konteyner var; deneme yalnızca boş makinede çalışır."
	exit 1
fi

T=$(mktemp -d)
chmod 755 "$T"
HTTP_PID=
trap 'kill $HTTP_PID 2>/dev/null || true; rm -rf "$T"' EXIT
trap 'exit 1' INT TERM

basarisiz=0
denetle() { # $1: açıklama, gerisi: doğru olması gereken komut
	ACIKLAMA=$1
	shift
	if "$@"; then
		echo "ok   $ACIKLAMA"
	else
		echo "HATA $ACIKLAMA"
		basarisiz=1
	fi
}
degil() { ! "$@"; }
esit() { [ "$1" = "$2" ] || { echo "     \"$1\", beklenen \"$2\""; return 1; }; }
iceriyor() { printf '%s\n' "$1" | grep -qF -- "$2" || { printf '%s\n' "$1" | sed 's/^/     | /'; return 1; }; }

saglik() { curl -fsS --max-time 5 "$SAGLIK" 2>/dev/null; }
surum() { saglik | sed -n 's/.*"surum":"\([^"]*\)".*/\1/p'; }
sayi() { saglik | sed -n "s/.*\"$1\":\([0-9]*\).*/\1/p"; }
pid() { systemctl show -p MainPID --value diszort; }
calisiyor() { # $1 sürümü en çok 20 sn içinde yanıt veriyor mu
	i=0
	until [ "$(surum)" = "$1" ]; do
		i=$((i + 1))
		[ "$i" -lt 100 ] || return 1
		sleep 0.2
	done
}
# istemci: ilk anahtarla girer, $1 iletisini gönderir, $2 türünde yanıt gelince (ayrılmadan) kapanır.
istemci() {
	ILK_ANAHTAR=$ILK_ANAHTAR "$T/paket/diszort/node" -e "
		const ws = new WebSocket('ws://127.0.0.1:8080/rtc');
		ws.onopen = () => ws.send(JSON.stringify({ type: 'giris', id: 'deneme', anahtar: process.env.ILK_ANAHTAR }));
		ws.onmessage = (e) => {
			const { type } = JSON.parse(e.data);
			if (type === 'hazir') ws.send(JSON.stringify($1));
			if (type === '$2') process.exit(0);
		};
		setTimeout(() => process.exit(1), 5000);"
}

# ---------------------------------------------------------------- yerel "GitHub"

mkdir -p "$T/paket" "$T/www/latest"
tar -xzf "$SUNUCU_PAKETI" -C "$T/paket"
# yayinla: $1 (vYY.AA.GG-commit) son sürüm olur. $2: "bozuk" (sunucusu açılmaz) | "ozetsiz" (özeti tutmaz)
yayinla() {
	Y=$T/www/download/${1%-*}
	mkdir -p "$Y"
	echo "$1" >"$T/paket/diszort/SURUM"
	cp "$KOK/sunucu/sunucu.js" "$T/paket/diszort/sunucu/sunucu.js"
	[ "${2:-}" != bozuk ] || echo "console.error('bozuk sürüm'); process.exit(1);" >"$T/paket/diszort/sunucu/sunucu.js"
	tar -C "$T/paket" -cf - diszort | gzip -1 >"$Y/diszort-sunucu-linux-x64.tar.gz"
	(SURUM=${1%-*} COMMIT=${1#*-} sh "$KOK/kurulum/surum.sh" "$Y")
	[ "${2:-}" != ozetsiz ] || echo bozuldu >>"$Y/diszort-sunucu-linux-x64.tar.gz"
	cp "$KOK/kurulum/kur.sh" "$Y/"
	ln -sfn "../download/${1%-*}" "$T/www/latest/download"
}
PORT=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')
(cd "$T/www" && exec python3 -m http.server "$PORT" --bind 127.0.0.1) >/dev/null 2>&1 &
HTTP_PID=$!
export DISZORT_YAYIN="http://127.0.0.1:$PORT"
kur() { sh "$KOK/kurulum/kur.sh" "$@" 2>&1; }
# guncelleyici: zamanlayıcının çalıştırdığı hizmeti çalıştırır, günlüğünü yazar.
guncelleyici() {
	systemctl start diszort-guncelle.service 2>/dev/null || true
	journalctl --sync
	journalctl "_SYSTEMD_INVOCATION_ID=$(systemctl show -p InvocationID --value diszort-guncelle.service)" -o cat --no-pager
}

# ---------------------------------------------------------------- Docker'lı eski kurulumdan geçiş

yayinla v26.12.02-bbbbbbb
if [ -n "$DOCKER" ]; then
	ESKI_IMAJ=ghcr.io/deneme/diszort:latest
	docker image inspect "$IMAJ" >/dev/null 2>&1 || docker pull -q "$IMAJ"
	docker tag "$IMAJ" "$ESKI_IMAJ"
	cp -r "$T/paket/diszort" "$T/eski"
	echo v26.11.25-0000000 >"$T/eski/SURUM"
	mkdir -p "$VERI"
	printf '# değiştirince:  sudo docker restart diszort\nMAX_KISI=7\nPORT=8080  # Caddy buraya\nILK_ANAHTAR=%s\nGIRIS_ARALIK_MS=0\n' "$ILK_ANAHTAR" >"$VERI/.env"
	echo 'services: {}' >"$VERI/docker-compose.yml"
	chown -R 1000:1000 "$VERI"
	docker run -d --name diszort --network host --restart unless-stopped --user 1000:1000 -v "$VERI:/veri" -v "$T/eski:/program:ro" \
		-e AYAR_DOSYASI=/veri/.env -e VERI_KLASORU=/veri "$ESKI_IMAJ" /program/node /program/sunucu/sunucu.js >/dev/null
	calisiyor v26.11.25-0000000 || { docker logs diszort; exit 1; }
	istemci "{ type: 'yazi', kanal: 'genel', metin: 'taşınacak mesaj' }" yazi
	# Eski güncelleyici kur.sh'yi argümansız, systemd'nin altında çalıştırır.
	eski_guncelleyici() { systemd-run -q --wait --pipe --setenv=DISZORT_YAYIN="$DISZORT_YAYIN" sh "$KOK/kurulum/kur.sh" 2>&1; }

	yayinla v26.12.01-aaaaaaa bozuk
	CIKTI=$(eski_guncelleyici) || CIKTI="hata verdi: $CIKTI"
	denetle "geçiş: yeni sürüm açılmazsa hata verir, nedenini yazar" iceriyor "$(echo "$CIKTI" | tr '\n' ' ')" "bozuk sürüm"
	denetle "geçiş: eski konteynere dönülür" calisiyor v26.11.25-0000000
	denetle "geçiş: veriler yine konteynerin kullanıcısında" esit "$(stat -c %u "$VERI/sohbet.db")" 1000
	BASLADI=$(docker inspect -f '{{.State.StartedAt}}' diszort)
	denetle "geçiş: açılmayan sürüm bir daha denenmez" iceriyor "$(eski_guncelleyici)" "açılmamıştı"
	denetle "geçiş: konteynere dokunulmadı" esit "$(docker inspect -f '{{.State.StartedAt}}' diszort)" "$BASLADI"

	yayinla v26.12.02-bbbbbbb
	mkdir "$T/kesen"
	printf '#!/bin/sh\n%s "$@" || exit\n[ "$1" != stop ] || kill -KILL $PPID\n' "$(command -v docker)" >"$T/kesen/docker"
	chmod +x "$T/kesen/docker"
	(PATH="$T/kesen:$PATH" && kur >/dev/null 2>&1) || true
	denetle "geçiş: konteyner durunca elektrik kesilirse yeni hizmet açılışta çalışır" esit \
		"$(docker inspect -f '{{.State.Running}}' diszort) $(systemctl is-enabled diszort) $(cat /opt/diszort/simdi/SURUM)" "false enabled v26.12.02-bbbbbbb"
	systemctl disable diszort 2>/dev/null
	docker start diszort >/dev/null
	calisiyor v26.11.25-0000000

	CIKTI=$(eski_guncelleyici) || CIKTI="hata verdi: $CIKTI"
	denetle "geçiş: Docker kapatıldı" iceriyor "$CIKTI" "Docker kapatıldı"
	denetle "geçiş: makine açılınca da açılmaz" esit "$(systemctl is-active docker) $(systemctl is-enabled docker.service docker.socket | tr '\n' ' ')" "inactive disabled disabled "
	denetle "geçiş: ayarlar duruyor, içindeki komut güncellendi" esit "$(head -n 2 "$VERI/.env" | tr '\n' '|')" "# değiştirince:  sudo systemctl restart diszort|MAX_KISI=7|"
	denetle "geçiş: compose dosyası silindi" degil test -e "$VERI/docker-compose.yml"
	systemctl start docker
	denetle "geçiş: konteyner ve imajı silindi" esit "$(docker ps -aq)$(docker images -q ghcr.io/deneme/diszort)" ""
	systemctl stop docker.socket docker
else
	echo "atla Docker'dan geçiş (Docker yok)"
	ILK_ANAHTAR=$ILK_ANAHTAR GIRIS_ARALIK_MS=100 kur
	istemci "{ type: 'yazi', kanal: 'genel', metin: 'kalacak mesaj' }" yazi
fi
denetle "hizmet çalışıyor" calisiyor v26.12.02-bbbbbbb
denetle "mesaj duruyor" esit "$(sayi mesaj)" 1

# ---------------------------------------------------------------- hizmet

denetle "coturn çalışıyor, kendi hizmeti kapalı" iceriyor "$(systemctl is-active coturn) $(saglik)" 'inactive {"durum":"tamam"'
denetle "coturn yanıt veriyor" iceriyor "$(saglik)" '"turn":"çalışıyor"'
denetle "sunucu ve coturn ayrıcalıksız kullanıcıyla" esit "$(ps -o user:20=,args= --ppid "$(pid)" -p "$(pid)" | awk '{ printf "%s %s ", $1, $2 }')" "diszort /opt/diszort/simdi/node diszort turnserver "
denetle "veri klasörü yalnızca ona açık" esit "$(stat -c '%U %a' "$VERI")" "diszort 700"
denetle "birimler geçerli" esit "$(systemd-analyze verify /etc/systemd/system/diszort.service /etc/systemd/system/diszort-guncelle.service /etc/systemd/system/diszort-guncelle.timer 2>&1 | grep diszort)" ""
denetle "otomatik güncelleme açık" esit "$(systemctl is-active diszort-guncelle.timer) $(systemctl is-enabled diszort-guncelle.timer)" "active enabled"

PID=$(pid)
pkill -KILL -x turnserver
sleep 1
denetle "coturn çökünce ikisi birden yeniden başlar" calisiyor v26.12.02-bbbbbbb
denetle "(gerçekten yeniden başladı)" degil test "$(pid)" = "$PID"

systemctl stop diszort
journalctl --sync
denetle "durdurunca düzgün kapanır" iceriyor "$(systemctl show -p ExecMainStatus --value diszort) $(journalctl -u diszort -n 5 -o cat --no-pager)" "Kapanıyor (SIGTERM)"
denetle "çıkış kodu 0, coturn geride kalmaz" esit "$(systemctl show -p ExecMainStatus --value diszort) $(pgrep -x turnserver)" "0 "
yayinla v26.12.03-ccccccc
denetle "elle durdurulmuşsa güncellenmez" iceriyor "$(guncelleyici)" "elle durdurulmuş"
chown -R root: "$VERI" # yedek root olarak geri konmuş gibi
systemctl start diszort
denetle "root'un geri koyduğu verilerle açılır" calisiyor v26.12.02-bbbbbbb

# ---------------------------------------------------------------- güncelleme

mkdir /opt/diszort/yabanci # bizim olmayan klasöre dokunulmamalı
echo OTOMATIK_GUNCELLEME=0 >>"$VERI/.env"
denetle "OTOMATIK_GUNCELLEME=0 iken güncellenmez" iceriyor "$(guncelleyici)" "otomatik güncelleme kapalı"
sed -i '/^OTOMATIK_GUNCELLEME=/d' "$VERI/.env"
istemci "{ type: 'ses-gir', kanal: 'sesli-sohbet' }" ses-girdi
denetle "sesli kanalda biri varken güncellenmez" iceriyor "$(guncelleyici)" "sesli kanalda 1 kişi var"
systemctl restart diszort
calisiyor v26.12.02-bbbbbbb

yayinla v26.12.03-ccccccc bozuk
CIKTI=$(guncelleyici)
denetle "açılmayan sürümden öncekine dönülür" iceriyor "$CIKTI" "v26.12.03-ccccccc açılmadı (nedeni yukarıda); v26.12.02-bbbbbbb sürümüne dönüldü."
denetle "önceki sürüm çalışıyor" calisiyor v26.12.02-bbbbbbb
PID=$(pid)
denetle "açılmayan sürüm bir daha denenmez" iceriyor "$(guncelleyici)" "açılmamıştı"
yayinla v26.12.04-ddddddd ozetsiz
denetle "özeti tutmayan paket kurulmaz" iceriyor "$(guncelleyici)" "özeti tutmuyor"
echo v26.12.04-ddddddd >/opt/diszort/acilmayan
denetle "açılmayan sürüm elle yeniden denenebilir (systemd'nin açtığı kabukta da)" iceriyor "$(INVOCATION_ID=1 kur)" "özeti tutmuyor"
denetle "bu arada hizmet yeniden başlamadı" esit "$(pid)" "$PID"

yayinla v26.12.04-eeeeeee
denetle "otomatik güncelleme (aynı gün, başka commit)" iceriyor "$(guncelleyici)" "güncelleniyor: v26.12.02-bbbbbbb -> v26.12.04-eeeeeee"
denetle "yeni sürüm çalışıyor, mesaj duruyor" esit "$(surum) $(sayi mesaj)" "v26.12.04-eeeeeee 1"
denetle "sürümlerden yalnızca çalışan kaldı" esit "$(find /opt/diszort -mindepth 1 -maxdepth 1 -printf '%f\n' | LC_ALL=C sort | tr '\n' ' ')" "guncelle simdi v26.12.04-eeeeeee yabanci "
PID=$(pid)
guncelleyici >/dev/null
denetle "yeni sürüm yokken dokunulmaz" esit "$(pid)" "$PID"
ln -sfn ../download/v26.12.02 "$T/www/latest/download" # aynı gün yeniden yayınlanırken kısa süre böyledir
denetle "son sürüm çalışandan eski görünürse geri dönülmez" iceriyor "$(guncelleyici) $(surum)" "eski; dokunulmadı v26.12.04-eeeeeee"
ln -sfn ../download/v26.12.04 "$T/www/latest/download"

mkdir -p "$T/www/download/v26.11.25"
printf '{\n\t"surum": "v26.11.25",\n\t"commit": "0000000",\n\t"sha256": {\n\t\t"diszort-linux-x64": "00"\n\t}\n}\n' >"$T/www/download/v26.11.25/surum.json"
CIKTI=$(kur -s v26.11.25) || true
denetle "Docker'lı eski sürüme dönülemeyeceği söylenir" iceriyor "$CIKTI" "Docker'lı eski bir sürüm"
kur -s v26.12.02 >/dev/null
denetle "belirli bir sürüme dönülür, otomatik güncelleme kapanır" esit "$(surum) $(systemctl is-active diszort-guncelle.timer) $(systemctl is-enabled diszort-guncelle.timer)" "v26.12.02-bbbbbbb inactive disabled"
printf 'TANI=0' >>"$VERI/.env" # elle düzenlenmiş: son satırında satır sonu yok
# http_proxy tanımlı makinede de: sağlık sorusu vekile gitmemeli (9. kapıda kimse yok).
MAX_KULLANICI=9 http_proxy=http://127.0.0.1:9 no_proxy=localhost DISZORT_YAYIN="http://localhost:$PORT" kur >/dev/null || true
denetle "argümansız çalıştırınca son sürüm ve otomatik güncelleme" esit "$(surum) $(systemctl is-active diszort-guncelle.timer)" "v26.12.04-eeeeeee active"
denetle "ayarlar korunur, ortamda verilen yazılır (son satıra yapışmaz)" esit "$(grep -c '^ILK_ANAHTAR=' "$VERI/.env") $(grep '^TANI=' "$VERI/.env") $(grep '^MAX_KULLANICI=' "$VERI/.env")" "1 TANI=0 MAX_KULLANICI=9"

# ---------------------------------------------------------------- kaldırma (README'deki komutlar)

KALDIR=$(sed -n '/^sudo systemctl disable --now diszort$/,/^```/p' "$KOK/README.md" | sed -e '/^```/d' -e 's/^sudo //')
printf '%s\n' "$KALDIR" | sh -e >"$T/kaldir" 2>&1 || cat "$T/kaldir"
denetle "kaldırınca bir şey kalmaz" esit "$(ls -d /opt/diszort "$VERI" /etc/systemd/system/*diszort* /etc/systemd/system/*/*diszort* 2>/dev/null; getent passwd diszort; pgrep -x turnserver)" ""
[ -z "$DOCKER" ] || systemctl enable --now containerd docker.socket docker >/dev/null 2>&1

[ "$basarisiz" = 0 ] && echo "Kurulum denemeleri geçti." || { echo "Kurulum denemeleri BAŞARISIZ."; exit 1; }
