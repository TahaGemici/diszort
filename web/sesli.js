// Sesli kanal: giriş, çıkış ve eş bağlantıları.
'use strict';

// ---------------------------------------------------------------- sesli kanal: giriş / çıkış

let sesGirisSirasi = 0; // her girişin numarası: vazgeçilen girişin süre denetimi yenisini bozmasın
async function sesAc(kanal) {
	cekmeceleriKapat();
	if (sesKanal === kanal) {
		sesKartiAc();
		return;
	}
	if (sesGiriliyor) return; // çift tıklama: ikinci mikrofon akışı açılıp sızmasın
	if (!bagliyim) return durum('Sunucuya bağlanmadan sesli kanala girilmez.', true);
	const sira = ++sesGirisSirasi;
	sesGiriliyor = true;
	sesHedef = kanal;
	sesVazgecilen = '';
	sesBaglami(); // ses bağlamını bu tıklamayla başlat (tarayıcı otomatik oynatma kuralı)
	if (mikBirakilsin()) {
		// Susturulmuş giriliyor ve susturulunca mikrofon bırakılıyor: mikrofon (telefonda görüşme kipi)
		// ancak açınca alınır.
		mikrofonuBirak();
		mikBirakildi = true;
	} else {
		mikBirakildi = false;
		const mikVar = await mikrofonHazirla();
		if (!mikVar) durum(mikHatasi + '; kanala yalnızca dinleyici olarak giriliyor.', true);
	}
	if (sira !== sesGirisSirasi) return; // vazgeçilip yeniden girildi: sürdüren o
	if (!bagliyim || sesHedef !== kanal) {
		sesGiriliyor = false;
		if (!sesKanal) mikrofonuBirak();
		return;
	}
	iceTazeMi();
	gonder({ type: 'ses-gir', kanal, sessiz: mikSessizMi(), sagir: ayar.sagir, yayin: yayinBilgisi() });
	// Yanıt gelmezse (bağlantı koptu) kilit açılsın.
	setTimeout(() => {
		if (sesGiriliyor && sira === sesGirisSirasi) {
			sesGiriliyor = false;
			sesHedef = '';
			if (!sesKanal) mikrofonuBirak();
		}
	}, 10000);
}

function sesGirisiBasarisiz() {
	if (!sesGiriliyor && sesKanal) return;
	sesGiriliyor = false;
	sesHedef = '';
	if (!sesKanal) {
		// Yeniden bağlanırken kanal dolmuş ya da silinmiş olabilir: sesi tamamen kapat.
		sesKapat(false);
		mikrofonuBirak();
		mikDugmeleriCiz();
	}
}

function sesKatil(m) {
	const kanal = m.kanal;
	if (kanal === sesVazgecilen) return; // sunucu arkasından gelen 'ses-cik' ile çıkardı
	const devam = !!m.devam && sesKanal === kanal;
	iceAyarla(m.ice);
	const yeniGiris = !devam && sesKanal !== kanal;
	sesGiriliyor = false;
	sesHedef = '';
	if (!devam) {
		// Yeni kanal ya da taze giriş: eski bağlantıların hepsi kapanır.
		for (const ad of [...esler.keys()]) esKapat(ad);
		konusanlar.clear();
	}
	sesKanal = kanal;
	const liste = new Set(m.kisiler.filter((a) => a !== benimAdim));
	if (devam) {
		// Listede olmayanlar belki birazdan geri dönecek (sunucu yeniden başladı): hemen kapatma.
		for (const es of esler.values()) if (!liste.has(es.ad) && !es.bekleniyor) es.bekleniyor = Date.now();
	}
	for (const ad of liste) esGirdi(ad, devam, false);
	sesArayuzuAc();
	if (!kendiOlcer && mikrofon) gidenIzKur();
	if (yeniGiris) mikBirakmayiUygula(); // yanıt yoldayken susturuldu ya da susturma kalktı
	ekranAcikTut();
	arkaPlandaTut(yeniGiris);
	sesGozcuBaslat();
	taniBaslat();
	istatistikBaslat();
	kurtarmaBaslat();
	bitHizlariniAyarla();
	yayinlarCiz();
	if (yeniGiris) {
		sesGirisZamani = Date.now();
		durum(`${kanalAdi(kanal)} kanalına girdin.` + (mikHatasi ? ` (${mikHatasi}; yalnızca dinliyorsun)` : '') + (kulaklikNotuBekliyor ? ' ' + KULAKLIK_NOTU : ''));
		kulaklikNotuBekliyor = false;
		sesCal('giris');
	}
}

function sesKapat(bildir = true) {
	if (bildir && bagliyim && (sesKanal || sesHedef)) {
		gonder({ type: 'ses-cik' });
		sesVazgecilen = sesHedef;
	}
	const vardi = !!sesKanal;
	sesKanal = '';
	sesHedef = '';
	sesGiriliyor = false;
	for (const ad of [...esler.keys()]) esKapat(ad);
	konusanlar.clear();
	if (vardi) sesCal('cikis');
	mikrofonuBirak();
	mikBirakildi = false;
	ekranKilidiniBirak();
	arkaPlanBirak();
	yayinDurdur(false); // ekran paylaşımı (ekransız da) kanaldan çıkınca biter
	sesKaynagiKapat();
	sesArayuzuKapat();
	sesGozcuDurdur();
	taniDurdur();
	istatistikDurdur();
	kurtarmaDurdur();
	sesDevamKaydet();
	debugCiz();
	if (vardi && bildir) durum('Sesli kanaldan ayrıldın.');
}

$('ben-kapat').addEventListener('click', () => sesKapat());

function mikDegistir() {
	if (ayar.sagir) {
		// Sağırken mikrofonu açmak sağırlığı da kaldırır (Discord gibi).
		ayar.sagir = false;
		ayar.mikKapali = false;
	} else ayar.mikKapali = !ayar.mikKapali;
	ayarKaydet();
	sesDurumunuUygula();
	sesCal(ayar.mikKapali ? 'sessiz' : 'acik');
}
function sagirDegistir() {
	ayar.sagir = !ayar.sagir;
	ayarKaydet();
	sesDurumunuUygula();
	sesCal(ayar.sagir ? 'sessiz' : 'acik');
}
function sesDurumunuUygula() {
	mikDurumuUygula();
	mikBirakmayiUygula();
	for (const es of esler.values()) esSesUygula(es);
	mikDugmeleriCiz();
	benSatiriCiz();
	if (sesKanal) gonder({ type: 'sessiz', sessiz: mikSessizMi(), sagir: ayar.sagir });
}
$('ben-mikrofon').addEventListener('click', mikDegistir);
$('ben-sagir').addEventListener('click', sagirDegistir);
// Ses kartındaki kopyaları (telefonda kullanıcı kartı çekmecede kalıyor).
$('kart-mikrofon').addEventListener('click', mikDegistir);
$('kart-sagir').addEventListener('click', sagirDegistir);
$('kart-ayril').addEventListener('click', () => sesKapat());

function mikDugmeleriCiz() {
	const mikKapali = ayar.mikKapali || ayar.sagir;
	for (const d of [$('ben-mikrofon'), $('kart-mikrofon')]) {
		ikonKoy(d, mikKapali ? 'mik-kapali' : 'mik');
		d.classList.toggle('kapali', mikKapali);
		d.setAttribute('aria-pressed', String(mikKapali));
		d.title = mikKapali ? 'Mikrofonu aç (Ctrl+Shift+M)' : 'Mikrofonu kapat (Ctrl+Shift+M)';
		d.setAttribute('aria-label', mikKapali ? 'Mikrofonu aç' : 'Mikrofonu kapat');
	}
	for (const s of [$('ben-sagir'), $('kart-sagir')]) {
		ikonKoy(s, ayar.sagir ? 'kulaklik-kapali' : 'kulaklik');
		s.classList.toggle('kapali', ayar.sagir);
		s.setAttribute('aria-pressed', String(ayar.sagir));
		s.title = ayar.sagir ? 'Sesleri aç (Ctrl+Shift+D)' : 'Sağırlaştır: gelen sesleri kapat (Ctrl+Shift+D)';
		s.setAttribute('aria-label', ayar.sagir ? 'Sesleri aç' : 'Sağırlaştır');
	}
	let alt = 'çevrimiçi';
	if (sesKanal) {
		if (ayar.sagir) alt = 'sağırlaştırıldın';
		else if (mikAliniyor) alt = 'mikrofon açılıyor…';
		else if (ayar.mikKapali && (gidenIz || mikBirakildi)) alt = 'mikrofon kapalı';
		else alt = !gidenIz ? 'yalnızca dinliyorsun' : ayar.mikKapali ? 'mikrofon kapalı' : kanalAdi(sesKanal);
	} else if (sesGiriliyor) alt = 'bağlanıyor…';
	$('ben-alt').textContent = alt;
}

// ---------------------------------------------------------------- sesli kanal: eşler

const esSayisi = () => [...esler.values()].filter((e) => !e.bekleniyor).length;

function esYap(ad) {
	const es = {
		ad,
		teklifci: benimAdim > ad, // her çiftte teklifi adı büyük olan verir (çakışma olmaz)
		pc: null,
		oturum: '',
		tr: null,
		adaylar: [], // [{ oturum, aday }] — uzak açıklama gelmeden gelen ICE adayları
		kuyruk: Promise.resolve(),
		olusturma: Date.now(),
		sorunBasi: 0,
		kurtarma: 0,
		sonKurtarma: 0,
		sonYenile: 0,
		bekleniyor: 0, // listede yok ama geri dönmesi bekleniyor (zaman)
		// Debug paneli: ikimiz de kanaldayken aramızda gidip gelen ve kaybolan paketler, ping örnekleri.
		// sayaclar: tarayıcının bu bağlantıdaki son sayaçları (bağlantı yeniden kurulunca sıfırdan başlar).
		toplam: { gelen: { alinan: 0, kayip: 0 }, giden: { alinan: 0, kayip: 0 }, ping: 0, pingSayisi: 0 },
		sayaclar: new Map(),
		seviye: kayitliSeviye('ses-seviye-' + ad),
		susturuldu: depoOku('ses-sustur-' + ad) === '1',
		konusuyor: false,
		ses: null,
		olcer: null,
		// Yayın: tr = mikrofon kanalı, trSes = ekran paylaşımının sesi, trGoruntu = ekran görüntüsü.
		trSes: null,
		trGoruntu: null,
		izliyor: true, // o, benim ekranımı izliyor (görüntüyü kapatırsa ona gönderilmez; ses gider)
		izliyorum: true, // ben onun ekranını izliyorum
		yayinSeviye: kayitliSeviye('yayin-seviye-' + ad), // paylaştığı sesin seviyesi, yalnızca bende
		yayinSusturuldu: depoOku('yayin-sustur-' + ad) === '1', // paylaştığı sesi kendim için susturdum
		yayinSesOgesi: null,
		yayinAkis: null, // paylaştığı sesin akışı (seviye ölçeri için)
		yayinOlcer: null,
		goruntuOgesi: null,
		uzakGoruntu: null,
	};
	es.ses = sesOgesi('ses-akis');
	esSesUygula(es);
	return es;
}
// Kayıtlı ses seviyesi (%0-100; yoksa ya da bozuksa 100).
function kayitliSeviye(anahtar) {
	const n = Number(depoOku(anahtar, '100'));
	return Number.isFinite(n) && n >= 0 && n <= 100 ? n : 100;
}
// Gelen sesin <audio>'su: görünmez ama çizilir (iOS display:none'u çalmıyor).
function sesOgesi(sinif) {
	const a = el('audio', sinif);
	a.autoplay = true;
	a.setAttribute('playsinline', '');
	$('ses-akislari').append(a);
	return a;
}

// Eş kanala girdi (devam: bağlantılar sürüyor olabilir, yeniden kurma).
function esGirdi(ad, devam, bildir) {
	if (!ad || ad === benimAdim || !sesKanal) return;
	let es = esler.get(ad);
	if (es) es.bekleniyor = 0;
	if (es && devam && es.izleGitmedi) izleBildir(es);
	if (es && devam && es.pc) {
		if (esSaglikli(es) || es.turnYenile) return esGeriDondu(es); // bağlantı sürüyor
		// Bağlantı var ama bozuk: teklif eden önce ICE'yi yeniler (DTLS korunur), olmazsa baştan
		// kurar; yanıtlayan teklif edenden ister.
		if (!es.teklifci) yenileIste(es, true);
		else if (es.pc.remoteDescription && es.pc.signalingState === 'stable') iceYenile(es);
		else esYenidenKur(es);
		return;
	}
	if (es && !devam) esKapat(ad);
	es = esler.get(ad) || esOlustur(ad);
	// Teklif eden bağlantıyı kurar; yanıtlayanın bağlantısı teklif gelince (onun oturumuyla) kurulur.
	if (!es.pc && es.teklifci) pcKur(es, '');
	// Yanıtlayan taraf: karşıda eski bir bağlantı kalmış olabilir; teklif istemeyi garantiye al.
	if (!es.teklifci && devam) yenileIste(es, true);
	if (bildir && !devam) sesCal('kisi-girdi');
	sesKartiOzetCiz();
	bitHizlariniAyarla();
}

function esOlustur(ad) {
	const es = esYap(ad);
	esler.set(ad, es);
	esKutusuOlustur(es);
	return es;
}

function esCikti(ad) {
	if (!esler.has(ad)) return;
	esKapat(ad);
	sesCal('kisi-cikti');
	sesKartiOzetCiz();
	bitHizlariniAyarla();
}

function pcKapat(es) {
	if (es.pc) {
		const pc = es.pc;
		es.pc = null;
		pc.onicecandidate = pc.ontrack = pc.onconnectionstatechange = pc.onnegotiationneeded = pc.onicecandidateerror = null;
		dene(() => pc.close());
	}
	es.tr = es.trSes = es.trGoruntu = null;
	if (es.olcer) es.olcer.dur();
	es.olcer = null;
	if (es.yayinOlcer) es.yayinOlcer.dur();
	es.yayinOlcer = null;
	es.yayinAkis = null;
	if (es.ses) es.ses.srcObject = null;
	if (es.yayinSesOgesi) es.yayinSesOgesi.srcObject = null;
	if (es.goruntuOgesi) es.goruntuOgesi.srcObject = null;
	es.uzakGoruntu = null;
	es.olcum = es.gidenOlcum = es.yayinOlcum = null;
	es.sayaclar.clear();
	es.alici = es.yayinAlici = null;
	es.yayinGidenOlcum = es.yayinGiden = null;
	es.goruntuGidenOlcum = es.goruntuGiden = null;
	es.pencere = [];
	es.yayinPencere = [];
	es.cozulemeyen = {};
	yankiReferansGuncelle();
}

function esKapat(ad) {
	const es = esler.get(ad);
	if (!es) return;
	pcKapat(es);
	if (es.ses) es.ses.remove();
	if (es.yayinSesOgesi) es.yayinSesOgesi.remove();
	if (es.goruntuOgesi) es.goruntuOgesi.remove();
	if (es.kutu) es.kutu.remove();
	esler.delete(ad);
	konusmaGuncelle(ad, false);
	sesAcDugmesiGuncelle();
	yayinlarCiz();
	yankiReferansGuncelle();
}

// Eşe yeni bir RTCPeerConnection kur. Teklif eden yeni bir oturum kimliği üretir ve kanalları açar:
// sırasıyla mikrofon (izi varsa onunla), ekran paylaşımının sesi ve görüntüsü (paylaşım yokken boş
// durur, başlayınca yalnızca iz takılır, yeniden anlaşma gerekmez). Yanıtlayan,
// teklifteki oturum kimliğini alır ve kanalları teklifin kendisi oluşturur (önceden açılan kanal
// teklifin m-line'ıyla eşleşmiyor → tek yönlü ses).
function pcKur(es, oturum) {
	pcKapat(es);
	let pc;
	try {
		pc = new RTCPeerConnection(pcAyari());
	} catch (h) {
		console.warn('RTCPeerConnection kurulamadı', h);
		return;
	}
	es.pc = pc;
	es.sonTeklif = '';
	es.oturum = oturum || (es.teklifci ? rastgeleKimlik(12) : '');
	es.olusturma = Date.now();
	es.sorunBasi = Date.now();
	es.uzakAkis = null;
	es.pencere = [];
	pc.onicecandidate = (e) => {
		if (es.pc === pc && e.candidate) gonder({ type: 'ice', to: es.ad, ice: e.candidate, oturum: es.oturum });
	};
	pc.ontrack = (e) => {
		if (es.pc !== pc) return;
		const tur = izTuru(pc, e.transceiver, e.track);
		if (tur === 'goruntu') uzakGoruntuBagla(es, e.track);
		else if (tur === 'yayinSes') uzakYayinSesiBagla(es, e.track);
		else uzakSesBagla(es, e.track);
	};
	pc.onconnectionstatechange = () => {
		if (es.pc === pc) esDurumDegisti(es);
	};
	// ICE toplama hataları (STUN/TURN'e ulaşılamıyor, 701 vb.) teşhise yazılır.
	pc.onicecandidateerror = (e) => {
		if (es.pc === pc) taniGonder({ olay: 'ice-hata', es: es.ad, kod: e.errorCode, metin: e.errorText, url: e.url });
	};
	if (es.teklifci) {
		pc.onnegotiationneeded = () => {
			if (es.pc === pc) teklifVer(es);
		};
		try {
			es.tr = pc.addTransceiver(gidenIz || 'audio', { direction: 'sendrecv' });
			es.trSes = pc.addTransceiver(yayin.ses || 'audio', { direction: 'sendrecv' });
			es.trGoruntu = pc.addTransceiver(gidenGoruntu(es) || 'video', { direction: 'sendrecv' });
			kodekSirasiAyarla(es);
		} catch (h) {
			console.warn('ses kanalı açılamadı', h);
		}
	}
	esIstatistikYaz(es, 'bağlanıyor…', '');
}

// Eş bağlantısındaki kanallar sırasıyla: 1. ses = mikrofon, 2. ses = yayın sesi, görüntü = ekran.
// (Teklif edende ekleme sırası, yanıtlayanda teklifteki m-line sırası; ikisi aynıdır.)
function kanallariBul(pc) {
	const trler = pc.getTransceivers().filter((t) => t.receiver && t.receiver.track);
	const sesler = trler.filter((t) => t.receiver.track.kind === 'audio');
	return { mik: sesler[0] || null, ses: sesler[1] || null, goruntu: trler.find((t) => t.receiver.track.kind === 'video') || null };
}
function izTuru(pc, tr, iz) {
	if (iz && iz.kind === 'video') return 'goruntu';
	if (!tr) return 'mik';
	return kanallariBul(pc).ses === tr ? 'yayinSes' : 'mik';
}

function pcAyari() {
	const ayari = { iceServers: ice.iceServers || [], bundlePolicy: 'max-bundle', rtcpMuxPolicy: 'require' };
	// Teşhis: localStorage 'zorla-turn'=1 → yalnızca TURN (relay) adayları (NAT/TURN denemek için).
	if (depoOku('zorla-turn', '') === '1') ayari.iceTransportPolicy = 'relay';
	return ayari;
}

const esKapandi = (es) => !es.pc || es.pc.signalingState === 'closed';
// Açıklamamızı (teklif ya da yanıt) karşıya gönder; kaybolduysa aynısını yinele.
const aciklamaGonder = (es) => gonder({ type: 'sdp', to: es.ad, sdp: es.pc.localDescription, oturum: es.oturum });
function esSaglikli(es) {
	if (esKapandi(es)) return false;
	const d = es.pc.connectionState;
	if (d === 'connected') return true;
	return (d === 'new' || d === 'connecting') && Date.now() - es.olusturma < 15000;
}

async function teklifVer(es, iceYenidenBaslat = false) {
	const pc = es.pc;
	if (!pc || pc.signalingState !== 'stable' || !bagliyim) return;
	try {
		const teklif = await pc.createOffer(iceYenidenBaslat ? { iceRestart: true } : undefined);
		if (es.pc !== pc || pc.signalingState !== 'stable') return;
		await pc.setLocalDescription(yerelAciklama(teklif));
		es.teklifZamani = Date.now();
		aciklamaGonder(es);
	} catch (h) {
		console.warn('teklif', es.ad, h);
		// Bağlam (teşhis): ICE yenilemesi miydi, hangi durumda, açıklamalardaki m-line'lar (mid sırası).
		const midler = (d) => (d && d.sdp ? (d.sdp.match(/^a=mid:\S+/gm) || []).map((x) => x.slice(6)).join(',') : null);
		taniGonder({
			olay: 'teklif-hata',
			es: es.ad,
			metin: hataYazi(h).slice(0, 160),
			iceYenile: iceYenidenBaslat,
			sinyal: pc.signalingState,
			yerel: midler(pc.localDescription),
			uzak: midler(pc.remoteDescription),
			kanallar: pc.getTransceivers().map((t) => `${t.mid}:${t.currentDirection || t.direction}`).join(' '),
		});
	}
}

function sdpGeldi(ad, sdp, oturum) {
	if (!sesKanal || !ad || !sdp || !sdp.type) return;
	const es = esler.get(ad) || esOlustur(ad);
	es.bekleniyor = 0;
	// Aynı kişiden art arda gelen açıklamalar sırayla işlensin.
	es.kuyruk = es.kuyruk
		.then(() => sdpIsle(es, sdp, String(oturum || '')))
		.catch((h) => {
			console.warn('sdp', ad, h);
			taniGonder({ olay: 'sdp-hata', es: ad, tur: sdp.type, metin: hataYazi(h).slice(0, 200) });
		});
}

async function sdpIsle(es, sdp, oturum) {
	if (esler.get(es.ad) !== es) return;
	if (sdp.type === 'offer') {
		if (es.teklifci) return; // bu çiftte teklif veren biziz; karşıdan teklif beklenmez
		// Yeni oturum (karşı taraf bağlantıyı sıfırdan kurdu) → biz de sıfırdan kurarız.
		if (esKapandi(es) || es.oturum !== oturum) pcKur(es, oturum);
		const pc = es.pc;
		if (!pc) return;
		// Aynı teklif yeniden geldi (yanıtımız kayboldu ya da iki istek çakıştı): yeniden UYGULAMA,
		// yanıtı yinele. Aynı ICE yenileme teklifini ikinci kez uygulamak, yeni aday çifti seçildiği
		// halde sesin akmamasına yol açıyordu.
		if (es.sonTeklif === sdp.sdp && pc.signalingState === 'stable' && pc.localDescription && pc.localDescription.type === 'answer') return aciklamaGonder(es);
		if (pc.signalingState !== 'stable') {
			// Yarım kalmış bir anlaşma: geri al ve yeni teklifi uygula.
			try {
				await pc.setLocalDescription({ type: 'rollback' });
			} catch {
				pcKur(es, oturum);
			}
		}
		pcSunuculariniTazele(es.pc);
		await es.pc.setRemoteDescription({ type: 'offer', sdp: opusAyarla(sdp.sdp, es) });
		es.sonTeklif = sdp.sdp;
		await adaylariUygula(es);
		// Teklifin m-line'larına bağlanan kanallar: yönü sendrecv yap ve gönderilecek izleri bağla
		// (mikrofon; ekran paylaşımının sesi; ekran gösteriliyorsa ve o izliyorsa görüntü). ÖNEMLİ: izi
		// bağlamadan yanıt üretilirse Firefox "recvonly" yanıt verip sesi tek yöne düşürüyor.
		const k = kanallariBul(es.pc);
		if (!k.mik || !k.ses || !k.goruntu) throw new Error('teklifte mikrofon, yayın sesi ve görüntü kanalları yok');
		const bagla = async (t, iz) => {
			dene(() => (t.direction = 'sendrecv'));
			if (t.sender.track !== iz) await t.sender.replaceTrack(iz || null).catch(() => {});
		};
		es.tr = k.mik;
		es.trSes = k.ses;
		es.trGoruntu = k.goruntu;
		// Yanıttaki kodek sırası: karşı taraf bize bu sırayla gönderir (RED önde: kayıplara karşı yedek).
		kodekSirasiAyarla(es);
		await bagla(k.mik, gidenIz);
		await bagla(k.ses, yayin.ses);
		await bagla(k.goruntu, gidenGoruntu(es));
		const yanit = await es.pc.createAnswer();
		await es.pc.setLocalDescription(yerelAciklama(yanit));
		aciklamaGonder(es);
		bitHiziAyarla(es);
		taniGonder({ olay: 'yanit', es: es.ad, yon: k.mik.direction, mid: k.mik.mid != null ? String(k.mik.mid) : null, iz: !!k.mik.sender.track });
	} else if (sdp.type === 'answer') {
		const pc = es.pc;
		// Başka bir (eski) bağlantının yanıtı ise yok say.
		if (!es.teklifci || !pc || es.oturum !== oturum || pc.signalingState !== 'have-local-offer') return;
		try {
			await pc.setRemoteDescription({ type: 'answer', sdp: opusAyarla(sdp.sdp, es) });
		} catch (h) {
			// Yanıt uygulanamadı (ör. karşı taraf bağlantıyı sıfırdan kurdu, DTLS parmak izi değişti):
			// bağlantıyı baştan kur.
			esYenidenKur(es);
			throw h;
		}
		await adaylariUygula(es);
		bitHiziAyarla(es);
		const tr = es.tr;
		if (tr && tr.currentDirection && tr.currentDirection !== 'sendrecv') {
			taniGonder({ olay: 'tek-yon-yanit', es: es.ad, anlasilan: tr.currentDirection });
		}
	}
}

async function adaylariUygula(es) {
	const pc = es.pc;
	if (!pc || !pc.remoteDescription) return;
	const bekleyen = es.adaylar.splice(0);
	for (const { oturum, aday } of bekleyen) {
		if (oturum !== es.oturum) continue; // başka bir (eski) bağlantının adayı
		await pc.addIceCandidate(aday).catch(() => {});
	}
}

function iceGeldi(ad, aday, oturum) {
	const es = esler.get(ad);
	if (!es || !aday) return;
	oturum = String(oturum || '');
	if (es.pc && es.oturum === oturum && es.pc.remoteDescription) {
		es.pc.addIceCandidate(aday).catch(() => {});
	} else if (es.adaylar.length < 200) {
		// Uzak açıklama ya da yeni oturumun bağlantısı henüz kurulmadı: sakla.
		es.adaylar.push({ oturum, aday });
	}
}

// Yanıtlayan taraf "bağlantımız bozuk / bende yok" diyor (yalnızca teklif eden alır).
// tam: karşı taraf bağlantının baştan kurulmasını istiyor (alıcı tamponunda birikme; bkz.
// birikmeGozcusu): ICE yenilemek yetmez, yeni bağlantı kurulur.
function yenileGeldi(ad, oturum, tam = false, teklif = false) {
	if (!sesKanal || !ad || ad === benimAdim) return;
	if (teklif) {
		// Karşı taraf gönderdiği sesin kalitesini değiştirdi: Firefox'ta Opus hedefi yalnızca yeniden
		// anlaşmada uygulanır (kodlayıcısı bizim teklifimizden ayarlanır). Bağlantı sağlamsa yalnızca
		// yeni teklif; ICE yenilenmez, bağlantı kurulmaz. Teklifimiz yoldaysa o da yeni değeri taşır.
		const es = esler.get(ad);
		const pc = es && es.pc;
		if (es && es.teklifci && pc && !esKapandi(es) && String(oturum || '') === es.oturum && pc.signalingState === 'stable' && pc.remoteDescription) teklifVer(es);
		return;
	}
	const es = esler.get(ad) || esOlustur(ad);
	es.bekleniyor = 0;
	if (!es.teklifci) return;
	if (tam) {
		taniGonder({ olay: 'yeniden-kur-istendi', es: es.ad });
		esYenidenKur(es);
		return;
	}
	oturum = String(oturum || '');
	const pc = es.pc;
	if (pc && !esKapandi(es) && pc.signalingState === 'have-local-offer' && pc.localDescription) {
		// Teklifimiz zaten yolda (iki taraf aynı anda davrandı ya da teklif kayboldu): aynısını yinele.
		// Burada baştan kurmak, süren ICE yenilemesini yarıda keserdi.
		return aciklamaGonder(es);
	}
	if (pc && !esKapandi(es) && oturum && oturum === es.oturum && pc.remoteDescription && pc.signalingState === 'stable' && es.kurtarma < 2) {
		// Aynı bağlantı, karşıda sorun var: ICE'yi yenile (DTLS ve ses bağlantısı korunur).
		es.kurtarma++;
		es.sonKurtarma = Date.now();
		iceYenile(es);
		return;
	}
	// Karşı tarafta bağlantı yok (sayfa yenilendi) ya da ICE yenilemesi tutmadı: baştan kur.
	esYenidenKur(es);
}

function yenileIste(es, zorla) {
	if (!bagliyim || es.teklifci) return;
	const simdi = Date.now();
	if (!zorla && simdi - es.sonYenile < 6000) return;
	es.sonYenile = simdi;
	gonder({ type: 'yenile', to: es.ad, oturum: es.oturum || '' });
}

// Teklif eden: bağlantıyı yeni oturumla baştan kur (yeni teklif negotiationneeded ile gider).
function esYenidenKur(es) {
	if (!es.teklifci || !sesKanal) return;
	taniGonder({ olay: 'yeniden-kur', es: es.ad, eski: es.oturum });
	pcKur(es, '');
	esIzBagla(es);
}

// Eş kanalda göründü (geri döndü): bekleyen işleri şimdi yap.
function esGeriDondu(es) {
	if (!es.pc) return;
	if (es.turnYenile) {
		// Yalnızca teklif eden davranır: iki taraf birden davranınca aynı ICE yenileme teklifi iki kez
		// uygulanıyor, yeni aday çifti seçildiği halde ses akmıyordu. Yanıtlayan, bağlantı gerçekten
		// bozulursa kurtarma döngüsüyle ister.
		es.turnYenile = false;
		if (es.teklifci) {
			taniGonder({ olay: 'turn-yenilendi', es: es.ad });
			iceYenile(es);
		}
		return;
	}
	// O yokken gönderdiğimiz teklif sunucuda düştü: yinele.
	if (es.teklifci && es.pc.signalingState === 'have-local-offer' && es.pc.localDescription) {
		es.teklifZamani = Date.now();
		aciklamaGonder(es);
	}
}

function pcSunuculariniTazele(pc) {
	if (!pc || pc.signalingState === 'closed' || !(ice.iceServers || []).length) return;
	dene(() => pc.setConfiguration({ ...pc.getConfiguration(), iceServers: ice.iceServers }));
}

// ICE takıldıysa yeni adaylarla (taze TURN şifresiyle) yeniden dene; DTLS/ses bağlantısı korunur.
function iceYenile(es) {
	const pc = es.pc;
	if (!pc || pc.signalingState !== 'stable' || !es.teklifci) return;
	pcSunuculariniTazele(pc);
	esIstatistikYaz(es, 'bağlantı yenileniyor…', 'orta');
	taniGonder({ olay: 'ice-yenile', es: es.ad, deneme: es.kurtarma });
	teklifVer(es, true);
}

function esDurumDegisti(es) {
	const d = es.pc.connectionState;
	taniGonder({ olay: 'durum', es: es.ad, durum: d, ice: es.pc.iceConnectionState });
	if (d === 'connected') {
		es.sorunBasi = 0;
		es.kurtarma = 0;
		es.baglandiZaman = Date.now();
		bitHiziAyarla(es);
		calmayiDene(es);
		// Yayınını kapattığım kişiye (bağlantı yeniden kurulduysa) bunu yinele.
		if (!es.izliyorum) gonder({ type: 'izle', to: es.ad, izle: false });
	} else if (!es.sorunBasi) es.sorunBasi = Date.now();
	if (d === 'failed') esIstatistikYaz(es, 'bağlantı koptu · yeniden deneniyor', 'kotu');
	if (d === 'disconnected') esIstatistikYaz(es, 'bağlantı kesiliyor…', 'orta');
	if (d === 'failed') kurtarmaTuru();
	sesPaneliCiz();
}

// Kurtarma döngüsü (saniyede bir): bozuk ya da hiç kurulamayan bağlantıları onarır. Teklif eden
// önce ICE'yi yeniler (2 kez), olmazsa bağlantıyı baştan kurar; yanıtlayan, teklif edenden ister.
// Bekleme her denemede artar (en fazla 30 sn). Sunucu bağlantısı yokken bir şey yapılmaz.
let kurtarmaZamanlayici = null;
function kurtarmaBaslat() {
	if (!kurtarmaZamanlayici) kurtarmaZamanlayici = setInterval(kurtarmaTuru, 1000);
}
function kurtarmaDurdur() {
	clearInterval(kurtarmaZamanlayici);
	kurtarmaZamanlayici = null;
}
// Sunucu yeniden başladıktan sonra listede olmayan eş ne kadar beklenir: giriş freni herkesi sırayla
// içeri alır (varsayılan 10 saniyede 1), son kişi (kişi sayısı × aralık) sonra dönebilir. Bağlantısı
// sağlam olan bu sürede kapatılmaz (P2P ses sürüyor); bağlantısı ölmüş olan 25 sn sonra kapatılır.
const donusBeklemesi = () => Math.max(25000, (girisAraligi / Math.max(1, girisKovasi)) * (esler.size + 1) + 15000);
function kurtarmaTuru() {
	if (!sesKanal) return;
	const simdi = Date.now();
	for (const es of [...esler.values()]) {
		if (es.bekleniyor) {
			const gecen = simdi - es.bekleniyor;
			const olu = !es.pc || es.pc.connectionState === 'failed' || es.pc.connectionState === 'closed';
			if (gecen > donusBeklemesi() || (olu && gecen > 25000)) {
				esKapat(es.ad);
				sesKartiOzetCiz();
			}
			continue;
		}
		if (!bagliyim) continue;
		if (!es.pc) {
			// Teklif eden: bağlantı yoksa kur. Yanıtlayan: teklif kendiliğinden gelir; 8 sn'de gelmezse iste.
			if (es.teklifci) esYenidenKur(es);
			else if (simdi - es.olusturma > 8000) yenileIste(es);
			continue;
		}
		// Teklif hiç gönderilemedi (o an sunucu bağlantısı yoktu): şimdi gönder.
		if (es.teklifci && es.pc.signalingState === 'stable' && !es.pc.localDescription && !es.pc.remoteDescription) {
			teklifVer(es);
			continue;
		}
		const d = es.pc.connectionState;
		if (d === 'connected') {
			es.sorunBasi = 0;
			es.kurtarma = 0;
			continue;
		}
		// Teklif yolda kayboldu (sunucu o sırada kapalıydı): yinele.
		if (es.teklifci && es.pc.signalingState === 'have-local-offer' && simdi - (es.teklifZamani || 0) > 8000 && es.pc.localDescription) {
			es.teklifZamani = simdi;
			aciklamaGonder(es);
		}
		if (!es.sorunBasi) es.sorunBasi = simdi;
		const esik = d === 'failed' || d === 'closed' ? 0 : d === 'disconnected' ? 5000 : 12000;
		if (simdi - es.sorunBasi < esik) continue;
		const bekleme = Math.min(30000, 4000 * 2 ** Math.min(es.kurtarma, 3));
		if (simdi - es.sonKurtarma < bekleme) continue;
		es.sonKurtarma = simdi;
		es.kurtarma++;
		if (es.teklifci) {
			if (es.kurtarma <= 2 && es.pc.remoteDescription && es.pc.signalingState === 'stable') iceYenile(es);
			else esYenidenKur(es);
		} else yenileIste(es, true);
	}
}
