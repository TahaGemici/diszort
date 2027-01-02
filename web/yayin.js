// Ekran ve ses paylaşımı.
'use strict';

// "Ekransız paylaşım" da bir ekran paylaşımıdır: yakalama sürer, yalnızca sesi gönderilir. Görüntü izi durdurulmaz
// (tarayıcı sesi de kesebilir), saniyede bir kareye iner; ekran böylece yeniden seçilmeden gösterilip gizlenir.
//
// Ekranla birlikte sesi yalnızca Chrome ve Edge verir: sekmenin sesi, Windows ve Mac'te "Tüm ekran" ile bilgisayarınki.
// Firefox ve Safari'de paylaşılan ses bir ses aygıtından alınır (aygitsesi.js).
//
// Ses herkese, görüntü yalnızca izleyene gönderilir.
const yayin = {
	goruntu: null, // ekranın izi
	ekransiz: false, // görüntü gönderilmiyor
	hamSes: null, // yakalanan ses
	aygit: null, // ses bir ses aygıtından alınıyorsa: { id, ad }
	cikarici: null, // aygıtın sesinden kanaldakilerin sesini çıkaran düzenek (cikarici.js)
	olcer: null,
	// Gönderilen ses. Ses bağlamı durmuşken çıkarıcı susar: ham ses gider.
	get ses() {
		return this.cikarici && baglam.state === 'running' ? this.cikarici.iz : this.hamSes;
	},
};
const yayinVar = () => !!(yayin.goruntu || yayin.hamSes);
const yayinBilgisi = () => (yayinVar() ? { goruntu: !!yayin.goruntu && !yayin.ekransiz, ses: !!yayin.hamSes } : null);
const gidenGoruntu = (es) => (yayin.ekransiz || !es.izliyor ? null : yayin.goruntu);

let yayinDesteklenmiyor = false; // tarayıcı seçim penceresini açmadan reddetti (ör. "masaüstü sitesi" kipindeki telefon)
const ekranPaylasilabilir = () => !yayinDesteklenmiyor && !!navigator.mediaDevices?.getDisplayMedia;
// Ekran yakalamasının ses kısıtlarını yalnızca ekranla birlikte ses de verebilen tarayıcılar tanır.
function ekranSesiVar() {
	const kisitlar = navigator.mediaDevices.getSupportedConstraints();
	return !!(kisitlar.suppressLocalAudioPlayback || kisitlar.restrictOwnAudio);
}

const TAM_KARE = { frameRate: { ideal: GORUNTU_KARE, max: GORUNTU_KARE } };
const ISLEMESIZ_SES = { echoCancellation: false, noiseSuppression: false, autoGainControl: false }; // işlemler müziği bozar

function yayinDegisti() {
	izleriHerkeseBagla();
	if (sesKanal) gonder({ type: 'yayin', yayin: yayinBilgisi() });
	yayinlarCiz();
	yayinMenusuCiz();
}

// Tarayıcının seçim penceresi; vazgeçilirse null.
async function ekranIste({ sesli, sekme }) {
	const baslangic = Date.now();
	windowsProgrami?.postMessage('ekran-seciliyor');
	try {
		return await navigator.mediaDevices.getDisplayMedia({
			video: sekme ? { ...TAM_KARE, displaySurface: 'browser' } : TAM_KARE,
			// restrictOwnAudio: bu sekmenin sesi (kanaldakilerin konuşması) bilgisayarın sesine karışmasın.
			audio: sesli && { ...ISLEMESIZ_SES, restrictOwnAudio: true },
			systemAudio: 'include',
			selfBrowserSurface: 'exclude',
			surfaceSwitching: 'include',
		});
	} catch (h) {
		if (!['NotAllowedError', 'AbortError'].includes(h.name)) durum('Paylaşım başlatılamadı: ' + hataYazi(h), true);
		else if (Date.now() - baslangic < 400) {
			// Pencere açılmadan reddedildi.
			yayinDesteklenmiyor = true;
			yayinMenusuCiz();
			durum('Bu tarayıcı ya da cihaz ekran paylaşımına izin vermiyor; paylaşılanları izleyip dinleyebilirsin.', true);
		}
		return null;
	} finally {
		windowsProgrami?.postMessage('ekran-secildi');
	}
}

async function yayinBaslat(ekransiz) {
	if (ekransiz && !ekranSesiVar()) return aygittanPaylas();
	const akis = await ekranIste({ sesli: true, sekme: ekransiz });
	if (!akis) return;
	const [ses] = akis.getAudioTracks();
	if (!sesKanal) return akisiDurdur(akis);
	if (ekransiz && !ses) {
		akisiDurdur(akis);
		return durum('Ses gelmedi: seçim penceresinde sesi paylaşma seçeneğini aç (sekmenin sesi her bilgisayarda; tüm bilgisayarın sesi Windows ve Mac\'te "Tüm ekran" ile).', true);
	}
	yayiniBirak(); // süren paylaşım yerini buna bırakır
	goruntuTak(akis.getVideoTracks()[0], ekransiz);
	if (ses) sesTak(ses);
	yayinDegisti();
	if (ekransiz) durum('Ekransız paylaşıyorsun: yalnızca ses gidiyor. Hoparlörden dinliyorsan mikrofonun da bu sesi alır; kulaklık kullan.');
	else if (ses) durum('Ekranın ve sesi paylaşılıyor.');
	else if (ekranSesiVar()) durum('Ekranın paylaşılıyor (ses yok: seçerken sesi de paylaşabilirsin).');
	else durum('Ekranın paylaşılıyor (sessiz). Bilgisayarın sesini de paylaşmak için: "Ses ekle".');
}

// Tarayıcının "Paylaşımı durdur" çubuğu ya da paylaşılan pencerenin kapanması izi bitirir: yakalamanın kendi sesi de
// onunla gider; ses bir ses aygıtından geliyorsa paylaşım ekransız sürer.
function goruntuTak(iz, ekransiz) {
	yayin.goruntu = iz;
	yayin.ekransiz = ekransiz;
	iz.contentHint = 'motion'; // oyun, video: akıcılık öncelikli
	if (ekransiz) kareHiziniUygula();
	iz.addEventListener('ended', () => {
		if (yayin.goruntu !== iz) return;
		if (!yayin.aygit) return yayinDurdur();
		yayin.goruntu = null;
		yayin.ekransiz = true;
		yayinDegisti();
		durum('Ekran paylaşımı bitti; ses paylaşımı sürüyor.');
	});
}
const kareHiziniUygula = () => yayin.goruntu.applyConstraints(yayin.ekransiz ? { frameRate: { max: 1 } } : TAM_KARE).catch(() => {});

// aygit: ses bir ses aygıtındansa (bkz. aygitSesiniPaylas).
function sesTak(iz, aygit = null, cikarici = null) {
	yayinSesiniBirak();
	Object.assign(yayin, { hamSes: iz, aygit, cikarici });
	iz.contentHint = 'music';
	iz.addEventListener('ended', () => {
		if (yayin.hamSes !== iz) return;
		const surer = yayinSesiBitti();
		if (aygit) durum(`Ses aygıtı kapandı; ${surer ? 'yalnızca ekranın gidiyor' : 'paylaşım bitti'}.`, true);
	});
	yayin.olcer = seviyeOlcer(new MediaStream([yayin.ses]), (caliyor, seviye) => kartSesi(null, caliyor, seviye));
	yankiReferansGuncelle();
}
// Ekran gösteriliyorsa paylaşım onunla sürer.
function yayinSesiBitti() {
	const surer = !!yayin.goruntu && !yayin.ekransiz;
	if (surer) {
		yayinSesiniBirak();
		yayinDegisti();
	} else yayinDurdur();
	return surer;
}
function yayinSesiniBirak() {
	yayin.olcer?.dur();
	yayin.cikarici?.kapat();
	yayin.hamSes?.stop();
	Object.assign(yayin, { hamSes: null, aygit: null, cikarici: null, olcer: null });
}

// Ekranı göster / gizle. Ses aygıtından paylaşımda ekran henüz seçilmediyse önce seçilir.
function ekransizAyarla(ekransiz) {
	if (!yayin.goruntu) return ekranEkle();
	yayin.ekransiz = ekransiz;
	kareHiziniUygula();
	yayinDegisti();
	durum(ekransiz ? 'Ekranın gizlendi; yalnızca ses gidiyor.' : 'Ekranın yeniden görünüyor.');
}
async function ekranEkle() {
	const akis = await ekranIste({ sesli: false });
	if (!akis) return;
	if (!yayin.hamSes || yayin.goruntu) return akisiDurdur(akis); // seçerken paylaşım bitti
	goruntuTak(akis.getVideoTracks()[0], false);
	yayinDegisti();
	durum('Ekranın da paylaşılıyor.');
}

function yayiniBirak() {
	aygitIstegi = null; // açılmakta olan ses aygıtından da vazgeçilir
	yayinSesiniBirak();
	yayin.goruntu?.stop();
	yayin.goruntu = null;
	yayin.ekransiz = false;
}
function yayinDurdur() {
	yayiniBirak();
	yayinMenuKapat();
	yayinDegisti();
}

// ---------------------------------------------------------------- kanaldakilerin paylaşımı

// Birinin ekranını izle ya da izleme (yalnızca görüntü; sesi sürer).
function izlemeAyarla(es, izle) {
	es.izliyorum = izle;
	izleBildir(es);
	yayinlarCiz();
}
// Paylaşana söylenir. İkimizden biri kopuksa ulaşmaz: kanalda her (yeniden) görüşünce yinelenir (esGirdi).
const izleBildir = (es) => gonder({ type: 'izle', to: es.ad, izle: es.izliyorum, oturum: es.oturum });
function izleGeldi({ from, izle, oturum }) {
	const es = esler.get(from);
	if (!es) return;
	es.izliyor = izle;
	// Bağlantılarımız birbirinin değil: birimiz kopukken adı bir başkası almış.
	if (es.teklifci && es.pc?.signalingState === 'stable' && oturum && oturum !== es.oturum) pcKur(es);
	izleriBagla(es);
	yayinlarCiz(); // izleyen sayısı
}

// Sunucudan yeni durumlar geldi (onceki: ad -> eski durum): başlayan, biten, gizlenen paylaşımlar.
function yayinDurumlariDegisti(onceki) {
	for (const es of esler.values()) {
		const eski = onceki.get(es.ad)?.yayin;
		const yeni = sesDurumlari.get(es.ad)?.yayin;
		if (eski && !yeni) {
			if (!es.izliyorum) izlemeAyarla(es, true); // bir sonraki paylaşımı yine kendiliğinden izlenir
			sesCal('kisi-cikti');
		} else if (!eski && yeni) {
			durum(yeni.goruntu ? `${es.ad} ekranını paylaşıyor.` : `${es.ad} ekransız paylaşıyor (yalnızca ses).`);
			sesCal('kisi-girdi');
		} else if (eski && eski.goruntu !== yeni.goruntu) {
			durum(yeni.goruntu ? `${es.ad} ekranını gösteriyor.` : `${es.ad} ekranını gizledi; yalnızca sesi geliyor.`);
		}
	}
}
