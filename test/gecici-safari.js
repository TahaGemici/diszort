// GEÇİCİ: gerçek Safari, sesli kanalda Chrome'la birlikte: giriyor mu, iki yönde ses var mı, hangi hızla, paylaşılan ses stereo mu, dosya…
//   node test/gecici-safari.js [mac|iphone]
'use strict';
const http = require('node:http'), fs = require('node:fs'), path = require('node:path'), { execFileSync } = require('node:child_process');
const { KOK, GECICI, bekle, kosul, dene, calistir, surecAc, chromiumAc, sunucuAc } = require('./ortak');
const { kapiyiCal, gorunsun, sesliyeGir, gelen } = require('./pencere');
const { konusma, wavYaz } = require('./sesler');

const IPHONE = /^iphone/.test(process.argv[2]), IZLE = process.argv[2] === 'iphone-izle', ILK = process.argv[2] === 'iphone-ilk', GORUNTU = /^goruntu/.test(process.argv[2]), BASLANGIC = +(/^goruntu(\d+)$/.exec(process.argv[2])?.[1] || 0);
const yaz = (...a) => console.log('     ', ...a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))));
fs.mkdirSync(path.join(KOK, 'cikti'), { recursive: true });
let no = 0, KROM = 'krom';

// ---- WebDriver
let oturum = '', ornekSayisi = 0;
const calistirOku = (komut, arg, sn = 40) => { try { return execFileSync(komut, arg, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: sn * 1000, maxBuffer: 1 << 28 }); } catch (h) { return String(h.stdout || '') + '\nOLMADI ' + String(h.stderr || h.message).slice(0, 300); } };
const yukYaz = () => calistirOku('uptime', []).trim().replace(/.*averages?: /, 'yük ');
// Her iş parçacığının en derin çağrıları ("sample" çıktısından).
function iplikler(metin) {
	const cikti = []; let ip = null, derin = -1;
	for (const l of metin.split('\n')) {
		if (/^\s*\d+ Thread_/.test(l)) { ip = { ad: l.trim().replace(/\s+/g, ' ').slice(0, 90), yol: [] }; derin = l.search(/\d/); cikti.push(ip); continue; }
		if (!ip) continue;
		const yer = l.search(/\d/);
		if (!/^[\s+!:|]*\d+ /.test(l) || yer <= derin) { if (ip.yol.length) ip = null; continue; }
		derin = yer; ip.yol.push(l.slice(yer).replace(/^\d+ /, '').replace(/\s+\(in ([^)]*)\).*/, ' [$1]').slice(0, 110));
	}
	return cikti;
}
function ornekle(neden, hepsi) {
	if (++ornekSayisi > 4) return;
	const ps = calistirOku('ps', ['-Ao', 'pid,pcpu,etime,args', '-r']).split('\n');
	yaz('ÖRNEK', neden, yukYaz());
	for (const l of ps.slice(1, 9)) yaz('   ', l.trim().replace(/\/.*\//, '').slice(0, 130));
	for (const ad of ['com.apple.WebKit.WebContent', 'com.apple.WebKit.GPU']) for (const l of ps.filter((x) => x.includes(ad) && /CoreSimulator|Simulator/i.test(x)).slice(0, 2)) {
		const pid = l.trim().split(/\s+/)[0], metin = calistirOku('sudo', ['sample', pid, '2', '-mayDie', '-file', '/dev/stdout']);
		const ip = iplikler(metin);
		yaz(ad, pid, `${ip.length} iş parçacığı`, ip.length ? '' : metin.slice(0, 400));
		ip.forEach((x, i) => (i === 0 || hepsi || /WebRTC|signaling|network|worker|Audio|Capture|RTC/i.test(x.ad + x.yol.join())) && yaz('   ', x.ad, '\n            ' + x.yol.slice(i ? -7 : -26).reverse().join('\n            ')));
	}
}
async function iste(yontem, yol, govde) {
	const bas = Date.now(), bekci = false && setTimeout(() => ornekle(`${yontem} ${yol} 15 sn'dir yanıtsız: ${(govde?.script || '').slice(0, 90)}`), 15000);
	const y = await fetch('http://127.0.0.1:4599' + oturum + yol, { method: yontem, signal: AbortSignal.timeout(oturum ? 75000 : 290000), ...(govde && { body: JSON.stringify(govde), headers: { 'content-type': 'application/json' } }) }).then((c) => c.json()).finally(() => { clearTimeout(bekci); if (oturum && Date.now() - bas > 8000) yaz(`yavaş: ${yontem} ${yol} ${Math.round((Date.now() - bas) / 1000)} sn`); });
	if (y.value?.error) throw new Error(`${y.value.error}: ${y.value.message}`);
	return y.value;
}
const js = (script, ...args) => iste('POST', '/execute/sync', { script, args });
// Söz döndüren ifade; hata olursa yazısı gelir.
const soz = (govde, ...args) => iste('POST', '/execute/async', { script: `const bitir = arguments[arguments.length - 1], a = arguments; (async () => { ${govde} })().then(bitir, (h) => bitir('HATA ' + (h && h.name) + ': ' + (h && h.message)));`, args });
const osa = (betik) => { try { return execFileSync('osascript', ['-e', betik], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000 }).trim(); } catch (h) { return 'OLMADI ' + String(h.stderr || h.message).trim().slice(0, 300); } };
const ekran = (ad) => { try { execFileSync('screencapture', ['-x', path.join(KOK, `cikti/safari-${String(++no).padStart(2, '0')}-ekran-${ad}.png`)]); } catch (h) { yaz('ekran yok', h.message); } };
// Safari öne: araya giren pencereler (izin soruları) kapatılır.
async function odakla() {
	for (let i = 0; i < 4; i++) {
		osa('tell application "Safari" to activate');
		await bekle(500);
		if (await js('return document.hasFocus()')) return;
		yaz('öndeki', osa('tell application "System Events" to get name of first process whose frontmost is true'), 'pencereler', osa('tell application "System Events" to get {name, name of windows} of (every process whose (count of windows) > 0)'));
		ekran('odak');
		for (const surec of ['UserNotificationCenter', 'CoreServicesUIAgent', 'SecurityAgent', 'universalAccessAuthWarn']) {
			const dugmeler = osa(`tell application "System Events" to tell process "${surec}" to get name of buttons of window 1`);
			if (/^OLMADI/.test(dugmeler)) continue;
			yaz(surec, dugmeler, osa(`tell application "System Events" to tell process "${surec}" to get value of static texts of window 1`));
			for (const ad of ['Allow', 'OK', 'Continue']) if (dugmeler.split(', ').includes(ad)) { yaz('basıldı', ad, osa(`tell application "System Events" to tell process "${surec}" to click button "${ad}" of window 1`)); break; }
		}
		await bekle(700);
	}
}
async function tikla(css) {
	if (IPHONE) {
		const [x, y] = await js(`const o = document.querySelector(arguments[0]); o.scrollIntoView({ block: 'nearest' }); const r = o.getBoundingClientRect(); return [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)]`, css);
		await iste('POST', '/actions', { actions: [{ type: 'pointer', id: 'parmak', parameters: { pointerType: 'touch' }, actions: [{ type: 'pointerMove', duration: 0, x, y }, { type: 'pointerDown', button: 0 }, { type: 'pause', duration: 80 }, { type: 'pointerUp', button: 0 }] }] });
		return iste('DELETE', '/actions').catch((h) => yaz('bırakılamadı', h.message.slice(0, 120)));
	}
	await odakla();
	const o = await iste('POST', '/element', { using: 'css selector', value: css });
	await iste('POST', `/element/${Object.values(o)[0]}/click`, {});
}
// Tıklayınca sayfaya varan olaylar.
async function izliTikla(css) {
	await js(`if (!window.olaylar) for (const o of ['pointerdown', 'mousedown', 'mouseup', 'click', 'touchend']) addEventListener(o, (e) => olaylar.push(o + '>' + (e.target.id || e.target.className?.baseVal || e.target.tagName) + (e.isTrusted ? '' : '(sahte)')), true); window.olaylar = []; window.odak = document.hasFocus();`);
	await tikla(css);
	await bekle(400);
	return js(`return 'odak ' + odak + '→' + document.hasFocus() + ': ' + olaylar.join(' ')`);
}
async function resim(ad) {
	try { fs.writeFileSync(path.join(KOK, `cikti/safari-${String(++no).padStart(2, '0')}-${ad}.png`), Buffer.from(await iste('GET', '/screenshot'), 'base64')); } catch (h) { yaz('resim yok', h.message.slice(0, 200)); }
}

const SES = path.join(GECICI, 'mik.wav'), SES2 = path.join(GECICI, 'safari.wav');
wavYaz(SES, [konusma(12)]);
wavYaz(SES2, [konusma(12, { perde: 205, hece: 3.1, tohum: 3 })]);

// İki sayfada da: gelen giden iletiler, bağlantı çağrıları, sayfanın durduğu süreler; saat aynı makinenin.
const KAYIT = `if (!window.kayit) { window.kayit = []; const yazi = (...x) => { kayit.push([Date.now(), ...x]); };
	const kisa = (m) => [m.type, m.from || m.to || m.ad || '', (m.oturum || '').slice(0, 4), m.sdp?.type || '', m.devam ? 'devam' : ''].join(' ').trim();
	const g = window.gonder; window.gonder = function (m) { if (/^(sdp|yenile|ses-)/.test(m.type)) yazi('→ ' + kisa(m)); return g.apply(this, arguments); };
	for (const ad of Object.keys(ILETILER)) { if (!/^(sdp|yenile|ses-)/.test(ad)) continue; const e = ILETILER[ad]; ILETILER[ad] = (m) => { yazi('← ' + kisa(m)); return e(m); }; }
	const sar = (P, ad) => { const eski = P[ad]; P[ad] = function (...a) { const t = performance.now(), s = eski.apply(this, a), es = Math.round(performance.now() - t); if (es > 300) yazi(ad + ' sayfayı ' + es + ' ms durdurdu'); if (s?.then) { if (!/play|replace/.test(ad)) yazi(ad + ' başladı'); s.then(() => { const n = Math.round(performance.now() - t); if (n > 300 || !/play|replace/.test(ad)) yazi(ad + ' bitti', n); }, (h) => yazi(ad + ' HATA ' + h.name)); } return s; }; };
	for (const ad of ['createOffer', 'createAnswer', 'setLocalDescription', 'setRemoteDescription', 'close', 'addTransceiver', 'getTransceivers']) sar(RTCPeerConnection.prototype, ad);
	sar(RTCRtpSender.prototype, 'replaceTrack'); sar(HTMLMediaElement.prototype, 'play');
	const so = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'srcObject'); Object.defineProperty(HTMLMediaElement.prototype, 'srcObject', { ...so, set(v) { const t = performance.now(); so.set.call(this, v); const es = Math.round(performance.now() - t); if (es > 300) yazi('srcObject sayfayı ' + es + ' ms durdurdu'); } });
	const RPC = RTCPeerConnection; window.RTCPeerConnection = function (...a) { const t = performance.now(), s = new RPC(...a), es = Math.round(performance.now() - t); yazi('bağlantı kuruluyor', es); s.addEventListener('connectionstatechange', () => yazi('bağlantı: ' + s.connectionState)); return s; }; window.RTCPeerConnection.prototype = RPC.prototype;
	let son = Date.now(); setInterval(() => { const t = Date.now(); if (t - son > 1000) yazi('SAYFA DURMUŞTU', t - son); son = t; }, 100);
	try { const w = new Worker(URL.createObjectURL(new Blob(['let son = Date.now(); setInterval(() => { const t = Date.now(); if (t - son > 1000) postMessage([t, t - son]); son = t; }, 100)']))); w.onmessage = ({ data }) => kayit.push([data[0], 'İŞÇİ İPLİĞİ DE DURMUŞTU', data[1]]); w.onerror = () => yazi('işçi açılamadı'); } catch (h) { yazi('işçi açılamadı ' + h.name); }
}`;

// Günlük kalsın diye iş bitmeden kendisi durur (iptal edilen işin günlüğü saklanmıyor).
setTimeout(() => { yaz('süre bitti'); process.exit(1); }, 13 * 60000).unref();
calistir(async () => {
	const sunucu = await sunucuAc('safari', { gruplar: ['lise'], ortam: { TANI: 1 } }).acildi();
	const wav = http.createServer((g, c) => { c.writeHead(200, { 'access-control-allow-origin': '*' }); c.end(fs.readFileSync(SES2)); }).listen(4701, '127.0.0.1');
	const t = await chromiumAc(SES, { channel: 'chrome' });
	const krom = await (await t.newContext({ permissions: ['microphone'], bypassCSP: true })).newPage();
	krom.on('pageerror', (e) => yaz('krom sayfa hatası', e.message));
	const sinirli = (s, ms, yoksa) => Promise.race([s, bekle(ms).then(() => yoksa)]).catch((h) => [[Date.now(), 'OKUNAMADI ' + h.message.slice(0, 100)]]);
	const kayitYaz = async () => {
		const k = await sinirli(krom.evaluate('window.kayit?.splice(0) || []'), 20000, [[Date.now(), 'SAYFA 20 SN YANIT VERMEDİ']]), s = await sinirli(js(`return window.kayit?.splice(0) || []`), 60000, [[Date.now(), 'SAYFA 60 SN YANIT VERMEDİ']]);
		for (const [t, kim, ...x] of [...k.map(([t, ...x]) => [t, 'krom  ', ...x]), ...s.map(([t, ...x]) => [t, 'safari', ...x])].sort((a, b) => a[0] - b[0]).slice(-160)) console.log('        ', new Date(t).toISOString().slice(11, 23), kim, ...x);
	};
	dene.hatada = async () => { await kayitYaz(); await resim('hata'); return '     ' + JSON.stringify(await durumu().catch((h) => h.message)); };

	const durumu = () => soz(`
		const r = { gizlenen: [...document.querySelectorAll('#giris-ekrani:not([hidden]) > :not([hidden])')].map((e) => e.id), durum: document.querySelector('#ses-baglanti')?.textContent, bildirim: $('durum')?.textContent, mikHatasi, yol: mikYolu?.tur, baglam: baglam?.state, sesAc: !$('ses-ac').hidden, esler: {} };
		for (const [ad, es] of esler) r.esler[ad] = { baglanti: es.pc?.connectionState, teklifci: es.teklifci, oge: { duruyor: es.mik.oge.paused, zaman: es.mik.oge.currentTime }, red: [redAnlasildi(es.mik.tr, 'giden'), redAnlasildi(es.mik.tr, 'gelen')], kalite: es.kalite, giden: es.gidenKbps, pencere: es.mik.pencere.at(-1) };
		return r;`);
	// Safari'nin krom'dan aldığı ve ona gönderdiği.
	const safariStat = (kanal = 'mik') => soz(`
		const es = esler.get(a[1]); const al = async (x) => { const o = {}; for (const r of (await x.getStats()).values()) if (/^(in|out)bound-rtp$/.test(r.type)) Object.assign(o, r); return o; };
		const [g, c] = [await al(es[a[0]].tr.receiver), await al(es[a[0]].tr.sender)];
		const sec = (o, ...k) => Object.fromEntries(k.map((x) => [x, o[x]]));
		return { gelen: sec(g, 'timestamp', 'bytesReceived', 'packetsReceived', 'packetsLost', 'totalAudioEnergy', 'concealedSamples', 'silentConcealedSamples', 'totalSamplesReceived', 'jitterBufferDelay', 'jitterBufferTargetDelay', 'jitterBufferEmittedCount', 'framesDecoded'), giden: sec(c, 'timestamp', 'bytesSent', 'packetsSent', 'framesEncoded') };`, kanal, KROM);
	async function olc(ms = 4000, kanal = 'mik') {
		const oku = async () => [await safariStat(kanal), await gelen(krom, 'safari', kanal)];
		const [s0, k0] = await oku(); await bekle(ms); const [s1, k1] = await oku();
		if (typeof s1 === 'string') return s1;
		const f = (a, b, k) => b[k] - a[k], hiz = (a, b, k) => Math.round((8 * f(a, b, k)) / (b.timestamp - a.timestamp));
		return { "safari'nin aldığı": { kbps: hiz(s0.gelen, s1.gelen, 'bytesReceived'), enerji: +f(s0.gelen, s1.gelen, 'totalAudioEnergy').toFixed(3), kayip: f(s0.gelen, s1.gelen, 'packetsLost'), uydurulan: +(f(s0.gelen, s1.gelen, 'concealedSamples') / f(s0.gelen, s1.gelen, 'totalSamplesReceived')).toFixed(4), tamponMs: Math.round((1000 * f(s0.gelen, s1.gelen, 'jitterBufferDelay')) / f(s0.gelen, s1.gelen, 'jitterBufferEmittedCount')), kare: f(s0.gelen, s1.gelen, 'framesDecoded') }, "krom'un aldığı": { kbps: hiz(k0, k1, 'bytesReceived'), enerji: +f(k0, k1, 'totalAudioEnergy').toFixed(3), kayip: f(k0, k1, 'packetsLost'), uydurulan: +(f(k0, k1, 'concealedSamples') / f(k0, k1, 'totalSamplesReceived')).toFixed(4), tamponMs: Math.round((1000 * f(k0, k1, 'jitterBufferDelay')) / f(k0, k1, 'jitterBufferEmittedCount')), kare: f(k0, k1, 'framesDecoded') } };
	}

	await dene('Safari oturumu açılır', async () => {
		surecAc('safaridriver', ['-p', '4599'], { stdio: 'inherit' });
		const o = await kosul('safaridriver', () => iste('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'safari', ...(IPHONE && { platformName: 'iOS', 'safari:useSimulator': true, ...(process.env.UDID && { 'safari:deviceUDID': process.env.UDID }) }), 'webkit:WebRTC': { DisableInsecureMediaCapture: true, DisableICECandidateFiltering: true } } } }), IPHONE ? 300000 : 60000, 2000);
		oturum = '/session/' + o.sessionId;
		await iste('POST', '/timeouts', { script: 60000, pageLoad: 60000 });
		return JSON.stringify(o.capabilities);
	});

	await dene('sayfa açılır, kapı çalınır, girilir', async () => {
		await krom.goto(sunucu.adres); await kapiyiCal(krom, 'krom'); await sunucu.yanitla('e', 'krom'); await gorunsun(krom, '#uygulama');
		await iste('POST', '/url', { url: sunucu.adres + '/' });
		await kosul('grup listesi', () => js(`return !document.querySelector('#grup-secimi').hidden && !!document.querySelector('#gruplar .grup-satir') && document.querySelector('#tarayici-olmaz').hidden`), 30000);
		await js(`window.hatalar = []; addEventListener('error', (e) => hatalar.push('' + e.message)); addEventListener('unhandledrejection', (e) => hatalar.push('söz: ' + e.reason));`);
		await js(`for (const o of ['pointerdown', 'mousedown', 'mouseup', 'click', 'touchend']) addEventListener(o, (e) => olaylar.push(o + '>' + (e.target.id || e.target.className?.baseVal || e.target.tagName) + (e.isTrusted ? '' : '(sahte)')), true); window.olaylar = [];`);
		yaz(await soz(`
			const d = navigator.mediaDevices, kod = (x) => x.codecs.map((k) => k.mimeType + (k.sdpFmtpLine ? '(' + k.sdpFmtpLine + ')' : ''));
			const kok = await navigator.storage?.getDirectory?.().then(() => true, (h) => '' + h);
			return { ua: navigator.userAgent, vendor: navigator.vendor, guvenli: isSecureContext, md: !!d, ekran: !!d?.getDisplayMedia, kisitlar: Object.keys(d?.getSupportedConstraints() || {}).join(), alici: kod(RTCRtpReceiver.getCapabilities('audio')), gonderen: kod(RTCRtpSender.getCapabilities('audio')), setSinkId: 'setSinkId' in HTMLMediaElement.prototype, worklet: !!window.AudioWorkletNode, opfs: kok, createWritable: !!window.FileSystemFileHandle?.prototype.createWritable, farkliKaydet: !!window.showSaveFilePicker, kilit: !!navigator.wakeLock, hz: new AudioContext().sampleRate, dokunma: navigator.maxTouchPoints };`));
		yaz('tıklama', await izliTikla('#gruplar .grup-satir'));
		if (!(await js(`return !$('giris').hidden`))) { yaz('dokunma varmadı, js ile'); await js(`document.querySelector('#gruplar .grup-satir').click()`); }
		await js(`$('ad').value = 'safari'`);
		yaz('tıklama', await izliTikla('#gir'));
		if (await js(`return !$('ad').disabled && !$('gir').hidden`)) { yaz('dokunma varmadı, js ile'); await js(`$('gir').click()`); }
		await sunucu.yanitla('e', 'safari');
		await kosul('içeride', () => js(`return !document.querySelector('#uygulama').hidden`), 20000);
		await krom.fill('#metin', 'merhaba safari'); await krom.press('#metin', 'Enter');
		await kosul('mesaj geldi', () => js(`return /merhaba safari/.test($('mesajlar').textContent)`));
		await js(`$('metin').value = 'Safari burada'; $('metin').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))`);
		await kosul('mesaj gitti', async () => /Safari burada/.test(await krom.textContent('#mesajlar')));
		await resim('iceride');
	});

	await krom.evaluate(KAYIT);
	await js(KAYIT);
	// Makineyi kim yoruyor; Chrome'un işlemleriyle ses servisi işlemciden pay alıyor mu (durum, öncelik, toplam işlemci süresi).
	surecAc('bash', ['-c', `while :; do echo "      MAKİNE $(date +%T) $(sysctl -n vm.loadavg | cut -d' ' -f2) takas $(sysctl -n vm.swapusage | sed 's/.*used = \\([^ ]*\\).*/\\1/') boş $(memory_pressure 2>/dev/null | tail -1 | grep -oE '[0-9]+%') | $(ps -Ao pcpu,rss,comm -r | sed 1d | head -4 | awk '{n=split($0,a,"/"); printf "%s%% %dM %s; ", $1, $2/1024, a[n]}') | $(ps -Ao pcpu,pri,stat,time,rss,comm | grep -E 'Chrome|coreaudiod' | grep -v grep | awk '{n=split($0,a,"/"); printf "%s%% ö%s %s %s %dM %s; ", $1, $2, $3, $4, $5/1024, a[n]}')"; sleep 7; done`], { stdio: 'inherit' });

	if (IPHONE) {
		const KANAL = `[...document.querySelectorAll('#ses-kanallari .kanal')].find((k) => /Sesli Sohbet/.test(k.textContent))`;
		const CALAN = `const ac = sesBaglami(), m = ac.createChannelMerger(2), h = ac.createMediaStreamDestination(); [440, 880].forEach((f, i) => { const o = new OscillatorNode(ac, { frequency: f }); o.connect(m, 0, i); o.start(); }); m.connect(h);`;
		const say = (x) => typeof x === 'object' && x;
		const sesliMi = (o) => say(o) && Object.values(o).every((y) => y.kbps > 50 && y.enerji > 0.01);
		await dene('iPhone: dokunmayla menü', async () => {
			await js(`olaylar.length = 0`);
			yaz('tıklama', await izliTikla('#menu'), 'açık:', await js(`return $('kanal-panosu').classList.contains('acik')`));
			if (!(await js(`return $('kanal-panosu').classList.contains('acik')`))) await js(`$('menu').click()`);
			await resim('menu');
		});
		if (ILK) {
			// Sesli kanala girerken hangi çağrı ne kadar sürüyor: [başlangıç ms, çağrı, süre ms, eşzamanlı ms ya da hata]
			const OLCER = `window.izler = []; const not = (ad, t, ek) => izler.push([Math.round(t), ad, Math.round(performance.now() - t), ek]);
				const P = RTCPeerConnection.prototype;
				for (const ad of ['createOffer', 'createAnswer', 'setLocalDescription', 'setRemoteDescription']) { const eski = P[ad]; P[ad] = function (...a) { const t = performance.now(), s = eski.apply(this, a), es = Math.round(performance.now() - t); izler.push([Math.round(t), ad + ' başladı']); s.then(() => not(ad, t, es), (h) => not(ad, t, 'HATA ' + h.name + ' ' + h.message)); return s; }; }
				for (const ad of ['addTransceiver', 'close']) { const eski = P[ad]; P[ad] = function (...a) { const t = performance.now(), s = eski.apply(this, a); not(ad, t); return s; }; }
				const TR = RTCRtpTransceiver.prototype, sk = TR.setCodecPreferences; TR.setCodecPreferences = function (...a) { const t = performance.now(), s = sk.apply(this, a); not('setCodecPreferences', t); return s; };
				for (const K of [RTCRtpReceiver, RTCRtpSender]) { const gc = K.getCapabilities; K.getCapabilities = function (...a) { const t = performance.now(), s = gc.apply(this, a); not(K.name + '.getCapabilities ' + a, t); return s; }; }
				const RPC = RTCPeerConnection; window.RTCPeerConnection = function (...a) { const t = performance.now(), s = new RPC(...a); not('new RTCPeerConnection', t); for (const o of ['connectionstatechange', 'icegatheringstatechange', 'signalingstatechange']) s.addEventListener(o, () => izler.push([Math.round(performance.now()), s.connectionState + ' / ' + s.iceGatheringState + ' / ' + s.signalingState])); return s; }; window.RTCPeerConnection.prototype = P;
				const g = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); navigator.mediaDevices.getUserMedia = async (...a) => { const t = performance.now(); try { return await g(...a); } finally { not('getUserMedia', t); } };
				let son = performance.now(); setInterval(() => { const t = performance.now(); if (t - son > 400) izler.push([Math.round(son), 'SAYFA DURDU', Math.round(t - son)]); son = t; }, 50);`;
			const bellek = () => calistirOku('sysctl', ['-n', 'vm.swapusage']).trim();
			const gir = async (baslik) => {
				await js(`izler.length = 0; izler.push([Math.round(performance.now()), 'kanala basıldı']); ${KANAL}.click()`);
				const bas = Date.now(); let bagli = false;
				while (!bagli && Date.now() - bas < 120000) { await bekle(700); bagli = await js(`return esler.get('krom')?.pc?.connectionState === 'connected'`); }
				yaz(baslik, bagli ? `bağlandı ${((Date.now() - bas) / 1000).toFixed(1)} sn` : 'BAĞLANMADI', yukYaz(), bellek());
				for (const x of await js(`return izler`)) yaz('   ', x);
				return bagli;
			};
			// Makineyi kim yoruyor: 4 saniyede bir en çok işlemci ve bellek kullananlar.
			surecAc('bash', ['-c', `while :; do echo "      MAKİNE $(date +%T) $(sysctl -n vm.loadavg | cut -d' ' -f2) takas $(sysctl -n vm.swapusage | sed 's/.*used = \\([^ ]*\\).*/\\1/') boş $(memory_pressure 2>/dev/null | tail -1 | grep -oE '[0-9]+%') | $(ps -Ao pcpu,rss,comm -r | sed 1d | head -6 | awk '{n=split($0,a,"/"); printf "%s%% %dM %s; ", $1, $2/1024, a[n]}') | bellek: $(ps -Ao rss,comm -m | sed 1d | head -5 | awk '{n=split($0,a,"/"); printf "%dM %s; ", $1/1024, a[n]}')"; sleep 4; done`], { stdio: 'inherit' });
			await dene('iPhone: ilk ve sonraki bağlantılar', async () => {
				await sesliyeGir(krom);
				await bekle(6000);
				await js(OLCER);
				await gir('1. giriş');
				await bekle(5000);
				yaz('ses', await olc(4000));
				await js(`sesKapat()`); await bekle(3000);
				await gir('2. giriş');
				await js(`sesKapat()`); await bekle(1500);
				await iste('POST', '/url', { url: sunucu.adres + '/' });
				await kosul('içeride', () => js(`return !document.querySelector('#uygulama').hidden`).catch(() => false), 40000, 700);
				await js(OLCER);
				await gir('sayfa yenilenince');
				yaz('ses', await olc(4000));
			});
			await iste('DELETE', '').catch(() => {});
			return void wav.close();
		}
		await dene('iPhone: sesli kanal, iki yönde ses', async () => {
			await sesliyeGir(krom);
			await bekle(1500);
			await js(`${KANAL}.click()`);
			const girildi = Date.now();
			for (let i = 0; i < 70; i++) {
				const x = await durumu();
				if (x.esler?.krom?.baglanti === 'connected') { yaz(`bağlandı ${((Date.now() - girildi) / 1000).toFixed(1)} sn`, yukYaz()); break; }
				if (i % 10 === 9) yaz('bekliyor', { kanal: await js(`return JSON.stringify([sesKanal, !!sesGirisi, mikHatasi, $('durum').textContent])`), x });
				if (i === 69) throw new Error('bağlanamadı');
				await bekle(1000);
			}
			await bekle(5000);
			await resim('seste');
			yaz('durum', await durumu());
			const o = await olc(5000);
			yaz('ses', o, 'mikrofon', await js(`return JSON.stringify([mikrofon?.getAudioTracks()[0].label, gidenIz?.readyState, mikYolu?.tur])`));
			if (!sesliMi(o)) throw new Error('iki yönde ses yok');
		});
		if (false) {
			const yuk = () => { try { return execFileSync('uptime', { encoding: 'utf8' }).trim().replace(/.*averages?: /, 'yük '); } catch { return ''; } };
			await dene('iPhone: izlerken sayfa donuyor mu', async () => {
				await js(`window.nabiz = { son: performance.now(), bosluk: [] }; setInterval(() => { const t = performance.now(); if (t - nabiz.son > 1500) nabiz.bosluk.push([Math.round(nabiz.son), Math.round(t - nabiz.son)]); nabiz.son = t; }, 100)`);
				yaz('düzey kilidi', await js(`const o = esler.get('krom').mik.oge; return JSON.stringify([o.matches(':volume-locked'), [...document.querySelectorAll('.ses-seviye')].map((k) => k.hidden)])`));
				await js(`esler.get('krom').mik.oge.volume = 0.3`);
				await bekle(5000);
				yaz('düzey 0.3 istendikten sonra', await js(`return esler.get('krom').mik.oge.volume`));
				yaz('paylaşımdan önce', await js(`return JSON.stringify([performance.now(), nabiz.bosluk])`), yuk());
				await krom.evaluate(new Function(CALAN + `
					const tuval = document.createElement('canvas'); tuval.width = 1280; tuval.height = 720; const c = tuval.getContext('2d'); let n = 0; setInterval(() => { c.fillStyle = 'hsl(' + (n += 7) + ' 80% 50%)'; c.fillRect(0, 0, 1280, 720); }, 50);
					const akis = tuval.captureStream(20); akis.addTrack(h.stream.getAudioTracks()[0]); navigator.mediaDevices.getDisplayMedia = async () => akis; yayinBaslat(false);`));
				for (let i = 0; i < 12; i++) {
					await bekle(2500);
					const bas = Date.now();
					const x = await soz(`const es = esler.get('krom'), s = await es.pc.getStats(), g = [...s.values()].find((x) => x.type === 'inbound-rtp' && x.kind === 'video') || {}; const v = document.querySelector('#yayinlar video');
						return { t: Math.round(performance.now()), bosluk: nabiz.bosluk, durum: es.pc.connectionState, video: v && [v.videoWidth, v.paused, v.currentTime], akis: !!es.goruntu?.oge?.srcObject, cozulen: g.framesDecoded, gelen: g.framesReceived, dusen: g.framesDropped, sure: g.totalDecodeTime, yapan: g.decoderImplementation, kodek: s.get(g.codecId)?.mimeType };`).catch((h) => h.message.slice(0, 200));
					yaz(`${i}`, x, `yanıt ${Date.now() - bas} ms`, yuk());
				}
				await resim('izliyor');
				await krom.evaluate(() => yayinDurdur());
			});
			for (const l of fs.readFileSync(path.join(sunucu.klasor, 'tani.log'), 'utf8').split('\n').filter((l) => /"olay"/.test(l)).slice(0, 40)) yaz('tanı', l.slice(0, 260));
			await iste('DELETE', '').catch(() => {});
			return void wav.close();
		}
		await kayitYaz();
		await dene('iPhone: kalite 48 kbps olunca giden düşer', async () => {
			await js(`$('ayar-kalite').value = '48'; $('ayar-kalite').dispatchEvent(new Event('change'))`);
			await bekle(3000);
			yaz('48 kbps', await olc(4000));
			await js(`$('ayar-kalite').value = '96'; $('ayar-kalite').dispatchEvent(new Event('change'))`);
		});
		await dene("iPhone: Chrome'un ekranı ve stereo sesi", async () => {
			await krom.evaluate(new Function(CALAN + `
				const tuval = document.createElement('canvas'); tuval.width = 1280; tuval.height = 720; const c = tuval.getContext('2d'); let n = 0; setInterval(() => { c.fillStyle = 'hsl(' + (n += 7) + ' 80% 50%)'; c.fillRect(0, 0, 1280, 720); }, 50);
				const akis = tuval.captureStream(20); akis.addTrack(h.stream.getAudioTracks()[0]); navigator.mediaDevices.getDisplayMedia = async () => akis; yayinBaslat(false);`));
			await bekle(7000);
			await js(`$('kanal-panosu').classList.contains('acik') && $('menu').click()`);
			await bekle(500);
			await resim('izliyor');
			yaz('video', await js(`return JSON.stringify([...document.querySelectorAll('#yayinlar video')].map((v) => ({ en: v.videoWidth, duruyor: v.paused, zaman: v.currentTime, icinde: v.playsInline })))`));
			yaz('ses', await olc(3000, 'yayin'));
			yaz('kulaklar [Hz]', await soz(`const ac = sesBaglami(), b = ac.createChannelSplitter(2); ac.createMediaStreamSource(esler.get('krom').yayin.oge.srcObject).connect(b); const k = [0, 1].map((i) => { const x = new AnalyserNode(ac, { fftSize: 8192 }); b.connect(x, i); return x; }); await bekle(900); return k.map((x) => { const d = new Float32Array(x.frequencyBinCount); x.getFloatFrequencyData(d); let e = 0; d.forEach((v, i) => v > d[e] && (e = i)); return Math.round((e * ac.sampleRate) / 8192); });`));
			await krom.evaluate(() => yayinDurdur());
		});
		await kayitYaz();
		await dene('iPhone: susturma, ses düzeyi, hoparlör', async () => {
			yaz(execFileSync('uptime', { encoding: 'utf8' }).trim().replace(/.*averages?: /, 'yük '), 'kilit', await js(`return JSON.stringify([esler.get('krom').mik.oge.matches(':volume-locked'), [...document.querySelectorAll('.ses-seviye')].map((k) => k.hidden)])`));
			await js(`if (!ayar.mikKapali) mikDegistir()`);
			await bekle(2000);
			yaz('susturulmuş', await olc(2500));
			await js(`if (ayar.mikKapali) mikDegistir()`);
			await bekle(3500);
			yaz('yeniden açık', await olc(3000));
			yaz(await js(`const { oge } = esler.get('krom').mik; oge.volume = 0.3; const r = oge.volume; oge.volume = 1; return 'düzey istenen 0.3, olan ' + r`));
			yaz('çıkışlar', await soz(`await aygitlariDoldur(); return [$('ayar-cikis').disabled, $('ayar-cikis').closest('[hidden]')?.id, ...[...$('ayar-cikis').options].map((o) => o.textContent)];`));
		});
		await kayitYaz();
		await dene('iPhone: sunucu güncellenince yenilenir, sese döner', async () => {
			yaz('önceki hatalar', await js(`return JSON.stringify(window.hatalar)`));
			await js(`window.eskiSayfa = 1; yenilenecek = true; yenilemeyeBak()`);
			await bekle(3000);
			await kosul('yenilendi, içeride', () => js(`return !window.eskiSayfa && !document.querySelector('#uygulama').hidden`).catch(() => false), 40000, 700);
			await js(`window.hatalar = []; addEventListener('error', (e) => hatalar.push('' + e.message)); addEventListener('unhandledrejection', (e) => hatalar.push('söz: ' + e.reason));`);
			await js(KAYIT);
			const donus = Date.now();
			await kosul('sese döndü', async () => (await durumu()).esler?.krom?.baglanti === 'connected', 150000, 700);
			yaz(`sese döndü ${((Date.now() - donus) / 1000).toFixed(1)} sn`);
			await bekle(6000);
			await resim('yenilenince');
			yaz('dokunmadan', await durumu());
			const o = await olc(4000);
			yaz(o);
			if (!sesliMi(o)) throw new Error('iki yönde ses yok');
		});
		await kayitYaz();
		await dene('iPhone: teklifi Chrome verince ses', async () => {
			krom.setDefaultTimeout(90000); await krom.click('#ad-degistir'); await krom.fill('#pencere-girdi', 'zkrom'); await krom.click('#pencere-tamam');
			KROM = 'zkrom';
			await kosul('yeniden bağlandı', () => js(`const es = esler.get('zkrom'); return es?.pc?.connectionState === 'connected' && !es.teklifci`), 40000, 700);
			await bekle(5000);
			const o = await olc(4000);
			yaz(o, await js(`const es = esler.get('zkrom'); return JSON.stringify({ tur: es.pc.localDescription.type, red: [redAnlasildi(es.mik.tr, 'giden'), redAnlasildi(es.mik.tr, 'gelen')] })`));
			if (!sesliMi(o)) throw new Error('iki yönde ses yok');
		});
		await kayitYaz();
		await dene('iPhone: dosya alanına yazılan geri okunur', async () => {
			for (const [mb, kez] of [[6, 12], [150, 2]]) yaz(`${mb} MB`, await soz(`
				const [MB, KEZ] = [a[0], a[1]], sonuc = []; const blok = new Uint8Array(1 << 20).fill(7);
				for (let k = 0; k < KEZ; k++) {
					const bas = performance.now(); const y = await opfsYazici(MB << 20);
					for (let i = 0; i < MB; i++) { blok[0] = i; await y.yaz(blok.slice()); }
					const dosya = await y.bitir(); const yazildi = performance.now();
					const oku = async (b) => { let n = 0, yanlis = 0; for (let i = 0; i < b.size; i += 1 << 24) { const v = new Uint8Array(await b.slice(i, i + (1 << 24)).arrayBuffer()); n += v.length; for (let j = 0; j < v.length; j += 1 << 20) if (v[j] !== (((i + j) >> 20) & 255)) yanlis++; } return n === MB << 20 && !yanlis ? 'tamam' : 'bozuk ' + n + ' ' + yanlis; };
					const blob = new Blob([dosya], { type: 'application/octet-stream' });
					let r = await oku(blob).catch((h) => h.name);
					if (r !== 'tamam') { await bekle(500); r += ', sonra ' + (await oku(blob).catch((h) => h.name)); }
					sonuc.push(r + ' ' + Math.round(yazildi - bas) + '+' + Math.round(performance.now() - yazildi) + ' ms');
				}
				return sonuc;`, mb, kez).catch((h) => 'HATA ' + h.message.slice(0, 300)));
		});
		await dene('iPhone: hata yok', async () => {
			yaz('hatalar', await js(`return JSON.stringify(window.hatalar || 'sayfa yenilendi')`));
			const tani = fs.readFileSync(path.join(sunucu.klasor, 'tani.log'), 'utf8').split('\n').filter((l) => /safari: /.test(l));
			for (const l of tani.filter((l) => /"olay"/.test(l)).slice(0, 40)) yaz('tanı', l.slice(20, 420));
			yaz('son tanı', tani.filter((l) => !/"olay"/.test(l)).at(-1)?.slice(0, 2500));
		});
		await iste('DELETE', '').catch(() => {});
		return void wav.close();
	}

	if (BASLANGIC) {
		const ARTIR = `const eski = window.uzakAciklama; window.uzakAciklama = (...a) => { const y = eski(...a); return { ...y, sdp: y.sdp.replace(/^a=rtpmap:(\\d+) (?:AV1|H26[45]|VP[89])\\/90000\\r\\n/gm, '$&a=fmtp:$1 x-google-start-bitrate=${BASLANGIC}\\r\\n') }; };`;
		await js(ARTIR); await krom.evaluate(ARTIR);
	}
	await dene('sesli kanal: bağlanır, iki yönde ses', async () => {
		await sesliyeGir(krom);
		await bekle(1000);
		if (IPHONE) yaz('tıklama', await izliTikla('#menu'));
		if (IPHONE && (await js(`return !$('kanal-panosu').classList.contains('acik')`))) await js(`$('menu').click()`);
		await bekle(600);
		await js(`[...document.querySelectorAll('#ses-kanallari .kanal')].find((k) => /Sesli Sohbet/.test(k.textContent)).id = 'deneme-kanal'`);
		yaz('tıklama', await izliTikla('#deneme-kanal').catch((h) => h.message));
		await bekle(1500);
		if (await js(`return !sesKanal && !sesGirisi`)) { yaz('dokunma varmadı, js ile'); await js(`document.querySelector('#deneme-kanal').click()`); }
		await kosul('bağlandı', async () => (await durumu()).esler?.krom?.baglanti === 'connected', 30000, 500);
		await bekle(7000);
		await resim('seste');
		yaz('durum', await durumu());
		yaz('kendi mikrofonuyla', await olc());
		yaz('mikrofon izi', await js(`return JSON.stringify([mikrofon?.getAudioTracks()[0].label, mikrofon?.getAudioTracks()[0].getSettings(), gidenIz?.readyState, mikYolu?.olcum])`));
	});

	if (GORUNTU) {
		// Gönderenin istatistiği: boyut, kare, hız, sınırlayan, kodek.
		const GONDEREN = `
			const es = esler.get(KIM), r = {}; const s = await es.pc.getStats(); const o = [...s.values()].filter((x) => x.type === 'outbound-rtp' && x.kind === 'video').sort((a, b) => (b.framesEncoded || 0) - (a.framesEncoded || 0))[0]; if (!o) return 'gönderen yok';
			const k = s.get(o.codecId), c = [...s.values()].find((x) => x.type === 'candidate-pair' && x.nominated);
			return { t: o.timestamp, bayt: o.bytesSent, kare: o.framesEncoded, sure: o.totalEncodeTime, qp: o.qpSum, en: o.frameWidth, boy: o.frameHeight, sinir: o.qualityLimitationReason, sureler: o.qualityLimitationDurations, hedef: Math.round((o.targetBitrate || 0) / 1000), bos: Math.round((c?.availableOutgoingBitrate || 0) / 1000), kodek: k && k.mimeType + ' ' + (k.sdpFmtpLine || ''), yapan: o.encoderImplementation, degisim: o.qualityLimitationResolutionChanges };`;
		async function izle(ad, oku, sure) {
			let once = await oku();
			for (let i = 0; i < sure; i++) {
				await bekle(3000);
				const x = await oku();
				if (typeof x === 'string' || typeof once === 'string') { yaz(ad, x); once = x; continue; }
				const sn = (x.t - once.t) / 1000, kare = x.kare - once.kare;
				yaz(`${ad} ${(3 * (i + 1)).toString().padStart(2)}. sn: ${x.en}×${x.boy} ${(kare / sn).toFixed(0)} kare/sn, ${Math.round((8 * (x.bayt - once.bayt)) / 1000 / sn)} kbps (hedef ${x.hedef}, boş ${x.bos}), sınır ${x.sinir}, kare başına ${((1000 * (x.sure - once.sure)) / kare).toFixed(1)} ms, qp ${((x.qp - once.qp) / kare).toFixed(0)}`);
				once = x;
			}
			yaz(ad, 'son', once);
		}
		const safariden = () => soz(GONDEREN.replace('KIM', "'krom'")), kromdan = () => krom.evaluate(`(async () => { ${GONDEREN.replace('KIM', "'safari'")} })()`);
		await dene('Safari → Chrome, 1920×1080', async () => {
			yaz('anlaşılan', await js(`return (esler.get('krom').pc.remoteDescription.sdp.match(/x-google-start-bitrate=\\d+/g) || []).join()`), 'önce', await soz(`return [...(await esler.get('krom').pc.getStats()).values()].filter((x) => x.type === 'candidate-pair' && x.nominated).map((x) => Math.round(x.availableOutgoingBitrate / 1000));`));
			yaz('tıklama', await izliTikla('#yayin-ac'));
			yaz('tıklama', await izliTikla('#yayin-menu button'));
			await kosul('paylaşılıyor', () => js(`return !!yayin.goruntu`), 15000);
			yaz('iz', await js(`return JSON.stringify([yayin.goruntu.getSettings(), yayin.goruntu.contentHint, esler.get('krom').goruntu.tr.sender.getParameters()])`));
			await izle('motion', safariden, 11);
			yaz('kromda', await krom.evaluate(() => [...document.querySelectorAll('#yayinlar video')].map((v) => [v.videoWidth, v.videoHeight])));
			await js(`yayinDurdur()`);
		});
		await bekle(2000);
		await dene('Chrome → Safari, 1920×1080', async () => {
			await krom.evaluate(() => {
				const tuval = document.createElement('canvas'); tuval.width = 1920; tuval.height = 1080; const c = tuval.getContext('2d'); let n = 0; const bas = performance.now();
				setInterval(() => {
					n++; c.fillStyle = '#c0c0c0'; c.fillRect(0, 0, 1920, 1080); c.fillStyle = '#fff'; c.font = '60px Courier'; c.fillText((performance.now() - bas).toFixed(0), 100, 160); c.fillText(String(n).padStart(6, '0'), 100, 250);
					c.beginPath(); c.moveTo(1540, 320); c.arc(1540, 320, 170, 0, 2 * Math.PI); c.fill(); c.fillStyle = '#888'; c.beginPath(); c.moveTo(1540, 320); c.arc(1540, 320, 170, -Math.PI / 2, -Math.PI / 2 + (2 * Math.PI * (n % 30)) / 30); c.fill();
					['#fff', '#ff0', '#0ff', '#080', '#f0f', '#f00', '#00f'].forEach((r, i) => { c.fillStyle = r; c.fillRect(60 + 70 * i, 720, 70, 70); }); c.fillStyle = '#fff'; c.fillRect(0, (n * 4) % 1080, 1920, 4);
				}, 33);
				const akis = tuval.captureStream(30); navigator.mediaDevices.getDisplayMedia = async () => akis; yayinBaslat(false);
			});
			await bekle(1500);
			await izle('motion', kromdan, 11);
			yaz("safari'de", await js(`return JSON.stringify([...document.querySelectorAll('#yayinlar video')].map((v) => [v.videoWidth, v.videoHeight]))`));
			await krom.evaluate(() => yayinDurdur());
		});
		for (const l of fs.readFileSync(path.join(sunucu.klasor, 'tani.log'), 'utf8').split('\n').filter((l) => /"olay"/.test(l)).slice(0, 40)) yaz('tanı', l.slice(0, 300));
		await iste('DELETE', '');
		return void wav.close();
	}

	await dene("Safari'de konuşulunca Chrome duyar", async () => {
		yaz(await soz(`
			const ac = sesBaglami(); const v = await ac.decodeAudioData(await (await fetch('http://127.0.0.1:4701/s.wav')).arrayBuffer());
			navigator.mediaDevices.getUserMedia = async () => { const k = ac.createBufferSource(), h = ac.createMediaStreamDestination(); k.buffer = v; k.loop = true; k.connect(h); k.start(); return h.stream; };
			await mikrofonuYenile(); await bekle(1500);
			return { yol: mikYolu?.tur, olcum: mikYolu?.olcum, baglam: ac.state };`));
		yaz('96 kbps', await olc());
		await js(`$('ayar-kalite').value = '48'; $('ayar-kalite').dispatchEvent(new Event('change'))`);
		await bekle(2500);
		yaz('48 kbps', await olc());
		await js(`$('ayar-kalite').value = '96'; $('ayar-kalite').dispatchEvent(new Event('change'))`);
		yaz('açıklamalar', await js(`const pc = esler.get('krom').pc, f = (d) => d.sdp.split('\\r\\n').filter((s) => /^m=audio|opus|^a=fmtp:111|red\\//.test(s)); return JSON.stringify({ yerel: [pc.localDescription.type, ...f(pc.localDescription)], uzak: [pc.remoteDescription.type, ...f(pc.remoteDescription)] })`));
		yaz('krom açıklamalar', await krom.evaluate(() => { const pc = esler.get('safari').pc, f = (d) => d.sdp.split('\r\n').filter((s) => /^m=audio|opus|^a=fmtp:111|red\//.test(s)); return JSON.stringify({ yerel: [pc.localDescription.type, ...f(pc.localDescription)], uzak: [pc.remoteDescription.type, ...f(pc.remoteDescription)] }); }));
	});

	// Solda 440, sağda 880 Hz; karşının iki kulağında duyulan.
	const CAL = `const ac = sesBaglami(), m = ac.createChannelMerger(2), h = ac.createMediaStreamDestination(); [440, 880].forEach((f, i) => { const o = new OscillatorNode(ac, { frequency: f }); o.connect(m, 0, i); o.start(); }); m.connect(h);`;
	const DINLE = `const ac = sesBaglami(), b = ac.createChannelSplitter(2); ac.createMediaStreamSource(esler.get(KIM).yayin.oge.srcObject).connect(b); const k = [0, 1].map((i) => { const x = new AnalyserNode(ac, { fftSize: 8192 }); b.connect(x, i); return x; }); await new Promise((r) => setTimeout(r, 900)); return k.map((x) => { const d = new Float32Array(x.frequencyBinCount); x.getFloatFrequencyData(d); const e = Math.max(...d); return [Math.round(d.indexOf(e) * ac.sampleRate / x.fftSize), Math.round(e)]; });`;
	await dene("Chrome'un paylaştığı ekran ve stereo ses Safari'ye gelir", async () => {
		await krom.evaluate(new Function(CAL + `
			const tuval = document.createElement('canvas'); tuval.width = 640; tuval.height = 360; const c = tuval.getContext('2d'); let n = 0; setInterval(() => { c.fillStyle = 'hsl(' + (n += 7) + ' 80% 50%)'; c.fillRect(0, 0, 640, 360); }, 50);
			const akis = tuval.captureStream(20); akis.addTrack(h.stream.getAudioTracks()[0]); navigator.mediaDevices.getDisplayMedia = async () => akis; yayinBaslat(false);`));
		await bekle(5000);
		await resim('paylasim');
		yaz('video', await js(`return JSON.stringify([...document.querySelectorAll('#yayinlar video')].map((v) => ({ en: v.videoWidth, duruyor: v.paused, zaman: v.currentTime })))`));
		yaz('kulaklar [Hz, dB]', await soz(DINLE.replace('KIM', "'krom'")));
		yaz('ses', await olc(3000, 'yayin'));
		await krom.evaluate(() => yayinDurdur());
	});
	await dene("Safari'nin gönderdiği stereo ses Chrome'a gelir", async () => {
		yaz(await soz(CAL + `const s = esler.get('krom').yayin.tr.sender; await s.replaceTrack(h.stream.getAudioTracks()[0]); await bitHiziAyarla(esler.get('krom')); return s.getParameters().encodings;`));
		await bekle(1500);
		yaz('kulaklar [Hz, dB]', await krom.evaluate(`(async () => { ${DINLE.replace('KIM', "'safari'")} })()`));
		yaz('ses', await olc(3000, 'yayin'));
		await soz(`await esler.get('krom').yayin.tr.sender.replaceTrack(null)`);
	});
	await dene("Safari'nin ekran paylaşımı", async () => {
		yaz('düğme', await js(`return !$('yayin-ac').hidden`));
		if (await js(`return $('yayin-ac').hidden`)) return 'paylaşım sunulmuyor';
		yaz('tıklama', await izliTikla('#yayin-ac'), 'menü açık:', await js(`return !$('yayin-menu').hidden`));
		await resim('menu');
		if (await js(`return $('yayin-menu').hidden`)) await js(`$('yayin-ac').click()`);
		yaz('menü', await js(`return JSON.stringify([...document.querySelectorAll('#yayin-menu button')].map((d) => d.textContent))`));
		yaz('tıklama', await izliTikla('#yayin-menu button'));
		await bekle(3000);
		ekran('secim');
		yaz('pencereler', osa('tell application "System Events" to get {name, name of windows} of (every process whose (count of windows) > 0)'));
		await bekle(4000);
		await resim('safari-paylasiyor');
		yaz('sonuç', await js(`return JSON.stringify({ yayin: yayinBilgisi(), iz: yayin.goruntu && { ad: yayin.goruntu.label, ...yayin.goruntu.getSettings() }, bildirim: $('durum').textContent })`));
		yaz('kromda', await krom.evaluate(() => [...document.querySelectorAll('#yayinlar video')].map((v) => ({ en: v.videoWidth, boy: v.videoHeight, duruyor: v.paused, zaman: v.currentTime }))));
		yaz('görüntü', await olc(3000, 'goruntu'));
		await js(`if (yayinVar()) yayinDurdur()`);
	});

	await dene('susturma', async () => {
		yaz('tıklama', await izliTikla('#ben-mikrofon'), await js(`return JSON.stringify({ kapali: ayar.mikKapali, mikrofon: !!mikrofon })`));
		if (!(await js(`return ayar.mikKapali`))) await js(`mikDegistir()`);
		await bekle(1500);
		yaz('susturulmuş', await olc(2000));
		yaz('tıklama', await izliTikla('#ben-mikrofon'), await js(`return JSON.stringify({ kapali: ayar.mikKapali, mikrofon: !!mikrofon })`));
		if (await js(`return ayar.mikKapali`)) await js(`mikDegistir()`);
		await bekle(2500);
		yaz('yeniden açık', await olc(3000));
	});
	await dene('hoparlör: dokunmadan seçilemez, sonraki dokunuşta geçer', async () => {
		const oku = () => js(`const { mik, yayin } = esler.get('krom'); return JSON.stringify({ istenen: ayar.cikisId.slice(0, 6), konusma: mik.oge.sinkId.slice(0, 6), yayin: yayin.oge.sinkId.slice(0, 6), caliyor: !mik.oge.paused, bildirim: $('durum').textContent })`);
		await bekle(6000); // önceki dokunuşun izni geçsin
		yaz(await soz(`await aygitlariDoldur(); const c = $('ayar-cikis'); if (c.options.length < 2) return 'hoparlör listesi yok: ' + c.disabled; c.value = c.options[c.options.length - 1].value; c.dispatchEvent(new Event('change')); await bekle(600); return [...c.options].map((o) => o.textContent);`));
		yaz('seçince', await oku());
		yaz('tıklama', await izliTikla('#mesajlar'));
		await bekle(800);
		yaz('dokununca', await oku());
		yaz('ses', await olc(2000));
		yaz('seviye', await js(`const { oge } = esler.get('krom').mik; oge.volume = 0.3; const r = oge.volume; oge.volume = 1; return 'istenen 0.3, olan ' + r`));
	});
	await dene('hata yok', async () => {
		yaz('hatalar', await js(`return JSON.stringify(window.hatalar)`));
		const tani = fs.readFileSync(path.join(sunucu.klasor, 'tani.log'), 'utf8').split('\n').filter((l) => /safari: /.test(l));
		const olay = tani.filter((l) => /"olay"/.test(l));
		for (const l of olay.slice(0, 60)) yaz('tanı', l.slice(20, 420));
		yaz('son tanı', tani.filter((l) => !/"olay"/.test(l)).at(-1)?.slice(0, 2500));
	});
	await iste('DELETE', '');
	wav.close();
});
