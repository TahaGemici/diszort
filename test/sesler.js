// Denemelerin yapay sesleri: konuşma ve müzik (Float32Array, −1…1) ve bunları WAV'a yazma.
'use strict';

const fs = require('node:fs');

const HIZ = 48000;
const dalga = (frekans, t) => Math.sin(2 * Math.PI * frekans * t);

function rastgeleYap(tohum) {
	return () => ((tohum = (Math.imul(tohum, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1;
}

// Konuşmaya benzeyen ses: değişen perdede harmonikler, hece ritmi, cümle araları (araliksiz: ikisi de yok).
function konusma(saniye, { hiz = HIZ, perde: taban = 140, hece = 3.7, tohum = 7, araliksiz = false } = {}) {
	const rastgele = rastgeleYap(tohum);
	let faz = 0;
	return Float32Array.from({ length: hiz * saniye }, (_, i) => {
		const t = i / hiz;
		const perde = taban + 45 * dalga(0.37, t) + 20 * dalga(2.3, t);
		faz += (2 * Math.PI * perde) / hiz;
		let x = 0;
		for (let h = 1; h <= 20; h++) {
			const f = h * perde;
			const formant = Math.exp(-(((f - 500) / 300) ** 2)) + 0.6 * Math.exp(-(((f - 1500) / 400) ** 2)) + 0.35 * Math.exp(-(((f - 2600) / 500) ** 2));
			x += (Math.sin(h * faz) / h) * (0.25 + formant);
		}
		const zarf = araliksiz ? 0.6 : Math.max(0, dalga(hece, t)) ** 0.6 * (t % 4 < 3.4 ? 1 : 0.02);
		return x * zarf * 0.35 + rastgele() * 0.01;
	});
}

// Stereo müzik: akorlar (sol ve sağ farklı), bas, davul, zil.
function muzik(saniye, { hiz = HIZ } = {}) {
	const akorlar = [[220, 277.18, 329.63], [196, 246.94, 293.66], [174.61, 220, 261.63], [196, 246.94, 329.63]];
	const rastgele = rastgeleYap(5);
	const [L, R] = [new Float32Array(hiz * saniye), new Float32Array(hiz * saniye)];
	for (let i = 0; i < L.length; i++) {
		const t = i / hiz;
		const akor = akorlar[Math.floor(t / 2) % 4];
		let [l, r] = [0, 0];
		akor.forEach((f, k) => {
			for (let h = 1; h <= 6; h++) {
				const x = Math.sin(2 * Math.PI * f * h * t + k) / (h * h);
				l += x * (k === 0 ? 1 : 0.6);
				r += x * (k === 2 ? 1 : 0.6);
			}
		});
		const vurus = t % 0.5;
		const davul = dalga(60 + 80 * Math.exp(-vurus * 30), vurus) * Math.exp(-vurus * 12);
		const ortak = dalga(akor[0] / 2, t) * 0.12 + davul * 0.35;
		const zil = rastgele() * Math.exp(-((t + 0.25) % 0.5) * 60) * 0.4;
		L[i] = l * 0.08 + ortak + zil * 0.5;
		R[i] = r * 0.08 + ortak - zil * 0.4;
	}
	return [L, R];
}

function wavYaz(dosya, kanallar) {
	const satir = 2 * kanallar.length;
	const boy = kanallar[0].length * satir;
	const v = Buffer.alloc(44 + boy);
	v.write('RIFF', 0);
	v.writeUInt32LE(36 + boy, 4);
	v.write('WAVEfmt ', 8);
	v.writeUInt32LE(16, 16);
	v.writeUInt16LE(1, 20);
	v.writeUInt16LE(kanallar.length, 22);
	v.writeUInt32LE(HIZ, 24);
	v.writeUInt32LE(HIZ * satir, 28);
	v.writeUInt16LE(satir, 32);
	v.writeUInt16LE(16, 34);
	v.write('data', 36);
	v.writeUInt32LE(boy, 40);
	kanallar.forEach((ses, k) => ses.forEach((x, i) => v.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x)) * 32767), 44 + i * satir + 2 * k)));
	fs.writeFileSync(dosya, v);
}

module.exports = { dalga, konusma, muzik, wavYaz };
