// Sahte tarayıcı: gerçek index.html ve betikleri jsdom'da; WebSocket, WebRTC, ses, medya aygıtları ve zaman taklit.
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const { KOK } = require('../ortak');

const SAYFA = fs.readFileSync(path.join(KOK, 'web/index.html'), 'utf8');
const HTML = SAYFA.replace(/<script[^>]*><\/script>/g, '');
const BETIKLER = [...SAYFA.matchAll(/<script src="\/([\w.]+)" defer><\/script>/g)].map(([, ad]) => fs.readFileSync(path.join(KOK, 'web', ad), 'utf8'));

const ANAHTAR = 'f'.repeat(128);
const GRUP = { id: 'g1', ad: 'lise' };
const GRUPLAR = [
	{ ...GRUP, cevrimici: 2 },
	{ id: 'g2', ad: '<b>aile</b>', cevrimici: 0 },
];
const GIRILMIS = { grup: 'g1', 'anahtar-g1': ANAHTAR, ad: 'taha' }; // tarayıcı deposu: 'lise'ye daha önce girilmiş
const KANALLAR = [
	{ id: 'genel', ad: 'genel', tur: 'yazi' },
	{ id: 'muhabbet', ad: 'muhabbet', tur: 'yazi' },
	{ id: 'sesli-sohbet', ad: 'Sesli Sohbet', tur: 'ses', kisiler: [] },
	{ id: 'muzik', ad: 'Müzik', tur: 'ses', kisiler: [] },
];
const ICE = { iceServers: [{ urls: ['stun:1.2.3.4:3478'] }, { urls: ['turn:1.2.3.4:3478?transport=udp'], username: 'u', credential: 'c' }] };

// Karşı tarafın açıklaması: mikrofon, paylaşılan ses, görüntü. RED_ONDE: kayba karşı yedeği (RED) bilen karşınınki.
const satirlar = (...x) => x.map((s) => s + '\r\n').join('');
const sesKanali = (mid) => satirlar('m=audio 9 UDP/TLS/RTP/SAVPF 111', 'a=mid:' + mid, 'a=rtpmap:111 opus/48000/2', 'a=fmtp:111 minptime=10;useinbandfec=1');
const UC_KANALLI = 'v=0\r\n' + sesKanali(0) + sesKanali(1) + satirlar('m=video 9 UDP/TLS/RTP/SAVPF 96', 'a=mid:2', 'a=rtpmap:96 VP8/90000');
const RED_ONDE = UC_KANALLI.replace(/SAVPF 111/g, 'SAVPF 63 111').replace(/a=rtpmap:111/g, satirlar('a=rtpmap:63 red/48000/2', 'a=fmtp:63 111/111') + 'a=rtpmap:111');

// Sunucunun 'hazir' iletisi (sunucu/giris.go). kimler: içeridekiler; beyaz listede de onlar var.
const hazirIletisi = (kimler = ['taha', 'bora'], ek = {}) => ({
	type: 'hazir',
	ad: 'taha',
	grup: GRUP,
	surum: 'v1',
	anahtar: ANAHTAR,
	kanallar: KANALLAR,
	kimler,
	beyazListeAdlari: kimler,
	maxKullanici: 10,
	max: 10,
	sunulanDosyalar: [],
	ice: ICE,
	turnNesli: 'n1',
	girisAralikMs: 100,
	...ek,
});
const mesaj = (id, metin = 'm' + id, ek = {}) => ({ id, ad: 'bora', metin, zaman: saat.simdi - 60000 + id, ...ek });

function denetle(ad, kosul, ek = '') {
	if (!kosul) throw new Error(ad + (ek === '' ? '' : ' — ' + ek));
}

// ---------------------------------------------------------------- sanal saat
//
// Sayfaların zamanı yalnızca deneme bekleyince geçer: bekle(ms), o arada zamanı gelen işleri sırasıyla yürütür. Gerçekte
// beklenmez; sonuç makinenin hızına bağlı değildir.

const saat = { simdi: 0, isler: new Map(), sonNo: 0 };
// Yeni deneme: bir pazartesi, öğleden sonra; önceki denemenin sayfaları durur.
function saatiKur() {
	saat.simdi = new Date(2026, 0, 5, 15).getTime();
	saat.isler.clear();
}
const sozlerYurusun = async () => {
	for (let i = 0; i < 10; i++) await new Promise(setImmediate);
};
async function bekle(ms) {
	const son = saat.simdi + ms;
	await sozlerYurusun();
	for (;;) {
		const [is] = [...saat.isler.values()].filter((x) => x.an <= son).sort((a, b) => a.an - b.an);
		if (!is) break;
		saat.simdi = Math.max(saat.simdi, is.an);
		if (is.aralik) is.an = saat.simdi + is.aralik;
		else saat.isler.delete(is.no);
		is.fn(...is.ek);
		await sozlerYurusun();
	}
	saat.simdi = son;
}
// Bilgisayar uyudu: zaman geçer, işler uyanınca yürür.
const uyusun = (ms) => (saat.simdi += ms);

function zamaniKur(w) {
	const Saat = w.Date;
	w.Date = class extends Saat {
		constructor(...a) {
			super(...(a.length ? a : [saat.simdi]));
		}
		static now() {
			return saat.simdi;
		}
	};
	const ekle = (is) => (saat.isler.set((is.no = ++saat.sonNo), is), is.no);
	w.setTimeout = (fn, ms = 0, ...ek) => ekle({ fn, ek, an: saat.simdi + ms });
	w.setInterval = (fn, ms, ...ek) => ekle({ fn, ek, an: saat.simdi + ms, aralik: ms });
	w.clearTimeout = w.clearInterval = (no) => void saat.isler.delete(no);
}

// ---------------------------------------------------------------- sayfa

// Sayfayı açar. depo, oturumDepo: localStorage, sessionStorage; gruplar: sunucunun listesi (null: ulaşılamıyor);
// sistem: tarayıcının kendini tanıttığı işletim sistemi; kurulu: sayfa uygulama olarak kurulmuş; program: sayfa Windows
// programının penceresinde; ekranYok: tarayıcı ekran paylaşımı sunmuyor; red: RED'i biliyor; rnnoise: rnnoise.wasm
// geliyor (yoksa 404).
function kur({ url = 'https://chat.deneme/', depo = {}, oturumDepo = {}, gruplar = GRUPLAR, dokunmatik = false, sistem = '', firefox = false, kurulu = false, program = false, ekranYok = false, red = false, rnnoise = false } = {}) {
	const { window: w } = new JSDOM(HTML, { url, pretendToBeVisual: true, runScripts: 'dangerously' });
	const d = w.document;
	const tanimla = (nesne, ozellikler) => {
		for (const [ad, value] of Object.entries(ozellikler)) Object.defineProperty(nesne, ad, { configurable: true, value });
	};
	// oc: sahte tarayıcının denemeye açık yüzü (olanlar ve ayarlanabilenler).
	const oc = { gruplar, yenileme: 0, indirilen: [], programa: [] };
	for (const [k, v] of Object.entries(depo)) w.localStorage.setItem(k, v);
	for (const [k, v] of Object.entries(oturumDepo)) w.sessionStorage.setItem(k, v);
	if (firefox) tanimla(w.navigator, { userAgent: 'Mozilla/5.0 (X11; Linux x86_64; rv:153.0) Gecko/20100101 Firefox/153.0' });
	if (sistem) tanimla(w.navigator, { userAgent: `Mozilla/5.0 (${sistem}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36` });
	if (program) w.chrome = { webview: { postMessage: (m) => oc.programa.push(m) } };
	w.matchMedia = (q) => ({ matches: (dokunmatik && /pointer: coarse/.test(q)) || (kurulu && /standalone/.test(q)) });
	w.ResizeObserver = class {
		observe() {}
	};
	zamaniKur(w);
	agiKur(w, oc, rnnoise);
	medyaKur(w, oc, tanimla, ekranYok);
	rtcKur(w, oc, red);
	sesiKur(w, oc);
	// <script> öğesiyle: üst düzey let/const genel kapsamda olur, deneme w.eval('esler') gibi iç duruma bakabilir.
	for (const metin of BETIKLER) {
		const betik = d.createElement('script');
		betik.textContent = metin;
		d.body.append(betik);
	}
	w.sayfayiYenile = () => void oc.yenileme++; // jsdom sayfayı yenileyemez
	return yardimcilar(w, d, oc);
}

// Girişi yapılmış yeni sayfa.
async function girisli(secenek = {}) {
	const s = kur({ depo: GIRILMIS, ...secenek });
	await bekle(40);
	await s.hazir();
	return s;
}

// ---------------------------------------------------------------- taklitler

function agiKur(w, oc, rnnoise) {
	Object.assign(oc, { gonderilen: [], wsler: [], sunucuSustu: false }); // sunucuSustu: bağlantı sessizce ölmüş, yoklama yanıtsız
	w.WebSocket = class {
		static OPEN = 1;
		readyState = 1;
		constructor(url) {
			this.url = url;
			oc.ws = this;
			oc.wsler.push(this);
			w.setTimeout(() => this.onopen?.());
		}
		send(metin) {
			const m = JSON.parse(metin);
			oc.gonderilen.push(m);
			if (m.type === 'ping' && !oc.sunucuSustu) w.setTimeout(() => this.onmessage?.({ data: '{"type":"pong"}' }));
		}
		close() {
			this.readyState = 3;
			this.onclose?.();
		}
	};
	w.fetch = async (adres) => {
		if (adres === '/gruplar') {
			if (!oc.gruplar) throw new TypeError('Failed to fetch');
			return { ok: true, status: 200, json: async () => ({ gruplar: oc.gruplar }) };
		}
		if (!rnnoise) return { ok: false, status: 404 };
		return { ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(16) };
	};
	// jsdom'da blob adresi ve indirme yok.
	let sayac = 0;
	w.URL.createObjectURL = () => 'blob:sahte/' + ++sayac;
	w.URL.revokeObjectURL = () => {};
	const tikla = w.HTMLElement.prototype.click;
	w.HTMLAnchorElement.prototype.click = function () {
		if (this.download) oc.indirilen.push(this.download);
		else tikla.call(this);
	};
}

class Iz extends EventTarget {
	id = 'iz-' + Math.random().toString(36).slice(2);
	enabled = true;
	muted = false;
	readyState = 'live';
	constructor(kind = 'audio', aygit) {
		super();
		Object.assign(this, { kind, aygit });
	}
	stop() {
		this.readyState = 'ended';
	}
	// Aygıt çıkarıldı ya da tarayıcı paylaşımı durdurdu.
	bitir() {
		this.stop();
		this.dispatchEvent(new Event('ended'));
	}
	async applyConstraints(k) {
		this.kisit = k;
	}
	getSettings() {
		return { deviceId: this.aygit, echoCancellation: true, noiseSuppression: true, autoGainControl: false, channelCount: 1, sampleRate: 48000 };
	}
}

function medyaKur(w, oc, tanimla, ekranYok) {
	const Akis = (w.MediaStream = class {
		constructor(izler = []) {
			this.izler = izler;
		}
		getTracks() {
			return this.izler;
		}
		getAudioTracks() {
			return this.izler.filter((i) => i.kind === 'audio');
		}
		getVideoTracks() {
			return this.izler.filter((i) => i.kind === 'video');
		}
	});
	Object.assign(oc, {
		mikrofon: 0, // kaç kez alındı; micKisit, sonIz: son istenen ve alınan
		aygitlar: [], // enumerateDevices
		etiketGizli: false, // izin verilmeden aygıt adları boş gelir
		izinIstegi: 0,
		aygitHata: '', // paylaşılacak ses aygıtı açılırken çıkacak hatanın adı; aygitKisit, aygitIzi: son istenen ve alınan
		gumSirasi: [], // açılanlar sırasıyla; mikAcik: o anda (önceki) mikrofon açık mıydı
		ekranSesiVer: true, // seçilen ekranın sesi de gelir
		ekranSesiYok: false, // Firefox/Safari: ekran sesinin kısıtlarını tanımaz
		ekranReddet: false, // seçim penceresi açılmadan reddeden tarayıcı
		ekranSayisi: 0, // kaç kez seçtirildi; ekranSecenek, ekranIzleri: son istenen ve alınan
	});
	const dinleyiciler = [];
	oc.aygitDegisti = () => dinleyiciler.forEach((fn) => fn());
	const mediaDevices = {
		async getUserMedia({ audio }) {
			if (audio === true) {
				oc.izinIstegi++;
				oc.etiketGizli = false;
				return new Akis([new Iz()]);
			}
			const id = audio.deviceId?.exact;
			const mikMi = !id || id === 'mik-1';
			oc.gumSirasi.push({ tur: mikMi ? 'mik' : 'aygit', mikAcik: oc.sonIz?.readyState === 'live' });
			if (!mikMi && oc.aygitHata) throw Object.assign(new Error('aygıt'), { name: oc.aygitHata });
			const iz = new Iz('audio', id || 'mik-1');
			if (mikMi) Object.assign(oc, { mikrofon: oc.mikrofon + 1, micKisit: audio, sonIz: iz });
			else Object.assign(oc, { aygitKisit: audio, aygitIzi: iz });
			return new Akis([iz]);
		},
		async getDisplayMedia(secenek) {
			oc.ekranSayisi++;
			if (oc.ekranReddet) throw Object.assign(new Error('izin yok'), { name: 'NotAllowedError' });
			oc.ekranSecenek = secenek;
			oc.ekranIzleri = [new Iz('video'), ...(oc.ekranSesiVer ? [new Iz()] : [])];
			return new Akis(oc.ekranIzleri);
		},
		getSupportedConstraints: () => (oc.ekranSesiYok ? {} : { restrictOwnAudio: true, suppressLocalAudioPlayback: true }),
		enumerateDevices: async () => oc.aygitlar.map((a) => (oc.etiketGizli ? { ...a, label: '' } : a)),
		addEventListener: (_, fn) => dinleyiciler.push(fn),
	};
	if (ekranYok) delete mediaDevices.getDisplayMedia;

	oc.ekranKilitleri = [];
	class Kilit extends EventTarget {
		released = false;
		async release() {
			if (this.released) return;
			this.released = true;
			this.dispatchEvent(new Event('release'));
		}
	}
	const wakeLock = {
		async request() {
			const kilit = new Kilit();
			oc.ekranKilitleri.push(kilit);
			return kilit;
		},
	};
	oc.medyaIsleyicileri = {}; // bildirimdeki oynatıcının düğmeleri
	const mediaSession = { metadata: null, playbackState: 'none', setActionHandler: (eylem, fn) => (oc.medyaIsleyicileri[eylem] = fn) };
	w.MediaMetadata = class {
		constructor(o) {
			Object.assign(this, o);
		}
	};
	tanimla(w.navigator, { mediaDevices, wakeLock, mediaSession });

	const caliyor = new WeakSet();
	const oge = w.HTMLMediaElement.prototype;
	Object.defineProperty(oge, 'paused', { get() { return !caliyor.has(this); } }); // prettier-ignore
	oge.load = () => {};
	oge.play = async function () {
		if (caliyor.has(this)) return;
		caliyor.add(this);
		this.dispatchEvent(new w.Event('playing'));
	};
	oge.pause = function () {
		if (caliyor.delete(this)) this.dispatchEvent(new w.Event('pause'));
	};
}

function rtcKur(w, oc, red) {
	Object.assign(oc, {
		pcler: [],
		uzaklar: [], // uygulanan uzak açıklamalar
		adayTuru: 'srflx', // 'relay': bağlantı sunucu (TURN) üzerinden
		// Açık bağlantılar kurulur (ilk saniyelerde ölçülmez).
		async baglansin() {
			for (const pc of oc.pcler.filter((x) => !x.kapandi)) {
				pc.connectionState = 'connected';
				pc.onconnectionstatechange?.();
			}
			await bekle(7000);
		},
		acikPc: () => oc.pcler.filter((x) => !x.kapandi).length,
	});
	w.RTCPeerConnection = class {
		tr = []; // kanallar: mikrofon, paylaşılan ses, görüntü
		veri = []; // veri kanalları
		adaylar = []; // karşıdan gelip uygulananlar
		signalingState = 'stable';
		connectionState = 'new';
		iceConnectionState = 'new';
		localDescription = null;
		remoteDescription = null;
		// Ölçümler: saniyede kayıp paket, uydurulan sesin oranı, alıcı tamponu; ornekDurdu: ses geliyor ama çalınmıyor.
		kayipHizi = 0;
		gizlemeOrani = 0;
		tamponSn = 0.06;
		ornekDurdu = false;
		sayac = { zaman: w.Date.now(), paket: 0, kayip: 3, ornek: 0, uydurulan: 0, tampon: 0, bayt: 0 };
		constructor(ayar) {
			this.ayar = ayar;
			oc.pcler.push(this);
		}
		setConfiguration(ayar) {
			this.ayar = ayar;
		}
		kanalEkle(iz, tur, ek) {
			const tr = {
				mid: null,
				direction: 'sendrecv',
				currentDirection: null,
				kodekler: null, // setCodecPreferences ile verilen
				anlasilan: [], // yanıttan sonra: karşı taraf bizim sıramızı kabul eder
				setCodecPreferences: (k) => (tr.kodekler = k),
				receiver: { track: { kind: tur }, getParameters: () => ({ codecs: tr.anlasilan }), getStats: () => this.getStats('gelen') },
				sender: {
					track: iz,
					getParameters: () => ({ encodings: [{}], codecs: tr.anlasilan }),
					setParameters: async (p) => void (tr.parametreler = p),
					replaceTrack: async (yeni) => void (tr.sender.track = yeni),
					getStats: () => this.getStats('giden'),
				},
				...ek,
			};
			this.tr.push(tr);
		}
		addTransceiver(iz, { direction }) {
			if (!this.tr.length) w.setTimeout(() => this.onnegotiationneeded?.());
			if (typeof iz === 'string') this.kanalEkle(null, iz, { direction });
			else this.kanalEkle(iz, iz.kind, { direction });
		}
		getTransceivers() {
			return this.tr;
		}
		// Veri kanalı (dosya): deneme açar, karşıdan veri getirir.
		createDataChannel(_, secenek) {
			const k = {
				secenek,
				readyState: 'connecting',
				bufferedAmount: 0,
				gonderilen: [],
				send: (x) => k.gonderilen.push(x),
				close() {
					if (k.readyState === 'closed') return;
					k.readyState = 'closed';
					w.setTimeout(() => k.onclose?.());
				},
				ac() {
					k.readyState = 'open';
					k.onopen?.();
				},
				gelsin: (x) => k.onmessage({ data: x.byteLength == null ? JSON.stringify(x) : x }),
			};
			this.veri.push(k);
			return k;
		}
		async createOffer() {
			return { type: 'offer', sdp: UC_KANALLI };
		}
		async createAnswer() {
			this.yanitKodekleri = this.tr.map((t) => t.kodekler?.[0]?.mimeType); // yanıt üretilirkenki sıra
			return { type: 'answer', sdp: UC_KANALLI };
		}
		#uygula(tur) {
			if (tur === 'answer') for (const t of this.tr) t.anlasilan = t.kodekler ? [...t.kodekler] : [];
		}
		async setLocalDescription(a) {
			a ??= this.signalingState === 'have-remote-offer' ? await this.createAnswer() : await this.createOffer();
			this.localDescription = a;
			this.signalingState = a.type === 'offer' ? 'have-local-offer' : 'stable';
			this.#uygula(a.type);
		}
		async setRemoteDescription(a) {
			this.remoteDescription = a;
			oc.uzaklar.push(a);
			this.signalingState = a.type === 'offer' ? 'have-remote-offer' : 'stable';
			this.#uygula(a.type);
			// Tarayıcı gibi: tekliften oluşan kanal yalnızca alır.
			if (a.type === 'offer' && !this.tr.length) [...a.sdp.matchAll(/^m=(\w+)/gm)].forEach(([, tur], i) => this.kanalEkle(null, tur, { mid: String(i), direction: 'recvonly' }));
		}
		async addIceCandidate(aday) {
			this.adaylar.push(aday);
		}
		// Sayaçlar iki bakış arasında geçen süre kadar artar. yon: yalnızca o yönün kaydı.
		async getStats(yon) {
			const s = this.sayac;
			const sn = (w.Date.now() - s.zaman) / 1000;
			const calinan = this.ornekDurdu ? 0 : 48000 * sn;
			s.zaman = w.Date.now();
			s.paket += Math.round(50 * sn);
			s.kayip += Math.round(this.kayipHizi * sn);
			s.ornek += calinan;
			s.uydurulan += 48000 * sn * this.gizlemeOrani;
			s.tampon += calinan * this.tamponSn;
			s.bayt += 12000 * sn;
			const kayitlar = {
				tasima: { type: 'transport', selectedCandidatePairId: 'cift' },
				cift: { type: 'candidate-pair', localCandidateId: 'yerel', remoteCandidateId: 'uzak', currentRoundTripTime: 0.031 },
				yerel: { type: 'local-candidate', candidateType: oc.adayTuru },
				uzak: { type: 'remote-candidate', candidateType: 'srflx' },
				gelen: {
					type: 'inbound-rtp',
					timestamp: s.zaman,
					packetsReceived: s.paket,
					packetsLost: s.kayip,
					bytesReceived: s.bayt,
					totalSamplesReceived: s.ornek,
					concealedSamples: s.uydurulan,
					silentConcealedSamples: 0,
					jitterBufferEmittedCount: s.ornek,
					jitterBufferDelay: s.tampon,
					jitterBufferTargetDelay: s.ornek * 0.05,
				},
				giden: { type: 'outbound-rtp', timestamp: s.zaman, bytesSent: s.bayt, packetsSent: s.paket, remoteId: 'karsi' },
				karsi: { type: 'remote-inbound-rtp', packetsLost: 2 },
			};
			return new Map(yon ? [[yon, kayitlar[yon]]] : Object.entries(kayitlar));
		}
		close() {
			this.signalingState = 'closed';
			this.kapandi = true;
		}
	};
	if (!red) return;
	const kodekler = ['opus', 'red', 'G722', 'PCMU', 'telephone-event'].map((ad) => ({ mimeType: 'audio/' + ad, clockRate: 48000 })); // Chrome'un sırası
	w.RTCRtpReceiver = { getCapabilities: (tur) => ({ codecs: tur === 'audio' ? kodekler : [] }) };
}

function sesiKur(w, oc) {
	Object.assign(oc, {
		workletYok: false, // tarayıcı AudioWorklet sunmuyor
		workletler: [], // AudioWorkletNode'lar: { ad, secenek, giden, koptu }
		isciler: [], // Worker'lar: { adres, gelen, bitti }
		hedefIzleri: [], // createMediaStreamDestination'ların izleri: işlenip gönderilen ses
	});
	const bos = { connect() {}, disconnect() {} };
	w.AudioWorkletNode = class {
		giden = [];
		port = { postMessage: (v) => this.giden.push(v) };
		constructor(_, ad, secenek) {
			Object.assign(this, { ad, secenek });
			oc.workletler.push(this);
		}
		connect() {}
		disconnect() {
			this.koptu = true;
		}
	};
	w.Worker = class {
		gelen = [];
		constructor(adres) {
			this.adres = adres;
			oc.isciler.push(this);
		}
		postMessage(v) {
			this.gelen.push(v);
		}
		terminate() {
			this.bitti = true;
		}
	};
	w.AudioContext = class {
		state = 'running';
		sampleRate = 48000;
		currentTime = 0;
		destination = bos;
		audioWorklet = {
			async addModule(adres) {
				if (oc.workletYok) throw new Error('AudioWorklet yok');
				oc.workletModulu = adres;
			},
		};
		async resume() {}
		createMediaStreamDestination() {
			const iz = new Iz();
			oc.hedefIzleri.push(iz);
			return { stream: new w.MediaStream([iz]), ...bos };
		}
		createMediaStreamSource() {
			return { ...bos };
		}
		createAnalyser() {
			return { fftSize: 1024, getFloatTimeDomainData: (v) => v.fill(0.1) };
		}
		createOscillator() {
			return { frequency: {}, ...bos, start() {}, stop() {} };
		}
		createGain() {
			return {
				gain: { value: 1, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} },
				connect(hedef, _, giris) {
					this.baglanti = { hedef, giris };
				},
				disconnect() {
					this.baglanti = null;
				},
			};
		}
	};
}

// ---------------------------------------------------------------- denemenin elleri

function yardimcilar(w, d, oc) {
	const id = (x) => d.getElementById(x);
	const s = {
		w,
		d,
		oc,
		id,
		hepsi: (secici, kok = d) => [...kok.querySelectorAll(secici)],
		metin: (x) => id(x).textContent,
		gorunur: (x) => !id(x).hidden,
		durum: () => id('durum').textContent, // alttaki bildirim
		yazilar: () => s.hepsi('#mesajlar .metin').map((x) => x.textContent),
		ayarlar: () => JSON.parse(w.localStorage.getItem('ses-ayarlari')),

		// Kullanıcı
		tikla: (x) => id(x).click(),
		dugme: (metin, kok = d) => s.hepsi('button', kok).find((b) => b.textContent.includes(metin)),
		tus: (key, hedef = d, ek = {}) => hedef.dispatchEvent(new w.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...ek })),
		esc: () => s.tus('Escape'),
		sec(x, deger, olay = 'change') {
			id(x).value = deger;
			id(x).dispatchEvent(new w.Event(olay, { bubbles: true }));
		},
		kaydir(kaydirici, deger) {
			kaydirici.value = deger;
			kaydirici.dispatchEvent(new w.Event('input', { bubbles: true }));
		},
		yolla: (form) => id(form).dispatchEvent(new w.Event('submit', { cancelable: true, bubbles: true })),
		// Açılan küçük pencereyi onaylar (yazısını yazıp).
		onayla(yazi) {
			if (yazi != null) id('pencere-girdi').value = yazi;
			s.yolla('pencere-form');
		},
		async kapiyiCal(ad) {
			id('ad').value = ad;
			s.yolla('giris');
			await bekle(40);
		},
		async gonder(metin) {
			id('metin').value = metin;
			s.yolla('yazma');
			await bekle(270); // çift Enter koruması
		},
		async paylas(metin) {
			if (id('yayin-menu').hidden) s.tikla('yayin-ac');
			await bekle(20);
			s.dugme(metin, id('yayin-menu')).click();
			await bekle(40);
		},
		gorunurluk(deger) {
			Object.defineProperty(d, 'visibilityState', { configurable: true, value: deger });
			d.dispatchEvent(new w.Event('visibilitychange'));
		},

		// Sayfanın gönderdikleri: türü, (varsa) kime.
		gidenler: (tur, to) => oc.gonderilen.filter((m) => m.type === tur && (!to || m.to === to)),
		son: (tur, to) => s.gidenler(tur, to).at(-1),
		say: (tur, to) => s.gidenler(tur, to).length,
		tanilar: (olay) => s.gidenler('tani').map((m) => m.veri).filter((v) => v.olay === olay),

		// Sunucudan gelenler
		gelsin: (m) => oc.ws.onmessage({ data: JSON.stringify(m) }),
		async hazir(ek = {}) {
			s.gelsin(hazirIletisi(['taha', 'bora'], ek));
			await bekle(20);
		},
		yazi: (no, metin, { kanal = 'genel', ...ek } = {}) => s.gelsin({ type: 'yazi', kanal, mesaj: mesaj(no, metin, ek) }),
		// #genel'in geçmişi: kanalda duran mesajlardan `once`den eski son 50'si.
		gecmis: (duran, once = 0) => s.gelsin({ type: 'gecmis', kanal: 'genel', once, mesajlar: duran.filter((m) => !once || m.id < once).slice(-50), ilk: duran[0]?.id || 0 }),
		// Bağlantı kopar, sayfa yeniden bağlanır ('hazir' henüz gelmedi).
		async kopsun() {
			const once = oc.wsler.length;
			oc.ws.close();
			for (let i = 0; i < 1000 && oc.wsler.length === once; i++) await bekle(50);
			await bekle(20);
		},

		// Sesli kanal. 'taha' ile 'bora' arasında teklifi taha verir, 'zeynep' ile zeynep.
		es: (ad) => w.eval(`esler.get('${ad}')`),
		kutu: (ad) => d.querySelector(`#ses-kisiler .ses-kisi[data-ad="${ad}"]`),
		istatistik: (ad) => s.kutu(ad).querySelector('.ses-istatistik'),
		sesGirdi: (kisiler, kanal = 'sesli-sohbet', devam = false) => s.gelsin({ type: 'ses-girdi', kanal, kisiler, ice: ICE, devam }),
		async seseGir(kisiler = ['bora'], kanal = 'sesli-sohbet') {
			w.eval(`sesAc('${kanal}')`);
			await bekle(60);
			s.sesGirdi(kisiler, kanal);
			await bekle(40);
		},
		async yanitla(ad, sdp = UC_KANALLI, oturum = s.son('sdp', ad).oturum) {
			s.gelsin({ type: 'sdp', from: ad, sdp: { type: 'answer', sdp }, oturum });
			await bekle(40);
		},
		async teklifEt(ad, sdp = UC_KANALLI, oturum = 'zoturum12345') {
			s.gelsin({ type: 'sdp', from: ad, sdp: { type: 'offer', sdp }, oturum });
			await bekle(60);
		},
		// Sesli Sohbet'tekilerin durumu: { ad: { sessiz, sagir, yayin } }.
		seslidekiler: (kisiler) => s.gelsin({ type: 'kanallar', kanallar: KANALLAR.map((k) => (k.id === 'sesli-sohbet' ? { ...k, kisiler: Object.entries(kisiler).map(([ad, x]) => ({ ad, ...x })) } : k)) }),
	};
	return s;
}

module.exports = { ANAHTAR, GIRILMIS, GRUPLAR, KANALLAR, RED_ONDE, UC_KANALLI, bekle, denetle, girisli, hazirIletisi, kur, mesaj, saat, saatiKur, uyusun };
