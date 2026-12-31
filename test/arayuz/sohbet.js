// Yazılı kanallar: mesajlar, geçmiş, gönderme, okunmamışlar, resim büyüteci, kanal ekleme/silme, sohbeti temizleme.
'use strict';

const { KANALLAR, bekle, denetle, girisli, mesaj, saat, uyusun } = require('./sahte');

const aralik = (bas, son) => Array.from({ length: son - bas + 1 }, (_, i) => mesaj(bas + i));
const RESIM = { id: 'b'.repeat(24), ad: 'resim.png', boyut: 2048, tur: 'image/png' };
const resimAlinmis = (s) => s.w.eval(`alinanlar.set('${RESIM.id}', { dosya: null, url: 'blob:sahte/resim', disk: false, onizleme: true })`);

module.exports = {
	'mesajlar: gruplama, gün ayırıcı, bahsetme, bağlantı, resim; başka kanalın okunmamışları': async () => {
		const s = await girisli();
		const { d } = s;
		const ogle = new Date(saat.simdi).setHours(12, 0, 0, 0);
		resimAlinmis(s);
		s.gecmis([
			mesaj(1, 'selam', { zaman: ogle }),
			mesaj(2, 'ikinci mesaj', { zaman: ogle + 100000 }),
			mesaj(3, '@taha duyuyor musun https://ornek.com/a?b=1.', { zaman: ogle + 3600000 }),
			mesaj(4, '', { zaman: ogle + 3610000, dosya: RESIM }),
		]);
		const [, ikinci, ucuncu, ...kalan] = s.hepsi('#mesajlar .mesaj');
		denetle('art arda mesajlar gruplanır, saati yanda; gün ayrılır', kalan.length === 1 && ikinci.classList.contains('gruplu') && !ucuncu.classList.contains('gruplu') && ikinci.querySelector('.yan-saat') && s.hepsi('#mesajlar .gun').length === 1);
		denetle('bahseden mesaj ve bahsetme vurgulanır', s.hepsi('#mesajlar .bahsetme').length === 1 && s.hepsi('#mesajlar .bahsediliyor').length === 1 && ucuncu.classList.contains('bahsediliyor'));
		const a = ucuncu.querySelector('.metin a');
		denetle('bağlantı yeni sekmede açılır, sondaki nokta dışında', a.getAttribute('href') === 'https://ornek.com/a?b=1' && a.target === '_blank' && /noopener/.test(a.rel), a.outerHTML);
		denetle('alınmış resmin önizlemesi görünür', d.querySelector('#mesajlar img.onizleme'));
		s.yazi(5, '<img src=x onerror=alert(1)>');
		denetle('mesaj HTML olarak çalışmaz', !d.querySelector('#mesajlar .metin img') && s.yazilar().at(-1) === '<img src=x onerror=alert(1)>', s.yazilar().at(-1));

		const kanal = (ad) => s.dugme(ad, s.id('yazi-kanallari'));
		s.yazi(6, 'başka kanal', { kanal: 'muhabbet' });
		denetle('başka kanalın mesajı rozette ve sekme başlığında', kanal('muhabbet').querySelector('.rozet') && d.title.startsWith('(1)'), d.title);
		kanal('muhabbet').click();
		denetle('kanala geçince geçmişi istenir, rozet kalkar', s.metin('kanal-ad') === 'muhabbet' && s.son('gecmis').kanal === 'muhabbet' && !d.title.startsWith('('), d.title);
		const once = s.say('gecmis');
		kanal('genel').click();
		denetle('yanıtı gelmemiş istek yeni kanalınkini engellemez', s.say('gecmis') === once + 1 && s.son('gecmis').kanal === 'genel');
	},

	'gönderme: Enter; IME ile yazarken göndermez': async () => {
		const s = await girisli();
		const kutu = s.id('metin');
		await s.gonder('merhaba dünya');
		denetle('gönderilir, kutu boşalır', s.son('yazi').metin === 'merhaba dünya' && s.son('yazi').kanal === 'genel' && !kutu.value, JSON.stringify(s.son('yazi')));
		kutu.value = 'kanji';
		s.tus('Enter', kutu, { isComposing: true });
		denetle('IME ile yazarken Enter göndermez', kutu.value === 'kanji' && s.say('yazi') === 1);
		s.tus('Enter', kutu);
		denetle('Enter gönderir', s.say('yazi') === 2 && s.son('yazi').metin === 'kanji');
		s.gelsin({ type: 'hata', message: 'Sunucuda bir hata oldu; tekrar dene.' });
		denetle('sunucunun hatası kırmızı yazar', /bir hata oldu/.test(s.durum()) && s.id('durum').classList.contains('hata'), s.durum());
	},

	// jsdom'da yerleşim yok: ölçüler taklit.
	'yeni mesajda dibe inilir, yukarı kaydıran bölünmez': async () => {
		const s = await girisli();
		const alan = s.id('mesaj-alani');
		const olcu = { yukseklik: 2000, gorunen: 500, yer: 1500 };
		const dip = () => olcu.yukseklik - olcu.gorunen;
		Object.defineProperties(alan, {
			scrollHeight: { get: () => olcu.yukseklik },
			clientHeight: { get: () => olcu.gorunen },
			scrollTop: { get: () => olcu.yer, set: (v) => (olcu.yer = Math.max(0, Math.min(v, dip()))) },
		});
		const kaydir = (yer) => {
			olcu.yer = yer;
			alan.dispatchEvent(new s.w.Event('scroll'));
		};
		kaydir(1500);
		olcu.gorunen = 300; // ses kartı ya da telefonun klavyesi açıldı: dip aşağıda kaldı, kaydırma olayı gelmedi
		olcu.yukseklik += 40;
		s.yazi(1);
		await bekle(20);
		denetle('alan küçülünce de yeni mesajda dibe inilir', olcu.yer === dip() && !s.gorunur('yeni-mesaj'), JSON.stringify(olcu));
		kaydir(900);
		olcu.yukseklik += 40;
		s.yazi(2);
		await bekle(20);
		denetle('yukarı kaydıran bölünmez, "yeni mesaj" düğmesi çıkar', olcu.yer === 900 && s.gorunur('yeni-mesaj'), JSON.stringify(olcu));
		kaydir(dip() - 30);
		denetle('dibe dönünce düğme kaybolur', !s.gorunur('yeni-mesaj'));
	},

	'resim büyüteci: uzun resim tam genişlikte; Esc ve telefonun geri tuşu kapatır': async () => {
		const s = await girisli();
		const { w } = s;
		const [b, resim] = [s.id('buyutec'), s.id('buyutec-resim')];
		resimAlinmis(s);
		s.yazi(1, '', { dosya: RESIM });
		Object.defineProperties(s.id('buyutec-kaydir'), { clientWidth: { value: 1334 }, clientHeight: { value: 788 } });
		const ac = async (en, boy) => {
			s.d.querySelector('#mesajlar img.onizleme').click();
			Object.defineProperties(resim, { naturalWidth: { value: en, configurable: true }, naturalHeight: { value: boy, configurable: true } });
			resim.dispatchEvent(new w.Event('load'));
			await bekle(10);
		};
		await ac(600, 4200);
		denetle('önizlemeye tıklayınca açılır, geçmişe girdi ekler (geri tuşu siteden çıkarmasın)', s.gorunur('buyutec') && resim.src === 'blob:sahte/resim' && w.history.state?.buyutec, resim.src);
		denetle('uzun dikey resim tam genişlikte, kaydırılabilir', b.classList.contains('tam') && b.classList.contains('buyuyebilir') && s.gorunur('buyutec-boy'), b.className);
		resim.click();
		denetle('resme dokununca ekrana sığdırılır', s.gorunur('buyutec') && !b.classList.contains('tam'), b.className);
		s.esc();
		await bekle(50);
		denetle('Esc kapatır, geçmişteki girdi geri alınır', !s.gorunur('buyutec') && !w.history.state?.buyutec);
		await ac(1600, 900);
		denetle('yatay resim sığdırılmış açılır, büyütme düğmesi yok', s.gorunur('buyutec') && !b.classList.contains('tam') && !s.gorunur('buyutec-boy'), b.className);
		w.history.back();
		await bekle(50);
		denetle('geri tuşu kapatır', !s.gorunur('buyutec'));
	},

	'kanal ekleme ve silme': async () => {
		const s = await girisli();
		s.tikla('yazi-ekle');
		denetle('ekleme penceresi yazmaya hazır açılır', s.gorunur('pencere') && /Yazılı kanal ekle/.test(s.metin('pencere-baslik')) && s.d.activeElement === s.id('pencere-girdi'), s.metin('pencere-baslik'));
		s.onayla('duyurular');
		denetle('kanal eklenir', !s.gorunur('pencere') && s.son('kanal-ekle').tur === 'yazi' && s.son('kanal-ekle').ad === 'duyurular', JSON.stringify(s.son('kanal-ekle')));
		s.tikla('ses-ekle');
		denetle('sesli kanalın penceresi', /Sesli kanal ekle/.test(s.metin('pencere-baslik')));
		s.esc();
		denetle('Escape kapatır', !s.gorunur('pencere') && s.say('kanal-ekle') === 1);
		s.d.querySelector('#yazi-kanallari .kanal-sil').click();
		denetle('silmeden önce sorulur', s.gorunur('pencere') && !s.gorunur('pencere-girdi') && s.metin('pencere-tamam') === 'Sil' && !s.say('kanal-sil'));
		s.onayla();
		denetle('onaylanınca silinir', s.son('kanal-sil').kanal === 'genel');
	},

	'grup penceresi: veritabanının boyu, sohbeti temizleme': async () => {
		const s = await girisli();
		s.tikla('grup-ayar-ac');
		denetle('açılınca bilgi istenir', s.gorunur('grup-ayar') && s.metin('grup-ayar-baslik') === 'lise' && s.say('sunucu-bilgi') === 1);
		s.gelsin({ type: 'sunucu-bilgi', veritabani: 5 * 1048576 + 300000, mesaj: 1234, dosya: 12, bosAlan: 8 * 1024 ** 3, surum: 'v9' });
		const sayilar = ['vt-boyut', 'vt-mesaj', 'vt-bos'].map(s.metin).join(' · ');
		denetle('veritabanının boyu, mesaj sayısı, boş alan', sayilar === '5,3 MB · 1.234 · 8 GB', sayilar);
		denetle('tümü ya da bir yazılı kanal seçilir', [...s.id('temizle-kanal').options].map((o) => o.value).join() === ',genel,muhabbet');
		s.id('temizle-kanal').value = 'genel';
		s.id('temizle-gun').value = '1';
		s.tikla('temizle');
		const soru = s.metin('pencere-metin');
		denetle('neyin silinip neyin kalacağı söylenip sorulur', s.gorunur('pencere') && /#genel kanalındaki 1 günden eski mesajlar/.test(soru) && /Beyaz liste, kanallar ve ayarlar değişmez/.test(soru), soru);
		s.onayla();
		denetle('onaylanınca istenir', s.son('sohbet-temizle').kanal === 'genel' && s.son('sohbet-temizle').gun === 1, JSON.stringify(s.son('sohbet-temizle')));
		s.yazi(1);
		s.gelsin({ type: 'sohbet-temizlendi', kanal: '', once: 0, ad: 'bora', silinen: 1234 });
		denetle('temizlenince mesajlar ekrandan kalkar, kimin temizlediği yazar', !s.yazilar().length && /Henüz mesaj yok/.test(s.metin('mesajlar')) && /bora sohbeti temizledi/.test(s.durum()), s.durum());
		s.esc();
		denetle('Escape kapatır', !s.gorunur('grup-ayar'));
	},

	'yeniden bağlanınca geçmiş: kopukken silinenler gider, kaçırılanlar gelir, arada boşluk kalmaz': async () => {
		const s = await girisli();
		s.gecmis(aralik(1, 3));
		await s.kopsun();
		await s.hazir();
		s.gecmis(aralik(3, 3));
		denetle('kopukken silinen mesajlar yeniden bağlanınca ekrandan kalkar', s.yazilar().join() === 'm3', s.yazilar().join());
		await s.kopsun();
		await s.hazir();
		s.gecmis([]);
		denetle('kopukken sohbetin tamamı silinmişse ekran boşalır', s.yazilar().length === 0 && /Henüz mesaj yok/.test(s.metin('mesajlar')), s.yazilar().join());

		s.yazi(40);
		await s.kopsun();
		await s.hazir();
		s.yazi(43); // geçmiş yanıtından önce, canlı
		s.gecmis(aralik(40, 43));
		denetle('canlı mesaj geçmişten önce gelse de aradaki mesajlar kaybolmaz', s.yazilar().join() === 'm40,m41,m42,m43', s.yazilar().join());

		await s.kopsun();
		await s.hazir();
		s.yazi(200);
		s.gecmis(aralik(40, 200));
		denetle('kopukken bir sayfadan çok mesaj geldiyse eskiler bırakılır (görünmeyen boşluk kalmaz)', s.yazilar()[0] === 'm151' && s.yazilar().length === 50 && s.gorunur('daha-eski'), `${s.yazilar()[0]} (${s.yazilar().length})`);
	},

	'kopukken biri adını değiştirdiyse elde eski adıyla mesajı kalmaz': async () => {
		const s = await girisli();
		const duran = aralik(1, 80);
		const adlar = () => [...new Set(s.hepsi('#mesajlar .mesaj-ust .ad').map((e) => e.textContent))].join();
		const hepsiniOku = () => {
			s.tikla('daha-eski');
			s.gecmis(duran, 31);
			denetle('hepsi görünür', s.yazilar().length === 80 && !s.gorunur('daha-eski'), String(s.yazilar().length));
		};
		s.gecmis(duran);
		hepsiniOku();
		await s.kopsun();
		await s.hazir();
		s.gecmis(duran);
		denetle('kimse değişmediyse eskiler durur', s.yazilar().length === 80);
		await s.kopsun();
		for (const m of duran) m.ad = 'Boran';
		await s.hazir({ beyazListeAdlari: ['taha', 'Boran'] });
		s.gecmis(duran);
		denetle('değiştiyse eskiler bırakılır, görülenler yeni mesaj sayılmaz', s.yazilar().length === 50 && !s.gorunur('yeni-mesaj'), String(s.yazilar().length));
		hepsiniOku();
		denetle('yeni adıyla gelirler', adlar() === 'Boran', adlar());
	},

	'"daha eski": bitince düğme gizlenir, geç gelen eski sayfa araya girmez': async () => {
		const s = await girisli();
		s.gecmis(aralik(1, 50));
		denetle('tam 50 mesajlı kanalda "daha eski" görünmez', !s.gorunur('daha-eski'));
		// Bu sırada silinmiş olabilir: boş sayfa da "bitti" demektir.
		s.w.eval("kanalSec('muhabbet'); kanalSec('genel')");
		s.gecmis(aralik(1, 60));
		denetle('daha eskisi varken düğme görünür', s.gorunur('daha-eski') && s.yazilar()[0] === 'm11');
		s.tikla('daha-eski');
		denetle('daha eski sayfa istendi', s.son('gecmis').once === 11, JSON.stringify(s.son('gecmis')));
		s.gelsin({ type: 'gecmis', kanal: 'genel', once: 11, mesajlar: [], ilk: 11 });
		denetle('boş gelen eski sayfa: düğme gizlenir', !s.gorunur('daha-eski') && s.yazilar().length === 50);

		const duran = aralik(1, 170);
		s.w.eval("kanalSec('muhabbet'); kanalSec('genel')");
		s.gecmis(duran.slice(0, 160));
		s.tikla('daha-eski'); // once: 111
		s.w.eval("kanalSec('muhabbet'); kanalSec('genel')");
		s.gecmis(duran, 111);
		s.gecmis(duran);
		denetle('kanaldan çıkıp dönünce eski isteğin sayfası araya girmez', s.yazilar()[0] === 'm121' && s.yazilar().length === 50, `${s.yazilar()[0]} (${s.yazilar().length})`);
	},

	'bahsetme ve bağlantıların sınırları': async () => {
		const s = await girisli();
		const ciz = (metin, ad = 'taha') => {
			s.w.eval(`benimAdim = ${JSON.stringify(ad)}`);
			s.yazi((ciz.id = (ciz.id || 100) + 1), metin);
			const e = s.hepsi('#mesajlar .mesaj').at(-1);
			return { metin: e.querySelector('.metin').textContent, isaretli: e.classList.contains('bahsediliyor'), bahsetme: s.hepsi('.bahsetme', e).map((x) => x.textContent).join(), adres: s.hepsi('a', e).map((x) => x.textContent).join() };
		};
		const bahseden = ['selam @taha.', '@taha-', '(@taha)', '@TAHA!', "@taha'nın", '@taha: bak', 'iki kez @taha @taha', '@taha…'];
		denetle('@ad: cümle noktalaması ve ek bahsetmeyi bozmaz', bahseden.every((x) => ciz(x).isaretli && ciz(x).metin === x), bahseden.filter((x) => !ciz(x).isaretli).join(' | '));
		const bahsetmeyen = ['@tahakan', '@taha.can', '@taha_2', 'a@taha.com', 'https://ornek.com/@taha', 'taha', '@tah'];
		denetle('@ad: başka ad, e-posta ve bağlantının içi bahsetme sayılmaz', bahsetmeyen.every((x) => !ciz(x).isaretli && ciz(x).metin === x), bahsetmeyen.filter((x) => ciz(x).isaretli).join(' | '));
		const ali = ciz('baksana @ali can, gelsene', 'Ali Can');
		denetle('boşluklu ada bahsetme', ali.isaretli && ali.bahsetme === '@ali can', JSON.stringify(ali));
		denetle('İ/ı içeren ada bahsetme', ciz('@İLKIN geldi', 'ilkın').bahsetme === '@İLKIN');
		const adresler = {
			'https://tr.wikipedia.org/wiki/Mersin_(il) güzel': 'https://tr.wikipedia.org/wiki/Mersin_(il)',
			'(bkz. https://ornek.com/a)': 'https://ornek.com/a',
			'https://ornek.com/a). sonra': 'https://ornek.com/a',
			'https://ornek.com/a[1], https://b.c/?x=(1)!': 'https://ornek.com/a[1],https://b.c/?x=(1)',
			'https://... ve http://': '',
			"https://ornek.com'da": 'https://ornek.com',
		};
		const yanlis = Object.entries(adresler).filter(([x, beklenen]) => ciz(x).adres !== beklenen || ciz(x).metin !== x);
		denetle('bağlantının sonu: kendi parantezi kalır, cümlenin noktalaması ve parantezi kalmaz', !yanlis.length, JSON.stringify(yanlis.map(([x]) => ciz(x).adres)));
	},

	'gitmeyen mesaj yazma kutusuna geri konur': async () => {
		const s = await girisli();
		const kutu = s.id('metin');
		s.gecmis(aralik(1, 2));
		await s.gonder('birinci');
		await s.gonder('ikinci');
		await s.gonder('üçüncü');
		s.yazi(3, 'birinci', { ad: 'taha' });
		kutu.value = 'bu arada yazılan';
		for (let i = 0; i < 2; i++) s.gelsin({ type: 'hata', message: 'Çok hızlı yazıyorsun; birkaç saniye bekle.', kod: 'yazi-red' });
		denetle('reddedilen mesajlar sırasıyla, yazılmakta olanın önüne geri konur', kutu.value === 'ikinci\nüçüncü\nbu arada yazılan', JSON.stringify(kutu.value));
		await s.gonder('beşinci');
		await s.gonder('altıncı');
		for (let i = 0; i < 2; i++) s.gelsin({ type: 'hata', message: 'Çok hızlı yazıyorsun; birkaç saniye bekle.', kod: 'yazi-red' });
		denetle('kutu boşken de sıra değişmez', kutu.value === 'beşinci\naltıncı', JSON.stringify(kutu.value));
		kutu.value = 'x'.repeat(2005);
		s.yolla('yazma');
		denetle('sınırı aşan metin gönderilmez, kesilmez', s.son('yazi').metin === 'altıncı' && kutu.value.length === 2005 && /5 fazla/.test(s.durum()));

		await s.gonder('ulaştı');
		await s.gonder('ulaşmadı');
		await s.kopsun();
		denetle('sonucu belli olmayan mesaj hemen geri konmaz', kutu.value === '');
		await s.hazir();
		s.gecmis([...aralik(1, 2), mesaj(3, 'birinci', { ad: 'taha' }), mesaj(4, 'ulaştı', { ad: 'taha' })]);
		denetle('bağlantı kopunca gitmeyen mesaj geri konur, ulaşan konmaz', kutu.value === 'ulaşmadı' && /geri kondu/.test(s.durum()), JSON.stringify(kutu.value));

		// Başka kanala geçilmişse o kanalın geçmişine bakılır; kanal silinmişse metin yine kaybolmaz.
		await s.gonder('genele');
		s.w.eval("kanalSec('muhabbet')");
		await s.kopsun();
		await s.hazir();
		denetle('gönderilen kanalın geçmişi de istendi', s.gidenler('gecmis').slice(-2).map((m) => m.kanal).sort().join() === 'genel,muhabbet');
		s.gecmis(aralik(1, 2));
		denetle('başka kanala gidemeyen mesaj da geri konur', kutu.value === 'genele', JSON.stringify(kutu.value));
		await s.gonder('muhabbete');
		await s.kopsun();
		await s.hazir({ kanallar: KANALLAR.filter((k) => k.id !== 'muhabbet') });
		denetle('kanalı silinen mesaj geri konur', kutu.value === 'muhabbete', JSON.stringify(kutu.value));
	},

	'sohbet temizlenince okunmamışlar': async () => {
		const s = await girisli();
		for (let i = 1; i <= 3; i++) s.yazi(i, undefined, { kanal: 'muhabbet' });
		const rozet = () => s.w.eval("okunmamis.get('muhabbet') || 0");
		s.gelsin({ type: 'sohbet-temizlendi', kanal: '', once: saat.simdi - 86400000, ad: 'bora', silinen: 9 });
		denetle('eskiler silinince okunmamışlar durur', rozet() === 3 && /1 günden eski/.test(s.durum()), String(rozet()));
		s.gelsin({ type: 'sohbet-temizlendi', kanal: '', once: 0, ad: 'bora', silinen: 9 });
		denetle('hepsi silinince okunmamışlar sıfırlanır', rozet() === 0, String(rozet()));
	},

	'bir haftası dolan mesajlar açık sayfadan sessizce kalkar': async () => {
		const s = await girisli();
		const once = (sa) => saat.simdi - sa * 3600000;
		s.gecmis(Array.from({ length: 60 }, (_, i) => mesaj(i + 1, undefined, { zaman: once(60 - i) })));
		denetle('daha eskisi istenebilir', s.gorunur('daha-eski') && s.yazilar().length === 50, String(s.yazilar().length));
		s.w.eval("durum(''); paylasimlarim.set('x', new File(['x'], 'a'))");
		s.gelsin({ type: 'sohbet-temizlendi', kanal: '', once: once(2.5), ad: '', silinen: 58 });
		denetle('süresi dolan mesaj ekrandan kalkar, daha eskisi istenmez', s.yazilar().join() === 'm59,m60' && !s.gorunur('daha-eski'), s.yazilar().join());
		denetle('kendiliğinden temizlik bildirim çıkarmaz', !s.durum());
		denetle('sunulan dosyalar sunucuya sorulur (mesajı silinen bırakılsın)', s.son('dosya-sun').idler.join() === 'x');
		s.gelsin({ type: 'sohbet-temizlendi', kanal: 'muhabbet', once: 0, ad: 'bora', silinen: 1 });
		denetle('başka kanalın temizliği açık kanala dokunmaz', s.yazilar().join() === 'm59,m60', s.yazilar().join());
	},

	'gün değişince "Bugün" ayırıcısı "Dün" olur': async () => {
		const s = await girisli();
		const ogle = new Date(saat.simdi).setHours(12, 0, 0, 0);
		s.gecmis([mesaj(1, 'dünkü', { zaman: ogle })]);
		uyusun(86400000);
		s.yazi(2, 'bugünkü', { zaman: ogle + 86400000 });
		await bekle(60000);
		const gunler = s.hepsi('#mesajlar .gun').map((x) => x.textContent).join();
		denetle('gün değişince eski ayırıcı "Dün" olur', gunler === 'Dün,Bugün' && !/Bugün/.test(s.d.querySelector('#mesajlar .saat').title), gunler);
	},

	'temizlik reddedilince düğme açılır, sunucu bilgisi bir kez istenir': async () => {
		const s = await girisli();
		s.tikla('grup-ayar-ac');
		s.id('temizle').disabled = true;
		const once = s.say('sunucu-bilgi');
		for (let i = 0; i < 3; i++) s.gelsin({ type: 'hata', message: 'Sunucuda bir hata oldu; tekrar dene.' });
		denetle('temizlik reddedilince düğme açılır, sunucu bilgisi bir kez istenir', !s.id('temizle').disabled && s.say('sunucu-bilgi') === once + 1, String(s.say('sunucu-bilgi') - once));
	},

	'silinen kanalın okunmamışları sekme başlığında kalmaz': async () => {
		const s = await girisli();
		for (let i = 1; i <= 2; i++) s.yazi(i, undefined, { kanal: 'muhabbet' });
		denetle('okunmamış sayısı sekme başlığında', s.d.title === '(2) lise · Diszort', s.d.title);
		s.gelsin({ type: 'kanallar', kanallar: KANALLAR.filter((k) => k.id !== 'muhabbet') });
		denetle('kanal silinince sayısı başlıktan gider', s.d.title === 'lise · Diszort', s.d.title);
		s.gelsin({ type: 'kanallar', kanallar: KANALLAR });
		denetle('aynı adla yeniden açılan kanal okunmuş başlar', !s.d.querySelector('#yazi-kanallari .rozet'));
	},
};
