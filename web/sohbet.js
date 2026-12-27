// Yazılı kanallar.
'use strict';

// ---------------------------------------------------------------- sohbet

function kanalSec(id, odakla = true) {
	const k = kanalBilgi(id);
	if (!k || k.tur !== 'yazi') return;
	aktifKanal = id;
	okunmamis.delete(id);
	$('kanal-ad').textContent = k.ad;
	$('metin').placeholder = `#${k.ad} kanalına mesaj gönder`;
	$('metin').disabled = false;
	$('birak-kanal').textContent = `#${k.ad} kanalında paylaşılır (sunucuya yüklenmez)`;
	mesajVerisi = [];
	$('mesajlar').replaceChildren();
	$('daha-eski').hidden = true;
	$('yeni-mesaj').hidden = true;
	yaziyorlar.clear();
	yaziyorCiz();
	gecmisBitti = true;
	gecmisIstegi = { kanal: '', zaman: 0 };
	gecmisYukle();
	kanalListesiCiz();
	depoYaz('kanal-' + grup.id, id);
	adresYaz(id);
	cekmeceleriKapat();
	// Telefonda kanala dokununca klavye açılmasın.
	if (odakla && !dokunmatik()) $('metin').focus();
}

const gecmisBekleniyor = () => gecmisIstegi.kanal === aktifKanal && Date.now() - gecmisIstegi.zaman < 8000;
function gecmisYukle() {
	if (!bagliyim || !aktifKanal || gecmisBekleniyor()) return;
	const once = mesajVerisi.length ? mesajVerisi[0].id : 0;
	gecmisIstegi = { kanal: aktifKanal, zaman: Date.now(), once };
	gonder({ type: 'gecmis', kanal: aktifKanal, once });
}

// Yeniden bağlanınca: kaçırılan mesajları al (kaydırma yeri korunur). sinir: kopmadan önce görülen en
// yeni mesaj; yanıt gelene kadar canlı düşenler onu değiştirmez.
function gecmisTazele() {
	if (!bagliyim || !aktifKanal) return;
	gecmisIstegi = { kanal: aktifKanal, zaman: Date.now(), once: 0, sinir: mesajVerisi.at(-1)?.id || 0 };
	gonder({ type: 'gecmis', kanal: aktifKanal, once: 0 });
}

function gecmisGeldi(m) {
	gidenleriDenetle(m);
	// Yalnızca beklenen sayfa işlenir: kanaldan çıkıp dönünce eski isteğin geç gelen sayfası araya
	// girseydi, onunla son sayfa arasında görünmeyen bir boşluk kalabilirdi.
	if (m.kanal !== aktifKanal || gecmisIstegi.kanal !== m.kanal || gecmisIstegi.once !== m.once) return;
	const sinir = gecmisIstegi.sinir || 0;
	gecmisIstegi = { kanal: '', zaman: 0 };
	const gelen = m.mesajlar;
	// m.ilk: kanalda duran en eski mesaj (0: yok). Ondan eskiler biz bağlı değilken silinmiş (sohbet temizlendi).
	let eldeki = mesajVerisi.filter((x) => m.ilk && x.id >= m.ilk);
	// Kopukken bir sayfadan çok mesaj gelmiş: arada görünmeyen bir boşluk kalmasın, eskiler bırakılır.
	if (sinir && gelen.length && gelen[0].id > sinir) eldeki = eldeki.filter((x) => x.id >= gelen[0].id);
	const bilinen = new Set(eldeki.map((x) => x.id));
	const yeniler = gelen.filter((x) => !bilinen.has(x.id));
	// Bu sayfa eldekilerin başına kadar uzanıyorsa kanalın başına gelinip gelinmediğini o söyler.
	const bitti = !gelen.length || !eldeki.length || gelen[0].id <= eldeki[0].id ? m.bitti : gecmisBitti;
	if (mesajVerisi.length && !yeniler.length && eldeki.length === mesajVerisi.length && bitti === gecmisBitti) return;
	const yakin = dibeYapisik || dibeYakin();
	const eskiSayfa = !!eldeki.length && yeniler.every((x) => x.id < eldeki[0].id);
	const yeniSayisi = sinir ? yeniler.filter((x) => x.id > sinir && x.ad !== benimAdim).length : 0;
	gecmisBitti = bitti;
	mesajVerisi = eldeki.concat(yeniler).sort((a, b) => a.id - b.id);
	mesajlariCiz(!eldeki.length);
	if (!eldeki.length || eskiSayfa) return;
	if (yakin) dibeKaydir();
	else if (yeniSayisi) yeniMesajVar(yeniSayisi);
}

$('daha-eski').addEventListener('click', () => {
	if (!gecmisBitti) gecmisYukle();
});

const gunAnahtari = (z) => new Date(z).toDateString();
function gunEtiketi(z) {
	const d = new Date(z);
	const bugun = new Date();
	const dun = new Date(Date.now() - 86400000);
	if (d.toDateString() === bugun.toDateString()) return 'Bugün';
	if (d.toDateString() === dun.toDateString()) return 'Dün';
	return d.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' });
}
const saatYaz = (z) => new Date(z).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
function zamanYaz(z) {
	const d = new Date(z);
	const bugun = new Date().toDateString() === d.toDateString();
	return bugun ? 'Bugün ' + saatYaz(z) : d.toLocaleDateString('tr-TR') + ' ' + saatYaz(z);
}
// Gün ayırıcı ve saatler. Sayfa günlerce açık kalabilir: gün değişince "Bugün" yazanlar tazelenir.
function gunAyirici(z) {
	const e = el('div', 'gun', gunEtiketi(z));
	e.dataset.zaman = z;
	return e;
}
function saatYap(z, sinif) {
	const e = el('span', sinif, saatYaz(z));
	e.title = zamanYaz(z);
	e.dataset.zaman = z;
	return e;
}
let cizilenGun = gunAnahtari(Date.now());
function gunuTazele() {
	const gun = gunAnahtari(Date.now());
	if (gun === cizilenGun) return;
	cizilenGun = gun;
	for (const e of $('mesajlar').querySelectorAll('[data-zaman]')) {
		const z = Number(e.dataset.zaman);
		if (e.classList.contains('gun')) e.textContent = gunEtiketi(z);
		else e.title = zamanYaz(z);
	}
}
setInterval(gunuTazele, 60000);

function boyutYaz(n) {
	n = Number(n) || 0;
	const ondalik = (x) => x.toLocaleString('tr-TR', { maximumFractionDigits: 1 });
	if (n < 1024) return n + ' B';
	if (n < 1024 * 1024) return Math.round(n / 1024) + ' KB';
	if (n < 1024 ** 3) return ondalik(n / 1024 ** 2) + ' MB';
	return ondalik(n / 1024 ** 3) + ' GB';
}
function sureYaz(sn) {
	sn = Math.max(0, Math.round(Number(sn) || 0));
	const s = Math.floor(sn / 3600);
	const d = Math.floor((sn % 3600) / 60);
	const k = String(sn % 60).padStart(2, '0');
	return s ? `${s}:${String(d).padStart(2, '0')}:${k}` : `${d}:${k}`;
}

// Bağlantılar tıklanabilir, @adın vurgulanır. Metin hep textContent ile eklenir (HTML çalışmaz).
const BAGLANTI_KALIBI = /https?:\/\/[^\s<>"']+/giu;
const ACILISI = { ')': '(', ']': '[', '}': '{' };
// Cümlenin noktalaması bağlantıya katılmaz. Kapanan parantez, bağlantının içinde açıldıysa kalır:
// "(bkz. https://ornek.com/a)" → …/a, "https://tr.wikipedia.org/wiki/Mersin_(il)" → olduğu gibi.
function baglantiKirp(adres) {
	for (;;) {
		const son = adres.at(-1);
		const fazla = ACILISI[son] ? adres.split(son).length > adres.split(ACILISI[son]).length : '.,;:!?'.includes(son);
		if (!fazla) return /^https?:\/\/[^/]/i.test(adres) ? adres : '';
		adres = adres.slice(0, -1);
	}
}
// "@adım" geçen yerler: [başı, sonu]. Ad boşluk ya da nokta içerebilir; adın devamı ("@tahakan",
// "@taha.can") ve e-posta ("a@taha.com") sayılmaz, cümle noktalaması ("@taha.", "@taha'nın") sayılır.
function bahsetmeler(metin) {
	const yerler = [];
	const ad = benimAdim.toLocaleLowerCase('tr');
	for (let i = metin.indexOf('@'); ad && i >= 0; i = metin.indexOf('@', i + 1)) {
		const son = i + 1 + benimAdim.length;
		if (metin.slice(i + 1, son).toLocaleLowerCase('tr') !== ad) continue;
		if (/[\p{L}\p{N}_]$/u.test(metin.slice(Math.max(0, i - 2), i))) continue;
		if (/^[.-]?[\p{L}\p{N}_]/u.test(metin.slice(son, son + 3))) continue;
		yerler.push([i, son]);
	}
	return yerler;
}
// Mesajın parçaları: bağlantılar, bahsetmeler (bağlantının içindeki sayılmaz) ve arada kalan yazı.
function metniBol(metin) {
	const parcalar = [];
	const ekle = (tur, yazi) => yazi && parcalar.push({ tur, yazi });
	const duzYazi = (yazi) => {
		let bas = 0;
		for (const [i, son] of bahsetmeler(yazi)) {
			ekle('yazi', yazi.slice(bas, i));
			ekle('bahsetme', yazi.slice(i, son));
			bas = son;
		}
		ekle('yazi', yazi.slice(bas));
	};
	let bas = 0;
	for (const eslesme of metin.matchAll(BAGLANTI_KALIBI)) {
		const adres = baglantiKirp(eslesme[0]);
		if (!adres) continue;
		duzYazi(metin.slice(bas, eslesme.index));
		ekle('baglanti', adres);
		bas = eslesme.index + adres.length;
	}
	duzYazi(metin.slice(bas));
	return parcalar;
}
const bahsediyorMu = (metin) => metniBol(String(metin)).some((p) => p.tur === 'bahsetme');
function metinCiz(hedef, metin) {
	for (const p of metniBol(String(metin || ''))) {
		if (p.tur === 'yazi') hedef.append(document.createTextNode(p.yazi));
		else if (p.tur === 'bahsetme') hedef.append(el('span', 'bahsetme', p.yazi));
		else {
			const a = el('a', null, p.yazi);
			a.href = p.yazi;
			a.target = '_blank';
			a.rel = 'noopener noreferrer nofollow';
			hedef.append(a);
		}
	}
}

const ONIZLEME = ['png', 'jpg', 'jpeg', 'gif', 'webp'];
const SES_TURLERI = ['mp3', 'ogg', 'oga', 'm4a', 'wav'];
const VIDEO_TURLERI = ['mp4', 'webm'];
const dosyaUzanti = (ad) => (String(ad).split('.').pop() || '').toLowerCase();

function mesajElemani(m, onceki) {
	const gruplu = !!(onceki && onceki.ad === m.ad && m.zaman - onceki.zaman < 5 * 60000);
	const d = el('div', 'mesaj' + (gruplu ? ' gruplu' : '') + (m.metin && bahsediyorMu(m.metin) ? ' bahsediliyor' : ''));
	d.dataset.id = m.id;
	d.append(gruplu ? saatYap(m.zaman, 'yan-saat') : avatarYap(m.ad));
	const govde = el('div', 'govde');
	if (!gruplu) {
		const ust = el('div', 'mesaj-ust');
		const ad = el('b', 'ad', m.ad);
		ad.style.setProperty('--renk', renkBul(m.ad));
		ust.append(ad, saatYap(m.zaman, 'saat'));
		govde.append(ust);
	}
	if (m.metin) {
		const metin = el('div', 'metin');
		metinCiz(metin, m.metin);
		govde.append(metin);
	}
	if (m.dosya) govde.append(p2pDosyaElemani(m.dosya, m.ad));
	d.append(govde);
	return d;
}

function kanalHosgeldin() {
	const k = kanalBilgi(aktifKanal);
	const kap = el('div', 'kanal-hos');
	const isaretKutu = el('div', 'buyuk-isaret');
	isaretKutu.append(ikon('kare'));
	kap.append(isaretKutu, el('h2', null, `#${k ? k.ad : ''} kanalına hoş geldin!`), el('p', null, `#${k ? k.ad : ''} kanalının başlangıcı burası.`));
	return kap;
}

// Ekranda görünen ilk mesaj ve üst kenara uzaklığı.
const ustFarki = (e) => e.getBoundingClientRect().top - $('mesaj-alani').getBoundingClientRect().top;
function gorunenIlkMesaj() {
	for (const e of $('mesajlar').querySelectorAll('.mesaj')) {
		const fark = ustFarki(e);
		if (fark + e.offsetHeight > 0) return { id: e.dataset.id, fark };
	}
	return null;
}

// dibe: en alta in. Değilse okunan yer korunur: görünen ilk mesaj, üstüne eski sayfa eklense de altına
// kaçırılanlar eklense de ekranda aynı yerde kalır.
function mesajlariCiz(dibe) {
	const kap = $('mesajlar');
	const alan = $('mesaj-alani');
	const okunan = dibe ? null : gorunenIlkMesaj();
	kap.replaceChildren();
	$('daha-eski').hidden = gecmisBitti;
	if (gecmisBitti) kap.append(kanalHosgeldin());
	if (!mesajVerisi.length) {
		kap.append(el('div', 'bos-kanal', 'Henüz mesaj yok. İlk mesajı sen yaz.'));
		return;
	}
	let onceki = null;
	let gun = '';
	for (const m of mesajVerisi) {
		const g = gunAnahtari(m.zaman);
		if (g !== gun) {
			gun = g;
			kap.append(gunAyirici(m.zaman));
			onceki = null;
		}
		kap.append(mesajElemani(m, onceki));
		onceki = m;
	}
	if (dibe) return dibeKaydir();
	const yeri = okunan && kap.querySelector(`.mesaj[data-id="${okunan.id}"]`);
	if (yeri) alan.scrollTop += ustFarki(yeri) - okunan.fark;
}

// Dipte kalma: dipteyken (dibeYapisik) yeni mesaj, yüklenen resim ya da mesaj alanının küçülmesi
// (ses kartı açıldı, telefonda klavye açıldı, yazı kutusu büyüdü) seni dipte tutar. Dipten yalnızca
// kullanıcı yukarı kaydırınca ayrılınır; yukarıda okuyan kişi bölünmez ("Yeni mesaj ↓" çıkar).
let dibeYapisik = true;
let sonKaydirma = 0;
function dibeYakin() {
	const alan = $('mesaj-alani');
	return alan.scrollHeight - alan.scrollTop - alan.clientHeight < 80;
}
function dibeKaydir() {
	const alan = $('mesaj-alani');
	alan.scrollTop = alan.scrollHeight;
	sonKaydirma = alan.scrollTop;
	dibeYapisik = true;
	$('yeni-mesaj').hidden = true;
}
let yeniMesajSayisi = 0;
function yeniMesajVar(adet) {
	yeniMesajSayisi = ($('yeni-mesaj').hidden ? 0 : yeniMesajSayisi) + adet;
	$('yeni-mesaj').textContent = yeniMesajSayisi > 1 ? `${yeniMesajSayisi} yeni mesaj ↓` : 'Yeni mesaj ↓';
	$('yeni-mesaj').hidden = false;
}
$('mesaj-alani').addEventListener(
	'scroll',
	() => {
		const alan = $('mesaj-alani');
		const yer = alan.scrollTop;
		if (dibeYakin()) dibeYapisik = true;
		// Yukarı kaydırıldı: dipten ayrıl. Alan küçülünce ya da içerik büyüyünce scrollTop azalmaz,
		// bu yüzden yapışıklık yalnızca kullanıcının kaydırmasıyla bozulur.
		else if (yer < sonKaydirma - 2) dibeYapisik = false;
		sonKaydirma = yer;
		if (dibeYapisik && !$('yeni-mesaj').hidden) $('yeni-mesaj').hidden = true;
		// En üste gelince eski mesajları kendiliğinden yükle.
		if (yer < 40 && !gecmisBitti && mesajVerisi.length) gecmisYukle();
	},
	{ passive: true },
);
$('yeni-mesaj').addEventListener('click', dibeKaydir);
// Mesaj alanının ya da içeriğinin boyu değişince (ses kartı, klavye, resim, yükleme çubuğu) dipte kal.
if (typeof ResizeObserver === 'function') {
	const dipGozcusu = new ResizeObserver(() => {
		if (dibeYapisik) dibeKaydir();
	});
	dipGozcusu.observe($('mesaj-alani'));
	dipGozcusu.observe($('mesajlar'));
}

function mesajGeldi(kanal, m) {
	if (!m) return;
	if (m.ad === benimAdim) {
		// Sunucu gönderilenleri sırayla işler: yankısı gelenden öncekiler de sonuçlanmıştır.
		const i = gidenYazilar.findIndex((g) => !g.kopuk && g.kanal === kanal && g.metin === m.metin);
		gidenYazilar = gidenYazilar.filter((g, j) => g.kopuk || j > i);
		if (m.dosya) yoldakiPaylasimlar.delete(m.dosya.id);
		yenilemeyeBak();
	}
	if (kanal === aktifKanal) {
		if (mesajVerisi.some((x) => x.id === m.id)) return;
		const yakin = dibeYapisik || dibeYakin();
		const onceki = mesajVerisi.length ? mesajVerisi[mesajVerisi.length - 1] : null;
		mesajVerisi.push(m);
		$('mesajlar').querySelectorAll('.bos-kanal').forEach((x) => x.remove());
		const ayniGun = onceki && gunAnahtari(m.zaman) === gunAnahtari(onceki.zaman);
		if (!ayniGun) {
			gunuTazele();
			$('mesajlar').append(gunAyirici(m.zaman));
		}
		const e = mesajElemani(m, ayniGun ? onceki : null);
		if (m.ad !== benimAdim) e.classList.add('yeni');
		$('mesajlar').append(e);
		yaziyorlar.delete(m.ad);
		yaziyorCiz();
		if (yakin || m.ad === benimAdim) dibeKaydir();
		else yeniMesajVar(1);
	} else if (m.ad !== benimAdim) {
		okunmamis.set(kanal, (okunmamis.get(kanal) || 0) + 1);
		kanalListesiCiz();
	}
}

// --- yazma

function yaziKutusuBoyu() {
	const t = $('metin');
	t.style.height = 'auto';
	t.style.height = Math.min(t.scrollHeight, 200) + 'px';
}
$('metin').addEventListener('input', () => {
	yaziKutusuBoyu();
	yaziyorBildir();
	yenilemeyeBak();
});
$('metin').addEventListener('keydown', (e) => {
	// IME ile yazarken (ör. Japonca) Enter seçimi onaylar; mesajı göndermesin.
	if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
		e.preventDefault();
		yaziyiGonder();
	}
});
$('yazma').addEventListener('submit', (e) => {
	e.preventDefault();
	yaziyiGonder();
});

let yaziyorZaman = 0;
function yaziyorBildir() {
	if (!aktifKanal || !bagliyim || !$('metin').value.trim()) return;
	const simdi = Date.now();
	if (simdi - yaziyorZaman < 4000) return;
	yaziyorZaman = simdi;
	gonder({ type: 'yaziyor', kanal: aktifKanal });
}

const EN_UZUN_YAZI = 2000;
let yaziZaman = 0;
function yaziyiGonder() {
	const t = $('metin');
	// Sunucunun yaptığı sadeleştirmenin aynısı (yankısı gönderilenle eşleşsin).
	const metin = t.value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
	if (!metin || !aktifKanal) return;
	if (!bagliyim) return durum('Sunucuya bağlı değilsin; mesaj gönderilemedi (yazdığın duruyor).', true);
	// Kutunun sınırını yalnızca geri konan metin aşabilir; sunucu fazlasını keserdi.
	if (metin.length > EN_UZUN_YAZI) return durum(`Mesaj en çok ${EN_UZUN_YAZI} karakter olabilir (${metin.length - EN_UZUN_YAZI} fazla); bölerek gönder.`, true);
	if (Date.now() - yaziZaman < 250) return; // çift Enter
	yaziZaman = Date.now();
	yaziyorZaman = 0;
	gidenYazilar.push({ kanal: aktifKanal, metin, sinir: mesajVerisi.at(-1)?.id || 0 });
	gonder({ type: 'yazi', kanal: aktifKanal, metin });
	t.value = '';
	geriKonan = '';
	t.style.height = 'auto';
	if (!dokunmatik()) t.focus();
}

// Kaydedilmeyen mesajı yazı kutusuna geri koyar: o arada yazılanın önüne, art arda gelenler sırayla.
let geriKonan = '';
function yaziGeriKoy(metin) {
	const t = $('metin');
	const once = geriKonan && (t.value + '\n').startsWith(geriKonan) ? geriKonan : '';
	const sonra = t.value.slice(once.length);
	geriKonan = once + metin;
	t.value = sonra.trim() ? geriKonan + '\n' + sonra.trimStart() : geriKonan;
	geriKonan += '\n';
	yaziKutusuBoyu();
}

// Sunucu gönderilen mesajı kaydetmedi (çok hızlı yazınca, kanal silinmişse): sıradaki ilk giden odur.
function yaziReddedildi() {
	const i = gidenYazilar.findIndex((g) => !g.kopuk);
	if (i >= 0) yaziGeriKoy(gidenYazilar.splice(i, 1)[0].metin);
}

// Bağlantı koptuğunda yolda olan mesajlar: kanalın geçmişinde varsa ulaşmıştır, yoksa geri konur.
function gidenleriSor() {
	for (const kanal of new Set(gidenYazilar.filter((g) => g.kopuk).map((g) => g.kanal))) {
		if (!kanalBilgi(kanal)) gidenleriDenetle({ kanal }); // kanal bu arada silinmiş
		else if (kanal !== aktifKanal) gonder({ type: 'gecmis', kanal, once: 0 }); // aktif kanalınki zaten istendi
	}
}
function gidenleriDenetle(m) {
	const ulasmayan = gidenYazilar.filter(
		(g) => g.kopuk && g.kanal === m.kanal && !(m.mesajlar || []).some((x) => x.ad === benimAdim && x.metin === g.metin && x.id > g.sinir),
	);
	gidenYazilar = gidenYazilar.filter((g) => !(g.kopuk && g.kanal === m.kanal));
	if (!ulasmayan.length) return yenilemeyeBak();
	for (const g of ulasmayan) yaziGeriKoy(g.metin);
	durum('Bağlantı kopunca gitmeyen mesaj yazı kutusuna geri kondu.', true);
}

function yaziyorGeldi(kanal, ad) {
	if (kanal !== aktifKanal || ad === benimAdim) return;
	yaziyorlar.set(ad, Date.now());
	yaziyorCiz();
}

function yaziyorCiz() {
	const simdi = Date.now();
	const adlar = [];
	for (const [ad, zaman] of yaziyorlar) {
		if (simdi - zaman > 5000) yaziyorlar.delete(ad);
		else adlar.push(ad);
	}
	const e = $('yaziyor');
	if (!adlar.length) {
		e.replaceChildren();
		e.classList.remove('gorunur');
		return;
	}
	const noktalar = el('span', 'yazma-noktalar');
	noktalar.append(el('i'), el('i'), el('i'));
	const metin = adlar.length === 1 ? `${adlar[0]} yazıyor…` : `${adlar.slice(0, 3).join(', ')}${adlar.length > 3 ? ' ve diğerleri' : ''} yazıyor…`;
	e.replaceChildren(noktalar, el('span', null, metin));
	e.classList.add('gorunur');
}
setInterval(yaziyorCiz, 1000);

// --- dosya

$('dosya-sec').addEventListener('click', () => $('dosya').click());
$('dosya').addEventListener('change', () => {
	const liste = [...(($('dosya').files) || [])];
	$('dosya').value = '';
	dosyalariPaylas(liste);
});

// Sürükle-bırak: tüm sohbet alanını kaplayan bırakma yeri (alt öğelerde titremesin diye sayaçlı).
let surukleSayac = 0;
const dosyaSurukleniyor = (e) => !!(e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files'));
$('ana').addEventListener('dragenter', (e) => {
	if (!dosyaSurukleniyor(e)) return;
	e.preventDefault();
	surukleSayac++;
	$('birak').hidden = false;
});
$('ana').addEventListener('dragover', (e) => {
	if (dosyaSurukleniyor(e)) e.preventDefault();
});
$('ana').addEventListener('dragleave', () => {
	if (--surukleSayac <= 0) {
		surukleSayac = 0;
		$('birak').hidden = true;
	}
});
$('ana').addEventListener('drop', (e) => {
	surukleSayac = 0;
	$('birak').hidden = true;
	const liste = [...((e.dataTransfer && e.dataTransfer.files) || [])];
	if (!liste.length) return;
	e.preventDefault();
	dosyalariPaylas(liste);
});
$('metin').addEventListener('paste', (e) => {
	const liste = [...((e.clipboardData && e.clipboardData.files) || [])];
	if (!liste.length) return;
	e.preventDefault();
	dosyalariPaylas(liste);
});
