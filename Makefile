# Diszort — derleme
#   make           kendi bilgisayarında çalıştırır (Node 22.13+, npm ve coturn gerekir) -> http://127.0.0.1:8080
#   make test      çalışan sunucuyu dener (ADRES=http://... ile başka bir adres)
#   make sunucu    sunucuyu kendi açtığı geçici sunucularla dener (coturn gerekir)
#   make arayuz    arayüzü tarayıcısız dener (jsdom; DOM, kanal seçimi, sesli kanal satırları)
#   make yanki     paylaşılan sesten kanaldakilerin sesini çıkarmayı benzetimle dener (bağımlılık yok)
#   make tarayici  gerçek Chromium'la sesli kanalı dener (Playwright; kendi sunucusunu açar, coturn gerekir)
#   make kayip     paket kaybında RED'in (yedekli ses) etkisini gerçek Chromium'la ölçer (sunucusuz)
#   make cli       terminal istemcisini (Go) tek dosya olarak derler -> cikti/diszort-linux-x64
#                  (Go, gcc, libopus-dev, libvpx-dev, libyuv-dev, libspeexdsp-dev, libpipewire-0.3-dev, wabt)
#   make cli-windows  terminal istemcisinin Windows sürümünü Linux'ta derler -> cikti/diszort-windows-x64.exe
#                  (Go, gcc-mingw-w64-x86-64, g++-mingw-w64-x86-64, dpkg-dev, nasm, wabt)
#   make cli-dene  terminal istemcisini gerçek Chromium'la dener (PulseAudio, Playwright; ekran için Xvfb)
#   make paket     sunucu paketini hazırlar (Node içinde) -> cikti/diszort-sunucu-linux-x64.tar.gz
#   make kurulum-dene  kurulumu, güncellemeyi, Docker'dan geçişi gerçek systemd'de dener (yalnızca boş bir
#                  makinede: Diszort'u kurar, bitince siler)
#   make temizle   node_modules ve yerel veri/ çıktısını siler

ADRES ?= http://127.0.0.1:8080

calistir: node_modules
	node sunucu/sunucu.js

node_modules: package.json
	npm install --no-audit --no-fund
	touch node_modules

test:
	node test/dene.js $(ADRES)

sunucu: node_modules
	node test/sunucu.js

arayuz: node_modules
	npm install --no-save --no-audit --no-fund jsdom
	node test/arayuz.js

yanki:
	node test/yanki.js


# Gerçek tarayıcı: CI'da (GitHub Actions) her push'ta çalışır; sunucuda (VPS) çalıştırmak gerekmez.
tarayici: node_modules
	npm install --no-save --no-audit --no-fund playwright
	npx playwright install chromium
	node test/tarayici.js

kayip:
	npm install --no-save --no-audit --no-fund playwright
	npx playwright install chromium
	node test/kayip.js

cli:
	sh cli/derle.sh
	cd cli && go vet ./... && go test ./...

cli-windows:
	sh cli/windows/derle.sh

cli-dene: node_modules cli
	npm install --no-save --no-audit --no-fund playwright
	npx playwright install chromium
	CLI_IKILI=cikti/diszort-linux-x64 node test/cli.js

paket:
	sh kurulum/paketle.sh

kurulum-dene: paket
	sudo sh test/kurulum.sh cikti/diszort-sunucu-linux-x64.tar.gz

temizle:
	rm -rf node_modules veri cikti

.PHONY: calistir test sunucu arayuz yanki tarayici kayip cli cli-windows cli-dene paket kurulum-dene temizle
