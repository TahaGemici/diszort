// Bağlantı ölçümleri, debug paneli, teşhis.
'use strict';

// ---------------------------------------------------------------- bildirim sesleri

const SESLER = {
	giris: [[523.25, 0], [783.99, 0.09]],
	cikis: [[783.99, 0], [523.25, 0.09]],
	'kisi-girdi': [[659.25, 0], [880, 0.08]],
	'kisi-cikti': [[880, 0], [659.25, 0.08]],
	sessiz: [[392, 0]],
	acik: [[587.33, 0]],
	kapi: [[740, 0], [740, 0.16]],
};
function sesCal(tur) {
	// Yalnızca zaten çalışan bir ses bağlamıyla (kullanıcı sesli kanala girdiyse): sayfa açılır
	// açılmaz ses çalmaya kalkışmayalım.
	if (!ayar.sesler || !baglam || baglam.state !== 'running') return;
	const notalar = SESLER[tur];
	if (!notalar) return;
	try {
		const t0 = baglam.currentTime + 0.02;
		for (const [frekans, gecikme] of notalar) {
			const osc = baglam.createOscillator();
			const g = baglam.createGain();
			osc.type = 'sine';
			osc.frequency.value = frekans;
			g.gain.setValueAtTime(0, t0 + gecikme);
			g.gain.linearRampToValueAtTime(0.06, t0 + gecikme + 0.015);
			g.gain.exponentialRampToValueAtTime(0.0001, t0 + gecikme + 0.17);
			osc.connect(g);
			g.connect(baglam.destination);
			osc.start(t0 + gecikme);
			osc.stop(t0 + gecikme + 0.2);
		}
	} catch {}
}

// ---------------------------------------------------------------- gözcü, istatistik, teşhis

// Ses gözcüsü: çalmayan eş varsa her saniye yeniden dener ve görünen düğmeyi açar (bazı mobil
// tarayıcılarda play() sözü hiç sonuçlanmaz: düğme yalnızca hataya bağlı olsa çıkmazdı).
let sesGozcu = null;
function sesGozcuBaslat() {
	if (sesGozcu) return;
	sesGozcu = setInterval(() => {
		if (!sesKanal) return;
		yankiReferansGuncelle(); // çalmaya başlayan / duran <audio>'lar
		let bekleyen = 0;
		for (const es of esler.values()) {
			const bekleyenler = gelenSesler(es).filter((a) => !a.muted && a.paused);
			if (!bekleyenler.length) {
				es.calmaDenemesi = 0;
				continue;
			}
			es.calmaDenemesi = (es.calmaDenemesi || 0) + 1;
			if (es.calmaDenemesi >= 2) bekleyen++;
			if (es.calmaDenemesi % 3 === 0) for (const a of bekleyenler) a.play().catch(() => {});
		}
		$('ses-ac').hidden = !bekleyen;
	}, 1000);
}
function sesGozcuDurdur() {
	clearInterval(sesGozcu);
	sesGozcu = null;
}

// Her eş için: bağlantı türü (P2P / TURN), gecikme, ses kalitesi ve bit hızı (iki ölçüm arasındaki
// farktan; kümülatif oran eski kayıpları sonsuza dek taşıdığı için yanıltıcı).
//
// Ses kalitesi: paket kaybı değil DUYULAN bozulma ölçülür (kısa kayıpları Opus'un yedek verisi ve kayıp
// gizleme duyulmaz kılar): alıcının kayıp yüzünden uydurmak zorunda kaldığı ses (concealedSamples;
// sessiz olanlar hariç) son ~10 saniyede toplam sesin ne kadarı? Bağlantı yeni kurulduysa, karşı taraf
// ses göndermiyorsa ya da gelen ses çalınmıyorsa karar verilmez.
// Yalnızca mikrofon kanalının istatistikleri kullanılır (yayın sesi ve görüntü ayrı kanallardadır).
const KALITE_PENCERESI = 5; // ölçüm (2 sn'de bir) → ~10 sn
const GIZLEME_ORTA = 0.03;
const GIZLEME_KOTU = 0.1;

let istatistikZamanlayici = null;
function istatistikBaslat() {
	if (!istatistikZamanlayici) istatistikZamanlayici = setInterval(istatistikTuru, 2000);
}
function istatistikDurdur() {
	clearInterval(istatistikZamanlayici);
	istatistikZamanlayici = null;
}

// Bir kanalın raporundaki (receiver.getStats, sender.getStats: yalnızca o kanalınki) kayıt.
function raporKaydi(rapor, tur) {
	let kayit = null;
	rapor.forEach((r) => {
		if (r.type === tur) kayit = r;
	});
	return kayit;
}
function seciliCift(rapor) {
	let cift = null;
	rapor.forEach((r) => {
		if (r.type === 'transport' && r.selectedCandidatePairId) cift = rapor.get(r.selectedCandidatePairId) || cift;
	});
	if (!cift) {
		rapor.forEach((r) => {
			if (!cift && r.type === 'candidate-pair' && r.state === 'succeeded' && r.nominated) cift = r;
		});
	}
	return cift ? { cift, rapor } : null;
}

// Son ~10 saniyenin ölçümlerinden kalite sınıfı: '' (iyi), 'orta', 'kotu'.
function kaliteHesapla(pencere) {
	const ornekler = pencere.filter((d) => d.alinan > 0 && d.ornek > 0 && !d.erken);
	let alinan = 0;
	let kayip = 0;
	for (const d of pencere) {
		alinan += Math.max(0, d.alinan);
		kayip += d.kayip;
	}
	const kayipOrani = alinan + kayip > 0 ? kayip / (alinan + kayip) : null;
	if (ornekler.length < 2) return { sinif: '', kayip: kayipOrani, gizleme: null, olculdu: false };
	let ornek = 0;
	let gizli = 0;
	for (const d of ornekler) {
		ornek += d.ornek;
		gizli += d.gizli;
	}
	const g = gizli / ornek;
	return { sinif: g >= GIZLEME_KOTU ? 'kotu' : g >= GIZLEME_ORTA ? 'orta' : '', kayip: kayipOrani, gizleme: g, olculdu: true };
}
const yuzdeYaz = (x) => '%' + (Math.round(x * 1000) / 10).toLocaleString('tr-TR');

// Gelen bir ses kanalının (inbound-rtp kaydı) önceki ölçümden farkı; ölçüm es[olcumAd]'da tutulur.
// İlk ölçümde (ya da çok yakın iki ölçümde) null. gizli: sessiz olmayan uydurulan örnekler (duyulan
// bozulma), gizliTum: hepsi (çözülemeyen akışta uydurulan ses kısa sürede sessizleşir).
function gelenFark(es, olcumAd, gelen, simdi) {
	const onceki = es[olcumAd];
	const o = {
		zaman: simdi,
		alinan: gelen.packetsReceived,
		kayip: gelen.packetsLost,
		bayt: gelen.bytesReceived,
		ornek: gelen.totalSamplesReceived,
		gizli: gelen.concealedSamples - gelen.silentConcealedSamples,
		gizliTum: gelen.concealedSamples,
		// Alıcı tamponu: çalınan her örnek tamponda toplam ne kadar bekledi (sesin gecikmesine eklenen)
		// ve tarayıcının hedeflediği bekleme (Safari vermiyor).
		yayilan: gelen.jitterBufferEmittedCount,
		tampon: gelen.jitterBufferDelay,
		hedef: gelen.jitterBufferTargetDelay,
		// Tamponu eritmek/doldurmak için sesten atılan / sese eklenen örnekler (müzikte duyulur) ve
		// ayrı uydurma olayları (her biri kısa bir kesinti).
		hizlandirma: gelen.removedSamplesForAcceleration,
		yavaslatma: gelen.insertedSamplesForDeceleration,
		gizlemeOlayi: gelen.concealmentEvents,
	};
	es[olcumAd] = o;
	if (!onceki || simdi - onceki.zaman <= 400) return null;
	const fark = (a) => Math.max(0, o[a] - onceki[a]);
	const yayilan = fark('yayilan');
	const tamponMs = (a) => (yayilan > 0 && o[a] != null ? Math.round((1000 * fark(a)) / yayilan) : null);
	return {
		alinan: o.alinan - onceki.alinan,
		kayip: fark('kayip'),
		ornek: o.ornek - onceki.ornek,
		gizli: fark('gizli'),
		gizliTum: fark('gizliTum'),
		kbps: Math.max(0, Math.round(((o.bayt - onceki.bayt) * 8) / (simdi - onceki.zaman))),
		sn: (simdi - onceki.zaman) / 1000,
		tamponMs: tamponMs('tampon'),
		hedefMs: tamponMs('hedef'),
		hizlandirmaMs: Math.round(fark('hizlandirma') / 48),
		yavaslatmaMs: Math.round(fark('yavaslatma') / 48),
		gizlemeOlayi: fark('gizlemeOlayi'),
		// Bağlantı yeni kurulduysa (alıcı tamponu dolarken biraz ses uydurulur) sayılmaz.
		erken: simdi - (es.baglandiZaman || 0) < 6000,
	};
}

// Paket geliyor ama ses hep uyduruluyor (alıcı çözemiyor): üç ölçüm (~6 sn) üst üste sürerse teşhise
// yazılır; o kanalda RED anlaşılmışsa o eşte RED bırakılır (düz Opus'la yeniden anlaşılır).
function cozumGozcusu(es, kanal, tr, d) {
	if (!es.cozulemeyen) es.cozulemeyen = {};
	const bozuk = !d.erken && d.kbps >= 8 && d.ornek > 0 && d.gizliTum / d.ornek > 0.9;
	es.cozulemeyen[kanal] = bozuk ? (es.cozulemeyen[kanal] || 0) + 1 : 0;
	if (es.cozulemeyen[kanal] !== 3) return;
	const red = !!tr && redAnlasildi(tr, 'gelen');
	taniGonder({ olay: 'cozulemiyor', es: es.ad, kanal, kbps: d.kbps, red });
	if (red) redBirak(es, kanal);
}

// Ses geliyor ama çalınmıyor: tarayıcı (Chrome) gelen sesi ancak onu çalan bir <audio> isteyince
// çözer. Paketler geldiği halde çözülen örnek sayısı (totalSamplesReceived) artmıyorsa öğenin ses
// çıkışı ölmüştür (telefonda arka plandan dönünce: ses gelmiyor, kanaldan çıkıp girince düzeliyordu).
// İki ölçüm (~4 sn) üst üste sürerse öğe akışa yeniden bağlanır (yeni ses çıkışı açılır); sürerse
// ~16 sn'de bir yinelenir.
function calmaGozcusu(es, kanal, oge, d) {
	if (!es.calmaTakildi) es.calmaTakildi = {};
	const takildi = !!oge && !!oge.srcObject && !oge.paused && !oge.muted && oge.volume > 0 && d.ornek === 0 && d.alinan >= 20;
	const n = (es.calmaTakildi[kanal] = takildi ? (es.calmaTakildi[kanal] || 0) + 1 : 0);
	if (n < 2 || n % 8 !== 2) return;
	taniGonder({ olay: 'calma-takildi', es: es.ad, kanal, kez: n, gorunur: document.visibilityState });
	ogeyiYenidenBagla(oge);
}
// Alıcı tamponunda birikme. Sesi çalan çıkış bir an durursa (telefonda mikrofon açılıp kapanınca
// Android ses kipini değiştirir, ses çıkışı yeniden açılır; telefon bir an donar) gelen paketler
// tamponda birikir ve tarayıcı bunu ancak sesi hızlandırarak eritir. Ölçüm (gerçek Chromium, çıkış
// 2 sn durduruldu, bu gözcü kapalı): gerçek müzikte de konuşmada da tampon ~1,5-1,8 sn'ye çıktı,
// 9-13 sn'de eridi; ses bu sürede yer yer %45'e kadar hızlı çaldı (yapay, saf tonlu müzikte 25 sn'de
// ancak ~1,5 sn'ye inmişti). Şikayetteki telefonda 1,4-1,6 sn (hedefi 80-100 ms). Gönderenin akışı
// kısa süre durdurması işe yaramıyor (alıcı boşluğu
// ağ gecikmesi sanıp hedefini ~1,8 sn'ye çıkarıyor); bağlantıyı baştan kurmak tamponu hemen boşaltıyor
// (yerel ağda ~30 ms). Tampon hedefinin 350 ms üstünde iki ölçüm (~4 sn) üst üste kalırsa o eşle
// bağlantı baştan kurulur: teklif eden kendisi kurar, yanıtlayan ondan ister (yenile, tam). Aynı eşle
// en çok 30 saniyede bir. Hedefi vermeyen tarayıcıda eşik 800 ms.
const BIRIKME_PAYI = 350;
function birikmeGozcusu(es, kanal, d) {
	if (!es.birikme) es.birikme = {};
	const esik = d.hedefMs != null ? d.hedefMs + BIRIKME_PAYI : 800;
	const birikti = !d.erken && d.tamponMs != null && d.tamponMs > esik && d.alinan >= 20;
	const n = (es.birikme[kanal] = birikti ? (es.birikme[kanal] || 0) + 1 : 0);
	if (n < 2) return;
	const simdi = Date.now();
	if (simdi - (es.sonBirikmeKurulum || 0) < 30000) return;
	es.sonBirikmeKurulum = simdi;
	es.birikme = {};
	taniGonder({ olay: 'birikme', es: es.ad, kanal, tamponMs: d.tamponMs, hedefMs: d.hedefMs });
	if (es.teklifci) esYenidenKur(es);
	else if (bagliyim) gonder({ type: 'yenile', to: es.ad, oturum: es.oturum || '', tam: true });
}

// Teşhis (günlük): gelen sesin tampondan çıktıktan sonra hoparlöre/kulaklığa varana kadar geçen süre
// (tarayıcının çalma istatistiği, media-playout: telefonda Bluetooth kulaklık ~150-300 ms ekler).
// Sayfada tek çalma yolu var: turda bir kez, bir bağlantının genel raporundan okunur (Chrome bunu
// alıcının kendi raporuna koymuyor); son ölçüm penceresinin ortalaması.
let oynatmaOlcumu = null;
let oynatmaGecikmesiMs = null;
let oynatmaOkundu = 0;
function oynatmaOlc(rapor, simdi) {
	if (simdi - oynatmaOkundu < 1800) return;
	oynatmaOkundu = simdi;
	let o = null;
	rapor.forEach((x) => {
		if (x.type === 'media-playout') o = x;
	});
	if (!o) return; // Firefox ve Safari vermiyor
	const a = oynatmaOlcumu;
	oynatmaOlcumu = { zaman: simdi, ornek: o.totalSamplesCount, gecikme: o.totalPlayoutDelay };
	if (a && simdi - a.zaman > 400 && o.totalSamplesCount > a.ornek) oynatmaGecikmesiMs = Math.round(((o.totalPlayoutDelay - a.gecikme) / (o.totalSamplesCount - a.ornek)) * 1000);
}

// Teşhis (günlük): bir gelen sesin son ölçümü: alıcı tamponu (ms), hedefi, titreşim, saniyedeki
// paket, çözülüyor mu, <audio> çalıyor mu.
function aliciOzeti(d, gelen, oge) {
	return {
		tamponMs: d.tamponMs,
		hedefMs: d.hedefMs,
		hizlandirmaMs: d.hizlandirmaMs,
		yavaslatmaMs: d.yavaslatmaMs,
		gizlemeOlayi: d.gizlemeOlayi,
		titresimMs: Math.round(gelen.jitter * 1000),
		paketSn: Math.round(d.alinan / Math.max(0.4, d.sn)),
		cozuluyor: d.ornek > 0,
		caliyor: oge && oge.srcObject ? !oge.paused && !oge.muted : null,
	};
}
function ogeyiYenidenBagla(oge) {
	const akis = oge.srcObject;
	if (!akis) return;
	dene(() => {
		oge.srcObject = null;
		oge.srcObject = akis;
	});
	oge.play().catch(() => {});
	setTimeout(sesAcDugmesiGuncelle, 300);
}

async function istatistikTuru() {
	const ozet = { olculen: 0, kotu: [], orta: [], mikSorun: false, metin: '' };
	let enIyiRtt = null;
	let turnVar = false;
	for (const es of [...esler.values()]) {
		const pc = es.pc;
		if (!es.tr || pc.connectionState !== 'connected') continue;
		// Paylaşımın sesi yalnızca o kişi sesli bir paylaşım yaparken ölçülür (kanal ayrı).
		const yayinSesVar = !!((sesDurumlari.get(es.ad) || {}).yayin || {}).ses;
		// Paylaştığım ses bu eşe ne hızla gidiyor (teşhis: gönderim düzenli mi).
		const yayinGidiyor = !!yayin.ses && !!es.trSes.sender.track;
		// Paylaştığım ekran bu eşe: çözünürlük, kare hızı, bit hızı ve neyin sınırladığı (teşhis).
		const goruntuGidiyor = !!es.trGoruntu.sender.track;
		let genelRapor, gelenRapor, gidenRapor, yayinRapor, yayinGidenRapor, goruntuGidenRapor;
		try {
			[genelRapor, gelenRapor, gidenRapor, yayinRapor, yayinGidenRapor, goruntuGidenRapor] = await Promise.all([
				pc.getStats(),
				es.tr.receiver.getStats(),
				es.tr.sender.getStats(),
				yayinSesVar ? es.trSes.receiver.getStats() : null,
				yayinGidiyor ? es.trSes.sender.getStats() : null,
				goruntuGidiyor ? es.trGoruntu.sender.getStats() : null,
			]);
		} catch {
			continue;
		}
		if (es.pc !== pc) continue;
		const simdi = Date.now();
		const yayinGiden = yayinGidenRapor && raporKaydi(yayinGidenRapor, 'outbound-rtp');
		if (yayinGiden) {
			const o = { zaman: simdi, bayt: yayinGiden.bytesSent, paket: yayinGiden.packetsSent };
			const a = es.yayinGidenOlcum;
			if (a && simdi - a.zaman > 400) es.yayinGiden = { kbps: Math.round(((o.bayt - a.bayt) * 8) / (simdi - a.zaman)), paketSn: Math.round(((o.paket - a.paket) * 1000) / (simdi - a.zaman)) };
			es.yayinGidenOlcum = o;
		} else es.yayinGidenOlcum = es.yayinGiden = null;
		const goruntuGiden = goruntuGidenRapor && raporKaydi(goruntuGidenRapor, 'outbound-rtp');
		if (goruntuGiden) {
			const o = { zaman: simdi, bayt: goruntuGiden.bytesSent };
			const a = es.goruntuGidenOlcum;
			es.goruntuGiden = {
				kbps: a && simdi - a.zaman > 400 ? Math.round(((o.bayt - a.bayt) * 8) / (simdi - a.zaman)) : null,
				en: goruntuGiden.frameWidth ?? null,
				boy: goruntuGiden.frameHeight ?? null,
				kare: goruntuGiden.framesPerSecond != null ? Math.round(goruntuGiden.framesPerSecond) : null,
				sinir: goruntuGiden.qualityLimitationReason || null,
				tavan: goruntuHizi(es),
			};
			es.goruntuGidenOlcum = o;
		} else es.goruntuGidenOlcum = es.goruntuGiden = null;
		const gelen = raporKaydi(gelenRapor, 'inbound-rtp');
		oynatmaOlc(genelRapor, simdi);
		toplamBiriktir(es, genelRapor);
		const giden = raporKaydi(gidenRapor, 'outbound-rtp');
		// Paylaşımın sesi: kendi penceresinde kayıp ve uydurulan ses (teşhis ve ipucu için).
		const yayinGelen = yayinRapor && raporKaydi(yayinRapor, 'inbound-rtp');
		if (yayinGelen) {
			const d = gelenFark(es, 'yayinOlcum', yayinGelen, simdi);
			if (d) {
				es.yayinPencere = (es.yayinPencere || []).concat([d]).slice(-KALITE_PENCERESI);
				const k = kaliteHesapla(es.yayinPencere);
				es.yayinSonKbps = d.kbps;
				es.yayinSonKayip = k.kayip != null ? Math.round(k.kayip * 1000) / 10 : null;
				es.yayinSonGizleme = k.gizleme != null ? Math.round(k.gizleme * 1000) / 10 : null;
				cozumGozcusu(es, 'yayin', es.trSes, d);
				calmaGozcusu(es, 'yayin', es.yayinSesOgesi, d);
				birikmeGozcusu(es, 'yayin', d);
				es.yayinAlici = aliciOzeti(d, yayinGelen, es.yayinSesOgesi);
			}
		} else {
			es.yayinOlcum = null;
			es.yayinPencere = [];
			es.yayinSonKbps = es.yayinSonKayip = es.yayinSonGizleme = null;
			es.yayinAlici = null;
		}
		const secili = seciliCift(gelenRapor) || seciliCift(gidenRapor);
		const parcalar = []; // görünen kısa özet: tür · gecikme (· kayıp · sorun)
		const ayrinti = []; // ipucu: bit hızları, titreşim, kayıp, gizleme
		let sinif = '';
		if (secili) {
			const { cift, rapor } = secili;
			const yerel = rapor.get(cift.localCandidateId);
			const uzak = rapor.get(cift.remoteCandidateId);
			const aktarim = (yerel && yerel.candidateType === 'relay') || (uzak && uzak.candidateType === 'relay');
			const oncekiTip = es.sonTip;
			es.sonTip = aktarim ? 'TURN' : 'P2P';
			if (oncekiTip !== es.sonTip) bitHiziAyarla(es); // sunucu üzerinden giden ekranın tavanı
			if (aktarim) turnVar = true;
			parcalar.push(es.sonTip);
			if (cift.currentRoundTripTime != null) {
				const ms = Math.round(cift.currentRoundTripTime * 1000);
				es.sonRtt = ms;
				parcalar.push(ms + ' ms');
				if (ms > 400) sinif = 'orta';
				if (enIyiRtt === null || ms < enIyiRtt) enIyiRtt = ms;
			}
		}
		if (gelen) {
			es.jitter = Math.round(gelen.jitter * 1000);
			const d = gelenFark(es, 'olcum', gelen, simdi);
			if (d) {
				if (d.kbps > 0) {
					es.sonKbps = d.kbps;
					ayrinti.push('gelen ' + es.sonKbps + ' kbps');
				}
				cozumGozcusu(es, 'mik', es.tr, d);
				calmaGozcusu(es, 'mik', es.ses, d);
				birikmeGozcusu(es, 'mik', d);
				es.alici = aliciOzeti(d, gelen, es.ses);
				es.pencere = (es.pencere || []).concat([d]).slice(-KALITE_PENCERESI);
				const k = kaliteHesapla(es.pencere);
				es.sonKayip = k.kayip != null ? Math.round(k.kayip * 1000) / 10 : null;
				es.sonGizleme = k.gizleme != null ? Math.round(k.gizleme * 1000) / 10 : null;
				if (k.kayip != null) ayrinti.push(yuzdeYaz(k.kayip) + ' kayıp');
				if (k.gizleme != null) ayrinti.push(yuzdeYaz(k.gizleme) + ' ses uyduruldu');
				if (k.olculdu) {
					ozet.olculen++;
					if (k.sinif === 'kotu') ozet.kotu.push(es.ad);
					else if (k.sinif === 'orta') ozet.orta.push(es.ad);
				}
				if (k.sinif) {
					parcalar.push(k.kayip >= 0.01 ? yuzdeYaz(k.kayip) + ' kayıp' : 'ses takılıyor');
					if (k.sinif === 'kotu') sinif = 'kotu';
					else if (sinif !== 'kotu') sinif = 'orta';
				}
			}
		}
		if (es.yayinSonKbps != null) {
			ayrinti.push(
				'paylaşım ' + es.yayinSonKbps + ' kbps' + (es.yayinSonKayip != null ? ', ' + yuzdeYaz(es.yayinSonKayip / 100) + ' kayıp' : '') + (es.yayinSonGizleme != null ? ', ' + yuzdeYaz(es.yayinSonGizleme / 100) + ' ses uyduruldu' : ''),
			);
		}
		if (redAnlasildi(es.tr, 'giden')) ayrinti.push('kayıplara karşı yedekli (RED)');
		// Giden ses: mikrofon gerçekten karşıya gidiyor mu? (Tek yönlü ses şüphesinde kanıt.)
		if (giden) {
			const onceki = es.gidenOlcum;
			const bayt = giden.bytesSent;
			if (onceki && simdi - onceki.zaman > 400) {
				const kbps = Math.round(((bayt - onceki.bayt) * 8) / (simdi - onceki.zaman));
				es.sonGiden = kbps;
				ayrinti.push('giden ' + kbps + ' kbps');
				if (kbps === 0 && gidenIz && !mikSessizMi() && simdi - (es.baglandiZaman || 0) > 6000) {
					es.sifirGiden = (es.sifirGiden || 0) + 1;
					// Tek tük sıfır olabilir; art arda üç ölçüm (~6 sn) gerçek sorundur.
					if (es.sifirGiden >= 3) {
						parcalar.push('mikrofon gitmiyor');
						sinif = 'kotu';
						ozet.mikSorun = true;
						if (es.sifirGiden === 3) taniGonder({ olay: 'mik-gitmiyor', es: es.ad, iz: !!es.tr.sender.track, yon: es.tr.currentDirection });
					}
				} else es.sifirGiden = 0;
			}
			es.gidenOlcum = { zaman: simdi, bayt };
		}
		// "Ses geliyor ama çalmıyor" ile "ses hiç gelmiyor"u ayır.
		if (es.ses && es.ses.srcObject && es.ses.paused && !es.ses.muted) {
			parcalar.push('⚠ çalmıyor');
			if (sinif !== 'kotu') sinif = 'orta';
		}
		if (!parcalar.length) continue;
		// Renk: TURN (relay) üzerinden bağlananlar turuncu; ciddi sorun (kırmızı) her zaman öne geçer.
		esIstatistikYaz(es, parcalar.join(' · '), sinif !== 'kotu' && es.sonTip === 'TURN' ? 'turn' : sinif);
		ayrinti.push('titreşim ' + (es.jitter != null ? es.jitter + ' ms' : '?'), 'gönderim tavanı ' + gonderimHizi() + ' kbps');
		es.istatistik.title = parcalar.concat(ayrinti.filter((x) => !parcalar.includes(x))).join(' · ') + ' (Opus VBR: ağ izin verdiği kadarını kullanır)';
	}
	if (enIyiRtt !== null) ozet.metin = (turnVar ? 'TURN' : 'P2P') + ' · ' + enIyiRtt + ' ms';
	sesPaneliCiz(ozet);
	debugCiz();
}

// ---------------------------------------------------------------- debug paneli
//
// Kanaldaki her kişiyle aramızdaki bağlantı (N kişide N − 1 satır): birlikte kanalda olduğumuz sürede toplam
// paket kaybı, oranı ve ortalama ping. Gelenleri kendimiz sayarız; gönderdiklerimizin kaybını karşı taraf
// bildirir (RTCP).

// Aramızda akan her şey (konuşma, paylaşılan ses ve ekran). Kayıp sayacı azalabilir: geç gelen paket önce
// kayıp sayılmıştır.
function toplamBiriktir(es, rapor) {
	const t = es.toplam;
	const topla = (yon, id, alinan, kayip) => {
		const onceki = es.sayaclar.get(id) || { alinan: 0, kayip: 0 };
		t[yon].alinan += alinan - onceki.alinan;
		t[yon].kayip += kayip - onceki.kayip;
		es.sayaclar.set(id, { alinan, kayip });
	};
	let gecikme = seciliCift(rapor)?.cift.currentRoundTripTime;
	rapor.forEach((r, id) => {
		if (r.type === 'inbound-rtp') topla('gelen', id, r.packetsReceived, r.packetsLost);
		else if (r.type === 'outbound-rtp') {
			const kayip = rapor.get(r.remoteId)?.packetsLost ?? es.sayaclar.get(id)?.kayip ?? 0;
			topla('giden', id, r.packetsSent - kayip, kayip);
		} else if (r.type === 'remote-inbound-rtp') gecikme ??= r.roundTripTime; // Safari adres çiftinde vermiyor
	});
	if (gecikme != null) {
		t.ping += gecikme * 1000;
		t.pingSayisi++;
	}
}

let debugOncekiOdak = null;
function debugAc() {
	cekmeceleriKapat();
	debugOncekiOdak = document.activeElement;
	$('debug-tablo').hidden = true;
	$('debug').hidden = false;
	$('debug-kapat').focus();
	debugCiz();
}
function debugKapat() {
	if ($('debug').hidden) return;
	$('debug').hidden = true;
	if (debugOncekiOdak && debugOncekiOdak.focus) debugOncekiOdak.focus();
}
// Açıkken her ölçümde (istatistikTuru) yenilenir; kanaldan çıkınca son tablo ekranda kalır.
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
const paketSayisi = (y) => y.alinan + y.kayip;
const kayipSayisi = (y) => Math.max(0, y.kayip);
const kayipOrani = (y) => kayipSayisi(y) / Math.max(1, paketSayisi(y));
const oranYaz = (y) => '%' + (kayipOrani(y) * 100).toLocaleString('tr-TR', { maximumFractionDigits: 2 });
const sayiYaz = (n) => n.toLocaleString('tr-TR');
function debugSatiri({ ad, toplam: { gelen, giden, ping, pingSayisi } }) {
	const toplam = { alinan: gelen.alinan + giden.alinan, kayip: gelen.kayip + giden.kayip };
	const kisi = el('td');
	const kayip = el('td', null, '—');
	const oran = el('td', null, '—');
	kisi.append(el('b', null, ad));
	if (paketSayisi(toplam)) {
		for (const [yon, y] of Object.entries({ gelen, giden })) kisi.append(el('small', null, `${yon}: ${sayiYaz(kayipSayisi(y))} / ${sayiYaz(paketSayisi(y))} (${oranYaz(y)})`));
		kayip.textContent = sayiYaz(kayipSayisi(toplam));
		kayip.append(el('small', null, `/ ${sayiYaz(paketSayisi(toplam))}`));
		oran.textContent = oranYaz(toplam);
		oran.className = kayipOrani(toplam) >= 0.05 ? 'kotu' : kayipOrani(toplam) >= 0.01 ? 'orta' : '';
	}
	const satir = el('tr');
	satir.append(kisi, kayip, oran, el('td', null, pingSayisi ? `${Math.round(ping / pingSayisi)} ms` : '—'));
	return satir;
}
$('kart-debug').addEventListener('click', debugAc);
$('ses-baglanti-ac').addEventListener('click', debugAc);
$('debug-kapat').addEventListener('click', debugKapat);
$('debug').addEventListener('click', (e) => {
	if (e.target === $('debug')) debugKapat();
});

// Teşhis: 10 saniyede bir kendi ses durumunu sunucuya bildirir (sunucu YALNIZCA günlüğe yazar;
// "ses gelmiyor" şikayetinde cihazın ne gördüğünü uzaktan okumak için).
let taniZamanlayici = null;
function taniGonder(veri) {
	if (bagliyim) gonder({ type: 'tani', veri });
}

async function adayOzeti(pc) {
	const yerel = {};
	const uzak = {};
	try {
		const rapor = await pc.getStats();
		rapor.forEach((r) => {
			const anahtarAd = (r.candidateType || '?') + (r.protocol ? '/' + r.protocol : '');
			if (r.type === 'local-candidate') yerel[anahtarAd] = (yerel[anahtarAd] || 0) + 1;
			if (r.type === 'remote-candidate') uzak[anahtarAd] = (uzak[anahtarAd] || 0) + 1;
		});
	} catch {
		return null;
	}
	return { yerel, uzak };
}

async function taniVeri() {
	const liste = [];
	for (const [ad, es] of esler) {
		const pc = es.pc;
		const tr = es.tr;
		liste.push({
			ad,
			oturum: es.oturum,
			durum: pc ? pc.connectionState : null,
			ice: pc ? pc.iceConnectionState : null,
			sinyal: pc ? pc.signalingState : null,
			teklifEden: es.teklifci,
			yon: tr ? tr.direction : null,
			anlasilanYon: tr ? tr.currentDirection || null : null,
			gonderenIz: !!(tr && tr.sender && tr.sender.track),
			caliyor: es.ses ? !es.ses.paused : null,
			kbps: es.sonKbps ?? null,
			giden: es.sonGiden ?? null,
			kayip: es.sonKayip ?? null,
			gizleme: es.sonGizleme ?? null,
			tip: es.sonTip || null,
			rtt: es.sonRtt ?? null,
			kurtarma: es.kurtarma,
			// Kayıplara karşı yedek: bizim gönderdiğimiz mikrofon/paylaşım RED'li mi; bu eşte bırakıldı mı.
			red: { mik: !!es.tr && redAnlasildi(es.tr, 'giden'), yayin: !!es.trSes && redAnlasildi(es.trSes, 'giden'), birakildi: !!es.redKapali },
			// Konuşmasının alıcı tarafı: tampon (gecikmeye eklenen) ve hedefi (ms), titreşim, paket/sn,
			// çözülüyor mu, çalıyor mu.
			alici: es.alici || null,
			// Onun paylaşımının sesi (paylaşıyorsa): gelen bit hızı, kayıp, uydurulan ses ve alıcı tarafı.
			yayinGelen: es.yayinSonKbps != null ? { kbps: es.yayinSonKbps, kayip: es.yayinSonKayip ?? null, gizleme: es.yayinSonGizleme ?? null, ...(es.yayinAlici || {}) } : null,
			// Paylaştığım ses bu eşe: bit hızı, saniyedeki paket (düzenli gönderimde 50).
			yayinGiden: es.yayinGiden || null,
			// Paylaştığım ekran bu eşe: bit hızı (kbps), çözünürlük, kare/sn, sınırlayan (cpu, bandwidth),
			// tavan (kbps).
			goruntuGiden: es.goruntuGiden || null,
			yayinKanali: !!(es.trSes && es.trGoruntu),
			izliyor: es.izliyor,
			izliyorum: es.izliyorum,
			adaylar: pc ? await adayOzeti(pc) : null,
		});
	}
	const iz = mikrofon && mikrofon.getAudioTracks()[0];
	let micAyarlar = null;
	try {
		const s = iz && iz.getSettings ? iz.getSettings() : null;
		if (s) micAyarlar = { aygit: String(iz.label || '').slice(0, 60), aec: s.echoCancellation ?? null, ns: s.noiseSuppression ?? null, agc: s.autoGainControl ?? null, kanal: s.channelCount ?? null, ornekHizi: s.sampleRate ?? null, kulaklik: telefonKulaklik ? telefonKulaklik.kulaklik : null };
		// Mikrofonun yolu: RNNoise çalışıyor mu, son ölçüm (konuşma olasılığı, bastırmadan önce/sonra ve
		// eşikten önceki seviye, kapı açık mı), konuşma eşiği (%).
		if (micAyarlar) micAyarlar.yol = { rnnoise: !!(mikIslem && mikIslem.dugum), olcum: mikIslem && mikIslem.olcum ? mikIslem.olcum : null, esik: ayar.esik, seviye: ayar.mikSeviye };
	} catch {}
	return {
		ua: navigator.userAgent.slice(0, 110),
		// Sayfa: önde mi, ekran açık tutuluyor mu, (Android) arka plan sesi, ses bağlamının gecikmesi.
		sayfa: {
			gorunur: document.visibilityState,
			ekranAcik: !!ekranKilidi,
			arkaPlanSesi: arkaPlanSesi ? (arkaPlanSesi.oge.paused ? (arkaPlanSesi.sistemDurdurdu ? 'baska-uygulama-durdurdu' : 'duruyor') : 'caliyor') : null,
			baglamGecikmeMs: baglam && baglam.outputLatency != null ? Math.round(((baglam.baseLatency || 0) + baglam.outputLatency) * 1000) : null,
			// Gelen sesin tampondan sonra çalınana kadarki gecikmesi (çıkış yolu; tarayıcı veriyorsa).
			oynatmaGecikmesiMs,
		},
		kanal: sesKanal,
		mikrofon: !!mikrofon,
		mikBirakildi,
		mikAcik: !mikSessizMi(),
		mikDurum: iz ? iz.readyState : null,
		micAyarlar,
		kazanc: ayar.mikSeviye,
		kalite: gonderimHizi(),
		// Paylaşım kalitesi: paylaşılan sesin şu anki tavanı (kbps); kayıplara karşı yedek isteği
		// (tarayıcı biliyor mu, mikrofonda, paylaşımda — sığdığı hızda mı). Gerçekte gönderilen eş başına:
		// red.mik / red.yayin. Ekranın gidişi eş başına: goruntuGiden.
		yayinKalite: yayinSesHizi(),
		redAyar: { destek: redDestegi(), mik: ayar.mikRed, yayin: ayar.yayinRed && yayinRedSigar() },
		sesBaglami: baglam ? baglam.state : null,
		iceSunucu: (ice.iceServers || []).map((s) => [].concat(s.urls || []).join('+')).join(',').slice(0, 200),
		yayin: yayinBilgisi(),
		yayinSes: await yayinSesiOzeti(),
		esler: liste,
	};
}

// Paylaşılan ses: kaynağı (ses aygıtı ya da ekran yakalaması), tarayıcının gerçekte uyguladığı ve
// (ses aygıtından paylaşımda) kanaldakilerin sesini çıkaranın durumu.
async function yayinSesiOzeti() {
	const iz = yayin.hamSes || yayin.ses;
	if (!iz) return null;
	const s = dene(() => iz.getSettings()) || {};
	const o = { kaynak: yayin.aygit ? 'aygit' : 'ekran', aygitAdi: String(yayin.aygitAdi || iz.label || '').slice(0, 60), durum: iz.readyState, kanal: s.channelCount ?? null, aec: s.echoCancellation ?? null };
	if (yayin.aygit) {
		const y = yayin.yanki;
		o.cikarici = y ? { gidiyor: yayin.ses === y.iz, yuva: y.referans.size, suzgecler: [...y.suzgecler.values()], ...((await yankiOzeti(y)) || {}), denemeler: y.denemeler.slice(-4), sondaMs: y.sondalar.slice(), cikisMs: y.ac && y.ac.outputLatency != null ? Math.round(y.ac.outputLatency * 1000) : null } : null;
	}
	return o;
}

function taniBaslat() {
	if (taniZamanlayici) return;
	taniZamanlayici = setInterval(() => {
		if (sesKanal && bagliyim) taniVeri().then(taniGonder).catch(() => {});
	}, 10000);
}
function taniDurdur() {
	clearInterval(taniZamanlayici);
	taniZamanlayici = null;
}
