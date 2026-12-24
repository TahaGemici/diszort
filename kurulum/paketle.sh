#!/bin/sh
# Sunucu paketini hazırlar: cikti/diszort-sunucu-linux-x64.tar.gz. İçinde Node (nodejs.org'un resmî derlemesi,
# sürümü .node-version'da), sunucu/, web/, ws ve sürümün adı (SURUM) var; kur.sh bunu sunucuda açar, coturn
# dışında bir şey gerekmez. Gerekenler: curl, tar, gzip.
# Ortam değişkenleri: SURUM (vYY.AA.GG), COMMIT, CIKTI (klasör).
set -eu
KOK=$(cd "$(dirname "$0")/.." && pwd)
SURUM=${SURUM:-yerel}
COMMIT=${COMMIT:-$(git -C "$KOK" rev-parse --short=7 HEAD 2>/dev/null || echo 0)}
CIKTI=${CIKTI:-$KOK/cikti}
AD=diszort-sunucu-linux-x64.tar.gz
SITE=https://nodejs.org/dist/v$(cat "$KOK/.node-version")
NODE=node-v$(cat "$KOK/.node-version")-linux-x64
GECICI=$(mktemp -d)
trap 'rm -rf "$GECICI"' EXIT

# Node: bir kez indirilir (cikti/'de kalır), her seferinde yayınlanan özetiyle karşılaştırılır.
mkdir -p "$CIKTI"
CIKTI=$(cd "$CIKTI" && pwd)
curl -fsSL --retry 3 "$SITE/SHASUMS256.txt" | grep "  $NODE.tar.gz\$" >"$GECICI/ozet"
[ -f "$CIKTI/$NODE.tar.gz" ] || curl -fsSL --retry 3 -o "$CIKTI/$NODE.tar.gz" "$SITE/$NODE.tar.gz"
(cd "$CIKTI" && sha256sum -c --quiet "$GECICI/ozet") || { rm -f "$CIKTI/$NODE.tar.gz"; exit 1; }
tar -xzf "$CIKTI/$NODE.tar.gz" -C "$GECICI"

P=$GECICI/diszort
mkdir "$P"
cp "$GECICI/$NODE/bin/node" "$P/node"
cp "$GECICI/$NODE/LICENSE" "$P/node.LICENSE.txt"
cp -r "$KOK/sunucu" "$KOK/web" "$KOK/package.json" "$KOK/.env.example" "$P/"
PATH="$GECICI/$NODE/bin:$PATH" npm install --prefix "$P" --omit=dev --ignore-scripts --no-package-lock --no-audit --no-fund --loglevel=error >/dev/null
echo "$SURUM-$COMMIT" >"$P/SURUM"
(cd "$P" && ./node -e "require('ws'); require('node:sqlite')")
chmod -R u=rwX,go=rX "$P"
tar -C "$GECICI" --sort=name --owner=0 --group=0 --numeric-owner -cf - diszort | gzip >"$CIKTI/$AD"
SURUM=$SURUM COMMIT=$COMMIT sh "$KOK/kurulum/surum.sh" "$CIKTI"
echo "$CIKTI/$AD: $(du -h "$CIKTI/$AD" | cut -f1) ($SURUM, $COMMIT)"
