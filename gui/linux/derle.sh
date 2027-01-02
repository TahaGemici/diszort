#!/bin/sh
# Linux programını tek dosya olarak derler: cikti/diszort-linux-x64 ve cikti/surum.json (özet). Yalnızca Go gerekir.
# Ortam değişkenleri: SURUM (vYY.AA.GG_SS_DD), COMMIT, DEPO (güncelleme için), CIKTI (klasör).
set -e
KOK=$(cd "$(dirname "$0")/../.." && pwd)
SURUM=${SURUM:-yerel}
COMMIT=${COMMIT:-$(git -C "$KOK" rev-parse --short=7 HEAD 2>/dev/null || true)}
DEPO=${DEPO:-TahaGemici/diszort}
CIKTI=${CIKTI:-$KOK/cikti}
mkdir -p "$CIKTI"
CIKTI=$(cd "$CIKTI" && pwd)
cd "$KOK"
GOOS=linux GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -ldflags "-s -w -X main.surum=$SURUM -X main.commit=$COMMIT -X main.depo=$DEPO" -o "$CIKTI/diszort-linux-x64" ./gui/linux
SURUM=$SURUM COMMIT=$COMMIT sh "$KOK/yenisurum/surum.sh" "$CIKTI"
echo "$CIKTI/diszort-linux-x64: $(du -h "$CIKTI/diszort-linux-x64" | cut -f1) ($SURUM, $COMMIT)"
