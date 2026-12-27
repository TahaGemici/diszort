// Bağlantı ölçümleri (2 saniyede bir): gecikme, duyulan ses kalitesi; takılan sesin onarımı.
'use strict';

async function istatistikTuru() {
	await Promise.all([...esler.values()].map((es) => esiOlc(es).catch(() => {})));
	sesPaneliCiz();
	debugCiz();
}

async function esiOlc(es) {
	const { pc } = es;
	if (pc?.connectionState !== 'connected') return;
	const [rapor, giden, mik, paylasim] = await Promise.all([pc.getStats(), es.mik.tr.sender.getStats(), es.mik.tr.receiver.getStats(), es.yayin.tr.receiver.getStats()]);
	if (es.pc !== pc) return; // bu arada yeniden kuruldu
	const eskiYol = es.yol;
	es.yol = baglantiYolu(rapor);
	if (es.yol?.turn !== eskiYol?.turn) bitHiziAyarla(es); // sunucu üzerinden giden ekranın tavanı düşüktür
	toplamBiriktir(es, rapor);
	gideniOlc(es, giden);
	gideniDenetle(es);
	geleniOlc(es, es.mik, mik);
	geleniOlc(es, es.yayin, paylasim);
	es.kalite = sesKalitesi(es.mik);
	const ipucu = [
		gelenYazisi('gelen', es.mik),
		gelenYazisi('paylaşım', es.yayin),
		es.gidenKbps != null && `giden ${es.gidenKbps} kbps`,
		es.pc === pc && redAnlasildi(es.mik.tr, 'giden') && 'kayıplara karşı yedekli (RED)',
	];
	esDurumuYaz(es, ipucu.filter(Boolean).join(' · '));
}

const kayitBul = (rapor, tur) => [...rapor.values()].find((r) => r.type === tur);
const kbps = (bayt, eski, yeni) => Math.round((bayt * 8) / (yeni.timestamp - eski.timestamp));

// Seçili adres çifti: { turn: sunucu üzerinden mi, ms: gecikme }.
function baglantiYolu(rapor) {
	const kayitlar = [...rapor.values()];
	const secili = kayitlar.find((r) => r.type === 'transport')?.selectedCandidatePairId;
	const cift = rapor.get(secili) || kayitlar.find((r) => r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded');
	if (!cift) return null;
	const sn = cift.currentRoundTripTime ?? kayitBul(rapor, 'remote-inbound-rtp')?.roundTripTime; // Safari çiftte vermiyor
	return {
		turn: [cift.localCandidateId, cift.remoteCandidateId].some((id) => rapor.get(id)?.candidateType === 'relay'),
		ms: sn == null ? null : Math.round(sn * 1000),
	};
}

// ---------------------------------------------------------------- giden ses

function gideniOlc(es, rapor) {
	const eski = es.giden;
	const yeni = (es.giden = kayitBul(rapor, 'outbound-rtp'));
	es.gidenKbps = eski && yeni ? kbps(yeni.bytesSent - eski.bytesSent, eski, yeni) : null;
}
// Mikrofonum gerçekten gidiyor mu? Tek tük sıfır olabilir; art arda üç ölçüm gerçek sorundur (kutuda ve panelde yazar).
function gideniDenetle(es) {
	es.sifirGiden = es.gidenKbps === 0 && !mikSessizMi() && !yeniBaglandi(es) ? es.sifirGiden + 1 : 0;
	if (es.sifirGiden === 3) taniGonder({ olay: 'mik-gitmiyor', es: es.ad, yon: es.mik.tr.currentDirection });
}

// ---------------------------------------------------------------- gelen ses

// Bağlantı yeni kurulmuşken alıcının tamponu dolar, biraz ses uydurulur: ölçülmez.
const yeniBaglandi = (es) => Date.now() - es.baglandiZaman < 6000;

// Önceki ölçümden farkı kanalın penceresine (son ~10 saniye) ekle, takılmışsa onar.
function geleniOlc(es, ses, rapor) {
	const eski = ses.olcum;
	const yeni = (ses.olcum = kayitBul(rapor, 'inbound-rtp'));
	if (!eski || !yeni || yeniBaglandi(es)) return;
	const fark = (ad) => Math.max(0, yeni[ad] - eski[ad]);
	// Çalınan örneklerin tamponda ortalama bekleyişi: sesin gecikmesine eklenir.
	const calinan = fark('jitterBufferEmittedCount');
	const bekleyis = (ad) => (calinan && yeni[ad] != null ? Math.round((1000 * fark(ad)) / calinan) : null);
	const d = {
		alinan: fark('packetsReceived'),
		kayip: fark('packetsLost'),
		kbps: kbps(fark('bytesReceived'), eski, yeni),
		ornek: fark('totalSamplesReceived'),
		uydurulan: fark('concealedSamples'), // kayıp paketlerin yerine
		duyulan: fark('concealedSamples') - fark('silentConcealedSamples'), // bunun sessiz olmayanı
		tamponMs: bekleyis('jitterBufferDelay'),
		hedefMs: bekleyis('jitterBufferTargetDelay'), // Safari vermiyor
	};
	ses.pencere = [...ses.pencere.slice(-4), d];
	sesGozcusu(es, ses, d);
}
const pencereToplami = (ses, ad) => ses.pencere.reduce((t, d) => t + d[ad], 0);

// Kaliteyi paket kaybı değil duyulan bozulma belirler: uydurulan sesin payı. Kısa kayıpları Opus ve RED duyulmaz kılar.
// Karşı taraf ses göndermiyorsa null.
function sesKalitesi(ses) {
	if (ses.pencere.filter((d) => d.alinan && d.ornek).length < 2) return null;
	const oran = pencereToplami(ses, 'duyulan') / pencereToplami(ses, 'ornek');
	return oran >= 0.1 ? 'kotu' : oran >= 0.03 ? 'orta' : '';
}
function gelenYazisi(ad, ses) {
	const alinan = pencereToplami(ses, 'alinan');
	if (!alinan) return null;
	const kayip = pencereToplami(ses, 'kayip');
	const uydurulan = pencereToplami(ses, 'duyulan') / Math.max(1, pencereToplami(ses, 'ornek'));
	return `${ad} ${ses.pencere.at(-1).kbps} kbps, ${yuzdeYaz(kayip / (alinan + kayip), 1)} kayıp, ${yuzdeYaz(uydurulan, 1)} ses uyduruldu`;
}

// Bir sorun üst üste birkaç ölçümde sürerse onarılır.
function sesGozcusu(es, ses, d) {
	const { oge, tr, sayac } = ses;
	const kez = (sorun, var_) => (sayac[sorun] = var_ ? (sayac[sorun] || 0) + 1 : 0);
	const tani = (olay, ek) => taniGonder({ olay, es: es.ad, kanal: ses.tur, ...ek });
	const geliyor = d.alinan >= 20;

	// Paket geliyor ama hep uyduruluyor: alıcı çözemiyor. RED anlaşıldıysa ondandır.
	if (kez('cozulemeyen', d.kbps >= 8 && d.uydurulan > 0.9 * d.ornek && d.ornek > 0) === 3) {
		const red = redAnlasildi(tr, 'gelen');
		tani('cozulemiyor', { kbps: d.kbps, red });
		if (red) redBirak(es);
	}

	// Paket geliyor ama çalınmıyor: Chrome sesi, çalan <audio> istedikçe çözer; hiç çözülmüyorsa öğenin ses çıkışı ölmüştür
	// (telefonda arka plandan dönünce). Akışa yeniden bağlanınca yenisi açılır.
	const calmali = !oge.paused && !oge.muted && oge.volume > 0;
	if (kez('takilan', geliyor && calmali && !d.ornek) % 8 === 2) {
		tani('calma-takildi');
		const akis = oge.srcObject;
		oge.srcObject = null;
		oge.srcObject = akis;
		oge.play().catch(() => {});
	}

	// Ses çıkışı bir an durunca (telefonda mikrofon açılıp kapanınca) gelenler tamponda birikir; tarayıcı bunu ancak sesi
	// hızlandırarak, ~10 saniyede eritir. Bağlantıyı baştan kurmak tamponu hemen boşaltır.
	if (kez('biriken', geliyor && d.tamponMs > (d.hedefMs == null ? 800 : d.hedefMs + 350)) >= 2 && Date.now() - es.sonBirikme > 30000) {
		es.sonBirikme = Date.now();
		tani('birikme', { tamponMs: d.tamponMs, hedefMs: d.hedefMs });
		if (es.teklifci) pcKur(es);
		else yenileIste(es, { tam: true });
	}
}
