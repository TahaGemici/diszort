// Sesli kanal: girme ve çıkma, eşler arası bağlantı, kalitesi ve onarımı, RED, debug paneli.
'use strict';

const { GIRILMIS, KANALLAR, RED_ONDE, UC_KANALLI, bekle, denetle, girisli, kur, saat } = require('./sahte');

const icerir = (metin, ...parcalar) => parcalar.every((x) => metin.includes(x));
// Ses kanallarının kodek sırası (yük numaraları).
const sesSiralari = (sdp) => [...sdp.matchAll(/m=audio \S+ \S+ ([\d ]+)/g)].map(([, x]) => x).join(' | ');

module.exports = {
	'kanala girilir, çıkılır: mikrofon, kutular, ses seviyesi': async () => {
		const s = await girisli();
		const dugme = s.dugme('Sesli Sohbet', s.id('ses-kanallari'));
		dugme.click();
		dugme.click();
		await bekle(60);
		denetle('çift tıklamada mikrofon bir kez istenir', s.oc.mikrofon === 1 && s.say('ses-gir') === 1, `${s.oc.mikrofon} ${s.say('ses-gir')}`);
		denetle('yankı engelleme ve otomatik kazanç kapalı istenir', s.oc.micKisit.echoCancellation === false && s.oc.micKisit.autoGainControl === false, JSON.stringify(s.oc.micKisit));
		denetle('mikrofonun durumuyla girilir', s.son('ses-gir').kanal === 'sesli-sohbet' && s.son('ses-gir').sessiz === false && s.son('ses-gir').sagir === false, JSON.stringify(s.son('ses-gir')));
		s.sesGirdi(['bora']);
		await bekle(60);
		denetle('ses kartında iki kişi', s.gorunur('ses-karti') && s.gorunur('ses-baglanti') && s.hepsi('#ses-kisiler .ses-kisi').length === 2);
		s.kaydir(s.kutu('bora').querySelector('input.ses-seviye'), 37);
		const { oge } = s.es('bora').mik;
		denetle('sesi yalnızca bende kısılır, hatırlanır', oge.volume === 0.37 && s.w.localStorage.getItem('ses-seviye-bora') === '37', String(oge.volume));
		denetle('çalan öğe gizli değil (iPhone çalmaz)', !oge.hidden && s.d.contains(oge));
		s.seslidekiler({ taha: {}, bora: { sessiz: true } });
		denetle('mikrofonunun kapalı olduğu görünür', s.kutu('bora').querySelector('.durum-ikon svg'));

		s.tikla('ben-kapat');
		await bekle(30);
		denetle('çıkınca bildirilir, bağlantılar kapanır, mikrofon bırakılır', s.say('ses-cik') === 1 && !s.gorunur('ses-karti') && !s.oc.acikPc() && s.oc.sonIz.readyState === 'ended');
		await s.seseGir();
		denetle('yeniden girilir', s.gorunur('ses-karti') && s.oc.mikrofon === 2 && s.oc.sonIz.readyState === 'live');
		s.gelsin({ type: 'kanallar', kanallar: KANALLAR.filter((k) => k.tur === 'yazi') });
		denetle('kanal silinince çıkılır', !s.gorunur('ses-karti') && !s.oc.acikPc());
	},

	'seçilen hoparlör herkesin sesine uygulanır; dokunmadan izin vermeyen tarayıcıda (Safari) sonraki dokunuşta': async () => {
		const s = await girisli();
		s.oc.aygitlar = ['hoparlor', 'kulaklik'].map((deviceId) => ({ kind: 'audiooutput', deviceId, label: deviceId }));
		await s.seseGir(['bora']);
		const calan = (ad) => [s.es(ad).mik, s.es(ad).yayin].map(({ oge }) => oge.sinkId).join();
		const sec = async (deger) => {
			s.sec('ayar-cikis', deger);
			await bekle(20);
		};
		s.tikla('ben-ayarlar');
		await bekle(30);
		await sec('kulaklik');
		denetle('seçilince konuşması da paylaşımı da geçer', calan('bora') === 'kulaklik,kulaklik', calan('bora'));

		s.oc.hoparlorHatasi = 'NotAllowedError';
		s.seslidekiler({ taha: {}, bora: {}, zeynep: {} });
		s.sesGirdi(['bora', 'zeynep']);
		await sec('hoparlor');
		denetle('izin verilmeyince hata gösterilmez', calan('zeynep') === ',' && !/seçilemedi/.test(s.durum()), s.durum());
		s.oc.hoparlorHatasi = '';
		s.d.body.dispatchEvent(new s.w.Event('pointerup', { bubbles: true }));
		await bekle(20);
		denetle('dokununca sonradan gelen de ötekiler de geçer', calan('zeynep') === 'hoparlor,hoparlor' && calan('bora') === 'hoparlor,hoparlor', calan('zeynep') + ' ' + calan('bora'));

		s.oc.hoparlorHatasi = 'NotFoundError';
		await sec('kulaklik');
		denetle('aygıt yoksa söylenir', /seçilemedi/.test(s.durum()), s.durum());
	},

	'ses düzeyi kilitliyse (iPhone) kaydırıcı görünmez, susturma çalışır': async () => {
		const s = await girisli();
		const kaydirici = () => s.kutu('bora').querySelector('input.ses-seviye');
		await s.seseGir(['bora']);
		denetle('kilitli değilse görünür', !kaydirici().hidden);
		s.tikla('ben-kapat');
		await bekle(30);
		s.oc.duzeyKilitli = true;
		await s.seseGir(['bora']);
		denetle('kilitliyse gizli', kaydirici().hidden);
		kaydirici().previousElementSibling.click();
		denetle('susturma çalışır', s.es('bora').mik.oge.muted);
	},

	'teklif eden: üç kanalı baştan açar, sesi karşının açıklamasıyla ayarlar': async () => {
		const s = await girisli();
		await s.seseGir();
		const [pc] = s.oc.pcler;
		const [konusma, ...paylasim] = pc.tr;
		denetle('konuşma, paylaşılan ses, görüntü; paylaşım yokken boş', pc.tr.map((t) => t.receiver.track.kind).join() === 'audio,audio,video' && pc.tr.every((t) => t.direction === 'sendrecv') && konusma.sender.track === s.oc.sonIz && paylasim.every((t) => !t.sender.track));
		denetle('TURN bağlantıya verilir', pc.ayar.iceServers.length === 2);
		const teklif = s.son('sdp');
		denetle('teklif bağlantının kimliğiyle gider', teklif.to === 'bora' && teklif.sdp.type === 'offer' && /^[a-z0-9]{12}$/.test(teklif.oturum), JSON.stringify(teklif));
		const fmtp = [...teklif.sdp.sdp.matchAll(/^a=fmtp:.*$/gm)].join('|');
		denetle('açıklamamızda iki ses de stereo, ayarları aynı; görüntüye dokunulmaz', fmtp === Array(2).fill('a=fmtp:111 minptime=10;useinbandfec=1;stereo=1').join('|'), fmtp);

		await s.yanitla('bora');
		denetle('konuşma 96 kbps', konusma.parametreler.encodings[0].maxBitrate === 96000);

		s.w.eval("iceYenile(esler.get('bora'))");
		await bekle(30);
		denetle('ICE aynı kimlikle yenilenir', pc.signalingState === 'have-local-offer' && s.say('sdp') === 2 && s.son('sdp').oturum === teklif.oturum);
		await s.yanitla('bora', UC_KANALLI, 'eskioturum12');
		denetle('eski bağlantının yanıtı yok sayılır', s.oc.uzaklar.length === 1 && pc.signalingState === 'have-local-offer');
		await s.yanitla('bora');
		denetle('kendininki uygulanır', s.oc.uzaklar.length === 2 && pc.signalingState === 'stable');
	},

	'yanıtlayan: bağlantıyı teklif gelince, onun kimliğiyle kurar': async () => {
		const s = await girisli();
		await s.seseGir([]);
		s.gelsin({ type: 'ses-kisi-girdi', kanal: 'sesli-sohbet', ad: 'zeynep', devam: false });
		await bekle(30);
		denetle('teklif gelmeden bağlantı açılmaz', !s.es('zeynep').pc);
		await s.teklifEt('zeynep');
		const { pc, mik, yayin, goruntu } = s.es('zeynep');
		denetle('üç kanal sırasıyla tanınır, iki yönlüdür', [mik, yayin, goruntu].every(({ tr }, i) => tr === pc.tr[i] && tr.direction === 'sendrecv'));
		denetle('mikrofon takılır, paylaşım kanalları boş', mik.tr.sender.track === s.oc.sonIz && !yayin.tr.sender.track && !goruntu.tr.sender.track);
		const yanit = s.son('sdp');
		denetle('yanıt teklifin kimliğiyle gider', yanit.to === 'zeynep' && yanit.sdp.type === 'answer' && yanit.oturum === 'zoturum12345', JSON.stringify(yanit));
		await s.teklifEt('zeynep');
		denetle('yinelenen teklif yeniden uygulanmaz, yanıtı yinelenir', s.oc.uzaklar.length === 1 && s.say('sdp', 'zeynep') === 2 && s.son('sdp').oturum === 'zoturum12345');
	},

	'bozulan bağlantı onarılır: önce ICE yenilenir, olmazsa baştan kurulur; yanıtlayan karşıdan ister': async () => {
		const s = await girisli();
		await s.seseGir(['bora', 'zeynep']);
		await s.yanitla('bora');
		await s.teklifEt('zeynep');
		await s.oc.baglansin();
		const [bora, zeynep] = [s.es('bora').pc, s.es('zeynep').pc];
		const olsun = (durum, ...pcler) => {
			for (const pc of pcler) {
				pc.connectionState = durum;
				pc.onconnectionstatechange();
			}
		};
		const onarim = () => `${s.say('sdp', 'bora')} teklif, ${s.oc.pcler.length} bağlantı, ${s.say('yenile', 'zeynep')} istek`;
		olsun('disconnected', bora, zeynep);
		await bekle(4000);
		denetle('kısa kopukluk beklenir', onarim() === '1 teklif, 2 bağlantı, 0 istek', onarim());
		await bekle(2000);
		denetle("5 saniyede düzelmezse teklif eden ICE'yi yeniler, yanıtlayan ondan ister", onarim() === '2 teklif, 2 bağlantı, 1 istek' && s.tanilar('ice-yenile').length === 1 && s.son('yenile').oturum === 'zoturum12345', onarim());
		await s.yanitla('bora');
		olsun('connected', bora, zeynep);
		await bekle(60000);
		denetle('düzelince durur', onarim() === '2 teklif, 2 bağlantı, 1 istek', onarim());
		olsun('failed', bora, zeynep);
		await bekle(20);
		denetle('"failed" beklenmez', onarim() === '3 teklif, 2 bağlantı, 2 istek', onarim());
		await bekle(9000); // teklif yanıtsız
		denetle('ICE yenilemek işe yaramazsa baştan kurulur', bora.kapandi && s.es('bora').pc === s.oc.pcler[2] && !zeynep.kapandi, onarim());

		const [kurulan, istenen] = [s.oc.pcler.length, s.say('yenile', 'zeynep')];
		await bekle(300000);
		const [kurmalar, istekler] = [s.oc.pcler.length - kurulan, s.say('yenile', 'zeynep') - istenen];
		denetle('denemeler seyrekleşir ama bitmez (en çok 30 saniyede bir)', [kurmalar, istekler].every((x) => x >= 9 && x <= 11), `${kurmalar} ${istekler}`);
		s.oc.ws.close();
		s.w.eval('bagliyim = false; clearTimeout(yenidenZamanlayici)');
		const once = onarim();
		await bekle(60000);
		denetle('sunucuya bağlı değilken denenmez', onarim() === once && s.w.eval('esler.size') === 2, onarim());
	},

	'sunucu yeniden başlayınca henüz dönmeyen beklenir; süren ses erken kesilmez': async () => {
		const s = await girisli();
		await s.seseGir(['bora']);
		await s.yanitla('bora');
		await s.oc.baglansin();
		const { pc } = s.es('bora');
		const don = async (...kisiler) => {
			await s.hazir();
			await bekle(3000);
			s.sesGirdi(kisiler, 'sesli-sohbet', true);
		};
		await s.kopsun();
		await don();
		await bekle(20000);
		s.oc.sunucuSustu = true; // şimdi bizim bağlantımız sessizce öldü: bora'nın döndüğü duyulmaz
		const baglanti = s.oc.wsler.length;
		for (let i = 0; i < 60 && s.oc.wsler.length === baglanti; i++) await bekle(1000);
		s.oc.sunucuSustu = false;
		await don('bora');
		await bekle(60000);
		denetle('sunucunun duyulmadığı süre sayılmaz', !pc.kapandi && s.es('bora').pc === pc && s.oc.pcler.length === 1);
		await s.kopsun();
		await don();
		await bekle(70000);
		denetle('dönmeyenin bağlantısı kapatılır', pc.kapandi && !s.es('bora'));
	},

	'ICE adayları: açıklamadan önce gelen onu, yeni oturumunki yeni teklifi bekler': async () => {
		const s = await girisli();
		await s.seseGir(['bora', 'zeynep']);
		const aday = (from, oturum, no) => s.gelsin({ type: 'ice', from, ice: no, oturum });
		const uygulanan = (ad) => s.es(ad).pc.adaylar.join();
		const { oturum } = s.son('sdp', 'bora');
		aday('bora', oturum, 1);
		aday('bora', 'eski-oturum', 2);
		denetle('yanıttan önce gelen aday bekler', uygulanan('bora') === '');
		await s.yanitla('bora');
		aday('bora', oturum, 3);
		denetle('yanıtla birlikte uygulanır; başka oturumun adayı uygulanmaz', uygulanan('bora') === '1,3', uygulanan('bora'));

		await s.teklifEt('zeynep');
		const ilk = s.es('zeynep').pc;
		aday('zeynep', 'zoturum12345', 4);
		aday('zeynep', 'zoturum-yeni', 5); // teklifinden önce ulaştı
		denetle('yeni oturumun adayı eski bağlantıya uygulanmaz', uygulanan('zeynep') === '4', uygulanan('zeynep'));
		await s.teklifEt('zeynep', undefined, 'zoturum-yeni');
		denetle('yeni teklifle uygulanır', ilk.kapandi && uygulanan('zeynep') === '5', uygulanan('zeynep'));
	},

	'bağlantının türü ve kalitesi: kısa kayıp uyarı vermez, bozulan ses verir': async () => {
		const s = await girisli();
		await s.seseGir(['bora', 'zeynep']);
		await s.teklifEt('zeynep');
		const [bora, zeynep] = [s.es('bora').pc, s.es('zeynep').pc];
		const kutu = s.istatistik('bora');
		const panel = () => `${s.metin('ses-baglanti-durum')} | ${s.metin('ses-baglanti-kanal')}`;
		const kotu = (oge) => oge.classList.contains('kotu');
		await s.oc.baglansin();
		await bekle(6000);
		denetle('doğrudan bağlantı ve gecikmesi; ayrıntısı ipucunda', /P2P.*ms/.test(kutu.textContent) && !kutu.classList.contains('turn') && /kbps.*kayıp/.test(kutu.title) && /Ses bağlı/.test(panel()), `${kutu.textContent} | ${kutu.title} | ${panel()}`);
		s.oc.adayTuru = 'relay';
		await bekle(2000);
		denetle('sunucu üzerinden giden turuncu', /TURN/.test(kutu.textContent) && kutu.classList.contains('turn'), kutu.textContent);
		s.oc.adayTuru = 'srflx';
		bora.kayipHizi = zeynep.kayipHizi = 12; // tek ölçümde ~%20 kayıp; ses kurtarılıyor
		await bekle(2000);
		bora.kayipHizi = zeynep.kayipHizi = 0;
		denetle('kısa kayıp uyarı vermez', /Ses bağlı/.test(panel()) && !kotu(s.id('ses-baglanti')) && !kotu(kutu), panel());
		bora.gizlemeOrani = 0.3; // gerçekten kesik
		await bekle(4000);
		denetle('sesi bozulan kişinin kutusu kırmızı, ne kadarının uydurulduğu yazar', kotu(kutu) && /ses uyduruldu/.test(kutu.title), kutu.title);
		denetle('tek kişininki paneli kırmızı yapmaz, altında yazar', /Ses bağlı.*bora: bağlantısı zayıf/.test(panel()) && !kotu(s.id('ses-baglanti')), panel());
		zeynep.gizlemeOrani = 0.3; // herkesten gelen bozuk: sorun bizde
		await bekle(4000);
		denetle('herkesinki bozuksa "Bağlantı zayıf"', /Bağlantı zayıf/.test(panel()) && kotu(s.id('ses-baglanti')), panel());
		await bekle(10000);
		const { veri } = s.gidenler('tani').find((m) => m.veri.esler);
		denetle('10 saniyede bir teşhis gider: mikrofonun yolu, kişiler', veri.mikrofon.yol === 'ham' && veri.esler.map((e) => e.ad).join() === 'bora,zeynep', JSON.stringify(veri));
	},

	'debug paneli: kanaldaki her kişiyle aramızdaki bağlantı': async () => {
		const s = await girisli();
		const { d, w } = s;
		// Bağlantı yeniden kurulunca tarayıcının sayaçları sıfırlanır, toplam sürer; geç gelen paket kaybı azaltır.
		const toplam = w.eval(`(() => {
			const es = esYap('x');
			const olc = (alinan, kayip, sn, uzak) => toplamBiriktir(es, new Map([
				['a', { type: 'inbound-rtp', packetsReceived: alinan, packetsLost: kayip }],
				['g', { type: 'outbound-rtp', packetsSent: alinan * 2, remoteId: 'r' }],
				['r', { type: 'remote-inbound-rtp', roundTripTime: sn, packetsLost: uzak }],
				['c', { type: 'candidate-pair', state: 'succeeded', nominated: true }],
			]));
			olc(100, 5, 0.02, 4);
			olc(200, 3, 0.04, 10);
			pcKapat(es);
			olc(50, 1);
			return JSON.stringify(es.toplam);
		})()`);
		denetle('iki yön ayrı sayılır; bağlantı yeniden kurulsa da toplam sürer', toplam === '{"gelen":{"alinan":250,"kayip":4},"giden":{"alinan":490,"kayip":10},"ping":60,"pingSayisi":2}', toplam);

		const durum = () => s.metin('debug-durum');
		const satirlar = () => s.hepsi('#debug-kisiler tr').map((x) => [...x.children].map((y) => y.textContent));
		s.tikla('kart-debug');
		denetle('kanalda değilken panel bunu söyler', durum() === 'Sesli kanalda değilsin.' && !s.gorunur('debug-tablo'), durum());
		await s.seseGir(['bora', 'ali', 'zeynep']);
		// Bora ile bağlantı kuruldu; ötekilerle henüz kurulmadı.
		w.eval("esler.get('bora').pc").connectionState = 'connected';
		await bekle(6000);
		const l = satirlar();
		denetle('dört kişilik kanalda üç satır: her kişiyle benim aramdaki bağlantı', l.length === 3 && l.map((x) => /^(ali|bora|zeynep)/.exec(x[0])[1]).join() === 'ali,bora,zeynep', JSON.stringify(l));
		denetle('açıkken yenilenir; henüz ölçülmeyende çizgi', l[0].join('|') === 'ali|—|—|—', l[0].join('|'));
		const [kisi, kayip, oran, ping] = l[1];
		const s1 = /^boragelen: 3 \/ (\d+) \((%[\d,]+)\)giden: 2 \/ (\d+) \((%[\d,]+)\)$/.exec(kisi);
		denetle('kişinin iki yönü, toplam kaybı, oranı ve pingi', !!s1 && Number(s1[1]) > 50 && kayip === `5/ ${Number(s1[1]) + Number(s1[3])}` && /^%\d/.test(oran) && ping === '31 ms', JSON.stringify(l[1]));
		w.eval('sesKapat()');
		denetle('kanaldan çıkınca son tablo kalır', satirlar().length === 3 && /değilsin; son ölçümler/.test(durum()), durum());
		s.esc();
		denetle('Escape paneli kapatır', !s.gorunur('debug'));
	},

	'vazgeçilen kanala geç gelen yanıtla girilmez': async () => {
		const s = await girisli();
		s.w.eval("sesAc('sesli-sohbet')");
		await bekle(60);
		s.w.eval('sesKapat()');
		s.sesGirdi(['bora']);
		await bekle(40);
		denetle('vazgeçilen kanala geç gelen yanıtla girilmez', s.say('ses-gir') === 1 && s.say('ses-cik') === 1 && !s.gorunur('ses-karti') && !s.w.eval('sesKanal'));
		s.w.eval("sesAc('sesli-sohbet')");
		await bekle(60);
		s.sesGirdi(['bora']);
		await bekle(40);
		denetle('sonra yeniden girilebilir', s.gorunur('ses-karti') && s.w.eval('sesKanal') === 'sesli-sohbet');
	},

	'giriş yanıtı beklenirken ayrılanın askıdaki yeri de bırakılır': async () => {
		const s = await girisli();
		await s.seseGir();
		await s.kopsun();
		denetle('yeniden bağlanırken dönülecek sesli kanal söylenir', s.son('giris').ses === 'sesli-sohbet');
		s.w.eval('sesKapat()');
		await s.hazir();
		denetle('yanıt gelmeden ayrılan kanalda hayalet kalmaz', s.say('ses-cik') === 1 && s.say('ses-gir') === 1, `${s.say('ses-cik')} ${s.say('ses-gir')}`);
	},

	'yanıt gelmeyen giriş: bağlantı yenilenir, vazgeçilir': async () => {
		const s = await girisli();
		s.w.eval("sesAc('sesli-sohbet')");
		await bekle(4000);
		s.w.eval('sesKapat()');
		await bekle(4000);
		s.w.eval("sesAc('sesli-sohbet')");
		await bekle(4000); // ilk girişin süresi doldu
		s.sesGirdi(['bora']);
		await bekle(40);
		denetle('çıkıp hemen yeniden girince mikrofon açık kalır', s.w.eval('sesKanal') === 'sesli-sohbet' && s.oc.sonIz.readyState === 'live' && !!s.w.eval('mikrofon'));
		s.w.eval('sesKapat()');
		const baglanti = s.oc.wsler.length;
		s.oc.sunucuSustu = true;
		s.w.eval("sesAc('sesli-sohbet')");
		await bekle(12000);
		denetle('yanıt gelmeyince bağlantı yenilenir, girişten vazgeçilir', s.oc.wsler.length > baglanti && !s.w.eval('sesGirisi || sesKanal || mikrofon') && s.oc.sonIz.readyState === 'ended');
	},

	'arka planda kapatılan sayfa dönünce sesli kanala girer (en çok 10 dakika sonra)': async () => {
		const donen = async (dk) => {
			const s = await girisli({ oturumDepo: { 'ses-devam': JSON.stringify({ grup: 'g1', kanal: 'sesli-sohbet', zaman: saat.simdi - dk * 60000 }) } });
			await bekle(600);
			return s;
		};
		const [yeni, eski] = [await donen(1), await donen(20)];
		denetle('arka planda kapatılan sayfa açılınca sesli kanala geri girer', yeni.son('ses-gir')?.kanal === 'sesli-sohbet' && !yeni.w.sessionStorage.getItem('ses-devam'));
		denetle('10 dakikadan eski not yok sayılır', !eski.say('ses-gir'));

		// Güncellemeden sonra herkes sırayla girer; beklerken başka sekmeye bakılabilir.
		const s = kur({ depo: GIRILMIS, oturumDepo: { 'ses-devam': JSON.stringify({ grup: 'g1', kanal: 'sesli-sohbet', zaman: saat.simdi }) } });
		await bekle(40);
		s.gorunurluk('hidden');
		s.gorunurluk('visible');
		await s.hazir();
		await bekle(600);
		denetle('girişi beklerken sekme değişse de kanala döner', s.son('ses-gir')?.kanal === 'sesli-sohbet');
		s.gorunurluk('hidden');
		s.sesGirdi(['bora']);
		denetle('arka plandayken girilen kanal da not edilir', /sesli-sohbet/.test(s.w.sessionStorage.getItem('ses-devam')), s.w.sessionStorage.getItem('ses-devam'));
	},

	'önceki sayfanın kanalına dönerken bağlantı koparsa yeniden bağlanınca girilir; vazgeçilirse girilmez': async () => {
		const donen = async () => {
			const s = await girisli({ oturumDepo: { 'ses-devam': JSON.stringify({ grup: 'g1', kanal: 'sesli-sohbet', zaman: saat.simdi }) } });
			await bekle(600);
			return s;
		};
		const yenidenBaglan = async (s) => {
			await s.kopsun();
			await s.hazir();
			await bekle(600);
			return s.say('ses-gir');
		};
		const s = await donen();
		denetle('yanıtı gelmeyen giriş yeniden bağlanınca yinelenir', s.say('ses-gir') === 1 && (await yenidenBaglan(s)) === 2);
		s.sesGirdi([]);
		s.oc.ws.close();
		s.tikla('ben-kapat');
		await bekle(5000);
		await s.hazir();
		await bekle(600);
		denetle('kopukken kanaldan ayrılan geri sokulmaz', s.say('ses-gir') === 2);

		const vazgecen = await donen();
		vazgecen.tikla('ben-kapat');
		denetle('girerken vazgeçen de', vazgecen.son('ses-cik') && (await yenidenBaglan(vazgecen)) === 1);

		const devreden = await donen();
		devreden.gelsin({ type: 'oturum-devralindi', message: 'Bu hesapla başka bir sekmede ya da cihazda girildi.' });
		devreden.tikla('burada-devam');
		await bekle(40);
		await devreden.hazir();
		await bekle(600);
		denetle('oturumu başka sekmeye geçen de', devreden.say('ses-gir') === 1);

		const dolu = await donen();
		dolu.gelsin({ type: 'hata', kod: 'ses-dolu', message: 'Bu sesli kanal dolu.' });
		denetle('kanalda yer kalmamışsa bir daha denenmez', (await yenidenBaglan(dolu)) === 1);
	},

	'yanıt uygulanırken bağlantı baştan kurulursa yenisi kurulur': async () => {
		const s = await girisli();
		await s.seseGir(['bora']);
		const eski = s.es('bora').pc;
		eski.setRemoteDescription = () => new Promise(() => {}); // kapanan bağlantının sözü sonuçlanmaz
		await s.yanitla('bora');
		s.gelsin({ type: 'yenile', from: 'bora', oturum: s.es('bora').oturum, tam: true });
		await bekle(40);
		await s.yanitla('bora');
		const { pc } = s.es('bora');
		denetle('yeni bağlantının yanıtı uygulanır', eski.kapandi && pc !== eski && pc.signalingState === 'stable', pc.signalingState);
	},

	'yavaş cihaz da bağlanır: teklifle yanıt tamamlanmadan baştan başlanmaz': async () => {
		const s = await girisli();
		const olan = () => `${s.oc.pcler.length} bağlantı, ${s.say('sdp')} açıklama, ${s.say('yenile')} istek`;
		const olmali = (ne, beklenen) => denetle(ne, olan() === beklenen, olan());
		s.oc.hazirlikMs = 20000;
		await s.seseGir(['bora', 'zeynep']);
		await s.teklifEt('zeynep');
		for (let i = 0; i < 3; i++) {
			await bekle(6000);
			s.gelsin({ type: 'yenile', from: 'bora' }); // teklif gelmedi: istiyor
		}
		olmali('hazırlanırken beklenir', '2 bağlantı, 0 açıklama, 0 istek');
		await bekle(3000);
		olmali("bora'ya teklif, zeynep'e yanıt gider", '2 bağlantı, 2 açıklama, 0 istek');
		await s.yanitla('bora');
		await bekle(10000);
		olmali('bağlanma süresi ancak anlaşınca başlar', '2 bağlantı, 2 açıklama, 0 istek');
		await bekle(3000);
		olmali('bağlanamayınca onarılır', '2 bağlantı, 2 açıklama, 1 istek');

		s.oc.hazirlikMs = 1e8;
		s.gelsin({ type: 'yenile', from: 'bora' });
		await bekle(28000);
		const kurulan = s.oc.pcler.length;
		await bekle(5000);
		denetle('hiç hazırlanamazsa 30 saniyede baştan kurulur', kurulan === 3 && s.oc.pcler.length === 4, `${kurulan} ${s.oc.pcler.length}`);
	},

	'iki uçtaki bağlantı aynı değilse teklif eden baştan kurar': async () => {
		const s = await girisli();
		await s.seseGir(['bora', 'zeynep']);
		await s.teklifEt('zeynep');
		const bora = s.es('bora');
		const olan = async (ileti) => {
			const [oturum, teklifler] = [bora.oturum, s.say('sdp', 'bora')];
			s.gelsin({ from: 'bora', izle: true, ...ileti });
			await bekle(20);
			return s.say('sdp', 'bora') === teklifler ? '' : bora.oturum === oturum ? 'yinelendi' : 'baştan';
		};
		const denetleOlan = async (ne, olmali, ileti) => {
			const o = await olan(ileti);
			denetle(ne, o === olmali, o);
		};
		await denetleOlan('teklif yanıt beklerken başka bağlantıdan söz edilmesi olağan', '', { type: 'izle', oturum: 'baska-oturum' });
		await denetleOlan('yanıtı kaybolan teklif yinelenir', 'yinelendi', { type: 'yenile', oturum: bora.oturum });
		await denetleOlan('karşıda bağlantı yoksa yinelenmez: öncekiyle yanıtlamışsa yenisiyle el sıkışılamaz', 'baştan', { type: 'yenile' });
		await s.yanitla('bora');
		await denetleOlan('aynı bağlantıdaysak dokunulmaz', '', { type: 'izle', oturum: bora.oturum });
		await denetleOlan('karşıda henüz bağlantı yoksa da', '', { type: 'izle' });
		await denetleOlan('adı bir başkası almış: bağlantı onunki değil', 'baştan', { type: 'izle', oturum: 'baska-oturum' });
		await s.yanitla('bora');

		const { pc } = s.es('zeynep');
		s.gelsin({ type: 'izle', from: 'zeynep', izle: true, oturum: 'baska-oturum' });
		await bekle(20);
		denetle('yanıtlayan, teklif edenin davranmasını bekler', s.es('zeynep').pc === pc && !pc.kapandi && !s.say('yenile', 'zeynep'));
		await s.kopsun();
		await s.hazir({ beyazListeAdlari: ['taha', 'bora', 'zeynep'] });
		s.sesGirdi(['bora', 'zeynep'], 'sesli-sohbet', true);
		denetle('dönünce herkese hangi bağlantıda olduğum söylenir', s.son('izle', 'bora').oturum === bora.oturum && s.son('izle', 'zeynep').oturum === 'zoturum12345', JSON.stringify(s.gidenler('izle')));
	},

	'ad değişikliği: teklif eden değişmiyorsa bağlantı sürer; değişiyorsa yeni yönle baştan kurulur': async () => {
		const s = await girisli({ depo: { ...GIRILMIS, 'ses-seviye-bora': '37', 'yayin-sustur-bora': '1', 'ses-seviye-ğ': '20' } });
		const degissin = async (eski, yeni) => {
			s.gelsin({ type: 'ad-degisti', eski, yeni });
			await bekle(20);
		};
		await s.seseGir(['bora', 'zeynep']);
		await s.yanitla('bora');
		await s.teklifEt('zeynep');
		await s.oc.baglansin();
		const [bora, zeynep] = [s.es('bora'), s.es('zeynep')];
		const [bPc, zPc] = [bora.pc, zeynep.pc];
		const yayin = { goruntu: true, ses: true };
		bPc.ontrack({ transceiver: bPc.tr[0], track: bPc.tr[0].receiver.track });
		s.seslidekiler({ taha: {}, bora: { yayin }, zeynep: {} });
		await bekle(150);
		const video = s.d.querySelector('.yayin-kart video');
		await degissin('bora', 'Boran');
		s.seslidekiler({ taha: {}, Boran: { yayin }, zeynep: {} });
		denetle('teklifi yine ben veriyorum: bağlantı sürer', s.es('Boran') === bora && !s.es('bora') && bora.pc === bPc && !bPc.kapandi && s.oc.pcler.length === 2);
		const kutu = s.kutu('Boran');
		denetle('kutusu yeni adla, konuşma halkası sürer', kutu?.querySelector('b').textContent === 'Boran' && kutu.classList.contains('konusuyor') && !s.hepsi('#ses-karti [aria-label*="bora "]').length && kutu.querySelector('[aria-label="Boran kişisinin ses seviyesi"]') && s.kutu('bora') === null, kutu?.outerHTML);
		denetle('kanal listesindeki satırında da', s.d.querySelector('.ses-uyesi[data-ad="Boran"]').classList.contains('konusuyor'));
		const kart = s.d.querySelector('.yayin-kart[data-ad="Boran"]');
		denetle('paylaşımının kartı da; görüntü kesilmez, paylaşım yeni başlamış sayılmaz', /Boran ekranını paylaşıyor/.test(kart?.textContent) && kart.contains(video) && s.durum() === 'bora adını değiştirdi: Boran', `${kart?.textContent} | ${s.durum()}`);
		const depo = (ad) => s.w.localStorage.getItem(ad);
		denetle('sesinin bendeki ayarı yeni adına geçer', depo('ses-seviye-Boran') === '37' && depo('yayin-sustur-Boran') === '1' && depo('ses-seviye-bora') === null && depo('yayin-sustur-bora') === null);
		s.kaydir(kutu.querySelector('input.ses-seviye'), 50);
		denetle('sonradan değişen ayar da yeni adına yazılır', depo('ses-seviye-Boran') === '50' && depo('ses-seviye-bora') === null);
		await bekle(60000);
		denetle('bağlantıya hiç dokunulmaz', s.oc.pcler.length === 2 && s.say('sdp', 'bora') === 1 && !s.say('sdp', 'Boran') && !s.say('yenile'));

		bPc.setRemoteDescription = () => new Promise(() => {}); // kapanan bağlantının sözü sonuçlanmaz
		s.w.eval("iceYenile(esler.get('Boran'))");
		await bekle(20);
		await s.yanitla('Boran');
		await degissin('Boran', 'ümit');
		denetle('artık teklifi o verecek: bağlantı bırakılır, teklifi beklenir', bPc.kapandi && !bora.pc && /bağlanıyor/.test(s.istatistik('ümit').textContent) && !zPc.kapandi, s.istatistik('ümit').textContent);
		await bekle(5000);
		denetle('beklerken hemen yenisi istenmez', !s.say('yenile'));
		s.gelsin({ type: 'sdp', from: 'ümit', sdp: { type: 'answer', sdp: UC_KANALLI }, oturum: bora.oturum });
		await bekle(20);
		denetle('eski yönden yolda kalan yanıt teklif sanılmaz', !bora.pc);
		await s.teklifEt('ümit', UC_KANALLI, 'uoturum12345');
		denetle('teklifi yanıtlanır', bora.pc?.signalingState === 'stable' && s.son('sdp').to === 'ümit' && s.son('sdp').sdp.type === 'answer' && s.son('sdp').oturum === 'uoturum12345', JSON.stringify(s.son('sdp')));

		await degissin('taha', 'ğ'); // zeynep'ten de ümit'ten de büyük
		denetle('ben değiştirince teklif sırası bana geçenlere hemen teklif gider', zPc.kapandi && ['zeynep', 'ümit'].every((ad) => s.son('sdp', ad).sdp.type === 'offer' && s.es(ad).pc.signalingState === 'have-local-offer') && s.oc.acikPc() === 2, JSON.stringify(s.son('sdp')));
		denetle('sesli kanaldaki satırım yeni adımla', s.id('ben-ses-satir').querySelector('b').textContent === 'ğ (sen)', s.metin('ben-ses-satir'));
		denetle('başka bir gruptaki adaşımın ses ayarı durur', depo('ses-seviye-ğ') === '20');
		const { oturum } = zeynep;
		await s.teklifEt('zeynep');
		denetle('eski yönden yolda kalan teklif yanıtlanmaz', zeynep.oturum === oturum && s.son('sdp', 'zeynep').sdp.type === 'offer');
		await s.yanitla('zeynep');
		denetle('yeni bağlantı kurulur', zeynep.pc.signalingState === 'stable');
	},

	'dönünce kanalda olmayan beklenir; kopukken adını değiştirmişse beklenmez, yeni adıyla bağlanılır': async () => {
		const s = await girisli();
		await s.seseGir(['bora', 'can']);
		await s.oc.baglansin();
		const [{ pc }, can] = [s.es('bora'), s.es('can')];
		await s.kopsun();
		await s.hazir({ beyazListeAdlari: ['taha', 'Boran', 'can'] });
		denetle('eski adıyla kalmaz', pc.kapandi && !s.es('bora') && !s.kutu('bora'));
		s.sesGirdi(['Boran'], 'sesli-sohbet', true);
		await bekle(20);
		denetle('yeni adıyla bağlanılır', s.es('Boran').pc && s.say('sdp', 'Boran') === 1);
		denetle('sunucuya henüz dönmemiş olanın bağlantısı sürer', can.bekleniyor && !can.pc.kapandi);
	},

	'RED iki ses kanalında önde; çözülemeyen RED o kişiyle bırakılır': async () => {
		const s = await girisli();
		await s.seseGir(['bora', 'zeynep']);
		const kodekler = (pc) => pc.tr.map((tr) => (tr.kodekler || []).map((k) => k.mimeType.split('/')[1]).join()).join(' | ');
		const [bora, zeynep] = [s.es('bora'), s.es('zeynep')];
		denetle('teklifte iki ses kanalında önde, Opus hemen ardında; görüntüye dokunulmaz', kodekler(bora.pc) === 'red,opus,G722,PCMU,telephone-event | red,opus,G722,PCMU,telephone-event | ', kodekler(bora.pc));
		await s.yanitla('bora');
		await s.teklifEt('zeynep');
		denetle('yanıt üretilirken de önde', zeynep.pc.yanitKodekleri.join() === 'audio/red,audio/red,', zeynep.pc.yanitKodekleri.join());
		denetle('anlaşıldığı görülür (giden ve gelen)', s.w.eval("['giden', 'gelen'].every((yon) => redAnlasildi(esler.get('bora').mik.tr, yon))"));
		await s.oc.baglansin();
		bora.pc.gizlemeOrani = 0.97; // çözülemiyor
		zeynep.pc.gizlemeOrani = 0.3; // kayıplı ama çözülüyor
		const teklifler = s.say('sdp', 'bora');
		await bekle(8000);
		const [tani] = s.tanilar('cozulemiyor');
		denetle('çözülemeyen ses teşhise yazılır', tani?.es === 'bora' && tani.kanal === 'ses' && tani.red === true, JSON.stringify(tani));
		denetle('onunla RED bırakılır: listeden çıkar, yeniden teklif verilir', bora.redKapali && kodekler(bora.pc).startsWith('opus,G722') && s.say('sdp', 'bora') === teklifler + 1, kodekler(bora.pc));
		denetle('kayıplı ama çözülen seste RED sürer, ipucunda yazar', !zeynep.redKapali && kodekler(zeynep.pc).startsWith('red') && /yedekli \(RED\)/.test(s.istatistik('zeynep').title), s.istatistik('zeynep').title);
		zeynep.pc.gizlemeOrani = 0.97;
		await bekle(8000);
		denetle('teklifi karşı taraf veriyorsa yenisi ondan istenir', zeynep.redKapali && s.say('yenile', 'zeynep') === 1 && s.son('yenile', 'zeynep').teklif === true, JSON.stringify(s.gidenler('yenile')));
	},

	'alıcı tamponu birikince bağlantı baştan kurulur, en çok 30 saniyede bir': async () => {
		const s = await girisli();
		await s.seseGir(['bora', 'zeynep']);
		await s.teklifEt('zeynep');
		denetle('masaüstünde ekran kilidi istenmez', !s.oc.ekranKilitleri.length);
		const [bora, zeynep] = [s.es('bora'), s.es('zeynep')];
		const [bPc, zPc] = [bora.pc, zeynep.pc];
		await s.oc.baglansin();
		await bekle(6000);
		denetle('tampon hedefindeyken bağlantıya dokunulmaz', bora.pc === bPc && zeynep.pc === zPc && !s.tanilar('birikme').length);
		bPc.tamponSn = zPc.tamponSn = 1.5;
		await bekle(4000);
		denetle('birikme teşhise yazılır', JSON.stringify(s.tanilar('birikme')[0]) === '{"olay":"birikme","es":"bora","kanal":"ses","tamponMs":1500,"hedefMs":50}', JSON.stringify(s.tanilar('birikme')));
		denetle('teklif eden bağlantıyı baştan kurar', bPc.kapandi && bora.pc !== bPc);
		const istekler = () => s.gidenler('yenile', 'zeynep').filter((m) => m.tam && m.oturum === 'zoturum12345').length;
		denetle('yanıtlayan ondan ister, kendisi kapatmaz', istekler() === 1 && !zPc.kapandi);
		await bekle(6000);
		denetle('30 saniye dolmadan yinelenmez', istekler() === 1);
		const yeniPc = bora.pc;
		s.gelsin({ type: 'yenile', from: 'bora', oturum: bora.oturum, tam: true });
		await bekle(40);
		denetle('karşı tarafın "baştan kur" isteğine uyulur', yeniPc.kapandi && bora.pc !== yeniPc);
	},

	"kalite: tavan hemen değişir, yedeği etkileyebilen yeniden anlaştırır; TURN'den giden ekran 3 Mbit/s": async () => {
		const s = await girisli();
		const { oc, w } = s;
		await s.seseGir(['bora', 'zeynep']);
		await s.teklifEt('zeynep');
		await s.yanitla('bora');
		const [bora, zeynep] = [s.es('bora'), s.es('zeynep')];
		const kisiler = [bora, zeynep];
		const tavan = ({ pc }, kanal) => pc.tr[kanal].parametreler.encodings[0];
		await w.eval('yayinBaslat(false)');
		await bekle(60);
		const { video } = oc.ekranSecenek;
		const [ekranIzi] = oc.ekranIzleri;
		denetle('ekran sınırsız istenir: çözünürlük sınırı yok, 120 kareye kadar', !video.width && !video.height && video.frameRate.ideal === 120 && video.frameRate.max === 120, JSON.stringify(video));
		denetle('gönderim tavanları: ses 192 kbps, ekran pratikte sınırsız ve 120 kare', kisiler.every((es) => tavan(es, 1).maxBitrate === 192000 && tavan(es, 2).maxBitrate === 100000000 && tavan(es, 2).maxFramerate === 120));

		s.tikla('ben-ayarlar');
		await bekle(30);
		const [teklifler, istekler] = [() => s.say('sdp', 'bora') - ilkTeklif, () => s.say('yenile', 'zeynep')];
		const ilkTeklif = s.say('sdp', 'bora');
		s.sec('ayar-kalite', 48);
		await bekle(800);
		denetle('mikrofonun kalitesi yeniden anlaşmadan değişir', kisiler.every((es) => tavan(es, 0).maxBitrate === 48000) && !teklifler() && !istekler());
		s.sec('ayar-yayin-kalite', 320);
		await bekle(30);
		denetle('seçilen kalitenin tavanı hemen uygulanır, seçim saklanır', kisiler.every((es) => tavan(es, 1).maxBitrate === 320000) && s.ayarlar().yayinSes === 320 && !teklifler() && !istekler());
		s.sec('ayar-yayin-kalite', 96);
		await bekle(60);
		s.sec('ayar-yayin-kalite', 256);
		await bekle(800);
		const istek = s.son('yenile', 'zeynep');
		denetle('art arda seçimden sonra bir kez yeniden anlaşılır', teklifler() === 1 && s.son('sdp', 'bora').oturum === bora.oturum && istekler() === 1 && istek.teklif === true && !istek.tam && istek.oturum === 'zoturum12345', JSON.stringify(istek));
		await s.yanitla('bora');
		await s.teklifEt('zeynep', UC_KANALLI.replace('v=0', 'v=0\r\no=- 1 2 IN IP4 127.0.0.1'));
		denetle('tavan son seçim', kisiler.every((es) => tavan(es, 1).maxBitrate === 256000), String(tavan(zeynep, 1).maxBitrate));

		const pc = bora.pc;
		const verilenler = [];
		pc.createOffer = (secenek) => {
			verilenler.push(!!secenek?.iceRestart);
			return Object.getPrototypeOf(pc).createOffer();
		};
		s.gelsin({ type: 'yenile', from: 'bora', oturum: 'baskaoturum1', teklif: true });
		await bekle(30);
		denetle('başka oturumun teklif isteği yok sayılır', !verilenler.length);
		s.gelsin({ type: 'yenile', from: 'bora', oturum: bora.oturum, teklif: true });
		await bekle(30);
		denetle('karşı tarafın teklif isteği: yalnızca yeni teklif, ICE yenilenmez', verilenler.join() === 'false' && bora.pc === pc);
		await s.yanitla('bora');

		await oc.baglansin();
		s.oc.adayTuru = 'relay';
		await bekle(2000);
		denetle('sunucu üzerinden giden ekran en çok 3 Mbit/s', tavan(bora, 2).maxBitrate === 3000000);
		s.oc.adayTuru = 'srflx';
		await bekle(2000);
		denetle('doğrudan bağlantıya dönünce yine sınırsız', tavan(bora, 2).maxBitrate === 100000000);
		w.eval('ekransizAyarla(true)');
		denetle('ekran gizliyken saniyede bir kare yakalanır', ekranIzi.kisit.frameRate.max === 1);
		w.eval('ekransizAyarla(false)');
		denetle('gösterilince yine 120 kareye kadar', ekranIzi.kisit.frameRate.max === 120 && !ekranIzi.kisit.width);

		w.eval("for (let i = 0; i < 7; i++) esler.set('k' + i, { bekleniyor: 0 })");
		denetle('paylaşılan sesin kalitesi on kişilik kanalda da düşmez', w.eval('ayar.yayinSes = 320, yayinSesHizi()') === 320);
		w.eval("for (let i = 0; i < 7; i++) esler.delete('k' + i)");
	},

	"RED'i gönderen seçer: istenmeyen ya da paket sığmayan yerde Opus öne alınır": async () => {
		const s = await girisli();
		const { w } = s;
		const siralar = (sdp, es = {}) => sesSiralari(w.eval('uzakAciklama')('offer', sdp, es).sdp);
		const OPUS_ONDE = RED_ONDE.replace(/SAVPF 63 111/g, 'SAVPF 111 63');
		denetle('varsayılan: iki ses kanalında da RED önde', siralar(RED_ONDE) === '63 111 | 63 111' && siralar(OPUS_ONDE) === '63 111 | 63 111', siralar(OPUS_ONDE));
		denetle('onunla RED bırakıldıysa Opus önde', siralar(RED_ONDE, { redKapali: true }) === '111 63 | 111 63');
		denetle('karşı taraf RED bilmiyorsa sıra değişmez', siralar(UC_KANALLI) === '111 | 111');

		s.tikla('ben-ayarlar');
		await bekle(30);
		const [mik, yayin, etiket] = ['ayar-mik-red', 'ayar-yayin-red', 'ayar-yayin-red-etiket'].map(s.id);
		denetle('iki RED kutusu da açık ve seçili, ne yaptığı yazar', [mik, yayin].every((k) => !k.disabled && k.checked) && /kopyasını/.test(etiket.title), etiket.title);
		for (const kalite of [320, 256]) {
			s.sec('ayar-yayin-kalite', kalite);
			denetle(`${kalite} kbps'de yedek pakete sığmaz: paylaşımın kutusu kapanır, nedeni yazar`, yayin.disabled && !yayin.checked && etiket.classList.contains('kapali') && /Bu kalitede desteklenmiyor.*192/.test(etiket.title) && !mik.disabled && siralar(RED_ONDE) === '63 111 | 111 63', etiket.title);
		}
		s.sec('ayar-yayin-kalite', 128);
		denetle('sığan kalitede kutu açılır, seçim geri gelir', !yayin.disabled && yayin.checked && !etiket.classList.contains('kapali'));
		mik.click();
		denetle('kapatılan yalnız o kanalda bırakılır', siralar(RED_ONDE) === '111 63 | 63 111');
		yayin.click();
		denetle('RED seçimleri saklanır', siralar(RED_ONDE) === '111 63 | 111 63' && !s.ayarlar().mikRed && !s.ayarlar().yayinRed && s.ayarlar().yayinSes === 128, JSON.stringify(s.ayarlar()));
	},
};
