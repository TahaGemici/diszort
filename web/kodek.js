// Ses ve görüntünün bit hızı, Opus ve RED anlaşması.
'use strict';

// ---------------------------------------------------------------- ses kalitesi

// Gönderilen Opus bit hızı (kbps): ayardaki tavan; kalabalık kanalda (mesh: herkese ayrı akış)
// toplam ~640 kbps'yi geçmesin diye kişi başına düşürülür (en az 40). Bunlar Opus'un hızıdır: RED
// (aşağıda) her çerçeveyi bir kez daha taşıdığı için hatta giden ~iki katıdır.
function gonderimHizi() {
	const n = Math.max(1, esSayisi());
	return Math.round(Math.min(ayar.kalite, Math.max(40, 640 / n)));
}

// Yayın bit hızları (kbps), alan kişi sayısına göre (mesh: herkese ayrı akış). Paylaşılan ses
// (stereo) herkese gider: ayardaki tavan; toplam ~3 Mbit/s'yi geçmesin diye kalabalıkta kişi başına
// düşer (320 dokuz eşe kadar tam: pratikte hiç düşmez).
const yayinSesHizi = () => Math.round(Math.min(ayar.yayinSes, Math.max(64, 3000 / Math.max(1, esSayisi()))));
// Kayıplara karşı yedek (RED) isteği. Gönderen kendisi seçer: tarayıcı RED'i karşının açıklamasında
// Opus'tan önce geliyorsa kullanır ("RED codec needs to be negotiated before the actual codec",
// webrtc_voice_engine.cc); karşının açıklamasını uygularken sırayı kendi isteğimize göre dizeriz
// (opusAyarla). Paylaşılan seste yalnızca yedeğin sığdığı hızda; RED'i çözemeyen eşte (redKapali) hiç.
const redDestegi = () => !!kodekSirasi(true); // tarayıcı RED biliyor mu (Firefox: hayır)
const yayinRedSigar = () => ayar.yayinSes <= RED_SIGAN_HIZ;
const mikRedIstegi = (es) => ayar.mikRed && !(es && es.redKapali);
const yayinRedIstegi = (es) => ayar.yayinRed && yayinRedSigar() && !(es && es.redKapali);
// Paylaşılan ekran (yalnızca izleyene): ayar yok, tavan yok. Tarayıcı bit hızını, gerekirse çözünürlüğü
// ve kare hızını ağa ve işlemciye göre kendisi ayarlar (tıkanıklık denetimi). Tavan vermemek yetmez:
// Chrome o zaman kendi varsayılan tavanında kalır (GetMaxDefaultVideoBitrateKbps, HD'de 2,5 Mbit/s;
// ölçüm: tavansız 1,6, 100 Mbit/s tavanla 9,5 Mbit/s gönderdi): pratikte sınırsız bir tavan verilir.
// Firefox kendi sınırının üstüne çıkmaz: 1080p'de ~5, daha büyükte ~10 Mbit/s (VideoStreamFactory.cpp).
// Bağlantı sunucu üzerinden (TURN) gidiyorsa en çok 3 Mbit/s: sunucu aktarım başına ~4 Mbit/s'nin
// üstünü atar (sunucu/turn.go, aktarimHizi).
const GORUNTU_TAVANI = 100000; // kbps
const TURN_GORUNTU_TAVANI = 3000;
const goruntuHizi = (es) => (es && es.sonTip === 'TURN' ? TURN_GORUNTU_TAVANI : GORUNTU_TAVANI);
// Kare hızı: tarayıcıların ekran yakalama sınırı (Chromium kMaxScreenCastFrameRate = 120, Firefox
// MediaEngineRemoteVideoSource cap = 120). Firefox'un kodlayıcısı yine en çok 60 gönderir
// (media.navigator.video.max_fr; Firefox'un kendi about:config ayarı).
const GORUNTU_KARE = 120;

// --- kayıplara karşı yedek (RED, RFC 2198)
//
// Her ses paketi bir önceki Opus çerçevesinin kopyasını da taşır: tek tük düşen paket bir sonrakinden
// yerine konur, alıcı ses uydurmak zorunda kalmaz. Opus'un kendi yedeği (FEC) bunu ancak kodlayıcı
// kaybı öğrendikten sonra ve düşük kalitede yapar (müzikte çoğu zaman hiç). Ölçümler RED_SIGAN_HIZ'ın
// yanında (test/kayip.js). Alıcının tamponunu büyütmek (jitterBufferTarget 60-120 ms) uydurmayı
// azaltmadı: tampon gecikmeye karşıdır, kayba değil. Açıklamalarımızda RED Opus'un önünde; RED'i hiç
// bilmeyenle anlaşma düz Opus'a iner. Bir eşten gelen ses RED'le çözülemiyorsa (istatistikTuru: paket
// geliyor, ses hep uyduruluyor) o eşte RED bırakılır.
function kodekSirasi(red) {
	try {
		if (typeof RTCRtpReceiver === 'undefined' || typeof RTCRtpReceiver.getCapabilities !== 'function') return null;
		const hepsi = (RTCRtpReceiver.getCapabilities('audio') || {}).codecs || [];
		const tur = (c, ad) => String(c.mimeType || '').toLowerCase() === ad;
		const redler = hepsi.filter((c) => tur(c, 'audio/red'));
		const opuslar = hepsi.filter((c) => tur(c, 'audio/opus'));
		if (!redler.length || !opuslar.length) return null; // RED yok: tarayıcının sırası kalır
		const digerleri = hepsi.filter((c) => !redler.includes(c) && !opuslar.includes(c));
		return red ? [...redler, ...opuslar, ...digerleri] : [...opuslar, ...digerleri];
	} catch {
		return null;
	}
}
function kodekSirasiAyarla(es) {
	const sira = kodekSirasi(!es.redKapali);
	if (!sira) return;
	for (const tr of [es.tr, es.trSes]) {
		if (!tr || typeof tr.setCodecPreferences !== 'function') continue;
		try {
			tr.setCodecPreferences(sira);
		} catch (h) {
			console.warn('kodek sırası', es.ad, h);
		}
	}
}
// Bu kanalda RED anlaşıldı mı: giden (bizim gönderdiğimiz) ve alınabilen kodeklerin başı.
function redAnlasildi(tr, yon) {
	try {
		const p = yon === 'giden' ? tr.sender.getParameters() : tr.receiver.getParameters();
		const k = (p && p.codecs) || [];
		return yon === 'giden' ? !!k[0] && /red/i.test(k[0].mimeType) : k.some((c) => /red/i.test(c.mimeType));
	} catch {
		return false;
	}
}
// RED'le gelen ses çözülemiyor (paket geliyor, ses hep uyduruluyor): o eşte RED'i bırak ve yeniden
// anlaş. Teklif eden yeni teklif verir; yanıtlayan teklif edenden yenisini ister (yanıtındaki sıra
// RED'siz olur).
function redBirak(es, neden) {
	if (es.redKapali) return;
	es.redKapali = true;
	taniGonder({ olay: 'red-birakildi', es: es.ad, neden });
	kodekSirasiAyarla(es);
	if (es.teklifci) teklifVer(es);
	else yenileIste(es, true);
}

// Uzak SDP'deki Opus parametreleri: karşı tarafın "şöyle gönder" dediği değerler bizim
// kodlayıcımızı ayarlar. maxaveragebitrate olmadan tarayıcılar ~32 kbps'de kalıyor (ölçüm: 28 kbps);
// setParameters(maxBitrate) yalnızca Chrome'da işe yarıyor, bu yol Firefox/Safari'de de geçerli.
// useinbandfec=1: kayıpta yedek veri; usedtx=0: sessizlikte kesip açma (cızırtı) yok.
// Her ses m-line'ı ayrı ayarlanır: birincisi mikrofon (mono: tarayıcı konuşma kipinde kodlar, 60-100
// Hz altını keser), ikincisi paylaşılan ses (hep stereo: iki kanal aynıysa Opus farklarına bit
// harcamaz; mono olsa müzikte bas azalırdı).
// Bunlar gönderimi ayarlar; alıcının stereo ÇÖZMESİ kendi açıklamasına bağlıdır (bkz. yerelAciklama).
const opusHedefi = (kbps, stereo) => ({ minptime: '10', useinbandfec: '1', usedtx: '0', stereo: stereo ? '1' : '0', ...(stereo && { 'sprop-stereo': '1' }), maxplaybackrate: '48000', maxaveragebitrate: String(kbps * 1000) });
// Karşının açıklamasındaki ses m-line'ında kodek sırası: RED istiyorsak RED Opus'un önüne, istemiyorsak
// arkasına (listede kalır: karşı bize RED gönderebilir). Diğer kodeklerin sırası değişmez.
function redSirasi(satirlar, red) {
	const m = /^(m=audio \S+ \S+)((?: \d+)+)\s*$/.exec(satirlar[0]);
	if (!m) return;
	const tur = (pt, ad) => satirlar.some((s) => s.toLowerCase().startsWith('a=rtpmap:' + pt + ' ' + ad + '/'));
	const pts = m[2].trim().split(/\s+/);
	const redler = pts.filter((pt) => tur(pt, 'red'));
	const opus = pts.find((pt) => tur(pt, 'opus'));
	if (!redler.length || !opus) return;
	const digerleri = pts.filter((pt) => !redler.includes(pt));
	const i = digerleri.indexOf(opus);
	const yeni = red ? [...digerleri.slice(0, i), ...redler, ...digerleri.slice(i)] : [...digerleri.slice(0, i + 1), ...redler, ...digerleri.slice(i + 1)];
	satirlar[0] = m[1] + ' ' + yeni.join(' ');
}
function opusAyarla(sdp, es = null) {
	if (typeof sdp !== 'string') return sdp;
	try {
		// Bölümler: oturum başı + her "m=" satırıyla başlayan medya bölümü.
		const bolumler = [[]];
		for (const s of sdp.split(/\r?\n/)) {
			if (s.startsWith('m=')) bolumler.push([]);
			bolumler[bolumler.length - 1].push(s);
		}
		let sesSirasi = 0;
		for (const b of bolumler) {
			if (!b.length || !b[0].startsWith('m=audio')) continue;
			const mik = sesSirasi++ === 0;
			opusBolumu(b, mik ? opusHedefi(gonderimHizi(), false) : opusHedefi(yayinSesHizi(), true));
			if (redDestegi()) redSirasi(b, mik ? mikRedIstegi(es) : yayinRedIstegi(es));
		}
		return bolumler.flat().join('\r\n');
	} catch {
		return sdp;
	}
}
function opusBolumu(satirlar, ek) {
	const opus = [];
	for (const s of satirlar) {
		const m = /^a=rtpmap:(\d+) opus\/48000/i.exec(s);
		if (m) opus.push(m[1]);
	}
	for (const pt of opus) {
		const bas = 'a=fmtp:' + pt + ' ';
		const i = satirlar.findIndex((s) => s.startsWith(bas));
		if (i >= 0) {
			const p = new Map();
			for (const parca of satirlar[i].slice(bas.length).split(';')) {
				const x = parca.trim();
				if (!x) continue;
				const j = x.indexOf('=');
				p.set(j < 0 ? x : x.slice(0, j), j < 0 ? '' : x.slice(j + 1));
			}
			for (const [k, v] of Object.entries(ek)) p.set(k, v);
			satirlar[i] = bas + [...p].map(([k, v]) => (v === '' ? k : k + '=' + v)).join(';');
		} else {
			const r = satirlar.findIndex((s) => s.toLowerCase().startsWith('a=rtpmap:' + pt + ' opus/'));
			satirlar.splice(r + 1, 0, bas + Object.entries(ek).map(([k, v]) => k + '=' + v).join(';'));
		}
	}
}

// Kendi açıklamamız (yerel SDP): paylaşılan sesin kanalında "stereo alabilirim" (stereo=1). Chrome
// tabanlı tarayıcılar gelen Opus'u ancak KENDİ açıklamalarında stereo=1 yazıyorsa iki kanal çözer
// (libwebrtc, AudioDecoderOpus: "Default to mono"); yazmıyorsa stereo gelen müziği tek kanala indirip
// iki hoparlörden aynısını çalar. Ölçüm (Chromium 153; sol kanalda ton, sağ sessiz gönderildi): alıcıda
// iki kanal da yarı genlikte; yerel açıklamada stereo=1 ile sol tam, sağ sessiz. Firefox'un
// açıklamasında stereo=1 zaten vardır (dokunulmaz). Mikrofon kanalı tek kanal kalır (konuşma).
function yerelAciklama(aciklama) {
	if (!aciklama || typeof aciklama.sdp !== 'string') return aciklama;
	try {
		const bolumler = [[]];
		for (const s of aciklama.sdp.split(/\r?\n/)) {
			if (s.startsWith('m=')) bolumler.push([]);
			bolumler[bolumler.length - 1].push(s);
		}
		let sesSirasi = 0;
		let degisti = false;
		for (const b of bolumler) {
			if (!b.length || !b[0].startsWith('m=audio') || sesSirasi++ !== 1) continue;
			const opus = b.filter((s) => /^a=rtpmap:\d+ opus\/48000/i.test(s)).map((s) => s.slice(9).split(' ')[0]);
			if (!opus.length || opus.every((pt) => b.some((s) => s.startsWith('a=fmtp:' + pt + ' ') && /(^|[ ;])stereo=1(;|$)/.test(s.slice(s.indexOf(' ') + 1))))) continue;
			opusBolumu(b, { stereo: '1', 'sprop-stereo': '1' });
			degisti = true;
		}
		return degisti ? { type: aciklama.type, sdp: bolumler.flat().join('\r\n') } : aciklama;
	} catch {
		return aciklama;
	}
}

// Gönderim tavanları: mikrofon, yayın sesi ve ekran ayrı ayrı (Chrome'da anında geçerli).
async function bitHiziAyarla(es) {
	const pc = es.pc;
	if (!pc || pc.signalingState === 'closed') return;
	const ayarlar = [
		[es.tr, gonderimHizi() * 1000, 0],
		[es.trSes, yayinSesHizi() * 1000, 0],
		[es.trGoruntu, goruntuHizi(es) * 1000, GORUNTU_KARE],
	];
	for (const [tr, hiz, kare] of ayarlar) {
		const s = tr && tr.sender;
		if (!s || !s.track) continue;
		try {
			const p = s.getParameters();
			if (!p.encodings || !p.encodings.length) p.encodings = [{}];
			if (p.encodings[0].maxBitrate === hiz && (!kare || p.encodings[0].maxFramerate === kare)) continue;
			p.encodings[0].maxBitrate = hiz;
			if (kare) p.encodings[0].maxFramerate = kare;
			await s.setParameters(p);
		} catch {}
	}
}
function bitHizlariniAyarla() {
	for (const es of esler.values()) bitHiziAyarla(es);
}
// Gönderilen sesin kalitesi değişti. Chrome'da tavan hemen uygulanır (setParameters); Firefox ve
// Safari'de Opus hedefi yalnızca yeniden anlaşmada, karşının açıklamasından ayarlanır: teklif
// ettiğimiz bağlantılarda yeni teklif veririz, yanıtladıklarımızda karşıdan yeni teklif isteriz
// (yenile, teklif: ICE yenilenmez). Seçim art arda değişirse sonuncusundan ~0,6 sn sonra bir kez.
let opusYenileme = null;
function opusHedefleriniYenile() {
	bitHizlariniAyarla();
	clearTimeout(opusYenileme);
	opusYenileme = setTimeout(() => {
		for (const es of esler.values()) {
			const pc = es.pc;
			if (!pc || esKapandi(es) || pc.signalingState !== 'stable' || !pc.remoteDescription) continue;
			if (es.teklifci) teklifVer(es);
			else if (bagliyim) gonder({ type: 'yenile', to: es.ad, oturum: es.oturum || '', teklif: true });
		}
	}, 600);
}
