// Kanal ve üye listeleri, giriş istekleri, onay penceresi.
'use strict';

// ---------------------------------------------------------------- avatar / renk

function renkBul(ad) {
	let h = 0;
	for (const ch of String(ad)) h = (h * 31 + ch.codePointAt(0)) % 360;
	return Math.round(25 + h * 0.85);
}
const basHarf = (ad) => [...String(ad).trim()][0]?.toLocaleUpperCase('tr') || '?';
function avatarYap(ad, sinif = 'avatar') {
	const e = el('span', sinif, basHarf(ad));
	e.style.setProperty('--renk', renkBul(ad));
	return e;
}

// ---------------------------------------------------------------- kanal listesi / üyeler

const kanalBilgi = (id) => kanallar.find((k) => k.id === id) || null;
const kanalAdi = (id) => kanalBilgi(id)?.ad || id;

function kanallarGeldi(liste) {
	kanallar = liste;
	// Silinen kanalın okunmamışları sekme başlığındaki sayıda kalmasın.
	for (const id of [...okunmamis.keys()]) if (!kanalBilgi(id)) okunmamis.delete(id);
	const onceki = new Map(sesDurumlari);
	sesDurumlari.clear();
	for (const k of kanallar) {
		if (k.tur !== 'ses') continue;
		for (const p of k.kisiler || []) {
			sesDurumlari.set(p.ad, { sessiz: !!p.sessiz, sagir: !!p.sagir, askida: !!p.askida, kanal: k.id, yayin: p.yayin || null });
		}
	}
	yayinDurumlariDegisti(onceki);
	// Baktığım kanal silindiyse ilk yazılı kanala geç; sesli kanalım silindiyse çık.
	if (aktifKanal && !kanalBilgi(aktifKanal)) {
		aktifKanal = '';
		mesajVerisi = [];
		$('mesajlar').replaceChildren();
		const ilk = ilkKanal();
		if (ilk) kanalSec(ilk, false);
		else $('kanal-ad').textContent = '—';
	}
	if (sesKanal && !kanalBilgi(sesKanal)) sesKapat(false);
	for (const es of esler.values()) esDurumIkonlariCiz(es);
	kanalListesiCiz();
	sesKartiOzetCiz();
	yayinlarCiz();
}

function ilkKanal() {
	for (const a of [adresOku().kanal, depoOku('kanal-' + grup.id)]) {
		const k = kanalBilgi(a);
		if (k && k.tur === 'yazi') return a;
	}
	return (kanallar.find((k) => k.tur === 'yazi') || {}).id || '';
}

function cevrimiciSayaci() {
	$('cevrimici-sayac').textContent = String(kimlerListesi.length);
	$('uye-sayi').textContent = String(kimlerListesi.length);
}

function kanalSatiri(kanal, parcalar, { aktif, okunmamisVar }, tikla) {
	const satir = el('div', 'kanal-satir');
	const d = dugme('kanal' + (aktif ? ' aktif' : '') + (okunmamisVar ? ' okunmamis' : ''), null, tikla);
	d.append(...parcalar);
	if (aktif) d.setAttribute('aria-current', 'true');
	const sil = dugme(
		'kanal-sil',
		null,
		(e) => {
			e.stopPropagation();
			kanalSilIste(kanal);
		},
		'Kanalı sil',
	);
	sil.setAttribute('aria-label', `${kanal.ad} kanalını sil`);
	sil.append(ikon('x'));
	satir.append(d, sil);
	return satir;
}

function isaret(ad) {
	const s = el('span', 'kanal-isaret');
	s.append(ikon(ad));
	return s;
}

function kanalListesiCiz() {
	const y = $('yazi-kanallari');
	const s = $('ses-kanallari');
	y.replaceChildren();
	s.replaceChildren();
	for (const k of kanallar.filter((x) => x.tur === 'yazi')) {
		const n = okunmamis.get(k.id) || 0;
		const parcalar = [isaret('kare'), el('span', 'kanal-adi', k.ad)];
		if (n) parcalar.push(el('span', 'rozet', n > 99 ? '99+' : String(n)));
		y.append(kanalSatiri(k, parcalar, { aktif: k.id === aktifKanal, okunmamisVar: n > 0 }, () => kanalSec(k.id)));
	}
	for (const k of kanallar.filter((x) => x.tur === 'ses')) {
		const kisi = k.kisiler || [];
		const parcalar = [isaret('hoparlor'), el('span', 'kanal-adi', k.ad)];
		if (kisi.length) parcalar.push(el('span', 'rozet-yazi', `${kisi.length}/${sunucu.max}`));
		s.append(kanalSatiri(k, parcalar, { aktif: k.id === sesKanal }, () => sesAc(k.id)));
		if (kisi.length) {
			const liste = el('div', 'ses-uyeleri');
			for (const p of kisi) liste.append(sesUyesiSatiri(p, k.id));
			s.append(liste);
		}
	}
	cevrimiciSayaci();
	baslikGuncelle();
}

function durumIkonlari(sessiz, sagir) {
	const kap = el('span', 'durum-ikon');
	if (sagir) kap.append(ikon('kulaklik-kapali'));
	else if (sessiz) kap.append(ikon('mik-kapali'));
	kap.title = sagir ? 'sağırlaştırılmış' : sessiz ? 'mikrofonu kapalı' : '';
	return kap;
}

function sesUyesiSatiri(p, kanal) {
	const ben = p.ad === benimAdim;
	const satir = el('div', 'ses-uyesi' + (ben ? ' ben' : '') + (p.askida ? ' askida' : '') + (kanal === sesKanal && konusanlar.has(p.ad) ? ' konusuyor' : ''));
	satir.dataset.ad = p.ad;
	satir.append(avatarYap(p.ad, 'avatar mini-avatar'), el('span', 'ad', p.ad + (ben ? ' (sen)' : '')));
	if (p.askida) satir.title = 'Bağlantısı koptu; geri dönmesi bekleniyor';
	const rozet = yayinRozeti(p);
	if (rozet) satir.append(rozet);
	if (p.sessiz || p.sagir) satir.append(durumIkonlari(p.sessiz, p.sagir));
	return satir;
}

// Üye panelinde önce çevrimiçiler, sonra beyaz listede olup şu an bağlı olmayanlar.
// Çevrimdışı satırlar soluk ve "çevrimdışı" yazılı; atma düğmesi onlarda da var (anahtarı iptal eder).
function uyeSatiri(ad, k, cevrimdisi) {
	const ben = ad === benimAdim;
	const d = el('div', 'uye' + (cevrimdisi ? ' cevrimdisi' : '') + (ben ? ' ben' : ''));
	const av = avatarYap(ad, 'avatar kucuk-avatar');
	av.append(el('span', 'durum-nokta' + (cevrimdisi ? ' kapali' : '')));
	const bilgi = el('span', 'uye-bilgi');
	bilgi.append(el('span', 'ad', ad + (ben ? ' (sen)' : '')));
	const alt = el('small');
	if (cevrimdisi) alt.textContent = 'çevrimdışı';
	else if (k && k.ses) {
		alt.append(ikon('hoparlor'), document.createTextNode(kanalAdi(k.ses)));
	} else alt.textContent = 'çevrimiçi';
	bilgi.append(alt);
	d.append(av, bilgi);
	if (!ben) {
		const at = dugme('uye-at', null, () => kisiAtIste(ad), cevrimdisi ? 'Beyaz listeden çıkar (anahtarı iptal edilir)' : 'Gruptan at (anahtarı iptal edilir)');
		at.setAttribute('aria-label', ad + ' kişisini gruptan at');
		at.append(ikon('x'));
		d.append(at);
	}
	return d;
}

function uyeleriCiz() {
	const kap = $('uye-listesi');
	kap.replaceChildren();
	for (const k of kimlerListesi) kap.append(uyeSatiri(k.ad, k, false));
	const cevrimici = new Set(kimlerListesi.map((k) => k.ad));
	const disarida = beyazListeAdlari.filter((ad) => ad && !cevrimici.has(ad)).sort((a, b) => a.localeCompare(b, 'tr'));
	if (disarida.length) {
		const b = el('div', 'bolum-baslik uye-bolum');
		b.append(el('span', null, `Çevrimdışı — ${disarida.length}`));
		kap.append(b);
		for (const ad of disarida) kap.append(uyeSatiri(ad, null, true));
	}
	$('beyaz-liste').textContent = `Beyaz liste ${beyazListeAdlari.length}/${maxKullanici}`;
	$('limit-az').disabled = !bagliyim || maxKullanici <= 2;
	$('limit-cok').disabled = !bagliyim || maxKullanici >= 50;
	cevrimiciSayaci();
}

function baslikGuncelle() {
	let toplam = 0;
	for (const n of okunmamis.values()) toplam += n;
	document.title = (toplam ? `(${toplam}) ` : '') + `${grup.ad} · Diszort`;
}

// ---------------------------------------------------------------- giriş istekleri (kapıyı çalanlar)

function istekEkle(id, ad, kayitli) {
	if (istekler.has(id)) return;
	const kart = el('div', 'istek');
	const ust = el('div', 'istek-ust');
	const yazi = el('div');
	yazi.append(el('b', null, ad), document.createTextNode(' girmek istiyor.'));
	ust.append(avatarYap(ad, 'avatar kucuk-avatar'), yazi);
	kart.append(ust);
	if (kayitli) {
		// Ad zaten beyaz listede: yeni cihaz da olabilir, adı taklit eden biri de. Kabul edilirse
		// o kişinin eski cihazındaki anahtar iptal olur.
		const u = el('div', 'istek-uyari');
		u.append(ikon('uyari'), el('span', null, 'Bu ad beyaz listede kayıtlı. Kabul edersen eski cihazının anahtarı iptal olur; gerçekten o mu, emin ol.'));
		kart.append(u);
	}
	const dugmeler = el('div', 'istek-dugmeler');
	const karar = (kabul) => () => {
		gonder({ type: 'giris-karari', id, kabul });
		istekSil(id);
	};
	dugmeler.append(dugme(null, 'Kabul et', karar(true)), dugme('red', 'Reddet', karar(false)));
	kart.append(dugmeler, el('div', 'istek-sure'));
	$('istekler').append(kart);
	istekler.set(id, kart);
	sesCal('kapi');
}

function istekSil(id) {
	istekler.get(id)?.remove();
	istekler.delete(id);
}
function istekleriTemizle() {
	for (const id of [...istekler.keys()]) istekSil(id);
}

function kisiAtIste(ad) {
	pencereAc({
		baslik: 'Gruptan at',
		metin: `"${ad}" beyaz listeden çıkarılacak ve anahtarı iptal edilecek. Tekrar girmek için izin istemesi gerekir.`,
		tamam: 'At',
		tehlike: true,
		onay: () => istekGonder({ type: 'at', ad }),
	});
}

// ---------------------------------------------------------------- pencere (kanal ekle / sil / at)

let pencereOnay = null;
let pencereOncekiOdak = null;

// girdi: kanal adı sorulur (boş bırakılamaz), onay onu alır.
function pencereAc({ baslik, metin, girdi, tamam, tehlike, onay }) {
	pencereOncekiOdak = document.activeElement;
	$('pencere-baslik').textContent = baslik;
	$('pencere-metin').textContent = metin;
	const g = $('pencere-girdi');
	g.hidden = !girdi;
	g.value = '';
	$('pencere-tamam').textContent = tamam;
	$('pencere-tamam').classList.toggle('tehlike', !!tehlike);
	pencereOnay = onay;
	$('pencere').hidden = false;
	(girdi ? g : $('pencere-tamam')).focus();
}

function pencereKapat() {
	if ($('pencere').hidden) return;
	$('pencere').hidden = true;
	pencereOnay = null;
	if (pencereOncekiOdak && pencereOncekiOdak.focus) pencereOncekiOdak.focus();
}

function kanalEkleIste(tur) {
	const sesli = tur === 'ses';
	pencereAc({
		baslik: sesli ? 'Sesli kanal ekle' : 'Yazılı kanal ekle',
		metin: sesli ? 'Kanala bir ad ver (örn. Oyun Odası).' : 'Kanala bir ad ver (örn. duyurular).',
		girdi: true,
		tamam: 'Ekle',
		onay: (ad) => istekGonder({ type: 'kanal-ekle', tur, ad }),
	});
}

function kanalSilIste(kanal) {
	const dolu = kanal.tur === 'ses' && (kanal.kisiler || []).length;
	pencereAc({
		baslik: 'Kanalı sil',
		metin:
			`"${kanal.ad}" kanalı silinecek` +
			(kanal.tur === 'yazi' ? ' ve içindeki mesajlar ile dosyalar da silinecek.' : dolu ? '; içindeki kişiler kanaldan çıkarılacak.' : '.'),
		tamam: 'Sil',
		tehlike: true,
		onay: () => istekGonder({ type: 'kanal-sil', kanal: kanal.id }),
	});
}

$('pencere-iptal').addEventListener('click', pencereKapat);
$('pencere').addEventListener('click', (e) => {
	if (e.target === $('pencere')) pencereKapat();
});
$('pencere-form').addEventListener('submit', (e) => {
	e.preventDefault();
	const girdiVar = !$('pencere-girdi').hidden;
	const girdi = girdiVar ? $('pencere-girdi').value.trim() : '';
	if (girdiVar && !girdi) {
		$('pencere-girdi').focus();
		return;
	}
	const onay = pencereOnay;
	pencereKapat();
	if (onay) onay(girdi);
});
$('yazi-ekle').addEventListener('click', () => kanalEkleIste('yazi'));
$('ses-ekle').addEventListener('click', () => kanalEkleIste('ses'));

// Kişi limiti: beyaz listedekiler arttırıp azaltabilir (sunucu değeri veritabanına yazar).
$('limit-az').addEventListener('click', () => kisiLimitiDegistir(-1));
$('limit-cok').addEventListener('click', () => kisiLimitiDegistir(1));
function kisiLimitiDegistir(fark) {
	const yeni = Math.min(50, Math.max(2, maxKullanici + fark));
	if (yeni !== maxKullanici) istekGonder({ type: 'kisi-limiti', deger: yeni });
}
