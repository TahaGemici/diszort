// Paket kaybında RED'in (yedekli ses) etkisi, gerçek Chromium'la ve sunucusuz: aynı sayfada iki bağlantı, aralarında ses
// paketlerinin on birde birini düşüren bir UDP aracısı. Ölçülen, alıcının kaybın yerine uydurduğu sesin oranı. Kodek
// anlaşması uygulamanınkidir (web/kodek.js); oradaki RED_SIGAN_HIZ bu ölçümlere dayanır.
//
//   node test/kayip.js           (gerekenler: test/package.json)
'use strict';

const assert = require('node:assert/strict');
const dgram = require('node:dgram');
const path = require('node:path');
const { KOK, GECICI, calistir, chromiumAc } = require('./ortak');
const { konusma, muzik, wavYaz } = require('./sesler');

const SURE = 12000; // ölçüm (ms), 3 sn ısınmadan sonra

// A'nın gönderdikleri (Y kapısına gelir) B'ye X'ten, B'ninkiler A'ya Y'den gider. A → B yönündeki ses paketlerinin on birde
// biri düşer: `obek` tanesi art arda (gerçek ağda da çoğu zaman öbek öbek kaybolur). On birde bir, müziğin vuruşuyla (25
// paket) kilitlenmesin diye: onda birde düşenler hep vuruşun aynı yerine gelirdi, sonucu başlangıç anı belirlerdi.
async function araciKur(obek) {
	const ac = () => new Promise((coz) => dgram.createSocket('udp4').bind(0, function () { coz(this); }));
	const [X, Y] = [await ac(), await ac()];
	const sesMi = (m) => m[0] >= 128 && m[0] < 160 && !(m[1] >= 192 && m[1] <= 223); // RTCP ve dolgu (hız yoklaması) değil
	let [A, B, sira] = [null, null, 0];
	Y.on('message', (m, kimden) => {
		A = kimden;
		if (B && !(sesMi(m) && sira++ % (11 * obek) < obek)) X.send(m, B.port, B.address);
	});
	X.on('message', (m, kimden) => {
		B = kimden;
		if (A) Y.send(m, A.port, A.address);
	});
	return { X: X.address().port, Y: Y.address().port, kapat: () => (X.close(), Y.close()) };
}

// kanal: 0 mikrofon, 1 paylaşılan ses (web/kodek.js'teki sırayla); hiz: kbps.
async function olc(tarayici, { kanal, hiz, red, obek = 1 }) {
	const sayfa = await tarayici.newPage({ permissions: ['microphone'] });
	await sayfa.route('http://localhost/', (istek) => istek.fulfill({ contentType: 'text/html', body: '' }));
	await sayfa.goto('http://localhost/');
	await sayfa.addScriptTag({ path: path.join(KOK, 'web/kodek.js') });
	const araci = await araciKur(obek);
	const sonuc = await sayfa.evaluate(
		async ({ kanal, hiz, red, X, Y, SURE }) => {
			Object.assign(window, { ayar: { mikRed: red, yayinRed: red, yayinSes: 0 }, esSayisi: () => 1 });
			const bekle = (ms) => new Promise((r) => setTimeout(r, ms));
			const [A, B] = [new RTCPeerConnection(), new RTCPeerConnection()];
			// Adayların kapısı aracınınkiyle değiştirilir.
			for (const [kimden, kime, kapi] of [[A, B, X], [B, A, Y]]) {
				kimden.onicecandidate = ({ candidate: c }) => {
					const p = c?.candidate.split(' ') || [];
					if (p[2]?.toLowerCase() !== 'udp' || p[7] !== 'host' || !/^[\d.]+$/.test(p[4])) return;
					p[5] = kapi;
					kime.addIceCandidate({ candidate: p.join(' '), sdpMid: c.sdpMid });
				};
			}
			const kodekler = (pc) => {
				const [mik, yayin] = pc.getTransceivers();
				kodekSirasiAyarla({ mik: { tr: mik }, yayin: { tr: yayin }, redKapali: !red });
			};
			const [{ sender }, { sender: oteki }] = [A.addTransceiver('audio'), A.addTransceiver('audio')];
			const gonderen = [sender, oteki][kanal];
			const ses = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: kanal + 1 } });
			await gonderen.replaceTrack(ses.getAudioTracks()[0]);
			kodekler(A);
			await A.setLocalDescription();
			await B.setRemoteDescription(A.localDescription);
			kodekler(B);
			await B.setLocalDescription(yerelAciklama(await B.createAnswer()));
			// Opus'un kendi yedeği (FEC) kapalı: kayıp bildirilince rastgele anlarda devreye girer, RED'in etkisine karışırdı.
			await A.setRemoteDescription(uzakAciklama('answer', B.localDescription.sdp.replaceAll('useinbandfec=1', 'useinbandfec=0'), {}));
			Object.assign(ayar, { kalite: hiz, yayinSes: hiz }); // sonradan: yedek, sığmadığı hızda da denenir
			const [mik, yayin] = A.getTransceivers();
			await bitHiziAyarla({ mik: { tr: mik }, yayin: { tr: yayin }, goruntu: {} });
			const alici = B.getTransceivers()[kanal].receiver;
			const oge = new Audio();
			oge.srcObject = new MediaStream([alici.track]);
			oge.play();
			for (let i = 0; i < 80 && A.connectionState !== 'connected'; i++) await bekle(100);
			await bekle(3000);
			const oku = async () => [...(await alici.getStats()).values()].find((x) => x.type === 'inbound-rtp');
			const once = await oku();
			await bekle(SURE);
			const sonra = await oku();
			const fark = (alan) => sonra[alan] - once[alan];
			return {
				kodek: gonderen.getParameters().codecs[0].mimeType,
				uydurulan: (fark('concealedSamples') - fark('silentConcealedSamples')) / fark('totalSamplesReceived'),
				kbps: Math.round((fark('bytesReceived') * 8) / SURE),
			};
		},
		{ kanal, hiz, red, X: araci.X, Y: araci.Y, SURE },
	);
	araci.kapat();
	await sayfa.close();
	return sonuc;
}

const yuzde = (x) => (x * 100).toFixed(1) + '%';
// Aynı kayıpla düz Opus ve RED.
async function karsilastir(tarayici, secenek, denetle) {
	const [duz, red] = await Promise.all([false, true].map((red) => olc(tarayici, { ...secenek, red })));
	const ozet = `düz Opus: ${yuzde(duz.uydurulan)} uydurma, ${duz.kbps} kbps; RED: ${yuzde(red.uydurulan)}, ${red.kbps} kbps`;
	assert.deepEqual([duz.kodek, red.kodek], ['audio/opus', 'audio/red']);
	for (const [beklenen, dogru] of Object.entries(denetle(duz, red))) assert.ok(dogru, `${beklenen}: ${ozet}`);
	return ozet;
}

const dosyalar = ['konusma.wav', 'muzik.wav'].map((ad) => path.join(GECICI, ad));
wavYaz(dosyalar[0], [konusma(24, { araliksiz: true })]);
wavYaz(dosyalar[1], muzik(24));

calistir(async () => {
	const tarayicilar = await Promise.all(dosyalar.map((ses) => chromiumAc(ses)));
	const [konusan, calan] = tarayicilar;
	// Kopya bir sonraki pakettedir: ikisi birden düşmedikçe hiçbir şey uydurulmaz.
	const tekTek = (duz, red) => ({
		'düz Opus uydurmalı': duz.uydurulan > 0.07,
		'RED uydurmamalı': red.uydurulan < duz.uydurulan / 3,
		'yedek bit hızını artırmalı': red.kbps > duz.kbps * 1.5,
	});
	// Yalnızca üçünden sonuncusunun kopyası gelir.
	const obekli = (duz, red) => ({
		'RED biraz azaltmalı': red.uydurulan < duz.uydurulan * 0.85,
		'RED bu kadar kurtarmamalı': red.uydurulan > duz.uydurulan / 2,
	});
	return {
		'konuşma (96 kbps), tek tek kayıp: RED uydurulan sesi kat kat azaltır': () => karsilastir(konusan, { kanal: 0, hiz: 96 }, tekTek),
		'müzik (192 kbps), tek tek kayıp: RED uydurulan sesi kat kat azaltır': () => karsilastir(calan, { kanal: 1, hiz: 192 }, tekTek),
		'konuşma, üçer üçer kayıp: RED az işe yarar': () => karsilastir(konusan, { kanal: 0, hiz: 96, obek: 3 }, obekli),
		'müzik, üçer üçer kayıp: RED az işe yarar': () => karsilastir(calan, { kanal: 1, hiz: 192, obek: 3 }, obekli),
		// RED paketi 1200 baytı geçemez: 320 kbps'nin 20 ms'lik çerçevesi ~800 bayttır, kopyası sığmaz.
		'müzik (320 kbps), tek tek kayıp: yedek çoğu pakete sığmaz, RED az işe yarar': () =>
			karsilastir(calan, { kanal: 1, hiz: 320 }, (duz, red) => ({
				'hız düşmemeli': Math.min(duz.kbps, red.kbps) > 250,
				'yedek çoğu pakette olmamalı': red.kbps < duz.kbps * 1.2,
				'RED bu kadar kurtarmamalı': red.uydurulan > duz.uydurulan * 0.75,
			})),
	};
});
