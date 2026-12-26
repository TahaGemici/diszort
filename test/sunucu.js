// Sunucunun, protokolünün (test/dene.js) dışında kalan davranışları: gruplar/ klasörü, terminalden kabul,
// eski mesajların silinmesi, açılış ve kapanış, bekçi, kendini güncelleme. Her deneme sunucuyu kendi geçici
// klasöründe, kendi portlarında açar.
//
//   node test/sunucu.js          (DENEME=<kalıp>: yalnızca adı uyanlar; SUNUCU_GUNLUK=1: günlükleri göster)
'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { GECICI, bekle, kosul, derle, sunucuProgrami, sunucuAc, istemci, calistir } = require('./ortak');

const GUN = 86400000;
const yasiyor = (pid) => {
	try {
		return !/^State:\s+Z/m.test(fs.readFileSync(`/proc/${pid}/status`, 'utf8'));
	} catch {
		return false;
	}
};
const cocugu = (pid) => Number(fs.readFileSync(`/proc/${pid}/task/${pid}/children`, 'utf8').trim().split(' ')[0]);
const adlar = async (s) => (await s.json('/gruplar')).gruplar.map((g) => g.ad);
const kapaliMi = (port) => new Promise((coz) => net.connect(port, '127.0.0.1').once('connect', () => coz(false)).once('error', () => coz(true)));

// Güncelleme denemesinin programları; dördüncüsünün sunucusu bilerek açılmaz.
const SURUMLER = ['v26.01.01_10_00', 'v26.01.01_18_30', 'v26.01.02_09_00', 'v26.01.03_00_00', 'v26.01.06_00_00'];
const ACILMAZ = 'package main\n\nimport "log"\n\nfunc init() {\n\tif cocukMu() {\n\t\tlog.Fatal("bilerek bozuk")\n\t}\n}\n';
const PROGRAMLAR = SURUMLER.map((s, i) => fs.readFileSync(derle(path.join(GECICI, 'surum' + i), s, 'commit' + i, i === 3 ? ACILMAZ : '')));

const DENEMELER = {
	'gruplar/: klasör açılınca grup gelir, adı değişince aynı grup kalır, kopyası ayrı gruptur, silinince içeridekiler çıkar': async () => {
		const s = await sunucuAc('klasorler', { gruplar: [] }).acildi();
		assert.match(s.gunluk, /Henüz grup yok/);
		assert.deepEqual(await adlar(s), []);
		fs.mkdirSync(path.join(s.gruplar, 'Lise Tayfası'));
		fs.mkdirSync(path.join(s.gruplar, 'çınar'));
		fs.mkdirSync(path.join(s.gruplar, 'Deniz'));
		fs.mkdirSync(path.join(s.gruplar, '.gizli'));
		fs.writeFileSync(path.join(s.gruplar, 'not.txt'), 'klasör değil');
		await kosul('gruplar geldi', async () => (await adlar(s)).length === 3);
		assert.deepEqual(await adlar(s), ['çınar', 'Deniz', 'Lise Tayfası'], 'Türkçe alfabe sırasıyla');

		const b = await s.ilkKisi('ayşe', 'Lise Tayfası');
		assert.equal(b.giris.type, 'hazir');
		const { anahtar, grup } = b.giris;
		b.yolla({ type: 'yazi', kanal: 'genel', metin: 'merhaba' });
		await b.bekle('yazi');

		// Adı değişti: bağlantı düşer ama kimliği ve içindekiler aynıdır; aynı anahtarla girilir.
		fs.renameSync(path.join(s.gruplar, 'Lise Tayfası'), path.join(s.gruplar, 'Lise'));
		await b.kapandi;
		await kosul('yeni adıyla açıldı', async () => (await adlar(s)).includes('Lise'));
		const b2 = await istemci(s.adres, grup.id);
		b2.yolla({ type: 'giris', id: 'x', anahtar });
		assert.deepEqual((await b2.bekle('hazir')).grup, { id: grup.id, ad: 'Lise' });
		b2.yolla({ type: 'gecmis', kanal: 'genel' });
		assert.deepEqual((await b2.bekle('gecmis')).mesajlar.map((m) => m.metin), ['merhaba']);

		// Kopyalanan klasör ayrı bir gruptur (kimliği yenilenir).
		fs.cpSync(path.join(s.gruplar, 'Lise'), path.join(s.gruplar, 'Kopya'), { recursive: true });
		const kopya = await kosul('kopya açıldı', async () => (await s.grup('Kopya')));
		assert.notEqual(kopya.id, grup.id);
		assert.equal((await s.grup('Lise')).id, grup.id);

		// Silinen grup: bağlantı kapanır; yeniden bağlanana "yok" denir.
		fs.rmSync(path.join(s.gruplar, 'Lise'), { recursive: true });
		await b2.kapandi;
		await kosul('listeden gitti', async () => !(await adlar(s)).includes('Lise'));
		const b3 = await istemci(s.adres, grup.id);
		assert.equal((await b3.bekle('giris-red')).kod, 'grup-yok');
		// Aynı adla yeniden açılan klasör yeni bir gruptur.
		fs.mkdirSync(path.join(s.gruplar, 'Lise'));
		const yeni = await kosul('yeni Lise', async () => (await s.grup('Lise')));
		assert.notEqual(yeni.id, grup.id);
		assert.deepEqual((await s.ilkKisi('bora', 'Lise')).giris.beyazListeAdlari, ['bora']);
		await s.kapat();
	},

	'gruplar birbirinden habersizdir: anahtar, mesaj, sesli kanal, dosya tanışması ötekine geçmez': async () => {
		const s = await sunucuAc('ayri', { gruplar: ['bir', 'iki'] }).acildi();
		const a = await s.ilkKisi('ayşe', 'bir');
		const b = await s.ilkKisi('bora', 'iki');
		const yabanci = await s.baglan({ ad: '', anahtar: a.giris.anahtar }, 'iki');
		assert.equal(yabanci.giris.kod, 'anahtar', 'bir grubun anahtarı ötekinde geçmez');
		await a.islendi();
		await b.islendi();
		a.topla();
		b.topla();
		a.yolla({ type: 'yazi', kanal: 'genel', metin: 'yalnızca bire' });
		a.yolla({ type: 'ses-gir', kanal: 'oyun' });
		b.yolla({ type: 'ses-gir', kanal: 'oyun' });
		assert.deepEqual((await b.bekle('ses-girdi')).kisiler, []);
		a.yolla({ type: 'dosya-sinyal', to: 'bora', veri: { tur: 'teklif', bag: 'x' } });
		assert.equal((await a.bekle('dosya-sinyal')).veri.tur, 'ulasilamadi');
		a.yolla({ type: 'sdp', to: 'bora', sdp: {} });
		a.yolla({ type: 'giris-karari', id: 'x', kabul: true });
		await a.islendi();
		await b.islendi();
		assert.deepEqual([...new Set(b.topla().map((m) => m.type))].sort(), ['kanallar', 'kimler'], 'yalnızca kendi kanalının durumu');
		b.yolla({ type: 'gecmis', kanal: 'genel' });
		assert.deepEqual((await b.bekle('gecmis')).mesajlar, []);
		assert.deepEqual((await s.json('/gruplar')).gruplar.map((g) => [g.ad, g.cevrimici]), [['bir', 1], ['iki', 1]]);
		// Fren grubun kendisinindir: birine girmeye çalışan ötekini bekletmez (GIRIS_ARALIK_MS=0 değilken).
		await s.kapat();
	},

	'kapıyı çalan terminalde sorulur: yeni grubun ilk kişisi oradan kabul edilir, sonrakileri içeridekiler de alır; sohbet.db silinince grup baştan başlar': async () => {
		const s = await sunucuAc('ilk-giren').acildi();
		const yol = path.join(s.gruplar, 'deneme', 'sohbet.db');
		const { id } = await s.grup();
		const a = await s.baglan({ ad: ' ' });
		assert.equal(a.giris.kod, 'ad');
		const cal = async () => {
			a.yolla({ type: 'giris', id: 'a', ad: 'ayşe' });
			await a.bekle('bekleniyor');
		};
		await cal();
		await kosul('terminalde soruldu', () => /\[deneme\] ayşe girmek istiyor\. Kabul edilsin mi\? \(e\/h\)\n/.test(s.gunluk));
		await s.yanitla('h', 'ayşe');
		assert.equal((await a.bekle('giris-red')).kod, 'reddedildi');
		// Kaydedilemeyen kabul edilmiş sayılmaz, isteği durur.
		const kilit = new DatabaseSync(yol);
		kilit.exec('BEGIN IMMEDIATE');
		await cal();
		await s.yanitla('e', 'ayşe');
		await kosul('kaydedilemedi', () => /ayşe: Kişi kaydedilemedi/.test(s.gunluk));
		kilit.close();
		await s.yanitla('e', 'ayşe');
		const { anahtar, beyazListeAdlari } = await a.bekle('hazir');
		assert.deepEqual(beyazListeAdlari, ['ayşe']);

		const b = await s.baglan({ ad: 'bora' });
		assert.equal(b.giris.type, 'bekleniyor');
		a.yolla({ type: 'giris-karari', id: (await a.bekle('giris-istegi')).id, kabul: true });
		await b.bekle('hazir');
		assert.match(s.gunluk, /bora girmek istiyor[\s\S]*bora kabul edildi \(ayşe\)/);
		a.close();
		b.close();
		await kosul('ikisi de çıktı', async () => (await s.grup()).cevrimici === 0);

		// Herkes anahtarını kaybettiyse de terminalden: eski anahtar iptal olur.
		const yeni = await s.ilkKisi('ayşe');
		assert.match(s.gunluk, /ayşe girmek istiyor\. Bu ad beyaz listede kayıtlı/);
		assert.deepEqual(yeni.giris.beyazListeAdlari, ['ayşe', 'bora']);
		assert.equal((await s.baglan({ anahtar })).giris.kod, 'anahtar');

		fs.rmSync(yol);
		await yeni.kapandi;
		await kosul('grup baştan açıldı', async () => ((await s.grup())?.id ?? id) !== id);
		assert.equal((await s.baglan({ anahtar: yeni.giris.anahtar })).giris.kod, 'anahtar', 'eski anahtar geçmez');
		assert.deepEqual((await s.ilkKisi('deniz')).giris.beyazListeAdlari, ['deniz']);
		await s.kapat();

		const t = await sunucuAc('terminalsiz', { terminal: false }).acildi();
		assert.equal((await t.baglan({ ad: 'ayşe' })).giris.type, 'bekleniyor');
		await kosul('soracak kimse yok', () => /ayşe girmek istiyor\. Soracak kimse yok/.test(t.gunluk));
		await t.kapat();
	},

	'gerçek terminalde (tmux gibi): yalın "e" kabul eder, Ctrl+D bir şeyi bozmaz, Ctrl+C her şeyi kapatır': async () => {
		// script: programı kendi terminalinde çalıştırır, stdin'ine yazılanlar klavyeden yazılmış gibi gider.
		const s = await sunucuAc('uctaki', { bekci: true, program: 'script', arg: ['-qfec', sunucuProgrami(), '/dev/null'] }).acildi();
		const tus = (x) => s.surec.stdin.write(x);
		const bekciNo = cocugu(s.surec.pid);
		const surecler = [bekciNo, cocugu(bekciNo)];
		assert.ok(surecler.every((p) => p && yasiyor(p)), 'bekçi ve çocuğu: ' + surecler);
		tus('\x04');
		const a = await s.baglan({ ad: 'ayşe' });
		assert.equal(a.giris.type, 'bekleniyor');
		await bekle(1200); // yeni çıkan soru okunmamış sayılır
		tus('e\r');
		assert.equal((await a.bekle('hazir')).ad, 'ayşe');
		tus('\x03');
		assert.equal(await a.kapandi, 1001);
		assert.equal(await s.bitti, 0, s.gunluk);
		assert.ok(!surecler.some(yasiyor));
		assert.match(s.gunluk, /ayşe kabul edildi \(terminalden\)/);
		assert.ok(!/beklenmedik/.test(s.gunluk), s.gunluk);
	},

	'açılamayan grup ötekileri etkilemez: nedeni günlüğe bir kez düşer, düzelince açılır': async () => {
		const s = sunucuAc('bozuk', { gruplar: ['engelli', 'bozuk', 'sağlam'] });
		fs.mkdirSync(path.join(s.gruplar, 'engelli', 'sohbet.db')); // dosyanın yerinde klasör
		fs.writeFileSync(path.join(s.gruplar, 'bozuk', 'sohbet.db'), 'veritabanı değil '.repeat(100));
		await s.acildi();
		assert.deepEqual(await adlar(s), ['sağlam']);
		assert.match(s.gunluk, /\[engelli\] grup açılamadı/);
		assert.equal((await s.ilkKisi('ayşe', 'sağlam')).giris.type, 'hazir');
		fs.rmdirSync(path.join(s.gruplar, 'engelli', 'sohbet.db'));
		await kosul('düzelen grup açıldı', () => s.grup('engelli'));
		assert.equal((await s.ilkKisi('ayşe', 'engelli')).giris.type, 'hazir');
		assert.equal(s.gunluk.match(/\[bozuk\] grup açılamadı/g).length, 1, 'aynı hata yinelenmez');
		await s.kapat();
	},

	'bir haftadan eski mesajlar silinir, dosyada izi kalmaz; yeniler, kişiler ve kanallar durur': async () => {
		let s = await sunucuAc('eskiler').acildi();
		const a = await s.ilkKisi('ayşe');
		for (const metin of ['cok-eski-mesaj', 'sinirda-mesaj', 'yeni-mesaj']) a.yolla({ type: 'yazi', kanal: 'genel', metin });
		const [eskiDosya, yeniDosya] = ['a', 'b'].map((x) => x.repeat(24));
		for (const id of [eskiDosya, yeniDosya]) a.yolla({ type: 'dosya-paylas', kanal: 'genel', id, ad: `${id}.txt`, boyut: 1 });
		await a.islendi();
		a.close();
		await s.kapat();
		const yol = path.join(s.gruplar, 'deneme', 'sohbet.db');
		assert.ok(fs.readFileSync(yol).includes('cok-eski-mesaj'));
		const db = new DatabaseSync(yol);
		const eskit = (kosulu, gun) => db.exec(`UPDATE mesaj SET zaman = ${Date.now() - gun * GUN} WHERE ${kosulu}`);
		eskit("metin = 'cok-eski-mesaj'", 7.01);
		eskit(`dosya_id = '${eskiDosya}'`, 30);
		eskit("metin = 'sinirda-mesaj'", 6.99);
		db.close();

		s = await sunucuAc('eskiler', { port: s.port }).acildi();
		assert.match(s.gunluk, /bir haftadan eski 2 mesaj silindi/);
		const b = await s.baglan({ anahtar: a.giris.anahtar });
		b.yolla({ type: 'gecmis', kanal: 'genel' });
		const g = await b.bekle('gecmis');
		assert.deepEqual(g.mesajlar.map((m) => m.metin || m.dosya.id), ['sinirda-mesaj', 'yeni-mesaj', yeniDosya]);
		assert.equal(g.bitti, true);
		b.yolla({ type: 'dosya-sun', idler: [eskiDosya, yeniDosya] });
		assert.deepEqual((await b.bekle('dosya-sun')).red, [eskiDosya], 'mesajı silinen dosya artık sunulamaz');
		for (const dosya of [yol, yol + '-wal']) assert.ok(!fs.existsSync(dosya) || !fs.readFileSync(dosya).includes('cok-eski-mesaj'), 'silinen mesaj diskte kalmamalı: ' + dosya);
		await s.kapat();
	},

	'içerideyken başka bir adla kapıyı çalıp kabul edilenin eski adı sesli kanalda kalmaz': async () => {
		const s = await sunucuAc('ad-degisen').acildi();
		const b = await s.ilkKisi();
		b.yolla({ type: 'ses-gir', kanal: 'sesli-sohbet' });
		await b.bekle('ses-girdi');
		assert.equal((await s.saglik()).seste, 1);
		b.yolla({ type: 'giris', id: 'a', ad: 'mehmet' });
		b.yolla({ type: 'giris-karari', id: (await b.bekle('giris-istegi')).id, kabul: true });
		await b.bekle((m) => m.type === 'hazir' && m.ad === 'mehmet');
		assert.equal((await s.saglik()).seste, 0, 'sesli kanalda hayalet kaldı');
		await s.kapat();
	},

	'geri bağlanırken "kanala dönüyorum" deyip hemen ayrılanın askıdaki yeri boşalır': async () => {
		const s = await sunucuAc('askida-ayrilan').acildi();
		const ilk = await s.ilkKisi();
		ilk.yolla({ type: 'ses-gir', kanal: 'sesli-sohbet' });
		await ilk.bekle('ses-girdi');
		ilk.kopar();
		// Yeri askıda: kopan geri gelene kadar kanalda görünür.
		await kosul('yer askıya alındı', () => /askıda/.test(s.gunluk));
		assert.equal((await s.saglik()).seste, 1);
		// Giriş iletisi yoldayken "Ayrıl"a basıldı: önce kanala döneceğini söylemişti, sonra çıktı.
		const b = await s.baglan({ anahtar: ilk.giris.anahtar, ses: 'sesli-sohbet' });
		b.yolla({ type: 'ses-cik' });
		await b.islendi();
		assert.equal((await s.saglik()).seste, 0, 'ayrılan, süre dolana kadar kanalda hayalet kaldı');
		await s.kapat();
	},

	'ayarlar.txt okunur; hatalı değer nedeniyle birlikte açılışı durdurur, tanınmayan ad söylenir': async () => {
		const klasor = path.join(GECICI, 'ayar');
		fs.mkdirSync(klasor, { recursive: true });
		const yaz = (metin) => fs.writeFileSync(path.join(klasor, 'ayarlar.txt'), metin);
		yaz('# açıklama\r\nMAX_KISI = 7  # yedi kişi\r\nMAX_KISII=8\r\n');
		const s = await sunucuAc('ayar').acildi();
		assert.equal((await s.saglik()).maxKisi, 7);
		assert.match(s.gunluk, /MAX_KISII diye bir ayar yok/);
		await s.kapat();
		yaz('MAX_KISI=99\n');
		for (const bekci of [false, true]) {
			const h = sunucuAc('ayar', { bekci });
			assert.equal(await h.bitti, 1);
			assert.match(h.gunluk, /ayar hatası: MAX_KISI=99 \(2\.\.50/);
		}
	},

	'portu doluysa nedenini söyleyip çıkar (HTTP ve TURN)': async () => {
		const tikac = net.createServer().listen(0);
		await new Promise((r) => tikac.once('listening', r));
		const { port } = tikac.address();
		await Promise.all(
			[{ PORT: port }, { TURN_PORT: port }].map(async (ortam, i) => {
				const s = sunucuAc('dolu-port-' + i, { ortam, bekci: true });
				assert.equal(await s.bitti, 1);
				assert.match(s.gunluk, /address already in use.*çalışıyor olabilir/);
				assert.equal(s.gunluk.trim().split('\n').length, 1, s.gunluk);
			}),
		);
		tikac.close();
	},

	'bekçi: sunucu çökerse yeniden açılır, kapanınca hiçbir şey kalmaz, bekçi öldürülürse sunucu da kapanır': async () => {
		const s = await sunucuAc('bekci', { bekci: true }).acildi();
		const a = await s.ilkKisi();
		const cocuk = cocugu(s.surec.pid);
		process.kill(cocuk, 'SIGKILL');
		await a.kapandi;
		await kosul('yeniden açıldı', () => s.gunluk.match(/Diszort çalışıyor/g).length === 2);
		assert.match(s.gunluk, /beklenmedik şekilde kapandı \(signal: killed\)/);
		const a2 = await s.baglan({ anahtar: a.giris.anahtar });
		assert.equal(a2.giris.type, 'hazir');
		const kapanis = a2.kapandi;
		const ikinci = cocugu(s.surec.pid);
		assert.equal(await s.kapat(), 0);
		assert.equal(await kapanis, 1001, 'bağlı olanlara "sunucu kapanıyor" denir');
		assert.match(s.gunluk, /Kapanıyor \(SIGTERM\)/);
		assert.ok(!yasiyor(ikinci) && (await kapaliMi(s.port)));

		const o = await sunucuAc('bekci', { bekci: true }).acildi();
		const cocuk2 = cocugu(o.surec.pid);
		o.surec.kill('SIGKILL');
		await kosul('çocuk da kapandı', () => !yasiyor(cocuk2));
	},

	'güncelleme: yeni sürüm açılışta ve arada kendiliğinden kurulur; açılmayan, bozuk inen ve eski sürüm kurulmaz': async () => {
		// Yayın: surum.json ve sunucunun dosyası.
		const DOSYA = 'diszort-sunucu-linux-x64';
		const yayin = { surum: '', commit: '', govde: Buffer.alloc(0), ozet: '' };
		const yayinla = (surum, commit, govde, ozet) => Object.assign(yayin, { surum, commit, govde, ozet: ozet || crypto.createHash('sha256').update(govde).digest('hex') });
		const istekler = [];
		const site = http.createServer((q, y) => {
			istekler.push(q.url);
			if (q.url === '/surum.json') y.end(JSON.stringify({ surum: yayin.surum, commit: yayin.commit, sha256: { [DOSYA]: yayin.ozet } }));
			else if (q.url === '/' + DOSYA) y.end(yayin.govde);
			else y.writeHead(404).end();
		});
		await new Promise((r) => site.listen(0, '127.0.0.1', r));
		const ortam = { INDIRME: `http://127.0.0.1:${site.address().port}`, GUNCELLEME_ARALIGI_MS: 1200 };
		const [v1, v2, v3, v4, v5] = PROGRAMLAR;
		const klasor = path.join(GECICI, 'guncelleme');
		fs.mkdirSync(klasor, { recursive: true });
		const program = path.join(klasor, 'diszort-sunucu');
		fs.writeFileSync(program, v1, { mode: 0o755 });
		const surum = async () => (await s.saglik().catch(() => ({}))).surum;
		const kalinti = () => fs.readdirSync(klasor).filter((x) => x.startsWith('.'));

		// Açılışta: aynı günün sonraki sürümü.
		yayinla(SURUMLER[1], 'commit1', v2);
		const s = await sunucuAc('guncelleme', { program, ortam, bekci: true }).acildi();
		assert.equal(await surum(), SURUMLER[1]);
		await kosul('önceki sürüm silindi', () => !kalinti().length);
		assert.match(s.gunluk, /yeni sürüm indirildi: v26\.01\.01_18_30 \(şu an v26\.01\.01_10_00\)[\s\S]*güncellendi: v26\.01\.01_18_30/);
		const a = await s.ilkKisi();

		// Sesli kanalda biri varken beklenir; kanal boşalınca güncellenir. Süreç numarası aynı kalır (nohup, tmux).
		a.yolla({ type: 'ses-gir', kanal: 'oyun' });
		await a.bekle('ses-girdi');
		yayinla(SURUMLER[2], 'commit2', v3);
		await kosul('indirildi', () => /yeni sürüm indirildi: v26\.01\.02_09_00/.test(s.gunluk));
		await bekle(700);
		assert.equal(await surum(), SURUMLER[1], 'konuşma sürerken güncellenmemeli');
		a.yolla({ type: 'ses-cik' });
		await kosul('güncellendi', async () => (await surum()) === SURUMLER[2]);
		await kosul('önceki sürüm silindi', () => !kalinti().length);
		assert.equal((await s.baglan({ anahtar: a.giris.anahtar })).giris.type, 'hazir', 'veri yerinde');

		// Sunucusu açılamayan sürüm: öncekine dönülür, aynı sürüm yeniden denenmez.
		istekler.length = 0;
		yayinla(SURUMLER[3], 'commit3', v4);
		await kosul('geri dönüldü', () => /bilerek bozuk[\s\S]*yeni sürüm v26\.01\.03_00_00 açılamadı.*önceki sürüme dönülüyor[\s\S]*Diszort çalışıyor/.test(s.gunluk));
		assert.equal(await surum(), SURUMLER[2]);
		await bekle(2600);
		assert.equal(istekler.filter((u) => u === '/' + DOSYA).length, 1, 'açılmayan sürüm yeniden indirilmemeli');
		assert.ok(istekler.filter((u) => u === '/surum.json').length >= 2, 'yeni sürüme bakmayı sürdürmeli');

		// Eski sürüm "son" görünse de (yenisi yayından kaldırıldı) dönülmez; özeti tutmayan kurulmaz.
		yayinla(SURUMLER[0], 'commit0', v1);
		await bekle(1500);
		assert.equal(await surum(), SURUMLER[2]);
		yayinla('v26.01.04_00_00', 'commit8', v3, 'ab'.repeat(32));
		await kosul('özet tutmadı', () => /özeti tutmuyor/.test(s.gunluk));
		// İçindeki sürüm başka bir şey söylüyorsa (ya da çalışmıyorsa) kurulmaz.
		yayinla('v26.01.05_00_00', 'commit9', v3);
		await kosul('denendi', () => /v26\.01\.05_00_00 bu makinede çalışmıyor/.test(s.gunluk));
		assert.equal(await surum(), SURUMLER[2]);
		assert.deepEqual(kalinti(), [], 'yarım indirme kalmamalı');
		// Düzeltilmiş sürüm yine kendiliğinden kurulur.
		yayinla(SURUMLER[4], 'commit4', v5);
		await kosul('düzelen sürüm kuruldu', async () => (await surum()) === SURUMLER[4]);
		assert.equal(await s.kapat(), 0);

		// Kapalıysa sürüme bakılmaz bile.
		istekler.length = 0;
		yayinla('v26.02.01_00_00', 'commit10', v3);
		const k = await sunucuAc('guncelleme', { program, ortam: { ...ortam, OTOMATIK_GUNCELLEME: 0 }, bekci: true }).acildi();
		await bekle(300);
		assert.deepEqual(istekler, []);
		await k.kapat();
		site.close();
	},
};

sunucuProgrami();
calistir(DENEMELER);
