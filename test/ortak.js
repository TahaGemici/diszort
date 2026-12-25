// Sunucu gerektiren denemelerin ortak işleri: sunucuyu depodan derler (ya da SUNUCU=<dosya> ile verileni
// kullanır), kendi geçici klasöründe ve portlarında açar, gruba bağlanır.
'use strict';

const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const KOK = path.resolve(__dirname, '..');
const GECICI = fs.mkdtempSync(path.join(os.tmpdir(), 'diszort-deneme-'));
const bekle = (ms) => new Promise((r) => setTimeout(r, ms));

async function kosul(aciklama, fn, ms = 10000) {
	for (const son = Date.now() + ms; Date.now() < son; await bekle(50)) {
		const v = await fn();
		if (v) return v;
	}
	throw new Error('beklenen olmadı: ' + (typeof aciklama === 'function' ? aciklama() : aciklama));
}

const surecler = new Set();
process.on('exit', () => {
	for (const s of surecler) s.kill('SIGKILL'); // bekçiyse çocuğu da onunla kapanır
	fs.rmSync(GECICI, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 }); // Windows'ta kapanan süreç dosyasını biraz daha tutar
});
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => process.exit(1));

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
const sunucuProgrami = () => (derlenen ||= derle(path.join(GECICI, 'diszort-sunucu')));

// Makinenin kendi adresi: mikrofon izni olan Chromium 127.0.0.1'deki STUN/TURN'ü kullanmaz.
const MAKINE_IP = Object.values(os.networkInterfaces()).flat().find((a) => a.family === 'IPv4' && !a.internal)?.address || '127.0.0.1';

// Aynı anda çalışan deneme süreçlerinin kapıları çakışmasın: ardışık süreç numaralarının arası 60 kapı.
let siradakiPort = 20000 + (process.pid % 200) * 60;

// ad: geçici klasördeki yeri (aynı adla açılan sunucu öncekinin verisiyle açılır). bekci: gerçek kullanımdaki
// gibi, başında bekçiyle. ortam: ayarlar (PORT gibi, öneksiz).
function sunucuAc(ad, { gruplar = ['deneme'], ortam = {}, bekci = false, program = sunucuProgrami(), port = (siradakiPort += 2) } = {}) {
	const klasor = path.join(GECICI, ad);
	for (const g of gruplar) fs.mkdirSync(path.join(klasor, 'gruplar', g), { recursive: true });
	const ayar = { HOST: '127.0.0.1', PORT: port, TURN_PORT: port + 1, DIS_IP: MAKINE_IP, GIRIS_ARALIK_MS: 0, TANI: 0, KLASOR: klasor, BEKCI: bekci ? 1 : 0, ...ortam };
	const cevre = { ...process.env, ...Object.fromEntries(Object.entries(ayar).map(([a, d]) => ['DISZORT_' + a, String(d)])) };
	const s = { port, klasor, adres: `http://127.0.0.1:${port}`, gunluk: '', gruplar: path.join(klasor, 'gruplar') };
	s.surec = spawn(program, [], { env: cevre, stdio: ['ignore', 'pipe', 'pipe'] });
	surecler.add(s.surec);
	for (const akis of [s.surec.stdout, s.surec.stderr]) {
		akis.setEncoding('utf8');
		akis.on('data', (d) => {
			s.gunluk += d;
			if (process.env.SUNUCU_GUNLUK) process.stderr.write(d);
		});
	}
	s.bitti = new Promise((coz) =>
		s.surec.on('close', (kod, sinyal) => {
			surecler.delete(s.surec);
			coz(sinyal ?? kod);
		}),
	);
	s.acildi = async () => {
		await kosul(() => 'sunucu açıldı\n' + s.gunluk, () => {
			if (s.surec.exitCode !== null) throw new Error('sunucu kapandı\n' + s.gunluk);
			return /Diszort çalışıyor/.test(s.gunluk);
		});
		return s;
	};
	s.kapat = () => {
		s.surec.kill('SIGTERM');
		return s.bitti;
	};
	s.json = async (yol) => (await fetch(s.adres + yol)).json();
	s.saglik = () => s.json('/saglik');
	s.grup = async (grupAdi = gruplar[0]) => (await s.json('/gruplar')).gruplar.find((g) => g.ad === grupAdi);
	s.davetDosyasi = (grupAdi = gruplar[0]) => path.join(s.gruplar, grupAdi, 'davet-kodu.txt');
	s.davet = (grupAdi) => fs.readFileSync(s.davetDosyasi(grupAdi), 'utf8').split('\n')[0];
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
	// Grubun ilk kişisi: davet koduyla girer (anahtarı: baglanti.giris.anahtar).
	s.ilkKisi = (kisi = 'taha', grupAdi) => s.baglan({ ad: kisi, davet: s.davet(grupAdi) }, grupAdi);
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
			const i = bekleyen.findIndex((b) => b.kosul(m));
			if (i >= 0) bekleyen.splice(i, 1)[0].coz(m);
			else gelen.push(m);
		};
		ws.bekle = (kosul, ms = 4000) => {
			if (typeof kosul === 'string') {
				const tur = kosul;
				kosul = (m) => m.type === tur;
			}
			const i = gelen.findIndex(kosul);
			if (i >= 0) return Promise.resolve(gelen.splice(i, 1)[0]);
			return new Promise((c, r) => {
				const b = { kosul, coz: (m) => (clearTimeout(t), c(m)) };
				const t = setTimeout(() => {
					bekleyen.splice(bekleyen.indexOf(b), 1);
					r(new Error('mesaj gelmedi: ' + kosul));
				}, ms);
				bekleyen.push(b);
			});
		};
		ws.topla = () => gelen.splice(0);
		ws.yolla = (o) => ws.send(JSON.stringify(o));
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

// Denemeleri aynı anda çalıştırır (DENEME=<kalıp>: yalnızca adı uyanlar).
async function calistir(denemeler) {
	const secili = new RegExp(process.env.DENEME || '.');
	let gecen = 0;
	await Promise.all(
		Object.entries(denemeler)
			.filter(([ad]) => secili.test(ad))
			.map(async ([ad, fn]) => {
				try {
					await fn();
					gecen++;
					console.log('ok   ' + ad);
				} catch (e) {
					process.exitCode = 1;
					console.error('HATA ' + ad + '\n     ' + (e?.stack || e));
				}
			}),
	);
	console.log(process.exitCode ? 'BAŞARISIZ' : `Hepsi geçti (${gecen}).`);
	process.exit();
}

module.exports = { KOK, GECICI, MAKINE_IP, bekle, kosul, derle, sunucuProgrami, sunucuAc, istemci, calistir };
