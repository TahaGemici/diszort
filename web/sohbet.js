// Yazılı kanallar.
'use strict';

let mesajVerisi = []; // açık kanalın mesajları (eskiden yeniye)
let gecmisBitti = true; // kanalın başı görünüyor

function kanalSec(id, odakla = true) {
	const k = kanalBilgi(id);
	if (k?.tur !== 'yazi') return;
	aktifKanal = id;
	okunmamis.delete(id);
	depoYaz('kanal-' + grup.id, id);
	adresYaz(id);
	$('kanal-ad').textContent = k.ad;
	$('metin').placeholder = `#${k.ad} kanalına mesaj gönder`;
	$('birak-kanal').textContent = `#${k.ad} kanalında paylaşılır (sunucuya yüklenmez)`;
	mesajVerisi = [];
	$('mesajlar').replaceChildren();
	$('daha-eski').hidden = $('yeni-mesaj').hidden = true;
	yaziyorlar.clear();
	yaziyorCiz();
	gecmisIste(0);
	kanalListesiCiz();
	cekmeceleriKapat();
	// Telefonda kanala dokununca klavye açılmasın.
	if (odakla && !dokunmatik()) $('metin').focus();
}

// ---------------------------------------------------------------- geçmiş

// once: bu id'den eskiler; 0: en yeniler (kanal açılınca ve yeniden bağlanınca).
let istenenSayfa = null;
let gorulenSon = 0; // en yeniler istenirken eldeki son mesaj: yanıt beklenirken canlı düşenler sayılmaz
function gecmisIste(once) {
	istenenSayfa = once;
	if (!once) gorulenSon = mesajVerisi.at(-1)?.id || 0;
	if (aktifKanal) gonder({ type: 'gecmis', kanal: aktifKanal, once });
}
function dahaEskileriIste() {
	const ilk = mesajVerisi[0]?.id;
	if (ilk && !gecmisBitti && istenenSayfa !== ilk) gecmisIste(ilk);
}
$('daha-eski').addEventListener('click', dahaEskileriIste);

// m.ilk: kanalda duran en eski mesajın id'si (0: yok); öncekiler silinmiştir.
function gecmisGeldi(m) {
	gidenleriDenetle(m);
	if (m.kanal !== aktifKanal) return;
	const bos = !mesajVerisi.length;
	let kacirilan = 0;
	if (m.once) {
		if (m.once !== mesajVerisi[0]?.id) return; // kanal bu arada yeniden açıldı
		mesajVerisi = m.mesajlar.concat(mesajVerisi);
	} else {
		// Sayfa eldekilere değmiyorsa (kopukken çok mesaj gelmiş) arada görünmeyen boşluk kalmasın: eskiler bırakılır.
		const bas = m.mesajlar[0]?.id;
		const eskiler = gorulenSon >= bas ? mesajVerisi.filter((x) => x.id < bas && x.id >= m.ilk) : [];
		if (gorulenSon) kacirilan = m.mesajlar.filter((x) => x.id > (mesajVerisi.at(-1)?.id || 0) && x.ad !== benimAdim).length;
		mesajVerisi = eskiler.concat(m.mesajlar);
	}
	istenenSayfa = null;
	gecmisBitti = !mesajVerisi.length || mesajVerisi[0].id <= m.ilk;
	mesajlariCiz(bos || (!m.once && dibeYapisik));
	if (kacirilan && !dibeYapisik) yeniMesajVar(kacirilan);
}

// Zamanı m.once'den eski mesajlar (0: hepsi) sunucudan silindi. m.ad: silen; boşsa bir haftası dolanları sunucu
// silmiştir, haber verilmez.
function sohbetTemizlendi(m) {
	if (m.ad) durum(`${m.ad} sohbeti temizledi (${m.kanal ? '#' + kanalAdi(m.kanal) : 'tüm kanallar'}${m.once ? ', 1 günden eski' : ''}): ${sayiYaz(m.silinen)} mesaj silindi.`);
	const ilgili = (kanal) => !m.kanal || m.kanal === kanal;
	if (!m.once) for (const id of okunmamis.keys()) if (ilgili(id)) okunmamis.delete(id);
	kanalListesiCiz();
	const kalan = mesajVerisi.filter((x) => m.once && x.zaman >= m.once);
	if (ilgili(aktifKanal) && kalan.length < mesajVerisi.length) {
		mesajVerisi = kalan;
		gecmisBitti = true; // öncekilerin hepsi silindi
		mesajlariCiz(dibeYapisik);
	}
	if (paylasimlarim.size) sunduklarimiBildir(); // mesajı silinen dosyalar artık sunulmaz
	grupBilgisiIste();
}

// ---------------------------------------------------------------- mesajların çizimi

const gunu = (z) => new Date(z).toDateString();
const saatYaz = (z) => new Date(z).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
function gunEtiketi(z) {
	if (gunu(z) === gunu(Date.now())) return 'Bugün';
	if (gunu(z) === gunu(Date.now() - 86400000)) return 'Dün';
	return new Date(z).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' });
}
// Sayfa günlerce açık kalabilir: gün değişince "Bugün" yazanlar tazelenir.
let cizilenGun = gunu(Date.now());
function gunuDenetle() {
	if (cizilenGun !== gunu(Date.now())) mesajlariCiz(dibeYapisik);
}
setInterval(gunuDenetle, 60000);

// Bağlantılar tıklanabilir, @adım vurgulanır; metin HTML olarak yorumlanmaz.
//
// Cümlenin noktalaması bağlantıya katılmaz. Kapanan parantez, bağlantının içinde açıldıysa kalır:
// "(bkz. https://ornek.com/a)" → …/a, "https://tr.wikipedia.org/wiki/Mersin_(il)" → olduğu gibi.
function baglantiKirp(adres) {
	for (;;) {
		const son = adres.at(-1);
		const acilisi = { ')': '(', ']': '[', '}': '{' }[son];
		const fazla = acilisi ? adres.split(son).length > adres.split(acilisi).length : '.,;:!?'.includes(son);
		if (!fazla) return /^https?:\/\/[^/]/i.test(adres) ? adres : '';
		adres = adres.slice(0, -1);
	}
}
// "@adım" geçen yerler: [başı, sonu]. Ad boşluk ya da nokta içerebilir; adın devamı ("@tahakan", "@taha.can")
// ve e-posta ("a@taha.com") sayılmaz, cümle noktalaması ("@taha.", "@taha'nın") sayılır.
function bahsetmeler(metin) {
	const yerler = [];
	const ad = benimAdim.toLocaleLowerCase('tr');
	for (let i = metin.indexOf('@'); i >= 0; i = metin.indexOf('@', i + 1)) {
		const son = i + 1 + benimAdim.length;
		if (metin.slice(i + 1, son).toLocaleLowerCase('tr') !== ad) continue;
		if (/[\p{L}\p{N}_]$/u.test(metin.slice(Math.max(0, i - 2), i))) continue;
		if (/^[.-]?[\p{L}\p{N}_]/u.test(metin.slice(son, son + 3))) continue;
		yerler.push([i, son]);
	}
	return yerler;
}
// Metnin parçaları: düz yazılar ve öğeler.
function metniBol(metin) {
	const parcalar = [];
	const duzYazi = (yazi) => {
		let bas = 0;
		for (const [i, son] of bahsetmeler(yazi)) {
			parcalar.push(yazi.slice(bas, i), el('span', 'bahsetme', yazi.slice(i, son)));
			bas = son;
		}
		parcalar.push(yazi.slice(bas));
	};
	let bas = 0;
	for (const { 0: bulunan, index } of metin.matchAll(/https?:\/\/[^\s<>"']+/giu)) {
		const adres = baglantiKirp(bulunan);
		if (!adres) continue;
		duzYazi(metin.slice(bas, index));
		const a = el('a', null, adres);
		a.href = adres;
		a.target = '_blank';
		a.rel = 'noopener noreferrer nofollow';
		parcalar.push(a);
		bas = index + adres.length;
	}
	duzYazi(metin.slice(bas));
	return parcalar;
}

// Listenin sonuna bir mesaj ekler; gün değiştiyse önce ayırıcısını. Aynı kişinin art arda yazdıkları gruplanır.
function mesajiEkle(m, onceki) {
	const kap = $('mesajlar');
	const yeniGun = !onceki || gunu(onceki.zaman) !== gunu(m.zaman);
	if (yeniGun) kap.append(el('div', 'gun', gunEtiketi(m.zaman)));
	const gruplu = !yeniGun && onceki.ad === m.ad && m.zaman - onceki.zaman < 5 * 60000;
	const saat = el('span', gruplu ? 'yan-saat' : 'saat', saatYaz(m.zaman));
	saat.title = new Date(m.zaman).toLocaleString('tr-TR', { dateStyle: 'long', timeStyle: 'short' });
	const metin = metniBol(m.metin);
	const e = el(
		'div',
		'mesaj' + (gruplu ? ' gruplu' : '') + (metin.some((p) => p.className === 'bahsetme') ? ' bahsediliyor' : ''),
		gruplu ? saat : avatarYap(m.ad),
		el('div', 'govde', !gruplu && el('div', 'mesaj-ust', yazanYap(m.ad), saat), m.metin && el('div', 'metin', ...metin), m.dosya && dosyaKarti(m.dosya, m.ad)),
	);
	e.dataset.id = m.id;
	kap.append(e);
	return e;
}
function yazanYap(ad) {
	const e = el('b', 'ad', ad);
	e.style.setProperty('--renk', renkBul(ad));
	return e;
}
// Mesajlar baştan çizilmez: çalan video kesilmesin.
function mesajlardaAdDegisti(eski, yeni) {
	for (const m of mesajVerisi) {
		if (m.ad !== eski) continue;
		m.ad = yeni;
		const e = $('mesajlar').querySelector(`.mesaj[data-id="${m.id}"]`);
		e.querySelector('.avatar')?.replaceWith(avatarYap(yeni));
		e.querySelector('.mesaj-ust .ad')?.replaceWith(yazanYap(yeni));
	}
	anahtariDegis(yaziyorlar, eski, yeni);
	yaziyorCiz();
}

// dibe: en alta in. Değilse okunan yer korunur: görünen ilk mesaj, üstüne eski sayfa eklense de altına
// kaçırılanlar eklense de ekranda aynı yerde kalır.
const ustFarki = (e) => e.getBoundingClientRect().top - $('mesaj-alani').getBoundingClientRect().top;
function mesajlariCiz(dibe) {
	const kap = $('mesajlar');
	const okunan = !dibe && [...kap.querySelectorAll('.mesaj')].find((e) => ustFarki(e) + e.offsetHeight > 0);
	const fark = okunan && ustFarki(okunan);
	const ad = kanalAdi(aktifKanal);
	cizilenGun = gunu(Date.now());
	$('daha-eski').hidden = gecmisBitti;
	kap.replaceChildren();
	if (gecmisBitti) kap.append(el('div', 'kanal-hos', ikon('kare'), el('h2', null, `#${ad} kanalına hoş geldin!`), el('p', null, `#${ad} kanalının başlangıcı burası.`)));
	if (!mesajVerisi.length) kap.append(el('div', 'bos-kanal', 'Henüz mesaj yok. İlk mesajı sen yaz.'));
	mesajVerisi.forEach((m, i) => mesajiEkle(m, mesajVerisi[i - 1]));
	if (dibe) return dibeKaydir();
	const yeri = okunan && kap.querySelector(`.mesaj[data-id="${okunan.dataset.id}"]`);
	if (yeri) $('mesaj-alani').scrollTop += ustFarki(yeri) - fark;
}

function mesajGeldi({ kanal, mesaj: m }) {
	const benim = m.ad === benimAdim;
	if (benim) {
		// Sunucu gönderilenleri sırayla işler: yankısı gelenden öncekiler de sonuçlanmıştır.
		gidenYazilar.splice(0, gidenYazilar.findIndex((g) => g.kanal === kanal && g.metin === m.metin) + 1);
		yoldakiPaylasimlar.delete(m.dosya?.id);
		yenilemeyeBak();
	} else haberVer();
	if (kanal !== aktifKanal) {
		if (benim) return;
		okunmamis.set(kanal, (okunmamis.get(kanal) || 0) + 1);
		return kanalListesiCiz();
	}
	gunuDenetle();
	$('mesajlar').querySelector('.bos-kanal')?.remove();
	const e = mesajiEkle(m, mesajVerisi.at(-1));
	mesajVerisi.push(m);
	if (!benim) e.classList.add('yeni');
	yaziyorlar.delete(m.ad);
	yaziyorCiz();
	if (dibeYapisik || benim) dibeKaydir();
	else yeniMesajVar(1);
}

// ---------------------------------------------------------------- dipte kalma
//
// Dipteyken yeni mesaj, yüklenen resim ya da mesaj alanının küçülmesi (ses kartı, telefon klavyesi) seni dipte
// tutar. Dipten yalnızca yukarı kaydırınca ayrılınır; yukarıda okuyan bölünmez ("Yeni mesaj ↓" çıkar).

let dibeYapisik = true;
let sonKaydirma = 0;
let yeniMesajSayisi = 0;
function dibeKaydir() {
	const alan = $('mesaj-alani');
	alan.scrollTop = alan.scrollHeight;
	sonKaydirma = alan.scrollTop;
	dibeYapisik = true;
	$('yeni-mesaj').hidden = true;
}
function yeniMesajVar(adet) {
	yeniMesajSayisi = ($('yeni-mesaj').hidden ? 0 : yeniMesajSayisi) + adet;
	$('yeni-mesaj').textContent = yeniMesajSayisi > 1 ? `${yeniMesajSayisi} yeni mesaj ↓` : 'Yeni mesaj ↓';
	$('yeni-mesaj').hidden = false;
}
$('yeni-mesaj').addEventListener('click', dibeKaydir);
$('mesaj-alani').addEventListener(
	'scroll',
	() => {
		const alan = $('mesaj-alani');
		const yer = alan.scrollTop;
		if (alan.scrollHeight - yer - alan.clientHeight < 80) dibeYapisik = true;
		// Alan küçülünce ya da içerik büyüyünce scrollTop azalmaz: azaldıysa kullanıcı kaydırmıştır.
		else if (yer < sonKaydirma - 2) dibeYapisik = false;
		sonKaydirma = yer;
		if (dibeYapisik) $('yeni-mesaj').hidden = true;
		if (yer < 40) dahaEskileriIste();
	},
	{ passive: true },
);
const dipGozcusu = new ResizeObserver(() => {
	if (dibeYapisik) dibeKaydir();
});
dipGozcusu.observe($('mesaj-alani'));
dipGozcusu.observe($('mesajlar'));

// ---------------------------------------------------------------- yazma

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
	if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
	e.preventDefault();
	yaziyiGonder();
});
$('yazma').addEventListener('submit', (e) => {
	e.preventDefault();
	yaziyiGonder();
});

// Gönderilen, sunucudan yankısı gelmeyen mesajlar. sinir: gönderilirken görülen en yeni mesaj.
let gidenYazilar = []; // [{ kanal, metin, sinir }]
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
	geriKonan = '';
	gidenYazilar.push({ kanal: aktifKanal, metin, sinir: mesajVerisi.at(-1)?.id || 0 });
	gonder({ type: 'yazi', kanal: aktifKanal, metin });
	t.value = '';
	yaziKutusuBoyu();
	if (!dokunmatik()) t.focus();
}

// Kaydedilmeyen mesaj yazı kutusuna, o arada yazılanın önüne geri konur; art arda gelenlerin sırası bozulmaz.
let geriKonan = ''; // kutunun başında duran geri konmuş metin
function yaziGeriKoy(metin) {
	const t = $('metin');
	const onceki = geriKonan && t.value.startsWith(geriKonan) ? geriKonan : '';
	const yazilan = t.value.slice(onceki.length).trim();
	geriKonan = onceki ? onceki + '\n' + metin : metin;
	t.value = yazilan ? geriKonan + '\n' + yazilan : geriKonan;
	yaziKutusuBoyu();
}
// Sunucu mesajı kaydetmedi (çok hızlı yazınca, kanal silinmişse): sıradaki ilk giden odur.
function yaziReddedildi() {
	const i = gidenYazilar.findIndex((g) => !g.kopuk);
	if (i >= 0) yaziGeriKoy(gidenYazilar.splice(i, 1)[0].metin);
}
// Bağlantı koptuğunda yolda olan mesajlar: kanalın geçmişinde varsa ulaşmıştır, yoksa geri konur.
function gidenleriSor() {
	for (const g of gidenYazilar) g.kopuk = true;
	for (const kanal of new Set(gidenYazilar.map((g) => g.kanal))) {
		if (!kanalBilgi(kanal)) gidenleriDenetle({ kanal, mesajlar: [] }); // kanal bu arada silinmiş
		else if (kanal !== aktifKanal) gonder({ type: 'gecmis', kanal, once: 0 }); // açık kanalınki zaten istendi
	}
}
function gidenleriDenetle({ kanal, mesajlar }) {
	const soruldu = (g) => g.kopuk && g.kanal === kanal;
	const ulasmayan = gidenYazilar.filter((g) => soruldu(g) && !mesajlar.some((x) => x.ad === benimAdim && x.metin === g.metin && x.id > g.sinir));
	gidenYazilar = gidenYazilar.filter((g) => !soruldu(g));
	if (!ulasmayan.length) return yenilemeyeBak();
	for (const g of ulasmayan) yaziGeriKoy(g.metin);
	durum('Bağlantı kopunca gitmeyen mesaj yazı kutusuna geri kondu.', true);
}

// ---------------------------------------------------------------- "yazıyor"

const yaziyorlar = new Map(); // ad -> son "yazıyor" zamanı
let yaziyorZaman = 0;
function yaziyorBildir() {
	if (!$('metin').value.trim() || Date.now() - yaziyorZaman < 4000) return;
	yaziyorZaman = Date.now();
	gonder({ type: 'yaziyor', kanal: aktifKanal });
}
function yaziyorGeldi({ kanal, ad }) {
	if (kanal !== aktifKanal) return;
	yaziyorlar.set(ad, Date.now());
	yaziyorCiz();
}
function yaziyorCiz() {
	for (const [ad, zaman] of yaziyorlar) if (Date.now() - zaman > 5000) yaziyorlar.delete(ad);
	const adlar = [...yaziyorlar.keys()];
	$('yaziyor').replaceChildren(
		...(adlar.length ? [el('i'), el('i'), el('i'), el('span', null, `${adlar.slice(0, 3).join(', ')}${adlar.length > 3 ? ' ve diğerleri' : ''} yazıyor…`)] : []),
	);
}
setInterval(yaziyorCiz, 1000);

// ---------------------------------------------------------------- dosya seçme, sürükleyip bırakma, yapıştırma

$('dosya-sec').addEventListener('click', () => $('dosya').click());
$('dosya').addEventListener('change', () => {
	dosyalariPaylas([...$('dosya').files]);
	$('dosya').value = '';
});
$('metin').addEventListener('paste', (e) => {
	if (!e.clipboardData?.files.length) return;
	e.preventDefault();
	dosyalariPaylas([...e.clipboardData.files]);
});
// Bırakma yeri bütün sohbet alanını kaplar; içindeki öğelere girip çıkarken titremesin diye giriş sayılır.
let surukleme = 0;
const dosyaSurukleniyor = (e) => e.dataTransfer?.types.includes('Files');
const surukle = (sayi) => ($('birak').hidden = !(surukleme = Math.max(0, sayi)));
$('ana').addEventListener('dragenter', (e) => {
	if (dosyaSurukleniyor(e)) surukle(surukleme + 1);
});
$('ana').addEventListener('dragleave', (e) => {
	if (dosyaSurukleniyor(e)) surukle(surukleme - 1);
});
$('ana').addEventListener('dragover', (e) => {
	if (dosyaSurukleniyor(e)) e.preventDefault();
});
$('ana').addEventListener('drop', (e) => {
	surukle(0);
	if (!e.dataTransfer?.files.length) return;
	e.preventDefault();
	dosyalariPaylas([...e.dataTransfer.files]);
});
