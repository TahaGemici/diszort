# Diszort — derleme ve denemeler (yayından önce hepsi GitHub Actions'ta da çalışır: .github/workflows/yayinla.yml)
#   make              sunucuyu depodan çalıştırır (Go) -> http://127.0.0.1:8080; grupları, ayarları veri/ klasöründe
#   make derle        sunucuyu tek dosya olarak derler (Go) -> cikti/diszort-sunucu-linux-x64
#   make linux        Linux programını tek dosya olarak derler (Go) -> cikti/diszort-linux-x64
#   make windows      Windows programını (Linux'ta da) derler (Go, binutils-mingw-w64-x86-64)
#                     -> cikti/diszort-windows-x64.exe
# Denemeler (Go ve Node 22+; sunucuyu kendileri derleyip açar):
#   make sunucu       sunucu: gruplar, saklama, güncelleme, sohbet, sesli kanal, STUN/TURN
#   make arayuz       arayüz, taklit tarayıcıyla (jsdom): giriş, sohbet, dosya, ses, mikrofon, paylaşım
#   make tarayici     gerçek Chromium'la sesli kanal (Playwright)
#   make linux-dene   Linux programı, gerçek Chromium'la aynı kanalda (PulseAudio, Xvfb, openbox; Playwright)
#   make windows-dene Windows programı, gerçek Chromium'la aynı kanalda (yalnızca Windows'ta; Playwright)
#   make kayip        paket kaybında RED'in (yedekli ses) etkisi, gerçek Chromium'la
#   make temizle      derleme çıktılarını, denemelerin paketlerini ve veri/ klasörünü (mesajlarıyla) siler

calistir:
	mkdir -p veri/gruplar/Deneme
	DISZORT_KLASOR=veri go run ./sunucu

derle:
	sh sunucu/derle.sh

linux:
	sh gui/linux/derle.sh

windows:
	sh gui/windows/derle.sh

test/node_modules: test/package.json
	cd test && npm install --no-audit --no-fund
	touch test/node_modules

chromium: test/node_modules
	cd test && npx playwright install chromium

sunucu:
	go vet ./sunucu ./yenisurum && go test ./sunucu
	node test/protokol.js
	node test/sunucu.js

arayuz: test/node_modules
	node test/arayuz.js

tarayici: chromium
	node test/tarayici.js

linux-dene: chromium linux
	go vet ./gui/linux && go test ./gui/linux
	node test/linux.js

windows-dene: chromium windows
	go vet ./gui/windows && go test ./gui/windows
	node test/windows.js

kayip: chromium
	node test/kayip.js

temizle:
	rm -rf cikti veri test/node_modules

.PHONY: calistir derle linux windows chromium sunucu arayuz tarayici linux-dene windows-dene kayip temizle
