// Grup listesi, giriş, kapıdakiler ve üyeler, kopan bağlantı, oturumun devri, yeni sürüm.
'use strict';

const { ANAHTAR, GIRILMIS, GRUPLAR, bekle, denetle, girisli, hazirIletisi, kur, mesaj } = require('./sahte');

module.exports = {
	'giriş: grup seçilir, kapı çalınır, kabul edilince girilir': async () => {
		const s = kur();
		const { d, w } = s;
		await bekle(20);
		const [lise, aile] = s.hepsi('#gruplar .grup-satir');
		denetle('açılışta gruplar listelenir; ad sorulmaz, bağlanılmaz', s.gorunur('grup-secimi') && !s.gorunur('giris') && !s.gorunur('gruplar-kapat') && !s.gorunur('uygulama') && !s.oc.ws);
		denetle('grup adı HTML olarak çalışmaz; çevrimiçi sayısı yazar', aile.querySelector('b').textContent === '<b>aile</b>' && /2 çevrimiçi/.test(lise.textContent) && /çevrimiçi kimse yok/.test(aile.textContent), lise.textContent + aile.textContent);
		lise.click();
		denetle('grup seçilince yalnızca ad sorulur', s.gorunur('giris') && !s.gorunur('grup-secimi') && d.activeElement === s.id('ad') && s.metin('giris-grup') === 'lise' && s.hepsi('#giris input').length === 1);
		await s.kapiyiCal('taha');
		denetle('kapı seçilen grupta, anahtarsız çalınır', s.oc.ws.url.endsWith('/rtc?grup=g1') && s.son('giris').ad === 'taha' && !s.son('giris').anahtar, s.oc.ws.url);
		s.gelsin({ type: 'bekleniyor', anahtarGecersiz: false });
		denetle('izin beklenir, vazgeçilebilir', /Kapıyı çaldın/.test(s.metin('giris-durum')) && s.id('ad').disabled && s.gorunur('giris-iptal'), s.metin('giris-durum'));
		s.gelsin(hazirIletisi(['taha', 'bora'], { beyazListeAdlari: ['taha', 'bora', 'deniz'] }));
		await bekle(40);
		denetle('uygulama açılır, anahtar grubun adına saklanır', s.gorunur('uygulama') && !s.gorunur('giris-ekrani') && w.localStorage.getItem('anahtar-g1') === ANAHTAR && w.localStorage.getItem('grup') === 'g1');
		denetle('grubun adı solda ve sekme başlığında, adreste grup ve kanal', s.metin('grup-ad') === 'lise' && d.title === 'lise · Diszort' && w.location.hash === '#g1/genel', d.title + w.location.hash);
		denetle('kanallar çizilir, ilk yazılı kanalın geçmişi istenir', s.hepsi('#yazi-kanallari .kanal-satir').length === 2 && s.hepsi('#ses-kanallari .kanal-satir').length === 2 && s.metin('kanal-ad') === 'genel' && s.son('gecmis').kanal === 'genel');
		const cevrimdisi = s.hepsi('#uye-listesi .uye.cevrimdisi');
		denetle('üyeler: çevrimdışı olan ayrı; kaç kişi, kaç kişilik', cevrimdisi.length === 1 && /deniz.*çevrimdışı/s.test(cevrimdisi[0].textContent) && s.metin('uye-sayi') === '2' && /3\/10/.test(s.metin('beyaz-liste')), s.metin('beyaz-liste'));
		denetle('kendinden başkası atılabilir', s.hepsi('#uye-listesi .uye').length === 3 && s.hepsi('#uye-listesi .uye-at').length === 2);
	},

	'kapıyı çalanlar, üyeyi atma, kişi sınırı': async () => {
		const s = await girisli();
		const kart = () => s.d.querySelector('#istekler .istek');
		s.gelsin({ type: 'giris-istegi', id: 'i1', ad: 'deniz', kayitli: true });
		denetle('kapıyı çalan sorulur; kayıtlı adda eski anahtarın iptal olacağı yazar', /deniz/.test(kart().textContent) && /anahtarı iptal/.test(kart().querySelector('.uyari').textContent), kart().textContent);
		s.hepsi('button', kart())[0].click();
		denetle('kabul gönderilir, kart kapanır', s.son('giris-karari').id === 'i1' && s.son('giris-karari').kabul === true && !kart());
		s.gelsin({ type: 'giris-istegi', id: 'i2', ad: 'kerem', kayitli: false });
		denetle('yeni adda uyarı yok', !kart().querySelector('.uyari'));
		s.hepsi('button', kart())[1].click();
		denetle('ret gönderilir', s.son('giris-karari').id === 'i2' && s.son('giris-karari').kabul === false);
		for (const kayitli of [true, false]) s.gelsin({ type: 'giris-istegi', id: 'i3', ad: 'deniz', kayitli });
		denetle('kapıdaki adın sahibi adını değiştirince uyarı kalkar, istek ikilenmez', s.hepsi('#istekler .istek').length === 1 && !kart().querySelector('.uyari') && s.hepsi('button', kart()).length === 2, s.metin('istekler'));

		s.d.querySelector('#uye-listesi .uye-at').click();
		denetle('atmadan önce sorulur', s.gorunur('pencere') && /bora/.test(s.metin('pencere-metin')) && !s.say('at'), s.metin('pencere-metin'));
		s.onayla();
		denetle('onaylanınca atılır', s.son('at').ad === 'bora');

		s.tikla('limit-cok');
		denetle('sınır artırılır', s.son('kisi-limiti').deger === 11);
		s.gelsin({ type: 'kimler', kimler: ['taha'], beyazListeAdlari: ['taha', 'bora'], maxKullanici: 11 });
		denetle('gösterge güncellenir', /2\/11/.test(s.metin('beyaz-liste')), s.metin('beyaz-liste'));
		s.tikla('limit-az');
		denetle('sınır azaltılır', s.son('kisi-limiti').deger === 10);
	},

	'ad değiştirme: kendi kartından; kart, liste ve eski mesajlar yeni adı gösterir': async () => {
		const s = await girisli();
		const yazanlar = () => s.hepsi('#mesajlar .mesaj:not(.gruplu)').map((e) => e.querySelector('.avatar').textContent + ' ' + e.querySelector('.ad').textContent).join();
		s.gecmis([mesaj(1, 'selam', { ad: 'taha' }), mesaj(2, 'devamı', { ad: 'taha' }), mesaj(3, 'merhaba')]);
		s.tikla('ad-degistir');
		const girdi = s.id('pencere-girdi');
		denetle('pencere şimdiki adla, yazmaya hazır açılır', s.gorunur('pencere') && girdi.value === 'taha' && s.d.activeElement === girdi && girdi.selectionEnd === 4 && girdi.maxLength === 32, girdi.outerHTML);
		s.onayla(' Kerem Ç. ');
		denetle('sunucudan istenir, o onaylamadan değişmez', s.son('ad-degistir').ad === 'Kerem Ç.' && s.metin('ben-ad') === 'taha', JSON.stringify(s.son('ad-degistir')));
		const satir = s.d.querySelector('#mesajlar .mesaj');
		s.gelsin({ type: 'ad-degisti', eski: 'taha', yeni: 'Kerem Ç.' });
		s.gelsin({ type: 'kimler', kimler: ['bora', 'Kerem Ç.'], beyazListeAdlari: ['Kerem Ç.', 'bora'], maxKullanici: 10 });
		denetle('kart ve üye listesi', s.metin('ben-ad') === 'Kerem Ç.' && s.metin('ben-avatar') === 'K' && s.metin('uye-listesi').includes('Kerem Ç. (sen)') && s.hepsi('#uye-listesi .uye-at').length === 1, s.metin('uye-listesi'));
		denetle('eski mesajlar; baştan çizilmezler (çalan video kesilmesin)', yazanlar() === 'K Kerem Ç.,B bora' && satir.isConnected && s.yazilar().length === 3, yazanlar());
		denetle('ad saklanır; kendime haber verilir', s.w.localStorage.getItem('ad') === 'Kerem Ç.' && s.durum() === 'Yeni adın: Kerem Ç.', s.durum());

		s.yazi(4, '@kerem ç. baksana, @taha');
		denetle('bahsedilince yeni ad vurgulanır', s.hepsi('#mesajlar .bahsetme').map((e) => e.textContent).join() === '@kerem ç.', s.hepsi('#mesajlar .bahsetme').length);
		await s.gonder('yeni adımla');
		s.yazi(5, 'yeni adımla', { ad: 'Kerem Ç.' });
		denetle('yeni adımla yazdığım benim sayılır', !s.w.eval('gidenYazilar.length') && !s.hepsi('#mesajlar .mesaj').at(-1).classList.contains('yeni'));

		s.gelsin({ type: 'yaziyor', kanal: 'genel', ad: 'bora' });
		s.gelsin({ type: 'ad-degisti', eski: 'bora', yeni: 'deniz' });
		denetle('başkasınınki haber verilir; mesajlarında ve "yazıyor"da yeni adı yazar', s.durum() === 'bora adını değiştirdi: deniz' && yazanlar() === 'K Kerem Ç.,D deniz,K Kerem Ç.' && /^deniz yazıyor/.test(s.metin('yaziyor')) && s.metin('ben-ad') === 'Kerem Ç.', `${s.durum()} | ${yazanlar()} | ${s.metin('yaziyor')}`);

		s.gelsin({ type: 'hata', message: 'Bu ad uygun değil; başka bir ad seç.' });
		denetle('sunucu kabul etmezse nedeni söylenir, ad değişmez', /uygun değil/.test(s.durum()) && s.metin('ben-ad') === 'Kerem Ç.');
	},

	'ad değişikliğinin haberi gelmeden bağlantı koparsa dönünce öğrenilir': async () => {
		const s = await girisli();
		s.gecmis([mesaj(1, 'selam', { ad: 'taha' })]);
		await s.seseGir([]);
		s.tikla('ad-degistir');
		s.onayla('kerem');
		await s.gonder('yoldaki');
		await s.kopsun();
		s.gelsin(hazirIletisi(['kerem', 'bora'], { ad: 'kerem' }));
		await bekle(20);
		s.gecmis([mesaj(1, 'selam', { ad: 'kerem' }), mesaj(2, 'yoldaki', { ad: 'kerem' })]);
		denetle('kart, ses kartındaki satır ve mesajlar yeni adla', s.metin('ben-ad') === 'kerem' && /^K?kerem \(sen\)/.test(s.metin('ben-ses-satir')) && s.d.querySelector('#mesajlar .ad').textContent === 'kerem', s.metin('ben-ses-satir'));
		denetle('kopmadan gönderilen mesaj benim sayılır, geri konmaz', !s.id('metin').value && !s.w.eval('gidenYazilar.length'), s.id('metin').value);
	},

	'bağlantı kopunca uygulamada kalınır; sesli kanala kaldığı yerden devam edilir': async () => {
		const s = await girisli();
		await s.seseGir(['bora', 'zeynep']);
		await s.teklifEt('zeynep');
		const sesSuruyor = () => s.oc.pcler.length === 2 && s.oc.acikPc() === 2 && s.w.eval('esler.size') === 2;
		const donus = s.kopsun();
		denetle('uygulamada kalınır, ses bağlantıları kapanmaz', !s.gorunur('giris-ekrani') && s.gorunur('baglanti-durumu') && sesSuruyor());
		await donus;
		denetle('yeniden girişte sürdürülecek sesli kanal söylenir', s.son('giris').ses === 'sesli-sohbet' && s.son('giris').anahtar === ANAHTAR, JSON.stringify(s.son('giris')));
		const once = s.oc.wsler.length;
		s.gelsin({ type: 'giris-red', message: 'Çok sık deneme; 1 saniye sonra tekrar dene.', kod: 'fren', bekle: 100 });
		denetle('giriş freninde de uygulamada kalınır', !s.gorunur('giris-ekrani') && sesSuruyor());
		await bekle(1500);
		denetle('fren bitince yeniden denenir', s.oc.wsler.length === once + 1, `${once} → ${s.oc.wsler.length}`);
		await s.hazir({ beyazListeAdlari: ['taha', 'bora', 'zeynep'] });
		denetle('geri gelince kanala devam edilir', s.son('ses-gir').devam === true && s.son('ses-gir').kanal === 'sesli-sohbet', JSON.stringify(s.son('ses-gir')));
		s.sesGirdi(['bora', 'zeynep'], 'sesli-sohbet', true);
		await bekle(40);
		denetle('ses bağlantıları yeniden kurulmaz', sesSuruyor());
	},

	// Telefon uyandığında TCP bağlantısı sessizce kopmuş olabilir; tarayıcı fark etmez.
	'sayfa öne gelince sunucu yoklanır: yanıtsız bağlantı yenilenir, ses sürer': async () => {
		const s = await girisli();
		await s.seseGir();
		const [once, pingler] = [s.oc.wsler.length, s.say('ping')];
		s.gorunurluk('visible');
		denetle('öne gelince yoklanır', s.say('ping') === pingler + 1, `${pingler} → ${s.say('ping')}`);
		await bekle(10000);
		denetle('yanıt veren bağlantı korunur', s.oc.wsler.length === once);
		s.oc.sunucuSustu = true;
		s.gorunurluk('visible');
		await bekle(8000);
		denetle('yanıtsız bağlantı yenilenir, ses bağlantısı kapanmaz', s.oc.wsler.length === once + 1 && s.oc.acikPc() === 1 && s.son('giris').ses === 'sesli-sohbet');
		await s.hazir();
		denetle('kanala devam edilir', s.son('ses-gir').devam === true);

		s.gorunurluk('hidden');
		const not = JSON.parse(s.w.sessionStorage.getItem('ses-devam'));
		denetle('arka plana geçerken sesli kanal not edilir (tarayıcı sayfayı kapatırsa dönülsün)', not.kanal === 'sesli-sohbet' && not.grup === 'g1');
		s.gorunurluk('visible');
		denetle('öne gelince not silinir', !s.w.sessionStorage.getItem('ses-devam'));
	},

	'oturum başka sekmeye geçince kendiliğinden geri alınmaz; atılınca anahtar silinir': async () => {
		const s = await girisli();
		s.gelsin({ type: 'oturum-devralindi', message: 'Bu hesapla başka bir sekmede ya da cihazda girildi.' });
		denetle('devirde giriş ekranı, "Bu sekmede devam et"', s.gorunur('giris-ekrani') && s.gorunur('burada-devam') && !s.gorunur('gir'));
		const once = s.oc.wsler.length;
		await bekle(1200);
		denetle('kendiliğinden yeniden bağlanılmaz', s.oc.wsler.length === once);
		s.tikla('burada-devam');
		await bekle(30);
		denetle('istenince yeniden bağlanılır', s.oc.wsler.length === once + 1);
		await s.hazir();
		denetle('uygulama yine açılır', s.gorunur('uygulama') && !s.gorunur('giris-ekrani'));
		s.gelsin({ type: 'atildi', message: 'Gruptan atıldın; tekrar izin iste.' });
		denetle('atılınca anahtar silinir, nedeni giriş ekranında yazar', !s.w.localStorage.getItem('anahtar-g1') && s.gorunur('giris-ekrani') && !s.gorunur('uygulama') && /atıldın/.test(s.metin('giris-durum')), s.metin('giris-durum'));
	},

	'yeni sürümde sayfa yenilenir; yazılan ya da yoldaki mesaj varken beklenir': async () => {
		const s = await girisli();
		const depolar = () => JSON.stringify([{ ...s.w.localStorage }, { ...s.w.sessionStorage }]);
		await s.seseGir();
		await s.gonder('yoldaki-mesaj');
		await s.kopsun();
		s.id('metin').value = 'taslak-mesaj';
		await s.hazir({ surum: 'v2' });
		await bekle(700);
		denetle('ulaştığı bilinmeyen mesaj varken yenilenmez, ses sürer', s.oc.yenileme === 0 && s.son('ses-gir').devam === true);
		s.gecmis([mesaj(1, 'yoldaki-mesaj', { ad: 'taha' })]);
		await bekle(700);
		denetle('taslak varken yenilenmez', s.oc.yenileme === 0);
		await s.gonder('taslak-mesaj');
		denetle('mesajlar tarayıcıya yazılmaz', !/-mesaj/.test(depolar()), depolar());
		s.yazi(2, 'taslak-mesaj', { ad: 'taha' });
		await bekle(700);
		denetle('mesaj yerine ulaşınca yenilenir, sesli kanal not edilir', s.oc.yenileme === 1 && /"kanal":"sesli-sohbet"/.test(s.w.sessionStorage.getItem('ses-devam')) && s.oc.gonderilen.at(-1).type === 'ses-cik', String(s.w.sessionStorage.getItem('ses-devam')));
	},

	'bekleyen bir şey yoksa yeni sürümde hemen yenilenir': async () => {
		const s = await girisli();
		await s.kopsun();
		await s.hazir({ surum: 'v2' });
		await bekle(700);
		denetle('bekleyen bir şey yoksa yeni sürümde hemen yenilenir', s.oc.yenileme === 1);
	},

	'grup listesi içerideyken de açılır; başka gruba geçince sayfa baştan açılır': async () => {
		const s = await girisli();
		const { w } = s;
		const satirlar = () => s.hepsi('#gruplar .grup-satir');
		const listeAcik = () => s.gorunur('giris-ekrani') && s.gorunur('grup-secimi');
		denetle('anahtarı olan gruba kendiliğinden girer', s.son('giris').anahtar === ANAHTAR && s.son('giris').ad === '' && !listeAcik());
		s.w.eval("kanalSec('muhabbet')");
		denetle('kanal grubun adına saklanır, adrese yazılır', w.location.hash === '#g1/muhabbet' && w.localStorage.getItem('kanal-g1') === 'muhabbet', w.location.hash);
		s.tikla('grup-degistir');
		await bekle(20);
		denetle('grup listesi içerideyken açılır, bağlantı sürer', listeAcik() && s.gorunur('uygulama') && s.oc.wsler.length === 1 && s.oc.ws.readyState === 1);
		denetle('bulunulan grup işaretli', satirlar()[0].classList.contains('aktif') && /buradasın/.test(satirlar()[0].textContent) && !satirlar()[1].classList.contains('aktif'));
		s.esc();
		denetle('Escape gruba döner', !listeAcik());
		s.tikla('grup-degistir');
		await s.kopsun();
		await s.hazir();
		denetle('liste açıkken yeniden bağlanınca liste kapanmaz', listeAcik());
		satirlar()[0].click();
		denetle('bulunulan grup seçilince gruba dönülür', !listeAcik() && s.oc.yenileme === 0);
		await s.seseGir();
		s.tikla('grup-degistir');
		satirlar()[1].click();
		denetle('seslideyken başka grup onay ister', s.gorunur('pencere') && /sesli kanaldan çıkarsın/.test(s.metin('pencere-metin')) && s.oc.yenileme === 0, s.metin('pencere-metin'));
		s.esc();
		denetle('vazgeçince listede kalınır', listeAcik() && !s.gorunur('pencere'));
		w.eval('sesKapat()');
		satirlar()[1].click();
		denetle('başka gruba geçince sayfa o grupla baştan açılır', s.oc.yenileme === 1 && w.location.hash === '#g2', w.location.hash);
	},

	'grup listesi boşken ve sunucuya ulaşılamazken; kapıyı açan olmayınca': async () => {
		const s = kur({ gruplar: [] });
		await bekle(20);
		denetle('grup yoksa nasıl açılacağı yazar', /Henüz grup yok/.test(s.metin('gruplar-durum')), s.metin('gruplar-durum'));
		s.oc.gruplar = null;
		await s.w.eval('gruplariYukle()');
		denetle('sunucuya ulaşılamazsa söylenir', /ulaşılamadı/.test(s.metin('gruplar-durum')) && s.id('gruplar-durum').classList.contains('hata'));
		s.oc.gruplar = GRUPLAR;
		await s.w.eval('gruplariYukle()');
		denetle('ulaşılınca liste gelir, uyarı kalkar', s.hepsi('.grup-satir').length === 2 && !s.metin('gruplar-durum'));
		s.hepsi('.grup-satir')[1].click();
		denetle('grubun adı girişte de HTML olarak çalışmaz', s.metin('giris-grup') === '<b>aile</b>');
		s.tikla('gruplara-don');
		denetle('girişten listeye dönülür', s.gorunur('grup-secimi') && !s.gorunur('giris'));
		s.hepsi('.grup-satir')[1].click();
		await s.kapiyiCal('taha');
		const g = s.oc.gonderilen.at(-1);
		denetle('ad, seçilen gruba gider', g.type === 'giris' && g.ad === 'taha' && s.oc.ws.url.endsWith('?grup=g2'), JSON.stringify(g));
		s.gelsin({ type: 'bekleniyor', anahtarGecersiz: false });
		denetle('kapıyı çalan bekler, vazgeçebilir', /Kapıyı çaldın/.test(s.metin('giris-durum')) && s.id('ad').disabled && s.gorunur('giris-iptal'), s.metin('giris-durum'));
		s.gelsin({ type: 'giris-red', kod: 'zaman-asimi', message: 'Kimse yanıt vermedi; biraz sonra tekrar dene.' });
		denetle('kapıyı açan olmazsa söylenir, yeniden denenebilir', /Kimse yanıt vermedi/.test(s.metin('giris-durum')) && !s.id('ad').disabled && s.d.activeElement === s.id('ad') && !s.id('gir').disabled);
	},

	'adresteki grup; silinen grup': async () => {
		const s = kur({ depo: { ...GIRILMIS, 'anahtar-g9': 'x' }, url: 'https://chat.deneme/#g9/oyun' });
		await bekle(40);
		denetle('adresteki grup son girilenden önce gelir', s.oc.ws.url.endsWith('?grup=g9') && s.oc.gonderilen[0].anahtar === 'x');
		s.gelsin({ type: 'giris-red', kod: 'grup-yok', message: 'Bu grup artık yok.' });
		await bekle(20);
		denetle('silinen gruptan listeye dönülür, nedeni yazar', s.gorunur('grup-secimi') && /artık yok/.test(s.metin('gruplar-durum')) && s.hepsi('.grup-satir').length === 2);
		denetle('üyesi olunan grup listede belli', /üyesin/.test(s.d.querySelector('.grup-satir').textContent));
		s.d.querySelector('.grup-satir').click();
		await bekle(20);
		denetle('listeden üyesi olunan gruba ad sorulmadan girilir', s.oc.ws.url.endsWith('?grup=g1') && s.oc.gonderilen.at(-1).anahtar === ANAHTAR);
		const t = kur({ url: 'https://chat.deneme/#yok' });
		await bekle(20);
		denetle('adresteki grup yoksa liste ve nedeni', t.gorunur('grup-secimi') && /artık yok/.test(t.metin('gruplar-durum')) && !t.oc.ws);
	},

	'uygulamalar: ziyaretçinin sistemi en üstte; programı olmayana önerilmez': async () => {
		for (const [sistem, beklenen] of [
			['Windows NT 10.0; Win64; x64', 'windows,linux'],
			['X11; Linux x86_64', 'linux,windows'],
		]) {
			const s = kur({ sistem });
			await bekle(20);
			s.dugme('Uygulamayı indir', s.id('grup-secimi')).click();
			const bolumler = s.hepsi('#uygulamalar [data-sistem]').map((b) => b.dataset.sistem).join();
			denetle(sistem, s.gorunur('uygulamalar') && bolumler === beklenen, bolumler);
		}
		for (const sistem of ['Macintosh; Intel Mac OS X 10_15_7', 'Linux; Android 10; K', 'X11; CrOS x86_64 14541.0.0']) {
			const s = kur({ sistem });
			await bekle(20);
			denetle(sistem, s.gorunur('grup-secimi') && s.hepsi('.uygulamalar-ac').every((d) => d.hidden));
		}
		const s = await girisli();
		s.dugme('Uygulamayı indir', s.id('kanal-panosu')).click();
		denetle('grubun içinden de açılır; sunucunun adresi yazar', s.gorunur('uygulamalar') && s.metin('sunucu-adresi') === 'https://chat.deneme' && s.metin('linux-komutu').endsWith('./diszort https://chat.deneme'), s.metin('linux-komutu'));
	},

	'Firefox geri çevrilir: programı, programı olmayana Chrome önerilir; Edge, Safari, iPhone girer': async () => {
		const firefox = (sistem) => ({ userAgent: `Mozilla/5.0 (${sistem}; rv:153.0) Gecko/20100101 Firefox/153.0`, vendor: '' });
		const safari = (sistem) => ({ userAgent: `Mozilla/5.0 (${sistem}) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15`, vendor: 'Apple Computer, Inc.' });
		for (const [tarayici, program] of [
			[firefox('Windows NT 10.0; Win64; x64'), 'Windows programını indir'],
			[firefox('X11; Linux x86_64'), 'chmod +x diszort'],
			[firefox('Android 16; Mobile')],
			[firefox('Macintosh; Intel Mac OS X 10.15')],
		]) {
			const s = kur({ tarayici, depo: GIRILMIS });
			await bekle(40);
			const kart = s.id('tarayici-olmaz');
			denetle(tarayici.userAgent, !kart.hidden && !s.gorunur('grup-secimi') && !s.gorunur('giris') && !s.oc.ws && /bu sayfayı Chrome'da aç/i.test(kart.textContent), kart.textContent);
			denetle('programı varsa önerilir', kart.querySelectorAll('[data-sistem]').length === (program ? 1 : 0) && (!program || (kart.textContent.includes(program) && /Uygulamayı indir/.test(kart.textContent))), kart.textContent);
		}
		const edge = { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36 Edg/158.0.0.0' };
		const mac = safari('Macintosh; Intel Mac OS X 10_15_7'); // iPad de kendini böyle tanıtır
		const iphone = { ...safari('iPhone; CPU iPhone OS 26_0 like Mac OS X'), maxTouchPoints: 5 };
		const iphoneFirefox = { ...iphone, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/153.0 Mobile/15E148 Safari/605.1.15' };
		for (const tarayici of [edge, mac, iphone, iphoneFirefox]) {
			const s = kur({ tarayici });
			await bekle(20);
			denetle('girer: ' + tarayici.userAgent, s.gorunur('grup-secimi') && !s.gorunur('tarayici-olmaz'));
		}
	},

	'programın penceresinde: indirme düğmesi yok, sunucu değiştirilir, yeniler haber verilir': async () => {
		const sekme = await girisli();
		denetle('sekmede: indirme düğmesi var, sunucu değiştirilmez', sekme.hepsi('.uygulamalar-ac').every((d) => !d.hidden) && !sekme.gorunur('sunucu-degistir'));
		for (const program of ['windows', 'linux']) {
			const s = await girisli({ program });
			denetle(program, s.hepsi('.uygulamalar-ac').every((d) => d.hidden) && s.gorunur('sunucu-degistir'));
			s.tikla('sunucu-degistir');
			s.yazi(1);
			s.yazi(2, 'benimki', { ad: 'taha' });
			s.gelsin({ type: 'giris-istegi', id: 'i1', ad: 'ali' });
			denetle('programa söylenir', s.oc.programa.join() === 'sunucu-degistir,haber,haber', s.oc.programa.join());
		}
	},

	'karşıdan ses çıkmayan bağlantı bırakılıp yeniden denenir': async () => {
		const s = await girisli();
		await s.kopsun();
		const once = s.oc.wsler.length;
		denetle('yeniden bağlanıyor', /bağlanılıyor/.test(s.metin('baglanti-durumu')));
		await bekle(20000);
		denetle('15 sn içinde yanıt gelmeyen bağlantı bırakılıp yeniden denenir', s.oc.wsler.length > once, String(s.oc.wsler.length - once));
	},

	'kapıda beklerken bağlantı yoklanır': async () => {
		const s = kur({ url: 'https://chat.deneme/#g1' });
		await bekle(20);
		denetle('adresteki grubun girişi doğrudan açılır', s.gorunur('giris') && s.metin('giris-grup') === 'lise');
		await s.kapiyiCal('deniz');
		s.gelsin({ type: 'bekleniyor', anahtarGecersiz: false });
		s.oc.sunucuSustu = true;
		s.gorunurluk('visible');
		denetle('kapıda beklerken de bağlantı yoklanır', s.oc.gonderilen.at(-1).type === 'ping');
		await bekle(6000);
		denetle('kapıda beklerken bağlantı ölmüşse söylenir', /Bağlantı koptu/.test(s.metin('giris-durum')) && !s.id('gir').disabled, s.metin('giris-durum'));
	},

	'bağlantı yokken yapılanlar sessizce kaybolmaz': async () => {
		const s = await girisli();
		const izleler = () => s.gidenler('izle', 'bora').map((m) => m.izle).join();
		await s.seseGir();
		s.tikla('grup-ayar-ac');
		s.gelsin({ type: 'sunucu-bilgi', veritabani: 1, mesaj: 1, dosya: 0, bosAlan: 0, surum: 'v1' });
		await s.kopsun();
		s.w.eval("izlemeAyarla(esler.get('bora'), false)");
		s.tikla('temizle');
		s.onayla();
		denetle('bağlantı yokken sohbet temizlenmez, söylenir; düğme kilitlenmez', s.say('sohbet-temizle') === 0 && /bağlı değilsin/.test(s.durum()) && !s.id('temizle').disabled, s.durum());
		s.w.eval("durum(''); kanalEkleIste('yazi')");
		s.onayla('duyurular');
		denetle('bağlantı yokken kanal eklenmez, söylenir', s.say('kanal-ekle') === 0 && /bağlı değilsin/.test(s.durum()), s.durum());
		const bilgiSayisi = s.say('sunucu-bilgi');
		await s.hazir();
		denetle('bağlantı gelince açık sunucu penceresi tazelenir', s.say('sunucu-bilgi') === bilgiSayisi + 1);
		const once = izleler();
		s.sesGirdi(['bora'], 'sesli-sohbet', true);
		await bekle(20);
		denetle('bağlantı yokken kapatılan görüntü, dönünce paylaşana söylenir', izleler() === (once ? once + ',' : '') + 'false', izleler());
	},

	'anahtarla açılış: sunucu yokken ve giriş freninde yeniden denenir': async () => {
		const s = kur({ depo: GIRILMIS });
		await bekle(50);
		// Sunucu kapalıyken açıldı: bağlantı kopunca kendiliğinden yeniden denenir.
		s.oc.ws.close();
		await bekle(1500);
		denetle('anahtarla açılışta sunucu yoksa yeniden denenir', s.oc.wsler.length >= 2, String(s.oc.wsler.length));
		// Giriş freni: söylenen süre kadar bekleyip yeniden dener.
		s.gelsin({ type: 'giris-red', message: 'Çok sık deneme; 1 saniye sonra tekrar dene.', kod: 'fren', bekle: 200 });
		await bekle(80);
		denetle('frende giriş ekranında geri sayım', /yeniden denenecek/.test(s.metin('giris-durum')), s.metin('giris-durum'));
		const once = s.oc.wsler.length;
		// Sayfa öne gelse (ya da ağ değişse) de frenin söylediği bekleme kısaltılmaz.
		s.d.dispatchEvent(new s.w.Event('visibilitychange'));
		await bekle(200);
		denetle('frende öne gelmek beklemeyi kısaltmaz', s.oc.wsler.length === once, `${once} → ${s.oc.wsler.length}`);
		await bekle(1500);
		denetle('frenden sonra kendiliğinden yeniden denendi', s.oc.wsler.length > once, `${once} → ${s.oc.wsler.length}`);
	},
};
