// Terminal istemcisi (cli/, Go) gerçek sunucuda, gerçek Chromium'la aynı kanalda: komutlar stdin'den yazılır, çıktısı
// satır satır okunur. Denemeler birbirinin bıraktığı durum üzerinde sırayla koşar.
//
//   node test/cli.js         cikti/ klasöründeki programı dener (derlemek için: make cli; ortam değişkenleri: ortak.js)
//
// Linux'ta PulseAudio ve Xvfb gerekir: deneme kendi sanal ses aygıtlarını ve ekranını açar. Windows'ta masaüstünün
// kendisi kullanılır; ses aygıtı olmadığı için çalınan ve kaydedilen ses orada denenmez.
'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { KOK, GECICI, bekle, kosul, dene, calistir, atla, surecAc, chromiumAc, sunucuAc } = require('./ortak');
const { konusma, muzik, wavYaz } = require('./sesler');

const WINDOWS = process.platform === 'win32';
const IKILI = path.join(KOK, 'cikti', WINDOWS ? 'diszort-windows-x64.exe' : 'diszort-linux-x64');
if (!fs.existsSync(IKILI)) atla('program derlenmemiş (make cli)');
if (!WINDOWS) for (const arac of ['pulseaudio', 'Xvfb']) if (spawnSync('which', [arac]).status) atla(`${arac} yok (sudo apt install pulseaudio pulseaudio-utils xvfb)`);

// Programın kendi klasörü ve ev dizini var: ayar dosyası programın yanındadır, indirilenler evdedir.
const KLASOR = path.join(GECICI, 'program');
const PROGRAM = path.join(KLASOR, WINDOWS ? 'diszort.exe' : 'diszort');
const AYAR = path.join(KLASOR, 'diszort.json');
const EV = path.join(GECICI, 'ev');
fs.mkdirSync(KLASOR);
fs.mkdirSync(path.join(EV, 'Downloads'), { recursive: true });
fs.copyFileSync(IKILI, PROGRAM);
const ortam = { ...process.env, HOME: EV, USERPROFILE: EV, DISZORT_BETIK: '1' };
for (const ad of ['XDG_CONFIG_HOME', 'WAYLAND_DISPLAY', 'PULSE_SERVER']) delete ortam[ad];

const seslerde = Object.fromEntries(['cli', 'web', 'muzik'].map((ad) => [ad, path.join(GECICI, ad + '.wav')]));
wavYaz(seslerde.cli, [konusma(12)]);
wavYaz(seslerde.web, [konusma(12, { perde: 205, hece: 4.3, tohum: 99 })]);
wavYaz(seslerde.muzik, muzik(10));

// ---------------------------------------------------------------- sanal ses aygıtları ve ekran (Linux)

// CLI'ın hoparlörü diszort_hoparlor, mikrofonu diszort_mik'tir (diszort_mikkaynak'a çalınan ses). Chromium'un çaldıkları
// ayrı bir çıkışa gider: CLI'ınkini ölçmeye karışmasın.
async function aygitlariAc() {
	Object.assign(ortam, { XDG_RUNTIME_DIR: GECICI, PULSE_RUNTIME_PATH: path.join(GECICI, 'pulse') });
	const cikis = (ad, aciklama) => `--load=module-null-sink sink_name=${ad} rate=48000 channels=2 sink_properties=device.description=${aciklama}`;
	const mikrofon = '--load=module-remap-source master=diszort_mikkaynak.monitor source_name=diszort_mik source_properties=device.description=Deneme-Mikrofon';
	surecAc('pulseaudio', ['-n', '--daemonize=no', '--exit-idle-time=-1', '--use-pid-file=no', '--load=module-native-protocol-unix', cikis('diszort_hoparlor', 'Deneme-Hoparlor'), cikis('diszort_mikkaynak', 'Mik-Kaynagi'), cikis('diszort_tarayici', 'Tarayici'), mikrofon], { env: ortam, stdio: 'ignore' });
	const xvfb = surecAc('Xvfb', ['-displayfd', '1', '-screen', '0', '1280x720x24', '-nolisten', 'tcp'], { stdio: ['ignore', 'pipe', 'ignore'] });
	ortam.DISPLAY = ':' + (await new Promise((coz) => xvfb.stdout.once('data', (no) => coz(String(no).trim()))));
	await kosul('PulseAudio açıldı', () => pactl('info').status === 0);
	pactl('set-default-sink', 'diszort_hoparlor');
	pactl('set-default-source', 'diszort_mik');
}
const pactl = (...arg) => spawnSync('pactl', arg, { env: ortam, encoding: 'utf8' });
// Aygıta ayrı bir uygulama gibi, döngüde çalar; dönüşü durdurur.
function cal(aygit, dosya, ad = 'deneme') {
	let calan;
	const basla = () => (calan = surecAc('paplay', ['--device=' + aygit, '--client-name=' + ad, dosya], { env: ortam, stdio: 'ignore' }).on('exit', (kod, sinyal) => sinyal || basla()));
	basla();
	return () => calan.kill('SIGKILL'); // paplay SIGTERM'i yakalar: kendiliğinden bitmiş görünürdü
}
// Aygıtta ms boyunca çalanın gücü (dBFS) ve 20 ms'lik parçalarının sesli olanlarının oranı.
async function kaydet(aygit, ms) {
	const kayit = surecAc('parec', ['--device=' + aygit, '--rate=48000', '--channels=1', '--format=float32le', '--latency-msec=20'], { env: ortam });
	const veri = [];
	kayit.stdout.on('data', (d) => veri.push(d));
	await bekle(ms);
	kayit.kill();
	const ses = Buffer.concat(veri);
	const gucler = [];
	for (let i = 0; i + 3840 <= ses.length; i += 3840) {
		let guc = 0;
		for (let j = 0; j < 3840; j += 4) guc += ses.readFloatLE(i + j) ** 2 / 960;
		gucler.push(guc);
	}
	return { db: 10 * Math.log10(gucler.reduce((t, x) => t + x, 1e-12) / gucler.length), sesli: gucler.filter((g) => g > 1e-5).length / gucler.length };
}

// ---------------------------------------------------------------- terminal istemcisi

let cli = null;
let cikti = [];
function cliAc() {
	cikti = [];
	cli = surecAc(PROGRAM, [], { cwd: KLASOR, env: ortam });
	readline.createInterface({ input: cli.stdout }).on('line', (s) => cikti.push(s));
	readline.createInterface({ input: cli.stderr }).on('line', (s) => cikti.push('[stderr] ' + s));
}
const cliBirKez = (...arg) => spawnSync(PROGRAM, arg, { cwd: KLASOR, env: ortam, input: '', encoding: 'utf8', timeout: 10000 });
const cliYaz = (s) => cli.stdin.write(s + '\n');
// Çıktıda (bas'ıncı satırdan sonra) kalıba uyan satır.
const cliBekle = (kalip, ms = 20000, bas = 0) => kosul('CLI çıktısında ' + kalip, () => cikti.slice(bas).find((s) => kalip.test(s)), ms);
// Komutu yazar, ona verilen yanıtı bekler.
function cliSor(komut, kalip, ms = 5000) {
	const bas = cikti.length;
	cliYaz(komut);
	return cliBekle(kalip, ms, bas);
}
const cliDurum = async () => JSON.parse((await cliSor('/durum json', /^DURUM /)).slice(6));

// ---------------------------------------------------------------- denemeler

calistir(async () => {
	if (!WINDOWS) await aygitlariAc();
	const sunucu = await sunucuAc('cli', { gruplar: ['Arkadaşlar', 'Oyun'] }).acildi();
	const grup = await sunucu.grup('Arkadaşlar');
	const tarayici = await chromiumAc(seslerde.web, { env: { ...ortam, HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, PULSE_SINK: 'diszort_tarayici' } });
	const sayfa = await tarayici.newPage({ permissions: ['microphone'] });
	const sayfaHatalari = [];
	sayfa.on('pageerror', (h) => sayfaHatalari.push(h.message));
	dene.hatada = () => '     CLI çıktısının sonu:\n' + cikti.slice(-25).map((s) => '     | ' + s).join('\n');

	const mesajGorunsun = (metin) => kosul(`Chromium'da "${metin}"`, () => sayfa.evaluate((m) => [...document.querySelectorAll('#mesajlar .metin')].some((e) => e.textContent === m), metin));
	// Chromium'un CLI'la bağlantısı: gelen kanalların istatistikleri (inbound-rtp).
	const tarayicida = (ad = 'taha') =>
		sayfa.evaluate(async (ad) => {
			const es = esler.get(ad);
			const gelen = async (tr) => (tr && [...(await tr.receiver.getStats()).values()].find((x) => x.type === 'inbound-rtp')) || {};
			return es?.pc && { durum: es.pc.connectionState, oturum: es.oturum, gidenRed: redAnlasildi(es.mik.tr, 'giden'), mik: await gelen(es.mik.tr), yayin: await gelen(es.yayin.tr), goruntu: await gelen(es.goruntu.tr) };
		}, ad);
	// ms boyunca kanaldan gelenler: aynı istatistiklerin farkı.
	const gelen = async (kanal, ms = 3000) => {
		const once = (await tarayicida())[kanal];
		await bekle(ms);
		const sonra = (await tarayicida())[kanal];
		return Object.fromEntries(Object.keys(sonra).map((alan) => [alan, sonra[alan] - (once[alan] || 0)]));
	};

	await dene('giriş: grup seçilir, ad sorulur; ayar dosyası programın yanında, grubun anahtarı içinde', async () => {
		fs.writeFileSync(AYAR, JSON.stringify({ sunucu: sunucu.adres }));
		cliAc();
		await cliBekle(/^ {2}2\. Oyun · çevrimiçi kimse yok$/);
		await cliBekle(/^Hangi grup\?/);
		cliYaz('arkadaşlar');
		await cliBekle(/^Adın/);
		cliYaz('taha');
		await cliBekle(/Kapıyı çaldın; izin bekleniyor/);
		await sunucu.yanitla('e', 'taha', 'Arkadaşlar');
		await cliBekle(/^Girdin: Arkadaşlar · taha/);
		await cliBekle(/── #genel ──/);
		const ayar = JSON.parse(fs.readFileSync(AYAR, 'utf8'));
		assert.deepEqual([ayar.sunucu, ayar.grup, ayar.ad, Object.keys(ayar.gruplar)], [sunucu.adres, grup.id, 'taha', [grup.id]]);
		assert.match(ayar.gruplar[grup.id].anahtar, /^[0-9a-f]{128}$/);
		if (!WINDOWS) assert.equal(fs.statSync(AYAR).mode & 0o777, 0o600, 'ayar dosyası yalnızca kullanıcıya açık olmalı');
		assert.deepEqual(fs.readdirSync(KLASOR).sort(), [path.basename(PROGRAM), 'diszort.json']);
		if (WINDOWS) return;
		for (const [ayarAdi, aygit] of [['mik', 'Deneme-Mikrofon'], ['hoparlör', 'Deneme-Hoparlor']]) await cliSor(`/ayar ${ayarAdi} ${aygit}`, /Kaydedildi/);
		await cliSor('/ayar', /mikrofon: .*(Deneme-Mikrofon|diszort_mik)/);
		await cliBekle(/hoparlör: .*(Deneme-Hoparlor|diszort_hoparlor)/);
	});

	await dene("kapı: Chromium'daki kişinin isteği CLI'da görünür, /kabul ile alınır", async () => {
		await sayfa.goto(sunucu.adres + '/#' + grup.id);
		await sayfa.fill('#ad', 'web');
		await sayfa.click('#gir');
		await cliBekle(/! web girmek istiyor/);
		cliYaz('/kabul web');
		await sayfa.waitForSelector('#uygulama:not([hidden])', { timeout: 20000 });
		await cliBekle(/web içeri alındı/);
	});

	await dene('yazı: iki yönde', async () => {
		cliYaz('terminalden merhaba 😀');
		await mesajGorunsun('terminalden merhaba 😀');
		await sayfa.fill('#metin', 'tarayıcıdan selam @taha');
		await sayfa.press('#metin', 'Enter');
		await cliBekle(/web: tarayıcıdan selam @taha/);
	});

	await dene('aynı klasörde ikinci kopya açılmaz', () => {
		const { status, stderr } = cliBirKez();
		assert.notEqual(status, 0);
		assert.match(stderr, /zaten açık/);
	});

	const konusmayiKes = WINDOWS ? null : cal('diszort_mikkaynak', seslerde.cli);
	await dene('ses: iki yönde, kayıplara karşı yedekle (RED); CLI gelen sesi hoparlöre çalar', async () => {
		cliYaz('/ses Sesli Sohbet');
		await cliBekle(/Sesli Sohbet kanalına girdin/);
		await sayfa.locator('#ses-kanallari .kanal', { hasText: 'Sesli Sohbet' }).click();
		await kosul('bağlandılar', async () => (await cliDurum()).esler.web?.durum === 'connected' && (await tarayicida())?.durum === 'connected', 30000);
		await bekle(1500);
		const once = (await cliDurum()).esler.web.mik.alinan;
		const [ses, hoparlor] = await Promise.all([gelen('mik'), WINDOWS || kaydet('diszort_hoparlor.monitor', 3000)]);
		const { mik, gidenRed, yol, ms } = (await cliDurum()).esler.web;
		const alinan = `CLI ${mik.alinan - once} paket aldı (toplamda ${mik.red} yedekli, ${mik.uydurulan} uydurulan), ${yol} ${ms} ms`;
		assert.ok(mik.alinan - once > 100 && mik.red > 0 && (await tarayicida()).gidenRed, alinan);
		assert.match(yol, /^(P2P|TURN)$/);
		if (WINDOWS) return alinan;
		assert.ok(hoparlor.db > -45 && hoparlor.sesli > 0.2, 'CLI gelen sesi hoparlöre çalmalı: ' + JSON.stringify(hoparlor));
		assert.ok(ses.totalAudioEnergy > 0.02, "Chromium CLI'ı duymalı: " + ses.totalAudioEnergy);
		assert.ok((ses.concealedSamples - ses.silentConcealedSamples) / ses.totalSamplesReceived < 0.05, 'Chromium çözerken çok uyduruyor');
		// Alınan kodek "opus" bildirilir; yedek, paket başına bayttan anlaşılır.
		assert.equal(gidenRed, true);
		await cliSor('/ayar red kapalı', /Kaydedildi/);
		await bekle(500);
		const yedeksiz = await gelen('mik', 2000);
		await cliSor('/ayar red açık', /Kaydedildi/);
		const [yedekli, tekli] = [ses, yedeksiz].map((x) => x.bytesReceived / x.packetsReceived);
		assert.ok(yedekli > tekli * 1.5, `yedekli paket ${yedekli} bayt, yedeksiz ${tekli}`);
		return `${alinan}, hoparlörü ${hoparlor.db.toFixed(0)} dBFS; Chromium'a paket başına ${yedekli.toFixed(0)} bayt (yedeksiz ${tekli.toFixed(0)})`;
	});

	await dene('/debug: aramızdaki bağlantı; iki yönde sayılan paketler, kayıp, ping', async () => {
		const sayi = (s) => Number(s.replaceAll('.', ''));
		const [satir, kayip, toplam, ayrinti] = await kosul('iki yön de sayılıyor', async () => {
			const bas = cikti.length;
			await cliSor('/debug', /^Debug · Sesli Sohbet · \d+:\d\d$/);
			await bekle(200);
			const [ilk, ikinci, ...fazla] = cikti.slice(bas + 1);
			assert.deepEqual(fazla, [], 'iki kişilik kanalda tek bağlantı olmalı');
			const [satir, kayip, paket] = ilk.match(/^ {2}web · kayıp ([\d.]+) \/ ([\d.]+) \(%[\d,]+\) · ping \d+ ms$/);
			return sayi(paket) > 400 && [satir, sayi(kayip), sayi(paket), ikinci];
		}, 20000, 1000);
		const [gelen, giden] = ayrinti.match(/^ {6}gelen [\d.]+ \/ ([\d.]+) \(%[\d,]+\) · giden [\d.]+ \/ ([\d.]+) \(%[\d,]+\)$/).slice(1).map(sayi);
		assert.equal(gelen + giden, toplam);
		assert.ok(gelen > 100 && (WINDOWS || giden > 100) && kayip < toplam * 0.02, satir + ayrinti); // mikrofonsuz makineden ses gitmez
		return satir.trim() + ' | ' + ayrinti.trim();
	});

	await dene('/nick: iki yandan da ad değişince ses sürer; teklif eden değişiyorsa bağlantı yeniden kurulur', async () => {
		await cliSor('/nick salak', /^! Bu ad uygun değil/);
		const duyuyorlar = (terminal, web) =>
			kosul(`${terminal} ile ${web} birbirini duyuyor`, async () => {
				const olc = async () => [(await cliDurum()).esler[web]?.mik?.alinan, (await tarayicida(terminal))?.mik.packetsReceived];
				const once = await olc();
				await bekle(500);
				const sonra = await olc();
				return sonra[0] > once[0] + 10 && (WINDOWS || sonra[1] > once[1] + 10) && (await tarayicida(terminal)).oturum;
			}, 20000);
		const ilk = (await tarayicida()).oturum;
		await cliSor('/nick zoe', /^· Yeni adın: zoe$/); // teklifi artık terminal verir
		const terminalin = await duyuyorlar('zoe', 'web');
		assert.notEqual(terminalin, ilk);
		const bas = cikti.length;
		await sayfa.click('#ad-degistir');
		await sayfa.fill('#pencere-girdi', 'Web');
		await sayfa.click('#pencere-tamam');
		await cliBekle(/^· web adını değiştirdi: Web$/, 5000, bas);
		assert.equal(await duyuyorlar('zoe', 'Web'), terminalin, 'teklifi yine terminal veriyor: bağlantıya dokunulmamalı');
		await sayfa.click('#ad-degistir');
		await sayfa.fill('#pencere-girdi', 'web');
		await sayfa.click('#pencere-tamam');
		await cliBekle(/^· Web adını değiştirdi: web$/, 5000, bas);
		await cliSor('/nick taha', /^· Yeni adın: taha$/);
		assert.notEqual(await duyuyorlar('taha', 'web'), terminalin);
	});

	if (!WINDOWS) {
		await dene('yankı engelleme: hoparlörden mikrofona dönen ses kanala geri gitmez', async () => {
			konusmayiKes(); // mikrofona yalnızca hoparlörün yankısı gelsin
			// adjust_time=0: odanın gecikmesi sabittir; modül kendi gecikmesini hız değiştirerek ayarlamasın.
			const oda = pactl('load-module', 'module-loopback', 'source=diszort_hoparlor.monitor', 'sink=diszort_mikkaynak', 'latency_msec=30', 'adjust_time=0').stdout.trim();
			try {
				await cliSor('/ayar eşik kapalı', /Kaydedildi/); // eşik yankıyı gizlemesin
				await bekle(1000);
				// Makine takılır: CLI hoparlörün tamponunu büyütür, çalınanla yankısının arası değişir.
				for (let i = 0; i < 4; i++) {
					cli.kill('SIGSTOP');
					await bekle(200);
					cli.kill('SIGCONT');
					await bekle(600);
				}
				const kapali = (await gelen('mik')).totalAudioEnergy;
				assert.ok(kapali > 0.005, 'denemenin kendisi: yankı oluşmadı');
				await cliSor('/ayar yankı açık', /Kaydedildi/);
				// Süzgecin oturması birkaç saniye sürer; makine o sırada takılırsa yeniden oturur.
				const acik = await kosul(`yankı onda birine indi (kapalıyken ${kapali})`, async () => {
					const { totalAudioEnergy } = await gelen('mik');
					return totalAudioEnergy < kapali / 10 && totalAudioEnergy + 1e-9;
				}, 20000);
				return `dönen kendi sesi ${(10 * Math.log10(kapali / acik)).toFixed(0)} dB azaldı`;
			} finally {
				pactl('unload-module', oda);
				cliYaz('/ayar yankı kapalı');
				cliYaz('/ayar eşik 10');
			}
		});

		await dene('ses paylaşımı: uygulamaların sesi gider, kendi çaldığı gitmez', async () => {
			const muzigiKes = cal('diszort_hoparlor', seslerde.muzik, 'muzikcalar');
			try {
				cliYaz('/paylaş ses');
				const { yayin } = await kosul('uygulama yakalandı', async () => {
					const d = await cliDurum();
					return d.yayin.ses && d.yayin.uygulamalar?.includes('muzikcalar') && d;
				});
				assert.ok(!yayin.uygulamalar.some((ad) => /diszort/i.test(ad)), 'kendi çaldığını paylaşmamalı: ' + yayin.uygulamalar);
				await kosul("Chromium'da kartı var", () => sayfa.evaluate(() => !!document.querySelector('#yayinlar .yayin-kart[data-ad="taha"]')));
				await bekle(1000);
				assert.ok((await gelen('yayin')).totalAudioEnergy > 0.02, 'Chromium paylaşılan sesi almalı');
				cliYaz('/paylaş dur');
				await kosul('bitti', async () => !(await cliDurum()).yayin.ses);
			} finally {
				muzigiKes();
			}
		});
	}

	await dene('ekran paylaşımı: Chromium görüntüyü çözer', async () => {
		cliYaz('/paylaş ekran');
		await cliBekle(/Ekranın paylaşılıyor/);
		const { goruntu } = await kosul('kareler çözülüyor', async () => {
			const t = await tarayicida();
			return t.goruntu.framesDecoded > 10 && t;
		}, 30000);
		const { framesDecoded } = await gelen('goruntu', 2000);
		assert.ok(framesDecoded >= 10, 'kareler akmalı: ' + framesDecoded);
		const { bilgi } = (await cliDurum()).yayin;
		assert.equal(`${goruntu.frameWidth}×${goruntu.frameHeight}`, bilgi.match(/→ (\d+×\d+)/)[1]);
		if (!WINDOWS) assert.equal(goruntu.frameWidth, 1280);
		cliYaz('/paylaş dur');
		await kosul('bitti', async () => !(await cliDurum()).yayin.ekran);
		return `${bilgi}; ${framesDecoded / 2} kare/sn`;
	});

	await dene("dosya: Chromium'dan inenin içeriği aynı; CLI'ın resmi Chromium'da önizlenir", async () => {
		const [veri, resim] = await sayfa.evaluate(async () => {
			const veri = new Uint8Array(3 << 20);
			for (let i = 0; i < veri.length; i += 65536) crypto.getRandomValues(veri.subarray(i, i + 65536));
			dosyalariPaylas([new File([veri], 'chromiumdan.bin')]);
			const tuval = Object.assign(document.createElement('canvas'), { width: 24, height: 16 });
			tuval.getContext('2d').fillRect(0, 0, 12, 16);
			const adres = (parca) => new Promise((coz) => Object.assign(new FileReader(), { onload: (e) => coz(e.target.result.split(',')[1]) }).readAsDataURL(parca));
			return [await adres(new Blob([veri])), tuval.toDataURL().split(',')[1]];
		});
		await cliBekle(/\[\d+\] chromiumdan\.bin/);
		const inen = (await cliSor('/indir chromiumdan.bin', /İndirildi: /, 30000)).match(/İndirildi: (.*)$/)[1];
		// Windows'ta kullanıcının gerçek İndirilenler klasörüne iner.
		if (WINDOWS) assert.match(inen, /^[A-Z]:\\.*\\Downloads\\chromiumdan( \(\d+\))?\.bin$/);
		else assert.equal(inen, path.join(EV, 'Downloads', 'chromiumdan.bin'));
		assert.ok(fs.readFileSync(inen).equals(Buffer.from(veri, 'base64')), 'inen dosyanın içeriği farklı');
		fs.rmSync(inen);
		const dosya = path.join(GECICI, 'cliden.png');
		fs.writeFileSync(dosya, Buffer.from(resim, 'base64'));
		cliYaz('/dosya ' + dosya);
		await kosul('önizleme geldi', () => sayfa.evaluate(() => [...document.querySelectorAll('#mesajlar .p2p-dosya img.onizleme')].at(-1)?.naturalWidth === 24), 30000);
	});

	await dene('gruplar: /gruplar listeler; sesli kanaldan başka gruba geçilir, geri dönülür', async () => {
		await cliSor('/gruplar', /^ {2}1\. Arkadaşlar · buradasın · 2 çevrimiçi$/);
		await cliSor('/grup oyun', /^Oyun grubuna geçince sesli kanaldan çıkarsın\. Geçilsin mi\?/);
		await cliSor('e', /^Adın \[taha\]/);
		cliYaz('');
		await sunucu.yanitla('e', 'taha', 'Oyun');
		await cliBekle(/^Girdin: Oyun · taha · 1 kişi/);
		await kosul("Chromium taha'nın gittiğini gördü", () => sayfa.evaluate(() => document.querySelector('#cevrimici-sayac').textContent === '1' && !esler.has('taha')));
		await cliSor('yalnızca oyun grubuna', /taha: yalnızca oyun grubuna/);
		await cliSor('/grup 1', /^Girdin: Arkadaşlar · taha · 2 kişi/, 10000); // anahtarıyla, sorulmadan
		assert.doesNotMatch(await sayfa.textContent('#mesajlar'), /yalnızca oyun grubuna/, 'mesaj öbür gruba gitti');
	});

	await dene('/çık ile kapanır; yeniden açılınca sormadan son gruba bağlanır', async () => {
		cliYaz('/çık');
		await kosul('kapandı', () => cli.exitCode !== null);
		assert.equal(cli.exitCode, 0);
		cliAc();
		await cliBekle(/^Girdin: Arkadaşlar · taha/);
		cliYaz('yeniden açılan programdan');
		await mesajGorunsun('yeniden açılan programdan');
		const surum = cliBirKez('--surum').stdout.trim();
		assert.match(surum, /^Diszort /);
		return `${surum}, ${(fs.statSync(PROGRAM).size / 1e6).toFixed(1)} MB`;
	});

	await dene("Chromium'da sayfa hatası yok", () => assert.deepEqual(sayfaHatalari, []));
});
