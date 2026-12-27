// Paylaşılan sesten kanaldakilerin sesini çıkarma (web/yanki.js), tarayıcısız: yakalanan ses = müzik + çalınan
// konuşmanın gecikmiş, ölçeklenmiş kopyası. Gerçek tarayıcıda, gerçek WebRTC sesiyle: test/tarayici.js.
//
//   node test/yanki.js
'use strict';

const assert = require('node:assert/strict');
const { calistir } = require('./ortak');
const { konusma, muzik, dalga } = require('./sesler');
const { YankiCikarici, YankiTahminleri, SondaBulucu } = require('../web/yanki.js');

const HIZ = 48000;

// Sesi gecikme(t) örnek (kesirli; pencereli sinc) geciktirip ölçekle.
function yankiYap(ses, gecikme, hiz = HIZ, kazanc = 0.85) {
	const S = 16;
	const cekirdek = new Float64Array(2 * S);
	let tam = 0;
	return ses.map((_, i) => {
		if (i % 32 === 0) {
			const D = gecikme(i / hiz);
			tam = Math.floor(D);
			for (let k = 0; k < 2 * S; k++) {
				const x = k - S + 1 - (D - tam);
				cekirdek[k] = (x ? Math.sin(Math.PI * x) / (Math.PI * x) : 1) * (0.5 + 0.5 * Math.cos((Math.PI * x) / (S + 1))) * kazanc;
			}
		}
		let toplam = 0;
		for (let k = 0; k < 2 * S; k++) toplam += (ses[i - tam - (k - S + 1)] || 0) * cekirdek[k];
		return toplam;
	});
}
const topla = (a, b) => a.map((x, i) => x + b[i]);
const db = (x) => 10 * Math.log10(x);

// Worklet'i ve işçiyi tarayıcıdaki gibi çalıştır: yakalanan [sol, sağ]; her referans (çalınan akış) ayrı yuvada.
function cikar(yakalanan, referanslar, hiz = HIZ) {
	const cikarici = new YankiCikarici(hiz);
	const tahminler = new YankiTahminleri(hiz);
	const cikis = yakalanan.map((x) => new Float32Array(x.length));
	const suzgecler = []; // { sn, yuva, gecikme (null: kaldırıldı) }
	let bekleyen = [];
	for (let i = 0; i + 128 <= cikis[0].length; i += 128) {
		const parca = (x) => x.subarray(i, i + 128);
		for (const s of bekleyen) cikarici.suzgecAyarla(s.yuva, s);
		const paket = cikarici.isle(yakalanan.map(parca), referanslar.map((r) => [parca(r)]), cikis.map(parca));
		bekleyen = paket ? tahminler.paket(paket) : [];
		for (const s of bekleyen) suzgecler.push({ sn: i / hiz, yuva: s.yuva, gecikme: s.w && s.D0 + s.w.length / 2 });
	}
	return { cikis, suzgecler, bekletme: cikarici.bekletme };
}
const bulunan = (sonuc, gecikme, yuva = 0, sn = 0) => {
	const s = sonuc.suzgecler.find((x) => x.yuva === yuva && x.sn > sn && x.gecikme !== null && Math.abs(x.gecikme - gecikme) <= 4);
	assert.ok(s, `gecikme ${gecikme} bulunmalı: ` + JSON.stringify(sonuc.suzgecler));
	return s;
};
// [bas, son) saniyelerinde yankı kaç dB azaldı (kalan = çıkış − müzik).
function azalma({ cikis, bekletme }, m, yanki, bas, son, hiz = HIZ) {
	let [once, kalan] = [0, 0];
	for (let i = Math.round(bas * hiz); i < Math.round(son * hiz); i++) {
		once += 2 * yanki[i - bekletme] ** 2;
		kalan += (cikis[0][i] - m[0][i - bekletme]) ** 2 + (cikis[1][i] - m[1][i - bekletme]) ** 2;
	}
	return db(once / kalan);
}
// Müzik çalarken, 2. saniyeden sonra konuşan biri ([sus, konus) saniyelerinde susar).
function senaryo(saniye, gecikme, { hiz = HIZ, sus = Infinity, konus = Infinity } = {}) {
	const ses = konusma(saniye, { hiz }).map((x, i) => (i < 2 * hiz || (i >= sus * hiz && i < konus * hiz) ? 0 : x));
	const m = muzik(saniye, { hiz });
	const yanki = yankiYap(ses, gecikme, hiz);
	const yakalanan = m.map((x) => topla(x, yanki));
	return { ses, m, yanki, yakalanan, ...cikar(yakalanan, [ses], hiz) };
}
const enAz = (sinir, dB, ne = 'azalma') => assert.ok(dB > sinir, `${ne}: en az ${sinir} dB olmalı, ${dB.toFixed(1)}`);

calistir({
	'müzik çalarken konuşma çıkarılır; kimse konuşmuyorken ses olduğu gibi gider': () => {
		// Gecikme ±0,6 örnek kayar (tarayıcının saat uydurması gibi).
		const s = senaryo(22, (t) => 3517.37 + 0.6 * dalga(1 / 13, t), { sus: 15, konus: 19 });
		const { sn } = bulunan(s, 3517.4);
		assert.ok(sn < 4, `konuşma başladıktan ~1,5 sn sonra bulunmalı: ${sn}`);
		for (const [bas, son] of [[0, 2], [16, 18.5]]) {
			for (let i = bas * HIZ; i < son * HIZ; i++) assert.equal(s.cikis[0][i], s.yakalanan[0][i], 'çıkış = yakalanan');
		}
		const [a, b] = [azalma(s, s.m, s.yanki, 4, 15), azalma(s, s.m, s.yanki, 19.5, 22)];
		enAz(15, a);
		enAz(15, b, 'sessizlikten sonra');
		return `${sn.toFixed(1)}. sn'de bulundu; ${a.toFixed(1)} / ${b.toFixed(1)} dB azaldı`;
	},

	'yakalanan seste yankı yoksa (sayfa başka bir çıkışa çalıyor) ses dokunulmadan gider': () => {
		const m = muzik(10);
		const { cikis, suzgecler } = cikar(m, [konusma(10)]);
		assert.deepEqual(suzgecler, []);
		assert.ok(cikis[0].subarray(0, 9 * HIZ).every((x, i) => x === m[0][i]));
	},

	'müzik yokken yankı çok derin çıkarılır': () => {
		const ses = konusma(8);
		const yanki = yankiYap(ses, () => 2411.6);
		const sessiz = [new Float32Array(ses.length), new Float32Array(ses.length)];
		const a = azalma(cikar([yanki, yanki], [ses]), sessiz, yanki, 3, 8);
		enAz(30, a);
		return `${a.toFixed(1)} dB azaldı`;
	},

	'gecikme sıçrayınca süzgeç yeni yere geçer; arada yankı ikiye katlanmaz': () => {
		const s = senaryo(16, (t) => (t < 9 ? 3517.4 : 4103.4));
		const { sn } = bulunan(s, 4103.4, 0, 9);
		assert.ok(sn < 11.5, `2,5 sn içinde bulunmalı: ${sn}`);
		if (sn > 9.35) enAz(-3, azalma(s, s.m, s.yanki, 9.25, sn), 'arada');
		enAz(15, azalma(s, s.m, s.yanki, sn + 0.5, 16));
		return `${(sn - 9).toFixed(2)} sn'de bulundu`;
	},

	'kısa ve ters gecikmeler (yankı referanstan önce geliyor) de bulunur': () => {
		for (const gecikme of [180.3, -310.6]) {
			const s = senaryo(9, () => gecikme);
			bulunan(s, gecikme);
			enAz(15, azalma(s, s.m, s.yanki, 5, 9), `gecikme ${gecikme}`);
		}
	},

	'aynı anda konuşan iki kişi, her biri kendi gecikmesiyle çıkarılır': () => {
		const sesler = [konusma(12, { perde: 130 }), konusma(12, { perde: 210, hece: 2.9, tohum: 11 })];
		const yanki = topla(yankiYap(sesler[0], () => 3361.2), yankiYap(sesler[1], () => 3489.7));
		const m = muzik(12);
		const s = cikar(m.map((x) => topla(x, yanki)), sesler);
		bulunan(s, 3361.2, 0);
		bulunan(s, 3489.7, 1);
		const a = azalma(s, m, yanki, 5, 12);
		enAz(15, a);
		return `${a.toFixed(1)} dB azaldı`;
	},

	'44,1 kHz ses bağlamında da çalışır': () => {
		const hiz = 44100;
		const s = senaryo(9, () => 2205.5, { hiz });
		bulunan(s, 2205.5);
		enAz(15, azalma(s, s.m, s.yanki, 5, 9, hiz));
	},

	'yakalama gecikmesi: müziğin içindeki tiz, kısık sonda bilinen gecikmeyle bulunur; yoksa sonuç yok': () => {
		const sonda = { frekans: 18500, sure: 0.04, t0: 0.15 };
		const m = muzik(2);
		for (const gecikme of [0.061, 0.237, 0.9, null]) {
			const bulucu = new SondaBulucu(HIZ, sonda);
			let sonuc = null;
			for (let i = 0; !sonuc; i += 128) {
				const blok = m.map((x) => x.slice(i, i + 128).map((y, j) => {
					const u = (i + j) / HIZ - sonda.t0 - gecikme;
					const zarf = gecikme === null ? 0 : Math.max(0, 1 - Math.abs((2 * u) / sonda.sure - 1));
					return y + 0.02 * zarf * dalga(sonda.frekans, u);
				}));
				sonuc = bulucu.blok(blok, i / HIZ);
			}
			if (gecikme === null) assert.equal(sonuc.gecikme, null);
			else assert.ok(Math.abs(sonuc.gecikme - gecikme) <= 0.004, `${gecikme}: ${JSON.stringify(sonuc)}`);
		}
	},
});
