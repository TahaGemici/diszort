// Gelen ses.
'use strict';

// ---------------------------------------------------------------- gelen ses

function uzakSesBagla(es, iz) {
	if (!iz) return;
	let akis;
	try {
		akis = new MediaStream([iz]);
	} catch {
		return;
	}
	es.uzakAkis = akis;
	es.ses.srcObject = akis;
	esSesUygula(es);
	calmayiDene(es);
	if (es.olcer) es.olcer.dur();
	es.olcer = seviyeOlcer(akis, (konusuyor) => {
		es.konusuyor = konusuyor;
		konusmaGuncelle(es.ad, konusuyor && !es.susturuldu && !ayar.sagir);
	});
}

// Eşin ekran paylaşımının sesi (ekransız paylaşımda tek gelen budur): mikrofondan ayrı bir <audio>,
// ayrı seviye ve susturma (yayın kartında). Öğe bağlantı kurulurken çalmaya başlar (paylaşım yokken
// sessizdir): telefonda sonradan başlayan paylaşımın sesi için yeniden dokunmak gerekmez.
function uzakYayinSesiBagla(es, iz) {
	if (!iz) return;
	if (!es.yayinSesOgesi) es.yayinSesOgesi = sesOgesi('ses-akis yayin-akis');
	let akis;
	try {
		akis = new MediaStream([iz]);
		es.yayinSesOgesi.srcObject = akis;
	} catch {
		return;
	}
	if (es.yayinOlcer) es.yayinOlcer.dur();
	es.yayinOlcer = null;
	es.yayinAkis = akis;
	esSesUygula(es);
	calmayiDene(es);
	yayinOlceriAyarla(es);
}

// Eşin ekran görüntüsü: yayın kutucuğundaki <video>'ya bağlanır (görüntü gelince "bekleniyor" kalkar).
function uzakGoruntuBagla(es, iz) {
	if (!iz) return;
	es.uzakGoruntu = iz;
	iz.onmute = iz.onunmute = () => yayinlarCiz();
	if (es.goruntuOgesi) dene(() => (es.goruntuOgesi.srcObject = new MediaStream([iz])));
	yayinlarCiz();
}

const gelenSesler = (es) => [es.ses, es.yayinSesOgesi].filter((a) => a && a.srcObject);

function esSesUygula(es) {
	if (!es.ses) return;
	es.ses.muted = ayar.sagir || es.susturuldu;
	es.ses.volume = Math.max(0, Math.min(1, es.seviye / 100));
	if (es.yayinSesOgesi) {
		// Paylaşılan ses ayrı bir kişi gibi: sağırken ya da onu susturduysan susar; paylaşanın
		// mikrofonunu susturmak onu etkilemez.
		es.yayinSesOgesi.muted = ayar.sagir || es.yayinSusturuldu;
		es.yayinSesOgesi.volume = Math.max(0, Math.min(1, es.yayinSeviye / 100));
	}
	for (const a of [es.ses, es.yayinSesOgesi]) {
		if (a && ayar.cikisId && typeof a.setSinkId === 'function' && a.sinkId !== ayar.cikisId) a.setSinkId(ayar.cikisId).catch(() => {});
	}
	yankiReferansGuncelle();
	if (es.kutu) {
		es.kutu.classList.toggle('susturuldu', es.susturuldu);
		ikonKoy(es.susDugme, es.susturuldu ? 'hoparlor-kapali' : 'hoparlor');
		es.susDugme.classList.toggle('kapali', es.susturuldu);
		es.susDugme.title = es.susturuldu ? 'Bu kişinin sesini aç' : 'Bu kişiyi yalnızca kendin için sustur';
	}
}

// Tarayıcı sesi kendiliğinden başlatmazsa (Safari, telefon) görünen "Sesi başlat" düğmesi çıkar.
function calmayiDene(es) {
	const liste = gelenSesler(es);
	if (!liste.length) return;
	Promise.all(liste.map((a) => a.play().catch(() => {}))).then(sesAcDugmesiGuncelle);
}
function sesAcDugmesiGuncelle() {
	let bekleyen = 0;
	for (const es of esler.values()) for (const a of gelenSesler(es)) if (a.paused && !a.muted) bekleyen++;
	$('ses-ac').hidden = !sesKanal || !bekleyen;
}

// Telefon tarayıcıları sesi ancak bir kullanıcı etkileşiminden SONRA başlatır. Yalnızca sesli
// kanaldayken ve çalmayan ses varken dene: her dokunuşta bir şey çalmak iOS'ta arka plandaki müziği
// durdurabilir.
function sesleriAc() {
	if (!sesKanal) return;
	sesBaglami();
	for (const es of esler.values()) for (const a of gelenSesler(es)) if (a.paused && !a.muted) a.play().catch(() => {});
	for (const v of document.querySelectorAll('#yayinlar video')) if (v.paused && v.srcObject) v.play().catch(() => {});
	setTimeout(sesAcDugmesiGuncelle, 300);
}
$('ses-ac').addEventListener('click', sesleriAc);
document.addEventListener(
	'pointerdown',
	() => {
		if (!sesKanal) return;
		sesleriAc();
		ekranAcikTut(); // bazı tarayıcılar kilidi ancak bir dokunuştan sonra verir
		arkaPlandaTut(); // sayfa yeniden yüklendiyse sessiz ses ancak dokununca başlar
	},
	{ passive: true },
);

// Telefonda sesli kanaldayken ekran kendiliğinden kapanmaz (Screen Wake Lock). Telefon tarayıcıları
// kilit ekranında ya da arka planda sayfayı askıya alabilir: ses durur, bağlantılar kopar (mikrofon
// açıkken tarayıcı sayfayı canlı tutar, ama susturulmuşken mikrofon kapalıdır). Sayfa gizlenince
// tarayıcı kilidi kendisi bırakır; öne gelince ve her dokunuşta yeniden alınır. Masaüstünde alınmaz.
let ekranKilidi = null;
let ekranKilidiIsteniyor = false;
async function ekranAcikTut() {
	if (!sesKanal || !dokunmatik() || ekranKilidi || ekranKilidiIsteniyor || document.visibilityState !== 'visible') return;
	if (!navigator.wakeLock || typeof navigator.wakeLock.request !== 'function') return;
	ekranKilidiIsteniyor = true;
	try {
		const kilit = await navigator.wakeLock.request('screen');
		if (!sesKanal) {
			kilit.release().catch(() => {});
			return;
		}
		ekranKilidi = kilit;
		kilit.addEventListener('release', () => {
			if (ekranKilidi === kilit) ekranKilidi = null;
		});
	} catch {
		// Pil tasarrufu ya da izin yok: ekran yine kendiliğinden kapanabilir.
	} finally {
		ekranKilidiIsteniyor = false;
	}
}
function ekranKilidiniBirak() {
	const kilit = ekranKilidi;
	ekranKilidi = null;
	if (kilit) kilit.release().catch(() => {});
}

// Android'de arka planda çalışma. Android, arka plandaki uygulamayı (Chrome'u da) birkaç saniye
// içinde dondurur; yalnızca kayıt (açık mikrofon) ya da oynatma bildirimi olan uygulama sürer.
// Susturulmuşken mikrofon kapalı olduğundan sayfa donuyordu: ses kesiliyor, bağlantılar kopuyordu.
// WebRTC'nin gelen sesi tarayıcıya "oynatma" sayılmaz; bu yüzden sesli kanaldayken döngüde sessiz bir
// ses çalınır: tarayıcı bildirimde bir oynatıcı gösterir ve sayfayı arka planda (ekran kilitliyken
// de) çalıştırır. Bildirimdeki duraklat bir şey yapmaz (kulaklıkların "konuşunca duraklat" gibi
// özellikleri de bunu gönderir; sesi kesmemeli). Başka bir uygulama sesi alırsa (müzik, arama)
// tarayıcı bu sesi durdurur: geri alınmaz, o uygulamanın sesi kesilmesin; kanala yeniden girince ya
// da bildirimden "oynat"la sürer.
const androidMi = () => /Android/i.test(navigator.userAgent || '');
let arkaPlanSesi = null; // { oge, adres, sistemDurdurdu }
function sessizWav(sn = 10, hiz = 8000) {
	// 16 bit, tek kanal, tam sessizlik. 5 saniyeden kısa sesler tarayıcıda bildirim açmaz.
	const n = sn * hiz;
	const b = new ArrayBuffer(44 + n * 2);
	const v = new DataView(b);
	const yaz = (o, s) => {
		for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));
	};
	yaz(0, 'RIFF');
	v.setUint32(4, 36 + n * 2, true);
	yaz(8, 'WAVE');
	yaz(12, 'fmt ');
	v.setUint32(16, 16, true);
	v.setUint16(20, 1, true); // PCM
	v.setUint16(22, 1, true); // tek kanal
	v.setUint32(24, hiz, true);
	v.setUint32(28, hiz * 2, true);
	v.setUint16(32, 2, true);
	v.setUint16(34, 16, true);
	yaz(36, 'data');
	v.setUint32(40, n * 2, true);
	return new Blob([b], { type: 'audio/wav' });
}
// ilk: kanala girerken (ya da bildirimden "oynat"): sistem durdurduysa da yeniden başlat; bildirimdeki
// kanal adı da güncellenir (kanal değiştirirken öğe kalır).
function arkaPlandaTut(ilk = false) {
	if (!sesKanal || !dokunmatik() || !androidMi()) return;
	try {
		if (ilk && arkaPlanSesi) medyaOturumuKur();
		if (!arkaPlanSesi) {
			const oge = document.createElement('audio');
			const adres = URL.createObjectURL(sessizWav());
			const k = { oge, adres, sistemDurdurdu: false, birakiliyor: false };
			oge.src = adres;
			oge.loop = true;
			oge.preload = 'auto';
			oge.setAttribute('playsinline', '');
			oge.addEventListener('pause', () => {
				if (!k.birakiliyor) k.sistemDurdurdu = true;
				medyaOturumuDurumu();
			});
			oge.addEventListener('playing', () => {
				k.sistemDurdurdu = false;
				medyaOturumuDurumu();
			});
			$('ses-akislari').append(oge);
			arkaPlanSesi = k;
			medyaOturumuKur();
		}
		const k = arkaPlanSesi;
		if (k.oge.paused && (ilk || !k.sistemDurdurdu)) k.oge.play().catch(() => {});
	} catch {}
}
function arkaPlanBirak() {
	const k = arkaPlanSesi;
	arkaPlanSesi = null;
	if (k) {
		k.birakiliyor = true;
		dene(() => {
			k.oge.pause();
			k.oge.removeAttribute('src');
			k.oge.load();
			k.oge.remove();
		});
		dene(() => URL.revokeObjectURL(k.adres));
	}
	medyaOturumuKapat();
}
function medyaOturumuKur() {
	const ms = navigator.mediaSession;
	if (!ms) return;
	try {
		if (typeof MediaMetadata === 'function') {
			ms.metadata = new MediaMetadata({
				title: kanalAdi(sesKanal) || 'Sesli kanal',
				artist: 'Diszort · sesli kanaldasın',
				artwork: [
					{ src: '/favicon.svg', sizes: 'any', type: 'image/svg+xml' },
					{ src: '/favicon.ico', sizes: '48x48', type: 'image/x-icon' },
				],
			});
		}
	} catch {}
	const isleyici = (eylem, fn) => dene(() => ms.setActionHandler(eylem, fn));
	isleyici('play', () => arkaPlandaTut(true));
	isleyici('pause', () => medyaOturumuDurumu()); // bilerek bir şey yapmaz (bkz. yukarıda)
	medyaOturumuDurumu();
}
function medyaOturumuDurumu() {
	const ms = navigator.mediaSession;
	if (!ms || !arkaPlanSesi) return;
	dene(() => (ms.playbackState = arkaPlanSesi.oge.paused ? 'paused' : 'playing'));
}
function medyaOturumuKapat() {
	const ms = navigator.mediaSession;
	if (!ms) return;
	dene(() => {
		ms.metadata = null;
		ms.playbackState = 'none';
	});
	for (const eylem of ['play', 'pause']) dene(() => ms.setActionHandler(eylem, null));
}

// Telefon arka plandan dönünce: ses bağlamını uyandır (iOS 'interrupted' yapar), durmuş gelen
// sesleri yeniden çal, arka planda biten (ya da başka uygulama/telefon araması yüzünden
// açılamayan) mikrofonu yeniden al, bozulan bağlantıları beklemeden onar.
function sesUyandir() {
	if (!sesKanal) return;
	ekranAcikTut();
	arkaPlandaTut();
	sesBaglami();
	const iz = mikrofon && mikrofon.getAudioTracks()[0];
	const mikMesgul = !mikrofon && (mikHatasi === 'Mikrofon başka bir uygulamada kullanılıyor' || mikHatasi === 'Mikrofon açılamadı');
	if ((iz && iz.readyState === 'ended') || mikMesgul) mikrofonBitti();
	for (const es of esler.values()) for (const a of gelenSesler(es)) if (a.paused && !a.muted) a.play().catch(() => {});
	setTimeout(sesAcDugmesiGuncelle, 300);
	kurtarmaTuru();
}

// Ses bağlamı: seviye ölçümü, mikrofon kazancı ve bildirim sesleri için tek bir AudioContext
// (her katılımcıya ayrı bağlam açılsa tarayıcının bağlam sınırına takılırdı).
let baglam = null;
function sesBaglami() {
	try {
		if (!baglam || baglam.state === 'closed') {
			baglam = new AudioContext();
			baglam.onstatechange = baglamDurumuDegisti;
		}
		if (baglam.state === 'suspended' || baglam.state === 'interrupted') baglam.resume().catch(() => {});
	} catch {
		baglam = null;
	}
	return baglam;
}
// Bağlam durdu → kazanç zincirinden (ve paylaşımdaki çıkarıcıdan) vazgeç (ham iz); yeniden
// çalıştı → zinciri kur.
function baglamDurumuDegisti() {
	yankiBaglamDegisti();
	if (!mikrofon) return;
	const calisiyor = baglam && baglam.state === 'running';
	if (calisiyor !== !!mikIslem) gidenIzKur();
}

// Ses seviyesi ölçer: yalnızca ölçer, çalınan/gönderilen ses buradan geçmez. Konuşma eşiği
// -48 dBFS, susunca 350 ms sonra söner (kelime arasında yanıp sönmesin).
function seviyeOlcer(akis, geri) {
	const ac = sesBaglami();
	if (!ac || !akis) return { dur() {} };
	let kaynak;
	let analiz;
	try {
		kaynak = ac.createMediaStreamSource(akis);
		analiz = ac.createAnalyser();
		analiz.fftSize = 1024;
		kaynak.connect(analiz);
	} catch {
		return { dur() {} };
	}
	const veri = new Float32Array(analiz.fftSize);
	let sonSes = 0;
	const zaman = setInterval(() => {
		analiz.getFloatTimeDomainData(veri);
		let t = 0;
		for (const x of veri) t += x * x;
		const db = t > 0 ? 10 * Math.log10(t / veri.length) : -100;
		const simdi = Date.now();
		if (db > -48) sonSes = simdi;
		geri(simdi - sonSes < 350, Math.max(0, Math.min(1, (db + 60) / 50)));
	}, 100);
	return {
		dur() {
			clearInterval(zaman);
			dene(() => kaynak.disconnect());
			geri(false, 0);
		},
	};
}

function kendiSeviye(konusuyor, seviye) {
	const acik = !mikSessizMi();
	konusmaGuncelle(benimAdim, konusuyor && acik);
	const dolgu = $('ben-ses-satir').querySelector('.seviye-cubuk > div');
	if (dolgu) dolgu.style.width = (acik ? Math.round(seviye * 100) : 0) + '%';
	if (!$('ayarlar').hidden && !denemeMik && !(mikIslem && mikIslem.dugum)) $('ayar-olcer-dolgu').style.width = Math.round(seviye * 100) + '%';
}

// Konuşma göstergesi: eş kutusu, kenar çubuğundaki kanal üyesi ve (bensem) kullanıcı kartı.
function konusmaGuncelle(ad, konusuyor) {
	if (!ad) return;
	if (konusuyor === konusanlar.has(ad)) return;
	if (konusuyor) konusanlar.add(ad);
	else konusanlar.delete(ad);
	const es = esler.get(ad);
	if (es && es.kutu) es.kutu.classList.toggle('konusuyor', konusuyor);
	if (ad === benimAdim) {
		$('ben-ses-satir').classList.toggle('konusuyor', konusuyor);
		$('ben-avatar').classList.toggle('konusuyor', konusuyor);
	}
	for (const e of $('ses-kanallari').querySelectorAll('.ses-uyesi')) if (e.dataset.ad === ad) e.classList.toggle('konusuyor', konusuyor);
}

// Sunucudan gelen sessiz/sağır durumu (eş kutusundaki simge).
function sesDurumuGeldi(ad, d) {
	const onceki = sesDurumlari.get(ad) || {};
	sesDurumlari.set(ad, { ...onceki, ...d });
	const es = esler.get(ad);
	if (es) esDurumIkonlariCiz(es);
}
