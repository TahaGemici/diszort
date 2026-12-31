// Diszort — tarayıcı tarafı.
//
// Önce grup seçilir; sonra solda yazılı/sesli kanallar, ortada sohbet, sağda üyeler. Açık sayfa tek bir gruba
// aittir: başka gruba geçince sayfa yenilenir. Yazılı mesajlar yalnızca sunucuda durur (bir hafta); ses, ekran
// ve dosyalar kişiler arasında P2P akar (WebRTC; doğrudan bağlanamayanlar TURN üzerinden).
//
// Betikler index.html'deki sırayla yüklenir ve üst düzey adlarını paylaşır. Sunucudan gelen iletilerin hangi
// işleve gittiği ve açılış ana.js'tedir.
'use strict';

// ---------------------------------------------------------------- yardımcılar

const $ = (id) => document.getElementById(id);
// el('div', 'sınıf', 'yazı', öğe…): boş (null, false) içerik atlanır.
function el(etiket, sinif, ...icerik) {
	const e = document.createElement(etiket);
	if (sinif) e.className = sinif;
	e.append(...icerik.filter((x) => x != null && x !== false));
	return e;
}
// icerik yazı ya da simgedir; baslik ipucu, simgeli düğmede okunan ad da.
function dugme(sinif, icerik, tikla, baslik) {
	const d = el('button', sinif, icerik);
	d.type = 'button';
	d.onclick = tikla;
	if (baslik) d.title = baslik;
	if (baslik && icerik instanceof Element) d.setAttribute('aria-label', baslik);
	return d;
}
function secenek(deger, metin) {
	const o = el('option', '', metin);
	o.value = deger;
	return o;
}
// Hata verirse yok say: kapanmış bir şeyi kapatmak, tarayıcıda olmayan bir özellik gibi zararsız durumlar için.
function dene(is) {
	try {
		return is();
	} catch {}
}
const hataYazi = (h) => String(h?.message || h || '');
const rastgele = (hane = 24) => [...crypto.getRandomValues(new Uint8Array(hane / 2))].map((b) => b.toString(16).padStart(2, '0')).join('');
const bekle = (ms) => new Promise((tamam) => setTimeout(tamam, ms));
const medyaSorgu = (q) => matchMedia(q).matches;
const dokunmatik = () => medyaSorgu('(pointer: coarse)');
const ANDROID = /Android/.test(navigator.userAgent);
const FIREFOX = /Firefox\//.test(navigator.userAgent);
const akisiDurdur = (akis) => akis?.getTracks().forEach((iz) => iz.stop());

// Tarayıcının deposu kapalı olabilir: okuma boş döner, yazma yok sayılır.
const depoOku = (ad, varsayilan = '') => dene(() => localStorage.getItem(ad)) ?? varsayilan;
const depoYaz = (ad, deger) => dene(() => (deger == null ? localStorage.removeItem(ad) : localStorage.setItem(ad, deger)));
// Sekmenin deposu: sayfa yenilenince kalır, sekme kapanınca gider. Okunan silinir.
const oturumYaz = (ad, deger) => dene(() => (deger == null ? sessionStorage.removeItem(ad) : sessionStorage.setItem(ad, JSON.stringify(deger))));
function oturumAl(ad) {
	const deger = dene(() => JSON.parse(sessionStorage.getItem(ad)));
	oturumYaz(ad, null);
	return deger;
}

const sayiYaz = (n) => n.toLocaleString('tr-TR');
const yuzdeYaz = (oran, hane = 0) => '%' + (oran * 100).toLocaleString('tr-TR', { maximumFractionDigits: hane });
function boyutYaz(n) {
	const birim = n < 1024 ? 0 : n < 1024 ** 2 ? 1 : n < 1024 ** 3 ? 2 : 3;
	return (n / 1024 ** birim).toLocaleString('tr-TR', { maximumFractionDigits: birim > 1 ? 1 : 0 }) + ' ' + ['B', 'KB', 'MB', 'GB'][birim];
}
// "4:05", "1:02:03"
function sureYaz(sn) {
	sn = Math.max(0, Math.round(sn));
	const iki = (x) => String(x).padStart(2, '0');
	const saat = Math.floor(sn / 3600);
	const dk = Math.floor(sn / 60) % 60;
	return saat ? `${saat}:${iki(dk)}:${iki(sn % 60)}` : `${dk}:${iki(sn % 60)}`;
}

// Map'teki kaydı yeni anahtarına taşır (kişi adını değiştirince; bkz. adDegisti).
function anahtariDegis(harita, eski, yeni) {
	if (!harita.has(eski)) return;
	harita.set(yeni, harita.get(eski));
	harita.delete(eski);
}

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
	kalem: '<path d="M4 20l1-4.5L16.5 4a2 2 0 0 1 2.8 0l.7.7a2 2 0 0 1 0 2.8L8.5 19z"/><path d="m14 6.5 3.5 3.5"/>',
};
function ikon(ad) {
	const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
	for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', 'aria-hidden': 'true', class: 'ikon' })) svg.setAttribute(k, v);
	svg.innerHTML = SIMGELER[ad];
	return svg;
}
function ikonKoy(e, ad) {
	if (e.dataset.ikonAdi === ad) return;
	e.dataset.ikonAdi = ad;
	e.replaceChildren(ikon(ad));
}

// ---------------------------------------------------------------- bildirim ve pencereler

let tostZaman = null;
function durum(metin, hata = false) {
	const e = $('durum');
	clearTimeout(tostZaman);
	e.textContent = metin;
	e.classList.toggle('hata', hata);
	e.classList.toggle('gorunur', !!metin);
	if (metin) tostZaman = setTimeout(() => e.classList.remove('gorunur'), hata ? 6000 : 3500);
}

// 'gruplar' (grup listesi; grubun içindeyken uygulamanın üstünde açılır), 'giris' (ad) ya da 'uygulama'.
let acikEkran = '';
function ekran(hangi) {
	acikEkran = hangi;
	$('giris-ekrani').hidden = hangi === 'uygulama';
	$('grup-secimi').hidden = hangi !== 'gruplar';
	$('giris').hidden = hangi !== 'giris';
	$('gruplar-kapat').hidden = !oturumVardi;
	$('uygulama').hidden = !oturumVardi || hangi === 'giris';
}

// Pencereler (ayarlar, grup, debug, onay, büyüteç…): açılınca odak içine girer, kapanınca eski yerine döner.
// ✕ (data-kapat), karartılmış arka plan ve Escape kapatır.
const acikPencereler = []; // [{ id, onceki, kapaninca }], en üstteki sonda
function pencereAc(id, kapaninca) {
	if (!$(id).hidden) return;
	cekmeceleriKapat();
	acikPencereler.push({ id, onceki: document.activeElement, kapaninca });
	$(id).hidden = false;
	$(id).querySelector('[data-kapat]')?.focus({ preventScroll: true });
}
// id verilmezse en üstteki. Kapanan bir pencere var mı?
function pencereKapat(id = acikPencereler.at(-1)?.id) {
	const i = acikPencereler.findIndex((p) => p.id === id);
	if (i < 0) return false;
	const [{ onceki, kapaninca }] = acikPencereler.splice(i, 1);
	$(id).hidden = true;
	kapaninca?.();
	onceki?.focus({ preventScroll: true });
	return true;
}
document.addEventListener('click', (e) => {
	const pencere = e.target.closest('.pencere');
	if (pencere && (e.target === pencere || e.target.closest('[data-kapat]'))) pencereKapat(pencere.id);
});

// Onay ya da bir ad sorar; boş ad kabul edilmez. girdi: { etiket, enUzun, deger: kutuda hazır duran }.
function sor({ baslik, metin, girdi, tamam, tehlike = false, onay }) {
	const kutu = $('pencere-girdi');
	$('pencere-baslik').textContent = baslik;
	$('pencere-metin').textContent = metin;
	kutu.hidden = !girdi;
	kutu.value = girdi?.deger || '';
	kutu.maxLength = girdi?.enUzun ?? 0;
	kutu.setAttribute('aria-label', girdi?.etiket || '');
	$('pencere-tamam').textContent = tamam;
	$('pencere-tamam').classList.toggle('tehlike', tehlike);
	$('pencere-form').onsubmit = (e) => {
		e.preventDefault();
		const yazilan = kutu.value.trim();
		if (girdi && !yazilan) return kutu.focus();
		pencereKapat('pencere');
		onay(yazilan);
	};
	pencereAc('pencere');
	if (!girdi) return $('pencere-tamam').focus();
	kutu.focus();
	kutu.select();
}

// ---------------------------------------------------------------- ayarlar

const ayar = {
	mikId: '', // seçili mikrofon ('' = sistemin varsayılanı)
	cikisId: '', // seçili hoparlör
	yankiEngel: false, // yankı engelleme (hoparlörle konuşan açar)
	mikSeviye: 100, // gönderilen mikrofon seviyesi (%, 0-200)
	esik: 10, // konuşma eşiği (%, 0 = kapalı): altında ses gönderilmez; dBFS = -60 + % / 2
	kalite: 96, // mikrofonun bit hızı tavanı (kbps)
	yayinSes: 192, // paylaşılan sesin bit hızı (kbps, stereo)
	mikRed: true, // mikrofonda kayıplara karşı yedek (RED)
	yayinRed: true, // paylaşılan seste (yalnızca RED_SIGAN_HIZ'a kadar)
	sesler: true, // giriş/çıkış sesleri
	mikKapali: false, // kendini susturdun (kanala girerken de geçerli)
	sagir: false, // gelen sesleri kapattın
	yayinAygitId: '', // ekran paylaşımı ses vermeyen tarayıcıda paylaşılan sesin aygıtı ('' = seçilmedi)
	...dene(() => JSON.parse(depoOku('ses-ayarlari'))),
};
const ayarKaydet = () => depoYaz('ses-ayarlari', JSON.stringify(ayar));
