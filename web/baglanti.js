// Sunucu bağlantısı, giriş ve gruplar.
'use strict';

// ---------------------------------------------------------------- bağlantı
//
// Koparsa (ağ değişti, sunucu güncellendi) kendiliğinden döner. Ses sunucudan geçmediği için bu arada sürer;
// dönünce sesli kanala "devam" denir.

// Yeniden bağlanınca sunucu eski bağlantımı tanısın. sessionStorage'da durmaz: sekme çoğaltılınca kopyalanırdı; aynı
// kimlikli iki sekme birbirini durmadan düşürür, giriş frenini doldurup kimseyi içeri sokmazdı.
const SEKME = rastgele();

let ws = null;
let sunucu = null; // son 'hazir' iletisi; üyeler değiştikçe güncellenir ('kimler')
let bagliyim = false; // gruba girildi ('hazir') ve bağlantı açık
let oturumVardi = false; // bu sayfada girildi: koparsa uygulama ekranında kalınıp geri dönülür
let durduruldu = false; // atıldın, oturum başka sekmeye geçti, sayfa kapanıyor: kendiliğinden bağlanma
let bekleyenIstek = false; // kapı çalındı, karar bekleniyor
let grup = { id: '', ad: '' }; // girilen (ya da girilmek istenen) grup
let anahtar = ''; // onun anahtarı; yoksa kapı çalınır
let girisAdi = ''; // kapıyı çalarken verilen ad (anahtarla girerken ad anahtardan bilinir)
let benimAdim = '';
let ice = { iceServers: [] };

function baglan() {
	soketBirak();
	durduruldu = false;
	if (oturumVardi) baglantiRozeti('bağlanılıyor…');
	ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/rtc?grup=${encodeURIComponent(grup.id)}`);
	ws.onopen = () => gonder({ type: 'giris', ad: girisAdi, id: SEKME, anahtar, ses: sesKanal });
	ws.onmessage = (olay) => {
		clearTimeout(yanitBekcisi);
		yanitBekcisi = null;
		sonIleti = Date.now();
		const m = JSON.parse(olay.data);
		ILETILER[m.type]?.(m);
	};
	ws.onclose = () => {
		ws = null;
		baglantiKoptu();
	};
	yanitBekle(15000);
}

function soketBirak() {
	clearTimeout(yanitBekcisi);
	clearTimeout(yenidenZamanlayici);
	yanitBekcisi = yenidenZamanlayici = null;
	if (!ws) return;
	ws.onopen = ws.onmessage = ws.onclose = null;
	ws.close();
	ws = null;
}

function gonder(nesne) {
	if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(nesne));
}
// Kullanıcının istediği iş (kanal ekleme, atma, temizlik…): bağlantı yokken sessizce kaybolmasın.
function istekGonder(nesne) {
	if (bagliyim) gonder(nesne);
	else durum('Sunucuya bağlı değilsin; bağlanınca yeniden dene.', true);
}

function baglantiKoptu() {
	bagliyim = false;
	if (sesGirisi?.gonderildi) sesGirisiBasarisiz(); // yanıtı artık gelmez
	sesPaneliCiz();
	dosyaKartlariniCiz();
	if (durduruldu) return;
	if (bekleyenIstek || !(oturumVardi || anahtar)) {
		girisFormu('bos', bekleyenIstek ? 'Bağlantı koptu; istek düştü. Tekrar dene.' : 'Sunucuya bağlanılamadı; tekrar dene.', true);
		bekleyenIstek = false;
		return;
	}
	if (oturumVardi) durum('Sunucu bağlantısı koptu; yeniden bağlanılıyor…' + (sesKanal ? ' (ses sürüyor)' : ''), true);
	yenidenBaglanmayiPlanla();
}

// ms: giriş freninin söylediği süre. Verilmezse ilk denemeler sık (sunucu güncellemesi birkaç saniye sürer),
// sonra seyrek.
let yenidenZamanlayici = null;
let yenidenDene = 0;
let frenBekleniyor = false;
function yenidenBaglanmayiPlanla(ms) {
	clearTimeout(yenidenZamanlayici);
	const TAKVIM = [500, 1000, 1000, 2000, 2000, 4000, 8000, 15000];
	const bekle = ms ?? TAKVIM[Math.min(yenidenDene++, TAKVIM.length - 1)] * (0.8 + Math.random() * 0.4);
	const sn = Math.max(1, Math.round(bekle / 1000));
	if (oturumVardi) baglantiRozeti(`bağlantı koptu · ${sn} sn sonra yeniden`);
	else girisFormu('mesgul', `${ms ? 'Sunucu yoğun' : 'Sunucuya ulaşılamadı'}; ${sn} sn sonra yeniden denenecek…`);
	frenBekleniyor = ms != null;
	yenidenZamanlayici = setTimeout(baglan, bekle);
}
function baglantiRozeti(metin) {
	$('baglanti-durumu').hidden = !metin;
	$('baglanti-durumu').textContent = metin;
}

// Canlılık: ağ değişince ya da telefon uyanınca WebSocket açık görünüp ölü kalabilir; tarayıcı bunu dakikalarca
// fark etmez. Beklenen yanıt ms içinde gelmezse bağlantı bırakılıp yeniden kurulur.
let sonIleti = 0;
let yanitBekcisi = null;
function yanitBekle(ms) {
	const baslangic = Date.now();
	yanitBekcisi = setTimeout(() => {
		// Geç çalıştıysa sayfa dondurulmuştu: karar vermez, yeniden ölçer.
		if (Date.now() - baslangic > ms + 3000) return yanitBekle(ms);
		soketBirak();
		baglantiKoptu();
	}, ms);
}
function canlilikDenetle(ms) {
	// Kopuksa beklemeden dene; giriş freninin söylediği süre kısaltılmaz (sunucu yine reddederdi).
	if (yenidenZamanlayici && !frenBekleniyor) return baglan();
	if (!ws || yanitBekcisi) return;
	gonder({ type: 'ping' });
	yanitBekle(ms);
}
setInterval(() => {
	if (Date.now() - sonIleti > 25000) canlilikDenetle(10000);
}, 15000);

// Sekme öne alındı, ağ geldi ya da değişti, dondurulmuş sayfa uyandı.
function uyandi() {
	if (document.visibilityState === 'hidden') return canlilikDenetle(10000);
	canlilikDenetle(6000);
	sesUyandir();
}
window.addEventListener('online', uyandi);
document.addEventListener('resume', uyandi);
navigator.connection?.addEventListener?.('change', uyandi);
document.addEventListener('visibilitychange', () => {
	const gizli = document.visibilityState === 'hidden';
	taniGonder({ olay: gizli ? 'arka-plan' : 'one-geldi' });
	sesiNotEt();
	if (!gizli) uyandi();
});

// TURN şifresi bir günlüktür: uzun süre açık kalan sekme tazesini ister.
setInterval(() => gonder({ type: 'ice-iste' }), 6 * 3600 * 1000);
function iceAyarla(m) {
	ice = m.ice;
	// Açık bağlantılar da alsın: ICE yenilenirken iki taraf da yeniden aday toplar.
	for (const { pc } of esler.values()) dene(() => pc.setConfiguration(pcAyari()));
}

// ---------------------------------------------------------------- giriş

function oturumHazir(m) {
	const onceki = sunucu;
	sunucu = m;
	yenilenecek ||= !!onceki && m.surum !== onceki.surum;
	if (yenilemeyeBak()) return;
	const ilk = !oturumVardi;
	bagliyim = oturumVardi = true;
	bekleyenIstek = false;
	yenidenDene = 0;
	iceAyarla(m);
	grup = m.grup;
	anahtar = m.anahtar;
	depoYaz('grup', grup.id); // sonraki açılışta doğrudan bu gruba
	depoYaz('anahtar-' + grup.id, anahtar);
	if (ilk) adimiYaz(m.ad);
	else if (m.ad !== benimAdim) adDegisti({ eski: benimAdim, yeni: m.ad }); // değiştirmiştim; haberi gelmeden bağlantı kopmuş

	$('grup-ad').textContent = grup.ad;
	baglantiRozeti('');
	if (acikEkran !== 'gruplar') ekran('uygulama'); // liste, grubun içindeyken açılmış olabilir
	istekleriTemizle(); // sunucu bekleyen istekleri hemen yeniden gönderir
	kanallarGeldi(m);
	uyeleriCiz();
	mikCiz();
	if (ilk) kanalSec(ilkKanal(), false);
	else {
		durum('Yeniden bağlandın.');
		// Ben yokken adını değiştiren olduysa eldeki mesajlarda eskisiyle kalırdı: yukarı kaydırınca yeniden gelirler.
		if (onceki.beyazListeAdlari.some((ad) => !m.beyazListeAdlari.includes(ad))) mesajVerisi = mesajVerisi.slice(-1);
		gecmisIste(0);
		gidenleriSor();
		if (sesKanal) {
			// TURN yeniden başladıysa üzerinden akan bağlantılar birazdan ölür: işaretlenir, karşı taraf kanalda
			// görünür görünmez yenilenir (o daha dönmeden gönderilen teklif sunucuda düşerdi).
			if (m.turnNesli !== onceki.turnNesli) for (const es of esler.values()) es.turnYenile = !!es.yol?.turn;
			for (const ad of esler.keys()) if (!m.beyazListeAdlari.includes(ad)) esKapat(ad); // ben yokken adını değiştirmiş ya da atılmış: dönmez
			for (const es of esler.values()) if (es.bekleniyor) es.bekleniyor = Date.now(); // ben yokken dönmüş olabilir: birazdan söylenir
			gonder({ type: 'ses-gir', kanal: sesKanal, devam: true, sessiz: mikSessizMi(), sagir: ayar.sagir, yayin: yayinBilgisi() });
		} else gonder({ type: 'ses-cik' }); // kopukken ayrıldıysam sunucu yerimi hâlâ tutuyordur
	}
	seseGeriDon();
	if (paylasimlarim.size) sunduklarimiBildir();
	sunulanlarGeldi({ sunulan: m.sunulanDosyalar });
	sesPaneliCiz();
	grupBilgisiIste();
}

function adimiYaz(ad) {
	benimAdim = girisAdi = $('ad').value = ad;
	depoYaz('ad', ad);
	$('ben-ad').textContent = ad;
	$('ben-avatar').textContent = basHarf(ad);
	$('ben-avatar').style.setProperty('--renk', renkBul(ad));
}

function girisReddi(m) {
	// Sunucu yoğun (ör. güncellemeden sonra herkes aynı anda dönüyor): söylediği kadar bekle.
	if (m.kod === 'fren') {
		soketBirak();
		return yenidenBaglanmayiPlanla(m.bekle + 150 + Math.random() * 1200);
	}
	if (m.kod === 'anahtar') anahtarSil();
	oturumuBitir(m.message);
	if (m.kod === 'grup-yok') {
		grup = { id: '', ad: '' };
		gruplariAc(m.message);
	} else $('ad').focus();
}
function anahtarSil() {
	anahtar = '';
	depoYaz('anahtar-' + grup.id, null);
}

// Oturum bitti (atıldın, reddedildin, başka sekmeye geçti, vazgeçtin): giriş ekranına dönülür.
function oturumuBitir(metin = '', hata = true) {
	durduruldu = true;
	bagliyim = oturumVardi = bekleyenIstek = false;
	donulecek = null;
	soketBirak();
	sesKapat(false);
	istekleriTemizle();
	while (pencereKapat());
	yayinMenuKapat();
	girisEkraniAc();
	girisFormu('bos', metin, hata);
}

function girisEkraniAc() {
	ekran('giris');
	girisFormu('bos');
	girisGrubunuCiz();
	if (!gruplar) gruplariYukle(); // grubun adı listeden öğrenilir
}
const girisGrubunuCiz = () => ($('giris-grup').textContent = gruplar?.find((g) => g.id === grup.id)?.ad || grup.ad || 'Diszort');

// hal: 'bos' (ad yazılır), 'mesgul' (bağlanılıyor), 'bekliyor' (kapı çalındı, geri çekilebilir), 'baska' (oturum
// başka sekmede sürüyor).
function girisFormu(hal, metin = '', hata = false) {
	$('ad').disabled = $('gir').disabled = hal !== 'bos';
	$('gir').hidden = hal === 'baska';
	$('burada-devam').hidden = hal !== 'baska';
	$('giris-iptal').hidden = hal !== 'bekliyor';
	$('giris-durum').textContent = metin;
	$('giris-durum').classList.toggle('hata', hata);
	$('giris-durum').classList.toggle('bekliyor', hal === 'mesgul' || hal === 'bekliyor');
}
function kapiCalindi(m) {
	bekleyenIstek = true;
	ekran('giris');
	girisFormu('bekliyor', m.anahtarGecersiz ? 'Anahtar geçersiz; izin bekleniyor…' : 'Kapıyı çaldın; izin bekleniyor…');
}
$('giris').addEventListener('submit', (e) => {
	e.preventDefault();
	girisAdi = $('ad').value.trim();
	if (!girisAdi) return;
	depoYaz('ad', girisAdi);
	girisFormu('mesgul', 'Kapı çalınıyor…');
	baglan();
});
// Bağlantı kapanınca sunucu isteği düşürür.
$('giris-iptal').addEventListener('click', () => {
	oturumuBitir('İstek geri çekildi.', false);
	$('ad').focus();
});
// Oturum başka sekmeye geçmişti: bu sekmede sürdür (öteki kapanır).
$('burada-devam').addEventListener('click', () => {
	girisFormu('mesgul', 'Bağlanılıyor…');
	baglan();
});

// ---------------------------------------------------------------- yenileme

// Sunucu yeni sürüme geçti: eski arayüz yeni sunucuyla konuşmasın diye sayfa yenilenir. Mesajlar tarayıcıya
// yazılmaz: yazılmakta olan ya da sunucuya ulaştığı bilinmeyen mesaj varsa yenileme onu bekler.
let yenilenecek = false;
function yenilemeyeBak() {
	if (!yenilenecek || durduruldu || gidenYazilar.length || $('metin').value.trim()) return false;
	durum('Sunucu güncellendi; sayfa yenileniyor…');
	sesiNotEt(true);
	gonder({ type: 'ses-cik' });
	durduruldu = true;
	setTimeout(sayfayiYenile, 600);
	return true;
}
function sayfayiYenile() {
	location.reload();
}

// Sesli kanaldayken sayfa yenilenirse ya da arka planda tarayıcı tarafından kapatılırsa (bazı telefonlarda sık
// olur) dönünce kanala kendiliğinden girilir. Öne gelince ve kanaldan çıkınca not silinir.
let donulecek = oturumAl('ses-devam'); // önceki sayfanın notu: { grup, kanal, zaman }; kanala girilene ya da vazgeçilene dek
function sesiNotEt(kapanacak = document.visibilityState === 'hidden') {
	if (yenilenecek && durduruldu) return;
	const not = sesKanal ? { grup: grup.id, kanal: sesKanal, zaman: Date.now() } : donulecek;
	oturumYaz('ses-devam', kapanacak ? not : null);
}
function seseGeriDon() {
	if (donulecek?.grup !== grup.id || Date.now() - donulecek.zaman > 10 * 60000 || !kanalBilgi(donulecek.kanal)) return;
	durum('Sesli kanala geri dönülüyor…');
	setTimeout(() => bagliyim && donulecek && sesAc(donulecek.kanal), 300);
}

// ---------------------------------------------------------------- gruplar
//
// Grupların listesi herkese açıktır; girmek için ad yazıp kapıyı çalmak gerekir. Adresin sonu grubu ve kanalı
// taşır: #<grup>/<kanal>. Her grubun anahtarı ayrıdır.

function adresOku() {
	const [g = '', k = ''] = location.hash.slice(1).split('/').map((x) => dene(() => decodeURIComponent(x)) || '');
	return { grup: g, kanal: k };
}
function adresYaz(kanal = '') {
	const yeni = '#' + grup.id + (kanal ? '/' + kanal : '');
	if (location.hash !== yeni) history.replaceState(null, '', yeni);
}

let gruplar = null; // son alınan liste
let gruplarNedeni = ''; // listeye neden dönüldü (ör. grup silindi)
async function gruplariYukle() {
	const yeni = await fetch('/gruplar', { cache: 'no-store' })
		.then((y) => (y.ok ? y.json() : null))
		.catch(() => null);
	if (yeni) gruplar = yeni.gruplar;
	if (acikEkran === 'gruplar') gruplariCiz(!yeni);
	if (acikEkran === 'giris') girisGrubunuCiz();
}
// Liste açık durdukça tazelenir (yeni açılan grup, içeridekilerin sayısı).
setInterval(() => {
	if (acikEkran === 'gruplar' && document.visibilityState === 'visible') gruplariYukle();
}, 4000);

function gruplariCiz(ulasilamadi = false) {
	const kap = $('gruplar');
	const odak = document.activeElement?.dataset.grup;
	kap.replaceChildren(
		...(gruplar || []).map((g) => {
			const burada = oturumVardi && g.id === grup.id;
			const bilgi = [burada ? 'buradasın' : depoOku('anahtar-' + g.id) && 'üyesin', g.cevrimici ? `${g.cevrimici} çevrimiçi` : 'çevrimiçi kimse yok'];
			const satir = el('a', 'grup-satir' + (burada ? ' aktif' : ''), avatarYap(g.ad), el('span', 'bilgi', el('b', null, g.ad), el('small', null, bilgi.filter(Boolean).join(' · '))));
			satir.href = '#' + g.id; // orta tık yeni sekmede açar: her sekme ayrı bir grupta olabilir
			satir.dataset.grup = g.id;
			return satir;
		}),
	);
	if (odak) [...kap.children].find((s) => s.dataset.grup === odak)?.focus();
	const [metin, hata] = ulasilamadi
		? ['Sunucuya ulaşılamadı; yeniden deneniyor…', true]
		: !gruplar
			? ['Gruplar alınıyor…', false]
			: gruplar.length
				? [gruplarNedeni, true]
				: ['Henüz grup yok. Sunucudaki gruplar klasörünün içinde açılan her klasör bir grup olur.', false];
	$('gruplar-durum').textContent = metin;
	$('gruplar-durum').classList.toggle('hata', hata);
}

function gruplariAc(neden = '') {
	cekmeceleriKapat();
	ekran('gruplar');
	gruplarNedeni = neden;
	gruplariCiz();
	return gruplariYukle();
}
$('grup-degistir').addEventListener('click', () => gruplariAc());
$('gruplar-kapat').addEventListener('click', () => ekran('uygulama'));
$('gruplara-don').addEventListener('click', () => {
	oturumuBitir();
	gruplariAc();
});
$('gruplar').addEventListener('click', (e) => {
	const id = e.target.closest('.grup-satir')?.dataset.grup;
	if (!id || e.ctrlKey || e.metaKey || e.shiftKey) return; // yeni sekmede/pencerede açılıyor
	e.preventDefault();
	if (!oturumVardi) return grubaGir(id);
	if (id === grup.id) return ekran('uygulama');
	const sonuclar = [sesKanal && 'sesli kanaldan çıkarsın', paylasimlarim.size && 'bu sekmede paylaştığın dosyalar indirilemez olur'].filter(Boolean);
	if (!sonuclar.length) return grubaGec(id);
	sor({
		baslik: 'Grup değiştir',
		metin: `Başka gruba geçince ${sonuclar.join(' ve ')}. İkisinde birden kalmak için grubu yeni sekmede aç.`,
		tamam: 'Geç',
		onay: () => grubaGec(id),
	});
});

// Grubun sayfası açılırken: anahtarı varsa doğrudan girilir, yoksa ad sorulur.
function grubaGir(id) {
	if (sunucu && sunucu.grup.id !== id) return grubaGec(id);
	grup = { id, ad: '' };
	anahtar = depoOku('anahtar-' + id);
	girisAdi = '';
	if (adresOku().grup !== id) adresYaz();
	girisEkraniAc();
	if (anahtar) {
		girisFormu('mesgul', 'Giriliyor…');
		baglan();
	} else $('ad').focus();
}
// Bu sayfada başka bir gruba girilmişti: yenisi sayfa baştan yüklenerek açılır.
function grubaGec(id) {
	history.replaceState(null, '', '#' + id);
	sayfayiYenile();
}
window.addEventListener('hashchange', () => {
	const { grup: id, kanal } = adresOku();
	if (id !== grup.id) sayfayiYenile();
	else if (oturumVardi) kanalSec(kanal);
});

// Açılış: adresteki grup, yoksa son girilen; anahtarı varsa doğrudan girilir. Değilse liste.
async function ilkGrubuAc() {
	const adresteki = adresOku().grup;
	const id = adresteki || depoOku('grup');
	if (depoOku('anahtar-' + id)) return grubaGir(id);
	await gruplariAc();
	if (!adresteki || acikEkran !== 'gruplar' || !gruplar) return;
	if (gruplar.some((g) => g.id === adresteki)) grubaGir(adresteki);
	else gruplariAc('Adresteki grup artık yok.');
}
