// Bit hızları, Opus ve RED anlaşması.
'use strict';

// ---------------------------------------------------------------- bit hızları (kbps)
//
// Herkese ayrı akış gider (mesh): kalabalıkta toplam artmasın diye kişi başına düşer. Paylaşılan ekranın hızını tarayıcı
// ağa göre ayarlar; tavan verilmezse Chrome kendi varsayılanında (HD'de 2,5 Mbit/s) kalır, o yüzden yüksek bir tavan
// verilir. Sunucu üzerinden (TURN) giden, aktarım başına ~4 Mbit/s'den fazlasını atar (sunucu/turn.go, aktarimHizi).

const gonderimHizi = () => Math.round(Math.min(ayar.kalite, Math.max(40, 640 / Math.max(1, esSayisi()))));
const yayinSesHizi = () => Math.round(Math.min(ayar.yayinSes, Math.max(64, 3000 / Math.max(1, esSayisi()))));
const goruntuHizi = (es) => (es.yol?.turn ? 3000 : 100000);
const GORUNTU_KARE = 120; // tarayıcıların ekran yakalama sınırı

// Tavanlar Chrome'da hemen geçerli olur.
async function bitHiziAyarla(es) {
	const tavanlar = [
		[es.mik.tr, { maxBitrate: gonderimHizi() * 1000 }],
		[es.yayin.tr, { maxBitrate: yayinSesHizi() * 1000 }],
		[es.goruntu.tr, { maxBitrate: goruntuHizi(es) * 1000, maxFramerate: GORUNTU_KARE }],
	];
	for (const [tr, tavan] of tavanlar) {
		if (!tr?.sender.track) continue;
		const p = tr.sender.getParameters();
		p.encodings = [{ ...p.encodings?.[0], ...tavan }];
		await tr.sender.setParameters(p).catch(() => {});
	}
}
const bitHizlariniAyarla = () => esler.forEach(bitHiziAyarla);

// Sesin kalitesi değişti. Firefox ve Safari'de Opus'un hızı ancak yeniden anlaşmada, karşının açıklamasından uygulanır:
// teklifi veren yeniler, yanıtlayan ondan ister. Art arda değişirse sonuncusundan sonra bir kez.
let opusYenileme = null;
function opusHedefleriniYenile() {
	bitHizlariniAyarla();
	clearTimeout(opusYenileme);
	opusYenileme = setTimeout(() => {
		for (const es of esler.values()) {
			if (es.teklifci) teklifVer(es);
			else yenileIste(es, { teklif: true });
		}
	}, 600);
}

// ---------------------------------------------------------------- kayıplara karşı yedek (RED, RFC 2198)
//
// Her ses paketi bir önceki Opus çerçevesinin kopyasını da taşır: tek tük kaybolan paketin yerine o konur (art arda kayıpta
// az işe yarar); bit hızı iki katına çıkar. Paket 1200 baytı geçemez: yedek 192 kbps'de sığar, 256'da çoğu zaman sığmaz,
// 320'de hiç (ölçümler: test/kayip.js). Firefox RED'i bilmez.
const RED_SIGAN_HIZ = 192;
const yayinRedSigar = () => ayar.yayinSes <= RED_SIGAN_HIZ;

// Alabildiğimiz kodekler, RED'li (Opus'un önünde) ya da RED'siz. null: tarayıcı RED bilmiyor, kendi sırası kalır.
function kodekSirasi(red) {
	const hepsi = window.RTCRtpReceiver?.getCapabilities?.('audio')?.codecs || [];
	const [redler, opus] = ['audio/red', 'audio/opus'].map((tur) => hepsi.filter((k) => k.mimeType.toLowerCase() === tur));
	if (!redler.length) return null;
	return [...(red ? redler : []), ...opus, ...hepsi.filter((k) => !redler.includes(k) && !opus.includes(k))];
}
function kodekSirasiAyarla(es) {
	const sira = kodekSirasi(!es.redKapali);
	if (sira) for (const { tr } of [es.mik, es.yayin]) tr.setCodecPreferences(sira);
}
// Anlaşılan: gönderdiğimiz ses RED'li mi (yon 'giden'), RED'li ses alabilir miyiz ('gelen').
function redAnlasildi(tr, yon) {
	const kodekler = dene(() => (yon === 'giden' ? tr.sender.getParameters().codecs.slice(0, 1) : tr.receiver.getParameters().codecs)) || [];
	return kodekler.some((k) => /red/i.test(k.mimeType));
}
// Bu eşten RED'le gelen ses çözülemiyor: RED'siz yeniden anlaşılır.
function redBirak(es) {
	if (es.redKapali) return;
	es.redKapali = true;
	taniGonder({ olay: 'red-birakildi', es: es.ad });
	kodekSirasiAyarla(es);
	if (es.teklifci) teklifVer(es);
	else yenileIste(es, { teklif: true });
}

// ---------------------------------------------------------------- SDP
//
// Ses bölümleri (m=audio) sırayla mikrofon ve paylaşılan sestir.

const sesBolumleri = (sdp, degistir) => {
	let sira = 0;
	return sdp
		.split(/^(?=m=)/m)
		.map((bolum) => (bolum.startsWith('m=audio') ? degistir(bolum, sira++) : bolum))
		.join('');
};
// Bölümdeki Opus'un ayarlarına (fmtp) ekle.
function opusAyari(bolum, ek) {
	const [satir, pt] = /^a=rtpmap:(\d+) opus\/.*$/im.exec(bolum) || [];
	if (!satir) return bolum;
	const fmtp = new RegExp(`^a=fmtp:${pt} (.*)$`, 'm');
	const eski = (fmtp.exec(bolum)?.[1] || '').split(';').filter(Boolean);
	const hepsi = { ...Object.fromEntries(eski.map((x) => x.trim().split('='))), ...ek };
	const yeni = `a=fmtp:${pt} ` + Object.entries(hepsi).map((x) => x.join('=')).join(';');
	return fmtp.test(bolum) ? bolum.replace(fmtp, yeni) : bolum.replace(satir, `${satir}\r\n${yeni}`);
}
// RED'i m= satırında Opus'un önüne ya da arkasına al.
function redSirasi(bolum, red) {
	const [redPt, opusPt] = ['red', 'opus'].map((ad) => new RegExp(`^a=rtpmap:(\\d+) ${ad}/`, 'im').exec(bolum)?.[1]);
	if (!redPt || !opusPt) return bolum;
	return bolum.replace(/^m=.*$/m, (satir) => {
		const p = satir.split(' ').filter((x, i) => i < 3 || x !== redPt);
		p.splice(p.indexOf(opusPt, 3) + (red ? 0 : 1), 0, redPt);
		return p.join(' ');
	});
}

// Karşının açıklaması bizim kodlayıcımızı ayarlar. maxaveragebitrate verilmezse tarayıcılar ~32 kbps'de kalır; usedtx=0:
// sessizlikte gönderim kesilmez (cızırtı olmasın). RED'i, Opus'tan önce geliyorsa kullanırız.
function opusAyarla(sdp, es) {
	return sesBolumleri(sdp, (bolum, sira) => {
		const yayinMi = sira > 0;
		const hiz = 1000 * (yayinMi ? yayinSesHizi() : gonderimHizi());
		const kanal = yayinMi ? { stereo: 1, 'sprop-stereo': 1 } : { stereo: 0 };
		const red = yayinMi ? ayar.yayinRed && yayinRedSigar() : ayar.mikRed;
		return redSirasi(opusAyari(bolum, { minptime: 10, useinbandfec: 1, usedtx: 0, maxplaybackrate: 48000, maxaveragebitrate: hiz, ...kanal }), red && !es.redKapali);
	});
}
// Kendi açıklamamız: Chrome paylaşılan sesi ancak burada stereo=1 yazıyorsa iki kanal çözer (Firefox zaten yazar).
const yerelAciklama = ({ type, sdp }) => ({
	type,
	sdp: sesBolumleri(sdp, (bolum, sira) => (sira === 1 && !/stereo=1/.test(bolum) ? opusAyari(bolum, { stereo: 1, 'sprop-stereo': 1 }) : bolum)),
});
