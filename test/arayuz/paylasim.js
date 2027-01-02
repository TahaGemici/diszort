// Ekran ve ses paylaşımı: ekranlı, ekransız.
'use strict';

const { bekle, denetle, girisli } = require('./sahte');

const EKRANSIZ = { yayin: { goruntu: false, ses: true } };
const EKRANLI = { yayin: { goruntu: true, ses: true } };

// Kanalda bora ve zeynep de var.
async function kanalda() {
	const s = await girisli();
	await s.seseGir(['bora', 'zeynep']);
	await s.teklifEt('zeynep');
	return s;
}
const yayinVar = (s) => s.w.eval('yayinVar()');
// Sunucuya bildirilen paylaşım: 'ekran+ses', 'ekran', 'ses' ya da '' (bitti).
const bildirilen = (s) => {
	const { yayin } = s.son('yayin');
	return [yayin?.goruntu && 'ekran', yayin?.ses && 'ses'].filter(Boolean).join('+');
};
// O kişiye giden iz.
const gidenSes = (s, ad) => s.es(ad).pc.tr[1].sender.track;
const gidenEkran = (s, ad) => s.es(ad).pc.tr[2].sender.track;
const herkese = (s, giden, iz) => ['bora', 'zeynep'].every((ad) => giden(s, ad) === iz);

const benimKart = (s) => s.d.querySelector('#yayinlar .yayin-kart.ben');
const kartDugmesi = async (s, metin) => {
	s.dugme(metin, benimKart(s)).click();
	await bekle(40);
};
const dugmeGorunur = (s, metin) => !s.dugme(metin, benimKart(s)).hidden;

module.exports = {
	// Ekransız paylaşım da bir ekran paylaşımıdır: görüntü yakalanmaya devam eder, yalnızca gönderilmez.
	'ekransız paylaşım: yalnızca ses gider; ekran yeniden seçilmeden gösterilir, gizlenir': async () => {
		const s = await kanalda();
		await s.paylas('Ekransız paylaş');
		const [ekran, ses] = s.oc.ekranIzleri;
		const { video, audio, systemAudio } = s.oc.ekranSecenek;
		denetle('sekme önerilir; ses işlenmeden, bu sayfanınki hariç istenir', video.displaySurface === 'browser' && systemAudio === 'include' && audio.echoCancellation === false && audio.restrictOwnAudio === true, JSON.stringify(s.oc.ekranSecenek));
		denetle('ses herkese, ekran kimseye gider; mikrofon yerinde', bildirilen(s) === 'ses' && herkese(s, gidenSes, ses) && herkese(s, gidenEkran, null) && s.es('bora').pc.tr[0].sender.track === s.oc.sonIz, bildirilen(s));
		denetle('ekran saniyede bir kareyle yakalanmaya devam eder', ekran.readyState === 'live' && ekran.kisit.frameRate.max === 1, JSON.stringify(ekran.kisit));
		denetle('kartımda önizleme yok', /Ekransız paylaşıyorsun/.test(benimKart(s).textContent) && benimKart(s).querySelector('video').hidden, benimKart(s).textContent);
		s.seslidekiler({ taha: EKRANSIZ, bora: {}, zeynep: {} });
		const canli = s.d.querySelector('#ses-kanallari .ses-uyesi[data-ad="taha"] .canli');
		denetle('kanal listesinde CANLI; kişi sayısı değişmez', /Ekransız/.test(canli.title) && s.hepsi('#ses-kanallari .ses-uyesi').length === 3 && /3\/10/.test(s.dugme('Sesli Sohbet', s.id('ses-kanallari')).textContent));
		await bekle(250);
		denetle('ses geldikçe kartım ışır', benimKart(s).classList.contains('ses-var') && parseInt(benimKart(s).querySelector('.cubuk > div').style.width, 10) > 0);

		await kartDugmesi(s, 'Ekranı göster');
		denetle('ekran yeniden seçilmeden herkese gider, 120 kareye kadar', bildirilen(s) === 'ekran+ses' && herkese(s, gidenEkran, ekran) && s.oc.ekranSayisi === 1 && ekran.kisit.frameRate.max === 120);
		denetle('kartımda önizleme ve kaç kişinin izlediği', !benimKart(s).querySelector('video').hidden && /Ekranını paylaşıyorsun · 2\/2 kişi izliyor/.test(benimKart(s).textContent), benimKart(s).textContent);
		s.gelsin({ type: 'izle', from: 'bora', izle: false });
		await bekle(30);
		denetle('görüntüyü kapatana yalnızca ses gider', !gidenEkran(s, 'bora') && gidenEkran(s, 'zeynep') === ekran && herkese(s, gidenSes, ses) && /1\/2 kişi izliyor/.test(benimKart(s).textContent), benimKart(s).textContent);
		await s.paylas('Ekranı gizle');
		denetle('gizlenince ekran kimseye gitmez, ses ve yakalama sürer', bildirilen(s) === 'ses' && herkese(s, gidenEkran, null) && herkese(s, gidenSes, ses) && ekran.readyState === 'live');
		s.gelsin({ type: 'izle', from: 'bora', izle: true });
		await bekle(20);
		denetle('gizliyken izlemeye dönene de gitmez', !gidenEkran(s, 'bora'));
		await kartDugmesi(s, 'Durdur');
		denetle('durdurunca hepsi bırakılır', bildirilen(s) === '' && herkese(s, gidenSes, null) && ses.readyState === 'ended' && ekran.readyState === 'ended' && !benimKart(s) && !s.gorunur('yayinlar'));
	},

	// Tarayıcı izi hemen takmaz, süren anlaşmanın bitmesini bekler.
	'iz takılmayı beklerken gizlenen ekran, susturulan mikrofon kimsede takılı kalmaz': async () => {
		const s = await kanalda();
		await s.paylas('Ekransız paylaş');
		const mikrofonaBas = async () => {
			s.tikla('ben-mikrofon');
			await bekle(40);
		};
		await mikrofonaBas();
		const { tr } = s.es('bora').pc;
		const [ekran] = s.oc.ekranIzleri;
		const bekleyen = [];
		for (const { sender } of tr) {
			const tak = sender.replaceTrack;
			sender.replaceTrack = (iz) => new Promise((tamam) => bekleyen.push(() => tamam(tak(iz))));
		}
		await mikrofonaBas();
		await kartDugmesi(s, 'Ekranı göster');
		denetle('ikisi de takılmayı bekliyor', bekleyen.length === 2 && !tr[0].sender.track && !tr[2].sender.track && gidenEkran(s, 'zeynep') === ekran, String(bekleyen.length));
		await kartDugmesi(s, 'Ekranı gizle');
		await mikrofonaBas();
		for (const tak of bekleyen) await tak();
		denetle('vazgeçilince ikisi de geri alınır', !tr[0].sender.track && !tr[2].sender.track && ekran.readyState === 'live', String(bekleyen.length));

		tr[2].sender.replaceTrack = async () => {
			throw new Error('takılamadı');
		};
		await kartDugmesi(s, 'Ekranı göster');
		tr[2].sender.replaceTrack = async (iz) => void (tr[2].sender.track = iz);
		s.gelsin({ type: 'izle', from: 'bora', izle: true });
		await bekle(20);
		denetle('takılamayan iz sonra yeniden denenir', gidenEkran(s, 'bora') === ekran);
	},

	'başkasının paylaşımı: sesi yalnızca bende kısılır, görüntüsü kapatılır': async () => {
		const s = await kanalda();
		const { pc, yayin } = s.es('zeynep');
		const kart = () => s.d.querySelector('#yayinlar .yayin-kart[data-ad="zeynep"]');
		const gizliMi = (secici) => kart().querySelector(secici).hidden;
		const susturDugmesi = () => kart().querySelector('.yayin-ses button');
		pc.ontrack({ transceiver: pc.tr[1], track: pc.tr[1].receiver.track });
		s.seslidekiler({ taha: {}, bora: {}, zeynep: EKRANSIZ });
		denetle('ekransızda ses satırı var, görüntü alanı ve düğmesi yok; haber verilir', gizliMi('.yayin-sahne') && !gizliMi('.yayin-ses') && s.dugme('Görüntüyü kapat', kart()).hidden && /zeynep ekransız paylaşıyor/.test(s.durum()), kart().textContent + s.durum());
		denetle('kutusunda CANLI; sesi ayrı bir öğede çalar', s.kutu('zeynep').querySelector('.canli') && !yayin.oge.paused && !yayin.oge.muted);
		await bekle(250);
		denetle('sesi geldikçe kartı ışır', kart().classList.contains('ses-var'));
		susturDugmesi().click();
		await bekle(150);
		denetle('yalnızca bende susar, hatırlanır; kartı ışımaz', yayin.oge.muted && s.w.localStorage.getItem('yayin-sustur-zeynep') === '1' && kart().classList.contains('susturuldu') && !kart().classList.contains('ses-var') && s.gidenler('izle').every((m) => m.izle));
		susturDugmesi().click();
		denetle('susturma kalkar', !yayin.oge.muted && !s.w.localStorage.getItem('yayin-sustur-zeynep'));
		s.kaydir(kart().querySelector('.yayin-ses input.ses-seviye'), 40);
		denetle('yalnızca bende kısılır, hatırlanır', yayin.oge.volume === 0.4 && s.w.localStorage.getItem('yayin-seviye-zeynep') === '40', String(yayin.oge.volume));
		s.seslidekiler({ taha: {}, bora: {}, zeynep: EKRANLI });
		denetle('ekranını gösterince görüntü alanı açılır', !gizliMi('.yayin-sahne') && /ekranını gösteriyor/.test(s.durum()), s.durum());
		s.dugme('Görüntüyü kapat', kart()).click();
		denetle('görüntüyü kapatınca paylaşana söylenir, sesi sürer', s.son('izle').to === 'zeynep' && s.son('izle').izle === false && gizliMi('.yayin-sahne') && !gizliMi('.yayin-ses') && s.dugme('Görüntüyü aç', kart()));
		const kez = s.say('izle', 'zeynep');
		s.gelsin({ type: 'ses-kisi-girdi', kanal: 'sesli-sohbet', ad: 'zeynep', devam: true });
		denetle('paylaşan kopup dönünce yinelenir (o yokken söylenen ulaşmaz)', s.say('izle', 'zeynep') === kez + 1 && s.son('izle').izle === false);
		s.seslidekiler({ taha: {}, bora: {}, zeynep: {} });
		denetle('bitince kartı kalkar; sonraki paylaşımı yine izlenir', !kart() && s.es('zeynep').izliyorum && s.son('izle').izle === true && !yayin.olcer);
	},

	'ekran paylaşımı: tarayıcıdan durdurulur; ses ya da izin gelmezse': async () => {
		const s = await kanalda();
		await s.paylas('Ekranını paylaş');
		const [ekran, ses] = s.oc.ekranIzleri;
		denetle('ekran ve sesi gider, seçim bir türe zorlanmaz', bildirilen(s) === 'ekran+ses' && herkese(s, gidenEkran, ekran) && herkese(s, gidenSes, ses) && !s.oc.ekranSecenek.video.displaySurface && !ekran.kisit);
		ekran.bitir();
		await bekle(20);
		denetle('tarayıcının "Paylaşımı durdur"u ikisini de bitirir', bildirilen(s) === '' && ses.readyState === 'ended' && herkese(s, gidenEkran, null) && herkese(s, gidenSes, null));

		await s.paylas('Ekranını paylaş');
		const [ekran2, ses2] = s.oc.ekranIzleri;
		ses2.bitir();
		await bekle(20);
		denetle('yalnızca sesi kesilirse ekran sürer', bildirilen(s) === 'ekran' && herkese(s, gidenEkran, ekran2) && herkese(s, gidenSes, null) && !dugmeGorunur(s, 'Ekranı gizle'));
		await s.paylas('Paylaşımı durdur');
		await s.paylas('Ekransız paylaş');
		s.oc.ekranIzleri[1].bitir();
		await bekle(20);
		denetle('ekransızda sesi kesilince paylaşım biter', bildirilen(s) === '' && !benimKart(s) && s.oc.ekranIzleri[0].readyState === 'ended');

		s.oc.ekranSesiVer = false;
		const once = s.say('yayin');
		await s.paylas('Ekransız paylaş');
		denetle('sesi seçilmeyen ekransız paylaşım başlamaz, söylenir', s.say('yayin') === once && s.oc.ekranIzleri[0].readyState === 'ended' && /Ses gelmedi/.test(s.durum()), s.durum());
		await s.paylas('Ekranını paylaş');
		denetle('sessiz ekran gizlenemez (gidecek bir şey kalmazdı)', bildirilen(s) === 'ekran' && !dugmeGorunur(s, 'Ekranı gizle'));
		await kartDugmesi(s, 'Durdur');
		s.oc.ekranReddet = true;
		await s.paylas('Ekranını paylaş');
		denetle('seçtirmeden reddeden tarayıcıda (masaüstü kipindeki telefon) söylenir, düğme gizlenir', !s.gorunur('yayin-ac') && /izin vermiyor/.test(s.durum()), s.durum());
	},

	'Windows programına ekranın seçilmekte olduğu, bitince ya da vazgeçilince de bittiği haber verilir': async () => {
		const s = await girisli({ program: 'windows' });
		await s.seseGir([]);
		const haberler = async (tur) => {
			s.oc.programa.length = 0;
			await s.paylas(tur);
			return s.oc.programa.join();
		};
		const beklenen = 'ekran-seciliyor,ekran-secildi';
		denetle('seçilince', (await haberler('Ekranını paylaş')) === beklenen && yayinVar(s), s.oc.programa.join());
		await kartDugmesi(s, 'Durdur');
		s.oc.ekranReddet = true;
		denetle('vazgeçilince', (await haberler('Ekransız paylaş')) === beklenen && !yayinVar(s), s.oc.programa.join());
	},

	'ekran paylaşımı sunmayan tarayıcıda (çoğu telefon) düğmesi ve ayarları gizli': async () => {
		const [yok, var_] = [await girisli({ ekranYok: true }), await girisli()];
		denetle('ekran paylaşamayan tarayıcıda paylaş düğmesi gizli', !yok.gorunur('yayin-ac') && var_.gorunur('yayin-ac'));
		yok.tikla('ben-ayarlar');
		var_.tikla('ben-ayarlar');
		denetle('ayarlarında paylaşım seçenekleri de', !yok.gorunur('ayar-paylasim') && var_.gorunur('ayar-paylasim'));
	},

	'ekranı sessiz paylaşan tarayıcıda (Safari) ekransız paylaşım ve sesin kalitesi sunulmaz': async () => {
		const s = await girisli({ ekranSessiz: true });
		await s.seseGir([]);
		s.tikla('yayin-ac');
		denetle('ekransız paylaşım yok, ekranın sessiz gideceği yazar', !s.dugme('Ekransız paylaş', s.id('yayin-menu')) && /sessiz paylaşır/.test(s.id('yayin-menu').textContent), s.id('yayin-menu').textContent);
		await s.paylas('Ekranını paylaş');
		denetle('ekran paylaşılır', bildirilen(s) === 'ekran' && /bu tarayıcıda sessiz/.test(s.durum()), s.durum());
		s.tikla('ben-ayarlar');
		denetle('paylaşılan sesin kalitesi ayarlarda yok', !s.gorunur('ayar-paylasim'));
	},
};
