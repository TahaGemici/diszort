// P2P dosya paylaşımı.
'use strict';

// ---------------------------------------------------------------- P2P dosya paylaşımı
//
// Dosyalar sunucuya yüklenmez. Paylaşan seçtiği dosyayı tarayıcısında tutar; sohbete yalnızca adı,
// boyutu ve türü yazılır. İsteyen, paylaşanla doğrudan bir WebRTC bağlantısı kurar (sunucu yalnızca
// tanıştırır; doğrudan bağlanamayanlar TURN üzerinden) ve dosya bir veri kanalından parça parça akar.
// Boyut sınırı yoktur: büyük dosyalar belleğe değil diske yazılır (Chrome/Edge'de "Farklı kaydet"
// ile doğrudan seçilen yere; diğer tarayıcılarda tarayıcının dosya alanına, sonra İndirilenler'e).
// Paylaşan sayfayı açık tuttukça dosya alınabilir ("Yeniden paylaş" ile sayfa yenilendikten sonra
// geri açılabilir). Kopan aktarım kaldığı yerden sürer.
//
// Veri kanalı protokolü (alan açar): alan → {istek: id, baslangic}; gönderen → {tamam, boyut} ya da
// {hata: 'yok' | 'iptal'}, sonra ikili parçalar ve {bitti}. Alan diske yazdıkça {onay: bayt} der;
// gönderen, alanın yazdığından en fazla PENCERE kadar ileri gider (yavaş disk belleği şişirmesin).

const PARCA = 64 * 1024; // veri kanalı mesajı
const OKUMA = 1024 * 1024; // diskten bir seferde okunan
const TAMPON_UST = 4 * 1024 * 1024; // gönderim tamponu bunu geçince beklenir
const PENCERE = 32 * 1024 * 1024; // alanın diske yazdığından en fazla bu kadar ileri
const ONAY_ARALIGI = 4 * 1024 * 1024; // alan her bu kadar yazınca bildirir
const ONIZLEME_SINIRI = 8 * 1024 * 1024; // bu boyuta kadar resimler kendiliğinden alınıp gösterilir
const BELLEK_SINIRI = 128 * 1024 * 1024; // bundan büyük dosyalar diske akıtılır
const BELLEK_BIRLESTIR = 16 * 1024 * 1024; // bellekte biriktirirken parçalar bu boyutta birleştirilir

const paylasimlarim = new Map(); // id -> File (bu sekmenin sunduğu dosyalar)
let sunulanlar = new Set(); // şu an çevrimiçi biri tarafından sunulan dosya id'leri (sunucudan)
const dosyaBilgileri = new Map(); // id -> { id, ad, boyut, tur, sahip } (görülen dosya mesajları)
const alinanlar = new Map(); // id -> { dosya, url, disk } (bu oturumda indirilenler)
const indirmeler = new Map(); // id -> gelen aktarım
const gonderimler = new Set(); // giden aktarımlar
const yerelUrller = new Map(); // id -> blob URL (kendi paylaştığım dosyanın önizlemesi)
const onizlemeHatalari = new Set(); // kendiliğinden alınamayan önizlemeler (yeniden denenmez)
const yoldakiPaylasimlar = new Map(); // id -> paylaşma iletisi (sohbete düştüğü henüz görülmedi)
const dosyaBaglari = new Map(); // bağlantı id -> P2P dosya bağlantısı

function dosyalariPaylas(liste) {
	liste = (liste || []).filter(Boolean);
	if (!liste.length) return;
	if (!aktifKanal || !bagliyim) return durum('Dosya paylaşmak için önce sunucuya bağlan.', true);
	let adet = 0;
	for (const dosya of liste.slice(0, 20)) {
		if (!dosya.size) {
			durum(`${dosya.name || 'dosya'}: boş dosya paylaşılamaz.`, true);
			continue;
		}
		const id = rastgeleHex(24);
		const ileti = { type: 'dosya-paylas', kanal: aktifKanal, id, ad: dosya.name || 'dosya', boyut: dosya.size, tur: dosya.type || '' };
		paylasimlarim.set(id, dosya);
		yoldakiPaylasimlar.set(id, ileti);
		gonder(ileti);
		adet++;
	}
	if (liste.length > 20) durum('Bir seferde en fazla 20 dosya paylaşılır.', true);
	else if (adet) durum((adet > 1 ? `${adet} dosya paylaşıldı` : 'Dosya paylaşıldı') + '; sayfan açık kaldıkça indirilebilir.');
}

function sunulanlarGeldi(liste) {
	const yeni = new Set(liste);
	// Paylaşanı geri gelen dosyanın önizlemesi (önceden alınamadıysa) yeniden denenebilir.
	for (const id of yeni) if (!sunulanlar.has(id)) onizlemeHatalari.delete(id);
	sunulanlar = yeni;
	dosyaKartlariniGuncelle();
}

// Bu sekmenin sunduğu dosyaları bildirir: en yeniler (sunucu en çok 500'ünü kabul eder). Hepsi
// yollansaydı binlerce dosyada ileti 64 KB'ı aşar, sunucu bağlantıyı kapatır, sayfa durmadan yeniden
// bağlanırdı.
const EN_FAZLA_SUNULAN = 500;
function sunduklarimiBildir() {
	gonder({ type: 'dosya-sun', idler: [...paylasimlarim.keys()].slice(-EN_FAZLA_SUNULAN) });
}
// Sunucu yalnızca hâlâ sohbette duran ve benim paylaştığım dosyaları kabul eder; geri çevirdiklerini
// (red) bırak. Yalnızca onları: bu yanıt yoldayken paylaşılan dosya sorulanlar arasında yoktu.
// Bağlantı koptuğu için sunucuya hiç ulaşmamış paylaşım yeniden gönderilir.
function sunduklarimOnaylandi(m) {
	for (const id of m.idler) yoldakiPaylasimlar.delete(id); // sohbette (yankısı kopukken kaçmış olabilir)
	for (const id of m.red) {
		const ileti = yoldakiPaylasimlar.get(id);
		if (ileti && kanalBilgi(ileti.kanal)) gonder(ileti);
		else paylasimiBirak(id, false);
	}
	dosyaKartlariniGuncelle();
}

function paylasimiBirak(id, bildir = true) {
	yoldakiPaylasimlar.delete(id);
	if (!paylasimlarim.delete(id)) return;
	const url = yerelUrller.get(id);
	if (url) URL.revokeObjectURL(url);
	yerelUrller.delete(id);
	for (const akt of [...gonderimler]) if (akt.id === id) gonderimiIptalEt(akt);
	if (bildir) sunduklarimiBildir();
	dosyaKartlariniGuncelle(id);
}

// Sayfa yenilendikten sonra (dosya bellekten gitti) aynı dosyayı yeniden seçip sunmaya devam et.
function yenidenPaylas(id) {
	const bilgi = dosyaBilgileri.get(id);
	if (!bilgi) return;
	const girdi = el('input');
	girdi.type = 'file';
	girdi.addEventListener('change', () => {
		const dosya = girdi.files && girdi.files[0];
		if (!dosya) return;
		if (dosya.size !== bilgi.boyut) return durum(`Bu aynı dosya değil (boyut ${boyutYaz(dosya.size)}, beklenen ${boyutYaz(bilgi.boyut)}).`, true);
		paylasimlarim.set(id, dosya);
		sunduklarimiBildir();
		durum(`${bilgi.ad} yeniden paylaşılıyor.`);
		dosyaKartlariniGuncelle(id);
	});
	girdi.click();
}

function yerelUrl(id, dosya) {
	let url = yerelUrller.get(id);
	if (!url) {
		url = URL.createObjectURL(dosya);
		yerelUrller.set(id, url);
	}
	return url;
}

// --- bağlantılar: indiren taraf kurar ve teklif eder (her yönün kendi bağlantısı vardır, çakışma
// olmaz). Aynı kişiden indirilen dosyalar aynı bağlantıyı kullanır, her dosya ayrı bir veri
// kanalıdır. Boşta kalan bağlantı kapanır.

const dosyaSinyali = (ad, veri) => gonder({ type: 'dosya-sinyal', to: ad, veri });

function bagOlustur(id, ad, alici) {
	let pc;
	try {
		pc = new RTCPeerConnection(pcAyari());
	} catch (h) {
		console.warn('dosya bağlantısı kurulamadı', h);
		return null;
	}
	const bag = { id, ad, alici, pc, adaylar: [], kanallar: new Set(), aktarimlar: new Set(), kapandi: false, turn: false, sonKullanim: Date.now() };
	dosyaBaglari.set(id, bag);
	pc.onicecandidate = (e) => {
		if (e.candidate && !bag.kapandi) dosyaSinyali(ad, { tur: 'aday', bag: id, aday: e.candidate });
	};
	pc.onconnectionstatechange = () => {
		if (bag.kapandi) return;
		const d = pc.connectionState;
		if (d === 'connected') bagTuruOlc(bag);
		else if (d === 'failed' || d === 'closed') bagKapat(bag, 'Bağlantı koptu');
	};
	return bag;
}

function aliciBagi(ad) {
	for (const b of dosyaBaglari.values()) {
		if (b.alici && b.ad === ad && !b.kapandi && !['failed', 'closed', 'disconnected'].includes(b.pc.connectionState)) return b;
	}
	const bag = bagOlustur(rastgeleKimlik(16), ad, true);
	if (!bag) return null;
	// Teklif, ilk veri kanalı açıldıktan sonra (SCTP satırı teklife girsin diye) gönderilir.
	setTimeout(async () => {
		try {
			const teklif = await bag.pc.createOffer();
			if (bag.kapandi) return;
			await bag.pc.setLocalDescription(teklif);
			dosyaSinyali(ad, { tur: 'teklif', bag: bag.id, sdp: bag.pc.localDescription });
		} catch {
			bagKapat(bag, 'Bağlantı kurulamadı');
		}
	}, 0);
	return bag;
}

function bagKapat(bag, neden, karsiKapatti = false) {
	if (bag.kapandi) return;
	bag.kapandi = true;
	dosyaBaglari.delete(bag.id);
	if (!karsiKapatti && bagliyim) dosyaSinyali(bag.ad, { tur: 'kapat', bag: bag.id });
	for (const akt of [...bag.aktarimlar]) {
		if (akt.yon === 'gelen') aktarimKoptu(akt, neden || 'Bağlantı koptu');
		else gonderimBitti(akt, neden || 'bağlantı koptu');
	}
	for (const k of bag.kanallar) dene(() => k.close());
	dene(() => bag.pc.close());
}

// Bağlantı TURN üzerinden mi? (Aktarımda "yavaş olabilir" bilgisi için.)
async function bagTuruOlc(bag) {
	try {
		const rapor = await bag.pc.getStats();
		rapor.forEach((r) => {
			if (r.type === 'transport' && r.selectedCandidatePairId) {
				const c = rapor.get(r.selectedCandidatePairId);
				const y = c && rapor.get(c.localCandidateId);
				const u = c && rapor.get(c.remoteCandidateId);
				bag.turn = !!((y && y.candidateType === 'relay') || (u && u.candidateType === 'relay'));
			}
		});
	} catch {}
}

// Boşta kalan bağlantıları kapat (indiren 1, gönderen 3 dakika sonra).
setInterval(() => {
	const simdi = Date.now();
	for (const bag of [...dosyaBaglari.values()]) {
		if (bag.aktarimlar.size) {
			bag.sonKullanim = simdi;
			continue;
		}
		if (simdi - bag.sonKullanim > (bag.alici ? 60000 : 180000)) bagKapat(bag, '');
	}
}, 15000);

function dosyaSinyaliGeldi(ad, veri) {
	if (!ad || !veri || typeof veri !== 'object') return;
	const bag = typeof veri.bag === 'string' ? dosyaBaglari.get(veri.bag) : null;
	if (bag && bag.ad !== ad) return; // başkasının bağlantısına karışılamaz
	switch (veri.tur) {
		case 'teklif':
			dosyaTeklifiGeldi(ad, veri, bag);
			break;
		case 'yanit':
			if (bag && bag.alici && veri.sdp && bag.pc.signalingState === 'have-local-offer') {
				bag.pc
					.setRemoteDescription(veri.sdp)
					.then(() => adaylariEkle(bag))
					.catch(() => bagKapat(bag, 'Bağlantı kurulamadı'));
			}
			break;
		case 'aday':
			if (!bag || !veri.aday) return;
			if (bag.pc.remoteDescription) bag.pc.addIceCandidate(veri.aday).catch(() => {});
			else if (bag.adaylar.length < 100) bag.adaylar.push(veri.aday);
			break;
		case 'kapat':
			if (bag) bagKapat(bag, 'Karşı taraf bağlantıyı kapattı', true);
			break;
		case 'ulasilamadi':
			// Hedef çevrimiçi değil: o kişiyle kurulan tüm dosya bağlantıları düşer.
			for (const b of [...dosyaBaglari.values()]) if (b.ad === ad) bagKapat(b, `${ad} çevrimdışı`, true);
			break;
	}
}

async function adaylariEkle(bag) {
	for (const a of bag.adaylar.splice(0)) await bag.pc.addIceCandidate(a).catch(() => {});
}

// Gönderen taraf: biri dosyalarımdan birini istemek için bağlanıyor.
async function dosyaTeklifiGeldi(ad, veri, bag) {
	if (typeof veri.bag !== 'string' || !/^[a-z0-9]{8,40}$/.test(veri.bag) || !veri.sdp) return;
	if (bag && bag.alici) return;
	if (!paylasimlarim.size) return dosyaSinyali(ad, { tur: 'kapat', bag: veri.bag });
	if (!bag) {
		bag = bagOlustur(veri.bag, ad, false);
		if (!bag) return dosyaSinyali(ad, { tur: 'kapat', bag: veri.bag });
		bag.pc.ondatachannel = (e) => gidenKanal(bag, e.channel);
	}
	try {
		await bag.pc.setRemoteDescription(veri.sdp);
		await adaylariEkle(bag);
		const yanit = await bag.pc.createAnswer();
		await bag.pc.setLocalDescription(yanit);
		dosyaSinyali(ad, { tur: 'yanit', bag: bag.id, sdp: bag.pc.localDescription });
	} catch (h) {
		console.warn('dosya teklifi', h);
		bagKapat(bag, '');
	}
}

// --- gönderen: istenen dosyayı parça parça gönder

function gidenKanal(bag, kanal) {
	kanal.binaryType = 'arraybuffer';
	bag.kanallar.add(kanal);
	bag.sonKullanim = Date.now();
	let akt = null;
	kanal.onmessage = (e) => {
		if (typeof e.data !== 'string') return;
		let m;
		try {
			m = JSON.parse(e.data);
		} catch {
			return;
		}
		if (m.istek != null && !akt) {
			const id = String(m.istek);
			const dosya = paylasimlarim.get(id);
			if (!dosya) {
				kanalaYaz(kanal, { hata: 'yok' });
				setTimeout(() => kanal.close(), 300);
				return;
			}
			const baslangic = Math.max(0, Math.min(dosya.size, Math.floor(Number(m.baslangic) || 0)));
			const bilgi = dosyaBilgileri.get(id);
			akt = { yon: 'giden', id, ad: (bilgi && bilgi.ad) || dosya.name, dosya, kisi: bag.ad, kanal, bag, gonderilen: baslangic, onaylanan: baslangic, boyut: dosya.size, bitti: false, uyandir: null };
			hizBaslat(akt, baslangic);
			gonderimler.add(akt);
			bag.aktarimlar.add(akt);
			aktarimlariCiz();
			kapanisUyarisi();
			gonderimDongusu(akt);
		} else if (m.onay != null && akt) {
			akt.onaylanan = Math.max(akt.onaylanan, Number(m.onay) || 0);
			if (akt.uyandir) akt.uyandir();
			ilerlemeGuncelle(akt, Math.max(akt.ilerleme || 0, akt.onaylanan));
			if (akt.onaylanan >= akt.boyut) gonderimBitti(akt, '');
		}
	};
	kanal.onclose = () => {
		bag.kanallar.delete(kanal);
		if (akt && !akt.bitti) gonderimBitti(akt, akt.onaylanan >= akt.boyut ? '' : 'yarıda kaldı');
	};
}

function kanalaYaz(kanal, nesne) {
	dene(() => kanal.readyState === 'open' && kanal.send(JSON.stringify(nesne)));
}

async function gonderimDongusu(akt) {
	const { kanal, dosya } = akt;
	const sctp = akt.bag.pc.sctp;
	const parcaBoyu = Math.max(16 * 1024, Math.min(PARCA, (sctp && sctp.maxMessageSize) || PARCA));
	kanal.bufferedAmountLowThreshold = TAMPON_UST / 4;
	const bekle = () =>
		new Promise((coz) => {
			const zaman = setTimeout(() => akt.uyandir && akt.uyandir(), 1000);
			akt.uyandir = () => {
				clearTimeout(zaman);
				akt.uyandir = null;
				coz();
			};
			kanal.onbufferedamountlow = () => akt.uyandir && akt.uyandir();
		});
	try {
		kanalaYaz(kanal, { tamam: true, boyut: dosya.size });
		while (akt.gonderilen < dosya.size) {
			if (akt.bitti || kanal.readyState !== 'open') return;
			// Tampon doluysa ya da alan diske yazmakta geride kaldıysa bekle.
			if (kanal.bufferedAmount > TAMPON_UST || akt.gonderilen - akt.onaylanan > PENCERE) {
				await bekle();
				continue;
			}
			const son = Math.min(dosya.size, akt.gonderilen + OKUMA);
			const blok = await dosya.slice(akt.gonderilen, son).arrayBuffer();
			if (akt.bitti || kanal.readyState !== 'open') return;
			for (let i = 0; i < blok.byteLength; i += parcaBoyu) kanal.send(blok.slice(i, Math.min(blok.byteLength, i + parcaBoyu)));
			akt.gonderilen = son;
			// Görünen ilerleme: ağa çıkan (tampondaki hariç); bitiş alanın onayıyla belli olur.
			ilerlemeGuncelle(akt, Math.max(akt.onaylanan, akt.gonderilen - kanal.bufferedAmount));
		}
		kanalaYaz(kanal, { bitti: true });
	} catch (h) {
		console.warn('dosya gönderilemedi', h);
		kanalaYaz(kanal, { hata: 'okunamadi' });
		gonderimBitti(akt, 'dosya okunamadı');
		setTimeout(() => kanal.close(), 300);
	}
}

function gonderimBitti(akt, hata) {
	if (akt.bitti) return;
	akt.bitti = true;
	akt.hata = hata;
	gonderimler.delete(akt);
	akt.bag.aktarimlar.delete(akt);
	akt.bag.sonKullanim = Date.now();
	if (akt.uyandir) akt.uyandir();
	if (!hata) durum(`${akt.ad} → ${akt.kisi} gönderildi.`);
	aktarimlariCiz();
	kapanisUyarisi();
}

function gonderimiIptalEt(akt) {
	kanalaYaz(akt.kanal, { hata: 'iptal' });
	gonderimBitti(akt, 'iptal edildi');
	setTimeout(() => dene(() => akt.kanal.close()), 300);
}

// --- indiren: yazıcı (dosyanın gideceği yer) seç, kanal aç, gelen parçaları sırayla yaz

const opfsVar = () =>
	!!(navigator.storage && typeof navigator.storage.getDirectory === 'function' && typeof FileSystemFileHandle !== 'undefined' && 'createWritable' in FileSystemFileHandle.prototype);

// Yazıcı: (1) Chrome/Edge masaüstü, büyük dosya: "Farklı kaydet" ile seçilen dosyaya doğrudan
// (sınırsız); (2) diğer tarayıcılar, büyük dosya: tarayıcının dosya alanı (OPFS), bitince
// İndirilenler'e kaydedilir; (3) küçük dosyalar ve önizlemeler: bellek. Deneme için localStorage
// 'dosya-yazici' = 'bellek' | 'opfs'.
async function yaziciAc(akt) {
	const zorla = depoOku('dosya-yazici', '');
	const buyuk = akt.bilgi.boyut > BELLEK_SINIRI;
	if (!zorla && buyuk && !akt.onizleme && typeof window.showSaveFilePicker === 'function') {
		let tutamac = null;
		try {
			tutamac = await window.showSaveFilePicker({ suggestedName: akt.bilgi.ad });
		} catch (h) {
			if (h && h.name === 'AbortError') throw h; // kullanıcı vazgeçti
		}
		if (tutamac) {
			const yazilabilir = await tutamac.createWritable();
			return {
				tur: 'disk',
				yaz: (p) => yazilabilir.write(p),
				bitir: async () => {
					await yazilabilir.close();
					try {
						return await tutamac.getFile();
					} catch {
						return null;
					}
				},
				iptal: () => yazilabilir.abort(),
			};
		}
	}
	if (zorla !== 'bellek' && (zorla === 'opfs' || (buyuk && !akt.onizleme)) && opfsVar()) {
		try {
			return await opfsYazici(akt);
		} catch (h) {
			console.warn('tarayıcının dosya alanı kullanılamadı', h);
		}
	}
	if (buyuk && !akt.onizleme) durum('Bu tarayıcı dosyayı diske akıtamıyor; bellekte toplanacak (çok büyük dosyada Chrome/Edge kullan).', true);
	return bellekYazici(akt);
}

async function opfsYazici(akt) {
	try {
		const t = await navigator.storage.estimate();
		if (t && t.quota && t.quota - (t.usage || 0) < akt.bilgi.boyut + 64 * 1024 * 1024) throw new Error('tarayıcının dosya alanında yer yok');
	} catch (h) {
		if (/yer yok/.test(String(h && h.message))) throw h;
	}
	const kok = await navigator.storage.getDirectory();
	const klasor = await kok.getDirectoryHandle('indirilenler', { create: true });
	const ad = akt.bilgi.id + '-' + rastgeleKimlik(6);
	const tutamac = await klasor.getFileHandle(ad, { create: true });
	const yazilabilir = await tutamac.createWritable();
	return {
		tur: 'opfs',
		yaz: (p) => yazilabilir.write(p),
		bitir: async () => {
			await yazilabilir.close();
			return tutamac.getFile();
		},
		iptal: async () => {
			try {
				await yazilabilir.abort();
			} catch {}
			try {
				await klasor.removeEntry(ad);
			} catch {}
		},
	};
}

function bellekYazici(akt) {
	let parcalar = [];
	let bekleyen = [];
	let bekleyenBoyut = 0;
	return {
		tur: 'bellek',
		yaz: (p) => {
			bekleyen.push(p);
			bekleyenBoyut += p.byteLength;
			// Küçük parçaları ara ara birleştir (çok sayıda ArrayBuffer belleği şişirmesin).
			if (bekleyenBoyut >= BELLEK_BIRLESTIR) {
				parcalar.push(new Blob(bekleyen));
				bekleyen = [];
				bekleyenBoyut = 0;
			}
		},
		bitir: () => {
			if (bekleyen.length) parcalar.push(new Blob(bekleyen));
			return new Blob(parcalar, { type: akt.bilgi.tur || '' });
		},
		iptal: async () => {
			parcalar = [];
			bekleyen = [];
		},
	};
}

// Önceki oturumlardan tarayıcının dosya alanında kalan geçici indirmeleri sil.
async function eskiIndirmeleriSil() {
	if (!opfsVar()) return;
	try {
		const kok = await navigator.storage.getDirectory();
		await kok.removeEntry('indirilenler', { recursive: true });
	} catch {}
}

async function dosyaIndir(id, { onizleme = false } = {}) {
	const bilgi = dosyaBilgileri.get(id);
	if (!bilgi) return;
	const suren = indirmeler.get(id);
	if (suren) {
		// Önizlemesi alınmakta olan dosyaya "İndir" basıldı: aynı aktarım indirmeye dönüşür.
		if (!onizleme && suren.onizleme) {
			suren.onizleme = false;
			dosyaKartlariniGuncelle(id);
			aktarimlariCiz();
			kapanisUyarisi();
		}
		return;
	}
	if (!bagliyim) return onizleme || durum('Sunucuya bağlı değilsin.', true);
	if (!sunulanlar.has(id)) {
		if (!onizleme) durum(`${bilgi.sahip} şu an bu dosyayı sunmuyor (sayfası kapalı).`, true);
		return;
	}
	const akt = { yon: 'gelen', id, bilgi, ad: bilgi.ad, kisi: bilgi.sahip, boyut: bilgi.boyut, onizleme, alinan: 0, yazilan: 0, onaylanan: 0, deneme: 0, bekleme: 0, sonKopma: 0, durum: 'baglaniyor', bitti: false, yazici: null, yazma: Promise.resolve(), kanal: null, bag: null };
	indirmeler.set(id, akt);
	hizBaslat(akt, 0);
	// "Farklı kaydet" penceresi tıklamanın içinde açılmalı: önce yazıcı, sonra bağlantı.
	const yaziciSozu = yaziciAc(akt);
	dosyaKartlariniGuncelle(id);
	aktarimlariCiz();
	try {
		akt.yazici = await yaziciSozu;
	} catch (h) {
		indirmeler.delete(id);
		if (!(h && h.name === 'AbortError')) durum('Dosya kaydedilemiyor: ' + hataYazi(h), true);
		dosyaKartlariniGuncelle(id);
		aktarimlariCiz();
		return;
	}
	if (akt.bitti) {
		akt.yazici.iptal().catch(() => {});
		return;
	}
	kapanisUyarisi();
	indirmeKanaliAc(akt);
}

function indirmeKanaliAc(akt) {
	const bag = aliciBagi(akt.kisi);
	if (!bag) return indirmeBitti(akt, 'Bağlantı kurulamadı.');
	let kanal;
	try {
		kanal = bag.pc.createDataChannel('dosya', { ordered: true });
	} catch {
		return indirmeBitti(akt, 'Bağlantı kurulamadı.');
	}
	akt.bag = bag;
	akt.kanal = kanal;
	akt.durum = 'baglaniyor';
	bag.aktarimlar.add(akt);
	bag.kanallar.add(kanal);
	bag.sonKullanim = Date.now();
	kanal.binaryType = 'arraybuffer';
	kanal.onopen = () => kanalaYaz(kanal, { istek: akt.id, baslangic: akt.alinan });
	kanal.onmessage = (e) => indirmeMesaji(akt, kanal, e.data);
	kanal.onclose = () => {
		bag.kanallar.delete(kanal);
		if (akt.kanal === kanal) aktarimKoptu(akt, 'Bağlantı koptu');
	};
	// Kanal açılmazsa ya da açılır da paylaşan yanıt vermezse (sayfası donmuş) sonsuza dek beklenmez.
	clearTimeout(akt.acilisZamani);
	akt.acilisZamani = setTimeout(() => {
		if (akt.kanal !== kanal || akt.durum !== 'baglaniyor') return;
		// Bağlantı hiç kurulamadıysa takılı kalmıştır: kapat, yeniden denemede yenisi kurulur.
		if (bag.pc.connectionState !== 'connected') bagKapat(bag, `${akt.kisi} ile bağlantı kurulamadı`);
		else aktarimKoptu(akt, `${akt.kisi} yanıt vermedi`);
	}, 25000);
	ilerlemeGuncelle(akt, akt.alinan, true);
}

function indirmeMesaji(akt, kanal, veri) {
	if (akt.kanal !== kanal || akt.bitti) return;
	if (typeof veri === 'string') {
		let m;
		try {
			m = JSON.parse(veri);
		} catch {
			return;
		}
		if (m.hata) {
			const neden = m.hata === 'yok' ? `${akt.kisi} artık bu dosyayı sunmuyor.` : m.hata === 'iptal' ? `${akt.kisi} gönderimi durdurdu.` : 'Paylaşan dosyayı okuyamadı.';
			return indirmeBitti(akt, neden);
		}
		if (m.tamam) {
			if (Number(m.boyut) !== akt.boyut) return indirmeBitti(akt, 'Dosya değişmiş (boyutu farklı).');
			akt.durum = 'aliniyor';
			ilerlemeGuncelle(akt, akt.alinan, true);
		} else if (m.bitti) {
			akt.sonGeldi = true;
			akt.yazma.then(() => indirmeyiTamamla(akt));
		}
		return;
	}
	const parca = veri;
	if (!parca || typeof parca.byteLength !== 'number') return;
	if (akt.alinan + parca.byteLength > akt.boyut) return indirmeBitti(akt, 'Beklenenden fazla veri geldi.');
	akt.alinan += parca.byteLength;
	akt.yazma = akt.yazma
		.then(async () => {
			if (akt.bitti) return;
			await akt.yazici.yaz(parca);
			akt.yazilan += parca.byteLength;
			if (akt.yazilan - akt.onaylanan >= ONAY_ARALIGI || akt.yazilan === akt.boyut) {
				akt.onaylanan = akt.yazilan;
				if (akt.kanal) kanalaYaz(akt.kanal, { onay: akt.yazilan });
			}
		})
		.catch((h) => indirmeBitti(akt, 'Diske yazılamadı: ' + hataYazi(h)));
	ilerlemeGuncelle(akt, akt.alinan);
}

// Kanal ya da bağlantı koptu: paylaşan hâlâ sunuyorsa kaldığı yerden yeniden iste.
function aktarimKoptu(akt, neden) {
	if (akt.bitti) return;
	clearTimeout(akt.acilisZamani);
	const kanal = akt.kanal;
	akt.kanal = null;
	if (kanal) dene(() => kanal.close());
	if (akt.bag) akt.bag.aktarimlar.delete(akt);
	akt.bag = null;
	if (akt.sonGeldi) return; // son parça geldi, yazılıp kapanıyor
	// Arada veri geldiyse art arda kopma sayılmaz: uzun bir indirme birkaç kopmada bırakılmasın.
	if (akt.alinan > akt.sonKopma) Object.assign(akt, { sonKopma: akt.alinan, deneme: 0, bekleme: 0 });
	if (akt.onizleme || ++akt.deneme > 6) return indirmeBitti(akt, neden);
	akt.durum = 'bekliyor';
	akt.sonHata = neden;
	ilerlemeGuncelle(akt, akt.alinan, true);
	clearTimeout(akt.yenidenZaman);
	akt.yenidenZaman = setTimeout(() => yenidenIste(akt), Math.min(10000, 1000 * akt.deneme));
}

function yenidenIste(akt) {
	if (akt.bitti) return;
	if (!bagliyim || !sunulanlar.has(akt.id)) {
		// Paylaşan (ya da biz) sunucuya dönene kadar bekle (en fazla ~2 dakika).
		if (++akt.bekleme > 40) return indirmeBitti(akt, `${akt.kisi} geri gelmedi; aktarım durdu.`);
		akt.yenidenZaman = setTimeout(() => yenidenIste(akt), 3000);
		return;
	}
	indirmeKanaliAc(akt);
}

async function indirmeyiTamamla(akt) {
	if (akt.bitti) return;
	if (akt.yazilan !== akt.boyut) return indirmeBitti(akt, 'Dosya eksik geldi.');
	let dosya;
	try {
		dosya = await akt.yazici.bitir();
	} catch {
		return indirmeBitti(akt, 'Dosya kaydedilemedi.');
	}
	if (akt.bitti) return; // son parça yazılırken iptal edildi
	akt.bitti = true;
	clearTimeout(akt.acilisZamani);
	clearTimeout(akt.yenidenZaman);
	if (akt.kanal) {
		const k = akt.kanal;
		akt.kanal = null;
		setTimeout(() => k.close(), 200); // son onay gitsin
	}
	if (akt.bag) akt.bag.aktarimlar.delete(akt);
	indirmeler.delete(akt.id);
	// Önizleme/kaydetme için türü doğru bir Blob (veriyi kopyalamaz, aynı dosyayı gösterir).
	const blob = dosya ? (dosya.type === (akt.bilgi.tur || '') ? dosya : new Blob([dosya], { type: akt.bilgi.tur || '' })) : null;
	alinanlar.set(akt.id, { dosya: blob, url: blob ? URL.createObjectURL(blob) : '', disk: akt.yazici.tur === 'disk', onizleme: akt.onizleme });
	if (!akt.onizleme) {
		if (akt.yazici.tur !== 'disk') dosyayiKaydet(akt.id);
		durum(`${akt.ad} indirildi${akt.yazici.tur === 'disk' ? ' ve kaydedildi' : ''}.`);
	}
	dosyaKartlariniGuncelle(akt.id);
	aktarimlariCiz();
	kapanisUyarisi();
}

function indirmeBitti(akt, hata) {
	if (akt.bitti) return;
	akt.bitti = true;
	clearTimeout(akt.acilisZamani);
	clearTimeout(akt.yenidenZaman);
	if (akt.kanal) dene(() => akt.kanal.close());
	akt.kanal = null;
	if (akt.bag) akt.bag.aktarimlar.delete(akt);
	if (akt.yazici) akt.yazici.iptal().catch(() => {});
	indirmeler.delete(akt.id);
	if (akt.onizleme) onizlemeHatalari.add(akt.id);
	else if (hata) durum(`${akt.ad}: ${hata}`, true);
	dosyaKartlariniGuncelle(akt.id);
	aktarimlariCiz();
	kapanisUyarisi();
}

function dosyayiKaydet(id) {
	const a = alinanlar.get(id);
	const bilgi = dosyaBilgileri.get(id);
	if (!a || !a.url || !bilgi) return;
	const bag = el('a');
	bag.href = a.url;
	bag.download = bilgi.ad;
	bag.rel = 'noopener';
	document.body.append(bag);
	bag.click();
	bag.remove();
}

// Küçük resimler kendiliğinden (en fazla ikisi aynı anda) alınıp sohbette gösterilir.
const onizlemeKuyrugu = [];
let onizlemeSuruyor = 0;
function onizlemeIste(id) {
	if (onizlemeKuyrugu.includes(id) || indirmeler.has(id) || alinanlar.has(id)) return;
	onizlemeKuyrugu.push(id);
	setTimeout(onizlemeSirasi, 0);
}
function onizlemeSirasi() {
	while (onizlemeSuruyor < 2 && onizlemeKuyrugu.length) {
		const id = onizlemeKuyrugu.shift();
		if (indirmeler.has(id) || alinanlar.has(id) || !sunulanlar.has(id)) continue;
		onizlemeSuruyor++;
		dosyaIndir(id, { onizleme: true }).finally(() => {
			const bekle = () => {
				if (indirmeler.has(id)) return setTimeout(bekle, 300);
				onizlemeSuruyor--;
				onizlemeSirasi();
			};
			bekle();
		});
	}
}

// --- ilerleme, hız, aktarım paneli

function hizBaslat(akt, bayt) {
	akt.hizOlcum = { zaman: Date.now(), bayt };
	akt.hiz = 0;
	akt.ilerleme = bayt;
}

function ilerlemeGuncelle(akt, bayt, hemen = false) {
	akt.ilerleme = bayt;
	const simdi = Date.now();
	const o = akt.hizOlcum;
	if (o && simdi - o.zaman >= 1000) {
		const anlik = ((bayt - o.bayt) * 1000) / (simdi - o.zaman);
		akt.hiz = akt.hiz ? akt.hiz * 0.6 + anlik * 0.4 : anlik;
		akt.hizOlcum = { zaman: simdi, bayt };
	}
	if (!hemen && simdi - (akt.cizimZamani || 0) < 250) return;
	akt.cizimZamani = simdi;
	if (akt.yon === 'gelen') kartIlerlemesi(akt);
	aktarimSatiriGuncelle(akt);
}

function aktarimMetni(akt) {
	const yuzde = akt.boyut ? Math.floor((akt.ilerleme / akt.boyut) * 100) : 0;
	if (akt.durum === 'baglaniyor' && akt.yon === 'gelen') return akt.alinan ? `%${yuzde} · yeniden bağlanıyor…` : 'bağlanıyor…';
	if (akt.durum === 'bekliyor') return `%${yuzde} · ${akt.sonHata || 'koptu'}; bekleniyor…`;
	const parcalar = [`%${yuzde}`, `${boyutYaz(akt.ilerleme)} / ${boyutYaz(akt.boyut)}`];
	if (akt.hiz > 0) {
		parcalar.push(boyutYaz(akt.hiz) + '/sn');
		const kalan = (akt.boyut - akt.ilerleme) / akt.hiz;
		if (kalan > 5) parcalar.push(`~${sureYaz(kalan)} kaldı`);
	}
	const bag = akt.bag;
	if (bag && bag.turn) parcalar.push('TURN');
	return parcalar.join(' · ');
}

const ilerlemeGenisligi = (akt) => (akt.boyut ? Math.min(100, (akt.ilerleme / akt.boyut) * 100) : 0).toFixed(1) + '%';
const aktarimSatirlari = new Map(); // aktarım -> satır öğeleri
function aktarimlariCiz() {
	const kap = $('aktarimlar');
	const liste = [...indirmeler.values()].filter((a) => !a.onizleme).concat([...gonderimler]);
	for (const [akt, s] of aktarimSatirlari) {
		if (!liste.includes(akt)) {
			s.kok.remove();
			aktarimSatirlari.delete(akt);
		}
	}
	for (const akt of liste) {
		if (aktarimSatirlari.has(akt)) continue;
		const kok = el('div', 'aktarim ' + akt.yon);
		const isaret = el('span', 'aktarim-isaret');
		isaret.append(ikon(akt.yon === 'gelen' ? 'indir' : 'yukari'));
		const bilgi = el('div', 'aktarim-bilgi');
		const ust = el('div', 'aktarim-ust');
		ust.append(el('b', null, akt.ad), el('span', 'aktarim-kisi', akt.yon === 'gelen' ? `← ${akt.kisi}` : `→ ${akt.kisi}`));
		const metin = el('small', 'aktarim-metin');
		const cubuk = el('div', 'ilerleme');
		const dolgu = el('div');
		cubuk.append(dolgu);
		bilgi.append(ust, cubuk, metin);
		const iptal = dugme('aktarim-iptal', null, () => (akt.yon === 'gelen' ? indirmeBitti(akt, '') : gonderimiIptalEt(akt)), 'Aktarımı durdur');
		iptal.setAttribute('aria-label', akt.ad + ' aktarımını durdur');
		iptal.append(ikon('x'));
		kok.append(isaret, bilgi, iptal);
		kap.append(kok);
		aktarimSatirlari.set(akt, { kok, metin, dolgu });
	}
	kap.hidden = !liste.length;
	for (const akt of liste) aktarimSatiriGuncelle(akt);
}
function aktarimSatiriGuncelle(akt) {
	const s = aktarimSatirlari.get(akt);
	if (!s) return;
	s.metin.textContent = aktarimMetni(akt);
	s.dolgu.style.width = ilerlemeGenisligi(akt);
}

// Gönderim ya da indirme sürerken sayfa kapatılmak istenirse uyar.
let kapanisDinleyici = null;
function kapanisUyarisi() {
	const suruyor = gonderimler.size > 0 || [...indirmeler.values()].some((a) => !a.onizleme);
	if (suruyor && !kapanisDinleyici) {
		kapanisDinleyici = (e) => {
			e.preventDefault();
			e.returnValue = '';
		};
		window.addEventListener('beforeunload', kapanisDinleyici);
	} else if (!suruyor && kapanisDinleyici) {
		window.removeEventListener('beforeunload', kapanisDinleyici);
		kapanisDinleyici = null;
	}
}

// --- sohbetteki P2P dosya kartı

function p2pDosyaElemani(dosya, sahip) {
	dosyaBilgileri.set(dosya.id, { id: dosya.id, ad: dosya.ad || 'dosya', boyut: Number(dosya.boyut) || 0, tur: dosya.tur || '', sahip });
	const kap = el('div', 'p2p-dosya');
	kap.dataset.dosya = dosya.id;
	p2pDosyaCiz(kap);
	return kap;
}

// id verilirse yalnızca o dosyanın kartları, verilmezse tüm P2P kartlar yeniden çizilir (durumu
// değişmeyen kart dokunulmadan kalır: önizleme titremesin).
function dosyaKartlariniGuncelle(id) {
	for (const kap of $('mesajlar').querySelectorAll(id ? `.p2p-dosya[data-dosya="${id}"]` : '.p2p-dosya')) p2pDosyaCiz(kap);
}

function p2pDosyaCiz(kap) {
	const id = kap.dataset.dosya;
	const b = dosyaBilgileri.get(id);
	if (!b) return;
	const benim = b.sahip === benimAdim;
	const yerel = benim ? paylasimlarim.get(id) : null;
	const alinan = alinanlar.get(id);
	const akt = indirmeler.get(id);
	const sunuluyor = sunulanlar.has(id);
	const uz = dosyaUzanti(b.ad);
	const resim = ONIZLEME.includes(uz);
	const medya = resim || SES_TURLERI.includes(uz) || VIDEO_TURLERI.includes(uz);
	let url = alinan && alinan.url ? alinan.url : '';
	if (!url && yerel && medya) url = yerelUrl(id, yerel);
	if (!url && resim && !benim && sunuluyor && !akt && b.boyut <= ONIZLEME_SINIRI && !onizlemeHatalari.has(id)) onizlemeIste(id);
	const gorunenAkt = akt && !akt.onizleme ? akt : null;
	const anahtar = [benim ? 1 : 0, yerel ? 1 : 0, url ? 1 : 0, alinan ? 1 : 0, gorunenAkt ? 1 : 0, akt && akt.onizleme ? 1 : 0, sunuluyor ? 1 : 0].join('');
	if (kap.dataset.anahtar === anahtar) {
		// Kart aynı ama bağlantı gitti ya da geldi: düğme ona uyar.
		const indir = kap.querySelector('.dosya-indir');
		if (indir) indir.disabled = !sunuluyor || !bagliyim;
		return;
	}
	kap.dataset.anahtar = anahtar;
	kap.replaceChildren();

	if (url) {
		if (resim) {
			const a = el('a');
			a.href = url;
			a.target = '_blank';
			a.rel = 'noopener';
			const img = el('img', 'onizleme');
			img.src = url;
			img.alt = b.ad;
			img.addEventListener('load', () => {
				if (dibeYapisik) dibeKaydir();
			});
			a.addEventListener('click', (e) => {
				if (e.ctrlKey || e.metaKey || e.shiftKey || e.button === 1) return;
				e.preventDefault();
				buyutecAc(url, b.ad);
			});
			a.append(img);
			kap.append(a);
		} else if (SES_TURLERI.includes(uz)) {
			const a = el('audio', 'onizleme');
			a.controls = true;
			a.preload = 'metadata';
			a.src = url;
			kap.append(a);
		} else if (VIDEO_TURLERI.includes(uz)) {
			const v = el('video', 'onizleme');
			v.controls = true;
			v.preload = 'metadata';
			v.playsInline = true;
			v.src = url;
			kap.append(v);
		}
	} else if (resim && akt && akt.onizleme) {
		kap.append(el('div', 'onizleme-bekle', 'Önizleme alınıyor…'));
	}

	const kart = el('div', 'dosya-kart p2p');
	const sol = el('span', 'dosya-ikon');
	sol.append(ikon('dosya'));
	const bilgi = el('span', 'dosya-bilgi');
	bilgi.append(el('b', null, b.ad));
	const alt = el('small', 'dosya-durum');
	const dugmeler = el('span', 'dosya-dugmeler');
	const ekle = (metin, fn, sinif = '') => dugmeler.appendChild(dugme('dosya-dugme' + (sinif ? ' ' + sinif : ''), metin, fn));
	const nokta = (acik) => el('span', 'dosya-nokta' + (acik ? ' acik' : ''));
	if (gorunenAkt) {
		alt.append(document.createTextNode(boyutYaz(b.boyut) + ' · '), el('span', 'dosya-ilerleme-metin', aktarimMetni(gorunenAkt)));
		const cubuk = el('div', 'ilerleme');
		cubuk.append(el('div'));
		bilgi.append(alt, cubuk);
		ekle('İptal', () => indirmeBitti(gorunenAkt, ''), 'ikincil');
	} else if (benim) {
		alt.append(nokta(!!yerel), document.createTextNode(boyutYaz(b.boyut) + (yerel ? ' · senin paylaşımın; sayfan açıkken indirilebilir' : ' · bu sekmede artık sunulmuyor')));
		bilgi.append(alt);
		if (yerel) ekle('Paylaşımı durdur', () => paylasimiBirak(id), 'ikincil');
		else ekle('Yeniden paylaş', () => yenidenPaylas(id));
	} else if (alinan) {
		alt.append(document.createTextNode(boyutYaz(b.boyut) + (alinan.disk ? ' · indirildi, kaydedildi' : alinan.onizleme ? ' · paylaşandan doğrudan alındı' : ' · indirildi')));
		bilgi.append(alt);
		if (alinan.url && !alinan.disk) ekle('Kaydet', () => dosyayiKaydet(id));
	} else {
		alt.append(nokta(sunuluyor), document.createTextNode(boyutYaz(b.boyut) + (sunuluyor ? ` · ${b.sahip} çevrimiçi, doğrudan alınır` : ` · ${b.sahip} şu an sunmuyor`)));
		bilgi.append(alt);
		const d = ekle('İndir', () => dosyaIndir(id), 'dosya-indir');
		d.disabled = !sunuluyor || !bagliyim;
		if (!sunuluyor) d.title = 'Paylaşan sayfasını açınca indirilebilir';
	}
	kart.append(sol, bilgi, dugmeler);
	kap.append(kart);
	if (gorunenAkt) kartIlerlemesi(gorunenAkt);
}

function kartIlerlemesi(akt) {
	if (akt.onizleme) return;
	for (const kap of $('mesajlar').querySelectorAll(`.p2p-dosya[data-dosya="${akt.id}"]`)) {
		const metin = kap.querySelector('.dosya-ilerleme-metin');
		if (metin) metin.textContent = aktarimMetni(akt);
		const dolgu = kap.querySelector('.ilerleme > div');
		if (dolgu) dolgu.style.width = ilerlemeGenisligi(akt);
	}
}

// --- resim büyüteci
// Resim ekrana sığdırılarak açılır. Ekrandan büyükse resme dokunmak/tıklamak (ya da büyüteç
// düğmesi) tam genişliğe geçirir; uzun resim aşağı kaydırılarak gezilir. Sığdırılınca incecik bir
// şerit kalacak uzun resimler (uzun ekran görüntüsü, dikey panorama) doğrudan tam genişlikte
// açılır. Boşluğa dokunmak, ✕, Esc ya da telefonda geri tuşu kapatır.
let buyutecTam = null; // null: karar resim yüklenince verilir
// Geçmişe bu sayfada eklenen büyüteç girdisi (yalnızca kendi eklediğimiz geri alınır: büyüteç açıkken
// sayfa yenilenmişse eski girdiye "geri" gitmek sayfayı baştan yüklerdi).
let buyutecGecmisi = false;
if (history.state && history.state.buyutec) dene(() => history.replaceState(null, ''));

function buyutecDuzenle(ilk) {
	const r = $('buyutec-resim');
	const kap = $('buyutec-kaydir');
	if (!r.naturalWidth || !r.naturalHeight) return;
	const stil = getComputedStyle(kap);
	const dolgu = (a, b) => (parseFloat(stil[a]) || 0) + (parseFloat(stil[b]) || 0);
	const genis = Math.max(1, kap.clientWidth - dolgu('paddingLeft', 'paddingRight'));
	const yuksek = Math.max(1, kap.clientHeight - dolgu('paddingTop', 'paddingBottom'));
	const sigdir = Math.min(1, genis / r.naturalWidth, yuksek / r.naturalHeight);
	const tam = Math.min(1, genis / r.naturalWidth);
	const buyuyebilir = tam > sigdir * 1.15;
	// Sığdırınca 280 px'ten ve tam genişliğin yarısından dar kalan uzun resim: tam genişlikte aç.
	if (ilk) buyutecTam = buyuyebilir && r.naturalWidth * sigdir < Math.min(280, r.naturalWidth * tam * 0.5);
	if (!buyuyebilir) buyutecTam = false;
	$('buyutec').classList.toggle('buyuyebilir', buyuyebilir);
	$('buyutec').classList.toggle('tam', !!buyutecTam);
	$('buyutec-boy').hidden = !buyuyebilir;
	ikonKoy($('buyutec-boy'), buyutecTam ? 'kucult' : 'buyut');
	$('buyutec-boy').setAttribute('aria-label', buyutecTam ? 'Ekrana sığdır' : 'Tam boy göster');
}

function buyutecAc(url, ad) {
	const r = $('buyutec-resim');
	buyutecTam = null;
	$('buyutec').classList.remove('tam', 'buyuyebilir');
	$('buyutec-boy').hidden = true;
	r.alt = ad || '';
	r.src = url;
	$('buyutec-ac').href = url;
	$('buyutec').hidden = false;
	$('buyutec-kaydir').scrollTop = 0;
	if (r.complete && r.naturalWidth) buyutecDuzenle(true);
	dene(() => $('buyutec-kapat').focus({ preventScroll: true }));
	// Telefonda geri tuşu siteden çıkmasın, büyüteci kapatsın.
	if (!buyutecGecmisi)
		dene(() => {
			history.pushState({ buyutec: true }, '');
			buyutecGecmisi = true;
		});
}
$('buyutec-resim').addEventListener('load', () => {
	if (!$('buyutec').hidden && buyutecTam === null) buyutecDuzenle(true);
});

function buyutecKapat(gecmistenGeldi = false) {
	if ($('buyutec').hidden) return;
	$('buyutec').hidden = true;
	$('buyutec-resim').removeAttribute('src');
	$('buyutec-ac').removeAttribute('href');
	buyutecTam = null;
	if ($('buyutec').contains(document.activeElement)) document.activeElement.blur();
	if (gecmistenGeldi || !buyutecGecmisi) return;
	buyutecGecmisi = false;
	dene(() => history.back());
}
window.addEventListener('popstate', () => {
	buyutecGecmisi = false;
	buyutecKapat(true);
});

// Sığdır ↔ tam genişlik. Tıklanan nokta tam genişlikte de parmağın/imlecin altında kalır.
function buyutecBoyDegistir(olay) {
	if (!$('buyutec').classList.contains('buyuyebilir')) return false;
	const r = $('buyutec-resim');
	const kap = $('buyutec-kaydir');
	const once = r.getBoundingClientRect();
	const oran = olay && once.height ? Math.min(1, Math.max(0, (olay.clientY - once.top) / once.height)) : 0;
	buyutecTam = !buyutecTam;
	buyutecDuzenle(false);
	if (!buyutecTam || !olay) {
		kap.scrollTop = 0;
		return true;
	}
	const sonra = r.getBoundingClientRect();
	const kapUst = kap.getBoundingClientRect().top;
	kap.scrollTop = Math.max(0, kap.scrollTop + sonra.top - kapUst + oran * sonra.height - (olay.clientY - kapUst));
	return true;
}
$('buyutec-kaydir').addEventListener('click', (e) => {
	const kap = $('buyutec-kaydir');
	// Kaydırma çubuğuna tıklamak kapatmasın.
	if (e.target === kap && (e.offsetX >= kap.clientWidth || e.offsetY >= kap.clientHeight)) return;
	if (e.target === $('buyutec-resim') && buyutecBoyDegistir(e)) return;
	buyutecKapat();
});
$('buyutec-boy').addEventListener('click', () => buyutecBoyDegistir(null));
$('buyutec-kapat').addEventListener('click', () => buyutecKapat());
window.addEventListener('resize', () => {
	if (!$('buyutec').hidden) buyutecDuzenle(false);
});
