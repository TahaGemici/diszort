// Sesli kanal: giriş, çıkış; kanaldakilerle P2P bağlantılar.
'use strict';

let sesKanal = ''; // içinde olduğun sesli kanal
let sesGirisi = null; // giriliyor: { kanal, gonderildi: istek sunucuya gitti }
let sesGirisZamani = 0;
let sesIsleri = []; // kanaldayken dönen zamanlayıcılar
const esler = new Map(); // ad -> eş (bkz. esYap)
const sesDurumlari = new Map(); // ad -> sunucunun bildirdiği { kanal, sessiz, sagir, askida, yayin }
const konusanlar = new Set();

// ---------------------------------------------------------------- giriş / çıkış

async function sesAc(kanal) {
	cekmeceleriKapat();
	if (kanal === sesKanal) return sesKartiAc();
	if (sesGirisi) return; // çift tıklama
	if (!bagliyim) return durum('Sunucuya bağlanmadan sesli kanala girilmez.', true);
	const giris = (sesGirisi = { kanal, gonderildi: false });
	sesBaglami(); // tarayıcı sesi ancak bir tıklamayla başlatır
	await mikrofonuUydur();
	if (sesGirisi !== giris) return; // mikrofon izni beklenirken vazgeçildi
	if (!bagliyim) return sesGirisiBasarisiz();
	giris.gonderildi = true;
	gonder({ type: 'ses-gir', kanal, sessiz: mikSessizMi(), sagir: ayar.sagir, yayin: yayinBilgisi() });
	canlilikDenetle(10000); // yanıt gelmezse bağlantı ölüdür: yenilenir, girişten vazgeçilir (bkz. baglantiKoptu)
}
// Kanal dolu ya da silinmiş, yanıt gelmedi. Başka bir kanaldayken yenisine girilemediyse eskisinde kalınır; yeniden
// bağlanınca yerim dolmuşsa çıkılır.
function sesGirisiBasarisiz() {
	const kanalimda = !sesGirisi;
	sesGirisi = null;
	if (kanalimda || !sesKanal) sesKapat(false);
}

// Sunucu kanala aldı. devam: yeniden bağlandım, kişilerle bağlantılarım sürüyor.
function sesKatil(m) {
	const yeni = !!sesGirisi?.gonderildi && sesGirisi.kanal === m.kanal;
	if (!yeni && m.kanal !== sesKanal) return; // vazgeçilmişti; arkasından gönderilen 'ses-cik' çıkarır
	const devam = !yeni && m.devam;
	iceAyarla(m);
	if (!devam) for (const ad of esler.keys()) esKapat(ad);
	sesKanal = m.kanal;
	// Listede olmayan birazdan dönebilir (sunucu yeniden başladı): bağlantısı hemen kapatılmaz.
	for (const es of esler.values()) if (!m.kisiler.includes(es.ad)) es.bekleniyor = Date.now();
	for (const ad of m.kisiler) esGirdi(ad, devam);
	if (!sesIsleri.length) sesIsleri = [setInterval(kurtarmaTuru, 1000), setInterval(calmaTuru, 1000), setInterval(istatistikTuru, 2000), setInterval(() => taniGonder(taniVeri()), 10000)];
	if (yeni) {
		sesGirisi = donulecek = null;
		sesGirisZamani = Date.now();
		durum(`${kanalAdi(sesKanal)} kanalına girdin.` + (mikHatasi ? ` (${mikHatasi}; yalnızca dinliyorsun)` : ''));
		sesCal('giris');
		mikrofonuUydur(); // yanıt yoldayken susturulmuş ya da susturma kalkmış olabilir
		sesiNotEt(); // ya da sayfa arka plana alınmış
	}
	ekraniAcikTut();
	arkaPlandaTut(yeni);
	sesArayuzuCiz();
}

function sesKapat(bildir = true) {
	const vardi = !!sesKanal;
	if (bildir && bagliyim && (vardi || sesGirisi)) gonder({ type: 'ses-cik' });
	sesKanal = '';
	sesGirisi = null;
	if (bagliyim) donulecek = null; // bağlantı koptuysa dönünce yeniden denenir
	for (const ad of esler.keys()) esKapat(ad);
	sesIsleri.splice(0).forEach(clearInterval);
	if (vardi) sesCal('cikis');
	yayinDurdur();
	mikrofonuUydur();
	dene(() => ekranKilidi.release());
	arkaPlaniBirak();
	sesArayuzuCiz();
	sesiNotEt();
	debugCiz();
	if (vardi && bildir) durum('Sesli kanaldan ayrıldın.');
}

function mikDegistir() {
	ayar.mikKapali = !ayar.sagir && !ayar.mikKapali; // sağırken mikrofonu açmak sağırlığı da kaldırır
	ayar.sagir = false;
	sesAyariDegisti(ayar.mikKapali);
}
function sagirDegistir() {
	ayar.sagir = !ayar.sagir;
	sesAyariDegisti(ayar.sagir);
}
function sesAyariDegisti(kapandi) {
	ayarKaydet();
	mikrofonuUydur();
	esler.forEach(esSesUygula);
	mikCiz();
	sessizBildir();
	sesCal(kapandi ? 'sessiz' : 'acik');
}
// Kullanıcı kartında ve ses kartında (telefonda kullanıcı kartı çekmecede kalır).
for (const id of ['ben-mikrofon', 'kart-mikrofon']) $(id).addEventListener('click', mikDegistir);
for (const id of ['ben-sagir', 'kart-sagir']) $(id).addEventListener('click', sagirDegistir);
for (const id of ['ben-kapat', 'kart-ayril']) $(id).addEventListener('click', () => sesKapat());

// ---------------------------------------------------------------- eşler
//
// Kanaldaki herkesle ayrı bir bağlantı kurulur (mesh). Her çiftte teklifi adı büyük olan verir: teklifler çakışmaz.
// Bağlantıda hep aynı sırayla üç kanal vardır: mikrofon, paylaşılan ses, ekran. Paylaşım başlayınca kanala yalnızca iz
// takılır; yeniden anlaşmak gerekmez, konuşma kesilmez.

const teklifciMiyim = (ad) => benimAdim > ad;
function esYap(ad) {
	return {
		ad,
		teklifci: teklifciMiyim(ad),
		pc: null,
		oturum: '', // bağlantının kimliği (teklif eden üretir): eskisine ait yanıt ve adaylar ayıklanır
		kuyruk: Promise.resolve(), // gelen açıklamalar sırayla işlenir
		adaylar: [], // uzak açıklamayı bekleyen ICE adayları: { oturum, aday }
		mik: gelenSes(ad, 'ses'), // konuşması
		yayin: gelenSes(ad, 'yayin'), // paylaştığı ses
		goruntu: { tr: null, iz: null }, // paylaştığı ekran
		izliyor: true, // ekranımı izliyor
		izliyorum: true, // ekranını izliyorum
		bekleniyor: 0, // kanalda görünmüyor, dönmesi bekleniyor (ne zamandır)
		redKapali: false, // RED'li sesi çözülemedi (bkz. redBirak)
		olusturma: Date.now(),
		teklifZamani: 0,
		baglandiZaman: 0,
		// Onarım (bkz. kurtarmaTuru): sorun ne zaman başladı, kaçıncı deneme.
		sorunBasi: 0,
		anlasildi: false, // teklif de yanıt da uygulandı
		kurtarma: 0,
		sonKurtarma: 0,
		sonYenile: 0,
		// Ölçümler (bkz. olcum.js): yol { ms, turn }; kalite '' | 'orta' | 'kotu', null: ölçülmedi.
		yol: null,
		kalite: null,
		giden: null,
		gidenKbps: null,
		sifirGiden: 0,
		sonBirikme: 0,
		// Debug paneli: kanalda birlikte olduğumuz sürede.
		toplam: { gelen: { alinan: 0, kayip: 0 }, giden: { alinan: 0, kayip: 0 }, ping: 0, pingSayisi: 0 },
		sayaclar: new Map(),
	};
}
function esOlustur(ad) {
	const es = esYap(ad);
	esler.set(ad, es);
	esKutusuYap(es);
	esSesUygula(es);
	return es;
}
const esSayisi = () => [...esler.values()].filter((es) => !es.bekleniyor).length;

// Kişi kanalda. devam: o (ya da ben) yeniden bağlandı, aramızdaki bağlantı sürüyor olabilir.
function esGirdi(ad, devam) {
	if (!devam) esKapat(ad);
	const es = esler.get(ad) || esOlustur(ad);
	es.bekleniyor = 0;
	izleBildir(es);
	if (!es.pc) {
		if (es.teklifci) pcKur(es);
		else if (devam) yenileIste(es); // onda eski bir bağlantı kalmış olabilir; yenisini kursun
	} else if (es.turnYenile) {
		// Yalnızca teklif eden yeniler: ikisi birden davranınca aynı teklif iki kez uygulanıyor, ses akmıyordu.
		es.turnYenile = false;
		if (es.teklifci) iceYenile(es);
	} else if (es.pc.connectionState === 'connected' || Date.now() - es.olusturma < 15000) {
		// O yokken gönderilen teklif sunucuda düşmüştür.
		if (es.teklifci && es.pc.signalingState === 'have-local-offer') aciklamaGonder(es);
	} else onar(es);
	sesKartiOzetCiz();
	bitHizlariniAyarla();
}

// Biri (belki ben) adını değiştirdi. Çiftin teklif edeni değişmediyse bağlantı sürer, ses kesilmez; değiştiyse iki taraf
// da bağlantıyı bırakır, yeni teklif eden baştan kurar.
function seslideAdDegisti(eski, yeni) {
	for (const harita of [esler, sesDurumlari]) anahtariDegis(harita, eski, yeni);
	if (konusanlar.delete(eski)) konusanlar.add(yeni);
	if (yeni !== benimAdim) gelenSesAyariniTasi(eski, yeni);
	const kisi = esler.get(yeni);
	if (kisi) {
		kisi.ad = kisi.mik.ad = kisi.yayin.ad = yeni;
		esKutusunaAdYaz(kisi);
	}
	for (const es of esler.values()) {
		if (es.teklifci === teklifciMiyim(es.ad)) continue;
		es.teklifci = !es.teklifci;
		pcKapat(es);
		es.kuyruk = Promise.resolve(); // kapananın bekleyen işi sonuçlanmaz (bkz. pcKur)
		es.olusturma = Date.now(); // yanıtlayacaksam teklifi beklerim
		if (es.teklifci) pcKur(es);
		else esDurumuYaz(es);
	}
}

function esKapat(ad) {
	const es = esler.get(ad);
	if (!es) return;
	esler.delete(ad);
	pcKapat(es);
	for (const oge of [es.mik.oge, es.yayin.oge, es.kutu]) oge.remove();
	sesKartiOzetCiz();
	yayinlarCiz();
	bitHizlariniAyarla();
}

function pcKapat(es) {
	const { pc } = es;
	if (pc) {
		pc.onicecandidate = pc.onicecandidateerror = pc.onconnectionstatechange = pc.onnegotiationneeded = pc.ontrack = null;
		pc.close();
	}
	es.pc = es.yol = es.kalite = es.giden = es.gidenKbps = null;
	es.sifirGiden = 0;
	es.sayaclar.clear();
	es.goruntu = { tr: null, iz: null };
	for (const ses of [es.mik, es.yayin]) {
		ses.oge.srcObject = null;
		Object.assign(ses, { tr: null, olcum: null, pencere: [], sayac: {} });
	}
	olcerleriUydur(es);
}

function pcAyari() {
	const ayari = { iceServers: ice.iceServers, bundlePolicy: 'max-bundle', rtcpMuxPolicy: 'require' };
	// NAT/TURN denemek için: localStorage'da 'zorla-turn' = 1 → yalnızca sunucu üzerinden.
	return depoOku('zorla-turn') === '1' ? { ...ayari, iceTransportPolicy: 'relay' } : ayari;
}

// Bağlantıyı (yeniden) kur. Yanıtlayan, teklifteki oturumla kurar; kanalları teklif oluşturur.
function pcKur(es, oturum = rastgele(12)) {
	pcKapat(es);
	const pc = (es.pc = new RTCPeerConnection(pcAyari()));
	es.oturum = oturum;
	es.sonTeklif = '';
	// Kapanan bağlantının bekleyen işi hiç sonuçlanmaz (W3C): uygulanmakta olan yanıt, yenisinin yanıtını bekletmesin.
	if (es.teklifci) es.kuyruk = Promise.resolve();
	es.olusturma = es.sorunBasi = Date.now();
	pc.onicecandidate = ({ candidate }) => candidate && gonder({ type: 'ice', to: es.ad, ice: candidate, oturum });
	pc.onicecandidateerror = (e) => taniGonder({ olay: 'ice-hata', es: es.ad, kod: e.errorCode, metin: e.errorText, url: e.url });
	pc.onconnectionstatechange = () => esDurumDegisti(es);
	pc.ontrack = ({ track, transceiver }) => izGeldi(es, pc.getTransceivers().indexOf(transceiver), track);
	if (es.teklifci) {
		for (const iz of [gidenIz || 'audio', yayin.ses || 'audio', gidenGoruntu(es) || 'video']) pc.addTransceiver(iz, { direction: 'sendrecv' });
		kanallariTani(es);
		pc.onnegotiationneeded = () => teklifVer(es);
	}
	esDurumuYaz(es);
}
function kanallariTani(es) {
	[es.mik.tr, es.yayin.tr, es.goruntu.tr] = es.pc.getTransceivers();
	kodekSirasiAyarla(es);
}

// Gönderilenleri kanallara tak: mikrofon, paylaştığım ses, izliyorsa ekranım.
async function izleriBagla(es) {
	await Promise.all([izTak(es.mik.tr, gidenIz), izTak(es.yayin.tr, yayin.ses), izTak(es.goruntu.tr, gidenGoruntu(es))]);
	bitHiziAyarla(es);
}
// replaceTrack hemen uygulanmaz (süren anlaşmayı bekler): son verilen ize bakılır. Yoksa o sırada susturulan mikrofon,
// gizlenen ekran o kişide takılı kalıyordu.
const verilenIzler = new WeakMap(); // gönderici -> son verilen iz
function izTak(tr, iz) {
	const gonderici = tr?.sender;
	if (!tr || (verilenIzler.has(gonderici) ? verilenIzler.get(gonderici) : gonderici.track) === iz) return;
	verilenIzler.set(gonderici, iz);
	return gonderici.replaceTrack(iz).catch(() => verilenIzler.delete(gonderici));
}
const izleriHerkeseBagla = () => esler.forEach(izleriBagla);

// ---------------------------------------------------------------- anlaşma

const aciklamaGonder = (es) => gonder({ type: 'sdp', to: es.ad, sdp: es.pc.localDescription, oturum: es.oturum });

async function teklifVer(es, iceRestart = false) {
	const { pc } = es;
	if (pc?.signalingState !== 'stable') return;
	try {
		const teklif = await pc.createOffer({ iceRestart });
		if (pc.signalingState !== 'stable') return; // bu arada kapandı ya da başka bir teklif verildi
		await pc.setLocalDescription(yerelAciklama(teklif));
		es.teklifZamani = Date.now();
		aciklamaGonder(es);
	} catch (h) {
		taniGonder({ olay: 'teklif-hata', es: es.ad, metin: hataYazi(h) });
	}
}

function sdpGeldi({ from, sdp, oturum }) {
	if (!sesKanal) return;
	const es = esler.get(from) || esOlustur(from);
	es.bekleniyor = 0;
	if (sdp.type !== (es.teklifci ? 'answer' : 'offer')) return; // yön değişmeden önce yola çıkmış
	es.kuyruk = es.kuyruk
		.then(() => esler.get(es.ad) === es && (es.teklifci ? yanitiUygula : teklifiYanitla)(es, sdp.sdp, oturum))
		.catch((h) => taniGonder({ olay: 'sdp-hata', es: es.ad, tur: sdp.type, metin: hataYazi(h).slice(0, 200) }));
}

async function teklifiYanitla(es, sdp, oturum) {
	if (!es.pc || es.oturum !== oturum) pcKur(es, oturum);
	const { pc } = es;
	// Aynı teklif yinelendi (yanıtımız kaybolmuş): yanıt da yinelenir. Yeniden uygulansa ses akmıyordu.
	if (es.sonTeklif === sdp) return aciklamaGonder(es);
	await pc.setRemoteDescription(uzakAciklama('offer', sdp, es));
	adaylariUygula(es);
	kanallariTani(es);
	for (const { tr } of [es.mik, es.yayin, es.goruntu]) tr.direction = 'sendrecv';
	await izleriBagla(es);
	await pc.setLocalDescription(yerelAciklama(await pc.createAnswer()));
	es.sonTeklif = sdp;
	aciklamaGonder(es);
}

async function yanitiUygula(es, sdp, oturum) {
	const { pc } = es;
	if (es.oturum !== oturum || pc?.signalingState !== 'have-local-offer') return;
	try {
		await pc.setRemoteDescription(uzakAciklama('answer', sdp, es));
	} catch (h) {
		if (es.pc === pc) pcKur(es); // ör. karşı taraf bağlantısını sıfırdan kurmuş
		throw h;
	}
	adaylariUygula(es);
	bitHiziAyarla(es);
}

function iceGeldi({ from, ice, oturum }) {
	const es = esler.get(from);
	if (!es) return;
	es.adaylar = [...es.adaylar.slice(-200), { oturum, aday: ice }];
	adaylariUygula(es);
}
// Uzak açıklamadan önce gelen adaylar onu, yeni oturumunkiler yeni teklifi bekler.
function adaylariUygula(es) {
	if (!es.pc?.remoteDescription) return;
	const bekleyenler = es.adaylar.filter((a) => a.oturum !== es.oturum);
	for (const a of es.adaylar) if (a.oturum === es.oturum) es.pc.addIceCandidate(a.aday).catch(() => {});
	es.adaylar = bekleyenler;
}

// ---------------------------------------------------------------- onarım

// Teklif eden kendisi onarır: önce ICE'yi yeniler (yeni adaylar; DTLS korunur), iki kez olmazsa baştan kurar. Yanıtlayan
// ondan ister.
function onar(es) {
	es.sonKurtarma = Date.now();
	es.kurtarma++;
	if (!es.teklifci) yenileIste(es);
	else if (es.kurtarma <= 2 && es.pc.remoteDescription && es.pc.signalingState === 'stable') iceYenile(es);
	else pcKur(es);
}
function iceYenile(es) {
	taniGonder({ olay: 'ice-yenile', es: es.ad, deneme: es.kurtarma });
	teklifVer(es, true);
}
// ek: { tam: true } → baştan kur (bkz. sesGozcusu); { teklif: true } → yalnızca yeni teklif (bkz. kodekleriYenile).
function yenileIste(es, ek) {
	es.sonYenile = Date.now();
	gonder({ type: 'yenile', to: es.ad, oturum: es.oturum, ...ek });
}
function yenileGeldi({ from, oturum, tam, teklif }) {
	if (!sesKanal) return;
	const es = esler.get(from) || esOlustur(from);
	es.bekleniyor = 0;
	if (!es.teklifci) return;
	if (es.pc && !es.pc.localDescription) return; // teklif hazırlanıyor: her istekte baştan başlansa yavaş cihazda hiç bitmez
	if (es.pc && es.oturum === oturum && !tam) {
		if (es.pc.signalingState === 'have-local-offer') return aciklamaGonder(es); // yanıtı kaybolmuş
		return teklif ? teklifVer(es) : onar(es);
	}
	// Onda bu bağlantı yok (sayfası yenilendi) ya da baştan kurulmasını istiyor. Yanıt bekleyen teklif yinelenmez: önceki
	// bağlantısıyla yanıtlamışsa yenisiyle el sıkışılamıyor (ICE bağlanıyor, DTLS hiç).
	if (!teklif) pcKur(es);
}

function esDurumDegisti(es) {
	const d = es.pc.connectionState;
	taniGonder({ olay: 'durum', es: es.ad, durum: d, ice: es.pc.iceConnectionState });
	if (d === 'connected') {
		es.baglandiZaman = Date.now();
		bitHiziAyarla(es);
	}
	es.sorunBasi = d === 'connected' ? 0 : es.sorunBasi || Date.now();
	esDurumuYaz(es);
	sesPaneliCiz();
	if (d === 'failed') kurtarmaTuru();
}

// Saniyede bir: bozulan ya da kurulamayan bağlantılar onarılır; denemeler gittikçe seyrekleşir. Sunucuya bağlı değilken
// yapılacak bir şey yoktur.
function kurtarmaTuru() {
	if (!bagliyim) return;
	const simdi = Date.now();
	for (const es of esler.values()) {
		const d = es.pc?.connectionState;
		if (es.bekleniyor) {
			// Bağlantısı sağlamsa ses sürer; giriş freni herkesi sırayla aldığı için dönmesi uzun sürebilir. Sunucuyu
			// duymadığımız süre sayılmaz: bu arada dönmüş olabilir.
			const sirasi = sunucu.girisAralikMs * (esler.size + 1) + 15000;
			if (sonIleti - es.bekleniyor > (!d || d === 'failed' ? 25000 : Math.max(25000, sirasi))) esKapat(es.ad);
			continue;
		}
		if (!d) {
			// Yanıtlayan teklifi bekler; gelmezse ister.
			if (es.teklifci) pcKur(es);
			else if (simdi - Math.max(es.olusturma + 2000, es.sonYenile) > 6000) yenileIste(es);
			continue;
		}
		if (d === 'connected') {
			es.sorunBasi = es.kurtarma = 0;
			continue;
		}
		if (es.teklifci && es.pc.signalingState === 'have-local-offer' && simdi - es.teklifZamani > 8000) {
			es.teklifZamani = simdi; // teklif yolda kaybolmuş (sunucu o sırada kapalıydı)
			aciklamaGonder(es);
		}
		// Teklifle yanıt yavaş cihazda saniyeler sürer (teklif bu arada yinelenir); bağlanma süresi ondan sonra başlar.
		const anlasildi = !!(es.pc.localDescription && es.pc.remoteDescription);
		if (es.anlasildi !== anlasildi) es.sorunBasi = simdi;
		es.anlasildi = anlasildi;
		es.sorunBasi ||= simdi;
		const sabir = { failed: 0, disconnected: 5000 }[d] ?? (anlasildi ? 12000 : 30000);
		const ara = Math.min(30000, 4000 * 2 ** es.kurtarma);
		if (simdi - es.sorunBasi >= sabir && simdi - es.sonKurtarma >= ara) onar(es);
	}
}
