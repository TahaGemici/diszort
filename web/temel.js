// Diszort — tarayıcı tarafı.
// Discord'umsu: önce grup seçilir, sonra solda yazılı/sesli kanallar, ortada sohbet, sağda üyeler. Açık sayfa
// tek bir gruba aittir; başka gruba geçince sayfa yenilenir, öncekinden bir şey kalmaz.
// Yazılı mesajlar yalnızca sunucuda saklanır (bir hafta), tarayıcıya yazılmaz; sesli kanallarda ses ve ekran paylaşımı
// (ekranlı ya da ekransız, yalnızca ses) P2P akar (mesh WebRTC, doğrudan bağlanamayanlar TURN
// üzerinden). Dosyalar da P2P'dir: sunucuya yüklenmez, paylaşanın tarayıcısından doğrudan alınır.
//
// Sunucuyla bağlantı koparsa (ağ değişti, sunucu güncellendi) ses bağlantıları KAPATILMAZ: ses
// sunucudan geçmediği için konuşma sürer; geri bağlanınca kanala "devam" denir ve yalnızca bozulan
// eş bağlantıları yeniden kurulur. Her eş bağlantısının bir "oturum" kimliği vardır (teklif eden
// üretir); eski bağlantıya ait yanıt/adaylar bununla ayıklanır.
'use strict';

// ---------------------------------------------------------------- yardımcılar

const $ = (id) => document.getElementById(id);
function el(etiket, sinif, metin) {
	const e = document.createElement(etiket);
	if (sinif) e.className = sinif;
	if (metin != null) e.textContent = metin;
	return e;
}
function depoOku(ad, varsayilan = '') {
	try {
		const d = localStorage.getItem(ad);
		return d === null ? varsayilan : d;
	} catch {
		return varsayilan;
	}
}
function depoYaz(ad, deger) {
	dene(() => (deger == null ? localStorage.removeItem(ad) : localStorage.setItem(ad, String(deger))));
}
// Sekmenin deposu (sayfa yenilenince kalır, sekme kapanınca gider): JSON; okununca silinir.
function oturumAl(ad) {
	try {
		const v = JSON.parse(sessionStorage.getItem(ad) || 'null');
		sessionStorage.removeItem(ad);
		return v;
	} catch {
		return null;
	}
}
function oturumYaz(ad, deger) {
	dene(() => (deger == null ? sessionStorage.removeItem(ad) : sessionStorage.setItem(ad, JSON.stringify(deger))));
}
const medyaSorgu = (q) => typeof window.matchMedia === 'function' && window.matchMedia(q).matches;
const dokunmatik = () => medyaSorgu('(pointer: coarse)');
const rastgeleBayt = (n) => crypto.getRandomValues(new Uint8Array(n));
function rastgeleKimlik(n = 12) {
	const harf = 'abcdefghijklmnopqrstuvwxyz0123456789';
	let s = '';
	for (const b of rastgeleBayt(n)) s += harf[b % harf.length];
	return s;
}
const rastgeleHex = (n = 24) => [...rastgeleBayt(Math.ceil(n / 2))].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, n);
// Hata verirse yok say (kapanmış bir şeyi kapatmak, her tarayıcıda olmayan bir özellik gibi zararsız
// durumlar için).
function dene(is) {
	try {
		return is();
	} catch {}
}
// Düğme (type=button: bir formun içindeyse formu göndermesin).
function dugme(sinif, metin, tikla, baslik) {
	const d = el('button', sinif, metin);
	d.type = 'button';
	if (baslik) d.title = baslik;
	if (tikla) d.onclick = tikla;
	return d;
}
const hataYazi = (h) => String((h && h.message) || h || '');

// ---------------------------------------------------------------- simgeler (satır içi SVG)

const SIMGE_HOPARLOR = '<path d="M4 9.5h3.5L12 5v14l-4.5-4.5H4z"/>';
const SIMGE_KULAKLIK =
	'<path d="M3.5 17v-4.5a8.5 8.5 0 0 1 17 0V17"/><path d="M20.5 15.5V17a2.5 2.5 0 0 1-2.5 2.5h-1v-6h1a2.5 2.5 0 0 1 2.5 2z"/>' +
	'<path d="M3.5 15.5V17A2.5 2.5 0 0 0 6 19.5h1v-6H6a2.5 2.5 0 0 0-2.5 2z"/>';
const SIMGELER = {
	// Diszort: Discord'a benzeyen oyun kolu yüzü (kendi çizimimiz) ve üstünde kırmızı çarpı. Renkleri
	// kendinden (simgelerin currentColor çizgisi kullanılmaz).
	diszort:
		'<rect width="24" height="24" rx="6.5" fill="#5865f2" stroke="none"/><g transform="translate(12 12.3) scale(0.84) translate(-12 -12)"><path fill="#fff" stroke="none" fill-rule="evenodd" d="M6.6 4.9C9.6 5.9 14.4 5.9 17.4 4.9C19.4 5.6 20.6 7.2 21.2 9.6C22 12.6 21.9 15.4 21.2 17.3C20 18.4 18.6 19.1 17.3 19.4L16.3 17.9C13.5 18.6 10.5 18.6 7.7 17.9L6.7 19.4C5.4 19.1 4 18.4 2.8 17.3C2.1 15.4 2 12.6 2.8 9.6C3.4 7.2 4.6 5.6 6.6 4.9ZM7.35 12.5a1.65 1.85 0 1 0 3.3 0a1.65 1.85 0 1 0 -3.3 0ZM13.35 12.5a1.65 1.85 0 1 0 3.3 0a1.65 1.85 0 1 0 -3.3 0Z"/></g><path d="M5.6 5.6 18.4 18.4M18.4 5.6 5.6 18.4" fill="none" stroke="#5865f2" stroke-width="3" stroke-linecap="round"/><path d="M5.6 5.6 18.4 18.4M18.4 5.6 5.6 18.4" fill="none" stroke="#f23f43" stroke-width="1.75" stroke-linecap="round"/>',
	mik: '<rect x="9" y="3" width="6" height="11.5" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0"/><path d="M12 18v3"/>',
	'mik-kapali':
		'<path d="M15 10.5V6a3 3 0 0 0-5.6-1.5"/><path d="M9 9v2.5a3 3 0 0 0 4.4 2.6"/><path d="M5.5 11.5a6.5 6.5 0 0 0 10.6 5"/>' +
		'<path d="M18.5 11.5a6.4 6.4 0 0 1-.7 2.9"/><path d="M12 18v3"/><path d="M3.5 3.5l17 17"/>',
	kulaklik: SIMGE_KULAKLIK,
	'kulaklik-kapali': SIMGE_KULAKLIK + '<path d="M3 3l18 18"/>',
	ayar:
		'<path d="M4 6h8M16 6h4M4 12h2M10 12h10M4 18h10M18 18h2"/><circle cx="14" cy="6" r="2"/><circle cx="8" cy="12" r="2"/><circle cx="16" cy="18" r="2"/>',
	ayril:
		'<path d="M3.3 13.7c4.8-4.3 12.6-4.3 17.4 0 .5.5.6 1.3.1 1.8l-1.5 1.6c-.4.5-1.1.5-1.6.2l-2-1.4a1.2 1.2 0 0 1-.5-1.2l.2-1.3a10 10 0 0 0-6.8 0l.2 1.3c.1.5-.1.9-.5 1.2l-2 1.4c-.5.3-1.2.3-1.6-.2l-1.5-1.6a1.3 1.3 0 0 1 .1-1.8z"/>',
	kare: '<path d="M5 9h15M4 15h15M10.5 3.5 8.5 20.5M16 3.5l-2 17"/>',
	hoparlor: SIMGE_HOPARLOR + '<path d="M15.5 8.8a4.5 4.5 0 0 1 0 6.4"/><path d="M18.4 6a8.5 8.5 0 0 1 0 12"/>',
	'hoparlor-kapali': SIMGE_HOPARLOR + '<path d="M16 9.5l5 5M21 9.5l-5 5"/>',
	arti: '<path d="M12 5v14M5 12h14"/>',
	x: '<path d="M6 6l12 12M18 6 6 18"/>',
	ekle: '<circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/>',
	gonder: '<path d="M4.4 12 3.2 4.6a.8.8 0 0 1 1.1-.8l16 7.5a.8.8 0 0 1 0 1.4l-16 7.5a.8.8 0 0 1-1.1-.8z"/><path d="M4.4 12H11"/>',
	kisiler: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8"/><path d="M18.5 14a6.5 6.5 0 0 1 3 6"/>',
	menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
	sinyal: '<path stroke-width="2.6" d="M5 19v-3M10 19v-7M15 19V8M20 19V4"/>',
	asagi: '<path d="m6 9 6 6 6-6"/>',
	uyari: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
	dosya: '<path d="M14 3H6.5A1.5 1.5 0 0 0 5 4.5v15A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5V8z"/><path d="M14 3v5h5"/>',
	indir: '<path d="M12 4v11M7 10.5l5 5 5-5M5 20h14"/>',
	buyut: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5M10.5 7.5v6M7.5 10.5h6"/>',
	kucult: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5M7.5 10.5h6"/>',
	disari: '<path d="M14 4h6v6M20 4l-8.5 8.5"/><path d="M18 13.5v5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6h5"/>',
	ekran: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
	'ekran-kapali': '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/><path d="M3 3l18 18"/>',
	yayin: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/><path d="M12 13V7.5M9.5 10 12 7.5l2.5 2.5"/>',
	dur: '<rect x="6" y="6" width="12" height="12" rx="1.5"/>',
	'tam-ekran': '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
	veritabani:
		'<ellipse cx="12" cy="5.5" rx="7.5" ry="2.5"/><path d="M4.5 5.5v13c0 1.4 3.4 2.5 7.5 2.5s7.5-1.1 7.5-2.5v-13"/><path d="M4.5 12c0 1.4 3.4 2.5 7.5 2.5s7.5-1.1 7.5-2.5"/>',
	yukari: '<path d="M12 20V9M7 13.5l5-5 5 5M5 4h14"/>',
	geri: '<path d="M20 12H5M11 5.5 4.5 12l6.5 6.5"/>',
	olcum: '<path d="M4 4v16h16"/><path d="m7.5 14 3.5-4.5 3 3 5-6.5"/>',
};
const SVG_NS = 'http://www.w3.org/2000/svg';
function ikon(ad, sinif) {
	const svg = document.createElementNS(SVG_NS, 'svg');
	svg.setAttribute('viewBox', '0 0 24 24');
	svg.setAttribute('aria-hidden', 'true');
	svg.setAttribute('focusable', 'false');
	svg.setAttribute('class', 'ikon' + (sinif ? ' ' + sinif : ''));
	svg.innerHTML = SIMGELER[ad] || '';
	return svg;
}
function ikonKoy(e, ad) {
	if (!e || e.dataset.ikonAdi === ad) return;
	e.dataset.ikonAdi = ad;
	e.replaceChildren(ikon(ad));
}
function simgeleriCiz(kok) {
	for (const e of kok.querySelectorAll('[data-ikon]')) ikonKoy(e, e.dataset.ikon);
}

// ---------------------------------------------------------------- bildirim

let tostZaman = null;
// hata=true: bildirim kırmızı gösterilir (kullanıcı hatayı normal bilgiden ayırsın).
function durum(metin, hata = false) {
	const e = $('durum');
	clearTimeout(tostZaman);
	e.textContent = metin || '';
	e.classList.toggle('hata', !!hata);
	e.classList.toggle('gorunur', !!metin);
	if (metin) tostZaman = setTimeout(() => e.classList.remove('gorunur'), hata ? 6000 : 3500);
}
function girisDurum(metin, hata = false, bekliyor = false) {
	const e = $('giris-durum');
	e.textContent = metin || '';
	e.classList.toggle('hata', !!hata);
	e.classList.toggle('bekliyor', !!bekliyor && !!metin);
}
// 'gruplar' (grup listesi; grubun içindeyken uygulamanın üstünde açılır), 'giris' (ad), 'uygulama'.
let acikEkran = '';
function ekran(hangi) {
	acikEkran = hangi;
	$('giris-ekrani').hidden = hangi === 'uygulama';
	$('grup-secimi').hidden = hangi !== 'gruplar';
	$('giris').hidden = hangi !== 'giris';
	$('gruplar-kapat').hidden = !oturumVardi;
	$('uygulama').hidden = !oturumVardi || hangi === 'giris';
}

// ---------------------------------------------------------------- kalıcı ses ayarları

// Paylaşılan sesin bit hızı seçenekleri (kbps, stereo Opus). Tarayıcılar sesi sıkıştırmadan
// gönderemez (Firefox'ta Opus'tan başka müzik kodeği yok); kodlayıcıya giden ses her tarayıcıda 16
// bit. En yükseği 320: Spotify'ın en yüksek kayıplı kalitesi ("Çok yüksek", Ogg Vorbis 320 kbps); Opus
// aynı hızda Vorbis'ten verimli. (Opus 510'a kadar çıkabilir; kayıpsız göndermenin yolu yok.)
const YAYIN_SES_SECENEKLERI = [320, 256, 192, 128, 96];
// Kayıplara karşı yedek (RED): her paket bir önceki çerçevenin kopyasını da taşır (libwebrtc yalnızca
// bir önceki: kRedNumberOfRedundantEncodings = 1; sayfa değiştiremez). Paket 1200 baytı geçemez:
// gerçek müzikte 192'de sığıyor (%10 rastgele kayıpta uydurulan ses %3,1 → %0,4), 256'da çoğu zaman
// sığmıyor (%3,6 → %1,5), 320'de (çerçeve ~800 bayt) hiç. Kayıplar art arda gelince (ortalama 3 paket) kazancı az:
// konuşmada %27-54, müzikte %5-27 (test/kayip.js). Firefox RED'i hiç bilmiyor (ne gönderir ne alır).
const RED_SIGAN_HIZ = 192;

const AYAR_VARSAYILAN = {
	mikId: '', // seçili mikrofon ('' = sistemin varsayılanı)
	cikisId: '', // seçili hoparlör ('' = varsayılan)
	// Yankı engelleme: varsayılan kapalı, çıkış aygıtından bağımsız (hoparlörle konuşan açar).
	yankiEngel: false,
	mikSeviye: 100, // gönderilen mikrofon seviyesi (%; mikrofonun yolunda, RNNoise'dan sonra)
	// Konuşma eşiği (%, 0 = kapalı): mikrofonun seviyesi bunun altındayken ses gönderilmez. Ayarlardaki
	// seviye çubuğuyla aynı ölçek: dBFS = -60 + % / 2 (varsayılan %10 = -55 dBFS).
	esik: 10,
	kalite: 96, // mikrofonun Opus bit hızı tavanı (kbps)
	yayinSes: 192, // paylaşılan sesin bit hızı (kbps): YAYIN_SES_SECENEKLERI'nden biri
	mikRed: true, // mikrofonda kayıplara karşı yedek (RED; tarayıcı ve karşısı biliyorsa)
	yayinRed: true, // paylaşılan seste kayıplara karşı yedek (yalnızca RED_SIGAN_HIZ ve altında)
	sesler: true, // giriş/çıkış sesleri
	mikKapali: false, // kendini susturdun (kanala girerken de geçerli; susturulmuşken mikrofon kapalıdır)
	sagir: false, // gelen sesleri kapattın
	// Ekran paylaşımı ses vermeyen tarayıcıda (Firefox, Safari) paylaşılan sesin alındığı aygıt
	// ('' = henüz seçilmedi).
	yayinAygitId: '',
};
const ayar = { ...AYAR_VARSAYILAN };
try {
	const kayitli = JSON.parse(depoOku('ses-ayarlari', '{}'));
	for (const k of Object.keys(AYAR_VARSAYILAN)) {
		if (kayitli && typeof kayitli[k] === typeof AYAR_VARSAYILAN[k]) ayar[k] = kayitli[k];
	}
} catch {}
ayar.mikSeviye = Math.min(200, Math.max(0, Math.round(ayar.mikSeviye / 5) * 5));
if (![48, 96, 128].includes(ayar.kalite)) ayar.kalite = AYAR_VARSAYILAN.kalite;
if (!YAYIN_SES_SECENEKLERI.includes(ayar.yayinSes)) ayar.yayinSes = AYAR_VARSAYILAN.yayinSes;
ayar.esik = Number.isFinite(ayar.esik) ? Math.min(100, Math.max(0, Math.round(ayar.esik))) : AYAR_VARSAYILAN.esik;
const ayarKaydet = () => depoYaz('ses-ayarlari', JSON.stringify(ayar));

// ---------------------------------------------------------------- durum

// Aynı sekme yeniden bağlanınca sunucu eski bağlantıyı tanısın.
const SEKME = dene(() => sessionStorage.getItem('sekme')) || rastgeleKimlik(16);
dene(() => sessionStorage.setItem('sekme', SEKME));

let ws = null; // geçerli WebSocket (eskilerinin işleyicileri kendini yok sayar)
let bagliyim = false; // sunucuya girildi ('hazir') ve bağlantı açık
let oturumVardi = false; // bu sayfada girildi: koparsa uygulama ekranında kalıp kendiliğinden döner
let durduruldu = false; // kalıcı durum (atıldın, başka sekme, red): kendiliğinden bağlanma
let bekleyenIstek = false; // kapıyı çaldık, karar bekleniyor
let yenidenZamanlayici = null;
let yenidenDene = 0;
let frenDenemesi = 0;
let grup = { id: '', ad: '' }; // girilen (ya da girilmek istenen) grup
let girisAdi = ''; // girişte gönderilen ad (anahtarla girerken boş: ad anahtardan gelir)
let benimAdim = '';
let anahtar = ''; // bu grubun anahtarı
let sunucu = { max: 10 };
let beyazListeAdlari = [];
let maxKullanici = 10;
let kanallar = [];
let kimlerListesi = [];
let aktifKanal = '';
let ice = { iceServers: [] };
let iceZamani = 0;

let mesajVerisi = []; // aktif kanalın mesajları (eskiden yeniye)
let gecmisBitti = true;
let gecmisIstegi = { kanal: '', zaman: 0 }; // yanıtı beklenen geçmiş isteği (aynı kanala üst üste istenmesin)
let gidenYazilar = []; // gönderilen, sunucudan yankısı gelmeyen mesajlar: { kanal, metin, sinir, kopuk }
const okunmamis = new Map(); // kanal id -> okunmamış mesaj sayısı
const yaziyorlar = new Map(); // ad -> son "yazıyor" zamanı
const istekler = new Map(); // giriş isteği id -> kartı

// Ses
let sesKanal = ''; // içinde olduğum sesli kanal
let sesGirisZamani = 0; // ona girdiğim an
let sesHedef = ''; // girmeye çalıştığım kanal ('ses-girdi' bekleniyor)
let sesVazgecilen = ''; // yanıtı beklenirken vazgeçilen giriş: 'ses-girdi' geç gelse de girilmez
let sesGiriliyor = false;
let mikrofon = null; // getUserMedia akışı
let mikIslem = null; // mikrofonun yolu: RNNoise ({ dugum, ... }) ya da, RNNoise yokken, kazanç ({ kazanc, ... })
let gidenIz = null; // eşlere gönderilen iz: yolun çıkışı ya da ham mikrofon
let mikHatasi = ''; // mikrofon alınamadıysa nedeni (yalnızca dinleme)
let mikBirakildi = false; // susturulduğu için mikrofon bırakıldı; açınca yeniden alınır
let mikAliniyor = null; // susturma kalkınca mikrofon yeniden alınıyor (söz)
let kendiOlcer = null;
const esler = new Map(); // ad -> eş (bağlantı + arayüz)
const sesDurumlari = new Map(); // ad -> { sessiz, sagir, askida } (sunucudan)
const konusanlar = new Set(); // şu an konuşanlar (benim kanalımda, ben dahil)
