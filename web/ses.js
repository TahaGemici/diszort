// Sayfanın sesi: ses bağlamı, seviye ölçer, bildirim sesleri; telefonda ekranı ve sayfayı açık tutma.
'use strict';

// ---------------------------------------------------------------- ses bağlamı

// Sayfada tek AudioContext: ölçerler, mikrofonun yolu, paylaşımın yankı çıkarıcısı, bildirim sesleri. Tarayıcı onu ancak
// sayfaya dokunulunca çalıştırır; iOS arka planda durdurur. Durmuş bağlamdan geçen ses sessizdir: mikrofon ve paylaşım o
// sırada işlenmeden gider.
let baglam = null;
function sesBaglami() {
	if (!baglam) {
		baglam = new AudioContext();
		baglam.onstatechange = () => {
			gidenIzKur();
			izleriHerkeseBagla(); // paylaşılan ses de (bkz. yayin.ses)
		};
	}
	if (baglam.state !== 'running') baglam.resume().catch(() => {});
	return baglam;
}

// Akışın seviyesini 100 ms'de bir ölçer: geri(konuşuyor mu, seviye 0-1). Eşik -48 dBFS; susunca 350 ms sonra söner
// (kelime arasında yanıp sönmesin).
const seviyeOrani = (db) => Math.max(0, Math.min(1, (db + 60) / 50));
function seviyeOlcer(akis, geri) {
	const ac = sesBaglami();
	const kaynak = dene(() => ac.createMediaStreamSource(akis)); // Firefox, örnekleme hızı bağlamınkinden başka akışı almaz
	if (!kaynak) return { dur() {} };
	const analiz = ac.createAnalyser();
	analiz.fftSize = 1024;
	kaynak.connect(analiz);
	const veri = new Float32Array(analiz.fftSize);
	let sonSes = 0;
	const zaman = setInterval(() => {
		analiz.getFloatTimeDomainData(veri);
		const db = 10 * Math.log10(veri.reduce((t, x) => t + x * x, 0) / veri.length + 1e-10);
		if (db > -48) sonSes = Date.now();
		geri(Date.now() - sonSes < 350, seviyeOrani(db));
	}, 100);
	return {
		dur() {
			clearInterval(zaman);
			kaynak.disconnect();
			geri(false, 0);
		},
	};
}

// ---------------------------------------------------------------- bildirim sesleri

const SESLER = {
	giris: [523.25, 783.99],
	cikis: [783.99, 523.25],
	'kisi-girdi': [659.25, 880],
	'kisi-cikti': [880, 659.25],
	sessiz: [392],
	acik: [587.33],
	kapi: [740, 740],
};
// Yalnızca bağlam zaten çalışıyorsa (sesli kanala girildiyse).
function sesCal(tur) {
	if (!ayar.sesler || baglam?.state !== 'running') return;
	SESLER[tur].forEach((frekans, i) => {
		const t = baglam.currentTime + 0.02 + i * (tur === 'kapi' ? 0.16 : 0.09);
		const osc = baglam.createOscillator();
		const kazanc = baglam.createGain();
		osc.frequency.value = frekans;
		kazanc.gain.setValueAtTime(0, t);
		kazanc.gain.linearRampToValueAtTime(0.06, t + 0.015);
		kazanc.gain.exponentialRampToValueAtTime(0.0001, t + 0.17);
		osc.connect(kazanc);
		kazanc.connect(baglam.destination);
		osc.start(t);
		osc.stop(t + 0.2);
	});
}

// ---------------------------------------------------------------- telefon: ekran ve sayfa açık kalsın

// Sesli kanaldayken ekran kendiliğinden kapanmaz: telefon, kilit ekranında sayfayı askıya alabilir. Sayfa gizlenince
// tarayıcı kilidi bırakır; öne gelince ve dokununca yeniden istenir.
let ekranKilidi = null; // istenirken true
async function ekraniAcikTut() {
	if (!sesKanal || !dokunmatik() || ekranKilidi || !navigator.wakeLock || document.visibilityState !== 'visible') return;
	ekranKilidi = true;
	const kilit = await navigator.wakeLock.request('screen').catch(() => null); // pil tasarrufu: verilmeyebilir
	kilit?.addEventListener('release', () => (ekranKilidi = null));
	ekranKilidi = kilit;
	if (!sesKanal) kilit?.release();
}

// Android arka plandaki sayfayı birkaç saniyede dondurur; yalnızca kayıt yapan ya da ses çalan uygulama sürer. WebRTC'nin
// gelen sesi bunun için sayılmaz, susturulunca mikrofon da kapalıdır: kanaldayken döngüde sessiz bir ses çalınır, bildirimde
// bir oynatıcı görünür. Oradaki "duraklat" bir şey yapmaz (kulaklıkların "konuşunca duraklat"ı da bunu gönderir). Başka
// uygulama çalmaya başlayınca (müzik, arama) sistem bu sesi durdurur: geri alınmaz ki onunki kesilmesin; kanala yeniden
// girince ya da bildirimdeki "oynat"la sürer.
let arkaPlanSesi = null; // sessiz <audio>
let arkaPlanDurduruldu = false; // sistem durdurdu
function arkaPlandaTut(basla = false) {
	if (!sesKanal || !ANDROID) return;
	if (!arkaPlanSesi) {
		// 10 sn sessizlik (8 kHz, 16 bit, tek kanal); 5 sn'den kısa sesler bildirim açmaz.
		const n = 160000;
		const wav = ['RIFF', new Uint32Array([36 + n]), 'WAVEfmt ', new Uint32Array([16, 0x10001, 8000, 16000, 0x100002]), 'data', new Uint32Array([n]), new Uint8Array(n)];
		arkaPlanSesi = el('audio');
		arkaPlanSesi.src = URL.createObjectURL(new Blob(wav, { type: 'audio/wav' }));
		arkaPlanSesi.loop = true;
		arkaPlanSesi.onpause = () => {
			arkaPlanDurduruldu = true;
			medyaOturumu();
		};
		arkaPlanSesi.onplaying = () => {
			arkaPlanDurduruldu = false;
			medyaOturumu();
		};
		$('ses-akislari').append(arkaPlanSesi);
	}
	if (basla) medyaOturumu();
	if (basla || !arkaPlanDurduruldu) arkaPlanSesi.play().catch(() => {});
}
function arkaPlaniBirak() {
	if (!arkaPlanSesi) return;
	arkaPlanSesi.onpause = arkaPlanSesi.onplaying = null;
	arkaPlanSesi.pause();
	URL.revokeObjectURL(arkaPlanSesi.src);
	arkaPlanSesi.remove();
	arkaPlanSesi = null;
	arkaPlanDurduruldu = false;
	medyaOturumu();
}
// Bildirimdeki oynatıcı: kanalın adı, oynat/duraklat.
function medyaOturumu() {
	const ms = navigator.mediaSession;
	if (!ms) return;
	const acik = !!arkaPlanSesi;
	ms.metadata = acik ? new MediaMetadata({ title: kanalAdi(sesKanal), artist: 'Diszort · sesli kanaldasın', artwork: [{ src: '/favicon.ico', sizes: '48x48' }] }) : null;
	ms.playbackState = !acik ? 'none' : arkaPlanSesi.paused ? 'paused' : 'playing';
	ms.setActionHandler('play', acik ? () => arkaPlandaTut(true) : null);
	ms.setActionHandler('pause', acik ? medyaOturumu : null);
}
