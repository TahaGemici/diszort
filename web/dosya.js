// P2P dosya paylaşımı.
//
// Dosyalar sunucuya yüklenmez: paylaşan, seçtiği dosyayı sekmesinde tutar; sohbete yalnızca adı, boyutu ve türü
// yazılır. İsteyen, paylaşanla doğrudan bir WebRTC bağlantısı kurar (sunucu yalnızca tanıştırır) ve dosya bir veri
// kanalından akar. Boyut sınırı yoktur, kopan aktarım kaldığı yerden sürer. Sayfası yenilenen, dosyayı bellekten
// yitirir: "Yeniden paylaş" ile aynı dosyayı yeniden seçer.
//
// Veri kanalının dili (cli/aktarim.go ile aynı): alan kanalı açar, {istek: id, baslangic} der. Gönderen
// {tamam, boyut}, ikili parçalar ve {bitti} yollar ya da {hata: 'yok' | 'iptal' | 'okunamadi'}. Alan yazdıkça
// {onay: bayt} der; gönderen onaylananın en çok PENCERE kadar ilerisine gider (yavaş disk belleği şişirmesin).
'use strict';

const PARCA = 64 * 1024; // veri kanalı iletisi
const OKUMA = 1024 * 1024; // diskten bir seferde okunan
const TAMPON_UST = 4 * 1024 * 1024; // gönderim tamponu bunu geçince beklenir
const PENCERE = 32 * 1024 * 1024;
const ONAY_ARALIGI = 4 * 1024 * 1024;
const BELLEK_SINIRI = 128 * 1024 * 1024; // daha büyük dosyalar diske akıtılır
const ONIZLEME_SINIRI = 8 * 1024 * 1024; // bu boyuta kadar resimler kendiliğinden alınıp gösterilir

let sunulanlar = new Set(); // şu an içerideki birinin sunduğu dosyaların id'leri (sunucudan)
const dosyaBilgileri = new Map(); // id -> { id, ad, boyut, tur, sahip }: sohbette görülenler

// ---------------------------------------------------------------- paylaşma

const paylasimlarim = new Map(); // id -> File: bu sekmenin sunduğu dosyalar
const yoldakiPaylasimlar = new Map(); // id -> sohbete düştüğü henüz görülmeyen paylaşımın iletisi
const yerelUrller = new Map(); // id -> paylaştığım dosyanın önizleme adresi

function dosyalariPaylas(dosyalar) {
	if (!bagliyim) return durum('Dosya paylaşmak için önce sunucuya bağlan.', true);
	const dolu = dosyalar.filter((dosya) => dosya.size);
	for (const dosya of dolu.slice(0, 20)) {
		const id = rastgele();
		const ileti = { type: 'dosya-paylas', kanal: aktifKanal, id, ad: dosya.name, boyut: dosya.size, tur: dosya.type };
		paylasimlarim.set(id, dosya);
		yoldakiPaylasimlar.set(id, ileti);
		gonder(ileti);
	}
	if (dolu.length > 20) durum('Bir seferde en fazla 20 dosya paylaşılır.', true);
	else if (dolu.length < dosyalar.length) durum('Boş dosya paylaşılamaz.', true);
	else if (dolu.length) durum(`${dolu.length > 1 ? `${dolu.length} dosya` : 'Dosya'} paylaşıldı; sayfan açık kaldıkça indirilebilir.`);
}

function sunulanlarGeldi({ sunulan }) {
	const yeni = new Set(sunulan);
	for (const id of yeni) if (!sunulanlar.has(id)) onizlemeHatalari.delete(id); // paylaşan geri geldi: yeniden dene
	sunulanlar = yeni;
	dosyaKartlariniCiz();
}

// Bu sekmenin sunduğu dosyalar: en yeni 500'ü (sunucunun sınırı; hepsi yazılsa ileti de çok büyürdü).
function sunduklarimiBildir() {
	gonder({ type: 'dosya-sun', idler: [...paylasimlarim.keys()].slice(-500) });
}
// Yanıtı: hâlâ sohbette duranlar (idler) ve olmayanlar (red). Sunucuya hiç ulaşmamış paylaşım yeniden gönderilir,
// mesajı silinmiş olan bırakılır.
function sunduklarimOnaylandi(m) {
	for (const id of m.idler) yoldakiPaylasimlar.delete(id);
	for (const id of m.red) {
		const ileti = yoldakiPaylasimlar.get(id);
		if (ileti && kanalBilgi(ileti.kanal)) gonder(ileti);
		else paylasimiBirak(id, false);
	}
}

function paylasimiBirak(id, bildir = true) {
	yoldakiPaylasimlar.delete(id);
	if (!paylasimlarim.delete(id)) return;
	URL.revokeObjectURL(yerelUrller.get(id));
	yerelUrller.delete(id);
	for (const akt of gonderimler) if (akt.id === id) gonderimiDurdur(akt);
	if (bildir) sunduklarimiBildir();
	dosyaKartlariniCiz(id);
}

function yenidenPaylas(id) {
	const { ad, boyut } = dosyaBilgileri.get(id);
	const girdi = el('input');
	girdi.type = 'file';
	girdi.onchange = () => {
		const dosya = girdi.files[0];
		if (dosya.size !== boyut) return durum(`Bu aynı dosya değil (boyutu ${boyutYaz(dosya.size)}, beklenen ${boyutYaz(boyut)}).`, true);
		paylasimlarim.set(id, dosya);
		sunduklarimiBildir();
		durum(`${ad} yeniden paylaşılıyor.`);
		dosyaKartlariniCiz(id);
	};
	girdi.click();
}

// ---------------------------------------------------------------- bağlantılar
//
// Bağlantıyı indiren kurar. Aynı kişiden inenler aynı bağlantıyı kullanır, her dosya ayrı bir veri kanalıdır.

const dosyaBaglari = new Map(); // id -> { id, ad, alici, pc, aktarimlar, sonKullanim, turn }

function dosyaSinyali(ad, veri) {
	if (bagliyim) gonder({ type: 'dosya-sinyal', to: ad, veri });
}

function bagOlustur(id, ad, alici) {
	const pc = new RTCPeerConnection(pcAyari());
	const bag = { id, ad, alici, pc, aktarimlar: new Set(), sonKullanim: Date.now(), turn: false };
	dosyaBaglari.set(id, bag);
	pc.onicecandidate = (e) => {
		if (e.candidate) dosyaSinyali(bag.ad, { tur: 'aday', bag: id, aday: e.candidate });
	};
	pc.onconnectionstatechange = async () => {
		if (pc.connectionState === 'failed') bagKapat(bag);
		if (pc.connectionState === 'connected') bag.turn = !!baglantiYolu(await pc.getStats())?.turn;
	};
	return bag;
}

function bagKapat(bag, neden = 'Bağlantı koptu', bildir = true) {
	if (!dosyaBaglari.delete(bag.id)) return;
	if (bildir) dosyaSinyali(bag.ad, { tur: 'kapat', bag: bag.id });
	bag.pc.close();
	for (const akt of bag.aktarimlar) {
		if (akt.yon === 'gelen') aktarimKoptu(akt, neden);
		else gonderimBitti(akt);
	}
}
// Boşta kalan bağlantı kapanır (indiren 1, gönderen 3 dakika sonra).
setInterval(() => {
	for (const bag of dosyaBaglari.values()) {
		if (bag.aktarimlar.size) bag.sonKullanim = Date.now();
		else if (Date.now() - bag.sonKullanim > (bag.alici ? 60000 : 180000)) bagKapat(bag);
	}
}, 15000);

async function dosyaTeklifiVer(bag) {
	try {
		await bag.pc.setLocalDescription();
		dosyaSinyali(bag.ad, { tur: 'teklif', bag: bag.id, sdp: bag.pc.localDescription });
	} catch {
		bagKapat(bag, 'Bağlantı kurulamadı');
	}
}
async function dosyaTeklifiGeldi(ad, { bag: id, sdp }) {
	if (!paylasimlarim.size) return dosyaSinyali(ad, { tur: 'kapat', bag: id });
	const bag = bagOlustur(id, ad, false);
	bag.pc.ondatachannel = (e) => gidenKanal(bag, e.channel);
	try {
		await bag.pc.setRemoteDescription(sdp);
		await bag.pc.setLocalDescription();
		dosyaSinyali(bag.ad, { tur: 'yanit', bag: id, sdp: bag.pc.localDescription });
	} catch {
		bagKapat(bag);
	}
}
function dosyaSinyaliGeldi({ from: ad, veri }) {
	const bag = dosyaBaglari.get(veri.bag);
	if (bag && bag.ad !== ad) return; // başkasının bağlantısına karışılamaz
	if (veri.tur === 'teklif' && !bag) dosyaTeklifiGeldi(ad, veri);
	if (veri.tur === 'yanit') bag?.pc.setRemoteDescription(veri.sdp).catch(() => bagKapat(bag, 'Bağlantı kurulamadı'));
	if (veri.tur === 'aday') bag?.pc.addIceCandidate(veri.aday).catch(() => {});
	if (veri.tur === 'kapat' && bag) bagKapat(bag, 'Karşı taraf bağlantıyı kapattı', false);
	if (veri.tur === 'ulasilamadi' && bag && bag.pc.connectionState !== 'connected') bagKapat(bag, `${ad} çevrimdışı`, false);
}

// Süren aktarımlar kesilmez.
function dosyalardaAdDegisti(eski, yeni) {
	for (const bilgi of dosyaBilgileri.values()) if (bilgi.sahip === eski) bilgi.sahip = yeni;
	for (const bag of dosyaBaglari.values()) if (bag.ad === eski) bag.ad = yeni;
	for (const akt of [...indirmeler.values(), ...gonderimler]) if (akt.kisi === eski) akt.kisi = yeni;
	dosyaKartlariniCiz();
	aktarimlariCiz();
}

function kanalaYaz(kanal, nesne) {
	if (kanal?.readyState === 'open') kanal.send(JSON.stringify(nesne));
}
// sonSoz varsa, gitsin diye biraz sonra kapanır.
function kanaliKapat(kanal, sonSoz) {
	if (!sonSoz) return kanal.close();
	kanalaYaz(kanal, sonSoz);
	setTimeout(() => kanal.close(), 300);
}

// ---------------------------------------------------------------- gönderen

const gonderimler = new Set();

function gidenKanal(bag, kanal) {
	let akt = null;
	kanal.onmessage = (e) => {
		const m = JSON.parse(e.data);
		if (m.istek && !akt) {
			const dosya = paylasimlarim.get(m.istek);
			if (!dosya) return kanaliKapat(kanal, { hata: 'yok' });
			akt = aktarimYap('giden', m.istek, dosyaBilgileri.get(m.istek)?.ad || dosya.name, bag.ad, dosya.size, { dosya, bag, kanal, gonderilen: m.baslangic, onaylanan: m.baslangic });
			gonderimler.add(akt);
			bag.aktarimlar.add(akt);
			aktarimlariCiz();
			dosyayiGonder(akt);
		} else if (m.onay && akt) {
			akt.onaylanan = Math.max(akt.onaylanan, m.onay);
			akt.uyandir?.();
			if (akt.onaylanan >= akt.boyut) gonderimBitti(akt);
		}
	};
	kanal.onclose = () => akt && gonderimBitti(akt);
}

async function dosyayiGonder(akt) {
	const { dosya, kanal } = akt;
	kanal.bufferedAmountLowThreshold = TAMPON_UST / 4;
	kanal.onbufferedamountlow = () => akt.uyandir?.();
	kanalaYaz(kanal, { tamam: true, boyut: dosya.size });
	try {
		while (akt.gonderilen < dosya.size) {
			if (!gonderimler.has(akt) || kanal.readyState !== 'open') return;
			if (kanal.bufferedAmount > TAMPON_UST || akt.gonderilen - akt.onaylanan > PENCERE) {
				await new Promise((coz) => {
					akt.uyandir = coz;
					setTimeout(coz, 1000);
				});
				continue;
			}
			const son = Math.min(dosya.size, akt.gonderilen + OKUMA);
			const blok = await dosya.slice(akt.gonderilen, son).arrayBuffer();
			for (let i = 0; i < blok.byteLength && kanal.readyState === 'open'; i += PARCA) kanal.send(blok.slice(i, i + PARCA));
			akt.gonderilen = son;
		}
		kanalaYaz(kanal, { bitti: true });
	} catch {
		kanaliKapat(kanal, { hata: 'okunamadi' });
		gonderimBitti(akt);
	}
}

function gonderimBitti(akt) {
	if (!gonderimler.delete(akt)) return;
	akt.bag.aktarimlar.delete(akt);
	if (akt.onaylanan >= akt.boyut) durum(`${akt.ad} → ${akt.kisi} gönderildi.`);
	aktarimlariCiz();
}
function gonderimiDurdur(akt) {
	kanaliKapat(akt.kanal, { hata: 'iptal' });
	gonderimBitti(akt);
}

// ---------------------------------------------------------------- indiren: parçaların yazıldığı yer
//
// Yazıcı: { yaz(parca), bitir() -> Blob, iptal(), disk }. Küçük dosyalar bellekte toplanır. Büyükler Chrome/Edge'de
// "Farklı kaydet" ile seçilen dosyaya (disk), öteki tarayıcılarda tarayıcının dosya alanına (OPFS) akar; oradan
// bitince İndirilenler'e kaydedilir. Denemeler localStorage 'dosya-yazici' = 'bellek' | 'opfs' ile seçer.

async function yaziciAc({ ad, boyut }) {
	const zorla = depoOku('dosya-yazici');
	const buyuk = boyut > BELLEK_SINIRI;
	const yollar = [];
	if (buyuk && !zorla && window.showSaveFilePicker) yollar.push(() => diskYazici(ad));
	if (zorla ? zorla === 'opfs' : buyuk) yollar.push(() => opfsYazici(boyut));
	for (const ac of yollar) {
		try {
			return await ac();
		} catch (h) {
			if (h.name === 'AbortError') throw h; // "Farklı kaydet"ten vazgeçti
		}
	}
	if (buyuk) durum('Bu tarayıcı dosyayı diske akıtamıyor; bellekte toplanacak (çok büyük dosyada Chrome/Edge kullan).', true);
	return bellekYazici();
}
async function diskYazici(ad) {
	const tutamac = await showSaveFilePicker({ suggestedName: ad });
	const akis = await tutamac.createWritable();
	return {
		disk: true,
		yaz: (parca) => akis.write(parca),
		bitir: () => akis.close().then(() => tutamac.getFile()),
		iptal: () => akis.abort(),
	};
}
async function opfsYazici(boyut) {
	const { quota, usage } = await navigator.storage.estimate();
	if (quota - usage < boyut) throw new Error('tarayıcının dosya alanında yer yok');
	const klasor = await (await navigator.storage.getDirectory()).getDirectoryHandle('indirilenler', { create: true });
	const ad = rastgele();
	const tutamac = await klasor.getFileHandle(ad, { create: true });
	const akis = await tutamac.createWritable();
	return {
		yaz: (parca) => akis.write(parca),
		bitir: () => akis.close().then(() => tutamac.getFile()),
		iptal: () => akis.abort().then(() => klasor.removeEntry(ad)),
	};
}
function bellekYazici() {
	const bloblar = [];
	const parcalar = [];
	const birlestir = () => bloblar.push(new Blob(parcalar.splice(0)));
	return {
		// Arada birleştirilir: tarayıcı Blob'u diske taşıyabilir.
		yaz: async (parca) => void (parcalar.push(parca) >= 256 && birlestir()),
		bitir: async () => new Blob((birlestir(), bloblar)),
		iptal: async () => {},
	};
}
// Önceki oturumlardan tarayıcının dosya alanında kalan indirmeler.
function eskiIndirmeleriSil() {
	navigator.storage
		?.getDirectory?.()
		.then((kok) => kok.removeEntry('indirilenler', { recursive: true }))
		.catch(() => {});
}

// ---------------------------------------------------------------- indiren

const indirmeler = new Map(); // id -> süren indirme; durum: baglaniyor | bekliyor (koptu, yeniden istenecek) | suruyor
const alinanlar = new Map(); // id -> { dosya, url, disk, onizleme }: bu sayfada indirilenler

async function dosyaIndir(id, onizleme = false) {
	const suren = indirmeler.get(id);
	if (suren) {
		suren.onizleme &&= onizleme; // önizlemesi alınırken "İndir"e basıldı: aynı aktarım indirmeye dönüşür
		return indirmeDegisti(id);
	}
	if (!bagliyim || !sunulanlar.has(id)) return;
	const { ad, sahip, boyut } = dosyaBilgileri.get(id);
	const akt = aktarimYap('gelen', id, ad, sahip, boyut, { durum: 'baglaniyor', onizleme, alinan: 0, yazilan: 0, onaylanan: 0, yazma: Promise.resolve(), deneme: 0, bekleme: 0, sonKopma: 0 });
	indirmeler.set(id, akt);
	indirmeDegisti(id);
	try {
		akt.yazici = await yaziciAc(akt); // önce bu: "Farklı kaydet" penceresi tıklamanın içinde açılmalı
	} catch {
		return indirmeBitti(akt);
	}
	if (indirmeler.get(id) === akt) kanalAc(akt);
	else akt.yazici.iptal(); // bu arada iptal edildi
}

function kanalAc(akt) {
	const eski = [...dosyaBaglari.values()].find((b) => b.alici && b.ad === akt.kisi && b.pc.connectionState !== 'disconnected');
	const bag = eski || bagOlustur(rastgele(16), akt.kisi, true);
	const kanal = bag.pc.createDataChannel('dosya');
	kanal.binaryType = 'arraybuffer';
	kanal.onopen = () => kanalaYaz(kanal, { istek: akt.id, baslangic: akt.alinan });
	kanal.onmessage = (e) => akt.kanal === kanal && parcaGeldi(akt, e.data);
	kanal.onclose = () => akt.kanal === kanal && aktarimKoptu(akt, 'Bağlantı koptu');
	Object.assign(akt, { bag, kanal, durum: 'baglaniyor' });
	bag.aktarimlar.add(akt);
	if (!eski) dosyaTeklifiVer(bag);
	// Bağlantı kurulamazsa ya da paylaşan yanıt vermezse (sayfası donmuş) sonsuza dek beklenmez.
	akt.zaman = setTimeout(() => {
		if (bag.pc.connectionState === 'connected') aktarimKoptu(akt, `${akt.kisi} yanıt vermedi`);
		else bagKapat(bag, `${akt.kisi} ile bağlantı kurulamadı`);
	}, 25000);
}

function parcaGeldi(akt, veri) {
	if (typeof veri !== 'string') {
		akt.alinan += veri.byteLength;
		if (akt.alinan > akt.boyut) return indirmeBitti(akt, 'Beklenenden fazla veri geldi.');
		akt.yazma = akt.yazma.then(async () => {
			await akt.yazici.yaz(veri);
			akt.yazilan += veri.byteLength;
			if (akt.yazilan - akt.onaylanan < ONAY_ARALIGI && akt.yazilan < akt.boyut) return;
			akt.onaylanan = akt.yazilan;
			kanalaYaz(akt.kanal, { onay: akt.yazilan });
		});
		akt.yazma.catch((h) => indirmeBitti(akt, 'Diske yazılamadı: ' + hataYazi(h)));
		return;
	}
	const m = JSON.parse(veri);
	if (m.hata) {
		const nedenler = { yok: `${akt.kisi} artık bu dosyayı sunmuyor.`, iptal: `${akt.kisi} gönderimi durdurdu.` };
		indirmeBitti(akt, nedenler[m.hata] || 'Paylaşan dosyayı okuyamadı.');
	} else if (m.tamam) {
		if (m.boyut !== akt.boyut) return indirmeBitti(akt, 'Dosya değişmiş (boyutu farklı).');
		clearTimeout(akt.zaman);
		akt.durum = 'suruyor';
	} else if (m.bitti) {
		if (akt.alinan < akt.boyut) return indirmeBitti(akt, 'Dosya eksik geldi.');
		kanaliBirak(akt, { onay: akt.boyut });
		indirmeyiTamamla(akt);
	}
}

// Bu kanaldan artık veri alınmaz.
function kanaliBirak(akt, sonSoz) {
	clearTimeout(akt.zaman);
	akt.bag?.aktarimlar.delete(akt);
	const kanal = akt.kanal;
	akt.bag = akt.kanal = null;
	if (kanal) kanaliKapat(kanal, sonSoz);
}

// Paylaşan hâlâ sunuyorsa kaldığı yerden yeniden istenir. Arada veri geldiyse kopmalar art arda sayılmaz (uzun bir
// indirme birkaç kopmada bırakılmasın); hiç ilerlemeyen yedinci kopmada bırakılır.
function aktarimKoptu(akt, neden) {
	kanaliBirak(akt);
	if (akt.alinan > akt.sonKopma) Object.assign(akt, { sonKopma: akt.alinan, deneme: 0, bekleme: 0 });
	if (akt.onizleme || ++akt.deneme > 6) return indirmeBitti(akt, neden);
	Object.assign(akt, { durum: 'bekliyor', neden });
	akt.zaman = setTimeout(() => yenidenIste(akt), 1000 * akt.deneme);
}
function yenidenIste(akt) {
	if (bagliyim && sunulanlar.has(akt.id)) return kanalAc(akt);
	if (bagliyim && ++akt.bekleme > 40) return indirmeBitti(akt, `${akt.kisi} geri gelmedi; aktarım durdu.`);
	akt.zaman = setTimeout(() => yenidenIste(akt), 3000);
}

async function indirmeyiTamamla(akt) {
	let dosya;
	try {
		await akt.yazma;
		dosya = await akt.yazici.bitir();
	} catch {
		return indirmeBitti(akt, 'Dosya kaydedilemedi.');
	}
	if (indirmeler.get(akt.id) !== akt) return; // son parça yazılırken iptal edildi
	indirmeler.delete(akt.id);
	const { id, ad, onizleme } = akt;
	const blob = new Blob([dosya], { type: dosyaBilgileri.get(id).tur }); // veriyi kopyalamaz
	const disk = !!akt.yazici.disk;
	alinanlar.set(id, { dosya: blob, url: URL.createObjectURL(blob), disk, onizleme });
	if (!onizleme) {
		if (!disk) dosyayiKaydet(id);
		durum(`${ad} indirildi${disk ? ' ve kaydedildi' : ''}.`);
	}
	indirmeDegisti(id);
}
// Yarıda kaldı. hata boşsa kullanıcı durdurmuştur.
function indirmeBitti(akt, hata) {
	if (indirmeler.get(akt.id) !== akt) return;
	indirmeler.delete(akt.id);
	kanaliBirak(akt);
	akt.yazici?.iptal().catch(() => {});
	if (akt.onizleme) onizlemeHatalari.add(akt.id);
	else if (hata) durum(`${akt.ad}: ${hata}`, true);
	indirmeDegisti(akt.id);
}
function indirmeDegisti(id) {
	dosyaKartlariniCiz(id);
	aktarimlariCiz();
	onizlemeSirasi();
}

function dosyayiKaydet(id) {
	const a = el('a');
	a.href = alinanlar.get(id).url;
	a.download = dosyaBilgileri.get(id).ad;
	a.click();
}

// Küçük resimler kendiliğinden, en çok ikisi aynı anda alınır. Alınamayan, paylaşanı geri gelene kadar denenmez.
const onizlemeKuyrugu = new Set();
const onizlemeHatalari = new Set();
function onizlemeSirasi() {
	for (const id of onizlemeKuyrugu) {
		if ([...indirmeler.values()].filter((akt) => akt.onizleme).length >= 2) return;
		onizlemeKuyrugu.delete(id);
		dosyaIndir(id, true);
	}
}

// ---------------------------------------------------------------- ilerleme ve aktarım paneli

function aktarimYap(yon, id, ad, kisi, boyut, ek) {
	return { yon, id, ad, kisi, boyut, hiz: 0, olcum: { zaman: Date.now(), bayt: ek.gonderilen || 0 }, gostergeler: [], ...ek };
}
// Görünen: alınan ya da ağa çıkan (tamponda bekleyen sayılmaz).
const ilerleme = (akt) => (akt.yon === 'gelen' ? akt.alinan : Math.max(akt.onaylanan, akt.gonderilen - akt.kanal.bufferedAmount));

function aktarimMetni(akt) {
	const bayt = ilerleme(akt);
	const yuzde = `%${Math.floor((bayt / akt.boyut) * 100)}`;
	if (akt.durum === 'baglaniyor') return bayt ? `${yuzde} · yeniden bağlanıyor…` : 'bağlanıyor…';
	if (akt.durum === 'bekliyor') return `${yuzde} · ${akt.neden}; bekleniyor…`;
	const kalan = (akt.boyut - bayt) / akt.hiz;
	const bilgi = [yuzde, `${boyutYaz(bayt)} / ${boyutYaz(akt.boyut)}`, akt.hiz >= 1 && `${boyutYaz(akt.hiz)}/sn`, akt.hiz >= 1 && kalan > 5 && `~${sureYaz(kalan)} kaldı`, akt.bag?.turn && 'TURN'];
	return bilgi.filter(Boolean).join(' · ');
}
// Aktarımın çubuğu ve yazısı; sohbetteki kartta ve panelde görünür, saniyede iki kez tazelenir.
function gostergeYap(akt) {
	const gosterge = { cubuk: el('div', 'cubuk ilerleme', el('div')), metin: el('span') };
	akt.gostergeler.push(gosterge);
	gostergeyiYaz(akt, gosterge);
	return gosterge;
}
function gostergeyiYaz(akt, { cubuk, metin }) {
	metin.textContent = aktarimMetni(akt);
	cubuk.firstChild.style.width = `${(ilerleme(akt) / akt.boyut) * 100}%`;
}
setInterval(() => {
	for (const akt of [...indirmeler.values(), ...gonderimler]) {
		const simdi = { zaman: Date.now(), bayt: ilerleme(akt) };
		const anlik = ((simdi.bayt - akt.olcum.bayt) * 1000) / (simdi.zaman - akt.olcum.zaman);
		akt.hiz = akt.hiz ? akt.hiz * 0.8 + anlik * 0.2 : anlik;
		akt.olcum = simdi;
		akt.gostergeler = akt.gostergeler.filter((g) => g.metin.isConnected);
		for (const g of akt.gostergeler) gostergeyiYaz(akt, g);
	}
}, 500);

function aktarimlariCiz() {
	const liste = [...indirmeler.values(), ...gonderimler].filter((akt) => !akt.onizleme);
	$('aktarimlar').hidden = !liste.length;
	$('aktarimlar').replaceChildren(
		...liste.map((akt) => {
			const gelen = akt.yon === 'gelen';
			const { cubuk, metin } = gostergeYap(akt);
			return el(
				'div',
				'aktarim ' + akt.yon,
				ikon(gelen ? 'indir' : 'yukari'),
				el('div', 'bilgi', el('div', 'ad-satir', el('b', null, akt.ad), el('small', null, `${gelen ? '←' : '→'} ${akt.kisi}`)), cubuk, el('small', null, metin)),
				dugme('ikon-dugme kucuk tehlike', ikon('x'), () => (gelen ? indirmeBitti(akt) : gonderimiDurdur(akt)), `${akt.ad} aktarımını durdur`),
			);
		}),
	);
	// Aktarım sürerken sayfa kapatılmak istenirse tarayıcı sorar.
	window.onbeforeunload = liste.length ? () => 'Dosya aktarımı sürüyor.' : null;
}

// ---------------------------------------------------------------- sohbetteki dosya kartı

function dosyaKarti(dosya, sahip) {
	dosyaBilgileri.set(dosya.id, { ...dosya, sahip });
	const kap = el('div', 'p2p-dosya');
	kap.dataset.dosya = dosya.id;
	dosyaKartiCiz(kap);
	return kap;
}
// id verilmezse hepsi.
function dosyaKartlariniCiz(id) {
	for (const kap of document.querySelectorAll('.p2p-dosya')) if (!id || kap.dataset.dosya === id) dosyaKartiCiz(kap);
}

const MEDYA = { resim: ['png', 'jpg', 'jpeg', 'gif', 'webp'], ses: ['mp3', 'ogg', 'oga', 'm4a', 'wav'], video: ['mp4', 'webm'] };
function medyaTuru(ad) {
	const uzanti = ad.split('.').at(-1).toLowerCase();
	return Object.keys(MEDYA).find((tur) => MEDYA[tur].includes(uzanti));
}
function medyaOgesi(tur, url, ad) {
	if (tur !== 'resim') {
		const oge = el(tur === 'ses' ? 'audio' : 'video', 'onizleme');
		return Object.assign(oge, { controls: true, preload: 'metadata', playsInline: true, src: url });
	}
	const a = el('a', null, Object.assign(el('img', 'onizleme'), { src: url, alt: ad }));
	a.href = url;
	a.target = '_blank';
	a.onclick = (e) => {
		if (e.ctrlKey || e.metaKey || e.shiftKey) return; // yeni sekmede açılıyor
		e.preventDefault();
		buyutecAc(url, ad);
	};
	return a;
}

function dosyaKartiCiz(kap) {
	const { id, ad, boyut, sahip } = dosyaBilgileri.get(kap.dataset.dosya);
	const benim = sahip === benimAdim;
	const paylasilan = benim && paylasimlarim.get(id);
	const alinan = alinanlar.get(id);
	const akt = indirmeler.get(id);
	const sunuluyor = sunulanlar.has(id);
	const medya = medyaTuru(ad);
	if (paylasilan && medya && !yerelUrller.has(id)) yerelUrller.set(id, URL.createObjectURL(paylasilan));
	const url = alinan?.url || yerelUrller.get(id);
	if (medya === 'resim' && !benim && !alinan && !akt && sunuluyor && bagliyim && boyut <= ONIZLEME_SINIRI && !onizlemeHatalari.has(id)) {
		onizlemeKuyrugu.add(id);
		queueMicrotask(onizlemeSirasi); // kart sayfaya konunca
	}
	// Durumu değişmeyen kart olduğu gibi kalır: önizleme titremesin, çalan video kesilmesin.
	const hal = [url, !!paylasilan, !!alinan, !!akt, akt?.onizleme, sunuluyor, bagliyim, !benim && !alinan && sahip].join();
	if (kap.dataset.hal === hal) return;
	kap.dataset.hal = hal;

	const nokta = el('span', 'dosya-nokta' + (paylasilan || (!benim && sunuluyor) ? ' acik' : ''));
	const bilgi = [`${boyutYaz(boyut)} · `];
	let cubuk, d;
	if (akt && !akt.onizleme) {
		const gosterge = gostergeYap(akt);
		cubuk = gosterge.cubuk;
		bilgi.push(gosterge.metin);
		d = dugme('dugme ikincil', 'İptal', () => indirmeBitti(akt));
	} else if (paylasilan) {
		bilgi.unshift(nokta);
		bilgi.push('senin paylaşımın; sayfan açıkken indirilebilir');
		d = dugme('dugme ikincil', 'Paylaşımı durdur', () => paylasimiBirak(id));
	} else if (benim) {
		bilgi.unshift(nokta);
		bilgi.push('bu sekmede artık sunulmuyor');
		d = dugme('dugme', 'Yeniden paylaş', () => yenidenPaylas(id));
	} else if (alinan) {
		bilgi.push(alinan.disk ? 'indirildi, kaydedildi' : alinan.onizleme ? 'paylaşandan doğrudan alındı' : 'indirildi');
		d = !alinan.disk && dugme('dugme', 'Kaydet', () => dosyayiKaydet(id));
	} else {
		bilgi.unshift(nokta);
		bilgi.push(`${sahip} ${sunuluyor ? 'çevrimiçi, doğrudan alınır' : 'şu an sunmuyor'}`);
		d = dugme('dugme', 'İndir', () => dosyaIndir(id), sunuluyor ? '' : 'Paylaşan sayfasını açınca indirilebilir');
		d.disabled = !sunuluyor || !bagliyim;
	}
	const kart = el('div', 'dosya-kart', el('span', 'dosya-ikon', ikon('dosya')), el('span', 'bilgi', el('b', null, ad), el('small', null, ...bilgi), cubuk), d);
	const ust = url && medya ? medyaOgesi(medya, url, ad) : medya === 'resim' && akt?.onizleme && el('div', 'onizleme-bekle', 'Önizleme alınıyor…');
	kap.replaceChildren(...[ust, kart].filter(Boolean));
}
