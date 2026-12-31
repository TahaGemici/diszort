// Kişiden kişiye dosya: paylaşma, indirme, kopma, iptal.
'use strict';

const { bekle, denetle, girisli } = require('./sahte');

const kartBul = (s, id) => s.d.querySelector(`#mesajlar .p2p-dosya[data-dosya="${id}"]`);

module.exports = {
	'paylaşılan dosya sunucuya yüklenmez, isteyene doğrudan gönderilir': async () => {
		const s = await girisli();
		s.w.eval('dosyalariPaylas([new File(["merhaba dünya"], "not.txt", { type: "text/plain" })])');
		const { id, ad, boyut, kanal } = s.son('dosya-paylas');
		const kart = () => kartBul(s, id);
		denetle('yalnızca kaydı gider', /^[0-9a-f]{24}$/.test(id) && ad === 'not.txt' && boyut === 14 && kanal === 'genel', JSON.stringify(s.son('dosya-paylas')));
		s.yazi(1, '', { ad: 'taha', dosya: { id, ad, boyut, tur: 'text/plain' } });
		s.gelsin({ type: 'dosya-durum', sunulan: [id] });
		denetle('kartta "senin paylaşımın" ve durdur düğmesi', /senin paylaşımın/.test(kart().textContent) && s.dugme('Paylaşımı durdur', kart()), kart().textContent);

		s.gelsin({ type: 'dosya-sinyal', from: 'bora', veri: { tur: 'teklif', bag: 'gelenbag1234', sdp: { type: 'offer', sdp: 'v=0' } } });
		await bekle(40);
		const yanit = s.son('dosya-sinyal');
		denetle('isteyenin bağlantı teklifi yanıtlanır', yanit.to === 'bora' && yanit.veri.tur === 'yanit' && yanit.veri.bag === 'gelenbag1234', JSON.stringify(yanit));
		const [pc] = s.oc.pcler;
		const istesin = async (istek, baslangic) => {
			const k = pc.createDataChannel();
			k.readyState = 'open';
			pc.ondatachannel({ channel: k });
			k.gelsin({ istek, baslangic });
			await bekle(60);
			return k;
		};
		const k = await istesin(id, 3);
		const veri = k.gonderilen.slice(1, -1).reduce((t, x) => t + x.byteLength, 0);
		denetle('kaldığı yerden gönderilir', JSON.parse(k.gonderilen[0]).boyut === 14 && veri === 11 && JSON.parse(k.gonderilen.at(-1)).bitti, `${k.gonderilen[0]} ${veri}`);
		denetle('gönderim panelde görünür', /not\.txt/.test(s.metin('aktarimlar')));
		k.gelsin({ onay: 14 });
		denetle('alan onaylayınca biter', !s.gorunur('aktarimlar') && /gönderildi/.test(s.durum()), s.durum());
		denetle('sunulmayan dosyaya "yok" denir', JSON.parse((await istesin('d'.repeat(24), 0)).gonderilen[0]).hata === 'yok');
		s.dugme('Paylaşımı durdur', kart()).click();
		denetle('durdurulunca sunulanlar güncellenir', !s.son('dosya-sun').idler.length && /artık sunulmuyor/.test(kart().textContent), kart().textContent);
		s.w.eval("for (const b of [...dosyaBaglari.values()]) bagKapat(b, '')");
		denetle('kapanan bağlantı karşıya bildirilir', s.son('dosya-sinyal').veri.tur === 'kapat');
	},

	'dosya paylaşandan doğrudan alınır, kopunca kaldığı yerden sürer': async () => {
		const s = await girisli();
		s.w.localStorage.setItem('dosya-yazici', 'bellek');
		const id = 'c'.repeat(24);
		const icerik = 'P2P içerik: ' + 'x'.repeat(100);
		const bayt = new s.w.TextEncoder().encode(icerik);
		const kart = () => kartBul(s, id);
		s.yazi(1, '', { dosya: { id, ad: 'rapor.txt', boyut: bayt.length, tur: 'text/plain' } });
		denetle('paylaşan sunmuyorken indirilemez', s.dugme('İndir', kart()).disabled && /şu an sunmuyor/.test(kart().textContent), kart().textContent);
		s.gelsin({ type: 'dosya-durum', sunulan: [id] });
		denetle('sunarken indirilir', !s.dugme('İndir', kart()).disabled && /çevrimiçi/.test(kart().textContent), kart().textContent);
		s.dugme('İndir', kart()).click();
		await bekle(40);
		const teklif = s.son('dosya-sinyal');
		denetle('paylaşana doğrudan bağlantı teklifi gider', teklif.to === 'bora' && teklif.veri.tur === 'teklif', JSON.stringify(teklif));
		denetle('aktarım panelde ve kartta görünür', s.gorunur('aktarimlar') && /rapor\.txt/.test(s.metin('aktarimlar')) && kart().querySelector('.ilerleme'));
		const [pc] = s.oc.pcler;
		s.gelsin({ type: 'dosya-sinyal', from: 'bora', veri: { tur: 'yanit', bag: teklif.veri.bag, sdp: { type: 'answer', sdp: 'v=0' } } });
		await bekle(20);
		const [ilk] = pc.veri;
		ilk.ac();
		denetle('yanıt uygulanır; kanal açılınca dosya baştan istenir', pc.remoteDescription.type === 'answer' && JSON.parse(ilk.gonderilen[0]).istek === id && JSON.parse(ilk.gonderilen[0]).baslangic === 0, ilk.gonderilen[0]);
		ilk.gelsin({ tamam: true, boyut: bayt.length, baslangic: 0 });
		ilk.gelsin(bayt.slice(0, 50).buffer);
		await bekle(20);
		ilk.close();
		await bekle(1300);
		const ikinci = pc.veri[1];
		ikinci.ac();
		denetle('kopunca aynı bağlantıda kaldığı yerden istenir', JSON.parse(ikinci.gonderilen[0]).istek === id && JSON.parse(ikinci.gonderilen[0]).baslangic === 50, ikinci.gonderilen[0]);
		ikinci.gelsin({ tamam: true, boyut: bayt.length, baslangic: 50 });
		ikinci.gelsin(bayt.slice(50).buffer);
		await bekle(20);
		denetle('yazılan kadarı onaylanır', JSON.parse(ikinci.gonderilen.at(-1)).onay === bayt.length, ikinci.gonderilen.at(-1));
		ikinci.gelsin({ bitti: true });
		await bekle(60);
		denetle('iki parça birleşir', (await s.w.eval(`alinanlar.get('${id}')`).dosya.text()) === icerik);
		denetle('kaydedilir, panel kapanır', s.oc.indirilen.includes('rapor.txt') && /indirildi/.test(kart().textContent) && !s.gorunur('aktarimlar'), kart().textContent);
	},

	'aktarım sürerken karşıdaki adını değiştirirse kesilmez, yeni adıyla sürer': async () => {
		const s = await girisli();
		s.w.localStorage.setItem('dosya-yazici', 'bellek');
		const id = 'e'.repeat(24);
		const sinyaller = () => s.gidenler('dosya-sinyal').map((m) => `${m.to} ${m.veri.tur}`).join();
		s.yazi(1, '', { dosya: { id, ad: 'rapor.txt', boyut: 10, tur: 'text/plain' } });
		s.gelsin({ type: 'dosya-durum', sunulan: [id] });
		s.gelsin({ type: 'ad-degisti', eski: 'bora', yeni: 'boran' });
		denetle('kartında yeni adı yazar', /boran çevrimiçi/.test(kartBul(s, id).textContent), kartBul(s, id).textContent);
		s.dugme('İndir', kartBul(s, id)).click();
		await bekle(40);
		s.gelsin({ type: 'ad-degisti', eski: 'boran', yeni: 'ali' });
		const [pc] = s.oc.pcler;
		pc.onicecandidate({ candidate: 'aday' });
		denetle('bağlantı kurulurken değişse de aday yeni ada gider', sinyaller() === 'boran teklif,ali aday', sinyaller());
		s.gelsin({ type: 'dosya-sinyal', from: 'ali', veri: { tur: 'yanit', bag: s.son('dosya-sinyal').veri.bag, sdp: { type: 'answer', sdp: 'v=0' } } });
		pc.veri[0].ac();
		pc.veri[0].gelsin({ tamam: true, boyut: 10 });
		pc.veri[0].gelsin(new ArrayBuffer(4));
		await bekle(20);
		denetle('yanıtı kabul edilir; panelde yeni adı', pc.remoteDescription && /← ali/.test(s.metin('aktarimlar')), s.metin('aktarimlar'));
		pc.connectionState = 'failed';
		pc.onconnectionstatechange();
		await bekle(1100);
		denetle('kopunca yeniden ondan istenir', s.oc.pcler.length === 2 && s.son('dosya-sinyal').to === 'ali', sinyaller());
	},

	'sunulan dosyalar: ulaşmayan paylaşım yeniden gider, silinen bırakılır': async () => {
		const s = await girisli();
		const paylas = (ad) => {
			s.w.eval(`dosyalariPaylas([new File(['icerik'], '${ad}')])`);
			return s.son('dosya-paylas').id;
		};
		const benimki = (id, i) => s.yazi(i, '', { ad: 'taha', dosya: { id, ad: 'a', boyut: 6, tur: 'text/plain' } });
		const sunuyorum = () => s.w.eval('[...paylasimlarim.keys()].join()');
		const a = paylas('a.txt');
		benimki(a, 1);
		await s.kopsun();
		await s.hazir();
		denetle('yeniden bağlanınca sunulan dosyalar bildirilir', s.son('dosya-sun').idler.join() === a);
		const b = paylas('b.txt');
		s.gelsin({ type: 'dosya-sun', idler: [a], red: [] }); // b sorulmamıştı
		denetle('yanıt yoldayken paylaşılan dosya sunulmaya devam eder', sunuyorum() === `${a},${b}`, sunuyorum());
		benimki(b, 2);
		s.gelsin({ type: 'dosya-sun', idler: [b], red: [a] });
		denetle('sunucunun geri çevirdiği (mesajı silinmiş) dosya bırakılır', sunuyorum() === b, sunuyorum());
		const c = paylas('c.txt'); // sohbete düştüğü görülmeden bağlantı koptu
		await s.kopsun();
		await s.hazir();
		const sayi = s.say('dosya-paylas');
		s.gelsin({ type: 'dosya-sun', idler: [b], red: [c] });
		denetle('sunucuya ulaşmamış paylaşım yeniden gönderilir', s.say('dosya-paylas') === sayi + 1 && s.son('dosya-paylas').id === c && sunuyorum() === `${b},${c}`);
		s.gelsin({ type: 'hata', message: 'Dosya paylaşılamadı; tekrar dene.', kod: 'dosya-red', id: c });
		denetle('reddedilen paylaşım bırakılır', sunuyorum() === b, sunuyorum());
		// Yankısı kopuklukta kaçan paylaşım sunucuda var; sonra sohbet temizlenirse geri gelmez.
		const e = paylas('e.txt');
		s.gelsin({ type: 'dosya-sun', idler: [b, e], red: [] });
		const onceki = s.say('dosya-paylas');
		s.gelsin({ type: 'dosya-sun', idler: [b], red: [e] });
		denetle('sohbetten silinen dosya kendiliğinden yeniden paylaşılmaz', s.say('dosya-paylas') === onceki && sunuyorum() === b, sunuyorum());
	},

	'indirme ilerledikçe kopmalar sayılmaz, ilerlemeyen bırakılır': async () => {
		const s = await girisli();
		const [ilerleyen, ilerlemeyen] = s.w.eval(`(() => {
			const akt = aktarimYap('gelen', 'x', 'x', 'bora', 1e9, { alinan: 0, deneme: 0, bekleme: 0, sonKopma: 0 });
			indirmeler.set('x', akt);
			for (let i = 0; i < 20; i++) { akt.alinan += 1e6; aktarimKoptu(akt, 'koptu'); }
			const ilerleyen = indirmeler.has('x');
			for (let i = 0; i < 7; i++) aktarimKoptu(akt, 'koptu');
			return [ilerleyen, indirmeler.has('x')];
		})()`);
		denetle('ilerleyen indirme kaç kez koparsa kopsun sürer', ilerleyen);
		denetle('ilerlemeyen indirme bırakılır', !ilerlemeyen);
	},

	'kopukluk: kurulmuş aktarım sürer; kendi bağlantımız koptuysa paylaşandan vazgeçilmez': async () => {
		const s = await girisli();
		s.w.localStorage.setItem('dosya-yazici', 'bellek');
		const id = '4'.repeat(24);
		const ulasilamadi = () => {
			const teklif = s.gidenler('dosya-sinyal').findLast((m) => m.veri.tur === 'teklif');
			s.gelsin({ type: 'dosya-sinyal', from: 'bora', veri: { tur: 'ulasilamadi', bag: teklif.veri.bag } });
		};
		s.gelsin({ type: 'dosya-durum', sunulan: [id] });
		s.yazi(1, '', { dosya: { id, ad: 'film.mkv', boyut: 100 } });
		s.dugme('İndir', kartBul(s, id)).click();
		await bekle(20);
		ulasilamadi();
		await bekle(1100);
		const [ilk, pc] = s.oc.pcler;
		denetle('paylaşan çevrimdışıysa beklenmeden yeniden denenir', ilk.kapandi && !!pc);
		const [kanal] = pc.veri;
		pc.connectionState = 'connected';
		kanal.ac();
		kanal.gelsin({ tamam: true, boyut: 100 });
		kanal.gelsin(new ArrayBuffer(60));
		ulasilamadi();
		denetle('kurulmuş bağlantı sunucusuz da sürer', !pc.kapandi && kanal.readyState === 'open');
		kanal.close();
		await s.kopsun();
		await bekle(300000);
		await s.kopsun();
		await s.hazir({ sunulanDosyalar: [id] });
		await bekle(3100);
		const son = s.oc.pcler.at(-1).veri.at(-1);
		son.ac();
		denetle('uzun kopukluktan sonra kaldığı yerden istenir', JSON.parse(son.gonderilen[0]).baslangic === 60, son.gonderilen[0]);
	},

	'paylaşan yanıt vermezse (sayfası donmuş) sonsuza dek beklenmez': async () => {
		const s = await girisli();
		const { w } = s;
		w.localStorage.setItem('dosya-yazici', 'bellek');
		const [resim, belge] = ['1'.repeat(24), '2'.repeat(24)];
		const metin = (id) => kartBul(s, id)?.textContent || '';
		s.gelsin({ type: 'dosya-durum', sunulan: [resim, belge] });
		for (const [no, id, ad] of [[1, resim, 'kedi.png'], [2, belge, 'notlar.txt']]) s.yazi(no, '', { dosya: { id, ad, boyut: 4 } });
		await bekle(60);
		const pc = s.oc.pcler.at(-1);
		pc.connectionState = 'connected';
		pc.veri[0].ac();
		denetle('resim kendiliğinden isteniyor', /Önizleme alınıyor/.test(metin(resim)) && /istek/.test(pc.veri[0].gonderilen[0]), metin(resim));
		await bekle(25000);
		denetle('yanıt gelmeyen önizleme bırakılır, İndir kalır', !/Önizleme alınıyor/.test(metin(resim)) && /İndir/.test(metin(resim)) && pc.veri[0].readyState === 'closed', metin(resim));
		w.eval(`dosyaIndir('${belge}')`);
		await bekle(20);
		pc.veri[1].ac();
		await bekle(27000);
		denetle('yanıt gelmeyen indirme aynı bağlantıda yeniden istenir', pc.veri.length === 3 && pc.veri[1].readyState === 'closed', pc.veri.length);
		pc.veri[2].ac();
		pc.veri[2].gelsin({ tamam: true, boyut: 4, baslangic: 0 });
		await bekle(26000);
		denetle('yanıt gelince süre dolsa da indirme sürer', pc.veri[2].readyState === 'open' && pc.veri.length === 3);
		pc.veri[2].gelsin(new w.TextEncoder().encode('abcd').buffer);
		pc.veri[2].gelsin({ bitti: true });
		await bekle(60);
		denetle('yeniden istenen dosya alındı', /indirildi/.test(metin(belge)), metin(belge));
	},

	'çok dosya paylaşanın listesi sunucunun sınırını (500 dosya, 64 KB) aşmaz': async () => {
		const s = await girisli();
		s.w.eval("for (let i = 0; i < 3000; i++) paylasimlarim.set(i.toString(16).padStart(24, '0'), new File(['x'], 'a'))");
		await s.kopsun();
		await s.hazir();
		const ileti = s.son('dosya-sun');
		denetle('binlerce dosyada en yeni 500 dosya bildirilir', ileti.idler.length === 500 && ileti.idler.at(-1) === (2999).toString(16).padStart(24, '0') && JSON.stringify(ileti).length < 64 * 1024, `${ileti.idler.length} dosya, ${JSON.stringify(ileti).length} bayt`);
		s.w.eval("paylasimiBirak((2999).toString(16).padStart(24, '0'))");
		denetle('paylaşım durdurulunca da', s.son('dosya-sun').idler.length === 500 && s.son('dosya-sun').idler.at(-1) === (2998).toString(16).padStart(24, '0'));
	},

	'iptal: son parça yazılırken; bağlantı yokken': async () => {
		const s = await girisli();
		s.w.eval(`{
			const akt = aktarimYap('gelen', 'x', 'x.zip', 'bora', 1, { yazma: Promise.resolve(), yazici: { bitir: () => new Promise((r) => setTimeout(() => r(new Blob(['a'])), 60)), iptal: async () => {} } });
			indirmeler.set('x', akt);
			indirmeyiTamamla(akt);
			indirmeBitti(akt, '');
		}`);
		await bekle(120);
		denetle('son anda iptal edilen indirme kaydedilmez', !s.w.eval("alinanlar.has('x')") && !s.oc.indirilen.length && !/indirildi/.test(s.durum()));

		const belge = '3'.repeat(24);
		s.w.localStorage.setItem('dosya-yazici', 'bellek');
		s.gelsin({ type: 'dosya-durum', sunulan: [belge] });
		s.yazi(1, '', { dosya: { id: belge, ad: 'notlar.txt', boyut: 4 } });
		const dugmesi = (ad) => s.dugme(ad, kartBul(s, belge));
		dugmesi('İndir').click();
		await bekle(20);
		await s.kopsun();
		dugmesi('İptal').click();
		denetle('bağlantı yokken indirilemez', dugmesi('İndir').disabled);
		await s.hazir({ sunulanDosyalar: [belge] });
		denetle('bağlantı gelince İndir düğmesi açılır', !dugmesi('İndir').disabled);
	},
};
