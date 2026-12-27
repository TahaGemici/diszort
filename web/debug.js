// Debug paneli ve sunucu günlüğüne giden teşhis.
'use strict';

// ---------------------------------------------------------------- debug paneli
//
// Kanaldaki her kişiyle aramızdaki bağlantı (N kişide N − 1 satır): birlikte kanalda olduğumuz sürede toplam paket kaybı,
// oranı ve ortalama ping. Gelenleri kendimiz sayarız; gönderdiklerimizin kaybını karşı taraf bildirir (RTCP).

// Aramızda akan her şey (konuşma, paylaşılan ses ve ekran). Kayıp sayacı azalabilir: geç gelen paket önce kayıp
// sayılmıştır.
function toplamBiriktir(es, rapor) {
	const { toplam, sayaclar } = es;
	const topla = (yon, id, alinan, kayip) => {
		const onceki = sayaclar.get(id) || { alinan: 0, kayip: 0 };
		toplam[yon].alinan += alinan - onceki.alinan;
		toplam[yon].kayip += kayip - onceki.kayip;
		sayaclar.set(id, { alinan, kayip });
	};
	rapor.forEach((r, id) => {
		if (r.type === 'inbound-rtp') topla('gelen', id, r.packetsReceived, r.packetsLost);
		if (r.type !== 'outbound-rtp') return;
		const kayip = rapor.get(r.remoteId)?.packetsLost ?? sayaclar.get(id)?.kayip ?? 0;
		topla('giden', id, r.packetsSent - kayip, kayip);
	});
	const ms = baglantiYolu(rapor)?.ms;
	if (ms == null) return;
	toplam.ping += ms;
	toplam.pingSayisi++;
}

function debugAc() {
	$('debug-tablo').hidden = true;
	pencereAc('debug');
	debugCiz();
}
for (const id of ['kart-debug', 'ses-baglanti-ac']) $(id).addEventListener('click', debugAc);

// Açıkken her ölçümde yenilenir; kanaldan çıkınca son tablo ekranda kalır.
function debugCiz() {
	if ($('debug').hidden) return;
	if (!sesKanal) {
		$('debug-durum').textContent = 'Sesli kanalda değilsin' + ($('debug-tablo').hidden ? '.' : '; son ölçümler:');
		return;
	}
	const liste = [...esler.values()].sort((a, b) => a.ad.localeCompare(b.ad, 'tr'));
	$('debug-durum').textContent = `${kanalAdi(sesKanal)} · ${sureYaz((Date.now() - sesGirisZamani) / 1000)}` + (liste.length ? '' : ' · kanalda yalnızsın');
	$('debug-tablo').hidden = !liste.length;
	$('debug-kisiler').replaceChildren(...liste.map(debugSatiri));
}
function debugSatiri({ ad, toplam: { gelen, giden, ping, pingSayisi } }) {
	const hesapla = ({ alinan, kayip }) => ({ paket: alinan + kayip, kayip: Math.max(0, kayip), oran: Math.max(0, kayip) / Math.max(1, alinan + kayip) });
	const hepsi = hesapla({ alinan: gelen.alinan + giden.alinan, kayip: gelen.kayip + giden.kayip });
	const yonYazisi = (yon, { paket, kayip, oran }) => el('small', '', `${yon}: ${sayiYaz(kayip)} / ${sayiYaz(paket)} (${yuzdeYaz(oran, 2)})`);
	const kisi = el('td', '', el('b', '', ad));
	const kayip = el('td', '', '—');
	const oran = el('td', hepsi.oran >= 0.05 ? 'kotu' : hepsi.oran >= 0.01 ? 'orta' : '', '—');
	if (hepsi.paket) {
		kisi.append(yonYazisi('gelen', hesapla(gelen)), yonYazisi('giden', hesapla(giden)));
		kayip.replaceChildren(sayiYaz(hepsi.kayip), el('small', '', `/ ${sayiYaz(hepsi.paket)}`));
		oran.textContent = yuzdeYaz(hepsi.oran, 2);
	}
	return el('tr', '', kisi, kayip, oran, el('td', '', pingSayisi ? `${Math.round(ping / pingSayisi)} ms` : '—'));
}

// ---------------------------------------------------------------- teşhis
//
// "Ses gelmiyor" şikayetinde cihazın ne gördüğü uzaktan okunsun diye olaylar ve kanaldayken 10 saniyede bir durumum
// sunucuya gider; sunucu yalnızca günlüğüne yazar.

function taniGonder(veri) {
	if (bagliyim) gonder({ type: 'tani', veri });
}
const taniVeri = () => ({
	ua: navigator.userAgent.slice(0, 110),
	kanal: sesKanal,
	gorunur: document.visibilityState,
	baglam: baglam.state,
	arkaPlanSesi: arkaPlanSesi && (arkaPlanDurduruldu ? 'durduruldu' : 'caliyor'),
	mikrofon: { yol: mikYolu?.tur, hata: mikHatasi, kapali: mikKapaliMi(), kulaklik: kulaklik?.tur, olcum: mikYolu?.olcum },
	yayin: yayinBilgisi(),
	esler: [...esler.values()].map((es) => ({
		ad: es.ad,
		durum: es.pc?.connectionState,
		sinyal: es.pc?.signalingState,
		teklifci: es.teklifci,
		yon: es.mik.tr?.currentDirection,
		yol: es.yol,
		kurtarma: es.kurtarma,
		redKapali: es.redKapali,
		gidenKbps: es.gidenKbps,
		mik: es.mik.pencere.at(-1),
		yayin: es.yayin.pencere.at(-1),
	})),
});
