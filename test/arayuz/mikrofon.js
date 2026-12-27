// Mikrofon: alınıp bırakılması, yolu (RNNoise, seviye, eşik), ayarları; telefon, Android, kulaklık.
'use strict';

const { bekle } = require('../ortak');
const { GIRILMIS, denetle, girisli } = require('./sahte');

module.exports = {
	'ses ayarları: varsayılanlar, seçilen saklanır': async () => {
		const s = await girisli();
		await s.seseGir();
		s.tikla('ben-ayarlar');
		await bekle(30);
		denetle('yankı engelleme kapalı, 96 kbps, konuşma eşiği %10', s.gorunur('ayarlar') && !s.id('ayar-yanki').checked && s.id('ayar-kalite').value === '96' && s.id('ayar-esik').value === '10' && s.metin('ayar-esik-deger') === '%10' && s.id('ayar-olcer-esik').style.left === '10%');
		denetle('RNNoise kurulamıyorsa tarayıcının gürültü bastırması açılır, yazar', s.oc.micKisit.noiseSuppression === true && /tarayıcınınki/.test(s.metin('ayar-gurultu-durum')), s.metin('ayar-gurultu-durum'));
		s.sec('ayar-kalite', 128);
		denetle('kalite saklanır', s.ayarlar().kalite === 128);
		s.esc();
		denetle('Escape kapatır', !s.gorunur('ayarlar'));
	},

	'yeniden alınırken susturulan mikrofon açık kalmaz': async () => {
		const s = await girisli();
		const acikMi = () => s.oc.sonIz.readyState === 'live';
		await s.seseGir();
		s.oc.sonIz.bitir(); // aygıt çıkarıldı: 500 ms sonra yeniden alınacak
		s.w.eval('mikDegistir()');
		await bekle(700);
		denetle('kesilen mikrofon, bu arada susturulduysa yeniden açılmaz', !acikMi() && !s.w.eval('mikrofon'));
		s.w.eval('mikDegistir()');
		await bekle(60);
		denetle('susturma kalkınca alınır', acikMi() && s.w.eval('!!gidenIz && gidenIz.enabled'));
		s.w.eval('mikrofonuYenile(); mikDegistir()');
		await bekle(60);
		denetle('mikrofon ayarı değişirken susturulduysa açık kalmaz', !acikMi() && !s.w.eval('mikrofon'));
		s.w.eval('mikDegistir()');
		await bekle(60);
		denetle('sonra açılınca yine alınır', acikMi() && !!s.w.eval('mikrofon'));
	},

	'kanala girerken basılan mikrofon düğmesine girince uyulur': async () => {
		const s = await girisli();
		s.w.eval("sesAc('sesli-sohbet')");
		await bekle(60);
		s.w.eval('mikDegistir()');
		s.sesGirdi(['bora']);
		await bekle(60);
		denetle('girerken susturulduysa mikrofon bırakılır', s.oc.sonIz.readyState === 'ended' && !s.w.eval('mikrofon'));
		s.w.eval('sesKapat()');
		s.w.eval("sesAc('sesli-sohbet')"); // susturulmuş giriliyor: mikrofon alınmaz
		s.w.eval('mikDegistir()');
		s.sesGirdi(['bora']);
		await bekle(60);
		denetle('girerken susturma kalktıysa mikrofon alınır', s.oc.sonIz.readyState === 'live' && s.w.eval('!!gidenIz && gidenIz.enabled'));
	},

	'"Mikrofonu dene": izin beklenirken bırakılırsa mikrofon açık kalmaz': async () => {
		const s = await girisli();
		const dugme = s.id('ayar-mik-dene');
		s.w.eval('ayarlarAc()');
		dugme.click();
		s.w.eval("pencereKapat('ayarlar')");
		await bekle(60);
		denetle('izin beklenirken kapatılan denemenin mikrofonu bırakılır', s.oc.mikrofon === 1 && s.oc.sonIz.readyState === 'ended' && dugme.textContent === 'Mikrofonu dene');
		s.w.eval('ayarlarAc()');
		dugme.click();
		dugme.click(); // izin gelmeden ikinci tık: vazgeçer
		await bekle(60);
		denetle('izin beklenirken ikinci tık denemeyi bitirir', s.oc.sonIz.readyState === 'ended' && dugme.textContent === 'Mikrofonu dene');
		dugme.click();
		await bekle(60);
		denetle('sonra yeniden denenebilir', s.oc.sonIz.readyState === 'live' && dugme.textContent === 'Denemeyi bitir');
	},

	'telefon: susturunca ve sağırlaştırınca mikrofon bırakılır, ekran kapanmaz': async () => {
		const s = await girisli({ dokunmatik: true });
		const { oc, d, w } = s;
		const alt = () => s.metin('ben-alt');
		const kilit = () => oc.ekranKilitleri.filter((k) => !k.released).length;
		const birakildi = () => !w.eval('mikrofon') && oc.sonIz.readyState === 'ended' && giden() === null;
		const gidiyor = () => oc.sonIz.readyState === 'live' && giden() === oc.sonIz;
		const giden = () => s.es('bora').pc.tr[0].sender.track;
		denetle('kanala girmeden ekran kilidi istenmez', !oc.ekranKilitleri.length);
		await s.seseGir();
		denetle('mikrofon bir kez alındı, karşıya gidiyor', oc.mikrofon === 1 && gidiyor());
		s.tikla('ben-mikrofon');
		await bekle(40);
		denetle('susturunca bırakılır, bildirilir', birakildi() && s.son('sessiz').sessiz);
		denetle('"mikrofon kapalı" yazar, "yalnızca dinliyorsun" uyarısı çıkmaz', alt() === 'mikrofon kapalı' && !s.gorunur('ses-uyari'), alt());
		s.tikla('ben-mikrofon');
		await bekle(60);
		denetle('açınca yeniden alınır, bildirilir', oc.mikrofon === 2 && gidiyor() && !s.son('sessiz').sessiz && alt() === 'Sesli Sohbet', alt());
		for (let i = 0; i < 3; i++) s.tikla('ben-mikrofon');
		await bekle(80);
		denetle('mikrofon alınırken aç/sustur sonunda açık kalmaz', birakildi());
		s.tikla('ben-mikrofon');
		await bekle(60);
		s.tikla('kart-sagir');
		await bekle(40);
		denetle('sağırlaştırınca da bırakılır, gelen ses susar, bildirilir', birakildi() && s.es('bora').mik.oge.muted && s.son('sessiz').sagir && s.son('sessiz').sessiz);
		s.tikla('kart-sagir');
		await bekle(60);
		denetle('sağırlık kalkınca hepsi geri gelir', gidiyor() && !s.es('bora').mik.oge.muted && !s.son('sessiz').sagir);
		s.tikla('ben-mikrofon');
		w.eval('sesKapat()');
		await bekle(30);
		const once = oc.mikrofon;
		await s.seseGir();
		denetle('susturulmuşken girince mikrofon hiç açılmaz', oc.mikrofon === once && s.son('ses-gir').sessiz && alt() === 'mikrofon kapalı' && !s.gorunur('ses-uyari'), alt());

		denetle('kanaldayken ekran açık tutulur', kilit() === 1);
		s.gorunurluk('hidden');
		await oc.ekranKilitleri.at(-1).release(); // tarayıcı kendisi bırakır
		await bekle(20);
		denetle('arka plandayken kilit istenmez', kilit() === 0);
		s.gorunurluk('visible');
		await bekle(40);
		d.body.dispatchEvent(new w.Event('pointerup', { bubbles: true }));
		await bekle(20);
		denetle('öne gelince yeniden alınır, dokununca ikincisi alınmaz', kilit() === 1);
		denetle('Android olmayan telefonda arka plan sesi çalınmaz', !d.querySelector('audio[loop]') && w.navigator.mediaSession.playbackState === 'none');
		w.eval('sesKapat()');
		await bekle(20);
		denetle('kanaldan çıkınca ekran kilidi bırakılır', kilit() === 0);
	},

	'Android: arka planda donmasın diye sessiz bir ses çalar; takılan ses onarılır': async () => {
		const s = await girisli({ dokunmatik: true, android: true });
		const { oc, d, w } = s;
		await s.seseGir();
		const oge = () => d.querySelector('#ses-akislari audio[loop]');
		const oturum = w.navigator.mediaSession;
		const caliyor = () => !oge().paused && oturum.playbackState === 'playing';
		denetle('sessiz ses döngüde çalar, bildirimde kanalın adı yazar', caliyor() && oge().src.startsWith('blob:') && oturum.metadata.title === 'Sesli Sohbet');
		oc.medyaIsleyicileri.pause();
		await bekle(20);
		denetle('bildirimdeki duraklat sesi durdurmaz (kulaklığın "konuşunca duraklat"ı da)', caliyor());
		oge().pause(); // başka uygulama sesi aldı (müzik, arama)
		await bekle(20);
		d.body.dispatchEvent(new w.Event('pointerup', { bubbles: true }));
		w.eval('sesUyandir()');
		await bekle(20);
		denetle('başka uygulamanın aldığı ses geri alınmaz, bildirim duraklatılmış görünür', oge().paused && oturum.playbackState === 'paused');
		oc.medyaIsleyicileri.play();
		await bekle(20);
		denetle('bildirimden "oynat" ile sürer', caliyor());
		await s.seseGir([], 'muzik');
		denetle('kanal değişince bildirimde yeni kanalın adı', oturum.metadata.title === 'Müzik' && s.hepsi('#ses-akislari audio[loop]').length === 1 && caliyor());

		await s.seseGir();
		const { mik, pc } = s.es('bora');
		let akis = new w.MediaStream([oc.sonIz]);
		let atama = 0;
		Object.defineProperty(mik.oge, 'srcObject', { configurable: true, get: () => akis, set: (a) => ((akis = a), atama++) });
		mik.oge.play();
		oc.baglansin();
		pc.ornekDurdu = true; // paket geliyor, çözülen örnek artmıyor
		await oc.tur(2000, 3);
		denetle('çalınmayan sesin öğesi akışına yeniden bağlanır, teşhise yazılır', atama === 2 && akis && !mik.oge.paused && s.tanilar('calma-takildi')[0]?.kanal === 'ses', String(atama));
		pc.ornekDurdu = false;
		await oc.tur(2000);
		s.gorunurluk('hidden');
		s.gorunurluk('visible');
		denetle('tanı: arka plana geçiş ve dönüş', s.tanilar('arka-plan').length === 1 && s.tanilar('one-geldi').length === 1);
		const v = w.eval('taniVeri()');
		denetle('tanı: sayfanın durumu ve alıcı tamponu; sunucunun sınırına sığar', v.gorunur === 'visible' && v.arkaPlanSesi === 'caliyor' && v.esler[0].mik.tamponMs === 60 && v.esler[0].mik.hedefMs === 50 && JSON.stringify(v).length < 6000, JSON.stringify(v));
		w.eval('sesKapat()');
		await bekle(20);
		denetle('kanaldan çıkınca sessiz ses ve bildirim kalkar', !oge() && oturum.playbackState === 'none' && oturum.metadata === null);
	},

	"Android: kulaklıkta yankı engelleme istenmez, Bluetooth'ta telefonun mikrofonu kullanılır": async () => {
		const YANKILI = { ...GIRILMIS, 'ses-ayarlari': '{"yankiEngel":true}' };
		const s = await girisli({ dokunmatik: true, android: true, depo: YANKILI });
		const { oc, w } = s;
		// Chrome Android'in mikrofon listesi (sabit adlar).
		const TELEFON = [
			{ kind: 'audioinput', deviceId: 'default', label: 'Default' },
			{ kind: 'audioinput', deviceId: 'mik-1', label: 'Speakerphone' },
			{ kind: 'audioinput', deviceId: 'ahize', label: 'Headset earpiece' },
		];
		const BLUETOOTH = [...TELEFON, { kind: 'audioinput', deviceId: 'bt', label: 'Bluetooth headset' }];
		const KABLO = [...TELEFON, { kind: 'audioinput', deviceId: 'kablo', label: 'Wired headset' }];
		// Mikrofon böyle istendi: yankı engelleme, aygıt.
		const istendi = (yanki, aygit) => oc.micKisit.echoCancellation === yanki && oc.micKisit.deviceId?.exact === aygit;
		const gir = async (aygitlar) => {
			w.eval('sesKapat()');
			oc.aygitlar = aygitlar;
			await s.seseGir([]);
		};
		const degissin = async (aygitlar) => {
			oc.aygitlar = aygitlar;
			oc.gumSirasi = [];
			oc.aygitDegisti();
			oc.aygitDegisti(); // art arda gelir
			await bekle(1300);
		};
		oc.kisalt(4000);
		await gir(BLUETOOTH);
		await bekle(350); // bildirimi kanala giriş bildiriminden sonra çıkar
		denetle('Bluetooth kulaklık: telefonun mikrofonu, yankı engelleme kapalı; söylenir', istendi(false, 'mik-1') && /telefonun mikrofonundan/.test(s.durum()) && w.eval('taniVeri().mikrofon.kulaklik') === 'bluetooth', JSON.stringify(oc.micKisit));
		await degissin(TELEFON);
		denetle('Bluetooth koptu: eskisi kapatılıp yankı engellemeli yeniden açılır', istendi(true) && oc.gumSirasi.length === 1 && !oc.gumSirasi[0].mikAcik, JSON.stringify([oc.micKisit, oc.gumSirasi]));
		await degissin(BLUETOOTH);
		denetle('Bluetooth bağlandı: yine telefonun mikrofonuna geçilir', istendi(false, 'mik-1') && oc.gumSirasi.length === 1 && !oc.gumSirasi[0].mikAcik, JSON.stringify([oc.micKisit, oc.gumSirasi]));
		await degissin(BLUETOOTH);
		denetle('kulaklık değişmediyse mikrofon yeniden açılmaz', !oc.gumSirasi.length && w.eval('!!mikrofon'));
		await gir(KABLO);
		denetle('kablolu kulaklık: yankı engelleme kapalı, varsayılan aygıt', istendi(false), JSON.stringify(oc.micKisit));
		await gir(TELEFON);
		denetle('kulaklık yokken yankı engelleme ayardaki gibi', istendi(true), JSON.stringify(oc.micKisit));
		w.eval("ayar.mikId = 'mik-1'");
		await gir(BLUETOOTH);
		denetle('ayarlarda mikrofon seçildiyse ona dokunulmaz', istendi(true, 'mik-1'), JSON.stringify(oc.micKisit));

		const u = await girisli({ dokunmatik: true, depo: YANKILI });
		u.oc.aygitlar = BLUETOOTH;
		await u.seseGir();
		denetle('Android olmayan telefonda kulaklığa bakılmaz', u.oc.micKisit.echoCancellation === true && !u.oc.micKisit.deviceId, JSON.stringify(u.oc.micKisit));
	},

	'mikrofonun yolu: RNNoise, seviye, konuşma eşiği': async () => {
		const s = await girisli({ rnnoise: true });
		const { oc, w } = s;
		await s.seseGir();
		const [konusma, paylasim] = s.es('bora').pc.tr.map((tr) => tr.sender);
		denetle('RNNoise varken tarayıcının işlemleri kapalı istenir', !oc.micKisit.noiseSuppression && !oc.micKisit.autoGainControl && !oc.micKisit.echoCancellation, JSON.stringify(oc.micKisit));
		const yollar = () => oc.workletler.filter((n) => n.ad === 'gurultu');
		const [dugum] = yollar();
		const { channelCount, processorOptions: o } = dugum.secenek;
		denetle('yol kuruldu: tek kanal, RNNoise, seviye %100, eşik -55 dBFS', channelCount === 1 && o.wasm.byteLength === 16 && o.kazanc === 1 && o.esik === -55, JSON.stringify(o));
		const yolCikisi = konusma.track;
		denetle('karşıya mikrofonun kendisi değil yolun çıkışı gider', oc.hedefIzleri.includes(yolCikisi) && yolCikisi !== oc.sonIz);

		s.tikla('ben-ayarlar');
		await bekle(30);
		const [sonuc, dolgu, cizgi, esikYazisi] = ['ayar-gurultu-sonuc', 'ayar-olcer-dolgu', 'ayar-olcer-esik', 'ayar-esik-deger'].map(s.id);
		const olcum = async (o) => {
			dugum.port.onmessage({ data: { tur: 'olcum', ...o } });
			await bekle(10);
		};
		await olcum({ konusma: 0.92, girisDb: -40, rnnDb: -58, cikisDb: -50, acik: true });
		denetle('ayarlarda: RNNoise, eşik ve çizgisi', /RNNoise \(hep açık\)/.test(s.metin('ayar-gurultu-durum')) && esikYazisi.textContent === '%10' && cizgi.style.left === '10%' && !cizgi.hidden);
		denetle('sonuç: konuşma olasılığı, bastırılan gürültü, eşik', /%92.*-18 dB.*ses gidiyor/.test(sonuc.textContent), sonuc.textContent);
		denetle('çubuk işlenmiş sesin seviyesini gösterir (-50 dBFS = %20)', dolgu.style.width === '20%', dolgu.style.width);
		await olcum({ konusma: 0.05, girisDb: -52, rnnDb: -75, cikisDb: -75, acik: false });
		denetle('eşiğin altında "ses gitmiyor", çubuk soluk', /ses gitmiyor/.test(sonuc.textContent) && dolgu.classList.contains('kapali'), sonuc.textContent);

		const iletilen = () => dugum.giden.filter((v) => v.tur === 'ayar').at(-1);
		s.sec('ayar-esik', 0, 'input');
		denetle('eşik 0: kapalı, çizgi gizli', iletilen().esik === null && esikYazisi.textContent === 'kapalı' && cizgi.hidden, JSON.stringify(iletilen()));
		s.sec('ayar-esik', 40, 'input');
		denetle('eşik %40 = -40 dBFS, saklanır', iletilen().esik === -40 && s.ayarlar().esik === 40 && cizgi.style.left === '40%');
		s.sec('ayar-mik-seviye', 150, 'input');
		denetle('seviye ve eşik değişince yol da mikrofon da yeniden açılmaz', iletilen().kazanc === 1.5 && yollar().length === 1 && konusma.track === yolCikisi && oc.mikrofon === 1, JSON.stringify(iletilen()));
		const tani = w.eval('taniVeri()').mikrofon;
		denetle('tanı: mikrofonun yolu ve son ölçüm', tani.yol === 'rnnoise' && tani.olcum.konusma === 0.05, JSON.stringify(tani));

		await w.eval('yayinBaslat(true)');
		await bekle(60);
		const ses = oc.ekranSecenek.audio;
		denetle('paylaşılan ses işlenmeden, olduğu gibi gider', !ses.echoCancellation && !ses.noiseSuppression && !ses.autoGainControl && yollar().length === 1 && paylasim.track === oc.ekranIzleri[1], JSON.stringify(ses));
		w.eval('yayinDurdur()');

		s.sec('ayar-mik-seviye', 100, 'input');
		dugum.port.onmessage({ data: { tur: 'hata', metin: 'CompileError' } });
		await bekle(80);
		denetle('RNNoise çalışmazsa mikrofon tarayıcının gürültü bastırmasıyla yeniden açılır', oc.mikrofon === 2 && oc.micKisit.noiseSuppression === true && konusma.track === oc.sonIz && s.tanilar('rnnoise-yok')[0]?.metin === 'CompileError', JSON.stringify(s.tanilar('rnnoise-yok')));

		const u = await girisli();
		await u.seseGir();
		denetle('rnnoise.wasm gelmezse de', u.oc.micKisit.noiseSuppression === true && u.tanilar('rnnoise-yok').length === 1, JSON.stringify(u.tanilar('rnnoise-yok')));
	},
};
