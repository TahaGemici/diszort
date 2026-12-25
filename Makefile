# Diszort — derleme ve denemeler (yayından önce hepsi GitHub Actions'ta da çalışır: .github/workflows/yayinla.yml)
#   make              sunucuyu depodan çalıştırır (Go) -> http://127.0.0.1:8080; grupları, ayarları veri/ klasöründe
#   make derle        sunucuyu tek dosya olarak derler (Go) -> cikti/diszort-sunucu-linux-x64
#   make cli          terminal istemcisini tek dosya olarak derler ve birim denemelerini çalıştırır
#                     -> cikti/diszort-linux-x64 (Go, gcc, libopus-dev, libvpx-dev, libyuv-dev, libspeexdsp-dev,
#                     libpipewire-0.3-dev, wabt)
#   make cli-windows  terminal istemcisinin Windows sürümünü Linux'ta derler -> cikti/diszort-windows-x64.exe
#                     (Go, gcc-mingw-w64-x86-64, g++-mingw-w64-x86-64, dpkg-dev, nasm, make, wabt)
# Denemeler (Go ve Node 22+; sunucuyu kendileri derleyip açar):
#   make sunucu       sunucu: gruplar, davet kodu, saklama, güncelleme, sohbet, sesli kanal, STUN/TURN
#   make arayuz       arayüz, tarayıcısız (jsdom): DOM, kanal seçimi, sesli kanal satırları
#   make tarayici     gerçek Chromium'la sesli kanal (Playwright)
#   make cli-dene     terminal istemcisi, gerçek Chromium'la aynı kanalda (PulseAudio, Playwright; ekran için Xvfb)
#   make yanki        paylaşılan sesten kanaldakilerin sesini çıkarma, benzetimle
#   make kayip        paket kaybında RED'in (yedekli ses) etkisi, gerçek Chromium'la
#   make temizle      derleme çıktılarını, denemelerin paketlerini ve veri/ klasörünü (mesajlarıyla) siler

calistir:
	mkdir -p veri/gruplar/Deneme
	DISZORT_KLASOR=veri go run ./sunucu

derle:
	sh sunucu/derle.sh

cli:
	sh cli/derle.sh
	go vet ./cli/... && go test ./cli/...

cli-windows:
	sh cli/windows/derle.sh

test/node_modules: test/package.json
	cd test && npm install --no-audit --no-fund
	touch test/node_modules

chromium: test/node_modules
	cd test && npx playwright install chromium

sunucu:
	go vet ./sunucu ./yenisurum && go test ./sunucu
	node test/sunucu.js
	node test/dene.js

arayuz: test/node_modules
	node test/arayuz.js

tarayici: chromium
	node test/tarayici.js

cli-dene: chromium cli
	CLI_IKILI=cikti/diszort-linux-x64 node test/cli.js

yanki:
	node test/yanki.js

kayip: chromium
	node test/kayip.js

temizle:
	rm -rf cikti veri test/node_modules

.PHONY: calistir derle cli cli-windows chromium sunucu arayuz tarayici cli-dene yanki kayip temizle
