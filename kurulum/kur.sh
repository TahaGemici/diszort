#!/bin/sh
# Diszort sunucusunu kurar, başlatır ve günceller (systemd hizmeti). Hepsi aynı komut:
#
#   curl -fsSL https://github.com/TahaGemici/diszort/releases/latest/download/kur.sh | sudo sh
#
# Son sürümün paketini indirip doğrular, ayarları koruyarak hizmeti başlatır; yeni sürüm açılmazsa
# öncekine döner. Eski Docker kurulumu varsa verisini devralır, sonra konteyneri kaldırır.
#   ... | sudo sh -s v26.12.25           belirli bir sürüme dön
#   sudo PAKET=<paket>.tar.gz sh kur.sh  yerel paketi kur (geliştirme; bkz. kurulum/paketle.sh)
#
# Sunucuya yazdıkları:
#   /var/lib/chat             ayarlar (.env) ve veritabanı. Güncellemede dokunulmaz.
#   /opt/diszort/<sürüm>      program (Node dahil); /opt/diszort/simdi çalışan sürümü gösterir
#   /opt/diszort/guncelle     otomatik güncelleme: açılışta ve saatte bir çalışır
#   /etc/systemd/system/diszort.service, diszort-guncelle.{service,timer}
# "diszort" adlı bir sistem kullanıcısı açar; coturn'ü (STUN/TURN) apt'ten kurar.
set -eu

# GitHub deposu (kullanici/depo). GitHub sürümü oluşturulurken workflow buraya gerçek adı yazar.
DEPO=

AD=diszort
VERI=/var/lib/chat
PROGRAM=/opt/diszort
BIRIM=/etc/systemd/system
PAKET_ADI=diszort-sunucu-linux-x64.tar.gz
YAYIN=${DISZORT_YAYIN:-${DEPO:+https://github.com/$DEPO/releases}} # DISZORT_YAYIN: başka indirme adresi (denemeler)

hata() {
	echo "kur.sh: $*" >&2
	exit 1
}

# alan: JSON metninden ($1) bir alanın ($2) değeri.
alan() {
	printf '%s\n' "$1" | sed -n "s|.*\"$2\": *\"\{0,1\}\([^\",}]*\).*|\1|p" | head -n 1
}

# ayar: .env'deki değer. Sunucu gibi okur: son satır geçerli; tırnak ve satır sonundaki yorum atılır.
ayar() {
	sed -nE "s/^[[:space:]]*$1[[:space:]]*=[[:space:]]*(.*[^[:space:]])?[[:space:]]*\$/\1/p" "$VERI/.env" 2>/dev/null | tail -n 1 |
		sed -e 's/^"\(.*\)"$/\1/' -e t -e "s/^'\(.*\)'\$/\1/" -e t -e 's/[[:space:]][[:space:]]*#.*$//'
}

# ayar_yaz: .env'de bir ayarı değiştirir, yoksa ekler.
ayar_yaz() {
	if grep -q "^$1=" "$VERI/.env"; then
		sed -i "s|^$1=.*|$1=$2|" "$VERI/.env"
	else
		# Elle düzenlenen dosyanın son satırı satır sonu olmadan bitebilir: yeni ayar ona yapışmasın.
		[ -z "$(tail -c 1 "$VERI/.env")" ] || echo >>"$VERI/.env"
		printf '%s=%s\n' "$1" "$2" >>"$VERI/.env"
	fi
}

saglik() {
	ADRES=$(ayar HOST)
	case "$ADRES" in '' | 0.0.0.0 | ::) ADRES=127.0.0.1 ;; *:*) ADRES="[$ADRES]" ;; esac
	PORT=$(ayar PORT)
	curl -fsS --noproxy '*' --max-time 5 "http://$ADRES:${PORT:-8080}/saglik" 2>/dev/null
}

# ---------------------------------------------------------------- hazırlık: coturn, ayarlar

# coturn_kur: Diszort coturn'ü kendisi başlatır. Debian/Ubuntu paketi kendi hizmetini de hemen açar ve
# 3478'i kapar: kurulmadan önce maskelenir.
coturn_kur() {
	if command -v turnserver >/dev/null 2>&1; then
		PORT=$(ayar TURN_PORT)
		if [ "${PORT:-3478}" = 3478 ] && { systemctl is-active --quiet coturn.service || systemctl is-enabled --quiet coturn.service 2>/dev/null; }; then
			hata "coturn'ün kendi hizmeti açık ve 3478 portunu tutuyor; Diszort coturn'ü kendisi başlatır.
Başka bir iş için kullanmıyorsan kapat, sonra yeniden dene:  sudo systemctl disable --now coturn"
		fi
		return 0
	fi
	echo "coturn (STUN/TURN) kuruluyor"
	systemctl mask coturn.service >/dev/null 2>&1 || true
	export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=l
	apt-get -q -o DPkg::Lock::Timeout=300 update </dev/null >"$GECICI/apt" 2>&1 || true
	apt-get -q -y -o DPkg::Lock::Timeout=300 install --no-install-recommends coturn </dev/null >>"$GECICI/apt" 2>&1 || {
		tail -n 20 "$GECICI/apt" >&2
		hata "coturn kurulamadı (nedeni yukarıda)."
	}
}

ipv4mu() {
	printf '%s\n' "$1" | grep -Eq '^([0-9]{1,3}\.){3}[0-9]{1,3}$'
}

# dis_ip_ayarla: TURN'ün duyuracağı dış IPv4. GCP'de sunucu kendisi bulur; IP ağ kartındaysa zaten bilir.
# Başka bir NAT'ın arkasındaysa (AWS, Oracle, ev modemi) öğrenemez: .env'e yazılır.
dis_ip_ayarla() {
	IP=$(curl -fsS --noproxy '*' --max-time 2 -H 'Metadata-Flavor: Google' \
		http://metadata.google.internal/computeMetadata/v1/instance/network-interfaces/0/access-configs/0/external-ip 2>/dev/null) || IP=
	if ipv4mu "$IP"; then
		echo "  dış IP: $IP (kendiliğinden izlenir)"
		return 0
	fi
	for SITE in https://api.ipify.org https://ifconfig.me; do
		IP=$(curl -fsS -4 --max-time 5 "$SITE" 2>/dev/null) || IP=
		! ipv4mu "$IP" || break
	done
	if ! ipv4mu "$IP"; then
		echo "  dış IP bulunamadı: sunucu NAT arkasındaysa DIS_IP'yi elle yaz"
	elif ip -4 -o addr show 2>/dev/null | grep -q " $IP/"; then
		echo "  dış IP: $IP"
	else
		ayar_yaz DIS_IP "$IP"
		echo "  dış IP: $IP (DIS_IP'ye yazıldı; değişirse orada da değiştir)"
	fi
}

ayarlari_hazirla() {
	mkdir -p "$VERI"
	chmod 0700 "$VERI"
	if [ -f "$VERI/.env" ]; then
		echo "Ayarlar korunuyor: $VERI/.env"
	else
		cp "$GECICI/diszort/.env.example" "$VERI/.env"
		chmod 0600 "$VERI/.env"
		echo "Ayar dosyası oluşturuldu: $VERI/.env"
		[ -n "${DIS_IP:-}" ] || dis_ip_ayarla
	fi
	# Kurarken ortamda verilen ayarlar .env'e yazılır (uçtan uca denemeler kullanır).
	for CIFT in "ILK_ANAHTAR=${ILK_ANAHTAR:-}" "MAX_KULLANICI=${MAX_KULLANICI:-}" "GIRIS_ARALIK_MS=${GIRIS_ARALIK_MS:-}" \
		"SES_ASKI_MS=${SES_ASKI_MS:-}" "DIS_IP=${DIS_IP:-}" "TURN_IZINLI_IP=${TURN_IZINLI_IP:-}"; do
		[ -z "${CIFT#*=}" ] || ayar_yaz "${CIFT%%=*}" "${CIFT#*=}"
	done
}

# ---------------------------------------------------------------- systemd

# hizmet_yaz: sunucunun hizmeti. Ayrıcalıksız kullanıcı; yalnızca veri klasörüne yazabilir.
hizmet_yaz() {
	cat >"$BIRIM/$AD.service" <<HIZMET
[Unit]
Description=Diszort sohbet sunucusu
Wants=network-online.target
After=network-online.target
StartLimitIntervalSec=0

[Service]
User=$AD
Group=$AD
UMask=0077
Environment=AYAR_DOSYASI=$VERI/.env VERI_KLASORU=$VERI
# Yedekten root olarak geri konan dosyalar da okunabilsin.
ExecStartPre=+/bin/chown -R $AD:$AD $VERI/
ExecStart=$PROGRAM/simdi/node $PROGRAM/simdi/sunucu/sunucu.js
SyslogIdentifier=$AD
Restart=always
RestartSec=2
# Durdururken önce yalnızca sunucuya haber verilir; coturn'ü o kapatır.
KillMode=mixed
TimeoutStopSec=10

ProtectSystem=strict
ReadWritePaths=$VERI
ProtectHome=yes
PrivateTmp=yes
PrivateDevices=yes
NoNewPrivileges=yes
CapabilityBoundingSet=
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX AF_NETLINK
RestrictNamespaces=yes
RestrictSUIDSGID=yes
LockPersonality=yes
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectKernelLogs=yes
ProtectControlGroups=yes
ProtectClock=yes
ProtectHostname=yes

[Install]
WantedBy=multi-user.target
HIZMET
}

# guncelleyici_yaz: otomatik güncelleme betiği ve birimleri. Betik o an çalışıyor olabilir (bu kurulumu o
# başlattıysa): üstüne yazılmaz, yenisi yerine konur.
guncelleyici_yaz() {
	{
		printf "#!/bin/sh\nVERI='%s'\nYAYIN='%s'\n" "$VERI" "$YAYIN"
		cat <<'GUNCELLEYICI'
# Diszort'un otomatik güncellemesi (kur.sh yazar); diszort-guncelle.timer açılışta ve saatte bir çalıştırır.
# Son kur.sh'yi indirir; yeni sürüm var mı, şimdi kurulabilir mi (sesli kanal boş mu) ona o bakar.
# Kapatmak: /var/lib/chat/.env içinde OTOMATIK_GUNCELLEME=0. Günlük: journalctl -u diszort-guncelle
set -eu
if grep -Eq "^[[:space:]]*OTOMATIK_GUNCELLEME[[:space:]]*=[[:space:]]*[\"']?0" "$VERI/.env" 2>/dev/null; then
	echo "otomatik güncelleme kapalı ($VERI/.env)"
	exit 0
fi
KUR=$(mktemp)
trap 'rm -f "$KUR"' EXIT
if ! curl -fsSL --retry 3 --max-time 120 -o "$KUR" "$YAYIN/latest/download/kur.sh"; then
	echo "son sürüme bakılamadı; sonra denenecek"
	exit 0
fi
DISZORT_YAYIN=$YAYIN sh "$KUR" --otomatik
GUNCELLEYICI
	} >"$PROGRAM/guncelle.yeni"
	chmod 0755 "$PROGRAM/guncelle.yeni"
	mv "$PROGRAM/guncelle.yeni" "$PROGRAM/guncelle"
	cat >"$BIRIM/diszort-guncelle.service" <<HIZMET
[Unit]
Description=Diszort otomatik güncelleme (yeni sürüm varsa ve sesli kanal boşsa)
Wants=network-online.target
After=network-online.target

[Service]
Type=oneshot
ExecStart=$PROGRAM/guncelle
TimeoutStartSec=20min
HIZMET
	cat >"$BIRIM/diszort-guncelle.timer" <<'ZAMANLAYICI'
[Unit]
Description=Diszort otomatik güncelleme: açılışta ve saatte bir

[Timer]
OnBootSec=2min
OnUnitActiveSec=1h
RandomizedDelaySec=3min

[Install]
WantedBy=timers.target
ZAMANLAYICI
}

# tarih: v26.12.25-abc1234 -> 261225 (tarihsizse 0)
tarih() {
	printf '%s' "${1%%-*}" | tr -dc 0-9 | grep . || echo 0
}

# otomatik_olur_mu: otomatik güncelleyici çalıştırdı: gerek var mı, şimdi olur mu (olmazsa nedenini yazar).
otomatik_olur_mu() {
	SIMDIKI=$(cat "$PROGRAM/simdi/SURUM" 2>/dev/null) || SIMDIKI=
	if [ "$SIMDIKI" = "$YAPI" ]; then
		return 1
	elif [ "$(tarih "$YAPI")" -lt "$(tarih "$SIMDIKI")" ]; then
		# Aynı gün ikinci kez yayınlanırken önceki sürüm silinir: ~20 sn "son sürüm" bir önceki günündür.
		echo "yayındaki sürüm ($YAPI) çalışandan ($SIMDIKI) eski; dokunulmadı"
		return 1
	elif [ "$(systemctl is-active "$AD.service" 2>/dev/null)" = inactive ]; then
		echo "hizmet elle durdurulmuş; dokunulmadı"
		return 1
	fi
	KISI=$(alan "$(saglik)" kisi)
	if [ "${KISI:-0}" -gt 0 ]; then
		echo "yeni sürüm $YAPI var; sesli kanalda $KISI kişi var, sonra denenecek"
		return 1
	fi
	echo "güncelleniyor: ${SIMDIKI:-?} -> $YAPI"
}

# baslat: $1 sürümünü çalıştırır, sağlıklı yanıt verene kadar bekler (en çok 30 sn). Eski konteyner, hizmet
# açılışa eklendikten sonra durdurulur: tam o sırada elektrik kesilse de makine açılınca biri çalışır.
baslat() {
	ln -sfn "$1" "$PROGRAM/simdi"
	systemctl daemon-reload
	systemctl enable "$AD.service" >/dev/null 2>&1 || true
	[ -z "$KONTEYNER" ] || docker stop -t 15 "$AD" >/dev/null 2>&1 || true
	systemctl restart "$AD.service" || true
	i=0
	while [ "$i" -lt 30 ]; do
		i=$((i + 1))
		sleep 1
		[ "$(alan "$(saglik)" surum)" != "$1" ] || return 0
	done
	return 1
}

# geri_al: yeni sürüm açılmadı: önceki sürüme ya da eski konteynere dönülür. Açılmayan sürüm yazılır ki
# kendiliğinden bir daha denenmesin.
geri_al() {
	journalctl -u "$AD.service" --since "@$BASLANGIC" -n 30 --no-pager -o cat >&2 || true
	echo "" >&2
	if [ -n "$KONTEYNER" ]; then
		systemctl disable --now "$AD.service" >/dev/null 2>&1 || true
		rm -f "$PROGRAM/simdi"
		chown -R 1000:1000 "$VERI/"
		docker start "$AD" >/dev/null || true
		ONCEKI="eski Docker konteynerine"
	elif [ -n "$ESKI" ] && [ "$ESKI" != "$YAPI" ] && cp "$GECICI/eski.service" "$BIRIM/$AD.service" && baslat "$ESKI"; then
		ONCEKI="$ESKI sürümüne"
	else
		hata "hizmet açılmadı; nedeni yukarıda (çoğunlukla $VERI/.env). Düzeltince:  sudo systemctl restart $AD"
	fi
	echo "$YAPI" >"$PROGRAM/acilmayan"
	rm -rf "${PROGRAM:?}/$YAPI"
	hata "$YAPI açılmadı (nedeni yukarıda); $ONCEKI dönüldü."
}

# ---------------------------------------------------------------- eski Docker kurulumundan geçiş

# konteyner_var: 2026 Aralık'a kadarki kur.sh'nin açtığı "diszort" konteyneri duruyor mu. Docker elle
# kapatılmışsa açılır: yoksa Docker yeniden açılınca eski konteyner de kalkar, portları kapardı.
konteyner_var() {
	command -v docker >/dev/null 2>&1 || return 1
	if [ -f "$VERI/docker-compose.yml" ] && ! docker info >/dev/null 2>&1; then
		systemctl start docker.service >/dev/null 2>&1 || true
	fi
	docker container inspect -f '{{range .Mounts}}{{.Source}} {{end}}' "$AD" 2>/dev/null | grep -qF "$VERI "
}

# dockeri_birak: eski konteyneri ve imajlarını siler. Başka konteyner yoksa Docker'ı da kapatır: belleği
# asıl tutan konteyner değil, Docker'ın kendisidir (boşta ~190 MB).
dockeri_birak() {
	docker rm -f "$AD" >/dev/null 2>&1 || true
	docker images --format '{{.Repository}} {{.ID}}' | sed -n "s|^ghcr\.io/[^/ ]*/$AD ||p" | sort -u |
		xargs -r docker rmi -f >/dev/null 2>&1 || true
	rm -f "$VERI/docker-compose.yml" /usr/local/sbin/diszort-guncelle
	# Eski kur.sh'nin .env'e yazdığı açıklamalar.
	sed -i -e 's/^\(#.*sudo \)docker restart diszort/\1systemctl restart diszort/' \
		-e 's/^\(#.*sudo \)docker logs diszort 2>&1/\1journalctl -u diszort/' \
		-e 's/^# Yalnızca konteyner başlarken/# Yalnızca sunucu başlarken/' \
		-e 's/^\(# Web sayfası.*adres\)\. Konteyner sunucunun ağını paylaşır$/\1./' \
		-e 's/^# (network_mode: host); Caddy/# Caddy/' "$VERI/.env"
	DOCKER_BILGI="eski konteyner silindi; Docker açık kaldı (başka işler için kullanılıyor)"
	[ -z "$(docker ps -aq)" ] && [ "$(docker info -f '{{.Swarm.LocalNodeState}}' 2>/dev/null)" = inactive ] || return 0
	DURACAK="docker.socket docker.service"
	ctr namespaces list -q 2>/dev/null | grep -qvx moby || DURACAK="$DURACAK containerd.service"
	for HIZMETI in $DURACAK; do
		systemctl disable --now "$HIZMETI" >/dev/null 2>&1 || true # tek tek: biri yoksa öbürleri atlanmasın
	done
	docker info >/dev/null 2>&1 ||
		DOCKER_BILGI="eski konteyner silindi, Docker kapatıldı (başka konteyner yoktu; açmak: sudo systemctl enable --now docker)"
}

# ---------------------------------------------------------------- kurulum

main() {
	ETIKET=latest
	OTOMATIK=
	while [ $# -gt 0 ]; do
		case "$1" in
			-s)
				[ -n "${2:-}" ] || hata "-s bir sürüm ister: sudo sh -s v26.12.25"
				ETIKET=$2
				shift 2
				;;
			v*)
				ETIKET=$1
				shift
				;;
			--otomatik)
				OTOMATIK=1
				shift
				;;
			*)
				hata "bilinmeyen argüman: $1"
				;;
		esac
	done

	[ "$(id -u)" = 0 ] || hata "root olarak çalıştır (sudo)."
	[ -d /run/systemd/system ] || hata "systemd gerekiyor; bu makinede yok."
	[ "$(uname -m)" = x86_64 ] || hata "yalnızca x86_64 işlemci destekleniyor (bu makine: $(uname -m))."
	for ARAC in curl tar gzip sha256sum flock useradd; do
		command -v "$ARAC" >/dev/null 2>&1 || hata "$ARAC yok; paket yöneticinle kur."
	done
	command -v turnserver >/dev/null 2>&1 || command -v apt-get >/dev/null 2>&1 ||
		hata "coturn (STUN/TURN) yok; paket yöneticinle kur (ör. sudo dnf install coturn), sonra yeniden dene."
	umask 022
	exec 9>/run/diszort-kur.kilit
	if ! flock -n 9; then
		[ -z "$OTOMATIK" ] || exit 0
		hata "başka bir kurulum ya da güncelleme sürüyor."
	fi
	mkdir -p "$PROGRAM"
	GECICI=$(mktemp -d "$PROGRAM/.gecici.XXXXXX")
	trap 'rm -rf "$GECICI"' EXIT
	trap 'exit 1' HUP INT TERM
	KONTEYNER=
	! konteyner_var || KONTEYNER=1

	# 1) Paket: indir, doğrula, aç
	PAKET=${PAKET:-}
	YEREL=$PAKET
	if [ -z "$YEREL" ]; then
		[ -n "$YAYIN" ] || hata "hangi paketi kuracağımı bilmiyorum; geliştirme için: sudo PAKET=cikti/$PAKET_ADI sh $0"
		INDIR=$YAYIN/latest/download
		[ "$ETIKET" = latest ] || INDIR=$YAYIN/download/$ETIKET
		BILGI=$(curl -fsSL --retry 3 --max-time 60 "$INDIR/surum.json") || hata "sürüm bilgisi alınamadı: $INDIR/surum.json"
		YAPI=$(alan "$BILGI" surum)-$(alan "$BILGI" commit)
		OZET=$(alan "$BILGI" "$PAKET_ADI")
		[ "$YAPI" != - ] || hata "sürüm bilgisi anlaşılamadı: $INDIR/surum.json"
		[ -n "$OZET" ] || hata "$YAPI Docker'lı eski bir sürüm; bu betikle kurulamaz."
		# Kendiliğinden çalışırken açılmadığı bilinen sürüm için hizmet saatte bir yeniden durdurulmasın.
		# (Docker'lı eski güncelleyici betiği argümansız çalıştırır; systemd'nin INVOCATION_ID'sinden tanınır.)
		if [ -n "$OTOMATIK${KONTEYNER:+${INVOCATION_ID:-}}" ] && [ "$(cat "$PROGRAM/acilmayan" 2>/dev/null)" = "$YAPI" ]; then
			echo "$YAPI bu sunucuda açılmamıştı; bir sonraki sürüm bekleniyor"
			exit 0
		fi
		[ -z "$OTOMATIK" ] || otomatik_olur_mu || exit 0
		echo "İndiriliyor: Diszort $YAPI"
		PAKET=$GECICI/$PAKET_ADI
		curl -fsSL --retry 3 --max-time 900 -o "$PAKET" "$INDIR/$PAKET_ADI" || hata "paket indirilemedi: $INDIR/$PAKET_ADI"
		echo "$OZET  $PAKET" | sha256sum -c --status || hata "inen paketin özeti tutmuyor (yarım inmiş ya da sürüm o sırada yenilenmiş olabilir); yeniden dene."
	fi
	tar -xzf "$PAKET" -C "$GECICI" || hata "paket açılamadı: $PAKET"
	YAPI=$(cat "$GECICI/diszort/SURUM")
	if ! (cd "$GECICI/diszort" && ./node -e "require('ws'); require('node:sqlite')"); then
		echo "$YAPI" >"$PROGRAM/acilmayan"
		hata "paketteki Node bu sistemde çalışmıyor (glibc 2.28 ya da yenisi gerekir)."
	fi

	# 2) Hazırlık (çalışan sunucuya henüz dokunulmaz)
	coturn_kur
	getent group "$AD" >/dev/null || groupadd --system "$AD"
	id -u "$AD" >/dev/null 2>&1 || useradd --system --gid "$AD" --home-dir "$VERI" --no-create-home --shell /usr/sbin/nologin "$AD"
	ayarlari_hazirla

	# 3) Geçiş: birkaç saniyelik kesinti (sesli görüşmeler P2P olduğu için sürer)
	ESKI=$(readlink "$PROGRAM/simdi" 2>/dev/null) || ESKI=
	cp "$BIRIM/$AD.service" "$GECICI/eski.service" 2>/dev/null || true
	hizmet_yaz
	rm -rf "${PROGRAM:?}/$YAPI"
	mv "$GECICI/diszort" "$PROGRAM/$YAPI"
	BASLANGIC=$(date +%s)
	baslat "$YAPI" || geri_al

	# 4) Çalışıyor: otomatik güncellemeyi ayarla, eskileri kaldır
	if [ -n "$YEREL" ] || [ "$ETIKET" != latest ]; then
		systemctl disable --now diszort-guncelle.timer >/dev/null 2>&1 || true
		OTOMATIK_BILGI="kapalı (sürüm elle seçildi; açmak için kur.sh'yi argümansız çalıştır)"
	else
		guncelleyici_yaz
		systemctl daemon-reload
		if ! systemctl enable --now diszort-guncelle.timer >/dev/null 2>&1; then
			OTOMATIK_BILGI="kurulamadı (systemctl enable --now diszort-guncelle.timer hata verdi)"
		elif [ "$(ayar OTOMATIK_GUNCELLEME)" = 0 ]; then
			OTOMATIK_BILGI="kapalı ($VERI/.env: OTOMATIK_GUNCELLEME=0)"
		else
			OTOMATIK_BILGI="açık (açılışta ve saatte bir bakar; sesli kanalda kimse yokken günceller)"
		fi
	fi
	rm -f "$PROGRAM/acilmayan"
	find "$PROGRAM" -mindepth 1 -maxdepth 1 -type d \( -name 'v*-*' -o -name 'yerel-*' -o -name '.gecici.*' \) ! -name "$YAPI" -exec rm -rf {} +
	DOCKER_BILGI=
	[ -z "$KONTEYNER" ] || dockeri_birak

	echo ""
	echo "Diszort $YAPI çalışıyor; makine açılınca kendiliğinden başlar."
	echo "  Günlük      sudo journalctl -u $AD -f"
	echo "  Ayarlar     sudo nano $VERI/.env   sonra   sudo systemctl restart $AD"
	[ ! -f "$VERI/ilk-anahtar.txt" ] || echo "  İlk giriş   sudo cat $VERI/ilk-anahtar.txt"
	[ -z "$YAYIN" ] || echo "  Güncelle    curl -fsSL $YAYIN/latest/download/kur.sh | sudo sh"
	echo "  Otomatik    güncelleme $OTOMATIK_BILGI"
	[ -z "$DOCKER_BILGI" ] || echo "  Docker      $DOCKER_BILGI"
}

main "$@"
