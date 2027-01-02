// Linux programı (gui/linux/): penceresindeki sayfaya Playwright'la bağlanılır; kanalda karşısında gerçek bir Chromium
// vardır. Denemeler birbirinin bıraktığı durum üzerinde sırayla koşar; biri düşerse gerisi koşmaz.
//
//   node test/linux.js       cikti/ klasöründeki programı dener (derlemek için: make linux; ortam değişkenleri: ortak.js)
//
// Kendi ses sunucusunu (PulseAudio), ekranını (Xvfb) ve pencere yöneticisini (openbox) açar. Program motorunu internetten
// indirir.
'use strict';

const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { KOK, GECICI, MAKINE_IP, bekle, kosul, dene, calistir, atla, surecAc, chromiumAc, sunucuAc } = require('./ortak');
const { sayfayaBaglan, gorunsun, kapiyiCal, sesliyeGir, mesajYaz, gelen, duyuluyor } = require('./pencere');
const { konusma, muzik, wavYaz } = require('./sesler');

const IKILI = path.join(KOK, 'cikti/diszort-linux-x64');
if (!fs.existsSync(IKILI)) atla('program derlenmemiş (sh gui/linux/derle.sh)');
for (const arac of ['pulseaudio', 'pactl', 'Xvfb', 'openbox', 'wmctrl', 'xdotool', 'gio', 'import']) {
	if (spawnSync('which', [arac]).status) atla(`${arac} yok (sudo apt install pulseaudio pulseaudio-utils xvfb openbox wmctrl xdotool libglib2.0-bin imagemagick)`);
}

// Programın kendi klasörü ve ev dizini var.
const EV = path.join(GECICI, 'ev');
const KLASOR = path.join(EV, 'program');
const PROGRAM = path.join(KLASOR, 'diszort');
const VERI = path.join(EV, '.local/share/diszort');
const AYAR = path.join(VERI, 'ayar.json');
const KAPI = path.join(VERI, 'tarayici/DevToolsActivePort'); // tarayıcısının Playwright için açtığı kapı
const INDIRILENLER = path.join(EV, 'İndirilenler');
fs.mkdirSync(KLASOR, { recursive: true });
fs.copyFileSync(IKILI, PROGRAM);
fs.mkdirSync(path.join(EV, '.config'));
fs.writeFileSync(path.join(EV, '.config/user-dirs.dirs'), 'XDG_DOWNLOAD_DIR="$HOME/İndirilenler"\n');
const [guiSesi, webSesi, muzikSesi] = ['gui', 'web', 'muzik'].map((ad) => path.join(GECICI, ad + '.wav'));
wavYaz(guiSesi, [konusma(12)]);
wavYaz(webSesi, [konusma(12, { perde: 205, hece: 4.3, tohum: 99 })]);
wavYaz(muzikSesi, muzik(10));

// Varsayılan tarayıcı yerine: açılması istenen adresler bu dosyaya yazılır.
const ACILANLAR = path.join(GECICI, 'acilanlar');
fs.mkdirSync(path.join(GECICI, 'araclar'));
fs.writeFileSync(path.join(GECICI, 'araclar/xdg-open'), `#!/bin/sh\necho "$1" >>${ACILANLAR}\n`, { mode: 0o755 });

const ortam = { ...process.env, HOME: EV, LANG: 'C.UTF-8', PATH: path.join(GECICI, 'araclar') + ':' + process.env.PATH, XDG_RUNTIME_DIR: GECICI, PULSE_RUNTIME_PATH: path.join(GECICI, 'pulse') };
for (const ad of ['XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'WAYLAND_DISPLAY', 'PULSE_SERVER', 'DBUS_SESSION_BUS_ADDRESS']) delete ortam[ad];
ortam.no_proxy = '127.0.0.1,' + MAKINE_IP; // vekil sunucusu olan makinede ondan yalnızca motor iner
const x = (program, ...arg) => execFileSync(program, arg, { env: ortam, encoding: 'utf8', stdio: 'pipe' }).trim();

// Ekran ve ses aygıtları: programın hoparlörü diszort_hoparlor, mikrofonu diszort_mik (diszort_mikkaynak'a çalınan ses).
// Karşıdaki Chromium'un çaldıkları ayrı bir çıkışa gider: programın paylaştığı sesi ölçmeye karışmasın.
async function masaustuAc() {
	const cikis = (ad) => `--load=module-null-sink norewinds=1 sink_name=diszort_${ad} sink_properties=device.api=alsa`;
	surecAc('pulseaudio', ['-n', '--daemonize=no', '--exit-idle-time=-1', '--use-pid-file=no', '--load=module-native-protocol-unix', cikis('hoparlor'), cikis('mikkaynak'), cikis('karsi'), '--load=module-remap-source master=diszort_mikkaynak.monitor source_name=diszort_mik'], { env: ortam, stdio: 'ignore' });
	const ekran = surecAc('Xvfb', ['-displayfd', '1', '-screen', '0', '1280x800x24', '-nolisten', 'tcp'], { stdio: ['ignore', 'pipe', 'ignore'] });
	ortam.DISPLAY = ':' + (await new Promise((coz) => ekran.stdout.once('data', (no) => coz(String(no).trim()))));
	surecAc('openbox', [], { env: ortam, stdio: 'ignore' });
	await kosul('pencere yöneticisi açıldı', () => x('wmctrl', '-m'));
	await kosul('PulseAudio açıldı', () => x('pactl', 'info'));
	x('pactl', 'set-default-sink', 'diszort_hoparlor');
	x('pactl', 'set-default-source', 'diszort_mik');
}
// Aygıta ayrı bir uygulama gibi, döngüde çalar; dönüşü durdurur.
function cal(aygit, dosya) {
	let calan;
	const basla = () => (calan = surecAc('paplay', ['--device=' + aygit, dosya], { env: ortam, stdio: 'ignore' }).on('exit', (kod, sinyal) => sinyal || basla()));
	basla();
	return () => calan.kill('SIGKILL'); // paplay SIGTERM'i yakalar: kendiliğinden bitmiş görünürdü
}

// ---------------------------------------------------------------- program

let gui; // açılan süreç: https olmayan sunucuya ilk bağlanışta yerini yenisine bırakır
let sayfa; // programın içindeki sayfa
function guiAc() {
	fs.rmSync(KAPI, { force: true });
	gui = surecAc(PROGRAM, ['--remote-debugging-port=0'], { env: ortam, stdio: ['ignore', 'pipe', 'pipe'] });
	gui.gunluk = '';
	for (const akis of [gui.stdout, gui.stderr]) akis.on('data', (d) => (gui.gunluk += d));
}
const sayfaAcilsin = async (adres) => (sayfa = await sayfayaBaglan(KAPI, adres, 60000));
// Programın, komut satırı kalıba da uyan süreçleri.
const surecleri = (kalip = '') => (spawnSync('pgrep', ['-af', `^${VERI}/.*${kalip}`], { encoding: 'utf8' }).stdout || '').split('\n').filter(Boolean);
const oldur = (kalip) => spawnSync('pkill', ['-KILL', '-f', `^${VERI}/.*${kalip}`]);
process.prependListener('exit', () => oldur(''));
// Programın pencereleri: [no, başlık].
const pencereler = () => x('wmctrl', '-lx').split('\n').map((s) => s.match(/^(\S+) +\S+ +diszort\.\S+ +\S+ ?(.*)$/)?.slice(1)).filter(Boolean);
const baslik = () => pencereler()[0][1];
const carpi = () => x('wmctrl', '-i', '-c', pencereler()[0][0]); // pencerenin çarpısına basılmış gibi
const kapansin = () => kosul('program kapandı', () => !surecleri().length);

// ---------------------------------------------------------------- denemeler

calistir(async () => {
	await masaustuAc();
	const sunucuAyari = { gruplar: ['Arkadaşlar'], ortam: { HOST: '0.0.0.0' } };
	let sunucu = await sunucuAc('linux', sunucuAyari).acildi();
	const adres = `http://${MAKINE_IP}:${sunucu.port}`; // https değil: mikrofon ancak program bu adrese güvenirse açılır
	const web = await (await chromiumAc(webSesi, { env: { ...process.env, XDG_RUNTIME_DIR: GECICI, PULSE_RUNTIME_PATH: ortam.PULSE_RUNTIME_PATH, PULSE_SINK: 'diszort_karsi' } })).newPage({ permissions: ['microphone'] });
	cal('diszort_mikkaynak', guiSesi);
	dene.hatada = () => {
		const ad = path.join(KOK, 'cikti', `linux-${Date.now()}.png`);
		x('import', '-window', 'root', ad);
		console.error(`     ekran: ${ad}; sayfa: ${sayfa?.url()}\n${gui?.gunluk}\n${surecleri().join('\n')}\n${sunucu.gunluk.slice(-500)}`);
		process.exit();
	};

	const baglan = async (yazilan) => {
		await sayfa.fill('#adres', yazilan);
		await sayfa.click('button');
	};
	await dene('ilk açılış: motorunu indirir, uygulama menüsüne girer, adresi sorar; yanlış adres söylenir', async () => {
		guiAc();
		await sayfaAcilsin('data:');
		const alanKurulabilir = process.getuid() !== 0 && !spawnSync('unshare', ['-Urn', 'true']).status;
		assert.equal(/ --no-sandbox /.test(surecleri()[0]), !alanKurulabilir, 'korumalı alan yalnızca kurulamıyorsa kapatılmalı');
		for (const [yazilan, yanit] of [['a b', /anlaşılmadı/], ['HTTP://127.0.0.1:9/#x', /^http:\/\/127\.0\.0\.1:9 yanıt vermiyor/]]) {
			await baglan(yazilan);
			await kosul(yanit, async () => yanit.test(await sayfa.textContent('p')));
		}
		return `korumalı alan ${alanKurulabilir ? 'açık' : 'kapalı'}`;
	});

	await dene('sunucuya bağlanılır, adresi saklanır; sonra değiştirilebilir', async () => {
		await baglan(adres);
		await sayfaAcilsin(adres);
		assert.equal(JSON.parse(fs.readFileSync(AYAR)).sunucu, adres);
		await sayfa.click('#sunucu-degistir');
		await sayfa.waitForSelector('#adres');
		assert.equal(await sayfa.inputValue('#adres'), adres);
		await baglan(adres);
		await gorunsun(sayfa, '#gruplar .grup-satir');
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

	await dene('ekran paylaşımı: bilgisayarın sesi gider, kanaldakilerin sesi gitmez; vazgeçilir, art arda açılıp durdurulur', async () => {
		const sec = async (dugme, sesli = false) => {
			const acilan = sayfa.context().waitForEvent('page');
			await sayfa.click('#yayin-ac');
			await sayfa.locator('#yayin-menu button', { hasText: 'Ekranını paylaş' }).click();
			const secim = await acilan;
			await gorunsun(secim, '#kaynaklar .secili');
			await secim.setChecked('#ses', sesli);
			await bekle(400); // daha çabuk vazgeçilirse sayfa, tarayıcının hiç sormadan reddettiğini sanır (web/yayin.js)
			await secim.getByRole('button', { name: dugme }).click().catch(() => {}); // pencere o anda kapanır
			await kosul('seçim penceresi kapandı', () => secim.isClosed());
		};
		const durdur = () => sayfa.locator('#yayinlar .yayin-kart.ben button', { hasText: 'Durdur' }).click();
		// ms boyunca karşıya giden paylaşılan sesin enerjisi.
		const ses = async (ms) => {
			const enerji = async () => (await gelen(web, 'taha', 'yayin')).totalAudioEnergy || 0;
			const once = await enerji();
			await bekle(ms);
			return (await enerji()) - once;
		};
		await sec('Vazgeç');
		await bekle(300);
		assert.equal(await sayfa.evaluate(() => yayinVar() || $('durum').classList.contains('hata')), false);
		for (let i = 0; i < 5; i++) {
			await sec('Paylaş', i % 2 === 0);
			await durdur();
		}
		await sec('Paylaş', true);
		const { frameWidth, frameHeight } = await kosul('kareler çözülüyor', async () => {
			const g = await gelen(web, 'taha', 'goruntu');
			return g.framesDecoded > 10 && g;
		}, 30000);
		const yalnizcaKanal = await ses(3000); // program web'in konuşmasını çalıyor
		const durdurMuzigi = cal('diszort_hoparlor', muzikSesi);
		const muzikli = await kosul('müzik gidiyor', async () => {
			const e = await ses(2000);
			return e > 0.02 && e;
		}, 15000);
		assert.ok(yalnizcaKanal < 1e-5, `kanaldakilerin sesi paylaşılan sese karışmamalı: ${yalnizcaKanal}`);
		durdurMuzigi();
		assert.equal(surecleri('--ses').length, 1);
		await durdur();
		await kosul('ses yakalama bitti', () => !surecleri('--ses').length);
		return `${frameWidth}×${frameHeight}; ses: kanaldakiler ${yalnizcaKanal.toExponential(0)}, müzik ${muzikli.toFixed(2)}`;
	});

	await dene('tam ekran: pencere de çerçevesiz bütün ekranı kaplar, sonra eski yerine döner', async () => {
		const boy = () => sayfa.evaluate(() => `${innerWidth}×${innerHeight}`);
		const ekran = await sayfa.evaluate(() => `${screen.width}×${screen.height}`);
		const once = await boy();
		assert.notEqual(once, ekran);
		await sayfa.evaluate(() => $('ses-karti').requestFullscreen());
		await kosul('ekranı kapladı', async () => (await boy()) === ekran);
		await sayfa.evaluate(() => document.exitFullscreen());
		await kosul('eski boyuna döndü: ' + once, async () => (await boy()) === once);
		return `${once} → ${ekran}`;
	});

	await dene('mesajdaki bağlantı varsayılan tarayıcıda açılır, sunucunun kendi bağlantısı yerinde', async () => {
		const baglanti = 'https://ornek.com/a?b=c&d';
		await mesajYaz(web, 'şuna bak: ' + baglanti);
		await sayfa.locator('#mesajlar a', { hasText: baglanti }).click();
		await kosul('tarayıcı açtı', () => fs.readFileSync(ACILANLAR, 'utf8') === baglanti + '\n');
		const kanal = sayfa.url().replace('genel', 'muhabbet');
		await mesajYaz(web, kanal);
		await sayfa.locator('#mesajlar a', { hasText: kanal }).click();
		await kosul('kanala geçti', async () => (await sayfa.textContent('#kanal-ad')) === 'muhabbet');
		await sayfa.locator('#yazi-kanallari .kanal', { hasText: 'genel' }).click();
		assert.deepEqual(sayfa.context().pages().map((s) => s.url().startsWith(adres)), [true]);
	});

	await dene('küçültülünce ses sürer, okunmamışlar başlıkta; menüden yeniden açılınca pencere öne gelir', async () => {
		x('xdotool', 'windowminimize', pencereler()[0][0]);
		await kosul('sayfa gizlendi', () => sayfa.evaluate(() => document.hidden));
		await mesajYaz(web, 'orada mısın', 'muhabbet');
		await kosul('başlıkta', () => assert.equal(baslik(), '(1) Arkadaşlar · Diszort') ?? true);
		const once = (await gelen(web, 'taha', 'mik')).totalAudioEnergy;
		await kosul('ses sürüyor', async () => (await gelen(web, 'taha', 'mik')).totalAudioEnergy > once + 0.02, 20000);
		x('gio', 'launch', path.join(EV, '.local/share/applications/diszort.desktop'));
		await kosul('pencere açıldı', () => sayfa.evaluate(() => !document.hidden));
		await sayfa.locator('#yazi-kanallari .kanal', { hasText: 'muhabbet' }).click();
		await kosul('okundu', () => assert.equal(baslik(), 'Arkadaşlar · Diszort') ?? true);
		assert.equal(pencereler().length, 1);
	});

	await dene('inen dosya İndirilenler klasörüne kaydedilir, öncekinin üstüne yazılmaz', async () => {
		await web.evaluate(() => dosyalariPaylas([new File([new Uint8Array(1 << 20).fill(7)], 'yedi.bin')]));
		const kart = sayfa.locator('.p2p-dosya', { hasText: 'yedi.bin' });
		await kart.getByRole('button', { name: 'İndir' }).click();
		for (const ad of ['yedi.bin', 'yedi (1).bin']) {
			await kart.getByRole('button', { name: 'Kaydet' }).click({ timeout: 20000 });
			const inen = path.join(INDIRILENLER, ad);
			await kosul('kaydedildi: ' + inen, () => fs.readFileSync(inen).equals(Buffer.alloc(1 << 20, 7)));
		}
		assert.ok(sayfa.url().startsWith(adres));
	});

	await dene('sayfanın süreci düşünce kendiliğinden geri gelir', async () => {
		await sayfa.evaluate(() => (window.dusecek = true));
		await sayfa.context().browser().close();
		oldur('--type=renderer');
		await bekle(500);
		await sayfaAcilsin(adres);
		await gorunsun(sayfa, '#uygulama');
		assert.ok(!(await sayfa.evaluate(() => window.dusecek)), 'düşürülemedi');
		await sesliyeGir(sayfa);
		await duyuluyor(web, 'taha');
	});

	await dene('kapatınca: aktarım sürüyorsa sorulur; yoksa sesli kanaldan hemen çıkılır', async () => {
		sayfa.on('dialog', () => {}); // soruyu programın kendisi sorar; Playwright yanıtlamasın
		await sayfa.evaluate(() => (window.onbeforeunload = () => 'sürüyor'));
		await sayfa.click('#mesaj-alani'); // kullanıcı sayfaya dokunmamışsa tarayıcı sormaz
		const yanitla = async (...tuslar) => {
			carpi();
			await kosul('soruldu', () => pencereler().length === 2);
			await bekle(300);
			x('xdotool', 'key', ...tuslar);
		};
		await yanitla('Escape');
		await kosul('soru kapandı', () => pencereler().length === 1);
		await bekle(500);
		const kanalda = () => web.evaluate(() => kanallar.some((k) => k.kisiler?.some((p) => p.ad === 'taha')));
		assert.ok(await kanalda());
		x('wmctrl', '-i', '-r', pencereler()[0][0], '-e', '0,50,50,900,600');
		await yanitla('Tab', 'Return');
		await kapansin();
		await kosul('kanaldan çıktı', async () => !(await kanalda()), 3000);
	});

	// Motor indi; bundan sonra açılan programın dışarıya (sunucudan başka yere) istekleri bu vekil sunucuya gelir.
	const disari = [];
	const vekil = http.createServer((istek, yanit) => {
		disari.push(istek.url);
		yanit.writeHead(403).end();
	});
	vekil.on('connect', (istek, soket) => {
		disari.push(istek.url);
		soket.on('error', () => {}).end('HTTP/1.1 403 Forbidden\r\n\r\n');
	});
	await new Promise((coz) => vekil.listen(0, '127.0.0.1', coz));
	for (const ad of ['http_proxy', 'https_proxy', 'HTTP_PROXY', 'HTTPS_PROXY']) ortam[ad] = `http://127.0.0.1:${vekil.address().port}`;

	await dene('pencere bıraktığı boyda açılır; sunucu kapalıysa bekler, sunucu dönünce sormadan gruba girer', async () => {
		await sunucu.kapat();
		guiAc();
		await sayfaAcilsin('data:');
		await kosul('söylendi', async () => (await sayfa.textContent('p')) === `${adres} yanıt vermiyor; yeniden deneniyor…`, 20000);
		sunucu = await sunucuAc('linux', { ...sunucuAyari, port: sunucu.port }).acildi();
		await sayfaAcilsin(adres);
		await gorunsun(sayfa, '#uygulama');
		assert.deepEqual(await sayfa.evaluate(() => [innerWidth, innerHeight]), [900, 600]);
	});

	await dene('dışarıya güncelleme denetiminden başka istek gitmez', async () => {
		await sayfa.click('#metin');
		await sayfa.keyboard.type('yanlş yazlmş'); // yazım denetimi için sözlük de istenmez
		await bekle(1000);
		assert.deepEqual(disari.filter((adres) => adres !== 'github.com:443'), []);
	});

	const surum = x(PROGRAM, '--surum');
	if (!surum.startsWith('Diszort yerel')) {
		await dene('güncelleme: yeni sürüm arka planda yerine konur, sonraki açılışta o çalışır', async () => {
			const yeni = Buffer.concat([fs.readFileSync(IKILI), Buffer.from('yeni')]);
			const ozet = createHash('sha256').update(yeni).digest('hex');
			const bilgi = JSON.stringify({ surum: 'v99.01.01_00_00', commit: 'fffffff', sha256: { [path.basename(IKILI)]: ozet } });
			const yayin = http.createServer((istek, yanit) => yanit.end(istek.url === '/surum.json' ? bilgi : yeni)).listen(0, '127.0.0.1');
			await new Promise((coz) => yayin.on('listening', coz));
			ortam.DISZORT_INDIRME = `http://127.0.0.1:${yayin.address().port}`;
			carpi();
			await kapansin();
			guiAc();
			await sayfaAcilsin(adres);
			await kosul('yerine kondu', () => fs.readFileSync(PROGRAM).equals(yeni), 20000);
			assert.deepEqual(fs.readdirSync(KLASOR), ['diszort']);
			delete ortam.DISZORT_INDIRME;
			carpi();
			await kapansin();
			guiAc();
			await sayfaAcilsin(adres);
			const uygulamasi = `uygulama-${ozet.slice(0, 16)}`;
			assert.ok(surecleri(uygulamasi).length, surecleri().join('\n'));
			await kosul('öncekinin dosyaları silindi', () => assert.deepEqual(fs.readdirSync(VERI).filter((ad) => ad.startsWith('uygulama-')), [uygulamasi]) ?? true);
			return surum;
		});
	}
});
