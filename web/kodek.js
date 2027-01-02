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

// Ses, tavanının hızında gider (verilmezse 64 kbps).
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

// Paylaşılan sesin kalitesi ya da yedek (RED) değişti. Hız hemen, yedek yeniden anlaşınca uygulanır: teklifi veren yeniler,
// yanıtlayan ondan ister. Art arda değişirse sonuncusundan sonra bir kez.
let kodekYenileme = null;
function kodekleriYenile() {
	bitHizlariniAyarla();
	clearTimeout(kodekYenileme);
	kodekYenileme = setTimeout(() => {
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
// 320'de hiç (ölçümler: test/kayip.js).
const RED_SIGAN_HIZ = 192;
const yayinRedSigar = () => ayar.yayinSes <= RED_SIGAN_HIZ;

// Alabildiğimiz kodekler: RED'li (Opus'un önünde) ya da RED'siz.
function kodekSirasiAyarla(es) {
	const hepsi = RTCRtpReceiver.getCapabilities('audio').codecs;
	const [red, opus] = ['audio/red', 'audio/opus'].map((tur) => hepsi.filter((k) => k.mimeType.toLowerCase() === tur));
	const sira = [...(es.redKapali ? [] : red), ...opus, ...hepsi.filter((k) => !red.includes(k) && !opus.includes(k))];
	for (const { tr } of [es.mik, es.yayin]) tr.setCodecPreferences(sira);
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

// Kendi açıklamamız. Opus ancak stereo=1 yazılırsa iki kanallıdır: paylaşılan ses için gerekir. Mikrofona da yazılır
// (kalitesi değişmez): iki ses aynı bağlantıdan aynı kodek numarasıyla geçer, ayarları ayrı olursa Chrome'un denetimi
// (WebRTC-SdpBundlePayloadTypeCollisionCheck) anlaşmayı reddeder.
const yerelAciklama = ({ type, sdp }) => ({ type, sdp: sdp.replace(/^a=fmtp:(?!.*stereo=1).*useinbandfec=1.*$/gm, '$&;stereo=1') });

// Karşının açıklaması. Gönderdiğimiz sesin kodeği, orada ilk yazandır: yedek (RED) isteniyorsa başa, istenmiyorsa sona
// alınır. Ses bölümleri (m=audio) sırayla mikrofon ve paylaşılan sestir.
function uzakAciklama(type, sdp, es) {
	const red = /^a=rtpmap:(\d+) red\/48000/im.exec(sdp)?.[1]; // görüntünün yedeği 90000'dir
	const istenen = [ayar.mikRed, ayar.yayinRed && yayinRedSigar()];
	const sirala = (satir) => {
		const p = satir.split(' ');
		const kodekler = p.splice(3).filter((k) => k !== red);
		return [...p, ...(istenen.shift() && !es.redKapali ? [red, ...kodekler] : [...kodekler, red])].join(' ');
	};
	return { type, sdp: red ? sdp.replace(/^m=audio.*$/gm, sirala) : sdp };
}
