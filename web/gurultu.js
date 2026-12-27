// Mikrofonun yolu (AudioWorklet): gürültü bastırma (RNNoise) → mikrofon seviyesi (kazanç) → konuşma eşiği (kapı).
//
// RNNoise, Xiph'in yapay sinir ağıyla gürültü bastırıcısıdır; WebAssembly derlemesi (rnnoise.wasm) Jitsi'nin rnnoise-wasm
// 0.2.1 paketinden (rnnoise.LICENSE.txt). 48 kHz'de 480 örneklik çerçevelerle çalışır: yol 10 ms gecikme ekler.
//
// Kapı, çerçevenin seviyesi eşiği geçince hemen açılır, 300 ms geçmezse kapanır (kelime sonları kesilmesin).
'use strict';

/* global registerProcessor, AudioWorkletProcessor */
const CERCEVE = 480;
const guc = (ses) => ses.reduce((t, x) => t + x * x, 0) / CERCEVE;
const db = (guc) => Math.round(100 * Math.log10(guc + 1e-12)) / 10;

// Çerçeveyi bastırıp giden'e yazan, konuşma olasılığını (0-1) döndüren işlev. Dosyanın içe aktardığı iki işlev belleği
// büyütür ve bellekte kopyalar; dışa aktardıklarının adları küçültülmüştür: c bellek, d başlatma, f rnnoise_create,
// g malloc, j rnnoise_process_frame.
function rnnoiseKur(wasm) {
	let bellek = null;
	const buyut = (boy) => (bellek.grow(Math.ceil((boy - bellek.buffer.byteLength) / 65536)), 1);
	const kopyala = (hedef, kaynak, boy) => new Uint8Array(bellek.buffer).copyWithin(hedef, kaynak, kaynak + boy);
	const rnn = new WebAssembly.Instance(new WebAssembly.Module(wasm), { a: { a: buyut, b: kopyala } }).exports;
	bellek = rnn.c;
	rnn.d();
	const durum = rnn.f(0);
	const [giris, cikis] = [rnn.g(CERCEVE * 4), rnn.g(CERCEVE * 4)];
	const ornekler = (yer) => new Float32Array(bellek.buffer, yer, CERCEVE); // bellek büyüyünce eskisi geçersizleşir
	return (gelen, giden) => {
		const g = ornekler(giris);
		for (let i = 0; i < CERCEVE; i++) g[i] = gelen[i] * 32768;
		const konusma = rnn.j(durum, cikis, giris);
		const c = ornekler(cikis);
		for (let i = 0; i < CERCEVE; i++) giden[i] = c[i] / 32768;
		return konusma;
	};
}

class Gurultu extends AudioWorkletProcessor {
	constructor({ processorOptions: { wasm, ...ayar } }) {
		super();
		this.ayar = ayar; // { kazanc, esik: dBFS ya da null (kapı yok) }
		this.gelen = new Float32Array(CERCEVE); // dolmakta olan çerçeve
		this.giden = new Float32Array(CERCEVE); // işlenmiş öncekisi: yenisi dolarken çıkar
		this.yer = 0;
		this.kapi = 0; // 0 kapalı, 1 açık
		this.sessizlik = Infinity; // eşiği son geçenden beri çerçeve sayısı
		this.toplam = { n: 0, konusma: 0, giris: 0, rnn: 0 };
		this.bitti = false;
		try {
			this.bastir = rnnoiseKur(wasm);
		} catch (h) {
			this.bastir = (gelen, giden) => (giden.set(gelen), 1);
			this.port.postMessage({ tur: 'hata', metin: String(h.message || h) });
		}
		this.port.onmessage = ({ data }) => {
			if (data.tur === 'ayar') this.ayar = data;
			else this.bitti = true;
		};
	}

	process([[giris]], [[cikis]]) {
		for (let i = 0; i < cikis.length; i++) {
			cikis[i] = this.giden[this.yer];
			this.gelen[this.yer++] = giris ? giris[i] : 0;
			if (this.yer < CERCEVE) continue;
			this.yer = 0;
			this.cerceveIsle();
		}
		return !this.bitti;
	}
	cerceveIsle() {
		const { gelen, giden, toplam } = this;
		const { kazanc, esik } = this.ayar;
		toplam.konusma += this.bastir(gelen, giden);
		const rnn = guc(giden);
		this.sessizlik = db(rnn * kazanc ** 2) >= esik ? 0 : this.sessizlik + 1;
		const acik = esik === null || this.sessizlik <= 30;
		for (let i = 0; i < CERCEVE; i++) {
			this.kapi = Math.max(0, Math.min(1, this.kapi + (acik ? 1 / 96 : -1 / 960))); // 2 ms'de açılır, 20 ms'de kapanır
			giden[i] *= kazanc * this.kapi;
		}
		// Ayarlar penceresine 100 ms'de bir: bastırmadan önceki, sonraki ve kazançtan sonraki seviye.
		toplam.giris += guc(gelen);
		toplam.rnn += rnn;
		if (++toplam.n < 10) return;
		this.port.postMessage({ tur: 'olcum', konusma: Math.round(toplam.konusma * 10) / 100, girisDb: db(toplam.giris / 10), rnnDb: db(toplam.rnn / 10), cikisDb: db((toplam.rnn * kazanc ** 2) / 10), acik });
		this.toplam = { n: 0, konusma: 0, giris: 0, rnn: 0 };
	}
}

registerProcessor('gurultu', Gurultu);
