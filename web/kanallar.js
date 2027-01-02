// Kanal ve üye listeleri, giriş istekleri.
'use strict';

let kanallar = [];
let aktifKanal = ''; // açık yazılı kanal
const okunmamis = new Map(); // kanal id -> okunmamış mesaj sayısı

const kanalBilgi = (id) => kanallar.find((k) => k.id === id);
const kanalAdi = (id) => kanalBilgi(id)?.ad || id;
const turdeki = (tur) => kanallar.filter((k) => k.tur === tur);

// Adın rengi (0-360 arası bir tür; kırmızımsılar hata rengiyle karışmasın diye baştan 25'i atlanır).
function renkBul(ad) {
	let h = 0;
	for (const ch of ad) h = (h * 31 + ch.codePointAt(0)) % 360;
	return Math.round(25 + h * 0.85);
}
const basHarf = (ad) => [...ad.trim()][0]?.toLocaleUpperCase('tr') || '?';
function avatarYap(ad, sinif = '') {
	const e = el('span', 'avatar ' + sinif, basHarf(ad));
	e.style.setProperty('--renk', renkBul(ad));
	return e;
}

// ---------------------------------------------------------------- kanallar

function kanallarGeldi(m) {
	kanallar = m.kanallar;
	for (const id of okunmamis.keys()) if (!kanalBilgi(id)) okunmamis.delete(id);
	const onceki = new Map(sesDurumlari);
	sesDurumlari.clear();
	for (const k of turdeki('ses')) for (const p of k.kisiler) sesDurumlari.set(p.ad, { ...p, kanal: k.id });
	// Listede olmayan ama bağlantısı duran kişinin dönmesi bekleniyor (sunucu yeniden başladı): paylaşımı bitmiş sayılmaz.
	for (const ad of esler.keys()) if (!sesDurumlari.has(ad) && onceki.has(ad)) sesDurumlari.set(ad, onceki.get(ad));
	yayinDurumlariDegisti(onceki);
	// Baktığım kanal silindiyse ilk yazılı kanala geçilir; sesli kanalım silindiyse çıkılır.
	if (aktifKanal && !kanalBilgi(aktifKanal)) {
		aktifKanal = '';
		mesajVerisi = [];
		$('mesajlar').replaceChildren();
		$('kanal-ad').textContent = '—';
		kanalSec(ilkKanal(), false);
	}
	if (sesKanal && !kanalBilgi(sesKanal)) {
		durum('Kanal silindi; sesli kanaldan çıkarıldın.', true);
		sesKapat(false);
	}
	esler.forEach(esKutusuCiz);
	kanalListesiCiz();
	sesKartiOzetCiz();
	yayinlarCiz();
}

// Adresteki, son bakılan ya da ilk yazılı kanal.
function ilkKanal() {
	const yazili = turdeki('yazi').map((k) => k.id);
	return [adresOku().kanal, depoOku('kanal-' + grup.id)].find((id) => yazili.includes(id)) || yazili[0];
}

function kanalListesiCiz() {
	const satir = (k, simge, ek, aktif, tikla) => {
		const d = dugme('kanal' + (aktif ? ' aktif' : '') + (okunmamis.has(k.id) ? ' okunmamis' : ''), null, tikla);
		d.append(ikon(simge), el('span', 'kesik', k.ad), ...ek);
		if (aktif) d.setAttribute('aria-current', 'true');
		return el('div', 'kanal-satir', d, dugme('ikon-dugme kucuk tehlike kanal-sil', ikon('x'), () => kanalSilIste(k), `${k.ad} kanalını sil`));
	};
	$('yazi-kanallari').replaceChildren(
		...turdeki('yazi').map((k) => {
			const n = okunmamis.get(k.id);
			return satir(k, 'kare', n ? [el('span', 'etiket rozet', n > 99 ? '99+' : n)] : [], k.id === aktifKanal, () => kanalSec(k.id));
		}),
	);
	$('ses-kanallari').replaceChildren(
		...turdeki('ses').flatMap((k) => {
			const n = k.kisiler.length;
			const s = satir(k, 'hoparlor', n ? [el('span', 'etiket', `${n}/${sunucu.max}`)] : [], k.id === sesKanal, () => sesAc(k.id));
			return [s, ...k.kisiler.map((p) => sesUyesiSatiri(p, k.id))];
		}),
	);
	const toplam = [...okunmamis.values()].reduce((t, n) => t + n, 0);
	document.title = (toplam ? `(${toplam}) ` : '') + `${grup.ad} · Diszort`;
}

function sesUyesiSatiri(p, kanal) {
	const ben = p.ad === benimAdim;
	const siniflar = { ben, askida: p.askida, konusuyor: kanal === sesKanal && konusanlar.has(p.ad) };
	const satir = el('div', ['ses-uyesi', ...Object.keys(siniflar).filter((s) => siniflar[s])].join(' '), avatarYap(p.ad, 'mini'), el('span', 'ad kesik', p.ad + (ben ? ' (sen)' : '')), yayinRozeti(p), durumIkonlari(p));
	satir.dataset.ad = p.ad;
	if (p.askida) satir.title = 'Bağlantısı koptu; geri dönmesi bekleniyor';
	return satir;
}
function durumIkonlari({ sessiz, sagir }) {
	if (!sessiz && !sagir) return null;
	const e = el('span', 'durum-ikon', ikon(sagir ? 'kulaklik-kapali' : 'mik-kapali'));
	e.title = sagir ? 'sağırlaştırılmış' : 'mikrofonu kapalı';
	return e;
}

function kanalEkleIste(tur) {
	const sesli = tur === 'ses';
	sor({
		baslik: sesli ? 'Sesli kanal ekle' : 'Yazılı kanal ekle',
		metin: `Kanala bir ad ver (örn. ${sesli ? 'Oyun Odası' : 'duyurular'}).`,
		girdi: { etiket: 'Kanal adı', enUzun: 24 },
		tamam: 'Ekle',
		onay: (ad) => istekGonder({ type: 'kanal-ekle', tur, ad }),
	});
}
function kanalSilIste(k) {
	sor({
		baslik: 'Kanalı sil',
		metin: `"${k.ad}" kanalı silinecek` + (k.tur === 'yazi' ? ' ve içindeki mesajlar ile dosyalar da silinecek.' : k.kisiler.length ? '; içindeki kişiler kanaldan çıkarılacak.' : '.'),
		tamam: 'Sil',
		tehlike: true,
		onay: () => istekGonder({ type: 'kanal-sil', kanal: k.id }),
	});
}
$('yazi-ekle').addEventListener('click', () => kanalEkleIste('yazi'));
$('ses-ekle').addEventListener('click', () => kanalEkleIste('ses'));

// ---------------------------------------------------------------- üyeler

function kimlerGeldi(m) {
	Object.assign(sunucu, m);
	uyeleriCiz();
}

// Önce çevrimiçiler, sonra beyaz listede olup bağlı olmayanlar. Atılanın anahtarı iptal olur.
function uyeleriCiz() {
	const { kimler, beyazListeAdlari, maxKullanici } = sunucu;
	const disarida = beyazListeAdlari.filter((ad) => !kimler.includes(ad)).sort((a, b) => a.localeCompare(b, 'tr'));
	const seste = (ad) => sesDurumlari.get(ad)?.kanal;
	const satir = (ad, cevrimici, ...alt) => {
		const ben = ad === benimAdim;
		const avatar = avatarYap(ad, 'kucuk');
		avatar.append(el('span', 'durum-nokta' + (cevrimici ? '' : ' kapali')));
		return el(
			'div',
			'uye' + (cevrimici ? '' : ' cevrimdisi') + (ben ? ' ben' : ''),
			avatar,
			el('span', 'bilgi', el('b', null, ad + (ben ? ' (sen)' : '')), el('small', null, ...alt)),
			!ben && dugme('ikon-dugme kucuk tehlike uye-at', ikon('x'), () => kisiAtIste(ad), `${ad} kişisini ${cevrimici ? 'gruptan at' : 'beyaz listeden çıkar'} (anahtarı iptal edilir)`),
		);
	};
	$('uye-listesi').replaceChildren(
		...kimler.map((ad) => satir(ad, true, ...(seste(ad) ? [ikon('hoparlor'), kanalAdi(seste(ad))] : ['çevrimiçi']))),
		...(disarida.length ? [el('div', 'baslik bolum-baslik', `Çevrimdışı — ${disarida.length}`)] : []),
		...disarida.map((ad) => satir(ad, false, 'çevrimdışı')),
	);
	$('cevrimici-sayac').textContent = $('uye-sayi').textContent = kimler.length;
	$('beyaz-liste').textContent = `Beyaz liste ${beyazListeAdlari.length}/${maxKullanici}`;
	$('limit-az').disabled = maxKullanici <= 2;
	$('limit-cok').disabled = maxKullanici >= 50;
}
function kisiAtIste(ad) {
	sor({
		baslik: 'Gruptan at',
		metin: `"${ad}" beyaz listeden çıkarılacak ve anahtarı iptal edilecek. Tekrar girmek için izin istemesi gerekir.`,
		tamam: 'At',
		tehlike: true,
		onay: () => istekGonder({ type: 'at', ad }),
	});
}
// Herkes kendi adını değiştirebilir. Olmazsa nedenini sunucu söyler ('hata').
function adDegistirIste() {
	sor({
		baslik: 'Adını değiştir',
		metin: 'Bu gruptaki herkes seni yeni adınla görür; eski mesajların da yeni adınla görünür.',
		girdi: { etiket: 'Yeni adın', enUzun: 32, deger: benimAdim },
		tamam: 'Değiştir',
		onay: (ad) => istekGonder({ type: 'ad-degistir', ad }),
	});
}
$('ad-degistir').addEventListener('click', adDegistirIste);

// Biri (belki ben) adını değiştirdi. Kişi her yerde adıyla bilinir: açık sayfada duran ne varsa yeni ada geçer. Kanal ve
// üye listelerinin yenisi hemen ardından gelir.
function adDegisti({ eski, yeni }) {
	const ben = eski === benimAdim;
	if (ben) {
		adimiYaz(yeni);
		mikCiz(); // sesli kanaldaki satırım
	}
	mesajlardaAdDegisti(eski, yeni);
	dosyalardaAdDegisti(eski, yeni);
	seslideAdDegisti(eski, yeni);
	durum(ben ? `Yeni adın: ${yeni}` : `${eski} adını değiştirdi: ${yeni}`);
}

// Kişi limiti: beyaz listedekiler arttırıp azaltabilir.
$('limit-az').addEventListener('click', () => istekGonder({ type: 'kisi-limiti', deger: sunucu.maxKullanici - 1 }));
$('limit-cok').addEventListener('click', () => istekGonder({ type: 'kisi-limiti', deger: sunucu.maxKullanici + 1 }));

// ---------------------------------------------------------------- giriş istekleri (kapıyı çalanlar)

const istekler = new Map(); // istek id -> kartı
function istekGeldi({ id, ad, kayitli }) {
	// Yinelenen istek: adın sahibi adını değiştirdi ya da atıldı: kabul edilince artık kimsenin anahtarı iptal olmaz.
	if (istekler.has(id)) return istekler.get(id).querySelector('.uyari')?.remove();
	const karar = (kabul) => () => {
		gonder({ type: 'giris-karari', id, kabul });
		istekSil(id);
	};
	const kart = el(
		'div',
		'istek',
		el('div', null, avatarYap(ad, 'kucuk'), el('span', null, el('b', null, ad), ' girmek istiyor.')),
		kayitli && el('div', 'uyari', ikon('uyari'), el('span', null, 'Bu ad beyaz listede kayıtlı. Kabul edersen eski cihazının anahtarı iptal olur; gerçekten o mu, emin ol.')),
		el('div', null, dugme('dugme yesil', 'Kabul et', karar(true)), dugme('dugme ikincil', 'Reddet', karar(false))),
		el('div', 'istek-sure'),
	);
	$('istekler').append(kart);
	istekler.set(id, kart);
	sesCal('kapi');
	haberVer();
}
function istekSil(id) {
	istekler.get(id)?.remove();
	istekler.delete(id);
}
function istekKapandi(m) {
	istekSil(m.id);
	if (m.kabul) durum(`${m.ad} içeri alındı.`);
}
function istekleriTemizle() {
	for (const id of istekler.keys()) istekSil(id);
}

// ---------------------------------------------------------------- çekmeceler (dar ekranda kanal ve üye panoları)

function cekmeceleriKapat() {
	$('kanal-panosu').classList.remove('acik');
	$('uye-panosu').classList.remove('acik');
	$('ortu').hidden = true;
}
function cekmeceyiAcKapat(id) {
	const acik = $(id).classList.contains('acik');
	cekmeceleriKapat();
	$(id).classList.toggle('acik', !acik);
	$('ortu').hidden = acik;
}
for (const id of ['kenar-kapat', 'uye-kapat', 'ortu']) $(id).addEventListener('click', cekmeceleriKapat);
$('menu').addEventListener('click', () => cekmeceyiAcKapat('kanal-panosu'));

// Geniş ekranda üye panosu gizlenir/gösterilir (kalıcı).
function uyePanosu(gizli) {
	$('uygulama').classList.toggle('uyeler-gizli', gizli);
	$('uye-ac').setAttribute('aria-pressed', !gizli);
	depoYaz('uyeler-gizli', gizli ? '1' : null);
}
uyePanosu(depoOku('uyeler-gizli') === '1');
$('uye-ac').addEventListener('click', () => {
	if (medyaSorgu('(max-width: 1100px)')) cekmeceyiAcKapat('uye-panosu');
	else uyePanosu(!$('uygulama').classList.contains('uyeler-gizli'));
});
