// Ekran ve ses paylaşımı.
'use strict';

// "Ekransız paylaşım" da bir ekran paylaşımıdır: yakalama sürer, yalnızca sesi gönderilir. Görüntü izi durdurulmaz
// (tarayıcı sesi de kesebilir), saniyede bir kareye iner; ekran böylece yeniden seçilmeden gösterilip gizlenir.
//
// Ses herkese, görüntü yalnızca izleyene gönderilir.
const yayin = {
	goruntu: null, // ekranın izi; paylaşım sürdükçe vardır
	ekransiz: false, // görüntü gönderilmiyor
	ses: null,
	olcer: null,
};
const yayinVar = () => !!yayin.goruntu;
const yayinBilgisi = () => (yayinVar() ? { goruntu: !yayin.ekransiz, ses: !!yayin.ses } : null);
const gidenGoruntu = (es) => (yayin.ekransiz || !es.izliyor ? null : yayin.goruntu);

let yayinDesteklenmiyor = false; // tarayıcı seçim penceresini açmadan reddetti (ör. "masaüstü sitesi" kipindeki telefon)
const ekranPaylasilabilir = () => !yayinDesteklenmiyor && !!navigator.mediaDevices?.getDisplayMedia;
// Safari ekranı sessiz verir; paylaşılan sesin kısıtlarını da tanımaz.
const sesPaylasilabilir = () => ekranPaylasilabilir() && !!navigator.mediaDevices.getSupportedConstraints().suppressLocalAudioPlayback;
const SESI_NASIL = 'sekmenin sesi her bilgisayarda gider, bütün bilgisayarın sesi Windows ve Mac\'te "Tüm ekran" seçilince, Linux\'ta Linux programıyla';

const TAM_KARE = { frameRate: { ideal: GORUNTU_KARE, max: GORUNTU_KARE } };

function yayinDegisti() {
	izleriHerkeseBagla();
	if (sesKanal) gonder({ type: 'yayin', yayin: yayinBilgisi() });
	yayinlarCiz();
	yayinMenusuCiz();
}

// Tarayıcının seçim penceresi (sekme: önce sekmeleri gösterir); vazgeçilirse null.
async function ekranIste(sekme) {
	const baslangic = Date.now();
	program?.postMessage('ekran-seciliyor');
	try {
		return await navigator.mediaDevices.getDisplayMedia({
			video: sekme ? { ...TAM_KARE, displaySurface: 'browser' } : TAM_KARE,
			// İşlenmeden (müzik bozulur) ve bu sayfanın sesi (kanaldakilerin konuşması) karışmadan.
			audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, restrictOwnAudio: true },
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
		program?.postMessage('ekran-secildi');
	}
}

async function yayinBaslat(ekransiz) {
	const akis = await ekranIste(ekransiz);
	if (!akis) return;
	if (!sesKanal) return akisiDurdur(akis);
	const [goruntu] = akis.getVideoTracks();
	const [ses = null] = akis.getAudioTracks();
	if (ekransiz && !ses) {
		akisiDurdur(akis);
		return durum(`Ses gelmedi: seçim penceresinde sesi paylaşma seçeneğini aç (${SESI_NASIL}).`, true);
	}
	yayiniBirak(); // süren paylaşım yerini buna bırakır
	Object.assign(yayin, { goruntu, ekransiz, ses });
	goruntu.contentHint = 'motion'; // oyun, video: akıcılık öncelikli
	goruntu.addEventListener('ended', () => izBitti(goruntu));
	if (ekransiz) kareHiziniUygula();
	if (ses) {
		ses.contentHint = 'music';
		ses.addEventListener('ended', () => izBitti(ses));
		yayin.olcer = seviyeOlcer(new MediaStream([ses]), (caliyor, seviye) => kartSesi(null, caliyor, seviye));
	}
	yayinDegisti();
	if (ekransiz) durum('Ekransız paylaşıyorsun: yalnızca ses gidiyor. Hoparlörden dinliyorsan mikrofonun da bu sesi alır; kulaklık kullan.');
	else durum(ses ? 'Ekranın ve sesi paylaşılıyor.' : `Ekranın paylaşılıyor (${sesPaylasilabilir() ? 'ses yok: seçerken sesi de paylaşabilirsin' : 'bu tarayıcıda sessiz'}).`);
}
// Tarayıcının "Paylaşımı durdur"u ya da paylaşılan pencerenin kapanması paylaşımı bitirir. Yalnızca sesi kesildiyse
// gösterilen ekran sürer.
function izBitti(iz) {
	if (iz === yayin.goruntu || (iz === yayin.ses && yayin.ekransiz)) yayinDurdur();
	else if (iz === yayin.ses) {
		yayinSesiniBirak();
		yayinDegisti();
	}
}
const kareHiziniUygula = () => yayin.goruntu.applyConstraints(yayin.ekransiz ? { frameRate: { max: 1 } } : TAM_KARE).catch(() => {});

// Ekranı göster / gizle (yalnızca sesli paylaşımda).
function ekransizAyarla(ekransiz) {
	yayin.ekransiz = ekransiz;
	kareHiziniUygula();
	yayinDegisti();
	durum(ekransiz ? 'Ekranın gizlendi; yalnızca ses gidiyor.' : 'Ekranın yeniden görünüyor.');
}

function yayinSesiniBirak() {
	yayin.olcer?.dur();
	yayin.ses?.stop();
	yayin.olcer = yayin.ses = null;
}
function yayiniBirak() {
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
