// Sunucunun dışarıdan (test/dene.js) denenemeyen davranışları. Her deneme sunucuyu kendi geçici
// klasöründe, kendi portlarında açar:
//   - sistem saati geri alınınca (açılışta NTP düzeltmesi) giriş kilitlenmez
//   - nasıl çıkarsa çıksın coturn'ü ve TURN sırrını taşıyan geçici klasörü geride bırakmaz
//   - coturn ölürse sunucu da çıkar (systemd ikisini birden yeniden başlatır)
//   - kopukken sesli kanaldan ayrılan, geri bağlanınca askıdaki yerinde hayalet kalmaz
//   - ilk anahtarın dosyası yazılamazsa sonraki açılışta yeniden denenir (kilitli kalınmaz)
//   - sürüm, kodun yanındaki SURUM dosyasından okunur
//   - veritabanı: önceki sürümün dosyası açılır, yarım kayıt kalmaz, küçültme başarısız olsa da temizlenir
//
//   node test/sunucu.js          (coturn gerekir: sudo apt install coturn)
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');

const KOK = path.resolve(__dirname, '..');
const ANAHTAR = 'a1b2c3d4'.repeat(16);
const GECICI = fs.mkdtempSync(path.join(os.tmpdir(), 'diszort-sunucu-'));
const bekle = (ms) => new Promise((r) => setTimeout(r, ms));
async function kosul(aciklama, fn, ms = 10000) {
	for (const son = Date.now() + ms; Date.now() < son; await bekle(50)) {
		const v = await fn();
		if (v) return v;
	}
	throw new Error('beklenen olmadı: ' + aciklama);
}

const acikSunucular = new Set();
process.on('exit', () => {
	for (const s of acikSunucular) {
		try {
			process.kill(s.coturn(), 'SIGKILL'); // sunucu öldürülünce yetim kalırdı
		} catch {}
		s.surec.kill('SIGKILL');
	}
	fs.rmSync(GECICI, { recursive: true, force: true });
});

let siradakiPort = 21000 + (process.pid % 4000);
function sunucuAc(ad, { kok = KOK, ortam = {}, bayraklar = [] } = {}) {
	const port = siradakiPort;
	siradakiPort += 2;
	const klasor = path.join(GECICI, ad);
	const gecici = path.join(klasor, 'tmp');
	fs.mkdirSync(gecici, { recursive: true });
	const s = { port, adres: `http://127.0.0.1:${port}`, veri: path.join(klasor, 'veri'), gecici, gunluk: '' };
	s.surec = spawn(process.execPath, [...bayraklar, path.join(kok, 'sunucu/sunucu.js')], {
		env: {
			...process.env,
			AYAR_DOSYASI: path.join(klasor, 'yok.env'),
			VERI_KLASORU: s.veri,
			TMPDIR: gecici,
			NODE_PATH: path.join(KOK, 'node_modules'),
			PORT: String(port),
			TURN_PORT: String(port + 1),
			ILK_ANAHTAR: ANAHTAR,
			SURUM: '',
			...ortam,
		},
		stdio: ['ignore', 'pipe', 'pipe'],
	});
	acikSunucular.add(s);
	for (const akis of [s.surec.stdout, s.surec.stderr]) akis.on('data', (d) => (s.gunluk += d));
	s.bitti = new Promise((coz) =>
		s.surec.on('exit', (kod, sinyal) => {
			acikSunucular.delete(s);
			coz(sinyal || kod);
		}),
	);
	s.acildi = () => kosul('sunucu açıldı\n' + s.gunluk, () => /Diszort çalışıyor/.test(s.gunluk) || (s.surec.exitCode !== null && assert.fail(s.gunluk)));
	s.coturn = () => Number(fs.readFileSync(`/proc/${s.surec.pid}/task/${s.surec.pid}/children`, 'utf8').trim().split(' ')[0]);
	s.saglik = async () => (await fetch(s.adres + '/saglik')).json();
	return s;
}
const yasiyor = (pid) => {
	try {
		return !/^State:\s+Z/m.test(fs.readFileSync(`/proc/${pid}/status`, 'utf8'));
	} catch {
		return false;
	}
};
async function artikYok(s, coturn) {
	await kosul('coturn da kapandı', () => !yasiyor(coturn), 3000);
	assert.deepEqual(fs.readdirSync(s.gecici), [], 'geçici klasörde TURN ayarı (sırrı) kalmamalı');
}

// Anahtarla girmeyi dener; ilk yanıtı döndürür.
function gir(s) {
	return new Promise((coz, red) => {
		const ws = new WebSocket(s.adres.replace('http', 'ws') + '/rtc');
		ws.onopen = () => ws.send(JSON.stringify({ type: 'giris', id: 'x', anahtar: ANAHTAR }));
		ws.onmessage = (e) => {
			coz(JSON.parse(e.data));
			ws.close();
		};
		ws.onerror = () => red(new Error('WebSocket açılamadı'));
	});
}

// Açık kalan bağlantı: gelen iletileri biriktirir.
function baglan(s) {
	const ws = new WebSocket(s.adres.replace('http', 'ws') + '/rtc');
	const b = { gelen: [], yolla: (m) => ws.send(JSON.stringify(m)), kapat: () => ws.close() };
	ws.onmessage = (e) => b.gelen.push(JSON.parse(e.data));
	b.acildi = new Promise((coz, red) => ((ws.onopen = coz), (ws.onerror = () => red(new Error('WebSocket açılamadı')))));
	b.bekle = (tur, uyan = () => true) => kosul(`${tur} geldi`, () => b.gelen.find((m) => m.type === tur && uyan(m)));
	return b;
}

const DENEMELER = {
	'içerideyken başka bir adla kapıyı çalıp kabul edilenin eski adı sesli kanalda kalmaz': async () => {
		const s = sunucuAc('ad-degisen', { ortam: { GIRIS_ARALIK_MS: '0', SES_ASKI_MS: '0' } });
		await s.acildi();
		const b = baglan(s);
		await b.acildi;
		b.yolla({ type: 'giris', id: 'a', anahtar: ANAHTAR });
		await b.bekle('hazir');
		b.yolla({ type: 'ses-gir', kanal: 'sesli-sohbet' });
		await b.bekle('ses-girdi');
		b.yolla({ type: 'giris', id: 'a', ad: 'mehmet' });
		b.yolla({ type: 'giris-karari', id: (await b.bekle('giris-istegi')).id, kabul: true });
		await b.bekle('hazir', (m) => m.ad === 'mehmet');
		assert.equal((await s.saglik()).kisi, 0, 'sesli kanalda hayalet kaldı');
		b.kapat();
		s.surec.kill('SIGTERM');
		await s.bitti;
	},

	'geri bağlanırken "kanala dönüyorum" deyip hemen ayrılanın askıdaki yeri boşalır': async () => {
		const s = sunucuAc('askida-ayrilan', { ortam: { GIRIS_ARALIK_MS: '0', SES_ASKI_MS: '60000' } });
		await s.acildi();
		const ilk = baglan(s);
		await ilk.acildi;
		ilk.yolla({ type: 'giris', id: 'a', anahtar: ANAHTAR });
		await ilk.bekle('hazir');
		ilk.yolla({ type: 'ses-gir', kanal: 'sesli-sohbet' });
		await ilk.bekle('ses-girdi');
		ilk.kapat();
		// Yeri askıda: kopan geri gelene kadar kanalda görünür.
		await kosul('yer askıya alındı', () => /askıda/.test(s.gunluk));
		assert.equal((await s.saglik()).kisi, 1);
		// Giriş iletisi yoldayken "Ayrıl"a basıldı: önce kanala döneceğini söylemişti, sonra çıktı.
		const b = baglan(s);
		await b.acildi;
		b.yolla({ type: 'giris', id: 'a', anahtar: ANAHTAR, ses: 'sesli-sohbet' });
		await b.bekle('hazir');
		b.yolla({ type: 'ses-cik' });
		b.yolla({ type: 'ping' });
		await b.bekle('pong');
		assert.equal((await s.saglik()).kisi, 0, 'ayrılan, süre dolana kadar kanalda hayalet kaldı');
		b.kapat();
		s.surec.kill('SIGTERM');
		await s.bitti;
	},

	'ilk anahtarın dosyası yazılamazsa açılış durur; sonraki açılış yeniden dener': async () => {
		const ortam = { GIRIS_ARALIK_MS: '0' };
		const engel = path.join(GECICI, 'ilk-anahtar', 'veri', 'ilk-anahtar.txt');
		fs.mkdirSync(engel, { recursive: true }); // dosyanın yerinde klasör: yazılamaz
		const s = sunucuAc('ilk-anahtar', { ortam });
		assert.equal(await s.bitti, 1, s.gunluk);
		assert.match(s.gunluk, /Beyaz liste hazırlanamadı/);
		fs.rmdirSync(engel);
		const yeni = sunucuAc('ilk-anahtar', { ortam });
		await yeni.acildi();
		assert.ok(fs.existsSync(engel), 'anahtar kaydedildi ama kimseye verilmedi: sunucuya hiç girilemez');
		assert.match(fs.readFileSync(engel, 'utf8'), new RegExp('Anahtar: ' + ANAHTAR));
		assert.equal((await gir(yeni)).type, 'hazir');
		yeni.surec.kill('SIGTERM');
		await yeni.bitti;
	},

	'son giriş zamanı yazılamasa da (disk dolu) girene hata gösterilmez': async () => {
		const dolu = path.join(GECICI, 'dolu.js');
		fs.writeFileSync(dolu, 'const { DatabaseSync } = require("node:sqlite"); const asil = DatabaseSync.prototype.prepare; DatabaseSync.prototype.prepare = function (sql) { if (/^UPDATE kisi SET son_giris/.test(sql)) throw new Error("database or disk is full"); return asil.call(this, sql); };');
		const s = sunucuAc('dolu-disk', { bayraklar: ['--require', dolu] });
		await s.acildi();
		const b = baglan(s);
		await b.acildi;
		b.yolla({ type: 'giris', id: 'a', anahtar: ANAHTAR });
		b.yolla({ type: 'ping' });
		await b.bekle('pong');
		assert.deepEqual(b.gelen.filter((m) => m.type === 'hata'), []);
		assert.ok(b.gelen.some((m) => m.type === 'hazir'));
		assert.match(s.gunluk, /disk is full/);
		b.kapat();
		s.surec.kill('SIGTERM');
		await s.bitti;
	},

	'saat 1 saat geri alınınca giriş kilitlenmez': async () => {
		const kaydir = path.join(GECICI, 'saat.js');
		fs.writeFileSync(kaydir, 'const asil = Date.now; let kayma = 0; Date.now = () => asil() + kayma; process.on("SIGUSR2", () => { kayma = -3600000; console.log("saat kaydı"); });');
		const s = sunucuAc('saat', { bayraklar: ['--require', kaydir], ortam: { GIRIS_ARALIK_MS: '300' } });
		await s.acildi();
		assert.equal((await gir(s)).type, 'hazir');
		s.surec.kill('SIGUSR2');
		await kosul('saat kaydı', () => /saat kaydı/.test(s.gunluk));
		await bekle(350);
		const yanit = await gir(s);
		assert.equal(yanit.type, 'hazir', JSON.stringify(yanit));
		s.surec.kill('SIGTERM');
		await s.bitti;
	},

	'SIGTERM: düzgün kapanır (kod 0), coturn ve geçici klasör kalmaz': async () => {
		const s = sunucuAc('kapanis');
		await s.acildi();
		const coturn = s.coturn();
		assert.ok(yasiyor(coturn));
		s.surec.kill('SIGTERM');
		assert.equal(await s.bitti, 0);
		assert.match(s.gunluk, /Kapanıyor \(SIGTERM\)/);
		await artikYok(s, coturn);
	},

	'port doluyken: hata koduyla çıkar, coturn ve geçici klasör kalmaz': async () => {
		const s = sunucuAc('dolu-port', { ortam: { HOST: '127.0.0.1' } });
		const tikac = net.createServer().listen(s.port, '127.0.0.1');
		const coturn = await kosul('coturn başladı', () => {
			try {
				return s.coturn();
			} catch {
				return 0;
			}
		});
		assert.equal(await s.bitti, 1);
		assert.match(s.gunluk, /açılamadı: .*EADDRINUSE/);
		tikac.close();
		await artikYok(s, coturn);
	},

	'coturn ölünce sunucu da çıkar (yeniden başlatılsın)': async () => {
		const s = sunucuAc('coturn');
		await s.acildi();
		const coturn = s.coturn();
		process.kill(coturn, 'SIGKILL');
		assert.equal(await s.bitti, 1);
		assert.match(s.gunluk, /coturn beklenmedik şekilde kapandı/);
		await artikYok(s, coturn);
	},

	'sürüm kodun yanındaki SURUM dosyasından okunur (yoksa "yerel")': async () => {
		const paket = path.join(GECICI, 'paket');
		for (const k of ['sunucu', 'web']) fs.cpSync(path.join(KOK, k), path.join(paket, k), { recursive: true });
		fs.writeFileSync(path.join(paket, 'SURUM'), 'v26.01.02-abc1234\n');
		const s = [sunucuAc('surum', { kok: paket }), sunucuAc('surumsuz')];
		await Promise.all(s.map((x) => x.acildi()));
		assert.equal((await s[0].saglik()).surum, 'v26.01.02-abc1234');
		assert.equal((await s[1].saglik()).surum, 'yerel');
		for (const x of s) x.surec.kill('SIGTERM');
		await Promise.all(s.map((x) => x.bitti));
	},

	'veritabanı: önceki sürümün dosyası açılır; dosya kaydı ile mesajı birlikte yazılır; küçültülemese de temizlenir': async () => {
		const klasor = path.join(GECICI, 'vt');
		fs.mkdirSync(klasor);
		// Docker'lı sürümlerin (Debian node-sqlite3) yazdığı şema.
		const eski = new DatabaseSync(path.join(klasor, 'sohbet.db'));
		eski.exec(`PRAGMA journal_mode=WAL;
			CREATE TABLE mesaj (id INTEGER PRIMARY KEY AUTOINCREMENT, kanal TEXT NOT NULL, ad TEXT NOT NULL, metin TEXT NOT NULL DEFAULT '', dosya_id TEXT, zaman INTEGER NOT NULL);
			CREATE INDEX mesaj_kanal ON mesaj (kanal, id);
			CREATE TABLE kisi (ad TEXT PRIMARY KEY, anahtar TEXT NOT NULL UNIQUE, olusturma INTEGER NOT NULL, son_giris INTEGER, yonetici INTEGER NOT NULL DEFAULT 0);
			CREATE TABLE kanal (id TEXT PRIMARY KEY, ad TEXT NOT NULL, tur TEXT NOT NULL, sira INTEGER NOT NULL DEFAULT 0, olusturma INTEGER NOT NULL);
			CREATE TABLE dosya (id TEXT PRIMARY KEY, kanal TEXT NOT NULL, ad TEXT NOT NULL, boyut INTEGER NOT NULL, tur TEXT NOT NULL, zaman INTEGER NOT NULL);
			CREATE TABLE ayar (ad TEXT PRIMARY KEY, deger TEXT NOT NULL);
			INSERT INTO kanal VALUES ('genel', 'genel', 'yazi', 1, 1);
			INSERT INTO kisi VALUES ('taha', '${ANAHTAR}', 1700000000000, NULL, 1);
			INSERT INTO dosya VALUES ('${'a'.repeat(24)}', 'genel', 'eski.zip', 7516192768, 'application/zip', 1);
			INSERT INTO dosya VALUES ('${'b'.repeat(24)}', 'genel', 'sahipsiz.zip', 1, 'application/zip', 1);
			INSERT INTO mesaj (kanal, ad, metin, dosya_id, zaman) VALUES ('genel', 'taha', 'eski mesaj', NULL, 1700000000000), ('genel', 'taha', '', '${'a'.repeat(24)}', 1700000000001);`);
		eski.close();

		const db = require('../sunucu/veritabani').ac(klasor);
		assert.deepEqual(db.mesajlar('genel').map((m) => [m.metin, m.dosya?.ad, m.dosya?.boyut, m.zaman]), [
			['eski mesaj', undefined, undefined, 1700000000000],
			['', 'eski.zip', 7516192768, 1700000000001],
		]);
		assert.equal(db.kisiAnahtarla(ANAHTAR).ad, 'taha');
		assert.deepEqual(db.sahipDosyalari('taha', ['a'.repeat(24), 'b'.repeat(24)]), ['a'.repeat(24)]);

		// Aynı kimlikle ikinci dosya: kaydı yazılamaz, mesajı da kalmamalı.
		assert.throws(() => db.dosyaMesajiEkle({ kanal: 'genel', ad: 'taha', dosya: { id: 'a'.repeat(24), dosyaAd: 'x', boyut: 1, tur: 'a/b' } }), /UNIQUE/);
		assert.equal(db.sayilar().mesaj, 2);
		db.dosyaMesajiEkle({ kanal: 'genel', ad: 'taha', dosya: { id: 'c'.repeat(24), dosyaAd: 'yeni.zip', boyut: 1, tur: 'a/b' } });

		// VACUUM olmazsa (diskte yer yok) mesajlar yine silinmiştir; dosyaları da duyurulmalı.
		const exec = DatabaseSync.prototype.exec;
		DatabaseSync.prototype.exec = function (sql) {
			if (sql === 'VACUUM') throw new Error('database or disk is full');
			return exec.call(this, sql);
		};
		const hata = console.error;
		console.error = () => {};
		try {
			const sonuc = db.sohbetiTemizle({ kanal: 'genel', once: 1700000001000 });
			assert.equal(sonuc.mesaj, 2);
			assert.deepEqual(sonuc.dosyalar, ['a'.repeat(24)]);
		} finally {
			DatabaseSync.prototype.exec = exec;
			console.error = hata;
		}
		assert.deepEqual(db.sayilar(), { mesaj: 1, dosya: 1 }, 'sahipsiz dosya kaydı da silinir');
		db.kapat();
	},
};

(async () => {
	const secili = process.env.DENEME ? new RegExp(process.env.DENEME) : /./;
	let gecen = 0;
	await Promise.all(
		Object.entries(DENEMELER)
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
})();
