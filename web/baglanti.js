// Sunucu bağlantısı, giriş ve gruplar.
'use strict';

// ---------------------------------------------------------------- sunucu bağlantısı

// Bağlanmaya tanınan süre: soketin açılıp sunucunun ilk sözünü (hazir, bekleniyor, giris-red) söylemesi.
// Ağ değişirken ya da giriş sayfalı Wi-Fi'da istek yanıtsız kalabilir; tarayıcı bunu dakikalar sonra
// (Chrome ~4 dk) hata sayar, o süre boyunca "bağlanılıyor…" yazısında takılı kalınırdı.
const BAGLANMA_SURESI = 15000;
let baglanmaZamanlayici = null;
function baglanmayiBekle(sok) {
	const baslangic = Date.now();
	clearTimeout(baglanmaZamanlayici);
	baglanmaZamanlayici = setTimeout(() => {
		if (ws !== sok) return;
		// Sayfa dondurulmuştu: geç çalışan denetim karar vermez, yeniden ölçer.
		if (Date.now() - baslangic > BAGLANMA_SURESI + 3000) return baglanmayiBekle(sok);
		soketBirak(sok);
		baglantiKoptu();
	}, BAGLANMA_SURESI);
}

function soketBirak(sok) {
	if (!sok) return;
	sok.onopen = sok.onmessage = sok.onclose = sok.onerror = null;
	dene(() => sok.close());
	if (ws === sok) ws = null;
}

let girisSes = ''; // son girişte "bu sesli kanala döneceğim" denen kanal (sunucu yerimi askıda tutar)
function baglan() {
	clearTimeout(yenidenZamanlayici);
	yenidenZamanlayici = null;
	if (ws) soketBirak(ws);
	durduruldu = false;
	if (oturumVardi) baglantiRozeti('bağlanılıyor…');
	const sok = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/rtc?grup=' + encodeURIComponent(grup.id));
	ws = sok;
	baglanmayiBekle(sok);
	// Her işleyici yalnızca kendi soketine bakar: eski bir soketin geç gelen olayı (kapanış, mesaj)
	// geçerli bağlantıyı bozamaz.
	sok.onopen = () => {
		if (ws !== sok) return;
		girisSes = sesKanal || '';
		sok.send(JSON.stringify({ type: 'giris', ad: girisAdi, id: SEKME, anahtar, ses: girisSes }));
	};
	sok.onmessage = (olay) => {
		if (ws !== sok) return;
		clearTimeout(baglanmaZamanlayici);
		sonSunucuMesaji = Date.now();
		let m;
		try {
			m = JSON.parse(olay.data);
		} catch {
			return;
		}
		if (m && typeof m === 'object') mesaj(m);
	};
	sok.onclose = () => {
		if (ws !== sok) return;
		ws = null;
		baglantiKoptu();
	};
	sok.onerror = () => {};
}

function gonder(nesne) {
	if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(nesne));
}

// Kullanıcının istediği iş (kanal ekleme, atma, temizlik…): bağlantı yokken sessizce kaybolmasın.
function istekGonder(nesne) {
	if (bagliyim) gonder(nesne);
	else durum('Sunucuya bağlı değilsin; bağlanınca yeniden dene.', true);
	return bagliyim;
}

function baglantiKoptu() {
	bagliyim = false;
	sesPaneliCiz();
	if (durduruldu) return;
	if (bekleyenIstek) {
		// Kapıyı çalarken koptu: istek sunucuda düştü, kullanıcı yeniden denesin.
		bekleyenIstek = false;
		girisBekliyor(false);
		girisDurum('Bağlantı koptu; istek düştü. Tekrar dene.', true);
		return;
	}
	if (oturumVardi || anahtar) {
		if (oturumVardi) durum('Sunucu bağlantısı koptu; yeniden bağlanılıyor…' + (sesKanal ? ' (ses sürüyor)' : ''), true);
		yenidenBaglanmayiPlanla();
		return;
	}
	girisBekliyor(false);
	girisDurum('Sunucuya bağlanılamadı; tekrar dene.', true);
}

let frenBekleniyor = false; // bekleyen deneme giriş freninin söylediği süreyi bekliyor
function yenidenBaglanmayiPlanla(ms) {
	clearTimeout(yenidenZamanlayici);
	// Sunucu güncellemesi birkaç saniye sürer: ilk denemeler sık, sonra seyrekleşir (en fazla 15 sn).
	const TAKVIM = [500, 1000, 1000, 2000, 2000, 4000, 8000, 15000];
	const bekle = ms ?? TAKVIM[Math.min(yenidenDene++, TAKVIM.length - 1)] * (0.8 + Math.random() * 0.4);
	const sn = Math.max(1, Math.round(bekle / 1000));
	if (oturumVardi) baglantiRozeti(`bağlantı koptu · ${sn} sn sonra yeniden`);
	else girisDurum(ms ? `Sunucu yoğun; ${sn} sn sonra yeniden denenecek…` : `Sunucuya ulaşılamadı; ${sn} sn sonra yeniden denenecek…`, false, true);
	frenBekleniyor = ms != null;
	yenidenZamanlayici = setTimeout(baglan, bekle);
}

// Ağ geri geldiğinde ya da sekme öne alındığında beklemeden dene. Giriş freninin söylediği bekleme
// kısaltılmaz (sunucu yine reddederdi; ağ değişimi gibi sık olaylar deneme hakkını tüketirdi).
function hemenDene() {
	if (yenidenZamanlayici && !durduruldu && !frenBekleniyor) {
		yenidenDene = Math.max(0, yenidenDene - 1);
		baglan();
	}
}

// Canlılık: telefon arka plandan/uykudan dönünce ya da ağ değişince (Wi-Fi → mobil) WebSocket "açık"
// görünüp ölü kalabilir; tarayıcı bunu dakikalarca fark etmez, mesajlar gitmez, ses kurtarılamaz.
// Sunucu 'ping'e hemen 'pong' der: yanıt gelmezse bağlantı ölü sayılır ve hemen yeniden bağlanılır
// (sesli kanaldaysan P2P ses sürer, sunucu yerini askıda tutar). Arka planda zamanlayıcılar geç
// çalışabilir (sayfa kısıldı/donduruldu): geç çalışan denetim karar vermez, yeniden ölçer.
let sonSunucuMesaji = 0;
let canlilikZamanlayici = null;
function canlilikDenetle(sureMs) {
	if (durduruldu) return;
	if (!ws || ws.readyState !== WebSocket.OPEN) return hemenDene();
	if (!(bagliyim || bekleyenIstek) || canlilikZamanlayici) return;
	const sok = ws;
	const baslangic = Date.now();
	gonder({ type: 'ping' });
	canlilikZamanlayici = setTimeout(() => {
		canlilikZamanlayici = null;
		if (ws !== sok || sonSunucuMesaji >= baslangic) return;
		if (Date.now() - baslangic > sureMs + 3000) return canlilikDenetle(sureMs);
		soketBirak(sok);
		baglantiKoptu();
	}, sureMs);
}
// Sunucudan uzun süre bir şey gelmezse yokla.
setInterval(() => {
	if ((bagliyim || bekleyenIstek) && Date.now() - sonSunucuMesaji > 25000) canlilikDenetle(10000);
}, 15000);
// Öne alınınca, ağ gelince/değişince, dondurulmuş sayfa uyanınca: hemen yokla, sesi uyandır.
function uyandi() {
	if (document.visibilityState === 'hidden') return canlilikDenetle(10000);
	canlilikDenetle(6000);
	sesUyandir();
}
window.addEventListener('online', uyandi);
document.addEventListener('resume', uyandi);
document.addEventListener('visibilitychange', () => {
	sesDevamKaydet();
	gorunurlukTanisi();
	if (document.visibilityState === 'visible') uyandi();
});
// Teşhis (günlük): sesli kanaldayken arka plana geçiş ve dönüş; dönüşten ~6 sn sonra (yeniden
// bağlanma bitince) durumun tamamı ("arka plandan dönünce bağlanamıyor" şikayeti için).
let gizlenme = 0;
function gorunurlukTanisi() {
	if (!sesKanal) return;
	if (document.visibilityState === 'hidden') {
		gizlenme = Date.now();
		taniGonder({ olay: 'arka-plan' });
		return;
	}
	if (!gizlenme) return;
	const sn = Math.round((Date.now() - gizlenme) / 1000);
	gizlenme = 0;
	if (sn < 3) return;
	let deneme = 0;
	const yolla = () => {
		if (!sesKanal) return;
		if (!bagliyim && ++deneme < 4) return void setTimeout(yolla, 5000);
		taniVeri()
			.then((v) => taniGonder({ olay: 'one-geldi', arkaPlanSn: sn, ...v }))
			.catch(() => {});
	};
	setTimeout(yolla, 6000);
}
navigator.connection?.addEventListener?.('change', uyandi);

// Sesli kanaldayken sayfa arka planda tarayıcı tarafından kapatılırsa (bellek için; bazı telefonlarda
// sık olur) geri dönülünce sesli kanala kendiliğinden girilir. Sayfa arka plana geçerken kanal not
// edilir; öne gelince, kanaldan çıkınca ya da sayfa normal kapanınca not silinir.
function sesDevamKaydet() {
	oturumYaz('ses-devam', document.visibilityState === 'hidden' && sesKanal ? { grup: grup.id, kanal: sesKanal, zaman: Date.now() } : null);
}
function kapatildiysaSeseDon() {
	const kayit = oturumAl('ses-devam');
	if (!kayit || kayit.grup !== grup.id || !(Date.now() - kayit.zaman < 10 * 60000) || sesKanal || sesGiriliyor) return;
	if (!kanalBilgi(kayit.kanal)) return;
	durum('Sesli kanala geri dönülüyor…');
	setTimeout(() => sesAc(kayit.kanal), 300);
}

function baglantiRozeti(metin) {
	const e = $('baglanti-durumu');
	e.hidden = !metin;
	e.textContent = metin || '';
}

// Oturum bitti (atıldı, reddedildi, başka sekme): sesi kapat, giriş ekranına dön.
function oturumuBitir(metin) {
	clearTimeout(yenidenZamanlayici);
	yenidenZamanlayici = null;
	bagliyim = false;
	oturumVardi = false;
	if (ws) soketBirak(ws);
	sesKapat(false);
	istekleriTemizle();
	pencereKapat();
	ayarlarKapat();
	grupAyariKapat();
	debugKapat();
	yayinMenuKapat();
	girisEkraniAc();
	girisBekliyor(false);
	girisDurum(metin, true);
}

function anahtarSil() {
	anahtar = '';
	depoYaz('anahtar-' + grup.id, null);
}

function mesaj(m) {
	switch (m.type) {
		case 'hazir':
			oturumHazir(m);
			break;
		case 'bekleniyor':
			// Kapıyı çaldık: içeridekilerden biri ya da sunucunun terminalindeki karar verene kadar bekle.
			bekleyenIstek = true;
			girisBekliyor(true);
			ekran('giris');
			girisDurum(m.anahtarGecersiz ? 'Anahtar geçersiz; izin bekleniyor…' : 'Kapıyı çaldın; izin bekleniyor…', false, true);
			break;
		case 'giris-red':
			girisReddi(m);
			break;
		case 'oturum-devralindi':
			durduruldu = true;
			oturumuBitir(m.message);
			$('gir').hidden = true;
			$('burada-devam').hidden = false;
			$('ad').disabled = true;
			break;
		case 'atildi':
			durduruldu = true;
			anahtarSil();
			oturumuBitir(m.message);
			break;
		case 'kanallar':
			kanallarGeldi(m.kanallar);
			break;
		case 'kimler':
			kimlerListesi = m.kimler;
			beyazListeAdlari = m.beyazListeAdlari;
			maxKullanici = m.maxKullanici;
			uyeleriCiz();
			break;
		case 'giris-istegi':
			istekEkle(m.id, m.ad, !!m.kayitli);
			break;
		case 'istek-kapandi':
			istekSil(m.id);
			if (m.kabul) durum(`${m.ad} içeri alındı.`);
			break;
		case 'yazi':
			mesajGeldi(m.kanal, m.mesaj);
			break;
		case 'gecmis':
			gecmisGeldi(m);
			break;
		case 'yaziyor':
			yaziyorGeldi(m.kanal, m.ad);
			break;
		case 'ses-girdi':
			sesKatil(m);
			break;
		case 'ses-kisi-girdi':
			if (sesKanal && m.kanal === sesKanal) esGirdi(m.ad, !!m.devam, true);
			break;
		case 'ses-kisi-cikti':
			if (sesKanal && m.kanal === sesKanal) esCikti(m.ad);
			break;
		case 'ses-kapatildi':
			durum('Kanal silindi; sesli kanaldan çıkarıldın.', true);
			sesKapat(false);
			break;
		case 'sessiz':
			sesDurumuGeldi(m.ad, { sessiz: !!m.sessiz, sagir: !!m.sagir });
			break;
		case 'sdp':
			sdpGeldi(m.from, m.sdp, m.oturum);
			break;
		case 'ice':
			iceGeldi(m.from, m.ice, m.oturum);
			break;
		case 'yenile':
			yenileGeldi(m.from, m.oturum, !!m.tam, !!m.teklif);
			break;
		case 'izle':
			izleGeldi(m.from, !!m.izle);
			break;
		case 'dosya-durum':
			sunulanlarGeldi(m.sunulan);
			break;
		case 'dosya-sun':
			sunduklarimOnaylandi(m);
			break;
		case 'dosya-sinyal':
			dosyaSinyaliGeldi(m.from, m.veri);
			break;
		case 'sunucu-bilgi':
			grupBilgisiGeldi(m);
			break;
		case 'sohbet-temizlendi':
			sohbetTemizlendi(m);
			break;
			break;
		case 'ice-sunuculari':
			iceAyarla(m.ice);
			break;
		case 'hata':
			durum(m.message, true);
			if (m.kod === 'ses-dolu' || m.kod === 'ses-kanal-yok') sesGirisiBasarisiz();
			if (m.kod === 'yazi-red') yaziReddedildi();
			if (m.kod === 'dosya-red') paylasimiBirak(m.id, false);
			if ($('temizle').disabled) {
				// Temizlik reddedilmiş olabilir: düğme geri gelsin. Burada açılır; açılması yanıta bağlı
				// olsaydı, o yanıt da hata olunca istek sonsuza dek yinelenirdi.
				$('temizle').disabled = false;
				gonder({ type: 'sunucu-bilgi' });
			}
			break;
	}
}

let sunucuSurumu = '';
let turnNesli = '';
let girisAraligi = 10000; // sunucunun giriş freni (hazir'den gelene kadar bu)
let girisKovasi = 1;
// Sunucu yeni sürüme geçti (yeniden bağlanınca 'hazir.surum' değişti): eski arayüz yeni sunucuyla
// konuşmasın diye sayfa yenilenir, sesli kanala yenilemeden sonra dönülür. Mesaj tarayıcıya yazılmaz:
// yazılmakta olan ya da sunucuya ulaştığı bilinmeyen bir mesaj varsa yenileme onu bekler.
let yenilenecek = false;
function yenilemeyeBak() {
	if (!yenilenecek || durduruldu || gidenYazilar.length || $('metin').value.trim()) return false;
	oturumYaz('surum-yenile', { ses: sesKanal });
	durum('Sunucu güncellendi; sayfa yenileniyor…');
	if (sesKanal) gonder({ type: 'ses-cik' });
	durduruldu = true;
	setTimeout(sayfayiYenile, 600);
	return true;
}
function sayfayiYenile() {
	location.reload();
}
function surumYenilemesindenDon() {
	const kayit = oturumAl('surum-yenile');
	if (kayit && kayit.ses && kanalBilgi(kayit.ses)) setTimeout(() => sesAc(kayit.ses), 300);
}

function oturumHazir(m) {
	yenilenecek = !!sunucuSurumu && m.surum !== sunucuSurumu;
	sunucuSurumu = sunucuSurumu || m.surum;
	if (yenilemeyeBak()) return;
	const ilk = !oturumVardi;
	// TURN sunucusu yeniden başladıysa üzerinden akan bağlantılar birkaç saniye içinde ölür: beklemeden
	// taze şifreyle yenile. Doğrudan (P2P) bağlantılara dokunulmaz.
	const turnYenilendi = !!turnNesli && m.turnNesli !== turnNesli;
	turnNesli = m.turnNesli;
	girisAraligi = m.girisAralikMs;
	girisKovasi = m.girisKova;
	bagliyim = true;
	oturumVardi = true;
	durduruldu = false;
	for (const g of gidenYazilar) g.kopuk = true; // önceki bağlantıda gönderildi, yankısı gelmedi
	bekleyenIstek = false;
	yenidenDene = 0;
	frenDenemesi = 0;
	iceAyarla(m.ice);
	grup = m.grup;
	sayfaninGrubu = grup.id;
	depoYaz('grup', grup.id); // sonraki açılışta doğrudan bu gruba
	$('grup-ad').textContent = grup.ad;
	// Anahtar bu grubundur: bir daha izin sorulmaz.
	anahtar = m.anahtar;
	depoYaz('anahtar-' + grup.id, anahtar);
	benimAdim = girisAdi = $('ad').value = m.ad;
	depoYaz('ad', m.ad);
	beyazListeAdlari = m.beyazListeAdlari;
	maxKullanici = m.maxKullanici;
	sunucu = { max: m.max };
	kimlerListesi = m.kimler;
	// Bu sekmenin sunduğu dosyaları (yeniden) bildir; kimin neyi sunduğu listesi hazir'de gelir.
	sunulanlar = new Set(m.sunulanDosyalar);
	if (paylasimlarim.size) sunduklarimiBildir();
	girisBekliyor(false);
	girisDurum('');
	$('gir').hidden = false;
	$('burada-devam').hidden = true;
	baglantiRozeti('');
	istekleriTemizle(); // sunucu bekleyen istekleri hemen yeniden gönderir
	if (acikEkran !== 'gruplar') ekran('uygulama'); // liste, grubun içindeyken açılmış olabilir
	$('ben-ad').textContent = m.ad;
	$('ben-avatar').textContent = basHarf(m.ad);
	$('ben-avatar').style.setProperty('--renk', renkBul(m.ad));
	kanallarGeldi(m.kanallar);
	uyeleriCiz();
	mikDugmeleriCiz();
	if (ilk) {
		kanalSec(ilkKanal(), false);
		surumYenilemesindenDon();
		kapatildiysaSeseDon();
	} else {
		durum('Yeniden bağlandın.');
		gecmisTazele();
		// Sesli kanaldaydık: eş bağlantıları ayakta, kanala devam et.
		if (sesKanal) {
			// TURN'den geçen bağlantılar işaretlenir; karşı taraf kanalda görünür görünmez yenilenir
			// (o daha dönmeden gönderilen teklif sunucuda düşerdi).
			if (turnYenilendi) for (const es of esler.values()) if (es.sonTip === 'TURN' && es.pc) es.turnYenile = true;
			gonder({ type: 'ses-gir', kanal: sesKanal, devam: true, sessiz: mikSessizMi(), sagir: ayar.sagir, yayin: yayinBilgisi() });
		}
		// Giriş yanıtı yoldayken ayrıldım: sunucu yerimi hâlâ askıda tutuyor, diğerleri beni kanalda görüyor.
		else if (girisSes) gonder({ type: 'ses-cik' });
	}
	gidenleriSor();
	sesPaneliCiz();
	dosyaKartlariniGuncelle();
	if (!$('grup-ayar').hidden) gonder({ type: 'sunucu-bilgi' }); // kopukken istenen yanıt gelmemiştir
}

function girisReddi(m) {
	bagliyim = false;
	if (ws) soketBirak(ws);
	if (m.kod === 'fren' && ++frenDenemesi <= 30) {
		// Sunucu yoğun (giriş freni, ör. güncellemeden sonra herkes aynı anda dönüyor): söylenen
		// süre kadar bekleyip kendiliğinden yeniden dene. Uygulama ekranındaysak orada kal.
		yenidenBaglanmayiPlanla(m.bekle + 150 + Math.random() * 1200);
		return;
	}
	durduruldu = true;
	if (m.kod === 'anahtar') anahtarSil();
	oturumuBitir(m.message);
	if (m.kod === 'grup-yok') {
		grup = { id: '', ad: '' };
		return gruplariAc(m.message);
	}
	$('ad').focus();
}

// Giriş ekranı: beklerken ad kilitli, "İsteği geri çek" görünür.
function girisBekliyor(bekle) {
	$('ad').disabled = $('gir').disabled = bekle;
	$('giris-iptal').hidden = !bekle;
}

$('giris').addEventListener('submit', (e) => {
	e.preventDefault();
	if (bagliyim || bekleyenIstek) return;
	const ad = $('ad').value.trim().slice(0, 32);
	if (!ad) return;
	girisAdi = ad;
	depoYaz('ad', ad);
	frenDenemesi = 0;
	girisDurum('Kapı çalınıyor…', false, true);
	$('ad').disabled = $('gir').disabled = true;
	baglan();
});

// Kapıyı çaldıktan (ya da bağlanmayı beklerken) vazgeç.
function giristenVazgec() {
	gonder({ type: 'giris-iptal' });
	durduruldu = true;
	bekleyenIstek = false;
	clearTimeout(yenidenZamanlayici);
	yenidenZamanlayici = null;
	if (ws) soketBirak(ws);
	girisBekliyor(false);
}
$('giris-iptal').addEventListener('click', () => {
	giristenVazgec();
	girisDurum('İstek geri çekildi.');
	$('ad').focus();
});

// Oturum başka sekmeye geçtiyse: kullanıcı isterse bu sekmede sürdür (diğeri kapanır).
$('burada-devam').addEventListener('click', () => {
	$('burada-devam').hidden = true;
	$('gir').hidden = false;
	$('gir').disabled = true;
	girisDurum('Bağlanılıyor…', false, true);
	baglan();
});

function iceAyarla(yeni) {
	if (!yeni || !Array.isArray(yeni.iceServers)) return;
	ice = { iceServers: yeni.iceServers };
	iceZamani = Date.now();
	// Açık bağlantılar da taze şifreyi alsın: ICE yenilemesinde İKİ taraf da yeniden aday toplar.
	// Yalnızca teklif eden tazelenirse, yanıtlayan eski (TURN sunucusu yeniden başlayınca geçersizleşen)
	// şifreyle relay adayı alamıyor, TURN bağlantısı ICE yenilemesiyle kurtarılamıyordu.
	for (const es of esler.values()) pcSunuculariniTazele(es.pc);
}

// TURN şifresi bir günlük: uzun süre açık kalan sekmede yeni bağlantı kurmadan önce tazele.
function iceTazeMi() {
	if (Date.now() - iceZamani > 6 * 3600 * 1000) gonder({ type: 'ice-iste' });
}

// ---------------------------------------------------------------- gruplar
//
// Grupların listesi herkese açıktır; girmek için ad yazıp kapıyı çalmak gerekir.
// Adresin sonu grubu ve kanalı taşır: #<grup>/<kanal>. Her grubun anahtarı ayrıdır.

function adresOku() {
	const [g = '', k = ''] = location.hash.slice(1).split('/').map((x) => dene(() => decodeURIComponent(x)) || '');
	return { grup: g, kanal: k };
}
function adresYaz(kanal = '') {
	const yeni = '#' + grup.id + (kanal ? '/' + kanal : '');
	if (location.hash !== yeni) history.replaceState(null, '', yeni);
}

let gruplar = null; // son alınan liste (null: henüz alınmadı)
async function gruplariYukle() {
	let yeni = null;
	try {
		const y = await fetch('/gruplar', { cache: 'no-store' });
		if (y.ok) yeni = (await y.json()).gruplar;
	} catch {}
	if (Array.isArray(yeni)) gruplar = yeni;
	if (acikEkran === 'gruplar') gruplariCiz(!Array.isArray(yeni));
	if (acikEkran === 'giris') girisGrubunuCiz();
}
// Liste açık durdukça tazelenir (yeni açılan grup, içeridekilerin sayısı).
setInterval(() => {
	if (acikEkran === 'gruplar' && document.visibilityState === 'visible') gruplariYukle();
}, 4000);

function gruplariCiz(ulasilamadi) {
	const kap = $('gruplar');
	const odak = kap.contains(document.activeElement) ? document.activeElement.dataset.grup : '';
	kap.replaceChildren(
		...(gruplar || []).map((g) => {
			const burada = oturumVardi && g.id === grup.id;
			const satir = el('a', 'grup-satir' + (burada ? ' aktif' : ''));
			satir.href = '#' + g.id; // yeni sekmede de açılabilsin (orta tık): her sekme ayrı bir grupta olabilir
			satir.dataset.grup = g.id;
			const bilgi = el('span', 'grup-bilgi');
			const parcalar = [burada ? 'buradasın' : depoOku('anahtar-' + g.id) ? 'üyesin' : '', g.cevrimici ? `${g.cevrimici} çevrimiçi` : 'çevrimiçi kimse yok'];
			bilgi.append(el('b', null, g.ad), el('small', null, parcalar.filter(Boolean).join(' · ')));
			satir.append(avatarYap(g.ad, 'avatar grup-avatar'), bilgi);
			return satir;
		}),
	);
	if (odak) [...kap.children].find((s) => s.dataset.grup === odak)?.focus();
	if (ulasilamadi) gruplarDurumu('Sunucuya ulaşılamadı; yeniden deneniyor…', true);
	else if (!gruplar.length) gruplarDurumu("Henüz grup yok. Sunucudaki gruplar klasörünün içinde açılan her klasör bir grup olur.");
	else if (!gruplarNotu) gruplarDurumu('');
}
let gruplarNotu = false; // listenin altında, listeye neden dönüldüğü yazıyor (ör. grup silindi)
function gruplarDurumu(metin, hata = false) {
	$('gruplar-durum').textContent = metin;
	$('gruplar-durum').classList.toggle('hata', hata);
	gruplarNotu = false;
}

function gruplariAc(not = '') {
	cekmeceleriKapat();
	ekran('gruplar');
	if (gruplar) gruplariCiz();
	gruplarDurumu(not || (gruplar ? '' : 'Gruplar alınıyor…'), !!not);
	gruplarNotu = !!not;
	return gruplariYukle();
}
$('grup-degistir').addEventListener('click', () => gruplariAc());
$('gruplar-kapat').addEventListener('click', () => ekran('uygulama'));
$('gruplara-don').addEventListener('click', () => {
	giristenVazgec();
	if (oturumVardi) oturumuBitir('');
	gruplariAc();
});
$('gruplar').addEventListener('click', (e) => {
	const satir = e.target.closest('.grup-satir');
	if (!satir || e.ctrlKey || e.metaKey || e.shiftKey) return; // yeni sekmede/pencerede açılıyor
	e.preventDefault();
	const id = satir.dataset.grup;
	if (!oturumVardi) return grubaGir(id);
	if (id === grup.id) return ekran('uygulama');
	const sonuclar = [sesKanal && 'sesli kanaldan çıkarsın', paylasimlarim.size && 'bu sekmede paylaştığın dosyalar indirilemez olur'].filter(Boolean);
	if (!sonuclar.length) return grubaGec(id);
	pencereAc({
		baslik: 'Grup değiştir',
		metin: `Başka gruba geçince ${sonuclar.join(' ve ')}. İkisinde birden kalmak için grubu yeni sekmede aç.`,
		tamam: 'Geç',
		onay: () => grubaGec(id),
	});
});
// Bu sayfada başka bir gruba girilmişti: sayfa yeni grupla baştan açılır.
let sayfaninGrubu = '';
function grubaGec(id) {
	history.replaceState(null, '', '#' + id);
	sayfayiYenile();
}
// Adres çubuğundan başka bir grup ya da kanal yazıldı.
window.addEventListener('hashchange', () => {
	const a = adresOku();
	if (a.grup !== grup.id) sayfayiYenile();
	else if (oturumVardi) kanalSec(a.kanal);
});

// Grubu seç: anahtarı varsa doğrudan girilir, yoksa ad sorulur.
function grubaGir(id) {
	if (sayfaninGrubu && sayfaninGrubu !== id) return grubaGec(id);
	grup = { id, ad: '' };
	anahtar = depoOku('anahtar-' + id, '');
	girisAdi = '';
	if (adresOku().grup !== id) adresYaz();
	girisEkraniAc();
	girisBekliyor(false);
	girisDurum('');
	$('gir').hidden = false;
	$('burada-devam').hidden = true;
	if (anahtar) {
		$('gir').disabled = true;
		girisDurum('Giriliyor…', false, true);
		baglan();
	} else $('ad').focus();
}
function girisEkraniAc() {
	ekran('giris');
	girisGrubunuCiz();
	if (!gruplar) gruplariYukle(); // adı listeden öğrenilir
}
function girisGrubunuCiz() {
	$('giris-grup').textContent = (gruplar || []).find((g) => g.id === grup.id)?.ad || grup.ad || 'Diszort';
}
