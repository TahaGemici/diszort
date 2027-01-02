// Kanaldakilerden gelen ses ve görüntü.
'use strict';

// Kişinin konuşması ('ses') ya da paylaştığı ses ('yayin'). Her biri kendi <audio>'sunda çalar; seviyesi ve susturması
// yalnızca sende geçerli ve kalıcıdır. Öğe baştan açılır: telefonda sonradan başlayan paylaşım için yeniden dokunmak
// gerekmez.
function gelenSes(ad, tur) {
	const oge = el('audio');
	oge.autoplay = true;
	$('ses-akislari').append(oge);
	return {
		ad,
		tur,
		oge,
		tr: null, // bağlantıdaki kanalı
		seviye: Number(depoOku(`${tur}-seviye-${ad}`, 100)),
		susturuldu: depoOku(`${tur}-sustur-${ad}`) === '1',
		olcer: null,
		// Ölçümler (bkz. olcum.js)
		olcum: null,
		pencere: [],
		sayac: {},
	};
}
function gelenSesiKaydet(ses) {
	depoYaz(`${ses.tur}-seviye-${ses.ad}`, ses.seviye);
	depoYaz(`${ses.tur}-sustur-${ses.ad}`, ses.susturuldu ? '1' : null);
}

// Kişi adını değiştirdi: susturması ve seviyesi yeni adına geçer (kanalda olmasa da).
function gelenSesAyariniTasi(eski, yeni) {
	for (const ayari of ['ses-seviye-', 'ses-sustur-', 'yayin-seviye-', 'yayin-sustur-']) {
		depoYaz(ayari + yeni, depoOku(ayari + eski, null));
		depoYaz(ayari + eski, null);
	}
}

// Kanalın izi geldi (sira: bkz. sesli.js, eşler).
function izGeldi(es, sira, iz) {
	if (sira === 2) {
		es.goruntu.iz = iz;
		iz.onmute = iz.onunmute = yayinlarCiz; // görüntü gelince "bekleniyor" kalkar
		return yayinlarCiz();
	}
	const { oge } = sira ? es.yayin : es.mik;
	oge.srcObject = new MediaStream([iz]);
	oge.play().catch(() => {}); // başlatılamazsa: bkz. calmaTuru
	olcerleriUydur(es);
}

// Susturma, seviye, sağırlık ya da hoparlör değişti.
function esSesUygula(es) {
	for (const { oge, seviye, susturuldu } of [es.mik, es.yayin]) {
		oge.muted = ayar.sagir || susturuldu;
		oge.volume = seviye / 100;
	}
	hoparloruUygula(es);
	esKutusuCiz(es);
	yayinlarCiz();
}
// Safari hoparlörü ancak sayfaya dokunulunca seçtirir: kanala sonradan girenin sesi, sonraki dokunuşta (sesleriAc) geçer.
function hoparloruUygula(es) {
	for (const { oge } of [es.mik, es.yayin]) if (oge.setSinkId && oge.sinkId !== ayar.cikisId) oge.setSinkId(ayar.cikisId).catch(() => {});
}

// Konuşurken kişi, ses geldikçe paylaşımının kartı ışır. Paylaşımınki yalnızca paylaşım sürerken ölçülür.
function olcerleriUydur(es) {
	const uydur = (ses, akis, goster) => {
		if (ses.olculen === akis) return;
		ses.olcer?.dur();
		ses.olculen = akis;
		ses.olcer = akis && seviyeOlcer(akis, (geliyor, seviye) => goster(geliyor && !ayar.sagir && !ses.susturuldu, seviye));
	};
	uydur(es.mik, es.mik.oge.srcObject, (konusuyor) => konusmaGuncelle(es.ad, konusuyor));
	uydur(es.yayin, sesDurumlari.get(es.ad)?.yayin?.ses ? es.yayin.oge.srcObject : null, (geliyor, seviye) => kartSesi(es, geliyor, seviye));
}

// Konuşan kişinin kutusu, kenar çubuğundaki satırı ve (bensem) kullanıcı kartı ışır.
function konusmaGuncelle(ad, konusuyor) {
	if (konusuyor === konusanlar.has(ad)) return;
	if (konusuyor) konusanlar.add(ad);
	else konusanlar.delete(ad);
	const satirlar = [...document.querySelectorAll('.ses-kisi, .ses-uyesi')].filter((e) => e.dataset.ad === ad);
	if (ad === benimAdim) satirlar.push($('ben-ses-satir'), $('ben-avatar'));
	for (const e of satirlar) e.classList.toggle('konusuyor', konusuyor);
}

// ---------------------------------------------------------------- sesi başlatma
//
// Tarayıcı, sesi kullanıcı sayfaya dokunmadan başlatmayabilir (ör. yenilenen sayfa kanala kendiliğinden dönünce). Duran
// ses iki saniyedir çalmıyorsa "Sesi başlat" düğmesi çıkar.

const duranSesler = () => [...esler.values()].flatMap((es) => [es.mik.oge, es.yayin.oge]).filter((a) => a.srcObject && a.paused && !a.muted);
function sesleriCal() {
	for (const a of duranSesler()) a.play().catch(() => {});
	for (const v of document.querySelectorAll('#yayinlar video')) if (v.paused && v.srcObject) v.play().catch(() => {});
}
let duruyor = 0; // saniye
function calmaTuru() {
	duruyor = duranSesler().length ? duruyor + 1 : 0;
	$('ses-ac').hidden = duruyor < 2;
	if (duruyor % 3 === 2) sesleriCal();
}
// Dokununca (dokunmatikte tarayıcı izni parmak kalkınca verir). Yalnızca duran ses çalınır: her dokunuşta bir şey çalmak
// iPhone'da arka plandaki müziği durdurabilir.
function sesleriAc() {
	if (!sesKanal) return;
	sesBaglami();
	sesleriCal();
	esler.forEach(hoparloruUygula);
	ekraniAcikTut();
	arkaPlandaTut();
}
for (const olay of ['pointerup', 'keydown']) document.addEventListener(olay, sesleriAc);
$('ses-ac').addEventListener('click', sesleriAc);

// Telefon arka plandan döndü: durmuş sesler çalar, arka planda biten mikrofon yeniden alınır, bağlantılar onarılır.
function sesUyandir() {
	if (!sesKanal) return;
	sesleriAc();
	if (!mikHatasi || mikMesgul) mikrofonuUydur();
	kurtarmaTuru();
}
