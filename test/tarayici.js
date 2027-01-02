// Gerçek tarayıcı denemesi: üç kişi (Chromium, mikrofonlarında yapay konuşma) arayüze tıklayarak girer; gerçek WebRTC
// bağlantılarında sesin enerjisi, bit hızı ve kareler ölçülür. Denemeler birbirinin bıraktığı durum üzerinde sırayla koşar.
//
//   node test/tarayici.js        (ortam değişkenleri: ortak.js; gerekenler: test/package.json)
'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { GECICI, bekle, kosul, dene, calistir, chromiumAc, sunucuAc } = require('./ortak');
const { konusma, wavYaz } = require('./sesler');

const SES_VAR = 0.02; // 2,5 sn'de konuşma ~0,3-1; sessizlik ~0
const SES_YOK = 0.002;

let sunucu;
const ortam = { GIRIS_ARALIK_MS: 1000, SES_ASKI_MS: 20000 };
// Kapatılıp açılan sunucu aynı kapıda, aynı veriyle açılır.
async function sunucuBaslat(ek) {
	Object.assign(ortam, ek);
	sunucu = await sunucuAc('tarayici', { gruplar: ['lise', 'aile'], ortam, ...(sunucu && { port: sunucu.port }) }).acildi();
}

// ---------------------------------------------------------------- kişiler

const kisiler = new Set();

async function kisiAc(ad, tarayici, { zorlaTurn = false } = {}) {
	const ctx = await tarayici.newContext({ permissions: ['microphone'] });
	if (zorlaTurn) await ctx.addInitScript(() => localStorage.setItem('zorla-turn', '1'));
	const sayfa = await ctx.newPage();
	const k = { ad, ctx, sayfa, hatalar: [], oku: (fn, arg) => sayfa.evaluate(fn, arg), tikla: (secici) => sayfa.click(secici) };
	// Sayfadaki koşul gerçekleşene kadar bekle.
	k.olsun = (aciklama, fn, { arg, ms = 10000 } = {}) => kosul(`${ad}: ${aciklama}`, () => k.oku(fn, arg), ms);
	k.gorunsun = (secici, ms = 20000) => sayfa.locator(secici).first().waitFor({ timeout: ms });
	sayfa.on('pageerror', (e) => k.hatalar.push(e.message));
	sayfa.on('console', (m) => {
		// Sunucu kapalıyken tarayıcının yazdığı ağ uyarıları beklenir.
		if (m.type() === 'error' && !/Failed to load resource|WebSocket connection to .* failed/.test(m.text())) k.hatalar.push(m.text());
	});
	kisiler.add(k);
	return k;
}
async function kisiKapat(k) {
	await k.ctx.close();
	kisiler.delete(k);
}

async function kapiyiCal(k, grup) {
	await k.sayfa.locator('#gruplar .grup-satir', { hasText: grup }).click();
	await k.sayfa.fill('#ad', k.ad);
	await k.tikla('#gir');
}
// Yeni grubun ilk kişisi sunucunun terminalinden kabul edilir.
async function ilkGiren(k, grup) {
	await kapiyiCal(k, grup);
	await sunucu.yanitla('e', k.ad, grup);
}
async function kapidanGir(k, icerideki) {
	await k.sayfa.goto(sunucu.adres);
	await kapiyiCal(k, 'lise');
	await icerideki.sayfa.locator('#istekler .istek', { hasText: k.ad }).getByRole('button', { name: 'Kabul et' }).click();
	await k.gorunsun('#uygulama');
}
async function sesliyeGir(k, kanal = 'Sesli Sohbet') {
	await k.sayfa.locator('#ses-kanallari .kanal', { hasText: kanal }).click();
	await k.gorunsun('#ses-karti');
}
const kanaldakiler = (k) => k.oku(() => kanallar.find((x) => x.ad === 'Sesli Sohbet').kisiler?.map((p) => p.ad).sort() || []);

// ---------------------------------------------------------------- ölçüm

// Sayfadaki bağlantılar ve istatistikleri (betiklerin üst düzey adları sayfada görünür).
const durumu = (k) =>
	k.oku(async () => {
		const bul = (rapor, tur) => [...rapor.values()].find((s) => s.type === tur) || {};
		const kanal = async (tr) => {
			const gelen = tr ? bul(await tr.receiver.getStats(), 'inbound-rtp') : {};
			const giden = tr ? bul(await tr.sender.getStats(), 'outbound-rtp') : {};
			return { enerji: gelen.totalAudioEnergy || 0, kare: gelen.framesDecoded || 0, gelen: gelen.bytesReceived || 0, giden: giden.bytesSent || 0 };
		};
		const sonuc = { bagliyim, sesKanal, esler: {} };
		for (const [ad, es] of esler) {
			const rapor = es.pc ? await es.pc.getStats() : new Map();
			const yol = rapor.get(bul(rapor, 'transport').selectedCandidatePairId);
			const turn = yol && [yol.localCandidateId, yol.remoteCandidateId].some((id) => rapor.get(id)?.candidateType === 'relay');
			const { oge } = es.mik;
			sonuc.esler[ad] = { durum: es.pc?.connectionState, oturum: es.oturum, caliyor: !!oge.srcObject && !oge.paused, tip: turn ? 'TURN' : 'P2P', mik: await kanal(es.mik.tr), yayin: await kanal(es.yayin.tr), goruntu: await kanal(es.goruntu.tr) };
		}
		return sonuc;
	});
const oturumlar = async (k) => Object.fromEntries(Object.entries((await durumu(k)).esler).map(([ad, x]) => [ad, x.oturum]));

// ms boyunca k ile ad arasında akan: kanal başına enerji, kare ve bit hızı (kbps).
async function akan(k, ad, ms = 2500) {
	const once = (await durumu(k)).esler[ad];
	await bekle(ms);
	const sonra = (await durumu(k)).esler[ad];
	const fark = (kanal) => {
		const [a, b] = [once[kanal], sonra[kanal]];
		return { enerji: b.enerji - a.enerji, kare: b.kare - a.kare, gelen: ((b.gelen - a.gelen) * 8) / ms, giden: ((b.giden - a.giden) * 8) / ms };
	};
	return { mik: fark('mik'), yayin: fark('yayin'), goruntu: fark('goruntu'), tip: sonra.tip };
}
async function duyuyor(k, ad, aciklama = `${k.ad} ← ${ad}`) {
	const o = await akan(k, ad);
	assert.ok(o.mik.enerji > SES_VAR, `${aciklama}: ses gelmiyor (${JSON.stringify(o.mik)})`);
	return o;
}
async function duymuyor(k, ad, aciklama) {
	const { enerji } = (await akan(k, ad)).mik;
	assert.ok(enerji < SES_YOK, `${aciklama}: ses gelmemeli (${enerji})`);
}
// Bağlantı "connected" görünse de ses akmıyor olabilir (TURN yeniden başladı): akana kadar bekle.
const akmaya = (k, ad, kanal, ms = 20000) => kosul(`${k.ad} ← ${ad} ${kanal} sesi akıyor`, async () => (await akan(k, ad, 1500))[kanal].enerji > SES_VAR / 2, ms);
const baglansin = (k, adlar, ms = 40000) =>
	kosul(`${k.ad} → ${adlar} bağlı`, async () => {
		const { esler } = await durumu(k);
		return adlar.every((ad) => esler[ad].durum === 'connected' && esler[ad].caliyor);
	}, ms, 200);

// ---------------------------------------------------------------- paylaşım

async function paylas(k, secim) {
	await k.tikla('#yayin-ac');
	await k.sayfa.locator('#yayin-menu button', { hasText: secim }).click();
}
const kendiKartinda = (k, dugme) => k.sayfa.locator('#yayinlar .yayin-kart.ben button', { hasText: dugme }).click();
// ad'ın kartı k'de: { ekransiz, isik } ya da null.
const kart = (k, ad) =>
	k.oku((ad) => {
		const e = document.querySelector(`#yayinlar .yayin-kart[data-ad="${ad}"]`);
		return e && { ekransiz: /ekransız paylaşıyor/.test(e.textContent) && e.querySelector('.yayin-sahne').hidden && !e.querySelector('.yayin-ses').hidden, isik: e.classList.contains('ses-var') };
	}, ad);
const ekransizGorunsun = (k, ad) => kosul(`${k.ad}: ${ad} ekransız paylaşıyor görünür`, async () => (await kart(k, ad))?.ekransiz);
const ekraniGorunsun = (k, ad) =>
	k.olsun(`${ad} ekranı oynuyor`, (ad) => {
		const v = document.querySelector(`#yayinlar .yayin-kart[data-ad="${ad}"] video`);
		return v?.videoWidth > 0 && !v.paused;
	}, { arg: ad, ms: 20000 });
const gonderdigi = (k, ses, goruntu) =>
	k.olsun(`gönderdiği ses: ${ses}, görüntü: ${goruntu}`, ([ses, goruntu]) => [...esler.values()].every((es) => es.yayin.tr.sender.track === (ses ? yayin.ses : null) && es.goruntu.tr.sender.track === (goruntu ? yayin.goruntu : null)), { arg: [ses, goruntu] });
// k'nin paylaşılan ses kanalından kime solda 440, sağda 880 Hz çalınır; onun iki kulağında duyulanlar.
async function ikiKulak(k, kime) {
	await k.oku((ad) => {
		const ac = sesBaglami();
		const [birlestir, hedef] = [ac.createChannelMerger(2), ac.createMediaStreamDestination()];
		[440, 880].forEach((frequency, i) => {
			const o = new OscillatorNode(ac, { frequency });
			o.connect(birlestir, 0, i);
			o.start();
		});
		birlestir.connect(hedef);
		return esler.get(ad).yayin.tr.sender.replaceTrack(hedef.stream.getAudioTracks()[0]);
	}, kime.ad);
	await bekle(700);
	const duyulan = await kime.oku(async (ad) => {
		const ac = sesBaglami();
		const ayir = ac.createChannelSplitter(2);
		ac.createMediaStreamSource(esler.get(ad).yayin.oge.srcObject).connect(ayir);
		const kulaklar = [0, 1].map((i) => {
			const analiz = new AnalyserNode(ac, { fftSize: 8192 });
			ayir.connect(analiz, i);
			return analiz;
		});
		await bekle(500);
		return kulaklar.map((analiz) => {
			const d = new Float32Array(analiz.frequencyBinCount);
			analiz.getFloatFrequencyData(d);
			return 440 * Math.round((d.indexOf(Math.max(...d)) * ac.sampleRate) / analiz.fftSize / 440);
		});
	}, k.ad);
	await k.oku((ad) => esler.get(ad).yayin.tr.sender.replaceTrack(yayin.ses), kime.ad);
	return duyulan;
}
const paylasimBitsin = () => Promise.all([...kisiler].map((k) => k.olsun('kart kalktı', () => !document.querySelector('.yayin-kart'))));

// ---------------------------------------------------------------- denemeler

calistir(async () => {
	const ses = path.join(GECICI, 'konusma.wav');
	wavYaz(ses, [konusma(12)]);
	await sunucuBaslat();
	const tarayici = await chromiumAc(ses, { arg: ['--auto-select-desktop-capture-source=Entire screen'] }); // ekran seçim penceresi yerine sahte ekran ve sesi
	const ucu = await Promise.all(['taha', 'zeynep', 'mert'].map((ad) => kisiAc(ad, tarayici)));
	const [taha, zeynep, mert] = ucu;
	dene.hatada = async () => (await Promise.all([...kisiler].map(async (k) => `     [${k.ad}] ${JSON.stringify(await durumu(k).catch((h) => h.message))}`))).join('\n');

	await dene('açılırken betiklerden biri inemezse sayfa boş kalmaz, kendini yeniler', async () => {
		const sayfa = await tarayici.newPage();
		await sayfa.route('**/dosya.js', (r) => r.abort(), { times: 1 });
		await sayfa.goto(sunucu.adres);
		await sayfa.locator('#gruplar .grup-satir').first().waitFor({ timeout: 10000 });
		await sayfa.close();
	});

	await dene('giriş: grup listesi, kapıyı çalma, terminalden ve içeriden kabul', async () => {
		await taha.sayfa.goto(sunucu.adres);
		await ilkGiren(taha, 'lise');
		await taha.gorunsun('#uygulama');
		assert.deepEqual([await taha.sayfa.textContent('#ben-ad'), await taha.sayfa.textContent('#grup-ad')], ['taha', 'lise']);
		await kapidanGir(zeynep, taha);
		await kapidanGir(mert, taha);
		assert.match(await zeynep.oku((id) => localStorage.getItem('anahtar-' + id), (await sunucu.grup('lise')).id), /^[0-9a-f]{128}$/);
		await taha.olsun('üye listesinde 3 çevrimiçi', () => document.querySelectorAll('#uye-listesi .uye:not(.cevrimdisi)').length === 3);
	});

	await dene('ses: üç kişi birbirini doğrudan (P2P) duyar', async () => {
		for (const k of ucu) await sesliyeGir(k);
		await Promise.all(
			ucu.map(async (k) => {
				const otekiler = ucu.filter((x) => x !== k).map((x) => x.ad);
				await baglansin(k, otekiler);
				await Promise.all(otekiler.map((ad) => duyuyor(k, ad)));
			}),
		);
		assert.deepEqual(await kanaldakiler(taha), ['mert', 'taha', 'zeynep']);
		assert.equal(await taha.sayfa.locator('#ses-kisiler .ses-kisi').count(), 3, 'kartta kendisi de var');
		await taha.olsun('yol P2P yazıyor, turuncu değil', () => [...document.querySelectorAll('#ses-kisiler .ses-kisi:not(#ben-ses-satir) .ses-istatistik')].every((e) => /P2P/.test(e.textContent) && !e.classList.contains('turn')));
	});

	await dene('debug paneli: herkes yalnızca kendi bağlantılarını görür; iki yönün paketleri, kaybı ve ping', async () => {
		// { zeynep: { gelen: [kayıp, paket], giden: [kayıp, paket], ping } }
		const oku = (k) =>
			k.oku(() => {
				const sayi = (s) => Number(s.replace(/\./g, ''));
				const yonleri = (tr) => [...tr.querySelectorAll('td:first-child small')].map((x) => /^(\S+): ([\d.]+) \/ ([\d.]+)/.exec(x.textContent)).map(([, yon, kayip, paket]) => [yon, [sayi(kayip), sayi(paket)]]);
				return Object.fromEntries([...document.querySelectorAll('#debug-kisiler tr')].map((tr) => [tr.querySelector('b').textContent, { ...Object.fromEntries(yonleri(tr)), ping: parseInt(tr.lastChild.textContent, 10) }]));
			});
		const olculen = async (k, otekiler) => {
			await k.tikla('#kart-debug');
			return kosul(`${k.ad} iki kişiyle bağlantısını gördü`, async () => {
				const o = await oku(k);
				return Object.keys(o).join() === otekiler.join() && Object.values(o).every((x) => x.ping >= 0 && x.gelen[1] > 100 && x.giden[1] > 100) && o;
			}, 20000);
		};
		const [t, z] = await Promise.all([olculen(taha, ['mert', 'zeynep']), olculen(zeynep, ['mert', 'taha'])]);
		// Aynı makinede kayıp ve gecikme yok denecek kadar az; birinin gideni ötekinin gelenidir.
		for (const x of [...Object.values(t), ...Object.values(z)]) assert.ok(x.ping < 100 && [x.gelen, x.giden].every(([kayip, paket]) => kayip / paket < 0.02), JSON.stringify(x));
		for (const [a, b] of [[t.zeynep.giden, z.taha.gelen], [z.taha.giden, t.zeynep.gelen]]) assert.ok(Math.abs(a[1] - b[1]) < 400, `gönderilen ${a[1]}, alınan ${b[1]}`);
		for (const k of [taha, zeynep]) await k.sayfa.keyboard.press('Escape');
		assert.equal(await taha.sayfa.isVisible('#debug'), false);
		return JSON.stringify(t);
	});

	const mesajYaz = (k, metin) => k.oku((metin) => gonder({ type: 'yazi', kanal: aktifKanal, metin }), metin);
	const mesajlari = (k) => k.sayfa.textContent('#mesajlar');

	await dene('gruplar: başka gruba geçince hiçbir şey taşınmaz; dönünce ad sorulmaz', async () => {
		const deniz = await kisiAc('deniz', tarayici);
		await kapidanGir(deniz, taha);
		await mesajYaz(deniz, 'yalnızca lisede');
		await kosul('mesaj lisede', async () => /yalnızca lisede/.test(await mesajlari(deniz)));
		await deniz.tikla('#grup-degistir');
		await ilkGiren(deniz, 'aile');
		await deniz.olsun('aileye girdi', () => bagliyim && grup.ad === 'aile');
		await kosul('ailede geçmiş boş', async () => /Henüz mesaj yok/.test(await mesajlari(deniz)));
		assert.equal(await deniz.sayfa.locator('#uye-listesi .uye').count(), 1);
		await deniz.tikla('#grup-degistir');
		await deniz.sayfa.locator('#gruplar .grup-satir', { hasText: 'lise' }).click();
		await deniz.olsun('liseye döndü', () => bagliyim && grup.ad === 'lise');
		await kosul('mesajı duruyor', async () => /yalnızca lisede/.test(await mesajlari(deniz)));
		assert.deepEqual(deniz.hatalar, []);
		await kisiKapat(deniz);
	});

	await dene('sohbet: ses kartı açıkken ve ekran küçülünce (telefon klavyesi) dipte kalınır; yukarı bakan bölünmez', async () => {
		// Dibe uzaklık (px) ve "Yeni mesajlar" düğmesi görünüyor mu.
		const dip = () => taha.oku(() => [Math.round($('mesaj-alani').scrollHeight - $('mesaj-alani').scrollTop - $('mesaj-alani').clientHeight), !$('yeni-mesaj').hidden]);
		const dipte = async (aciklama) => {
			await bekle(300);
			const [fark, dugme] = await dip();
			assert.ok(fark <= 2 && !dugme, `${aciklama}: dipte kalınmalı (${fark} px, düğme ${dugme})`);
		};
		let sayi = await taha.oku(() => mesajVerisi.length);
		const gelsin = async (k, metin, n = 1) => {
			for (let i = 0; i < n; i++) await mesajYaz(k, metin);
			sayi += n;
			await taha.olsun('mesajlar geldi', (n) => mesajVerisi.length >= n, { arg: sayi });
		};
		for (const k of [zeynep, mert]) await gelsin(k, 'doldurma\nikinci satır\nüçüncü satır', 10); // kişi başına 10 sn'de 12 mesaj
		await dipte('ses kartı açıkken');
		await taha.sayfa.setViewportSize({ width: 1280, height: 420 });
		await dipte('alan küçülünce');
		await gelsin(zeynep, 'klavye açıkken');
		await dipte('alan küçükken gelen');
		await taha.sayfa.setViewportSize({ width: 1280, height: 720 });
		await bekle(300);
		await taha.oku(() => $('mesaj-alani').scrollBy(0, -600));
		await bekle(300);
		await gelsin(mert, 'yukarıdayken');
		await bekle(300);
		const [fark, dugme] = await dip();
		assert.ok(fark > 300 && dugme, `yukarı bakan aşağı çekilmemeli (${fark} px, düğme ${dugme})`);
		await taha.tikla('#yeni-mesaj');
		await dipte('düğmeyle');
	});

	await dene('resim büyüteci: uzun resim paylaşandan doğrudan gelir, tam genişlikte açılıp altına kadar kaydırılır', async () => {
		await zeynep.oku(async () => {
			const c = Object.assign(document.createElement('canvas'), { width: 500, height: 3600 });
			c.getContext('2d').fillRect(0, 0, 250, 3600);
			dosyalariPaylas([new File([await new Promise((r) => c.toBlob(r))], 'uzun.png', { type: 'image/png' })]);
		});
		const resim = taha.sayfa.locator('#mesajlar img.onizleme').last();
		await kosul('önizleme yüklendi', () => resim.evaluate((r) => r.complete && r.naturalWidth > 0));
		await resim.click();
		await taha.olsun('tam genişlikte açıldı', () => !$('buyutec').hidden && $('buyutec').classList.contains('tam') && $('buyutec-kaydir').scrollHeight > 2 * $('buyutec-kaydir').clientHeight);
		await taha.sayfa.mouse.move(640, 360);
		await taha.sayfa.mouse.wheel(0, 4000);
		await taha.olsun('aşağı kaydı', () => $('buyutec-kaydir').scrollTop > 1500);
		await taha.sayfa.keyboard.press('Escape');
		await taha.olsun('kapandı', () => $('buyutec').hidden);
	});

	await dene('kalite ve kayıplara karşı yedek (RED): iki kanalda ve iki yönde yedekli; seçilen kalite hemen uygulanır', async () => {
		for (const k of ucu) {
			const kodekler = await k.oku(() => [...esler.values()].flatMap((es) => [es.mik, es.yayin].map(({ tr }) => tr.sender.getParameters().codecs[0].mimeType)));
			assert.deepEqual(kodekler, Array(4).fill('audio/red'), k.ad);
		}
		const sec = async (kalite) => {
			await zeynep.tikla('#ben-ayarlar');
			await zeynep.sayfa.selectOption('#ayar-kalite', kalite);
			await zeynep.sayfa.keyboard.press('Escape');
		};
		await sec('48');
		await bekle(500);
		const { mik } = await akan(taha, 'zeynep', 4000);
		await sec('96');
		const ozet = `taha ↔ zeynep giden ${mik.giden.toFixed(0)}, gelen ${mik.gelen.toFixed(0)} kbps`;
		assert.ok(Math.abs(mik.giden - 2 * 96) < 30 && Math.abs(mik.gelen - 2 * 48) < 20, `Opus'un iki katı gitmeli: ${ozet}`);
		return ozet;
	});

	await dene('susturunca mikrofon aygıtı bırakılır (telefonda görüşme kipi biter), açınca yeniden alınır; sağırken gelen de susar', async () => {
		await zeynep.oku(() => (window.ilkIz = mikrofon.getAudioTracks()[0]));
		await zeynep.tikla('#ben-mikrofon');
		await zeynep.olsun('mikrofon bırakıldı, kimseye iz gitmiyor', () => !mikrofon && ilkIz.readyState === 'ended' && [...esler.values()].every((es) => !es.mik.tr.sender.track));
		await taha.olsun('zeynep susmuş görünüyor', () => document.querySelector('#ses-kisiler .ses-kisi[data-ad="zeynep"] .durum-ikon svg'));
		assert.equal(await zeynep.sayfa.textContent('#ben-alt'), 'mikrofon kapalı');
		await bekle(500);
		await Promise.all([duymuyor(taha, 'zeynep', 'susturulan'), duyuyor(taha, 'mert'), duyuyor(zeynep, 'taha')]);
		await zeynep.tikla('#ben-mikrofon');
		await zeynep.olsun('mikrofon yeniden alındı', () => mikrofon?.getAudioTracks()[0].readyState === 'live' && [...esler.values()].every((es) => es.mik.tr.sender.track === gidenIz));
		await bekle(700);
		await Promise.all([duyuyor(taha, 'zeynep'), duyuyor(mert, 'zeynep')]);
		await mert.tikla('#ben-sagir');
		await bekle(700);
		assert.ok(await mert.oku(() => [...esler.values()].every((es) => es.mik.oge.muted)));
		await duymuyor(taha, 'mert', 'sağırlaşan');
		await mert.tikla('#ben-sagir');
		await bekle(700);
		assert.ok(await mert.oku(() => ![...esler.values()].some((es) => es.mik.oge.muted)));
		await duyuyor(taha, 'mert');
	});

	await dene('kişi başı ses seviyesi kalıcı', async () => {
		const kaydirici = taha.sayfa.locator('#ses-kisiler .ses-kisi[data-ad="mert"] input.ses-seviye');
		await kaydirici.fill('40');
		assert.deepEqual(await taha.oku(() => [esler.get('mert').mik.oge.volume, localStorage.getItem('ses-seviye-mert')]), [0.4, '40']);
		await kaydirici.fill('100');
	});

	await dene('ad değiştirme: ses kesilmez; teklif eden değişince bağlantı yeniden kurulur, herkes birbirini yine duyar', async () => {
		const adiOlsun = async (yeni) => {
			await mert.tikla('#ad-degistir');
			await mert.sayfa.fill('#pencere-girdi', yeni);
			await mert.tikla('#pencere-tamam');
			await Promise.all(ucu.map((k) => k.olsun(`${yeni} göründü`, (ad) => $('uye-listesi').textContent.includes(ad) && (benimAdim === ad || esler.has(ad)), { arg: yeni })));
		};
		const once = (await oturumlar(taha)).mert;
		await adiOlsun('Mert K.');
		await Promise.all([duyuyor(taha, 'Mert K.'), duyuyor(mert, 'zeynep')]);
		assert.equal((await oturumlar(taha))['Mert K.'], once, 'teklifi yine taha veriyor: bağlantıya dokunulmamalı');
		const sureler = [];
		for (const ad of ['çınar', 'mert']) {
			const bas = Date.now();
			await adiOlsun(ad); // teklifi önce o verir, sonra yine ötekiler
			await Promise.all([baglansin(mert, ['taha', 'zeynep']), baglansin(taha, [ad, 'zeynep']), baglansin(zeynep, ['taha', ad])]);
			sureler.push(((Date.now() - bas) / 1000).toFixed(1));
			await Promise.all([duyuyor(taha, ad), duyuyor(zeynep, ad), duyuyor(mert, 'taha'), duyuyor(mert, 'zeynep')]);
		}
		return `yön değişince ${sureler.join(' ve ')} sn'de yeniden bağlandı`;
	});

	await dene('sorunsuz bağlantıda "Bağlantı zayıf" denmez, kimse kırmızı görünmez', async () => {
		for (let i = 0; i < 8; i++, await bekle(1000)) {
			for (const k of ucu) assert.deepEqual(await k.oku(() => [/zayıf/.test($('ses-baglanti').textContent), document.querySelectorAll('.ses-istatistik.kotu').length]), [false, 0], k.ad);
		}
	});

	await dene('P2P dosya: 24 MB, bağlantı ortada kopsa da kaldığı yerden eksiksiz gelir; iki kişi aynı anda indirir', async () => {
		const BOYUT = 24 * 1024 * 1024;
		for (const k of ucu) await k.oku(() => (window.ozetle = async (veri) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', veri))].join()));
		const { id, ozet } = await zeynep.oku(async (n) => {
			const veri = new Uint8Array(n);
			for (let i = 0; i < n; i += 65536) crypto.getRandomValues(veri.subarray(i, i + 65536));
			dosyalariPaylas([new File([veri], 'buyuk.bin')]);
			return { id: [...paylasimlarim.keys()].at(-1), ozet: await ozetle(veri) };
		}, BOYUT);
		// taha tarayıcının dosya alanına (OPFS) yazar, bağlantısı %30'da koparılır; mert belleğe yazar.
		await taha.oku((id) => {
			localStorage.setItem('dosya-yazici', 'opfs');
			const t = setInterval(() => {
				const a = indirmeler.get(id);
				if (!a?.bag || a.alinan < a.boyut * 0.3) return;
				clearInterval(t);
				window.kopma = a.alinan;
				bagKapat(a.bag, 'deneme: bağlantı koparıldı');
			}, 1);
		}, id);
		await mert.oku(() => localStorage.setItem('dosya-yazici', 'bellek'));
		const bas = Date.now();
		await Promise.all(
			[taha, mert].map(async (k) => {
				await k.sayfa.locator(`.p2p-dosya[data-dosya="${id}"] button`, { hasText: 'İndir' }).click();
				await k.olsun('dosyayı aldı', (id) => alinanlar.has(id), { arg: id, ms: 90000 });
				assert.deepEqual(await k.oku(async (id) => [alinanlar.get(id).dosya.size, await ozetle(await alinanlar.get(id).dosya.arrayBuffer())], id), [BOYUT, ozet], k.ad);
			}),
		);
		const kopma = await taha.oku(() => window.kopma);
		assert.ok(kopma > 0 && kopma < BOYUT, "taha'nın bağlantısı aktarım ortasında koparılmalıydı");
		await Promise.all(ucu.map((k) => k.olsun('aktarım paneli kapandı', () => $('aktarimlar').hidden)));
		return `${((Date.now() - bas) / 1000).toFixed(1)} sn; ${(kopma / 1048576).toFixed(1)} MB'da koparıldı`;
	});

	await dene('ekransız paylaşım: yalnızca ses gider (stereo, mikrofondan ayrı); ekran yeniden seçilmeden gösterilip gizlenir', async () => {
		await paylas(mert, 'Ekransız paylaş');
		await mert.olsun('yakalama sürüyor', () => yayin.ses && yayin.ekransiz && yayin.goruntu?.readyState === 'live');
		await gonderdigi(mert, true, false);
		await Promise.all([taha, zeynep].map((k) => ekransizGorunsun(k, 'mert')));
		await akmaya(taha, 'mert', 'yayin');
		await kosul('kart ses geldikçe ışıyor', async () => (await kart(taha, 'mert')).isik);
		// Sol ve sağ ayrı ulaşır, teklifi kim verirse versin.
		assert.deepEqual([await ikiKulak(mert, taha), await ikiKulak(taha, mert)], [[440, 880], [440, 880]]);
		const o = await akan(mert, 'taha', 3000);
		assert.ok(o.yayin.giden > 48 && o.goruntu.giden === 0, JSON.stringify(o));
		await duyuyor(taha, 'mert', 'paylaşırken mikrofon');
		// Dinleyen kendi için susturur; paylaşan göndermeyi sürdürür.
		const sus = taha.sayfa.locator('#yayinlar .yayin-kart[data-ad="mert"] .yayin-ses button');
		await sus.click();
		assert.equal(await taha.oku(() => esler.get('mert').yayin.oge.muted), true);
		await gonderdigi(mert, true, false);
		await sus.click();
		await kendiKartinda(mert, 'Ekranı göster');
		await Promise.all([taha, zeynep].map((k) => ekraniGorunsun(k, 'mert')));
		await kendiKartinda(mert, 'Ekranı gizle');
		await gonderdigi(mert, true, false);
		await bekle(500);
		const gizli = await akan(taha, 'mert', 1500);
		assert.ok(gizli.goruntu.kare <= 2 && gizli.yayin.enerji > SES_VAR / 2, JSON.stringify(gizli));
		assert.equal(await mert.oku(() => yayin.goruntu.readyState), 'live', 'yakalama sürmeli');
		await kendiKartinda(mert, 'Durdur');
		await paylasimBitsin();
		await gonderdigi(mert, false, false);
		return `paylaşılan ses ${o.yayin.giden.toFixed(0)} kbps`;
	});

	await dene('ekran paylaşımı: izleyene görüntü gider, görüntüyü kapatana gitmez', async () => {
		await paylas(taha, 'Ekranını paylaş');
		await Promise.all([zeynep, mert].map((k) => ekraniGorunsun(k, 'taha')));
		await mert.sayfa.locator('#yayinlar .yayin-kart[data-ad="taha"] button', { hasText: 'Görüntüyü kapat' }).click();
		await taha.olsun("mert'e görüntü gitmiyor", () => esler.get('mert').goruntu.tr.sender.track === null);
		await kosul('yoldaki kareler bitti', async () => (await akan(mert, 'taha', 1500)).goruntu.kare === 0);
		const { goruntu } = await akan(zeynep, 'taha', 1500);
		assert.ok(goruntu.kare > 0, 'zeynep görmeyi sürdürmeli');
		await kendiKartinda(taha, 'Durdur');
		await paylasimBitsin();
		await gonderdigi(taha, false, false);
		assert.equal(await mert.oku(() => esler.get('taha').izliyorum), true, 'bir sonraki paylaşım yine kendiliğinden izlenmeli');
		return `1,5 sn'de ${goruntu.kare} kare`;
	});

	await dene('çık-gir, sayfa yenileme, biten mikrofon: bağlantılar yeniden kurulur, ses döner', async () => {
		const mertDussun = () => taha.olsun('mert düştü', () => !esler.has('mert'));
		await mert.tikla('#ben-kapat');
		await mertDussun();
		assert.deepEqual(await kanaldakiler(taha), ['taha', 'zeynep']);
		assert.equal(await mert.oku(() => mikrofon), null, 'ayrılınca mikrofon bırakılmalı');
		await sesliyeGir(mert);
		await baglansin(mert, ['taha', 'zeynep']);
		await duyuyor(mert, 'taha');
		// Yenilenen sayfa anahtarıyla kendiliğinden girer.
		await mert.sayfa.reload();
		await mert.gorunsun('#uygulama');
		await sesliyeGir(mert);
		await baglansin(mert, ['taha', 'zeynep']);
		await baglansin(taha, ['zeynep', 'mert']);
		await Promise.all([duyuyor(taha, 'mert'), duyuyor(mert, 'zeynep')]);
		// Aygıt çıkarıldı.
		await zeynep.oku(() => {
			const [iz] = mikrofon.getAudioTracks();
			iz.stop();
			iz.dispatchEvent(new Event('ended'));
		});
		await zeynep.olsun('yeni mikrofon alındı', () => mikrofon?.getAudioTracks()[0].readyState === 'live');
		await bekle(800);
		await duyuyor(taha, 'zeynep', 'yeni mikrofon');
	});

	await dene('sunucu yanıt vermezken sayfa öne gelince ölü bağlantı fark edilir; P2P ses sürer, sunucu dönünce bağlanılır', async () => {
		const once = await oturumlar(taha);
		sunucu.surec.kill('SIGSTOP'); // bağlantılar açık kalır: uykudan uyanan telefonun bulduğu gibi
		try {
			await taha.oku(() => document.dispatchEvent(new Event('visibilitychange')));
			await taha.olsun('ölü bağlantı fark edildi', () => !bagliyim, { ms: 12000 });
			await duyuyor(taha, 'zeynep', 'sunucu yanıt vermezken');
		} finally {
			sunucu.surec.kill('SIGCONT');
		}
		await taha.olsun('geri bağlandı', () => bagliyim, { ms: 30000 });
		await kosul('kanalda yine 3 kişi', async () => (await kanaldakiler(zeynep)).length === 3);
		assert.deepEqual(await oturumlar(taha), once, 'bağlantılar baştan kurulmamalı');
		await Promise.all([duyuyor(taha, 'mert'), duyuyor(zeynep, 'taha')]);
	});

	await dene("sunucu yeniden başlarken P2P ses kesilmez, herkes kendiliğinden döner (üretimdeki frenle: 10 sn'de 1)", async () => {
		const once = await oturumlar(taha);
		await sunucu.kapat();
		await taha.olsun('kopuş fark edildi', () => !bagliyim);
		await duyuyor(taha, 'zeynep', 'sunucu kapalıyken');
		await sunucuBaslat({ GIRIS_ARALIK_MS: 10000 });
		const bas = Date.now();
		await Promise.all(ucu.map((k) => k.olsun('geri döndü', () => bagliyim, { ms: 45000 })));
		const sure = (Date.now() - bas) / 1000;
		await kosul('kanalda yine 3 kişi', async () => (await kanaldakiler(taha)).length === 3);
		assert.deepEqual(await oturumlar(taha), once, 'bağlantılar baştan kurulmamalı');
		await Promise.all([duyuyor(zeynep, 'mert'), duyuyor(taha, 'zeynep'), duyuyor(mert, 'taha')]);
		return `üçü ${sure.toFixed(1)} sn'de döndü`;
	});

	await dene('çoğaltılan sekme oturumu devralır; ilk sekmede "Bu sekmede devam et"', async () => {
		const [ikinci] = await Promise.all([zeynep.ctx.waitForEvent('page'), zeynep.oku(() => void window.open(location.href))]); // sessionStorage da kopyalanır
		await zeynep.gorunsun('#burada-devam', 30000);
		assert.match(await zeynep.sayfa.textContent('#giris-durum'), /başka bir sekmede/);
		assert.equal(await zeynep.oku(() => mikrofon), null, 'devredilen sekmede mikrofon kapanmalı');
		await ikinci.close();
		await zeynep.tikla('#burada-devam');
		await zeynep.gorunsun('#uygulama', 30000);
		await sesliyeGir(zeynep);
		await baglansin(zeynep, ['taha', 'mert']);
	});

	await dene('yalnızca TURN ile bağlanılır, kartta turuncu görünür; sunucu (TURN da) yeniden başlayınca kurtarılır', async () => {
		for (const k of ucu) await k.tikla('#ben-kapat');
		const [ayse, bora] = [await kisiAc('ayse', tarayici, { zorlaTurn: true }), await kisiAc('bora', tarayici, { zorlaTurn: true })];
		for (const k of [ayse, bora]) {
			await kapidanGir(k, taha);
			await sesliyeGir(k, 'Müzik');
		}
		await baglansin(ayse, ['bora']);
		assert.equal((await duyuyor(ayse, 'bora')).tip, 'TURN');
		await duyuyor(bora, 'ayse');
		await ayse.olsun('yol turuncu', () => {
			const e = document.querySelector('#ses-kisiler .ses-kisi[data-ad="bora"] .ses-istatistik');
			return /TURN/.test(e.textContent) && getComputedStyle(e).color === 'rgb(245, 151, 59)';
		});
		await sunucu.kapat();
		await sunucuBaslat({ GIRIS_ARALIK_MS: 1000 });
		const bas = Date.now();
		await akmaya(ayse, 'bora', 'mik', 60000);
		const sure = (Date.now() - bas) / 1000;
		assert.equal((await durumu(ayse)).esler.bora.tip, 'TURN');
		await akmaya(bora, 'ayse', 'mik');
		return `yeniden başladıktan ${sure.toFixed(1)} sn sonra ses akıyor`;
	});

	await dene('sayfalarda beklenmedik JavaScript hatası yok', () => {
		for (const k of kisiler) assert.deepEqual(k.hatalar, [], k.ad);
	});
});
