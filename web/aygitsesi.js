// Paylaşılan sesin bir ses aygıtından alınması: ekranla birlikte ses vermeyen tarayıcılar (Firefox, Safari).
'use strict';

// Bilgisayarın sesi Linux'ta PulseAudio/PipeWire'ın "Monitor of <çıkış>" aygıtıdır (Windows'ta "Stereo Karışımı", Mac'te
// BlackHole gibi sanal bir aygıt). Bilgisayarda çalan her şeyi, kanaldakilerin konuşmasını da duyar: bu sayfanın çaldığı
// ondan çıkarılır (cikarici.js).
const BILGISAYAR_SESI = /monit|izleyici|stereo ?mix|stereo karı|what ?u ?hear|loopback|blackhole|soundflower|vb-audio|cable output|voicemeeter/i;
const GIRIS_KAPANMA_MS = 500; // tarayıcının bırakılan ses girişini gerçekten kapatması
const AYGIT_HATALARI = {
	NotAllowedError: 'Ses aygıtına izin verilmedi.',
	NotFoundError: 'Ses aygıtı bulunamadı.',
	OverconstrainedError: 'Ses aygıtı bulunamadı.',
};

let aygitIstegi = null; // açılmakta olan aygıt; paylaşım durdurulunca vazgeçilir

// Tarayıcının çaldığı çıkışın "Monitor"u paylaşılır; bulunamazsa sorulur.
async function aygittanPaylas() {
	let girisler = await sesAygitlari('audioinput');
	if (!girisler.some((a) => a.label)) {
		// Adlar izin verilmeden gizlidir (mikrofonsuz dinlerken).
		const izin = await navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => null);
		akisiDurdur(izin);
		if (izin) await bekle(GIRIS_KAPANMA_MS);
		girisler = await sesAygitlari('audioinput');
	}
	const aygit = await bilgisayarSesiBul(girisler);
	if (!sesKanal) return;
	if (aygit) aygitSesiniPaylas({ id: aygit.deviceId, ad: aygit.label });
	else sesKaynagiSor(girisler);
}
async function bilgisayarSesiBul(girisler) {
	const cikislar = await sesAygitlari('audiooutput');
	const cikis = cikislar.find((a) => a.deviceId === ayar.cikisId) || cikislar[0]; // Firefox varsayılanı başta verir
	const adaylar = girisler.filter((a) => BILGISAYAR_SESI.test(a.label));
	return girisler.find((a) => cikis && a.label === 'Monitor of ' + cikis.label) || (adaylar.length === 1 && adaylar[0]);
}

// Bilgisayarın sesi gibi görünen aygıtlar başta, mikrofonun sonda; en son seçilen hâlâ takılıysa o seçili gelir.
function sesKaynagiSor(girisler) {
	const mikId = mikrofon?.getAudioTracks()[0].getSettings().deviceId;
	const secim = $('ses-kaynagi-aygit');
	const [bilgisayar, mik, diger] = [[], [], []];
	girisler.forEach((a, i) => {
		const ad = a.label || `Ses aygıtı ${i + 1}`;
		const bilgisayarMi = BILGISAYAR_SESI.test(ad);
		const mikMi = a.deviceId === mikId;
		const o = secenek(a.deviceId, bilgisayarMi ? `Bilgisayarın sesi · ${ad}` : mikMi ? `${ad} · mikrofonun` : ad);
		o.dataset.ad = ad;
		(bilgisayarMi ? bilgisayar : mikMi ? mik : diger).push(o);
	});
	const secenekler = [...bilgisayar, ...diger, ...mik];
	secim.replaceChildren(...(secenekler.length ? secenekler : [secenek('', 'Ses aygıtı bulunamadı')]));
	if (secenekler.some((o) => o.value === ayar.yayinAygitId)) secim.value = ayar.yayinAygitId;
	secim.disabled = $('ses-kaynagi-paylas').disabled = !secenekler.length;
	$('ses-kaynagi-ipucu').hidden = bilgisayar.length > 0;
	pencereAc('ses-kaynagi');
	secim.focus();
}
$('ses-kaynagi-paylas').addEventListener('click', () => {
	const [secili] = $('ses-kaynagi-aygit').selectedOptions;
	ayar.yayinAygitId = secili.value;
	ayarKaydet();
	pencereKapat('ses-kaynagi');
	aygitSesiniPaylas({ id: secili.value, ad: secili.dataset.ad });
});

// Aygıtın sesini paylaş: süren ekran paylaşımına eklenir, yoksa ekransız paylaşım başlar. Paylaşılan aygıtın kendisi
// verilirse yakalama yeniden açılır (bkz. yakalamayiTazele).
//
// Firefox sayfanın ilk açtığı ses girişini asıl girişi yapar; sonradan açılan ayrı bir arabellekten (saat farkı
// düzeltmesi) geçer: mikrofon açıkken başlatılan paylaşım 0,8-0,9 sn gecikiyor, saniyelerce kopuyordu. Bu yüzden mikrofon
// bir an bırakılır, aygıt açılır, mikrofon geri alınır (konuşmada ~0,5 sn boşluk).
async function aygitSesiniPaylas(aygit) {
	if (aygitIstegi) return;
	const istek = (aygitIstegi = {});
	const tazele = yayin.aygit === aygit;
	let akis = null;
	let hata = null;
	if (tazele) yayinSesiniBirak();
	if (tazele || (FIREFOX && mikrofon)) {
		mikBeklesin = true;
		mikrofonuUydur();
		await bekle(GIRIS_KAPANMA_MS);
	}
	try {
		if (aygitIstegi === istek) akis = await navigator.mediaDevices.getUserMedia({ audio: { ...ISLEMESIZ_SES, deviceId: { exact: aygit.id }, channelCount: { ideal: 2 }, sampleRate: { ideal: 48000 } } });
	} catch (h) {
		hata = h;
	}
	mikBeklesin = false;
	mikrofonuUydur();
	const iz = akis?.getAudioTracks()[0];
	const cikarici = iz && (await cikariciKur(iz));
	if (aygitIstegi !== istek) {
		cikarici?.kapat();
		return akisiDurdur(akis); // bu arada paylaşım durduruldu
	}
	aygitIstegi = null;
	if (hata) {
		if (tazele) yayinSesiBitti();
		return durum(AYGIT_HATALARI[hata.name] || 'Ses aygıtı açılamadı: ' + hataYazi(hata), true);
	}
	taniGonder({ olay: 'yayin-aygit', tazele, cikarici: !!cikarici });
	const ekle = yayinVar();
	if (!ekle) yayin.ekransiz = true;
	sesTak(iz, aygit, cikarici);
	yayinDegisti();
	if (tazele) return;
	const metin = (ekle ? 'Ses de paylaşılıyor' : 'Ekransız paylaşıyorsun: yalnızca ses gidiyor') + ` (${aygit.ad}).`;
	if (cikarici) durum(metin);
	else durum(metin + ' Bu tarayıcıda kanaldakilerin sesi paylaşımdan çıkarılamıyor: kendi seslerini geri duyabilirler.', true);
}

// Yakalama yine de gecikiyorsa (ölçen: cikarici.js) yeniden açılır: paylaşım başına en çok 2 kez, 2 dakika arayla.
function yakalamayiTazele(ms) {
	const { aygit } = yayin;
	if (ms < 300 || aygitIstegi || aygit.tazeleme >= 2 || Date.now() - (aygit.tazelemeZamani || 0) < 120000) return;
	aygit.tazeleme = (aygit.tazeleme || 0) + 1;
	aygit.tazelemeZamani = Date.now();
	taniGonder({ olay: 'yakalama-tazele', ms, kez: aygit.tazeleme });
	aygitSesiniPaylas(aygit);
}
