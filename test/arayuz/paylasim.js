// Ekran ve ses paylaşımı: ekranlı, ekransız, ses aygıtından (Firefox, Safari); paylaşılan sesten kanaldakilerin çıkarılması.
'use strict';

const { bekle, denetle, girisli } = require('./sahte');

const MIK = { kind: 'audioinput', deviceId: 'mik-1', label: 'Dahili Mikrofon', groupId: 'a' };
const MONITOR = { kind: 'audioinput', deviceId: 'monitor-1', label: 'Monitor of Built-in Audio Analog Stereo', groupId: 'b' };
const MONITOR2 = { kind: 'audioinput', deviceId: 'monitor-2', label: 'Monitor of HDMI Output', groupId: 'c' };
const CIKIS = { kind: 'audiooutput', deviceId: 'cikis-1', label: 'Built-in Audio Analog Stereo', groupId: 'b' };
const CIKIS2 = { kind: 'audiooutput', deviceId: 'cikis-2', label: 'HDMI Output', groupId: 'c' };

const EKRANSIZ = { yayin: { goruntu: false, ses: true } };
const EKRANLI = { yayin: { goruntu: true, ses: true } };

// Kanalda bora ve zeynep de var. aygitlar: ekranın sesini vermeyen tarayıcıda (Firefox, Safari) ses aygıtları.
async function kanalda(aygitlar) {
	const s = await girisli();
	if (aygitlar) Object.assign(s.oc, { aygitlar, ekranSesiYok: true, ekranSesiVer: false });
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
		const s = await girisli({ program: true });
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

	'ses aygıtının seçimi (ekranın sesini vermeyen Firefox, Safari)': async () => {
		const s = await kanalda([MIK, MONITOR, MONITOR2]);
		const secim = s.id('ses-kaynagi-aygit');
		const secenekler = () => [...secim.options].map((o) => o.textContent).join(' | ');
		s.tikla('yayin-ac');
		const menu = s.id('yayin-menu');
		denetle('menü sesin aygıttan alınacağını söyler', /ses aygıtından/.test(s.dugme('Ekransız paylaş', menu).textContent) && /Monitor of/.test(menu.querySelector('p').textContent), menu.textContent);
		await s.paylas('Ekransız paylaş');
		denetle('hangi çıkışa çalındığı belli değilse sorulur; ekran seçtirilmez', s.gorunur('ses-kaynagi') && !s.oc.ekranSayisi);
		denetle('bilgisayarın sesleri başta, ilki seçili; mikrofon işaretli', secim.value === 'monitor-1' && /^Bilgisayarın sesi · Monitor of Built.* \| Bilgisayarın sesi · Monitor of HDMI.* \| Dahili Mikrofon · mikrofonun/.test(secenekler()) && !s.gorunur('ses-kaynagi-ipucu'), secenekler());
		s.d.querySelector('#ses-kaynagi [data-kapat]').click();
		await bekle(10);
		denetle('vazgeçilince başlamaz', !s.gorunur('ses-kaynagi') && !yayinVar(s) && !s.oc.aygitKisit);

		s.oc.aygitlar = [MIK, MONITOR, MONITOR2, CIKIS, CIKIS2];
		s.oc.aygitHata = 'NotAllowedError';
		await s.paylas('Ekransız paylaş');
		await bekle(40);
		denetle('aygıta izin verilmezse başlamaz, söylenir', !yayinVar(s) && /izin verilmedi/.test(s.durum()), s.durum());
		s.oc.aygitHata = '';

		s.oc.aygitlar = [MIK, { kind: 'audioinput', deviceId: 'usb-1', label: 'USB Ses Kartı', groupId: 'c' }];
		s.oc.etiketGizli = true;
		await s.paylas('Ekransız paylaş');
		await bekle(520); // izin için açılan giriş kapansın
		denetle('aygıt adları gizliyse bir kez izin istenir', s.oc.izinIstegi === 1 && /USB Ses Kartı/.test(secenekler()), secenekler());
		denetle('bilgisayarın sesi yoksa ipucu görünür, mikrofon olmayan seçilir', s.gorunur('ses-kaynagi-ipucu') && secim.value === 'usb-1', secim.value);
		s.esc();
		await bekle(10);
		denetle('Escape vazgeçer', !s.gorunur('ses-kaynagi') && !yayinVar(s));
		await s.paylas('Ekransız paylaş');
		s.tikla('ses-kaynagi-paylas');
		await bekle(40);
		denetle('seçilen aygıt paylaşılır, hatırlanır', bildirilen(s) === 'ses' && s.ayarlar().yayinAygitId === 'usb-1', JSON.stringify(s.ayarlar()));
	},

	// Bilgisayarın sesi, bu sayfanın çaldığı konuşmaları da içerir. Süzgeç: AudioWorklet + tahmin işçisi (web/yanki.js).
	'ses aygıtından paylaşım: kanaldakilerin sesi çıkarılıp gönderilir': async () => {
		const s = await kanalda([MIK, MONITOR, MONITOR2, CIKIS, CIKIS2]);
		const { w, oc } = s;
		const [bora, zeynep] = [s.es('bora'), s.es('zeynep')];
		const seviye = async (es, x) => {
			Object.assign(es.mik, x);
			w.eval('esSesUygula')(es);
			await bekle(10);
		};
		await seviye(bora, { seviye: 37 });
		await s.paylas('Ekransız paylaş');
		await bekle(40);
		const k = oc.aygitKisit;
		denetle('sayfanın çaldığı çıkışın sesi sorulmadan alınır: stereo, işlenmeden', !s.gorunur('ses-kaynagi') && k.deviceId.exact === 'monitor-1' && k.channelCount.ideal === 2 && !k.echoCancellation && !k.noiseSuppression && !k.autoGainControl, JSON.stringify(k));
		const [worklet, isci, cikis] = [oc.workletler.at(-1), oc.isciler.at(-1), oc.hedefIzleri.at(-1)];
		denetle('çıkarıcı kurulur: yakalanan ve 20 yuva girer, stereo çıkar', oc.workletModulu === '/yanki.js' && worklet.ad === 'yanki-cikarici' && worklet.secenek.numberOfInputs === 21 && worklet.secenek.outputChannelCount[0] === 2 && isci.adres === '/yanki.js' && isci.gelen[0].tur === 'kur' && isci.gelen[0].hiz === 48000);
		denetle('herkese çıkarıcının çıkışı gider, ekran gitmez', bildirilen(s) === 'ses' && herkese(s, gidenSes, cikis) && herkese(s, gidenEkran, null) && w.eval('yayin.hamSes') === oc.aygitIzi);
		denetle('kaynağı yazar, uyarı yok', /Monitor of/.test(s.durum()) && !/çıkarılamıyor/.test(s.durum()) && /Monitor of/.test(benimKart(s).querySelector('.yayin-metin').title), s.durum());

		// Referans: çalınan her ses, <audio>'su ne çalıyorsa o seviyede, kendi yuvasında (gecikmeleri ayrı olabilir).
		for (const { pc } of [bora, zeynep]) pc.ontrack({ transceiver: pc.tr[0], track: pc.tr[0].receiver.track });
		zeynep.pc.ontrack({ transceiver: zeynep.pc.tr[1], track: zeynep.pc.tr[1].receiver.track });
		await bekle(10);
		const { referans } = w.eval('yayin.cikarici');
		const yuvalar = () => [...referans.values()];
		const kazanc = (es) => referans.get(es.mik.oge.srcObject).kazanc.gain.value;
		denetle('üç ses (iki konuşma, bir paylaşım) ayrı yuvalarda, worklet\'in kendi girişinde', referans.size === 3 && new Set(yuvalar().map((r) => r.yuva)).size === 3 && yuvalar().every((r) => r.kazanc.baglanti.hedef === worklet && r.kazanc.baglanti.giris === 1 + r.yuva));
		denetle('çalındıkları seviyede', kazanc(bora) === 0.37 && kazanc(zeynep) === 1, `${kazanc(bora)} ${kazanc(zeynep)}`);
		await seviye(zeynep, { seviye: 40 });
		denetle('seviye değişince', kazanc(zeynep) === 0.4, String(kazanc(zeynep)));
		await seviye(zeynep, { susturuldu: true });
		denetle('susturulunca 0', kazanc(zeynep) === 0, String(kazanc(zeynep)));
		await seviye(zeynep, { susturuldu: false, seviye: 100 });
		bora.mik.oge.pause();
		denetle('durunca 0, susturma kalkınca eski seviyesi', kazanc(bora) === 0 && kazanc(zeynep) === 1, `${kazanc(bora)} ${kazanc(zeynep)}`);
		bora.mik.oge.play();
		denetle('yeniden çalınca döner', kazanc(bora) === 0.37, String(kazanc(bora)));

		// Sayfa, worklet ile işçinin arasında iletir.
		const ornek = { tur: 'ornek', m: new w.Float32Array(8), r: {} };
		worklet.port.onmessage({ data: ornek });
		denetle('worklet\'in örnekleri işçiye gider', isci.gelen.at(-1) === ornek);
		const suzgec = { tur: 'suzgec', yuva: 2, D0: 3500, w: new w.Float32Array(48), azalmaDb: 21.3 };
		isci.onmessage({ data: suzgec });
		const [tani] = s.tanilar('yayin-yanki');
		denetle('işçinin süzgeci worklet\'e gider, ilki teşhise yazılır', worklet.giden.at(-1) === suzgec && tani.yuva === 2 && tani.gecikmeMs === 73.4, JSON.stringify(tani));
		w.eval('sondaCal(yayin.cikarici)');
		denetle('yakalama gecikmesi sondayla ölçülür: ne zaman çalındığı worklet\'e söylenir', worklet.giden.at(-1).tur === 'sonda' && typeof worklet.giden.at(-1).t0 === 'number', JSON.stringify(worklet.giden.at(-1)));
		worklet.port.onmessage({ data: { tur: 'sonda', gecikme: 0.2154 } });
		denetle('ölçülen teşhise yazılır', s.tanilar('yakalama-gecikmesi')[0].ms === 215);

		const akis = bora.mik.oge.srcObject;
		const { yuva, kazanc: dugum } = referans.get(akis);
		bora.mik.oge.srcObject = null;
		w.eval('yankiReferansGuncelle()');
		const birakildi = (giden) => giden.some((v) => v.tur === 'yuva-bos' && v.yuva === yuva);
		denetle('giden sesin yuvası boşalır; worklet de işçi de unutur', referans.size === 2 && !dugum.baglanti && birakildi(worklet.giden) && birakildi(isci.gelen));
		bora.mik.oge.srcObject = akis;
		w.eval('yankiReferansGuncelle()');
		denetle('dönen ses boş bir yuva alır', referans.size === 3 && new Set(yuvalar().map((r) => r.yuva)).size === 3);

		const baglam = w.eval('baglam');
		const baglamOlsun = async (state) => {
			baglam.state = state;
			baglam.onstatechange();
			await bekle(10);
		};
		await baglamOlsun('suspended');
		denetle('ses bağlamı durunca aygıtın ham sesi gider (çıkarıcı susar)', herkese(s, gidenSes, oc.aygitIzi));
		await baglamOlsun('running');
		denetle('dönünce yine çıkarıcının çıkışı', herkese(s, gidenSes, cikis));
		oc.aygitIzi.bitir();
		await bekle(30);
		denetle('aygıt kapanınca paylaşım biter, söylenir', bildirilen(s) === '' && herkese(s, gidenSes, null) && !benimKart(s) && /Ses aygıtı kapandı/.test(s.durum()), s.durum());
		denetle('çıkarıcı da kapanır', isci.bitti && worklet.koptu && worklet.giden.some((v) => v.tur === 'bitir') && cikis.readyState === 'ended' && !w.eval('yayin.cikarici || yayin.hamSes'));
	},

	'ses aygıtı ve ekran birbirine sonradan eklenir, ayrı ayrı biter': async () => {
		const s = await kanalda([MIK, MONITOR, MONITOR2, CIKIS, CIKIS2]);
		await s.paylas('Ekransız paylaş');
		await bekle(40);
		const ses = gidenSes(s, 'bora');
		denetle('ses varken "Ses ekle" yok', dugmeGorunur(s, 'Ekranı göster') && !dugmeGorunur(s, 'Ses ekle'));
		await kartDugmesi(s, 'Ekranı göster');
		const [ekran] = s.oc.ekranIzleri;
		denetle('ekran bir kez, sessiz seçtirilir; ses değişmez', s.oc.ekranSayisi === 1 && s.oc.ekranSecenek.audio === false && bildirilen(s) === 'ekran+ses' && herkese(s, gidenEkran, ekran) && herkese(s, gidenSes, ses));
		await kartDugmesi(s, 'Ekranı gizle');
		denetle('gizlenince yakalama sürer', bildirilen(s) === 'ses' && herkese(s, gidenEkran, null) && ekran.readyState === 'live');
		await kartDugmesi(s, 'Ekranı göster');
		denetle('yeniden seçtirilmeden döner', s.oc.ekranSayisi === 1 && herkese(s, gidenEkran, ekran));
		ekran.bitir();
		await bekle(30);
		denetle('ekran tarayıcıdan durdurulunca ses sürer', bildirilen(s) === 'ses' && herkese(s, gidenEkran, null) && herkese(s, gidenSes, ses) && s.oc.aygitIzi.readyState === 'live');
		await kartDugmesi(s, 'Durdur');

		await s.paylas('Ekranını paylaş');
		const [ekran2] = s.oc.ekranIzleri;
		denetle('sessiz başlayan ekranda "Ses ekle" önerilir', bildirilen(s) === 'ekran' && dugmeGorunur(s, 'Ses ekle') && /Ses ekle/.test(s.durum()), s.durum());
		s.w.eval("ayar.cikisId = 'cikis-2'; yankiModulu = null");
		s.oc.workletYok = true;
		await s.paylas('Ses ekle');
		await bekle(20);
		denetle('ses ayarlarında seçili hoparlörünki sorulmadan alınır', !s.gorunur('ses-kaynagi') && s.oc.aygitKisit.deviceId.exact === 'monitor-2', JSON.stringify(s.oc.aygitKisit));
		denetle('AudioWorklet yoksa ham ses gider, kanaldakilerin çıkarılamadığı söylenir', bildirilen(s) === 'ekran+ses' && herkese(s, gidenSes, s.oc.aygitIzi) && herkese(s, gidenEkran, ekran2) && /çıkarılamıyor/.test(s.durum()) && s.id('durum').classList.contains('hata'), s.durum());
		denetle('ses gelince "Ses ekle" kalkar, "Ekranı gizle" gelir', !dugmeGorunur(s, 'Ses ekle') && dugmeGorunur(s, 'Ekranı gizle'));
		await kartDugmesi(s, 'Durdur');
		denetle('durdurunca ikisi de bırakılır', bildirilen(s) === '' && ekran2.readyState === 'ended' && s.oc.aygitIzi.readyState === 'ended' && !benimKart(s));
	},

	'ses aygıtı açılırken ya da tazelenirken durdurulan paylaşım sonradan başlamaz': async () => {
		const s = await girisli({ firefox: true });
		s.oc.ekranSesiYok = true;
		s.oc.ekranSesiVer = false;
		await s.seseGir();
		s.w.eval("aygitSesiniPaylas({ id: 'mon', ad: 'Monitor of X' })");
		await bekle(700);
		denetle('ses aygıtından paylaşılıyor', s.w.eval('yayin.aygit.id') === 'mon' && s.oc.aygitIzi.readyState === 'live');
		s.w.eval('yakalamayiTazele(900)');
		await bekle(50);
		s.w.eval('yayinDurdur()');
		await bekle(800);
		denetle('tazelenirken durdurulan paylaşım geri gelmez', !yayinVar(s) && s.oc.aygitIzi.readyState === 'ended');
		denetle('mikrofon yine açılır', s.oc.sonIz.readyState === 'live' && !!s.w.eval('mikrofon'));
		await s.w.eval('yayinBaslat(false)');
		s.w.eval("aygitSesiniPaylas({ id: 'mon', ad: 'Monitor of X' })");
		await bekle(50);
		s.w.eval('yayinDurdur()');
		await bekle(800);
		denetle('ses eklenirken durdurulan ekran paylaşımı sesle sürmez', !yayinVar(s) && s.oc.aygitIzi.readyState === 'ended');
	},

	'ekran paylaşımı sunmayan tarayıcıda (çoğu telefon) düğmesi ve ayarları gizli': async () => {
		const [yok, var_] = [await girisli({ ekranYok: true }), await girisli()];
		denetle('ekran paylaşamayan tarayıcıda paylaş düğmesi gizli', !yok.gorunur('yayin-ac') && var_.gorunur('yayin-ac'));
		yok.tikla('ben-ayarlar');
		var_.tikla('ben-ayarlar');
		denetle('ayarlarında paylaşım seçenekleri de', !yok.gorunur('ayar-paylasim') && var_.gorunur('ayar-paylasim'));
	},

	'Firefox: paylaşılan ses aygıtı mikrofondan önce açılır, gecikirse tazelenir': async () => {
		const s = await girisli({ firefox: true });
		const { oc, w } = s;
		await s.seseGir();
		const [konusma, paylasim] = s.es('bora').pc.tr.map((tr) => tr.sender);
		const ilkMik = oc.sonIz;
		oc.ekranSesiYok = true;
		oc.ekranSesiVer = false;
		// Ses FiiO'dan çıkıyor (varsayılan çıkış), mikrofon anakartta.
		oc.aygitlar = [
			{ kind: 'audioinput', deviceId: 'mik-1', label: 'Starship/Matisse HD Audio Controller Analog Stereo', groupId: 'a' },
			{ kind: 'audioinput', deviceId: 'monitor-1', label: 'Monitor of FIIO KA13 Pro', groupId: 'b' },
			{ kind: 'audioinput', deviceId: 'monitor-2', label: 'Monitor of Starship/Matisse HD Audio Controller Analog Stereo', groupId: 'a' },
			{ kind: 'audiooutput', deviceId: 'cikis-fiio', label: 'FIIO KA13 Pro', groupId: 'b' },
			{ kind: 'audiooutput', deviceId: 'cikis-dahili', label: 'Starship/Matisse HD Audio Controller Analog Stereo', groupId: 'a' },
		];
		// Aygıt, mikrofon kapalıyken açıldı; mikrofon ondan sonra geri alındı.
		const siraliAcildi = () => oc.gumSirasi.length === 2 && oc.gumSirasi[0].tur === 'aygit' && !oc.gumSirasi[0].mikAcik && oc.gumSirasi[1].tur === 'mik';
		const gidiyorlar = () => oc.aygitIzi.readyState === 'live' && oc.sonIz.readyState === 'live' && konusma.track === oc.sonIz && paylasim.track === oc.hedefIzleri.at(-1);
		oc.gumSirasi = [];
		await s.paylas('Ekransız paylaş');
		denetle('varsayılan çıkışın "Monitor"u sorulmadan seçilir; mikrofon önce bırakılır', !s.gorunur('ses-kaynagi') && ilkMik.readyState === 'ended' && konusma.track === null);
		await bekle(800);
		denetle('aygıt mikrofon kapalıyken açılır, mikrofon sonra geri alınır', siraliAcildi() && oc.aygitKisit.deviceId.exact === 'monitor-1' && gidiyorlar(), JSON.stringify(oc.gumSirasi));
		denetle('mikrofon susturulmuş görünmez', !s.gidenler('sessiz').some((m) => m.sessiz));

		const olc = (gecikme) => oc.workletler.at(-1).port.onmessage({ data: { tur: 'sonda', gecikme } });
		const ilkAygit = oc.aygitIzi;
		const yayinlar = s.say('yayin');
		oc.gumSirasi = [];
		olc(0.85);
		await bekle(860);
		denetle('yakalama gecikmesi yüksekse aynı sırayla yeniden açılır', ilkAygit.readyState === 'ended' && siraliAcildi() && gidiyorlar(), JSON.stringify(oc.gumSirasi));
		denetle('tazelenirken paylaşım bitmiş görünmez; teşhise yazılır', s.gidenler('yayin').slice(yayinlar).every((m) => m.yayin?.ses) && s.tanilar('yakalama-tazele')[0]?.ms === 850 && s.tanilar('yayin-aygit').map((v) => v.tazele).join() === 'false,true');
		olc(0.9);
		await bekle(700);
		denetle('2 dakika dolmadan yeniden tazelenmez', s.tanilar('yakalama-tazele').length === 1 && oc.aygitIzi.readyState === 'live');

		w.eval('yayinDurdur()');
		s.tikla('ben-mikrofon');
		await bekle(40);
		oc.gumSirasi = [];
		await s.paylas('Ekransız paylaş');
		await bekle(150);
		denetle('susturulmuşken beklemeden aygıt açılır, mikrofon alınmaz', oc.gumSirasi.map((x) => x.tur).join() === 'aygit' && w.eval('!!yayin.ses'), JSON.stringify(oc.gumSirasi));
	},
};
