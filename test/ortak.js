// Denemelerin ortak işleri: sunucuyu ve sahte mikrofonlu Chromium'u açma, gruba bağlanma, denemeleri koşma.
//
//   SUNUCU=<dosya>    derlenmiş sunucuyla (verilmezse depodan derlenir); SUNUCU_GUNLUK=1: günlüğünü göster
//   DENEME=<kalıp>    yalnızca adı uyan denemeler
//   ZORUNLU=1         gereken bir araç yoksa deneme atlanmaz, başarısız olur (CI)
'use strict';

const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const KOK = path.resolve(__dirname, '..');
const GECICI = fs.mkdtempSync(path.join(os.tmpdir(), 'diszort-deneme-'));
const bekle = (ms) => new Promise((r) => setTimeout(r, ms));

// fn doğru bir değer verene kadar bekler; fn'in hatası da "henüz değil" sayılır.
async function kosul(aciklama, fn, ms = 10000, aralik = 50) {
	let son;
	for (const bitis = Date.now() + ms; Date.now() < bitis; await bekle(aralik)) {
		try {
			son = await fn();
			if (son) return son;
		} catch (h) {
			son = h.message;
		}
	}
	throw new Error(`beklenen olmadı (${ms} ms): ${typeof aciklama === 'function' ? aciklama() : aciklama}; son: ${JSON.stringify(son)}`);
}

// ---------------------------------------------------------------- denemeleri koşma

const secili = new RegExp(process.env.DENEME || '.');
let gecen = 0;

// fn'in döndürdüğü yazı sonucun altına yazılır. dene.hatada: deneme düşünce ayrıca yazılacaklar.
async function dene(ad, fn) {
	if (!secili.test(ad)) return;
	const bas = Date.now();
	try {
		const ek = await fn();
		gecen++;
		console.log(`ok   ${ad} (${((Date.now() - bas) / 1000).toFixed(1)} sn)${ek ? '\n     ' + ek : ''}`);
	} catch (h) {
		process.exitCode = 1;
		console.error(`HATA ${ad}\n     ${h?.stack || h}`);
		console.error((await dene.hatada?.()) || '');
	}
}
// denemeler: { ad: fn }, hepsi aynı anda koşar; ya da hazırlığı yapıp bunları veren (veya dene()'yi sırayla çağıran) işlev.
async function calistir(denemeler) {
	try {
		if (typeof denemeler === 'function') denemeler = await denemeler();
		await Promise.all(Object.entries(denemeler || {}).map(([ad, fn]) => dene(ad, fn)));
	} catch (h) {
		process.exitCode = 1;
		console.error(h);
	}
	console.log(process.exitCode ? 'BAŞARISIZ' : `Hepsi geçti (${gecen}).`);
	process.exit();
}
function atla(neden) {
	console.log('Atlandı: ' + neden);
	process.exit(process.env.ZORUNLU === '1' ? 1 : 0);
}

// ---------------------------------------------------------------- süreçler

const surecler = new Set();
function surecAc(program, arg, secenek) {
	const s = spawn(program, arg, secenek);
	surecler.add(s);
	s.on('close', () => surecler.delete(s));
	return s;
}
process.on('exit', () => {
	for (const s of surecler) s.kill('SIGKILL'); // sunucunun bekçisiyse çocuğu da onunla kapanır
	fs.rmSync(GECICI, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 }); // Windows'ta kapanan süreç dosyasını biraz daha tutar
});
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => process.exit(1));

// Google'ın uzaktan açabileceği denetimler, açık: bağlantıdaki ses bölümlerinin kodek ayarları aynı olmalı; kendi
// açıklamamızda stereo=1 (68) dışında bir şey değiştirilemez.
const DENETIMLER = '--force-fieldtrials=WebRTC-SdpBundlePayloadTypeCollisionCheck/Enabled/WebRTC-NoSdpMangleAllowForTesting/Enabled,68/';
// Mikrofonu ses dosyasını çalan Chromium.
function chromiumAc(ses, { arg = [], ...secenek } = {}) {
	let chromium;
	try {
		({ chromium } = require('playwright'));
	} catch {
		atla('playwright kurulu değil (cd test && npm install && npx playwright install chromium)');
	}
	const izinler = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-audio-capture=' + ses, '--autoplay-policy=no-user-gesture-required'];
	return chromium.launch({ args: [...izinler, DENETIMLER, ...arg], ...secenek });
}

// ---------------------------------------------------------------- sunucu

// ek: pakete yalnızca bu derlemede eklenecek Go kaynağı (bilerek bozuk bir sürüm için). Derleme bitene kadar
// süreç durur: süre tutan denemeler başlamadan çağrılmalı.
function derle(cikti, surum = 'yerel', commit = '', ek = '') {
	const kaplama = [];
	if (ek) {
		fs.writeFileSync(cikti + '.go', ek);
		fs.writeFileSync(cikti + '.json', JSON.stringify({ Replace: { [path.join(KOK, 'sunucu/deneme_eki.go')]: cikti + '.go' } }));
		kaplama.push('-overlay', cikti + '.json');
	}
	execFileSync('go', ['build', '-trimpath', ...kaplama, '-ldflags', `-X main.surum=${surum} -X main.commit=${commit}`, '-o', cikti, './sunucu'], {
		cwd: KOK,
		env: { ...process.env, CGO_ENABLED: '0' },
		stdio: 'inherit',
	});
	return cikti;
}
let derlenen = process.env.SUNUCU && path.resolve(process.env.SUNUCU);
const sunucuProgrami = () => (derlenen ||= derle(path.join(GECICI, 'diszort-sunucu' + (process.platform === 'win32' ? '.exe' : ''))));

// Makinenin kendi adresi: mikrofon izni olan Chromium 127.0.0.1'deki STUN/TURN'ü kullanmaz.
const MAKINE_IP = Object.values(os.networkInterfaces()).flat().find((a) => a.family === 'IPv4' && !a.internal)?.address || '127.0.0.1';

// Aynı anda çalışan deneme süreçlerinin kapıları çakışmasın: ardışık süreç numaralarının arası 60 kapı.
let siradakiPort = 20000 + (process.pid % 200) * 60;

// ad: geçici klasördeki yeri (aynı adla açılan sunucu öncekinin verisiyle açılır). bekci: gerçek kullanımdaki
// gibi, başında bekçiyle. ortam: ayarlar (PORT gibi, öneksiz). terminal: false ise yanıt yazılamaz (nohup, cron).
function sunucuAc(ad, { gruplar = ['deneme'], ortam = {}, bekci = false, terminal = true, program = sunucuProgrami(), arg = [], port = (siradakiPort += 2) } = {}) {
	const klasor = path.join(GECICI, ad);
	for (const g of gruplar) fs.mkdirSync(path.join(klasor, 'gruplar', g), { recursive: true });
	const ayar = { HOST: '127.0.0.1', PORT: port, TURN_PORT: port + 1, DIS_IP: MAKINE_IP, GIRIS_ARALIK_MS: 0, TANI: 0, KLASOR: klasor, BEKCI: bekci ? 1 : 0, ...ortam };
	const cevre = { ...process.env, ...Object.fromEntries(Object.entries(ayar).map(([a, d]) => ['DISZORT_' + a, String(d)])) };
	const s = { port, klasor, adres: `http://127.0.0.1:${port}`, gunluk: '', gruplar: path.join(klasor, 'gruplar') };
	s.surec = surecAc(program, arg, { env: cevre, stdio: [terminal ? 'pipe' : 'ignore', 'pipe', 'pipe'] });
	s.surec.stdin?.on('error', () => {}); // kapanan sunucuya yazılan
	for (const akis of [s.surec.stdout, s.surec.stderr]) {
		akis.setEncoding('utf8');
		akis.on('data', (d) => {
			s.gunluk += d;
			if (process.env.SUNUCU_GUNLUK) process.stderr.write(d);
		});
	}
	s.bitti = new Promise((coz) => s.surec.on('close', (kod, sinyal) => coz(sinyal ?? kod)));
	s.acildi = async () => {
		await kosul(() => 'sunucu açıldı\n' + s.gunluk, () => s.surec.exitCode !== null || /Diszort çalışıyor/.test(s.gunluk));
		if (s.surec.exitCode !== null) throw new Error('sunucu kapandı\n' + s.gunluk);
		return s;
	};
	s.kapat = () => {
		s.surec.kill('SIGTERM');
		return s.bitti;
	};
	s.json = async (yol) => (await fetch(s.adres + yol)).json();
	s.saglik = () => s.json('/saglik');
	s.grup = async (grupAdi = gruplar[0]) => (await s.json('/gruplar')).gruplar.find((g) => g.ad === grupAdi);
	// Gruba bağlanır; giris verilirse girmeyi de dener (yanıtı: baglanti.giris).
	s.baglan = async (giris, grupAdi) => {
		const g = await s.grup(grupAdi);
		const b = await istemci(s.adres, g.id);
		if (giris) {
			b.yolla({ type: 'giris', id: 'sekme', ...giris });
			b.giris = await b.bekle((m) => ['hazir', 'giris-red', 'bekleniyor'].includes(m.type));
		}
		return b;
	};
	// Kapıyı çalana sunucunun terminalinden yanıt verir (e: kabul, h: ret). Numarası, anlaşılmayan bir satır
	// yazılınca çıkan listededir.
	s.yanitla = async (yanit, kisi, grupAdi = gruplar[0]) => {
		const no = await kosul(() => `${kisi} kapıda\n${s.gunluk}`, async () => {
			const bas = s.gunluk.length;
			s.surec.stdin.write('?\n');
			await kosul('kapıdakiler yazıldı', () => /Kapıda bekleyen.*\n/.test(s.gunluk.slice(bas)));
			await bekle(20);
			return s.gunluk.slice(bas).split('\n').find((x) => x.endsWith(` [${grupAdi}] ${kisi}`))?.match(/ e(\d+) /)[1];
		});
		s.surec.stdin.write(yanit + no + '\n');
	};
	// Yeni grubun ilk kişisi: içeride kimse olmadığı için terminalden kabul edilir (anahtarı: baglanti.giris.anahtar).
	s.ilkKisi = async (kisi = 'taha', grupAdi) => {
		const b = await s.baglan({ ad: kisi }, grupAdi);
		await s.yanitla('e', kisi, grupAdi);
		b.giris = await b.bekle('hazir');
		return b;
	};
	// Kapıyı çalıp içerideki birinin kabulüyle girer.
	s.gir = async (kisi, kabulEden) => {
		const b = await s.baglan({ ad: kisi });
		const { id } = await kabulEden.bekle((m) => m.type === 'giris-istegi' && m.ad === kisi);
		kabulEden.yolla({ type: 'giris-karari', id, kabul: true });
		b.giris = await b.bekle('hazir');
		return b;
	};
	return s;
}

// Gruba açılmış WebSocket; gelen iletiler biriktirilir.
function istemci(adres, grupKimligi) {
	return new Promise((coz, red) => {
		const tamAdres = `${adres.replace(/^http/, 'ws')}/rtc?grup=${encodeURIComponent(grupKimligi)}`;
		const ws = new WebSocket(tamAdres);
		const gelen = [];
		const bekleyen = [];
		ws.onmessage = (e) => {
			const m = JSON.parse(e.data);
			const i = bekleyen.findIndex((b) => b.uyar(m));
			if (i >= 0) bekleyen.splice(i, 1)[0].coz(m);
			else gelen.push(m);
		};
		// Türü ya da koşulu uyan ileti (gelmişse hemen).
		ws.bekle = (aranan, ms = 4000) => {
			const uyar = typeof aranan === 'string' ? (m) => m.type === aranan : aranan;
			const i = gelen.findIndex(uyar);
			if (i >= 0) return Promise.resolve(gelen.splice(i, 1)[0]);
			return new Promise((c, r) => {
				const b = { uyar, coz: (m) => (clearTimeout(t), c(m)) };
				const t = setTimeout(() => {
					bekleyen.splice(bekleyen.indexOf(b), 1);
					r(new Error(`ileti gelmedi: ${aranan}; gelenler: ${JSON.stringify(gelen).slice(0, 500)}`));
				}, ms);
				bekleyen.push(b);
			});
		};
		ws.topla = () => gelen.splice(0);
		ws.yolla = (...iletiler) => iletiler.forEach((o) => ws.send(JSON.stringify(o)));
		// Önceki iletilerin hepsi işlenene kadar bekle (iletiler sırayla işlenir).
		ws.islendi = async () => {
			ws.yolla({ type: 'ping' });
			await ws.bekle('pong');
		};
		// Düzgün istemci gibi kapat: sesli kanaldaysa önce 'ses-cik' (sekme kapanırken arayüz de böyle yapar).
		// Ağ kopması gibi sessiz kapanış için ws.kopar().
		ws.kopar = ws.close.bind(ws);
		ws.close = () => {
			if (ws.readyState === 1) ws.yolla({ type: 'ses-cik' });
			ws.kopar();
		};
		ws.kapandi = new Promise((c) => (ws.onclose = (e) => c(e.code)));
		ws.onopen = () => coz(ws);
		ws.onerror = () => red(new Error('WebSocket açılamadı: ' + tamAdres));
	});
}

module.exports = { KOK, GECICI, MAKINE_IP, bekle, kosul, dene, calistir, atla, surecAc, chromiumAc, derle, sunucuProgrami, sunucuAc, istemci };
