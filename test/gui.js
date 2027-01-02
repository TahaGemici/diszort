// Windows programı (gui/, Go) gerçek Windows'ta: penceresindeki WebView2'ye Playwright'la bağlanılır; kanalda karşısında
// gerçek bir Chromium vardır. Denemeler birbirinin bıraktığı durum üzerinde sırayla koşar; biri düşerse gerisi koşmaz.
//
//   node test/gui.js         cikti/ klasöründeki programı dener (derlemek için: make gui; ortam değişkenleri: ortak.js)
'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { KOK, GECICI, MAKINE_IP, bekle, kosul, dene, calistir, atla, surecAc, chromiumAc, sunucuAc } = require('./ortak');
const { konusma, wavYaz } = require('./sesler');

const IKILI = path.join(KOK, 'cikti/diszort-windows-x64.exe');
if (process.platform !== 'win32') atla('Windows gerekir');
if (!fs.existsSync(IKILI)) atla('program derlenmemiş (sh gui/derle.sh)');

// Programın kendi klasörü ve verisi var.
const KLASOR = path.join(GECICI, 'program');
const PROGRAM = path.join(KLASOR, 'diszort.exe');
const VERI = path.join(GECICI, 'veri/Diszort');
const AYAR = path.join(VERI, 'ayar.json');
const KAPI = path.join(VERI, 'WebView2/EBWebView/DevToolsActivePort'); // tarayıcısının Playwright için açtığı kapı
fs.mkdirSync(KLASOR);
fs.copyFileSync(IKILI, PROGRAM);
const [guiSesi, webSesi] = ['gui', 'web'].map((ad) => path.join(GECICI, ad + '.wav'));
wavYaz(guiSesi, [konusma(12)]);
wavYaz(webSesi, [konusma(12, { perde: 205, hece: 4.3, tohum: 99 })]);

// WebView2'nin komut satırına eklenenler: ortam değişkeninden; program yönetici olarak koşuyorsa (GitHub Actions)
// yalnızca kayıt defterinden okunur. Kapıyı tarayıcı her açılışta kendisi seçer: öncekininki hâlâ dolu olabilir.
const ARGUMANLAR = `--remote-debugging-port=0 --use-fake-device-for-media-stream --use-file-for-fake-audio-capture=${guiSesi} --auto-select-desktop-capture-source=Entire`;
const ortam = { ...process.env, LOCALAPPDATA: path.join(GECICI, 'veri'), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: ARGUMANLAR };
const kayit = (is, ...arg) => execFileSync('reg', [is, 'HKLM\\Software\\Policies\\Microsoft\\Edge\\WebView2\\AdditionalBrowserArguments', '/v', 'diszort.exe', '/f', ...arg], { stdio: 'ignore' });
try {
	kayit('add', '/d', ARGUMANLAR);
	process.on('exit', () => kayit('delete'));
} catch {} // yönetici değil

const ps = (komut) => execFileSync('powershell', ['-NoProfile', '-Command', '[Console]::OutputEncoding = [Text.Encoding]::UTF8; ' + komut], { encoding: 'utf8' }).trim();

// ---------------------------------------------------------------- program

let gui;
let sayfa; // programın içindeki sayfa
function guiAc() {
	fs.rmSync(KAPI, { force: true });
	gui = surecAc(PROGRAM, [], { env: ortam, stdio: ['ignore', 'pipe', 'pipe'] });
	gui.bitti = new Promise((coz) => gui.on('exit', coz));
	gui.gunluk = '';
	for (const akis of [gui.stdout, gui.stderr]) akis.on('data', (d) => (gui.gunluk += d));
}
// Programın penceresindeki sayfa: adresi adres ile başlayan (tarayıcısı yeniden açılınca bağlantı da yenilenir).
// Süre uzun: WebView2'nin diskten ilk okunuşu yavaş bir makinede yarım dakikayı aşabilir.
async function sayfayaBaglan(adres) {
	const { chromium } = require('playwright');
	const tarayici = await kosul('programın penceresinde ' + adres, async () => {
		const t = 'http://127.0.0.1:' + fs.readFileSync(KAPI, 'utf8').split('\n')[0];
		const acik = await (await fetch(t + '/json', { signal: AbortSignal.timeout(2000) })).json();
		if (acik.some((s) => s.type === 'page' && s.url.startsWith(adres))) return t;
		throw new Error(acik.map((s) => s.url).join(' '));
	}, 120000, 100);
	const t = await chromium.connectOverCDP(tarayici, { noDefaults: true });
	sayfa = await kosul('sayfa', () => t.contexts()[0].pages()[0]);
}
const baslik = () => ps(`(Get-Process -Id ${gui.pid}).MainWindowTitle`);
// Pencereyi kullanıcı gibi küçültür, büyütür (Minimized, Maximized, Normal).
const pencereHali = (hal) => ps(`Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes; [Windows.Automation.AutomationElement]::FromHandle((Get-Process -Id ${gui.pid}).MainWindowHandle).GetCurrentPattern([Windows.Automation.WindowPattern]::Pattern).SetWindowVisualState('${hal}')`);
// Pencerenin çarpısına basılmış gibi.
const carpi = () => execFileSync('taskkill', ['/PID', String(gui.pid)]);
const kapansin = () => kosul('program kapandı', () => gui.exitCode !== null);
// Koşula uyan süreçleri (k: komut satırı) çocuklarıyla öldürür.
const oldur = (kosul) => ps(`Get-CimInstance Win32_Process | Where-Object { $k = $_.CommandLine; $_.ProcessId -ne $PID -and ${kosul} } | ForEach-Object { taskkill /T /F /PID $_.ProcessId }`);
// Programın tarayıcısının türü verilen süreçleri (ör. renderer); türsüz: tarayıcının kendisi.
const tarayiciyiOldur = (tur) => oldur(`$_.Name -eq 'msedgewebview2.exe' -and $k -match '${path.basename(GECICI)}' -and $k -${tur ? 'match' : 'notmatch'} '--type=${tur || ''}'`);

// ---------------------------------------------------------------- denemeler

calistir(async () => {
	const sunucuAyari = { gruplar: ['Arkadaşlar'], ortam: { HOST: '0.0.0.0' } };
	let sunucu = await sunucuAc('gui', sunucuAyari).acildi();
	const adres = `http://${MAKINE_IP}:${sunucu.port}`; // https değil: mikrofon ancak program bu adrese güvenirse açılır
	const web = await (await chromiumAc(webSesi)).newPage({ permissions: ['microphone'] });
	dene.hatada = async () => {
		const ad = path.join(KOK, 'cikti', `gui-${Date.now()}.png`);
		ps(`Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $r=New-Object System.Drawing.Bitmap $b.Width,$b.Height; [System.Drawing.Graphics]::FromImage($r).CopyFromScreen(0,0,0,0,$r.Size); $r.Save('${ad}')`);
		console.error(`     ekran: ${ad}; sayfa: ${sayfa?.url()}; çıkış: ${gui?.exitCode}\n${gui?.gunluk}\n${sunucu.gunluk.slice(-500)}`);
		process.exit();
	};

	const gorunsun = (s, secici) => s.locator(secici).first().waitFor({ timeout: 20000 });
	const kapiyiCal = async (s, ad) => {
		await s.locator('#gruplar .grup-satir').click();
		await s.fill('#ad', ad);
		await s.click('#gir');
	};
	const sesliyeGir = (s) => s.locator('#ses-kanallari .kanal', { hasText: 'Sesli Sohbet' }).click();
	// Sayfada ad'dan gelenin (mik, goruntu) istatistikleri.
	const gelen = (s, ad, kanal) =>
		s.evaluate(async ([ad, kanal]) => {
			const rapor = await esler.get(ad)?.[kanal].tr?.receiver.getStats();
			return [...(rapor?.values() || [])].find((x) => x.type === 'inbound-rtp') || {};
		}, [ad, kanal]);
	const duyuluyor = (s, ad) => kosul(`${ad} duyuluyor`, async () => (await gelen(s, ad, 'mik')).totalAudioEnergy > 0.02, 40000);
	const mesajYaz = async (s, metin, kanal = 'genel') => {
		await s.locator('#yazi-kanallari .kanal', { hasText: kanal }).click();
		await s.fill('#metin', metin);
		await s.press('#metin', 'Enter');
	};

	const baglan = async (yazilan) => {
		await sayfa.fill('#adres', yazilan);
		await sayfa.click('button');
	};
	await dene('ilk açılış: programın indirildiği sunucu kutuda hazır durur; yanlış adres söylenir', async () => {
		fs.writeFileSync(PROGRAM + ':Zone.Identifier', `[ZoneTransfer]\r\nZoneId=3\r\nReferrerUrl=${adres}/\r\nHostUrl=https://github.com/\r\n`);
		const acilsin = async () => {
			guiAc();
			await sayfayaBaglan('');
			assert.equal(await sayfa.inputValue('#adres'), adres);
		};
		await acilsin();
		carpi();
		await kapansin();
		await acilsin();
		for (const [yazilan, yanit] of [['a b', /anlaşılmadı/], ['HTTP://127.0.0.1:9/#x', /^http:\/\/127\.0\.0\.1:9 yanıt vermiyor/]]) {
			await baglan(yazilan);
			await kosul(yanit, async () => yanit.test(await sayfa.textContent('p')));
		}
	});

	await dene('sunucuya bağlanılır, adresi saklanır; sonra değiştirilebilir', async () => {
		await baglan(adres);
		await sayfayaBaglan(adres);
		assert.equal(JSON.parse(fs.readFileSync(AYAR)).sunucu, adres);
		await sayfa.click('#sunucu-degistir');
		await sayfa.waitForSelector('#adres');
		assert.equal(await sayfa.inputValue('#adres'), adres);
		await baglan(adres);
		await gorunsun(sayfa, '#gruplar .grup-satir');
		pencereHali('Maximized'); // dar ekranda da kanal listesi görünsün
	});

	await dene('sesli kanal: mikrofon izni sorulmaz; iki yönde ses gider', async () => {
		await kapiyiCal(sayfa, 'taha');
		await sunucu.yanitla('e', 'taha');
		await gorunsun(sayfa, '#uygulama');
		await web.goto(sunucu.adres);
		await kapiyiCal(web, 'web');
		await sayfa.locator('#istekler .istek', { hasText: 'web' }).getByRole('button', { name: 'Kabul et' }).click();
		await gorunsun(web, '#uygulama');
		await Promise.all([sesliyeGir(sayfa), sesliyeGir(web)]);
		await Promise.all([duyuluyor(sayfa, 'web'), duyuluyor(web, 'taha')]);
	});

	await dene('ekran paylaşımı; art arda açılıp durdurulunca da donmaz', async () => {
		const paylas = async () => {
			await sayfa.click('#yayin-ac');
			await sayfa.locator('#yayin-menu button', { hasText: 'Ekranını paylaş' }).click();
		};
		const durdur = () => sayfa.locator('#yayinlar .yayin-kart.ben button', { hasText: 'Durdur' }).click();
		// Seçim penceresi, programın penceresinin küçük resmi çizilirken kapanırsa donardı (gui/main.go, baslikTazele).
		for (let i = 0; i < 12; i++) {
			await paylas();
			await durdur();
		}
		await paylas();
		const { frameWidth, frameHeight } = await kosul('kareler çözülüyor', async () => {
			const g = await gelen(web, 'taha', 'goruntu');
			return g.framesDecoded > 10 && g;
		}, 30000);
		await durdur();
		return `${frameWidth}×${frameHeight}`;
	});

	await dene('tam ekran: pencere de çerçevesiz bütün ekranı kaplar, sonra eski yerine döner', async () => {
		const boy = () => sayfa.evaluate(() => `${innerWidth}×${innerHeight}`);
		const ekran = await sayfa.evaluate(() => `${screen.width}×${screen.height}`);
		const boylar = [];
		for (const hal of ['Normal', 'Maximized']) {
			pencereHali(hal);
			const once = await kosul(hal, async () => !boylar.includes(await boy()) && boy());
			await sayfa.evaluate(() => $('ses-karti').requestFullscreen());
			await kosul('ekranı kapladı', async () => (await boy()) === ekran);
			await sayfa.evaluate(() => document.exitFullscreen());
			await kosul('eski boyuna döndü: ' + once, async () => (await boy()) === once);
			boylar.push(once);
		}
		return `${boylar.join(', ')} → ${ekran}`;
	});

	await dene('mesajdaki bağlantı varsayılan tarayıcıda açılır, sunucunun kendi bağlantısı yerinde', async () => {
		const gelenler = [];
		const disari = http.createServer((istek, yanit) => (gelenler.push(istek.url), yanit.end('tamam'))).listen(0, '127.0.0.1');
		await new Promise((coz) => disari.on('listening', coz));
		const baglanti = `http://127.0.0.1:${disari.address().port}/disari`;
		await mesajYaz(web, 'şuna bak: ' + baglanti);
		await sayfa.locator('#mesajlar a', { hasText: baglanti }).click();
		await kosul('tarayıcı açtı', () => gelenler.includes('/disari'), 40000);
		disari.close();
		oldur(`$k -match '${baglanti}'`);
		const kanal = sayfa.url().replace('genel', 'muhabbet');
		await mesajYaz(web, kanal);
		await sayfa.locator('#mesajlar a', { hasText: kanal }).click();
		await kosul('kanala geçti', async () => (await sayfa.textContent('#kanal-ad')) === 'muhabbet');
		await sayfa.locator('#yazi-kanallari .kanal', { hasText: 'genel' }).click();
		assert.deepEqual(sayfa.context().pages().map((s) => s.url().startsWith(adres)), [true]);
	});

	await dene('küçültülünce sayfa gizlenir, ses sürer, okunmamışlar başlıkta; ikinci kez açılınca pencere öne gelir', async () => {
		pencereHali('Minimized');
		await kosul('sayfa gizlendi', () => sayfa.evaluate(() => document.hidden));
		await mesajYaz(web, 'orada mısın', 'muhabbet');
		await kosul('başlıkta', () => assert.equal(baslik(), '(1) Arkadaşlar · Diszort') ?? true);
		const once = (await gelen(web, 'taha', 'mik')).totalAudioEnergy;
		await kosul('ses sürüyor', async () => (await gelen(web, 'taha', 'mik')).totalAudioEnergy > once + 0.02, 20000);
		execFileSync(PROGRAM, { env: ortam, timeout: 10000 });
		await kosul('pencere açıldı', () => sayfa.evaluate(() => !document.hidden));
		await sayfa.locator('#yazi-kanallari .kanal', { hasText: 'muhabbet' }).click();
		await kosul('okundu', () => assert.equal(baslik(), 'Arkadaşlar · Diszort') ?? true);
		assert.equal(gui.exitCode, null);
	});

	await dene('inen dosya İndirilenler klasörüne kaydedilir', async () => {
		const ad = path.basename(GECICI) + '.bin';
		const inen = path.join(os.homedir(), 'Downloads', ad);
		await web.evaluate((ad) => dosyalariPaylas([new File([new Uint8Array(1 << 20).fill(7)], ad)]), ad);
		const kart = sayfa.locator('.p2p-dosya', { hasText: ad });
		await kart.getByRole('button', { name: 'İndir' }).click();
		await kart.getByRole('button', { name: 'Kaydet' }).click({ timeout: 20000 });
		await kosul('kaydedildi: ' + inen, () => fs.existsSync(inen) && fs.readFileSync(inen).equals(Buffer.alloc(1 << 20, 7)));
		fs.rmSync(inen);
		assert.ok(sayfa.url().startsWith(adres));
	});

	await dene('sayfanın ya da tarayıcının süreci düşünce kendiliğinden geri gelir', async () => {
		for (const tur of ['renderer', null]) {
			await sayfa.evaluate(() => (window.dusecek = true));
			await sayfa.context().browser().close(); // bağlı kalan Playwright da sayfayla düşerdi
			tarayiciyiOldur(tur);
			await bekle(500);
			await sayfayaBaglan(adres);
			await gorunsun(sayfa, '#uygulama');
			assert.ok(!(await sayfa.evaluate(() => window.dusecek)), (tur || 'tarayıcı') + ' düşürülemedi');
		}
		await sesliyeGir(sayfa);
		await duyuluyor(web, 'taha');
	});

	await dene('kapatınca: aktarım sürüyorsa sorulur; yoksa sesli kanaldan hemen çıkılır', async () => {
		await sayfa.evaluate(() => (window.onbeforeunload = () => 'sürüyor'));
		await sayfa.click('#mesaj-alani'); // kullanıcı sayfaya dokunmamışsa tarayıcı sormaz
		const sorulsun = async () => {
			const soru = sayfa.waitForEvent('dialog', { timeout: 10000 });
			carpi();
			return soru;
		};
		await (await sorulsun()).dismiss();
		await bekle(1000);
		assert.equal(gui.exitCode, null);
		const kanalda = () => web.evaluate(() => kanallar.some((k) => k.kisiler?.some((p) => p.ad === 'taha')));
		assert.ok(await kanalda());
		await (await sorulsun()).accept();
		await kapansin();
		assert.equal(gui.exitCode, 0, gui.gunluk);
		await kosul('kanaldan çıktı', async () => !(await kanalda()), 3000);
	});

	await dene('sunucu kapalıyken açılırsa bekler, sunucu dönünce sormadan gruba girer', async () => {
		await sunucu.kapat();
		guiAc();
		await sayfayaBaglan('');
		await kosul('söylendi', async () => (await sayfa.textContent('p')) === `${adres} yanıt vermiyor; yeniden deneniyor…`, 20000);
		sunucu = await sunucuAc('gui', { ...sunucuAyari, port: sunucu.port }).acildi();
		await sayfayaBaglan(adres);
		await gorunsun(sayfa, '#uygulama');
	});

	const surum = execFileSync(PROGRAM, ['--surum'], { encoding: 'utf8' });
	if (!surum.startsWith('Diszort yerel')) {
		await dene('güncelleme: yeni sürüm arka planda yerine konur, sonraki açılışta o çalışır', async () => {
			const yeni = Buffer.concat([fs.readFileSync(IKILI), Buffer.from('yeni')]);
			const bilgi = JSON.stringify({ surum: 'v99.01.01_00_00', commit: 'fffffff', sha256: { [path.basename(IKILI)]: createHash('sha256').update(yeni).digest('hex') } });
			const yayin = http.createServer((istek, yanit) => yanit.end(istek.url === '/surum.json' ? bilgi : yeni)).listen(0, '127.0.0.1');
			await new Promise((coz) => yayin.on('listening', coz));
			ortam.DISZORT_INDIRME = `http://127.0.0.1:${yayin.address().port}`;
			for (const klasordekiler of [2, 1]) {
				// İlkinde eskisi kenarda durur (daha çalışıyor), ikincisinde silinmiştir.
				carpi();
				await kapansin();
				guiAc();
				await sayfayaBaglan(adres);
				await kosul('yerine kondu', () => fs.readFileSync(PROGRAM).equals(yeni) && fs.readdirSync(KLASOR).length === klasordekiler, 20000);
				if (klasordekiler === 2) delete ortam.DISZORT_INDIRME;
			}
			return surum.trim();
		});
	}
});
