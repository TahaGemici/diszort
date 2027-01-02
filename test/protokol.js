// Sunucunun protokolü (sunucu/protokol.go): giriş, sohbet, dosyalar, kanallar, sesli kanal. Denemelerin her biri kendi
// sunucusunda, hepsi aynı anda koşar.
//
//   node test/protokol.js          (DENEME=<kalıp>: yalnızca adı uyanlar)
'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { KOK, MAKINE_IP, bekle, kosul, sunucuProgrami, sunucuAc, istemci, calistir } = require('./ortak');

const YAZI = 'genel';
const SES = 'sesli-sohbet';
const dosyaNo = () => crypto.randomBytes(12).toString('hex');

// Yeni sunucuda bu kişiler içeride: ilki terminalden kabul edilir, gerisini o alır.
let sunucuNo = 0;
async function icerde(kisiler, ortam) {
	const s = await sunucuAc('protokol' + ++sunucuNo, { ortam }).acildi();
	const [ilk, ...gerisi] = kisiler;
	const iceridekiler = [await s.ilkKisi(ilk)];
	for (const ad of gerisi) iceridekiler.push(await s.gir(ad, iceridekiler[0]));
	await bosalsin(...iceridekiler);
	return [s, ...iceridekiler];
}
// Şimdiye kadarki iletilerin hepsi gelsin ve unutulsun.
async function bosalsin(...istemciler) {
	for (const b of istemciler) await b.islendi();
	for (const b of istemciler) b.topla();
}
// Bir istek ve yanıtı.
const sor = (b, ileti, aranan) => {
	b.yolla(ileti);
	return b.bekle(aranan);
};
const hata = async (b, ileti) => (await sor(b, ileti, 'hata')).message;
const gecmis = (b, kanal = YAZI, once = 0) => sor(b, { type: 'gecmis', kanal, once }, (m) => m.type === 'gecmis' && m.kanal === kanal);
const kapida = (b, ad) => b.bekle((m) => m.type === 'giris-istegi' && m.ad === ad);
const kapali = (b, id) => b.bekle((m) => m.type === 'istek-kapandi' && m.id === id);

const kanaldaki = (m, ad) => m.kanallar.flatMap((k) => k.kisiler || []).find((p) => p.ad === ad);
// Kanal listesinde kişinin durumu şöyle olana kadar.
const durumu = (b, ad, uyar) => b.bekle((m) => m.type === 'kanallar' && uyar(kanaldaki(m, ad))).then((m) => kanaldaki(m, ad));
async function seseGirsin(...istemciler) {
	for (const b of istemciler) await sor(b, { type: 'ses-gir', kanal: SES }, 'ses-girdi');
	await bosalsin(...istemciler);
}

const DENEMELER = {
	'grupların listesini herkes görür, içini görmez; olmayan gruba girilemez': async () => {
		const [s, taha] = await icerde(['taha']);
		const { gruplar } = await s.json('/gruplar');
		assert.deepEqual(gruplar, [{ id: taha.giris.grup.id, ad: 'deneme', cevrimici: 1 }]);
		const b = await istemci(s.adres, 'boyle-bir-grup-yok');
		assert.equal((await b.bekle('giris-red')).kod, 'grup-yok');
		await b.kapandi;
	},

	'girmemiş olan ne bir şey öğrenebilir ne içeriye bir şey ulaştırabilir': async () => {
		const [s, taha] = await icerde(['taha']);
		await sor(taha, { type: 'yazi', kanal: YAZI, metin: 'yalnızca içeridekilere' }, 'yazi');
		// Protokolün bütün iletileri: sonradan eklenecek bir tür de burada denenir.
		const turler = [...fs.readFileSync(path.join(KOK, 'sunucu/protokol.go'), 'utf8').matchAll(/^\t\t"([a-z-]+)": /gm)].map((x) => x[1]).filter((t) => t !== 'giris' && t !== 'ping');
		assert.ok(turler.length > 20, String(turler));
		const alanlar = { ad: 'taha', to: 'taha', metin: 'dışarıdan', id: dosyaNo(), kabul: true, deger: 50, tur: 'yazi', boyut: 1, gun: 0, idler: [], veri: { tur: 'teklif' }, sdp: {}, ice: {}, izle: true, yayin: { goruntu: true } };
		const b = await s.baglan();
		for (const type of turler) for (const kanal of [YAZI, SES, 'olmayan']) b.yolla({ ...alanlar, type, kanal });
		await b.islendi();
		assert.deepEqual(b.topla(), []);
		await taha.islendi();
		assert.deepEqual(taha.topla(), []);
	},

	'yeni gelen izin ister; kabul edilince kendi anahtarını alır, onunla sorulmadan girer': async () => {
		const [s, taha] = await icerde(['taha']);
		const b = await s.baglan({ ad: 'ayşe' });
		assert.deepEqual(b.giris, { type: 'bekleniyor', anahtarGecersiz: false });
		const istek = await kapida(taha, 'ayşe');
		assert.equal(istek.kayitli, false);
		taha.yolla({ type: 'giris-karari', id: istek.id, kabul: true });
		const { ad, anahtar, beyazListeAdlari, kimler, grup, max, kanallar } = await b.bekle('hazir');
		assert.deepEqual([ad, beyazListeAdlari, kimler, grup, max], ['ayşe', ['taha', 'ayşe'], ['ayşe', 'taha'], taha.giris.grup, 10]);
		assert.match(anahtar, /^[0-9a-f]{128}$/, '512 bit');
		assert.ok(kanallar.some((k) => k.tur === 'yazi' && k.id === YAZI) && kanallar.some((k) => k.tur === 'ses' && k.id === SES && k.kisiler.length === 0));
		assert.equal((await kapali(taha, istek.id)).kabul, true);
		// Bir bağlantı bir kez girer.
		b.yolla({ type: 'giris', ad: 'başkası' });
		await b.islendi();
		assert.ok(!b.topla().some((m) => ['hazir', 'bekleniyor', 'giris-red'].includes(m.type)));
		b.close();

		const yine = await s.baglan({ ad: 'yazılan ad yok sayılır', anahtar });
		assert.deepEqual([yine.giris.type, yine.giris.ad, yine.giris.anahtar], ['hazir', 'ayşe', anahtar]);
	},

	'reddedilen giremez; geçersiz, biçimi bozuk ya da atılmış birinin anahtarı kapıyı çaldırır': async () => {
		const [s, taha, ayse] = await icerde(['taha', 'ayşe']);
		const b = await s.baglan({ ad: 'bora' });
		taha.yolla({ type: 'giris-karari', id: (await kapida(taha, 'bora')).id, kabul: false });
		assert.equal((await b.bekle('giris-red')).kod, 'reddedildi');

		taha.yolla({ type: 'at', ad: 'ayşe' });
		await ayse.bekle('atildi');
		await ayse.kapandi;
		for (const anahtar of ['f'.repeat(128), 'a'.repeat(48), ayse.giris.anahtar]) {
			const c = await s.baglan({ ad: 'ayşe', anahtar });
			assert.deepEqual(c.giris, { type: 'bekleniyor', anahtarGecersiz: true });
			assert.equal((await kapida(taha, 'ayşe')).kayitli, false, 'atılan artık listede değil');
			c.kopar();
		}
		assert.match(await hata(taha, { type: 'at', ad: 'taha' }), /Kendini/);
		assert.match(await hata(taha, { type: 'at', ad: 'ayşe' }), /beyaz listede değil/);
	},

	'kapı: aynı adla gelen yenisi eskisinin yerine geçer, vazgeçenin isteği düşer, bir adresten en çok üçü bekler': async () => {
		const [s, taha] = await icerde(['taha']);
		const ilk = await s.baglan({ ad: 'ayşe' });
		const { id } = await kapida(taha, 'ayşe');
		const sonraki = await s.baglan({ ad: 'ayşe' });
		assert.equal(sonraki.giris.type, 'bekleniyor');
		assert.equal((await ilk.bekle('giris-red')).kod, 'yeni-istek', 'ilk isteyen sonsuza dek beklememeli');
		assert.equal((await kapali(taha, id)).kabul, false);
		const { id: ikinci } = await kapida(taha, 'ayşe');
		sonraki.kopar();
		await kapali(taha, ikinci);
		assert.match(await hata(taha, { type: 'giris-karari', id: ikinci, kabul: true }), /artık geçerli değil/);

		for (const ad of ['bir', 'iki', 'üç']) assert.equal((await s.baglan({ ad })).giris.type, 'bekleniyor');
		assert.equal((await s.baglan({ ad: 'dört' })).giris.kod, 'cok-istek');
	},

	'aynı isteği iki kişi birden kabul edince tek anahtar verilir': async () => {
		const [s, taha, ayse] = await icerde(['taha', 'ayşe']);
		const b = await s.baglan({ ad: 'bora' });
		const { id } = await kapida(taha, 'bora');
		for (const x of [taha, ayse]) x.yolla({ type: 'giris-karari', id, kabul: true });
		const { anahtar } = await b.bekle('hazir');
		for (const x of [taha, ayse, b]) await x.islendi();
		assert.ok(!b.topla().some((m) => m.type === 'hazir'));
		assert.equal((await s.baglan({ anahtar })).giris.ad, 'bora', 'ikinci kabul anahtarı ezmemeli');
	},

	'içeride kimse yokken çalan, sonradan girene sorulur; beyaz listedeki ad işaretlenir': async () => {
		const [s, taha] = await icerde(['taha']);
		taha.close();
		await kosul('herkes çıktı', async () => (await s.saglik()).cevrimici === 0);
		await s.baglan({ ad: 'ayşe' });
		await s.baglan({ ad: 'taha' }); // yeni cihazı ya da onu taklit eden biri
		const geri = await s.baglan({ anahtar: taha.giris.anahtar });
		assert.equal((await kapida(geri, 'ayşe')).kayitli, false);
		assert.equal((await kapida(geri, 'taha')).kayitli, true);
	},

	'kapıda bekleyen, adının sahibi atılınca artık kayıtlı sayılmaz': async () => {
		const [s, taha, ayse] = await icerde(['taha', 'ayşe']);
		ayse.close();
		await taha.bekle((m) => m.type === 'kimler' && !m.kimler.includes('ayşe'));
		await s.baglan({ ad: 'ayşe', id: 'telefon' });
		const istek = await kapida(taha, 'ayşe');
		assert.equal(istek.kayitli, true);
		taha.yolla({ type: 'at', ad: 'ayşe' });
		assert.deepEqual(await kapida(taha, 'ayşe'), { ...istek, kayitli: false });
	},

	'ad: görünmeyen karakterler ve fazla boşluk atılır, emoji bölünmez, verilen adla atılabilir': async () => {
		const [s, taha] = await icerde(['taha']);
		assert.equal((await s.baglan({ ad: 'ta\u200bha', id: 'baska' })).giris.kod, 'ad-kullaniliyor', 'içeridekinin adı taklit edilemez');
		assert.equal((await s.baglan({ ad: '\u200b\u2060 \u3164' })).giris.kod, 'ad');
		// 32. karakter boşluğa denk gelirse sonda kalmaz.
		const uzun = await s.baglan({ ad: 'z'.repeat(31) + '  \u202e son' });
		taha.yolla({ type: 'giris-karari', id: (await kapida(taha, 'z'.repeat(31))).id, kabul: true });
		await uzun.bekle('hazir');
		taha.yolla({ type: 'at', ad: 'z'.repeat(31) });
		await uzun.bekle('atildi');
		await s.baglan({ ad: 'e'.repeat(31) + '😀' });
		await kapida(taha, 'e'.repeat(31));
	},

	'uygunsuz adla kapı çalınamaz; içeridekiler görmez': async () => {
		const [s, taha] = await icerde(['taha']);
		for (const ad of ['s1ktir git', 'Taha Salak', 'f.u.c.k']) assert.equal((await s.baglan({ ad })).giris.kod, 'ad-uygunsuz', ad);
		await taha.islendi();
		assert.deepEqual(taha.topla(), []);
		assert.ok(!/s1ktir|Salak|f\.u/.test(s.gunluk), s.gunluk);
	},

	'ad değiştirme: anahtar, eski mesajlar ve paylaşılan dosyalar yeni adla sürer; eski ad boşa çıkar': async () => {
		const [s, taha, ayse] = await icerde(['taha', 'ayşe']);
		const id = dosyaNo();
		taha.yolla({ type: 'yazi', kanal: YAZI, metin: 'eski adımla' }, { type: 'dosya-paylas', kanal: YAZI, id, ad: 'a.txt', boyut: 5 });
		await bosalsin(taha, ayse);
		taha.yolla({ type: 'ad-degistir', ad: ' Taha\u200b  G. ' }, { type: 'yazi', kanal: YAZI, metin: 'yeni adımla' });
		for (const b of [taha, ayse]) {
			assert.deepEqual(await b.bekle('ad-degisti'), { type: 'ad-degisti', eski: 'taha', yeni: 'Taha G.' });
			const { kimler, beyazListeAdlari } = await b.bekle('kimler');
			assert.deepEqual([kimler, beyazListeAdlari], [['ayşe', 'Taha G.'], ['Taha G.', 'ayşe']]);
			assert.equal((await b.bekle('yazi')).mesaj.ad, 'Taha G.');
		}
		assert.deepEqual((await gecmis(ayse)).mesajlar.map((m) => m.ad), Array(3).fill('Taha G.'));
		assert.deepEqual((await sor(taha, { type: 'dosya-sun', idler: [id] }, 'dosya-sun')).idler, [id]);
		taha.close();
		assert.equal((await s.baglan({ anahtar: taha.giris.anahtar })).giris.ad, 'Taha G.');
		assert.equal((await s.baglan({ ad: 'taha' })).giris.type, 'bekleniyor');
		assert.equal((await kapida(ayse, 'taha')).kayitli, false);
	},

	'ad değiştirme: başkasının, uygunsuz ve boş ad alınmaz; çok sık değiştirilmez': async () => {
		const [, taha, ayse, bora] = await icerde(['taha', 'ayşe', 'bora']);
		bora.close();
		await ayse.bekle((m) => m.type === 'kimler' && !m.kimler.includes('bora'));
		for (const [ad, neden] of [['ayşe', /"ayşe" adı kullanılıyor/], ['bora', /kullanılıyor/], ['g.ö.t', /uygun değil/], [' \u200b', /gerekli/]]) {
			assert.match(await hata(taha, { type: 'ad-degistir', ad }), neden);
		}
		await bosalsin(taha, ayse);
		taha.yolla({ type: 'ad-degistir', ad: 'taha' }); // zaten o
		await taha.islendi();
		await ayse.islendi();
		assert.deepEqual([...taha.topla(), ...ayse.topla()], []);
		for (let i = 5; i <= 10; i++) await sor(taha, { type: 'ad-degistir', ad: 'taha' + i }, 'ad-degisti');
		assert.match(await hata(taha, { type: 'ad-degistir', ad: 'taha' }), /Çok sık/);
	},

	'ad değiştirme: kapıda yeni adla bekleyen düşer, eski adla bekleyen artık kayıtlı sayılmaz': async () => {
		const [s, taha, ayse] = await icerde(['taha', 'ayşe']);
		ayse.close();
		await taha.bekle((m) => m.type === 'kimler' && !m.kimler.includes('ayşe'));
		const yeniCihaz = await s.baglan({ ad: 'ayşe', id: 'telefon' });
		const deniz = await s.baglan({ ad: 'deniz' });
		assert.equal((await kapida(taha, 'ayşe')).kayitli, true);
		const { id } = await kapida(taha, 'deniz');
		const geri = await s.baglan({ anahtar: ayse.giris.anahtar });
		await bosalsin(taha);
		geri.yolla({ type: 'ad-degistir', ad: 'deniz' });
		assert.equal((await deniz.bekle('giris-red')).kod, 'ad-kullaniliyor');
		assert.equal((await kapali(taha, id)).kabul, false);
		const istek = await kapida(taha, 'ayşe');
		assert.equal(istek.kayitli, false);
		taha.yolla({ type: 'giris-karari', id: istek.id, kabul: true });
		assert.deepEqual((await yeniCihaz.bekle('hazir')).kimler, ['ayşe', 'deniz', 'taha']);
		await geri.islendi();
		assert.ok(!geri.topla().some((m) => m.type === 'oturum-devralindi'));
	},

	'ad değiştirme: haberi ulaşmadan eski ada yola çıkmış sinyal kaybolmaz; ad başkasına geçtiyse onundur': async () => {
		const [, taha, ayse, bora] = await icerde(['taha', 'ayşe', 'bora']);
		await seseGirsin(taha, ayse, bora);
		const ulasir = async (kime) => {
			for (const sinyal of [{ type: 'izle', izle: true }, { type: 'dosya-sinyal', veri: { tur: 'iste' } }]) {
				taha.yolla({ ...sinyal, to: 'ayşe' });
				assert.deepEqual(await kime.bekle(sinyal.type), { ...sinyal, from: 'taha' });
			}
		};
		const adDegissin = (b, ad) => sor(b, { type: 'ad-degistir', ad }, (m) => m.type === 'ad-degisti' && m.yeni === ad);
		await adDegissin(ayse, 'deniz');
		await ulasir(ayse);
		await adDegissin(bora, 'ayşe');
		await ulasir(bora);
		await bosalsin(taha); // baştaki ad değişince de listede 'ayşe' yoktu
		bora.kopar();
		await taha.bekle((m) => m.type === 'kimler' && !m.kimler.includes('ayşe'));
		taha.yolla({ type: 'dosya-sinyal', to: 'ayşe', veri: { tur: 'iste', bag: 'b1' } });
		assert.deepEqual((await taha.bekle('dosya-sinyal')).veri, { tur: 'ulasilamadi', bag: 'b1' }, 'o an kopuk olsa da');
	},

	'giriş freni: iki deneme arasında en az GIRIS_ARALIK_MS, kalan süre söylenir': async () => {
		const s = await sunucuAc('fren', { ortam: { GIRIS_ARALIK_MS: 400 } }).acildi();
		assert.equal((await s.baglan({ ad: '' })).giris.kod, 'ad');
		const { kod, bekle: ms, message } = (await s.baglan({ ad: '' })).giris;
		assert.equal(kod, 'fren');
		assert.match(message, /1 saniye sonra/);
		assert.ok(ms > 0 && ms <= 401, String(ms));
		await bekle(ms);
		assert.equal((await s.baglan({ ad: '' })).giris.kod, 'ad', 'söylenen süre yeter');
	},

	'kişi limiti: 2–50 arası; dolu listeye alınmaz, bir yer varken iki kabulden biri girer': async () => {
		const [s, taha] = await icerde(['taha'], { MAX_KULLANICI: 2 });
		assert.equal(taha.giris.maxKullanici, 2);
		for (const deger of [1, 51]) assert.match(await hata(taha, { type: 'kisi-limiti', deger }), /2–50 arasında/);
		const [x, y] = [await s.baglan({ ad: 'x' }), await s.baglan({ ad: 'y' })];
		for (const ad of ['x', 'y']) taha.yolla({ type: 'giris-karari', id: (await kapida(taha, ad)).id, kabul: true });
		const sonuc = await Promise.all([x, y].map((b) => b.bekle((m) => ['hazir', 'giris-red'].includes(m.type))));
		assert.deepEqual(sonuc.map((m) => m.kod || m.type), ['hazir', 'dolu']);
		assert.match((await taha.bekle('hata')).message, /Beyaz liste dolu \(2\/2\)/);
		assert.equal((await s.baglan({ ad: 'z' })).giris.kod, 'dolu', 'içeriye sorulmadan');
		taha.yolla({ type: 'kisi-limiti', deger: 3 });
		await taha.bekle((m) => m.type === 'kimler' && m.maxKullanici === 3);
		assert.equal((await s.baglan({ ad: 'z' })).giris.type, 'bekleniyor');
	},

	'aynı kişi başka yerden girince son giren kalır; aynı sekmeyse sessizce': async () => {
		const [s, , ayse] = await icerde(['taha', 'ayşe']);
		assert.equal((await s.baglan({ ad: 'ayşe', id: 'baska' })).giris.kod, 'ad-kullaniliyor', 'anahtarsız giremez');
		const { anahtar } = ayse.giris;
		const ayni = await s.baglan({ anahtar }); // kopan bağlantısı henüz fark edilmemiş
		await ayse.kapandi;
		assert.ok(!ayse.topla().some((m) => m.type === 'oturum-devralindi'));
		await s.baglan({ anahtar, id: 'baska' });
		assert.match((await ayni.bekle('oturum-devralindi')).message, /başka bir sekmede ya da cihazda/);
		await ayni.kapandi;
	},

	'web sayfası ve /saglik': async () => {
		const [s] = await icerde(['taha']);
		const sayfa = await fetch(s.adres + '/');
		assert.match(sayfa.headers.get('content-type'), /text\/html/);
		assert.match(sayfa.headers.get('content-security-policy'), /default-src 'self'/);
		// Sayfadaki betik, stil ve simgeler gerçekten sunulur; değişmediyse yeniden indirilmez.
		const dosyalar = [...(await sayfa.text()).matchAll(/(?:src|href)="(\/[\w.]+)"/g)].map((x) => x[1]);
		assert.ok(dosyalar.length > 10, String(dosyalar));
		for (const d of dosyalar) assert.equal((await fetch(s.adres + d)).status, 200, d);
		const etag = sayfa.headers.get('etag');
		assert.equal((await fetch(s.adres + '/', { headers: { 'If-None-Match': etag } })).status, 304);
		for (const d of ['/../../etc/passwd', '/yok.html']) assert.equal((await fetch(s.adres + d)).status, 404);
		assert.equal((await fetch(s.adres + '/', { method: 'POST' })).status, 405);
		// Programlar son sürümden iner; Windows programı indiği sunucuyu tanısın diye adres de gönderilir.
		const indir = await fetch(s.adres + '/indir/windows', { redirect: 'manual' });
		assert.match(indir.headers.get('location'), /^https:\/\/github\.com\/.+\/releases\/latest\/download\/diszort-windows-x64\.exe$/);
		assert.deepEqual([indir.status, indir.headers.get('referrer-policy')], [302, 'origin']);
		assert.deepEqual(await s.saglik(), { durum: 'tamam', surum: (await s.saglik()).surum, grup: 1, cevrimici: 1, seste: 0, disIp: MAKINE_IP });
	},

	'STUN/TURN adresleri: bir günlük şifre, UDP ve TCP; istenince yenisi': async () => {
		const [s, taha] = await icerde(['taha']);
		const [stun, turn] = taha.giris.ice.iceServers;
		const adres = `${MAKINE_IP}:${s.port + 1}`;
		assert.deepEqual([...stun.urls, ...turn.urls], [`stun:${adres}`, `turn:${adres}?transport=udp`, `turn:${adres}?transport=tcp`]);
		assert.ok(Number(turn.username.split(':')[0]) > Date.now() / 1000 + 23 * 3600);
		const yeni = (await sor(taha, { type: 'ice-iste' }, 'ice-sunuculari')).ice.iceServers[1];
		assert.notEqual(yeni.username, turn.username);
	},

	'yazı herkese gider ve saklanır; boşu, çok hızlısı ve kanalı olmayanı reddedilir': async () => {
		const [s, taha, ayse] = await icerde(['taha', 'ayşe']);
		assert.equal((await sor(taha, { type: 'yazi', kanal: YAZI, metin: ' \u0007 ' }, 'hata')).kod, 'yazi-red');
		taha.yolla({ type: 'yazi', kanal: YAZI, metin: ' merhaba\u0007\nikinci satır ' }, { type: 'yaziyor', kanal: YAZI });
		const { mesaj, kanal } = await ayse.bekle('yazi');
		assert.deepEqual([kanal, mesaj.ad, mesaj.metin], [YAZI, 'taha', 'merhaba\nikinci satır']);
		assert.ok(Math.abs(mesaj.zaman - Date.now()) < 60000);
		assert.deepEqual((await taha.bekle('yazi')).mesaj, mesaj);
		assert.deepEqual(await ayse.bekle('yaziyor'), { type: 'yaziyor', kanal: YAZI, ad: 'taha' });
		assert.deepEqual((await gecmis(ayse)).mesajlar, [mesaj]);

		for (let i = 0; i < 12; i++) taha.yolla({ type: 'yazi', kanal: YAZI, metin: 'hızlı ' + i });
		const { kod, message } = await taha.bekle('hata');
		assert.deepEqual([kod, message], ['yazi-red', 'Çok hızlı yazıyorsun; birkaç saniye bekle.']);
		assert.equal((await gecmis(taha)).mesajlar.at(-1).metin, 'hızlı 10');
		assert.equal((await sor(taha, { type: 'yazi', kanal: 'yok', metin: 'x' }, 'hata')).kod, 'yazi-red');
		assert.equal((await s.saglik()).cevrimici, 2);
	},

	'geçmiş 50 mesajlık sayfalarla gelir; en eski mesaj söylenir': async () => {
		const [, ...yazanlar] = await icerde(['a', 'b', 'c', 'd', 'e']);
		const [a] = yazanlar;
		assert.deepEqual(await gecmis(a), { type: 'gecmis', kanal: YAZI, once: 0, mesajlar: [], ilk: 0 });
		for (let i = 0; i < 51; i++) yazanlar[i % 5].yolla({ type: 'yazi', kanal: YAZI, metin: 'm' + i });
		await bosalsin(...yazanlar);
		const son = await gecmis(a);
		const nolar = son.mesajlar.map((m) => m.id);
		assert.equal(nolar.length, 50);
		assert.deepEqual(nolar, nolar.toSorted((x, y) => x - y), 'eskiden yeniye');
		const eski = await gecmis(a, YAZI, nolar[0]);
		assert.deepEqual([eski.once, eski.mesajlar.length, eski.mesajlar[0].id, eski.ilk], [nolar[0], 1, son.ilk, son.ilk]);
		assert.ok(son.ilk < nolar[0]);
	},

	'dosya: yalnızca kaydı sohbete düşer; uzun adı kısalır, gizlenen uzantısı görünür, kötü istek reddedilir': async () => {
		const [, taha, ayse] = await icerde(['taha', 'ayşe']);
		const paylas = (id, ek = {}) => ({ type: 'dosya-paylas', kanal: YAZI, id, ad: 'büyük dosya.zip', boyut: 7 * 1024 ** 3, tur: 'application/zip', ...ek });
		const gelen = async (ek) => {
			const id = dosyaNo();
			taha.yolla(paylas(id, ek));
			const { mesaj } = await ayse.bekle((m) => m.type === 'yazi' && m.mesaj.dosya.id === id);
			// Sunulduğu iletisinden önce bilinir: hemen indirilebilsin.
			assert.ok(ayse.topla().some((m) => m.type === 'dosya-durum' && m.sunulan.includes(id)));
			assert.equal(mesaj.ad, 'taha');
			return mesaj.dosya;
		};
		const dosya = await gelen();
		assert.deepEqual(dosya, { id: dosya.id, ad: 'büyük dosya.zip', boyut: 7 * 1024 ** 3, tur: 'application/zip' });
		assert.deepEqual((await gecmis(ayse)).mesajlar[0].dosya, dosya);
		const uzun = await gelen({ ad: 'ü'.repeat(200) + '.webm', tur: 'text/html' });
		assert.deepEqual([uzun.ad, uzun.tur], ['ü'.repeat(115) + '.webm', 'video/webm']);
		assert.equal((await gelen({ ad: 'resim\u202egnp.exe' })).ad, 'resimgnp.exe'); // "resimexe.png" görünürdü
		const red = async (id, ek) => {
			const h = await sor(taha, paylas(id, ek), 'hata');
			assert.deepEqual([h.kod, h.id], ['dosya-red', id]);
			return h.message;
		};
		assert.match(await red('xyz'), /kimliği/);
		assert.match(await red(dosyaNo(), { boyut: 0 }), /Boş/);
		assert.match(await red(dosya.id), /paylaşılamadı/);
	},

	'dosya: paylaşan ayrılınca sunulmaz, dönüp bildirince yine sunulur; başkasınınki sunulamaz': async () => {
		const [s, taha, ayse] = await icerde(['taha', 'ayşe']);
		const [id, yok] = [dosyaNo(), dosyaNo()];
		taha.yolla({ type: 'dosya-paylas', kanal: YAZI, id, ad: 'a.txt', boyut: 5 });
		const sunuluyor = (evet) => ayse.bekle((m) => m.type === 'dosya-durum' && m.sunulan.includes(id) === evet);
		await sunuluyor(true);
		taha.close();
		await sunuluyor(false);
		assert.deepEqual(await sor(ayse, { type: 'dosya-sun', idler: [id] }, 'dosya-sun'), { type: 'dosya-sun', idler: [], red: [id] });
		const geri = await s.baglan({ anahtar: taha.giris.anahtar });
		assert.deepEqual(geri.giris.sunulanDosyalar, []);
		assert.deepEqual(await sor(geri, { type: 'dosya-sun', idler: [id, yok] }, 'dosya-sun'), { type: 'dosya-sun', idler: [id], red: [yok] });
		await sunuluyor(true);
	},

	'dosya aktarımının tanışması iki kişi arasında iletilir; çevrimdışı olana "ulaşılamadı"': async () => {
		const [, taha, ayse] = await icerde(['taha', 'ayşe']);
		const veri = { tur: 'teklif', bag: 'abc', sdp: { type: 'offer', sdp: 'v=0' } };
		taha.yolla({ type: 'dosya-sinyal', to: 'ayşe', veri });
		assert.deepEqual(await ayse.bekle('dosya-sinyal'), { type: 'dosya-sinyal', from: 'taha', veri });
		assert.deepEqual(await sor(taha, { type: 'dosya-sinyal', to: 'yok', veri }, 'dosya-sinyal'), { type: 'dosya-sinyal', from: 'yok', veri: { tur: 'ulasilamadi', bag: 'abc' } });
	},

	'sesli kanal: girenler ve çıkanlar duyurulur, WebRTC tanışması yalnızca kanaldakiler arasında iletilir': async () => {
		const [s, taha, ayse, bora] = await icerde(['taha', 'ayşe', 'bora']);
		const ilk = await sor(taha, { type: 'ses-gir', kanal: SES, sagir: true }, 'ses-girdi');
		assert.deepEqual([ilk.kanal, ilk.kisiler, ilk.devam, ilk.ice.iceServers.length], [SES, [], false, 2]);
		assert.deepEqual((await sor(ayse, { type: 'ses-gir', kanal: SES }, 'ses-girdi')).kisiler, ['taha']);
		assert.deepEqual(await taha.bekle('ses-kisi-girdi'), { type: 'ses-kisi-girdi', kanal: SES, ad: 'ayşe', devam: false });
		assert.deepEqual(await durumu(bora, 'taha', Boolean), { ad: 'taha', sessiz: false, sagir: true });
		assert.equal((await s.saglik()).seste, 2);
		ayse.yolla({ type: 'sessiz', sessiz: true, sagir: false });
		await durumu(bora, 'ayşe', (p) => p?.sessiz);

		for (const [giden, gelen] of [
			[{ type: 'sdp', sdp: { type: 'offer', sdp: 'v=0' }, oturum: 'o1' }],
			[{ type: 'ice', ice: { candidate: 'x' }, oturum: 'o1' }],
			[{ type: 'yenile', oturum: 'o1', tam: true }],
			[{ type: 'yenile', oturum: 'o1', teklif: true }],
			[{ type: 'yenile', oturum: 'bozuk <>', tam: 'evet', teklif: 1 }, { type: 'yenile' }],
			[{ type: 'izle', izle: false, oturum: 'o1' }],
		]) {
			ayse.yolla({ ...giden, to: 'taha' });
			assert.deepEqual(await taha.bekle(giden.type), { ...(gelen || giden), from: 'ayşe' });
			ayse.yolla({ ...giden, to: 'bora' }); // kanalda değil
			bora.yolla({ ...giden, to: 'taha' });
		}
		await bosalsin(ayse);
		await bora.islendi();
		await taha.islendi();
		assert.ok(![...bora.topla(), ...taha.topla()].some((m) => m.from));

		ayse.yolla({ type: 'ses-cik' });
		assert.deepEqual(await taha.bekle('ses-kisi-cikti'), { type: 'ses-kisi-cikti', kanal: SES, ad: 'ayşe' });
		assert.deepEqual((await sor(ayse, { type: 'ses-gir', kanal: SES }, 'ses-girdi')).kisiler, ['taha']);
		assert.equal((await sor(ayse, { type: 'ses-gir', kanal: 'yok' }, 'hata')).kod, 'ses-kanal-yok');
	},

	'sesli kanal: bağlantısı kopanın yeri askıda bekler; dönüp devam edince kimseye çıktı denmez, dönmeyen çıkar': async () => {
		const [s, taha, ilk] = await icerde(['taha', 'ayşe'], { SES_ASKI_MS: 700 });
		const { anahtar } = ilk.giris;
		await seseGirsin(taha, ilk);
		const askida = () => durumu(taha, 'ayşe', (p) => p?.askida);
		const cikti = (m) => m.type === 'ses-kisi-cikti' && m.ad === 'ayşe';

		ilk.kopar();
		await askida();
		const geri = await s.baglan({ anahtar, ses: SES });
		const g = await sor(geri, { type: 'ses-gir', kanal: SES, devam: true }, 'ses-girdi');
		assert.deepEqual([g.devam, g.kisiler], [true, ['taha']]);
		assert.equal((await taha.bekle('ses-kisi-girdi')).devam, true, 'öteki de bağlantısını sürdürsün');
		await bekle(800);
		assert.ok(!taha.topla().some(cikti));

		// Dönüp kanala devam etmeyeceğini söyleyenin yeri hemen boşalır.
		geri.kopar();
		await askida();
		const baska = await s.baglan({ anahtar });
		await taha.bekle(cikti, 300);
		// Kanala döneceğini söyleyip giriş yoldayken "Ayrıl"a basanınki de.
		await seseGirsin(baska);
		baska.kopar();
		await askida();
		const ayrilan = await s.baglan({ anahtar, ses: SES });
		ayrilan.yolla({ type: 'ses-cik' });
		await taha.bekle(cikti, 300);
		// Hiç dönmeyeninki süresi dolunca.
		await seseGirsin(ayrilan);
		ayrilan.kopar();
		await askida();
		await taha.bekle(cikti);
		assert.equal((await s.saglik()).seste, 1);
	},

	'sesli kanalda ad değiştiren yerinde kalır; tanışması yeni adıyla iletilir, bağlantısı kopup dönse de': async () => {
		const [s, taha, ayse] = await icerde(['taha', 'ayşe']);
		await seseGirsin(taha, ayse);
		ayse.yolla({ type: 'ad-degistir', ad: 'zeynep' });
		await taha.bekle('ad-degisti');
		assert.deepEqual(await durumu(taha, 'zeynep', Boolean), { ad: 'zeynep', sessiz: false, sagir: false });
		taha.yolla({ type: 'ice', ice: { candidate: 'x' }, to: 'zeynep' });
		assert.deepEqual(await ayse.bekle('ice'), { type: 'ice', from: 'taha', ice: { candidate: 'x' } });
		ayse.yolla({ type: 'izle', izle: true, to: 'taha' });
		assert.equal((await taha.bekle('izle')).from, 'zeynep');

		ayse.kopar();
		await durumu(taha, 'zeynep', (p) => p?.askida);
		const geri = await s.baglan({ anahtar: ayse.giris.anahtar, ses: SES });
		geri.yolla({ type: 'ad-degistir', ad: 'zehra' }, { type: 'ses-gir', kanal: SES, devam: true });
		assert.equal((await geri.bekle('ses-girdi')).devam, true);
		assert.equal((await taha.bekle('ses-kisi-girdi')).ad, 'zehra');
		await durumu(taha, 'zehra', (p) => p && !p.askida);
		assert.ok(!taha.topla().some((m) => m.type === 'ses-kisi-cikti'));
		assert.equal((await s.saglik()).seste, 2);
	},

	'sesli kanal dolunca girilmez, bulunduğu kanaldan da çıkarılmaz': async () => {
		const [, taha, ayse, bora] = await icerde(['taha', 'ayşe', 'bora'], { MAX_KISI: 2 });
		await seseGirsin(taha, ayse);
		await sor(bora, { type: 'ses-gir', kanal: 'oyun' }, 'ses-girdi');
		assert.equal((await sor(bora, { type: 'ses-gir', kanal: SES }, 'hata')).kod, 'ses-dolu');
		assert.equal((await sor(bora, { type: 'ses-gir', kanal: 'oyun' }, 'ses-girdi')).devam, true, 'eski kanalında');
	},

	'paylaşım kanal listesinde görünür; yeniden bağlanınca sürer, kanaldan çıkınca biter': async () => {
		const [s, taha, ayse] = await icerde(['taha', 'ayşe']);
		taha.yolla({ type: 'yayin', yayin: { goruntu: true, ses: true } }); // kanalda değil: sayılmaz
		await seseGirsin(taha, ayse);
		const paylasim = async (uyar) => (await durumu(ayse, 'taha', (p) => p && uyar(p.yayin))).yayin;
		taha.yolla({ type: 'yayin', yayin: { goruntu: true, ses: true, fazlalik: 'x' } });
		assert.deepEqual(await paylasim(Boolean), { goruntu: true, ses: true });
		taha.yolla({ type: 'yayin', yayin: { goruntu: false, ses: true } }); // ekransız: yalnızca ses
		assert.deepEqual(await paylasim((y) => !y.goruntu), { goruntu: false, ses: true });
		taha.kopar();
		await durumu(ayse, 'taha', (p) => p?.askida);
		const geri = await s.baglan({ anahtar: taha.giris.anahtar, ses: SES });
		geri.yolla({ type: 'ses-gir', kanal: SES, devam: true, yayin: { goruntu: false, ses: true } });
		assert.deepEqual((await durumu(ayse, 'taha', (p) => p && !p.askida)).yayin, { goruntu: false, ses: true });
		geri.yolla({ type: 'yayin', yayin: null });
		await paylasim((y) => !y);
		geri.yolla({ type: 'yayin', yayin: { goruntu: true, ses: false } });
		await paylasim(Boolean);
		geri.yolla({ type: 'ses-cik' }, { type: 'ses-gir', kanal: SES });
		await paylasim((y) => !y);
	},

	'kanallar: eklenir, silinir; silinenin mesajları gider, sesli kanaldakiler çıkar': async () => {
		const [s, taha, ayse] = await icerde(['taha', 'ayşe']);
		const ekle = async (tur, ad) => (await sor(taha, { type: 'kanal-ekle', tur, ad }, (m) => m.type === 'kanallar' && m.kanallar.some((k) => k.ad === ad))).kanallar.find((k) => k.ad === ad);
		const sil = (kanal) => sor(taha, { type: 'kanal-sil', kanal }, (m) => m.type === 'kanallar' && !m.kanallar.some((k) => k.id === kanal));
		const yazili = await ekle('yazi', 'Film Gecesi');
		assert.equal(yazili.id, 'film-gecesi');
		assert.equal((await ekle('ses', 'Film gecesi!')).id, 'film-gecesi-2');
		await sor(taha, { type: 'yazi', kanal: yazili.id, metin: 'x' }, 'yazi');
		assert.equal((await gecmis(taha, yazili.id)).mesajlar.length, 1);

		assert.match(await hata(taha, { type: 'kanal-ekle', tur: 'yazi', ad: 'FİLM GECESİ' }), /zaten var/);
		assert.match(await hata(taha, { type: 'kanal-ekle', tur: 'video', ad: 'x' }), /türü/);
		assert.match(await hata(taha, { type: 'kanal-ekle', tur: 'yazi', ad: '  ' }), /adı gerekli/);
		assert.match(await hata(taha, { type: 'kanal-sil', kanal: 'yok' }), /bulunamadı/);

		await sil(yazili.id);
		assert.match(await hata(taha, { type: 'gecmis', kanal: yazili.id }), /Bilinmeyen kanal/);
		assert.deepEqual((await ekle('yazi', 'Film Gecesi')).id, 'film-gecesi');
		assert.deepEqual((await gecmis(taha, 'film-gecesi')).mesajlar, [], 'aynı adla açılan yenisi boştur');

		await seseGirsin(ayse);
		await sil(SES);
		assert.equal((await s.saglik()).seste, 0);
		for (const k of ['muzik', 'oyun']) await sil(k);
		assert.match(await hata(taha, { type: 'kanal-sil', kanal: 'film-gecesi-2' }), /Son sesli kanal silinemez/);
	},

	'sohbet temizleme: seçilen mesajlar ve dosya kayıtları gider; öteki kanallar ve kişiler kalır': async () => {
		const [, taha, ayse] = await icerde(['taha', 'ayşe']);
		const id = dosyaNo();
		taha.yolla({ type: 'yazi', kanal: 'muhabbet', metin: 'kalacak' }, ...[1, 2, 3].map((i) => ({ type: 'yazi', kanal: YAZI, metin: 'silinecek ' + i })), { type: 'dosya-paylas', kanal: YAZI, id, ad: 'x.bin', boyut: 10 });
		await bosalsin(taha, ayse);
		const once = await sor(taha, { type: 'sunucu-bilgi' }, 'sunucu-bilgi');
		assert.deepEqual([once.mesaj, once.dosya], [5, 1]);
		assert.ok(once.veritabani > 0 && once.bosAlan > 0 && once.surum, JSON.stringify(once));

		assert.match(await hata(taha, { type: 'sohbet-temizle', kanal: YAZI, gun: 3 }), /süre/);
		const birGun = await sor(taha, { type: 'sohbet-temizle', kanal: YAZI, gun: 1 }, 'sohbet-temizlendi');
		assert.equal(birGun.silinen, 0, 'yeni mesajlara dokunulmaz');
		assert.ok(Math.abs(Date.now() - 86400000 - birGun.once) < 60000);
		await bosalsin(taha, ayse);
		taha.yolla({ type: 'sohbet-temizle', kanal: YAZI, gun: 0 });
		assert.deepEqual(await ayse.bekle('sohbet-temizlendi'), { type: 'sohbet-temizlendi', kanal: YAZI, once: 0, ad: 'taha', silinen: 4 });
		const sonra = await taha.bekle('sunucu-bilgi');
		assert.deepEqual([sonra.mesaj, sonra.dosya], [1, 0]);
		assert.deepEqual((await gecmis(taha)).mesajlar, []);
		assert.equal((await gecmis(taha, 'muhabbet')).mesajlar.length, 1);
		await ayse.bekle((m) => m.type === 'dosya-durum' && !m.sunulan.length);
		assert.deepEqual((await sor(taha, { type: 'dosya-sun', idler: [id] }, 'dosya-sun')).red, [id], 'mesajı silinen dosya sunulamaz');
	},
};

sunucuProgrami();
calistir(DENEMELER);
