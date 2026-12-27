// Ekran ve ses paylaşımı.
'use strict';

// ---------------------------------------------------------------- yayın: ekran paylaşımı (ekranlı ya da ekransız)
//
// Paylaşım tarayıcının ekran paylaşımıyla yapılır (ekran, pencere ya da sekme; istenirse sesiyle).
// Sekmenin ya da bilgisayarın sesini paylaşmak da böyle olur: "ekransız paylaşım" bir ekran
// paylaşımıdır; yakalama sürer ama görüntü kimseye gönderilmez, yalnızca sesi gider. Görüntü izi bu
// yüzden durdurulmaz (saniyede bir kareye indirilir): tarayıcıda ses yakalaması ve "paylaşılıyor"
// göstergesi görüntüye bağlıdır, görüntüyü durdurmak sesi de kesebilir. Paylaşan ekranı tek dokunuşla
// (yeniden seçmeden) gösterip gizler.
//
// Ekran paylaşımında sesi yalnızca Chrome/Edge verir (sekmenin sesi; Windows'ta "Tüm ekran" ile tüm
// bilgisayarın sesi). Firefox ve Safari, ne seçilirse seçilsin, ses vermez: bu tarayıcılarda paylaşılan
// ses bir SES AYGITINDAN alınır (getUserMedia). Linux'ta bilgisayarın sesi PulseAudio/PipeWire'ın
// "Monitor of …" aygıtıdır (Windows'ta "Stereo Karışımı", Mac'te BlackHole gibi sanal bir aygıt).
// Ekransız paylaşım orada seçim penceresi açmaz; tarayıcının çaldığı çıkışın "Monitor"u kendiliğinden
// seçilir, bulunamazsa aygıt sorulur (bkz. sesKaynagiAc); ekranlı paylaşıma ses sonradan eklenir,
// ses aygıtından ekransız paylaşıma ekran sonradan eklenir. Bu aygıt bilgisayarda çalan her şeyi,
// kanaldakilerin konuşması dahil, duyar: bu sayfanın çaldığı yakalanan sesten çıkarılır (yanki.js;
// kimse kendi sesini geri duymaz), başka sekmelerin ve uygulamaların sesi olduğu gibi kalır.
//
// Sesli kanaldaki her eş bağlantısında mikrofonun yanında iki kanal önceden açıktır: paylaşımın sesi
// (stereo, müzik kalitesinde) ve görüntüsü. Paylaşım başlayınca/bitince ya da ekran gösterilip
// gizlenince bu kanallara yalnızca iz takılır (yeniden anlaşma yok, konuşma kesilmez). Ses herkese
// gider (herkes yayın kartından kendi için kısar ya da susturur); görüntü yalnızca izleyene: görüntüyü
// kapatana (ör. telefonda yalnızca dinlemek isteyene) gönderilmez.
// Telefon tarayıcılarının çoğu hiç yakalayamaz: paylaş düğmesi yalnızca tarayıcı ekran paylaşımı
// sunuyorsa görünür. Paylaşılanı her cihaz izler ve dinler.

// Yakalama kısıtı: ekranın kendi çözünürlüğü (sınır yok), kare hızı tarayıcının yakalama sınırına
// kadar. Ekran gizliyken yakalama sürer ama saniyede bir kareye iner.
const goruntuKisiti = () => ({ frameRate: { ideal: GORUNTU_KARE, max: GORUNTU_KARE } });
const ekransizKisiti = () => ({ frameRate: { max: 1 } });

// goruntu/ses: paylaşılan (gönderilen) izler (biri yoksa null). aygit: ses bir ses aygıtından
// alınıyorsa onun kimliği ('' = ekran yakalamasının kendi sesi), aygitAdi: o aygıtın adı. ekransiz:
// görüntü gönderilmiyor (gizlendi ya da ses aygıtından paylaşımda hiç seçilmedi). hamSes: yakalanan
// iz; ses aygıtından alınan sesten kanaldakilerin sesi çıkarılıyorsa (yanki: çıkarıcı) gönderilen
// iz (ses) çıkarıcının çıkışıdır, değilse ikisi aynıdır.
const yayin = { goruntu: null, ses: null, hamSes: null, yanki: null, ekransiz: false, olcer: null, aygit: '', aygitAdi: '' };
const yayinVar = () => !!(yayin.goruntu || yayin.ses);
// Tarayıcı seçim penceresini açmadan reddetti (ör. "masaüstü sitesi" kipindeki telefon): düğme gizlenir.
let yayinDesteklenmiyor = false;
const ekranPaylasilabilir = () => !yayinDesteklenmiyor && !!(navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function');
// Ekran paylaşımı ses de verebilir mi? Verebilen tarayıcılar (Chrome/Edge) ekran yakalamasının ses
// kısıtlarını tanır; Firefox ve Safari tanımaz (onlarda ses ancak bir ses aygıtından gelir).
function ekranSesiVar() {
	try {
		const d = navigator.mediaDevices.getSupportedConstraints();
		return !!(d && (d.suppressLocalAudioPlayback || d.restrictOwnAudio));
	} catch {
		return false;
	}
}

// Duyurulan durum: null (paylaşım yok) ya da { goruntu, ses } (goruntu: false = ekransız).
const yayinBilgisi = () => (yayinVar() ? { goruntu: !!yayin.goruntu && !yayin.ekransiz, ses: !!yayin.ses } : null);
// Eşe giden görüntü: ekran gösteriliyorsa ve o izliyorsa. (Ses herkese gider: yayin.ses.)
const gidenGoruntu = (es) => (yayin.goruntu && !yayin.ekransiz && es.izliyor ? yayin.goruntu : null);

function yayinBildir() {
	if (sesKanal) gonder({ type: 'yayin', yayin: yayinBilgisi() });
}

// Yayın izlerini eşin kanallarına tak (yeniden anlaşma gerekmez).
function yayinIzleriniBagla(es) {
	if (!es.pc || es.pc.signalingState === 'closed') return;
	const ses = yayin.ses;
	const goruntu = gidenGoruntu(es);
	const isler = [];
	if (es.trSes && es.trSes.sender.track !== ses) isler.push(es.trSes.sender.replaceTrack(ses).catch((h) => console.warn('yayın sesi bağlanamadı', es.ad, h)));
	if (es.trGoruntu && es.trGoruntu.sender.track !== goruntu) isler.push(es.trGoruntu.sender.replaceTrack(goruntu).catch((h) => console.warn('görüntü bağlanamadı', es.ad, h)));
	if (isler.length) Promise.all(isler).then(() => bitHiziAyarla(es));
}
function yayinDegisti() {
	for (const es of esler.values()) yayinIzleriniBagla(es);
	bitHizlariniAyarla();
	yayinBildir();
	yayinlarCiz();
	yayinMenusuCiz();
}

// Yakalama kısıtı (desteklemeyen tarayıcıda ya da reddedilirse yakalama olduğu gibi sürer).
function kisitUygula(iz, kisit) {
	if (iz && typeof iz.applyConstraints === 'function') dene(() => iz.applyConstraints(kisit).catch(() => {}));
}

// Tarayıcının seçim penceresi. sesli: ekranın sesi de istenir (verebilen tarayıcıda); sekme: seçim
// sekmelerle açılsın. Vazgeçilir ya da reddedilirse null.
async function ekranIste(sesli, sekme) {
	const secenek = {
		video: sekme ? { ...goruntuKisiti(), displaySurface: 'browser' } : goruntuKisiti(),
		audio: false,
		selfBrowserSurface: 'exclude', // Diszort sekmesinin kendisi seçenek olmasın
		surfaceSwitching: 'include',
	};
	if (sesli) {
		const destek = (navigator.mediaDevices.getSupportedConstraints && navigator.mediaDevices.getSupportedConstraints()) || {};
		// Ses işlenmeden gitsin (yankı/gürültü giderme müziği bozar). restrictOwnAudio: bu sekmenin kendi
		// sesi (kanaldakilerin konuşması) yakalanan bilgisayar sesine karışmasın (yankı olmasın).
		const sesKisiti = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
		if (destek.suppressLocalAudioPlayback) sesKisiti.suppressLocalAudioPlayback = false;
		if (destek.restrictOwnAudio) sesKisiti.restrictOwnAudio = true;
		secenek.audio = sesKisiti;
		secenek.systemAudio = 'include'; // Chrome: "tüm ekran" seçilince sistem sesini paylaşma seçeneği
	}
	const istekZamani = Date.now();
	try {
		return await navigator.mediaDevices.getDisplayMedia(secenek);
	} catch (h) {
		if (h && (h.name === 'NotAllowedError' || h.name === 'AbortError')) {
			// Seçim penceresi açılmadan hemen reddedildiyse tarayıcı/cihaz izin vermiyor (düğme gizlenir);
			// yoksa kullanıcı vazgeçti.
			if (Date.now() - istekZamani < 400) {
				yayinDesteklenmiyor = true;
				yayinMenusuCiz();
				durum('Bu tarayıcı ya da cihaz ekran paylaşımına izin vermiyor; paylaşılanları izleyip dinleyebilirsin.', true);
			}
			return null;
		}
		durum('Paylaşım başlatılamadı: ' + hataYazi(h), true);
		return null;
	}
}

// Paylaşımı başlat. ekransiz: yalnızca ses gider (seçim penceresi sekmelerle açılır; sesi olmayan
// seçim kabul edilmez). Ekran paylaşımı ses vermeyen tarayıcıda (Firefox, Safari) ekransız
// paylaşım seçim penceresi açmaz: ses aygıtı sorulur.
async function yayinBaslat(ekransiz) {
	yayinMenuKapat();
	if (!sesKanal) return durum('Önce bir sesli kanala gir.', true);
	if (!ekranPaylasilabilir()) return durum('Bu tarayıcı ekranı ve sesi paylaşamıyor; paylaşılanları izleyip dinleyebilirsin.', true);
	if (ekransiz && !ekranSesiVar()) return sesKaynagiAc();
	const akis = await ekranIste(true, ekransiz);
	if (!akis) return;
	const goruntu = akis.getVideoTracks()[0] || null;
	const ses = akis.getAudioTracks()[0] || null;
	const birak = () => akis.getTracks().forEach((t) => t.stop());
	if (!sesKanal) return birak();
	if (!goruntu) {
		birak();
		return durum('Paylaşım başlatılamadı: tarayıcı görüntü vermedi.', true);
	}
	if (ekransiz && !ses) {
		birak();
		return durum('Ses gelmedi: seçim penceresinde sesi paylaşma seçeneğini aç (sekmenin sesi her bilgisayarda; tüm bilgisayarın sesi Windows\'ta "Tüm ekran" ile).', true);
	}
	yayinDurdur(false); // süren paylaşım (ya da açılmakta olan ses aygıtı) yerini buna bırakır
	yayin.ekransiz = !!ekransiz;
	yayinGoruntusuTak(goruntu);
	if (ekransiz) kisitUygula(goruntu, ekransizKisiti());
	if (ses) yayinSesiTak(ses);
	yayinDegisti();
	if (ekransiz) durum('Ekransız paylaşıyorsun: yalnızca ses gidiyor. Hoparlörden dinliyorsan mikrofonun da bu sesi alır; kulaklık kullan.');
	else if (ses) durum('Ekranın ve sesi paylaşılıyor.');
	else if (ekranSesiVar()) durum('Ekranın paylaşılıyor (ses yok: seçerken sesi de paylaşabilirsin).');
	else durum('Ekranın paylaşılıyor (sessiz). Bilgisayarın sesini de paylaşmak için: "Ses ekle".');
}

// Paylaşılan görüntü izi. Tarayıcının "Paylaşımı durdur" çubuğu ya da paylaşılan pencerenin kapanması
// onu bitirir: ekran yakalamasının kendi sesi de onunla gider (paylaşım biter); ses bir ses aygıtından
// geliyorsa paylaşım ekransız sürer.
function yayinGoruntusuTak(goruntu) {
	yayin.goruntu = goruntu;
	dene(() => (goruntu.contentHint = 'motion')); // oyun/video: akıcılık öncelikli
	goruntu.addEventListener('ended', () => {
		if (yayin.goruntu !== goruntu) return;
		if (!yayin.ses || !yayin.aygit) return yayinDurdur();
		yayin.goruntu = null;
		yayin.ekransiz = true;
		yayinDegisti();
		durum('Ekran paylaşımı bitti; ses paylaşımı sürüyor.');
	});
}

// Paylaşılan ses izi: ekran yakalamasının sesi ya da (aygit verilirse) bir ses aygıtının sesi.
// isleyici: aygıtın sesinden kanaldakilerin sesini çıkaran düzenek (yankiCikariciKur); verilirse
// gönderilen iz onun çıkışıdır, aygıtın kendi izi isleyici.ham'dır.
function yayinSesiTak(ses, aygit = '', aygitAdi = '', isleyici = null) {
	if (yayin.ses && yayin.ses !== ses) yayinSesiniBirak();
	const ham = isleyici ? isleyici.ham : ses;
	yayin.ses = ses;
	yayin.hamSes = ham;
	yayin.yanki = isleyici;
	yayin.aygit = aygit;
	yayin.aygitAdi = aygitAdi;
	dene(() => (ses.contentHint = 'music'));
	// Biten, yakalanan izdir (aygıt çıkarıldı, paylaşım durduruldu); çıkarıcının çıkışı kendiliğinden bitmez.
	ham.addEventListener('ended', () => {
		if (yayin.hamSes !== ham) return;
		// Ekransızken paylaşılacak bir şey kalmadı; ekran gösteriliyorsa görüntü sürer.
		if (yayin.ekransiz || !yayin.goruntu) {
			yayinDurdur();
			if (aygit) durum('Ses aygıtı kapandı; paylaşım bitti.', true);
			return;
		}
		yayinSesiniBirak();
		yayinDegisti();
		if (aygit) durum('Ses aygıtı kapandı; yalnızca ekranın gidiyor.', true);
	});
	// Paylaştığım sesin seviyesi kendi kartımda (diğerlerinde de öyle görünür).
	dene(() => (yayin.olcer = seviyeOlcer(new MediaStream([ses]), (caliyor, seviye) => kartSesi('ben', caliyor, seviye))));
}

function yayinSesiniBirak() {
	if (yayin.olcer) yayin.olcer.dur();
	yayin.olcer = null;
	if (yayin.yanki) yankiCikariciKapat(yayin.yanki);
	if (yayin.hamSes) yayin.hamSes.stop();
	if (yayin.ses) yayin.ses.stop();
	yayin.ses = null;
	yayin.hamSes = null;
	yayin.yanki = null;
	yayin.aygit = '';
	yayin.aygitAdi = '';
}

// Ekranı göster / gizle: aynı yakalama sürer, yalnızca görüntünün gidip gitmediği değişir. Ses
// aygıtından ekransız paylaşımda ekran henüz seçilmediyse önce seçilir.
function ekransizAyarla(ekransiz) {
	if (!ekransiz && yayin.ses && !yayin.goruntu) return ekranEkle();
	if (!yayin.goruntu || yayin.ekransiz === ekransiz || (ekransiz && !yayin.ses)) return;
	yayin.ekransiz = ekransiz;
	kisitUygula(yayin.goruntu, ekransiz ? ekransizKisiti() : goruntuKisiti());
	yayinDegisti();
	durum(ekransiz ? 'Ekranın gizlendi; yalnızca ses gidiyor.' : 'Ekranın yeniden görünüyor.');
}

// Ses aygıtından süren ekransız paylaşıma ekran ekle: seçim penceresi bir kez açılır (sonra gösterip
// gizlemek yeniden seçim istemez).
async function ekranEkle() {
	const akis = await ekranIste(false, false);
	if (!akis) return;
	const goruntu = akis.getVideoTracks()[0] || null;
	for (const t of akis.getTracks()) if (t !== goruntu) t.stop();
	if (!goruntu) return durum('Paylaşım başlatılamadı: tarayıcı görüntü vermedi.', true);
	// Seçerken paylaşım bitti (ya da ekran başka yoldan eklendi).
	if (!sesKanal || !yayin.ses || yayin.goruntu) return goruntu.stop();
	yayinGoruntusuTak(goruntu);
	yayin.ekransiz = false;
	yayinDegisti();
	durum('Ekranın da paylaşılıyor.');
}

let yayinSirasi = 0; // her durdurmada artar: o sırada açılmakta olan ses aygıtı paylaşımı geri getirmesin
// Paylaşımı bitir. bildir=false: sesli kanaldan çıkılırken (eşler zaten kapandı).
function yayinDurdur(bildir = true) {
	yayinSirasi++;
	const goruntu = yayin.goruntu;
	yayinSesiniBirak();
	yayin.goruntu = null;
	yayin.ekransiz = false;
	if (goruntu) goruntu.stop();
	// Bir sonraki paylaşım herkese yine kendiliğinden gitsin.
	for (const es of esler.values()) es.izliyor = true;
	if (bildir) yayinDegisti();
	else {
		yayinlarCiz();
		yayinMenusuCiz();
	}
}

// --- ses kaynağı: paylaşılan sesin alındığı ses aygıtı (ekran paylaşımı ses vermeyen tarayıcılarda)
//
// Kendiliğinden seçilemezse sorulur: bilgisayarın sesi gibi görünen aygıtlar ("Monitor of …", Stereo
// Mix, BlackHole…) başta gelir ve ilki seçili gelir (en son seçilen hâlâ takılıysa o); mikrofonun
// işaretlenir. Ses stereo ve tarayıcının
// hiçbir işlemi olmadan alınır: gürültü bastırma ve otomatik kazanç müziği bozar; tarayıcının yankı
// engelleyicisi de kalan yankıyı bastırırken müziği eşik varmış gibi kesik kesik gönderiyordu.
// Kanaldakilerin sesi yakalanandan bunun yerine yanki.js'le çıkarılır (aşağıda).

const BILGISAYAR_SESI = /monit|izleyici|stereo ?mix|stereo karı|what ?u ?hear|loopback|blackhole|soundflower|vb-audio|cable output|voicemeeter/i;

let sesKaynagiOncekiOdak = null;
// Bilgisayarın sesini paylaş: hangi aygıt diye sorulmaz, tarayıcının (bu sayfanın) çaldığı çıkışın
// "Monitor"u seçilir. Çıkış: ses ayarlarında seçilen hoparlör, yoksa sistemin varsayılanı (tarayıcı
// onu çıkış aygıtlarının ilki olarak verir; Firefox'ta denendi: varsayılan değişince sıra da
// değişiyor). Linux'ta onun sesi "Monitor of <çıkışın adı>" girişidir. Bulunamazsa (Windows'ta
// "Stereo Karışımı", Mac'te sanal aygıt) bilgisayar sesi gibi görünen tek aygıt varsa o, yoksa
// pencere açılır ve sorulur. Aygıt adları izin verilmeden gizlidir (mikrofonsuz dinlerken): o zaman
// bir kez izin istenir (açılan giriş kapanmadan aygıt açılmasın: bkz. aygitSesiniPaylas).
async function tumAygitlar() {
	try {
		return await navigator.mediaDevices.enumerateDevices();
	} catch {
		return [];
	}
}
function bilgisayarSesiBul(liste) {
	const girisler = liste.filter((a) => a.kind === 'audioinput' && a.deviceId && a.deviceId !== 'default' && a.deviceId !== 'communications');
	const cikislar = liste.filter((a) => a.kind === 'audiooutput');
	const secili = ayar.cikisId && cikislar.find((a) => a.deviceId === ayar.cikisId);
	const cikis = secili || cikislar[0] || null;
	// Chrome varsayılanı "Default - <ad>" diye ayrı bir girdi olarak verir.
	const cikisAdi = cikis ? String(cikis.label || '').replace(/^(default|varsayılan|communications|iletişim)\s*-\s*/i, '').trim() : '';
	if (cikisAdi) {
		const tam = girisler.find((a) => String(a.label || '').toLowerCase() === `monitor of ${cikisAdi}`.toLowerCase());
		if (tam) return tam;
	}
	const adaylar = girisler.filter((a) => BILGISAYAR_SESI.test(a.label || ''));
	return adaylar.length === 1 ? adaylar[0] : null;
}
let sesKaynagiAraniyor = false;
async function sesKaynagiAc() {
	yayinMenuKapat();
	if (!sesKanal) return durum('Önce bir sesli kanala gir.', true);
	if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') return durum('Bu tarayıcı ses aygıtından paylaşamıyor.', true);
	if (sesKaynagiAraniyor || aygitAciliyor) return;
	sesKaynagiAraniyor = true;
	try {
		let liste = await tumAygitlar();
		let izinIstendi = false;
		if (!liste.some((a) => a.kind === 'audioinput' && a.label)) {
			try {
				const izin = await navigator.mediaDevices.getUserMedia({ audio: true });
				izin.getTracks().forEach((t) => t.stop());
				izinIstendi = true;
				liste = await tumAygitlar();
			} catch {}
		}
		if (!sesKanal) return;
		const aygit = bilgisayarSesiBul(liste);
		if (aygit) {
			ayar.yayinAygitId = aygit.deviceId;
			ayarKaydet();
			yayin.tazeleme = { sayi: 0, son: 0 };
			if (izinIstendi) await new Promise((r) => setTimeout(r, GIRIS_KAPANMA_MS));
			await aygitSesiniPaylas(aygit.deviceId, aygit.label || '');
			return;
		}
		// Kendiliğinden bulunamadı: sor.
		if ($('ses-kaynagi').hidden) sesKaynagiOncekiOdak = document.activeElement;
		$('ses-kaynagi-ipucu').hidden = true;
		$('ses-kaynagi').hidden = false;
		$('ses-kaynagi-iptal').focus();
		sesKaynaklariniCiz(liste.filter((a) => a.kind === 'audioinput' && a.deviceId && a.deviceId !== 'default' && a.deviceId !== 'communications'));
	} finally {
		sesKaynagiAraniyor = false;
	}
}

function sesKaynaklariniCiz(aygitlar) {
	const secim = $('ses-kaynagi-aygit');
	const mikId = dene(() => mikrofon.getAudioTracks()[0].getSettings().deviceId) || '';
	const bilgisayar = aygitlar.filter((a) => BILGISAYAR_SESI.test(a.label));
	const diger = aygitlar.filter((a) => !BILGISAYAR_SESI.test(a.label));
	secim.replaceChildren();
	let sira = 0;
	for (const a of [...bilgisayar, ...diger]) {
		const ad = a.label || `Ses aygıtı ${++sira}`;
		const o = el('option', null, BILGISAYAR_SESI.test(a.label) ? `Bilgisayarın sesi · ${ad}` : a.deviceId === mikId ? `${ad} · mikrofonun` : ad);
		o.value = a.deviceId;
		o.dataset.ad = ad;
		secim.append(o);
	}
	if (!aygitlar.length) secim.append(el('option', null, 'Ses aygıtı bulunamadı'));
	const takili = (id) => !!id && aygitlar.some((a) => a.deviceId === id);
	const ilk = bilgisayar[0] || diger.find((a) => a.deviceId !== mikId) || diger[0];
	if (takili(ayar.yayinAygitId)) secim.value = ayar.yayinAygitId;
	else if (ilk) secim.value = ilk.deviceId;
	secim.disabled = !aygitlar.length;
	$('ses-kaynagi-paylas').disabled = !aygitlar.length;
	$('ses-kaynagi-ipucu').hidden = bilgisayar.length > 0;
	if (aygitlar.length) secim.focus();
}

function sesKaynagiKapat() {
	if ($('ses-kaynagi').hidden) return;
	$('ses-kaynagi').hidden = true;
	const odak = sesKaynagiOncekiOdak;
	sesKaynagiOncekiOdak = null;
	// Menüden açıldıysa menü öğesi artık yok: paylaş düğmesine dön.
	if (odak && odak.focus && document.contains(odak) && !odak.closest('[hidden]')) odak.focus();
	else if (!$('yayin-ac').hidden && !$('ses-karti').hidden) $('yayin-ac').focus();
}

function aygitHataMetni(h) {
	const ad = h && h.name;
	if (ad === 'NotAllowedError' || ad === 'SecurityError') return 'Ses aygıtına izin verilmedi.';
	if (ad === 'NotFoundError' || ad === 'OverconstrainedError') return 'Ses aygıtı bulunamadı; yeniden seç.';
	const neden = hataYazi(h).slice(0, 120);
	if (ad === 'NotReadableError' || ad === 'AbortError') return 'Ses aygıtı açılamadı' + (neden ? ': ' + neden : ' (başka bir uygulama kullanıyor olabilir).');
	return 'Ses aygıtı açılamadı: ' + neden;
}

// Seçilen aygıtın sesini paylaş: ekranlı bir paylaşım sürüyorsa ona eklenir, yoksa ekransız paylaşım
// başlar. Kanaldakilerin sesi bu sesten çıkarılır (kurulamazsa ham ses gider).
async function sesKaynagiPaylas() {
	const secim = $('ses-kaynagi-aygit');
	if (secim.disabled) return;
	const id = secim.value;
	const secili = secim.selectedOptions && secim.selectedOptions[0];
	const ad = (secili && secili.dataset.ad) || '';
	sesKaynagiKapat();
	if (!sesKanal) return durum('Önce bir sesli kanala gir.', true);
	ayar.yayinAygitId = id;
	ayarKaydet();
	yayin.tazeleme = { sayi: 0, son: 0 };
	await aygitSesiniPaylas(id, ad);
}

// Paylaşılan ses aygıtı tarayıcının İLK açtığı ses girişi olmalı. Firefox sayfadaki ilk ses girişini
// ses düzeninin asıl girişi yapar; sonradan açılan aygıt ayrı bir arabellekten (saat farkı
// düzeltmesi) geçer. Şikayetteki bilgisayarda (ses FiiO USB DAC'tan çıkıyor, mikrofon anakartta;
// saatleri ayrı) mikrofon açıkken başlatılan paylaşımın yakalaması 0,8-0,9 sn gecikiyordu (dinleyen
// ~4 sn duydu) ve 1-5 sn'lik (bir kez 14 sn) boşluklar oluşuyordu; mikrofon kapalıyken başlatılınca
// yakalama 79-82 ms, sonradan mikrofon açılınca da aynı ve kesintisiz (mikrofon ikinci giriş olur,
// konuşmada sorun yok). Bu yüzden Firefox'ta mikrofon açıkken aygıttan paylaşım başlatılırsa mikrofon
// bir an bırakılır, aygıt açılır, mikrofon geri alınır (konuşmada ~0,5 sn boşluk).
const firefoxMu = () => /Firefox\//.test(navigator.userAgent || '');
const GIRIS_KAPANMA_MS = 500; // izler durunca tarayıcının ses girişini gerçekten kapatması için
let aygitAciliyor = false;

// Aygıtın sesini aç ve paylaşıma tak. tazele: süren aygıt paylaşımını aynı sırayla yeniden aç
// (yakalama gecikmesi yüksek ölçüldü; bkz. yakalamayiTazele): eski yakalama önce kapatılır (aynı
// aygıt açıkken tarayıcı yeni izi aynı girişten verir), mesaj gösterilmez.
async function aygitSesiniPaylas(id, ad, tazele = false) {
	if (aygitAciliyor) return;
	aygitAciliyor = true;
	const sira = yayinSirasi;
	const vazgecildi = () => !sesKanal || sira !== yayinSirasi;
	const kisit = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: { ideal: 2 }, sampleRate: { ideal: 48000 } };
	if (id) kisit.deviceId = { exact: id };
	const mikGeriAl = !!mikrofon && (tazele || firefoxMu());
	try {
		if (tazele) yayinSesiniBirak();
		if (mikGeriAl) {
			mikrofonuBirak();
			mikBirakildi = true;
			gidenIzKur();
			mikDugmeleriCiz();
		}
		if (mikGeriAl || tazele) await new Promise((r) => setTimeout(r, GIRIS_KAPANMA_MS));
		let ses = null;
		let hata = null;
		if (!vazgecildi()) {
			try {
				const akis = await navigator.mediaDevices.getUserMedia({ audio: kisit });
				ses = akis.getAudioTracks()[0] || null;
				for (const t of akis.getTracks()) if (t !== ses) t.stop();
				if (!ses) throw Object.assign(new Error('ses izi yok'), { name: 'NotFoundError' });
			} catch (h) {
				hata = h;
			}
		}
		// Aygıt açıldı (asıl giriş oldu) ya da açılamadı: mikrofon şimdi geri alınabilir.
		if (mikGeriAl) mikBirakmayiUygula();
		if (vazgecildi()) {
			if (ses) ses.stop();
			return;
		}
		if (hata) {
			if (hata.name === 'OverconstrainedError' || hata.name === 'NotFoundError') {
				ayar.yayinAygitId = '';
				ayarKaydet();
			}
			taniGonder({ olay: 'yayin-aygit-hata', ad: hata.name || null, metin: String(hata.message || hata).slice(0, 160) });
			if (tazele) yayinDegisti(); // paylaşımın sesi gitti
			return durum(aygitHataMetni(hata), true);
		}
		const isleyici = await yankiCikariciKur(ses);
		if (vazgecildi() || ses.readyState === 'ended') {
			if (isleyici) yankiCikariciKapat(isleyici);
			return ses.stop();
		}
		// Teşhis: tarayıcının gerçekte uyguladığı (kanal sayısı, işlemler) ve çıkarıcının kurulup kurulmadığı.
		try {
			const s = ses.getSettings ? ses.getSettings() : {};
			taniGonder({ olay: 'yayin-aygit', kanal: s.channelCount ?? null, aec: s.echoCancellation ?? null, ns: s.noiseSuppression ?? null, agc: s.autoGainControl ?? null, ornekHizi: s.sampleRate ?? null, cikarici: !!isleyici, baglamHizi: isleyici ? isleyici.ac.sampleRate : null, tazele, mikOnceBirakildi: mikGeriAl });
		} catch {}
		const ekle = yayinVar();
		if (!ekle) yayin.ekransiz = true;
		yayinSesiTak(isleyici ? isleyici.iz : ses, id || 'varsayilan', ad, isleyici);
		yayinDegisti();
		if (tazele) return;
		const kaynak = ad ? ` (${ad})` : '';
		const not = isleyici ? '' : ' Bu tarayıcıda kanaldakilerin sesi paylaşımdan çıkarılamıyor: kendi seslerini geri duyabilirler.';
		durum((ekle ? `Ses de paylaşılıyor${kaynak}.` : `Ekransız paylaşıyorsun: yalnızca ses gidiyor${kaynak}.`) + not, !isleyici);
	} finally {
		aygitAciliyor = false;
	}
}

// Ölçülen yakalama gecikmesi yüksekse (aygıt asıl giriş olamadı: ör. mikrofon önce açıktı, başka bir
// tarayıcı) yakalama aynı sırayla yeniden açılır: mikrofon bırakılır, aygıt açılır, mikrofon geri
// alınır. Paylaşım başına en çok 2 kez, en az 2 dakika arayla (işe yaramıyorsa durmadan denenmesin).
const YAKALAMA_GECIKMESI_SINIRI = 300;
function yakalamayiTazele(ms) {
	if (!sesKanal || !yayin.aygit || !yayin.ses || aygitAciliyor) return;
	const t = yayin.tazeleme || (yayin.tazeleme = { sayi: 0, son: 0 });
	const simdi = Date.now();
	if (t.sayi >= 2 || simdi - t.son < 120000) return;
	t.sayi++;
	t.son = simdi;
	taniGonder({ olay: 'yakalama-tazele', ms, mikrofon: !!mikrofon, kez: t.sayi });
	aygitSesiniPaylas(yayin.aygit === 'varsayilan' ? '' : yayin.aygit, yayin.aygitAdi, true);
}

// --- ses aygıtından paylaşımda kanaldakilerin sesini çıkarma (bkz. yanki.js)
//
// Sayfa ne çaldığını bilir: çalınan her akış (kanaldakilerin mikrofonu ve paylaşımları, <audio>'nun
// seviyesi ve susturmasıyla) AudioWorklet'in ayrı bir girişine (yuva) bağlanır; her birinin gecikmesi
// ayrı bulunur ve yakalanan sesten çıkarılır. Gecikme ve süzgeçler bir Web Worker'da bulunur (sayfa
// yorulmasın), sayfa ikisi arasında iletir. Ses bağlamı çalışmıyorsa (ya da tarayıcı
// AudioWorklet/Worker sunmuyorsa) ham ses gider.

const YANKI_YUVA = 20; // yanki.js ile aynı: worklet'in referans girişi sayısı
let yankiModulu = null; // { ac, soz }: worklet bağlam başına bir kez yüklenir

async function yankiCikariciKur(ham) {
	const ac = sesBaglami();
	if (!ac || !ac.audioWorklet || typeof AudioWorkletNode !== 'function' || typeof Worker !== 'function' || typeof ac.createMediaStreamDestination !== 'function') return null;
	if (ac.state !== 'running') {
		try {
			await Promise.race([ac.resume(), new Promise((r) => setTimeout(r, 1500))]);
		} catch {}
		if (ac.state !== 'running') return null;
	}
	try {
		if (!yankiModulu || yankiModulu.ac !== ac) yankiModulu = { ac, soz: ac.audioWorklet.addModule('yanki.js') };
		await yankiModulu.soz;
	} catch (h) {
		yankiModulu = null;
		console.warn('yankı çıkarıcı yüklenemedi', h);
		return null;
	}
	const y = { ac, ham, referans: new Map(), ozet: null, ozetBekleyen: [], suzgec: null, suzgecler: new Map(), denemeler: [], sondalar: [], kopukluklar: [], kapandi: false, t0: Date.now() };
	try {
		y.dugum = new AudioWorkletNode(ac, 'yanki-cikarici', { numberOfInputs: 1 + YANKI_YUVA, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit', channelInterpretation: 'speakers' });
		y.kaynak = ac.createMediaStreamSource(new MediaStream([ham]));
		y.hedef = ac.createMediaStreamDestination();
		y.kaynak.connect(y.dugum, 0, 0);
		y.dugum.connect(y.hedef);
		y.iz = y.hedef.stream.getAudioTracks()[0];
		y.isci = new Worker('yanki.js');
		y.isci.postMessage({ tur: 'kur', hiz: ac.sampleRate });
		y.dugum.port.onmessage = (e) => {
			const v = e.data || {};
			if (y.kapandi) return;
			if (v.tur === 'ornek') y.isci.postMessage(v, [v.m.buffer, ...Object.values(v.r || {}).map((d) => d.buffer)]);
			else if (v.tur === 'ozet') {
				y.ozet = v.ozet;
				for (const f of y.ozetBekleyen.splice(0)) f(v.ozet);
			} else if (v.tur === 'sonda') sondaSonucu(y, v);
			else if (v.tur === 'kopukluk') kopukluklariBildir(y, v.olaylar || []);
		};
		y.isci.onmessage = (e) => {
			const v = e.data || {};
			if (y.kapandi) return;
			if (v.tur === 'deneme') {
				// Son tahmin denemeleri (teşhis): ne zaman, hangi yuva, hangi gecikme, ne kadar belirgin, kabul mü.
				if (v.etkin === false) return;
				y.denemeler.push({ sn: Math.round((Date.now() - y.t0) / 100) / 10, yuva: v.yuva, D: v.D, guven: v.guven, anlamli: v.anlamli, kabul: v.kabul });
				if (y.denemeler.length > 12) y.denemeler.shift();
				return;
			}
			if (v.tur !== 'suzgec') return;
			y.dugum.port.postMessage(v);
			const ilk = !y.suzgec && v.w;
			const bilgi = v.w ? { yuva: v.yuva, gecikmeMs: Math.round(((v.D0 + v.w.length / 2) / ac.sampleRate) * 10000) / 10, azalmaDb: Math.round(v.azalmaDb * 10) / 10, guven: Math.round(v.guven) } : null;
			if (bilgi) {
				y.suzgecler.set(v.yuva, bilgi);
				y.suzgec = bilgi; // en son kurulan (teşhis ve denemeler için)
			} else y.suzgecler.delete(v.yuva);
			if (ilk) taniGonder({ olay: 'yayin-yanki', ...bilgi });
		};
		y.isci.onerror = (h) => console.warn('yankı tahmini durdu', h && h.message);
	} catch (h) {
		console.warn('yankı çıkarıcı kurulamadı', h);
		yankiCikariciKapat(y);
		return null;
	}
	yankiReferansGuncelle(y);
	// Yakalama gecikmesi (Firefox'ta): başta (3 sn sonra) ve 3 dakikada bir ölçülür (bkz. yakalamaSondasi).
	if (firefoxMu()) {
		y.sondaZamani = setTimeout(() => yakalamaSondasi(y), 3000);
		y.sondaDongusu = setInterval(() => yakalamaSondasi(y), 180000);
	}
	return y;
}

// Yakalama gecikmesi (teşhis): sayfanın kendi çıkışına duyulmayacak kadar tiz (18,5 kHz) ve kısık
// (−34 dBFS), 40 ms'lik bir ses çalınır; paylaşılan aygıt bu çıkışın "Monitor"u ise yakalanan seste
// görünür ve işlemci (yanki.js, SondaBulucu) gecikmeyi ölçer: çıkış yolu + yakalama yolu. Paylaşılan
// sesin gecikmesinin bilgisayardan mı geldiği buradan anlaşılır (alıcının tamponu ayrıca ölçülüyor).
// Başta, 3 dakikada bir ve mikrofon açılıp kapanınca (iki ses aygıtı birden açıkken fark var mı).
// Yalnızca Firefox'ta kendiliğinden: aygıttan paylaşım sorunu (bkz. aygitSesiniPaylas) Firefox'ta;
// başka tarayıcıda sayfanın sessiz çıkışına boşuna ses çalınmasın. (Chromium denemesinde çıkarılan
// yankının bir kez 24 dB'ye düşmesi önce sondaya bağlanmıştı; sondasız da görüldü, ilgisiz.)
const SONDA_HZ = 18500;
const SONDA_SURE = 0.04;
function yakalamaSondasi(y = yayin.yanki) {
	if (!y || y.kapandi || yayin.yanki !== y || !yayin.aygit) return;
	const ac = y.ac;
	if (!ac || ac.state !== 'running' || ac.sampleRate < 40000 || typeof ac.createOscillator !== 'function') return;
	try {
		const t0 = ac.currentTime + 0.15;
		const osc = ac.createOscillator();
		osc.frequency.value = SONDA_HZ;
		const g = ac.createGain();
		g.gain.setValueAtTime(0, t0);
		g.gain.linearRampToValueAtTime(0.02, t0 + SONDA_SURE / 2);
		g.gain.linearRampToValueAtTime(0, t0 + SONDA_SURE);
		osc.connect(g);
		g.connect(ac.destination);
		osc.start(t0);
		osc.stop(t0 + SONDA_SURE + 0.01);
		osc.onended = () => dene(() => g.disconnect());
		y.dugum.port.postMessage({ tur: 'sonda', t0, sure: SONDA_SURE });
	} catch {}
}
function sondaSonucu(y, v) {
	const ms = v.gecikme != null ? Math.round(v.gecikme * 1000) : null;
	y.sondalar.push(ms);
	if (y.sondalar.length > 6) y.sondalar.shift();
	const cikisMs = y.ac && y.ac.outputLatency != null ? Math.round(y.ac.outputLatency * 1000) : null;
	taniGonder({ olay: 'yakalama-gecikmesi', ms, cikisMs, snr: v.snr ?? null, mikrofon: !!mikrofon });
	if (ms != null && ms > YAKALAMA_GECIKMESI_SINIRI && yayin.yanki === y) yakalamayiTazele(ms);
}
// Mikrofon açılıp kapanınca (paylaşım sürüyorsa) 3 sn sonra yeniden ölç.
let sondaBeklemesi = null;
function sondayiPlanla() {
	if (!yayin.yanki || !yayin.aygit || !firefoxMu()) return;
	clearTimeout(sondaBeklemesi);
	sondaBeklemesi = setTimeout(() => yakalamaSondasi(), 3000);
}
// Yakalanan seste kopukluk (tam sıfır dizisi): ne zaman ve mikrofon açıkken mi olduğu teşhiste görünsün.
// Olaylar biriktirilip en çok 3 sn'de bir gönderilir.
function kopukluklariBildir(y, olaylar) {
	// Bekleyen en çok 60 (fazlası sayılır): çok sık olursa liste büyümesin.
	for (const o of olaylar) {
		if (y.kopukluklar.length < 60) y.kopukluklar.push(o.uzun ? `${o.ms}*` : o.ms);
		else y.kopuklukFazla = (y.kopuklukFazla || 0) + 1;
	}
	if (y.kopuklukZamani) return;
	y.kopuklukZamani = setTimeout(() => {
		y.kopuklukZamani = null;
		if (y.kapandi || !y.kopukluklar.length) return;
		const fazla = y.kopuklukFazla || 0;
		y.kopuklukFazla = 0;
		taniGonder({ olay: 'yakalama-kopuklugu', ms: y.kopukluklar.splice(0, 60), ...(fazla ? { fazla } : {}), mikrofon: !!mikrofon });
	}, 3000);
}

function yankiCikariciKapat(y) {
	if (!y || y.kapandi) return;
	y.kapandi = true;
	clearTimeout(y.sondaZamani);
	clearInterval(y.sondaDongusu);
	clearTimeout(y.kopuklukZamani);
	for (const f of y.ozetBekleyen.splice(0)) f(null);
	if (y.dugum)
		dene(() => {
			y.dugum.port.postMessage({ tur: 'bitir' });
			y.dugum.port.onmessage = null;
		});
	for (const r of y.referans.values()) referansiKopar(r);
	y.referans.clear();
	for (const d of [y.kaynak, y.dugum]) if (d) dene(() => d.disconnect());
	if (y.iz) dene(() => y.iz.stop());
	if (y.isci) dene(() => y.isci.terminate());
}
const referansiKopar = (r) =>
	dene(() => {
		r.kaynak.disconnect();
		r.kazanc.disconnect();
	});

// Yuvaları çalınanlara uydur: her eşin mikrofonu ve paylaşımı kendi yuvasında, <audio>'su ne
// çalıyorsa o seviyede (susturulmuş, sağırlaştırılmış ya da henüz çalmayan: 0). Seviye/susturma
// değişince, eş gelip gidince ve gözcüde (saniyede bir) çağrılır.
function yankiReferansGuncelle(y = yayin.yanki) {
	if (!y || y.kapandi) return;
	const gorulen = new Set();
	for (const es of esler.values()) {
		for (const a of [es.ses, es.yayinSesOgesi]) {
			// Öğe çalmaya başlayınca / durunca / seviyesi değişince referans hemen uysun.
			if (a && !a.yankiDinleniyor) {
				a.yankiDinleniyor = true;
				for (const olay of ['playing', 'pause', 'volumechange', 'emptied']) a.addEventListener(olay, () => yankiReferansGuncelle());
			}
			const akis = a && a.srcObject;
			if (!akis || typeof akis.getAudioTracks !== 'function' || !akis.getAudioTracks().length) continue;
			gorulen.add(akis);
			let r = y.referans.get(akis);
			if (!r) {
				const dolu = new Set([...y.referans.values()].map((x) => x.yuva));
				let yuva = 0;
				while (dolu.has(yuva)) yuva++;
				if (yuva >= YANKI_YUVA) continue;
				try {
					const kaynak = y.ac.createMediaStreamSource(akis);
					// Stereo (tek kanallı mikrofon iki yana eşit gider), <audio>'nun seviyesiyle.
					const kazanc = y.ac.createGain();
					kazanc.channelCount = 2;
					kazanc.channelCountMode = 'explicit';
					kazanc.channelInterpretation = 'speakers';
					kaynak.connect(kazanc);
					kazanc.connect(y.dugum, 0, 1 + yuva);
					r = { kaynak, kazanc, yuva };
					y.referans.set(akis, r);
				} catch {
					continue;
				}
			}
			const g = a.muted || a.paused ? 0 : a.volume;
			if (r.kazanc.gain.value !== g) r.kazanc.gain.value = g;
		}
	}
	for (const [akis, r] of y.referans) {
		if (gorulen.has(akis)) continue;
		referansiKopar(r);
		y.referans.delete(akis);
		// Yuva boşaldı: worklet de tahmin de o yuvanın geçmişini unutsun (yeni akış temiz başlar).
		y.suzgecler.delete(r.yuva);
		dene(() => {
			y.dugum.port.postMessage({ tur: 'yuva-bos', yuva: r.yuva });
			y.isci.postMessage({ tur: 'yuva-bos', yuva: r.yuva });
		});
	}
}

// Ses bağlamı durdu (ör. sistem askıya aldı): çıkarıcının çıkışı sessizleşir, paylaşımın ham sesi
// gider; bağlam yeniden çalışınca çıkarıcıya dönülür.
function yankiBaglamDegisti() {
	const y = yayin.yanki;
	if (!y || y.kapandi) return;
	const iz = baglam === y.ac && baglam.state === 'running' ? y.iz : y.ham;
	if (yayin.ses === iz) return;
	yayin.ses = iz;
	yayinDegisti();
}

// Çıkarıcının durumu (worklet'ten): gecikme, ölçek, yakalananla çıkanın oranı, yakalamadaki kopukluklar.
function yankiOzeti(y = yayin.yanki) {
	if (!y || y.kapandi) return Promise.resolve(null);
	return new Promise((tamam) => {
		y.ozetBekleyen.push(tamam);
		try {
			y.dugum.port.postMessage({ tur: 'ozet' });
		} catch {
			tamam(null);
		}
		setTimeout(() => tamam(null), 2000);
	});
}

$('ses-kaynagi-paylas').addEventListener('click', sesKaynagiPaylas);
$('ses-kaynagi-iptal').addEventListener('click', sesKaynagiKapat);
$('ses-kaynagi-kapat').addEventListener('click', sesKaynagiKapat);
$('ses-kaynagi').addEventListener('click', (e) => {
	if (e.target === $('ses-kaynagi')) sesKaynagiKapat();
});

// --- izleme: başkasının ekranını kapat / yeniden aç (yalnızca görüntü; ses sürer)

function izlemeAyarla(es, izle) {
	es.izliyorum = !!izle;
	izleBildir(es);
	yayinlarCiz();
}
// Seçimi paylaşana söyler. Bağlantı yoksa kanala dönünce, o da kanaldayken yinelenir (esGirdi).
function izleBildir(es) {
	es.izleGitmedi = !bagliyim;
	if (bagliyim) gonder({ type: 'izle', to: es.ad, izle: es.izliyorum });
}
function izleGeldi(ad, izle) {
	const es = esler.get(ad);
	if (!es) return;
	es.izliyor = izle;
	yayinIzleriniBagla(es);
	bitHizlariniAyarla();
	yayinlarCiz(); // izleyen sayısı
}
// Kanaldakilerin paylaşımı değişti (sunucudan): haber ver; biten paylaşımdan sonra bir sonraki yine
// kendiliğinden izlenir.
function yayinDurumlariDegisti(onceki) {
	if (!sesKanal) return;
	for (const es of esler.values()) {
		const o = (onceki.get(es.ad) || {}).yayin || null;
		const s = (sesDurumlari.get(es.ad) || {}).yayin || null;
		if (o && !s) {
			es.izliyorum = true;
			sesCal('kisi-cikti');
		} else if (!o && s) {
			if (!es.izliyorum) gonder({ type: 'izle', to: es.ad, izle: false });
			durum(s.goruntu ? `${es.ad} ekranını paylaşıyor.` : `${es.ad} ekransız paylaşıyor (yalnızca ses).`);
			sesCal('kisi-girdi');
		} else if (o && s && o.goruntu !== s.goruntu) {
			durum(s.goruntu ? `${es.ad} ekranını gösteriyor.` : `${es.ad} ekranını gizledi; yalnızca sesi geliyor.`);
		}
	}
}

// Eşin paylaşımının sesi yalnızca o kişi sesli bir paylaşım yaparken ölçülür (kartın ışığı ve çubuğu).
function yayinOlceriAyarla(es) {
	const y = (sesDurumlari.get(es.ad) || {}).yayin;
	const gerekli = !!(sesKanal && y && y.ses && es.yayinAkis);
	if (gerekli === !!es.yayinOlcer) return;
	if (es.yayinOlcer) {
		es.yayinOlcer.dur();
		es.yayinOlcer = null;
		return;
	}
	es.yayinOlcer = seviyeOlcer(es.yayinAkis, (caliyor, seviye) => kartSesi('es:' + es.ad, caliyor && !es.yayinSusturuldu && !ayar.sagir, seviye));
}

// Yayın kartının ses göstergesi: ses duyuldukça kart ışır, çubuk gelen sesin seviyesini gösterir.
function kartSesi(anahtar, caliyor, seviye) {
	const k = yayinKartlari.get(anahtar);
	if (!k) return;
	if (k.kok.classList.contains('ses-var') !== caliyor) k.kok.classList.toggle('ses-var', caliyor);
	k.dolgu.style.width = Math.round((seviye || 0) * 100) + '%';
}

// --- yayın kartları (ses kartında, kişilerin üstünde): kendi paylaşımım + kanaldakilerinki.
// Kartlar anahtarla tutulur, her çizimde yeniden yaratılmaz (oynayan görüntü bozulmasın).

const yayinKartlari = new Map(); // 'ben' ya da 'es:<ad>' -> { kok, guncelle, es, dolgu }
function yayinlarCiz() {
	const kap = $('yayinlar');
	const istenen = [];
	if (sesKanal) {
		if (yayinVar()) istenen.push(['ben', null]);
		for (const es of esler.values()) if ((sesDurumlari.get(es.ad) || {}).yayin) istenen.push(['es:' + es.ad, es]);
	}
	const anahtarlar = new Set(istenen.map(([a]) => a));
	for (const [a, k] of yayinKartlari) {
		if (anahtarlar.has(a)) continue;
		k.kok.remove();
		yayinKartlari.delete(a);
	}
	istenen.forEach(([a, es], i) => {
		let k = yayinKartlari.get(a);
		if (!k || k.es !== es) {
			if (k) k.kok.remove();
			k = es ? yayinKarti(es) : benimYayinKartim();
			yayinKartlari.set(a, k);
		}
		if (kap.children[i] !== k.kok) kap.insertBefore(k.kok, kap.children[i] || null);
		k.guncelle();
	});
	kap.hidden = !istenen.length;
	for (const es of esler.values()) yayinOlceriAyarla(es);
}

function videoYap(sinif) {
	const v = el('video', 'yayin-video' + (sinif ? ' ' + sinif : ''));
	v.autoplay = true;
	v.muted = true; // yayının sesi ayrı kanaldan gelir
	v.playsInline = true;
	v.setAttribute('playsinline', '');
	return v;
}
function videoyaBagla(v, iz) {
	const mevcut = v.srcObject && typeof v.srcObject.getVideoTracks === 'function' ? v.srcObject.getVideoTracks()[0] : null;
	if (!iz) {
		if (v.srcObject) v.srcObject = null;
		return;
	}
	if (mevcut !== iz) dene(() => (v.srcObject = new MediaStream([iz])));
	if (v.paused) v.play().catch(() => {});
}
function tamEkran(kap, v) {
	if (document.fullscreenElement) return document.exitFullscreen().catch(() => {});
	if (kap.requestFullscreen) kap.requestFullscreen().catch(() => v && v.webkitEnterFullscreen && v.webkitEnterFullscreen());
	else if (v && v.webkitEnterFullscreen) v.webkitEnterFullscreen(); // iPhone
}
function ikonDugmesi(ad, baslik, fn, sinif = '') {
	const d = dugme('ikon-dugme' + (sinif ? ' ' + sinif : ''), null, fn, baslik);
	d.setAttribute('aria-label', baslik);
	d.append(ikon(ad));
	return d;
}
// Kişiye özel ses seviyesi kaydırıcısı (yalnızca sende).
function seviyeKaydirici(deger, etiket, degisti) {
	const s = el('input', 'ses-seviye');
	Object.assign(s, { type: 'range', min: 0, max: 100, step: 1, value: String(deger), title: 'Ses seviyesi (yalnızca sende)' });
	s.setAttribute('aria-label', etiket);
	s.oninput = () => degisti(Number(s.value));
	return s;
}
function seviyeCubugu(baslik) {
	const cubuk = el('div', 'seviye-cubuk');
	const dolgu = el('div');
	cubuk.append(dolgu);
	cubuk.title = baslik;
	return { cubuk, dolgu };
}

// Kanaldaki birinin paylaşımı: ekranlıysa görüntü (izle / kapat, tam ekran), sesliyse ses satırı
// (susturma ve seviye yalnızca sende; çubuk ses geldikçe dolar).
function yayinKarti(es) {
	const kok = el('div', 'yayin-kart');
	kok.dataset.ad = es.ad;
	const ust = el('div', 'yayin-ust');
	const aciklama = el('span', 'yayin-aciklama');
	const sahne = el('div', 'yayin-sahne');
	const video = es.goruntuOgesi || (es.goruntuOgesi = videoYap());
	const bekle = el('div', 'yayin-bekle', 'Görüntü bekleniyor…');
	sahne.append(video, bekle);
	sahne.addEventListener('dblclick', () => tamEkran(sahne, video));
	const tam = ikonDugmesi('tam-ekran', 'Tam ekran', () => tamEkran(sahne, video));
	const izle = dugme('yayin-dugme', null, () => izlemeAyarla(es, !es.izliyorum));
	ust.append(el('span', 'canli', 'CANLI'), el('b', null, es.ad), aciklama, el('span', 'bosluk'), tam, izle);
	const sesSatir = el('div', 'yayin-ses');
	const sus = ikonDugmesi(
		'hoparlor',
		'',
		() => {
			es.yayinSusturuldu = !es.yayinSusturuldu;
			depoYaz('yayin-sustur-' + es.ad, es.yayinSusturuldu ? '1' : null);
			esSesUygula(es);
			guncelle();
		},
		'sus',
	);
	const { cubuk, dolgu } = seviyeCubugu('Paylaşılan sesin seviyesi');
	const seviye = seviyeKaydirici(es.yayinSeviye, es.ad + ' paylaşımının ses seviyesi', (v) => {
		es.yayinSeviye = v;
		depoYaz('yayin-seviye-' + es.ad, v);
		esSesUygula(es);
	});
	sesSatir.append(sus, cubuk, seviye);
	kok.append(ust, sahne, sesSatir);
	const guncelle = () => {
		const y = (sesDurumlari.get(es.ad) || {}).yayin || {};
		const ekranli = !!y.goruntu;
		const izliyorum = es.izliyorum;
		aciklama.textContent = ekranli ? ' ekranını paylaşıyor' : ' ekransız paylaşıyor · yalnızca ses';
		sahne.hidden = !ekranli || !izliyorum;
		tam.hidden = sahne.hidden;
		izle.hidden = !ekranli;
		izle.textContent = izliyorum ? 'Görüntüyü kapat' : 'Görüntüyü aç';
		izle.title = izliyorum ? 'Görüntü sana gönderilmesin (ses sürer, bant genişliği harcanmaz)' : 'Ekranı izle';
		videoyaBagla(video, ekranli && izliyorum ? es.uzakGoruntu : null);
		bekle.hidden = !!(es.uzakGoruntu && !es.uzakGoruntu.muted && es.uzakGoruntu.readyState === 'live');
		sesSatir.hidden = !y.ses;
		const susuk = es.yayinSusturuldu;
		ikonKoy(sus, susuk ? 'hoparlor-kapali' : 'hoparlor');
		sus.classList.toggle('kapali', susuk);
		sus.title = susuk ? 'Paylaşımın sesini aç' : 'Paylaşımın sesini yalnızca kendin için sustur';
		sus.setAttribute('aria-label', `${es.ad} paylaşımının sesini ${susuk ? 'aç' : 'sustur'}`);
		kok.classList.toggle('susturuldu', susuk);
	};
	return { kok, guncelle, es, dolgu };
}

// Kendi paylaşımım: ekranı göster / gizle (sesi varsa), ses ekle (ekran paylaşımı ses vermeyen
// tarayıcıda, sessiz ekran paylaşımına), durdur; ekranlıysa küçük önizleme.
function benimYayinKartim() {
	const kok = el('div', 'yayin-kart ben');
	const ust = el('div', 'yayin-ust');
	const metin = el('span', 'yayin-metin');
	const sesEkle = dugme('yayin-dugme', 'Ses ekle', () => sesKaynagiAc(), 'Bilgisayarın sesini de paylaş (ses aygıtından)');
	const gizle = dugme('yayin-dugme', null, () => ekransizAyarla(!yayin.ekransiz));
	const durdur = dugme('yayin-dugme tehlike', 'Durdur', () => yayinDurdur(), 'Paylaşımı durdur');
	ust.append(el('span', 'canli', 'CANLI'), metin, el('span', 'bosluk'), sesEkle, gizle, durdur);
	const onizleme = videoYap('kucuk-onizleme');
	const sesSatir = el('div', 'yayin-ses');
	const sesIkon = el('span', 'yayin-ses-ikon');
	sesIkon.append(ikon('hoparlor'));
	const { cubuk, dolgu } = seviyeCubugu('Paylaştığın sesin seviyesi');
	sesSatir.append(sesIkon, cubuk);
	kok.append(ust, onizleme, sesSatir);
	const guncelle = () => {
		const kisi = esSayisi();
		const izleyen = [...esler.values()].filter((e) => !e.bekleniyor && e.izliyor).length;
		if (yayin.ekransiz) metin.textContent = 'Ekransız paylaşıyorsun · yalnızca ses gidiyor' + (kisi ? '' : ' · kanalda yalnızsın');
		else metin.textContent = 'Ekranını paylaşıyorsun' + (kisi ? ` · ${izleyen}/${kisi} kişi izliyor` : ' · kanalda yalnızsın');
		metin.title = yayin.aygitAdi ? 'Ses: ' + yayin.aygitAdi : '';
		sesEkle.hidden = !!yayin.ses || ekranSesiVar();
		gizle.hidden = !yayin.ses;
		gizle.textContent = yayin.ekransiz ? 'Ekranı göster' : 'Ekranı gizle';
		if (!yayin.ekransiz) gizle.title = 'Ekran gönderilmesin, yalnızca ses gitsin';
		else gizle.title = yayin.goruntu ? 'Ekran da gönderilsin (yeniden seçmeden)' : 'Ekranı da paylaş (seçim penceresi açılır)';
		onizleme.hidden = yayin.ekransiz;
		videoyaBagla(onizleme, yayin.ekransiz ? null : yayin.goruntu);
		sesSatir.hidden = !yayin.ses;
	};
	return { kok, guncelle, es: null, dolgu };
}

// --- paylaşım menüsü (ses kartındaki yayın düğmesi; tarayıcı ekran paylaşımı sunmuyorsa gizli)

function yayinMenusuCiz() {
	const m = $('yayin-menu');
	const d = $('yayin-ac');
	d.hidden = !yayinVar() && !ekranPaylasilabilir();
	d.classList.toggle('secili', yayinVar());
	if (m.hidden) return;
	m.replaceChildren();
	const ekle = (ikonAd, baslik, aciklama, fn) => {
		const o = dugme('yayin-menu-oge', null, () => {
			yayinMenuKapat();
			fn();
		});
		o.setAttribute('role', 'menuitem');
		const yazi = el('span', 'yayin-menu-yazi');
		yazi.append(el('b', null, baslik));
		if (aciklama) yazi.append(el('small', null, aciklama));
		o.append(ikon(ikonAd), yazi);
		m.append(o);
	};
	// Ekran paylaşımı ses vermeyen tarayıcıda (Firefox, Safari) ses bir ses aygıtından gelir.
	const ekranSesli = ekranSesiVar();
	if (!yayinVar()) {
		ekle('ekran', 'Ekranını paylaş', ekranSesli ? 'Ekran, pencere ya da sekme; istersen sesiyle' : 'Ekran ya da pencere; sesi sonra eklersin', () => yayinBaslat(false));
		ekle('hoparlor', 'Ekransız paylaş', ekranSesli ? 'Yalnızca ses: sekmenin ya da bilgisayarın sesi' : 'Yalnızca ses: bilgisayarın sesi (ses aygıtından)', () => yayinBaslat(true));
	} else {
		if (!yayin.ses && !ekranSesli) ekle('hoparlor', 'Ses ekle', 'Bilgisayarın sesi (ses aygıtından)', () => sesKaynagiAc());
		if (yayin.ses && yayin.ekransiz) ekle('ekran', 'Ekranı göster', yayin.goruntu ? 'Aynı paylaşım, yeniden seçmeden' : 'Ekranı da paylaş (seçim penceresi açılır)', () => ekransizAyarla(false));
		else if (yayin.ses) ekle('ekran-kapali', 'Ekranı gizle', 'Yalnızca ses gitsin', () => ekransizAyarla(true));
		ekle('dur', 'Paylaşımı durdur', '', () => yayinDurdur());
	}
	m.append(
		el(
			'p',
			'yayin-menu-not',
			ekranSesli
				? 'Ses için seçim penceresinde sesi paylaşma seçeneğini aç: sekmenin sesi her bilgisayarda gider, tüm bilgisayarın sesi Windows\'ta "Tüm ekran" seçilince. Hoparlörden dinliyorsan kulaklık kullan (mikrofonun sesi geri alır).'
				: 'Bu tarayıcı ekranla birlikte ses paylaşamaz; ses bir ses aygıtından alınır: tarayıcının çaldığı hoparlörün "Monitor of …" aygıtı kendiliğinden seçilir (bulunamazsa sorulur). Hoparlörden dinliyorsan kulaklık kullan (mikrofonun sesi geri alır).',
		),
	);
}
function yayinMenuKapat() {
	$('yayin-menu').hidden = true;
	$('yayin-ac').setAttribute('aria-expanded', 'false');
}
// Menü ses kartının dışına taşabilir (kart overflow:hidden): ekrana göre konumlanır.
$('yayin-ac').addEventListener('click', (e) => {
	e.stopPropagation();
	const m = $('yayin-menu');
	if (!m.hidden) return yayinMenuKapat();
	m.hidden = false;
	$('yayin-ac').setAttribute('aria-expanded', 'true');
	yayinMenusuCiz();
	const r = $('yayin-ac').getBoundingClientRect();
	const genislik = Math.min(300, window.innerWidth - 16);
	m.style.width = genislik + 'px';
	m.style.left = Math.max(8, Math.min(window.innerWidth - genislik - 8, r.right - genislik)) + 'px';
	const yukseklik = m.offsetHeight || 220;
	const asagi = r.bottom + 6 + yukseklik <= window.innerHeight - 8;
	m.style.top = (asagi ? r.bottom + 6 : Math.max(8, r.top - 6 - yukseklik)) + 'px';
});
document.addEventListener('click', (e) => {
	if (!$('yayin-menu').hidden && !(e.target && e.target.closest && e.target.closest('.yayin-menu-kap'))) yayinMenuKapat();
});
