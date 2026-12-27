// Mikrofon ve yolu: RNNoise, konuşma eşiği.
'use strict';

// ---------------------------------------------------------------- sesli kanal: mikrofon

const mikSessizMi = () => ayar.mikKapali || ayar.sagir || !gidenIz;

// kip: telefonda kulaklık kipi (bkz. telefonKulaklikKipi): yankı engelleme kapalı, Bluetooth'ta
// telefonun kendi mikrofonu.
// Gürültü bastırma RNNoise'da (mikrofonun yolu): tarayıcınınki kapalı istenir (iki kez bastırmak sesi
// bozar); RNNoise bu tarayıcıda kurulamıyorsa tarayıcınınki açılır. Otomatik kazanç hep kapalı (konuşma
// boyunca seviyeyi oynatıyor, sessizlikte gürültüyü yükseltiyordu; seviye elle ayarlanır).
function mikKisitlari(kip = null) {
	const k = {
		echoCancellation: kip ? false : ayar.yankiEngel,
		noiseSuppression: !rnnoiseKullanilir(),
		autoGainControl: false,
		channelCount: { ideal: 1 },
		sampleRate: { ideal: 48000 },
	};
	if (ayar.mikId) k.deviceId = { exact: ayar.mikId };
	else if (kip && kip.deviceId) k.deviceId = { exact: kip.deviceId };
	return k;
}

// Telefonda kulaklıkla konuşurken çalan ses (paylaşılan müzik) tam kalitede kalsın. Chrome (ve ona
// dayanan Samsung Internet vb.) Android'de yankı engellemeli bir mikrofon açılınca telefonu görüşme
// kipine alır (MODE_IN_COMMUNICATION): çalan ses görüşme yolundan geçer, Bluetooth kulaklık tek
// kanallı görüşme profiline (HFP) düşer ("mikrofonu açınca ses korkunç oluyor"). Chromium'un kaynağına
// göre (media/audio/android/audio_manager_android.cc) yankı engellemesi kapalı açılan mikrofonda
// ("all audio input processing is disabled") görüşme kipine geçilmez, ses medya yolunda kalır. Ayrıca
// varsayılan mikrofon istenince kablolu > USB > Bluetooth kulaklık sırasıyla bir "iletişim aygıtı"
// seçilir (CommunicationDeviceSelector): Bluetooth seçilirse kulaklık yine görüşme profiline geçer.
// Bu yüzden telefonda kulaklık takılıysa (mikrofon listesinde Chrome'un sabit adlarıyla "Bluetooth
// headset", "Wired headset" ya da "USB audio" varsa) yankı engellemesi kapalı istenir (kulaklıkta
// hoparlör yok, yankı olmaz); yalnızca Bluetooth kulaklık varsa ses telefonun kendi mikrofonundan
// ("Speakerphone") alınır, kulaklık müzik profilinde kalır. Ses ayarlarında bir mikrofon seçildiyse
// ona dokunulmaz. Aygıt adları mikrofon izni verilmeden gizlidir: o zaman varsayılan mikrofon açılır.
let telefonKulaklik = null; // son açılışta: { kulaklik: 'bluetooth' | 'kablolu', deviceId }
async function telefonKulaklikKipi() {
	if (!androidMi() || !dokunmatik() || ayar.mikId) return null;
	let liste;
	try {
		liste = await navigator.mediaDevices.enumerateDevices();
	} catch {
		return null;
	}
	const ad = (a) => String((a && a.label) || '').trim().toLowerCase();
	const girisler = liste.filter((a) => a.kind === 'audioinput');
	const bt = girisler.some((a) => ad(a) === 'bluetooth headset');
	const kablolu = girisler.some((a) => ad(a) === 'wired headset' || ad(a) === 'usb audio');
	if (!bt && !kablolu) return null;
	if (kablolu) return { kulaklik: 'kablolu', deviceId: null }; // varsayılan seçim kulaklığın kendisi
	const telefon = girisler.find((a) => ad(a) === 'speakerphone');
	return { kulaklik: 'bluetooth', deviceId: telefon ? telefon.deviceId : null };
}
// Konuşurken kulaklık takılıp çıkarılırsa (Bluetooth bağlandı/koptu) mikrofon o anki duruma göre
// yeniden açılır: kulaklık çıkınca ses telefonun hoparlöründen çalar ve yankı engelleme gerekir;
// takılınca görüşme kipinden çıkılır (Bluetooth'ta telefonun mikrofonuna geçilir). Aygıt
// değişiklikleri art arda gelir: 1 sn beklenir. Yalnızca kip değiştiyse dokunulur.
let kulaklikDenetimi = null;
function kulaklikDegistiMi() {
	if (!androidMi() || !dokunmatik() || ayar.mikId) return;
	clearTimeout(kulaklikDenetimi);
	kulaklikDenetimi = setTimeout(async () => {
		kulaklikDenetimi = null;
		if (!sesKanal || !mikrofon || mikBirakildi || mikAliniyor) return;
		const yeni = await telefonKulaklikKipi();
		const eski = telefonKulaklik;
		const ayni = (!yeni && !eski) || (!!yeni && !!eski && yeni.kulaklik === eski.kulaklik && yeni.deviceId === eski.deviceId);
		if (ayni || !sesKanal || !mikrofon) return;
		taniGonder({ olay: 'kulaklik-degisti', eski: eski ? eski.kulaklik : null, yeni: yeni ? yeni.kulaklik : null });
		mikrofonuYenile();
	}, 1000);
}
let kulaklikBildirildi = false;
let kulaklikNotuBekliyor = false; // kanala girerken: not giriş iletisine eklenir (yoksa üstüne yazılırdı)
const KULAKLIK_NOTU = 'Bluetooth kulaklık: sesin telefonun mikrofonundan alınıyor; kulaklık müzik kalitesinde kalır (kulaklığın mikrofonu telefonu görüşme kipine alıp sesi bozardı).';

function mikHataMetni(h) {
	const ad = h && h.name;
	if (ad === 'NotFoundError' || ad === 'OverconstrainedError') return 'Mikrofon bulunamadı';
	if (ad === 'NotReadableError') return 'Mikrofon başka bir uygulamada kullanılıyor';
	if (ad === 'NotAllowedError' || ad === 'SecurityError') return 'Mikrofon izni verilmedi';
	return 'Mikrofon açılamadı';
}

async function mikrofonAc() {
	if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw Object.assign(new Error('desteklenmiyor'), { name: 'NotSupportedError' });
	const kip = await telefonKulaklikKipi();
	telefonKulaklik = kip;
	// RNNoise hazır mı (tarayıcının gürültü bastırması buna göre istenir): en çok 3 sn beklenir.
	await Promise.race([rnnoiseYukle(), new Promise((r) => setTimeout(r, 3000))]);
	try {
		const akis = await navigator.mediaDevices.getUserMedia({ audio: mikKisitlari(kip) });
		if (kip && kip.kulaklik === 'bluetooth' && kip.deviceId && !kulaklikBildirildi) {
			kulaklikBildirildi = true;
			if (sesGiriliyor) kulaklikNotuBekliyor = true;
			else durum(KULAKLIK_NOTU);
		}
		return akis;
	} catch (h) {
		// Seçili mikrofon çıkarılmış: varsayılanla dene.
		if (h && (h.name === 'OverconstrainedError' || h.name === 'NotFoundError') && (ayar.mikId || (kip && kip.deviceId))) {
			if (ayar.mikId) {
				ayar.mikId = '';
				ayarKaydet();
			}
			telefonKulaklik = kip ? { ...kip, deviceId: null } : null;
			return navigator.mediaDevices.getUserMedia({ audio: mikKisitlari(telefonKulaklik) });
		}
		throw h;
	}
}

// Mikrofonu hazırla (yoksa al). Alınamazsa kanala yalnızca dinleyici olarak girilir.
async function mikrofonHazirla() {
	if (mikrofon && mikrofon.getAudioTracks().some((t) => t.readyState === 'live')) return true;
	mikrofonuBirak();
	try {
		const akis = await mikrofonAc();
		mikrofonuKullan(akis);
		return true;
	} catch (h) {
		mikHatasi = mikHataMetni(h);
		gidenIzKur();
		return false;
	}
}

function mikrofonuKullan(akis) {
	const eski = mikrofon;
	mikrofon = akis;
	mikHatasi = '';
	const iz = akis.getAudioTracks()[0];
	if (iz) {
		dene(() => (iz.contentHint = 'speech'));
		iz.addEventListener('ended', () => {
			if (mikrofon === akis) mikrofonBitti();
		});
	}
	gidenIzKur();
	if (eski && eski !== akis) eski.getTracks().forEach((t) => t.stop());
}

function mikrofonuBirak() {
	islemiKapat();
	if (mikrofon) mikrofon.getTracks().forEach((t) => t.stop());
	mikrofon = null;
	gidenIz = null;
	if (kendiOlcer) kendiOlcer.dur();
	kendiOlcer = null;
}

// Mikrofon istendi, o arada susturuldu ya da kanaldan çıkıldı: gelen akış kullanılmaz (susturulmuşken
// aygıt açık kalmasın); açınca yeniden alınır. Dönüş: akış bırakıldı.
function mikrofonGereksiz(akis) {
	if (sesKanal && !mikBirakilsin()) return false;
	if (akis) akis.getTracks().forEach((t) => t.stop());
	if (sesKanal) {
		mikrofonuBirak();
		mikBirakildi = true;
		gidenIzKur();
		mikDugmeleriCiz();
	}
	return true;
}

// Mikrofon izi kendiliğinden bittiyse (aygıt çıkarıldı, telefon araması, izin geri alındı):
// yeniden almayı dene; eşlere yeni iz bağlanır, yeniden anlaşma gerekmez.
let mikKurtariliyor = false;
function mikrofonBitti() {
	if (mikKurtariliyor || (!sesKanal && !sesGiriliyor)) return;
	if (sesKanal && mikBirakilsin()) {
		// Susturulmuşken zaten bırakılacaktı: yeniden alma, açınca alınır.
		mikrofonuBirak();
		mikBirakildi = true;
		gidenIzKur();
		return;
	}
	mikKurtariliyor = true;
	durum('Mikrofon bağlantısı kesildi; yeniden alınıyor…', true);
	setTimeout(async () => {
		try {
			if (mikrofonGereksiz(null)) return;
			const akis = await mikrofonAc();
			if (mikrofonGereksiz(akis)) return;
			mikrofonuKullan(akis);
			durum('Mikrofon yeniden bağlandı.');
		} catch (h) {
			mikrofonuBirak();
			mikHatasi = mikHataMetni(h);
			gidenIzKur();
			durum(mikHatasi + '; yalnızca dinliyorsun.', true);
		} finally {
			mikKurtariliyor = false;
			sesUyarisiCiz();
			gonder({ type: 'sessiz', sessiz: mikSessizMi(), sagir: ayar.sagir });
		}
	}, 500);
}

function islemiKapat() {
	if (!mikIslem) return;
	if (mikIslem.dugum) mikYoluKapat(mikIslem);
	else
		dene(() => {
			mikIslem.kaynak.disconnect();
			mikIslem.kazanc.disconnect();
		});
	mikIslem = null;
}

// ---------------------------------------------------------------- mikrofonun yolu: RNNoise ve konuşma eşiği
//
// Mikrofon her zaman RNNoise'dan (gürültü bastırma, hep açık; kullanıcı kapatamaz) geçer, ardından
// mikrofon seviyesi ve konuşma eşiği (kapı) uygulanır: web/gurultu.js (AudioWorklet), rnnoise.wasm.
// Ses bağlamı çalışmıyorsa (kullanıcı etkileşimi yok, iOS arka planda) ya da yol henüz hazır değilse ham
// mikrofon gider, hazır olunca yol kurulur. RNNoise kurulamazsa (AudioWorklet/WebAssembly yok, dosya
// gelmedi) tarayıcının gürültü bastırması kullanılır. Bilgisayar sesi (paylaşım) bu yoldan geçmez.
let rnnoiseBayt = null;
let rnnoiseYuklemesi = null;
let rnnoiseYok = false;
const rnnoiseOlur = () => !rnnoiseYok && typeof AudioWorkletNode === 'function' && typeof WebAssembly === 'object' && typeof fetch === 'function';
// RNNoise kullanılacak mı: tarayıcı destekliyor ve dosya geldi.
const rnnoiseKullanilir = () => rnnoiseOlur() && !!rnnoiseBayt;
function rnnoiseYukle() {
	if (!rnnoiseOlur()) return Promise.resolve(false);
	if (!rnnoiseYuklemesi) {
		rnnoiseYuklemesi = fetch('rnnoise.wasm')
			.then((r) => {
				if (!r.ok) throw new Error('HTTP ' + r.status);
				return r.arrayBuffer();
			})
			.then((b) => {
				rnnoiseBayt = b;
				return true;
			})
			.catch((h) => {
				rnnoiseYok = true;
				taniGonder({ olay: 'rnnoise-yok', neden: 'dosya', metin: hataYazi(h).slice(0, 160) });
				return false;
			});
	}
	return rnnoiseYuklemesi;
}
// Worklet modülü bağlam başına bir kez yüklenir.
function gurultuModulu(ac) {
	if (!ac.gurultuModulu) {
		const m = { durum: 'yukleniyor', soz: null };
		ac.gurultuModulu = m;
		try {
			m.soz = ac.audioWorklet.addModule('gurultu.js').then(
				() => {
					m.durum = 'hazir';
				},
				(h) => {
					m.durum = 'yok';
					rnnoiseYok = true;
					taniGonder({ olay: 'rnnoise-yok', neden: 'modul', metin: hataYazi(h).slice(0, 160) });
				},
			);
		} catch {
			m.durum = 'yok';
			rnnoiseYok = true;
			m.soz = Promise.resolve();
		}
	}
	return ac.gurultuModulu;
}
// Konuşma eşiği dBFS olarak (null: kapalı); seviye çubuğuyla aynı ölçek (-60…-10 dBFS).
const esikDb = () => (ayar.esik > 0 ? -60 + ayar.esik / 2 : null);
// Akıştan işlenmiş iz: RNNoise → seviye → eşik. Hazır değilse null döner ve hazırlığı başlatır; hazır
// olunca hazir() çağrılır.
function mikYoluKur(akis, ac, hazir) {
	if (!rnnoiseOlur() || !ac || ac.state !== 'running' || !ac.audioWorklet || !akis) return null;
	const m = gurultuModulu(ac);
	if (m.durum !== 'hazir' || !rnnoiseBayt) {
		if (m.durum !== 'yok') {
			Promise.all([m.soz, rnnoiseYukle()]).then(() => {
				if (m.durum === 'hazir' && rnnoiseBayt) hazir();
			});
		}
		return null;
	}
	try {
		const kaynak = ac.createMediaStreamSource(akis);
		const dugum = new AudioWorkletNode(ac, 'gurultu', {
			numberOfInputs: 1,
			numberOfOutputs: 1,
			outputChannelCount: [1],
			channelCount: 1,
			channelCountMode: 'explicit',
			channelInterpretation: 'speakers',
			processorOptions: { wasm: rnnoiseBayt, kazanc: ayar.mikSeviye / 100, esik: esikDb() },
		});
		const hedef = ac.createMediaStreamDestination();
		kaynak.connect(dugum);
		dugum.connect(hedef);
		const yol = { kaynak, dugum, hedef, akis, ac, iz: hedef.stream.getAudioTracks()[0], olcum: null, hata: null };
		dugum.port.onmessage = (e) => gurultuIletisi(yol, e.data || {});
		return yol;
	} catch (h) {
		taniGonder({ olay: 'rnnoise-yok', neden: 'dugum', metin: hataYazi(h).slice(0, 160) });
		return null;
	}
}
function mikYoluKapat(yol) {
	dene(() => {
		yol.dugum.port.postMessage({ tur: 'kapat' });
		yol.kaynak.disconnect();
		yol.dugum.disconnect();
	});
}
const mikYoluAyarla = (yol) => yol.dugum.port.postMessage({ tur: 'ayar', kazanc: ayar.mikSeviye / 100, esik: esikDb() });
function gurultuIletisi(yol, v) {
	if (v.tur === 'olcum') {
		yol.olcum = v;
		gurultuDurumuCiz(yol);
	} else if (v.tur === 'hata') {
		// RNNoise kurulamadı (wasm): tarayıcının gürültü bastırmasına dön (mikrofon onunla yeniden açılır).
		yol.hata = v.metin || 'hata';
		rnnoiseYok = true;
		taniGonder({ olay: 'rnnoise-yok', neden: 'wasm', metin: String(v.metin || '').slice(0, 160) });
		if (yol === mikIslem) mikrofonuYenile();
		else if (yol === denemeYolu) $('ayar-mik-dene').click();
	}
}
// Ayarlardaki seviye çubuğu (eşikten önceki seviye; eşik işareti aynı ölçekte) ve RNNoise'un sonucu.
function gurultuDurumuCiz(yol) {
	if ($('ayarlar').hidden || (yol !== mikIslem && yol !== denemeYolu)) return;
	const o = yol.olcum;
	if (!o) return;
	$('ayar-olcer-dolgu').style.width = Math.round(Math.max(0, Math.min(1, (o.cikisDb + 60) / 50)) * 100) + '%';
	$('ayar-olcer-dolgu').classList.toggle('kapali', !o.acik);
	const bastirma = Math.min(0, o.rnnDb - o.girisDb);
	$('ayar-gurultu-sonuc').textContent = `şu an: konuşma olasılığı %${Math.round(o.konusma * 100)}, gürültü ${Math.round(bastirma)} dB` + (ayar.esik > 0 ? (o.acik ? ' · ses gidiyor' : ' · eşiğin altında, ses gitmiyor') : '');
}
function gurultuDurumuYaz() {
	$('ayar-gurultu-durum').textContent = rnnoiseKullanilir() || (rnnoiseOlur() && !rnnoiseYuklemesi) ? 'Gürültü bastırma: RNNoise (hep açık)' : 'Gürültü bastırma: tarayıcınınki (RNNoise bu tarayıcıda çalışmadı)';
	$('ayar-gurultu-sonuc').textContent = '';
}

// Eşlere gidecek izi hazırla: mikrofonun yolu (RNNoise → seviye → eşik) hazırsa onun çıkışı; değilse
// (yol yükleniyor ya da kurulamıyor) mikrofon seviyesi %100 ise mikrofon izinin kendisi, değilse
// WebAudio kazancından geçen iz. Yankı engelleme mikrofonda (yakalamada) uygulanır.
function gidenIzKur() {
	const mikIz = (mikrofon && mikrofon.getAudioTracks()[0]) || null;
	// Ses bağlamı çalışmıyorsa (kullanıcı etkileşimi olmadan açıldı, iOS arka plana aldı) WebAudio yolu
	// SESSİZLİK üretir: o durumda ham mikrofon izi gönderilir, bağlam açılınca yol kurulur.
	const ac = mikIz ? sesBaglami() : null;
	const calisiyor = !!ac && ac.state === 'running';
	const ayni = !!mikIslem && mikIslem.akis === mikrofon && mikIslem.ac === ac;
	let iz = mikIz;
	if (calisiyor && ayni && mikIslem.dugum) {
		mikYoluAyarla(mikIslem);
		iz = mikIslem.iz;
	} else {
		const yol = calisiyor ? mikYoluKur(mikrofon, ac, () => mikrofon && mikrofon.getAudioTracks()[0] === mikIz && gidenIzKur()) : null;
		if (yol) {
			islemiKapat();
			mikIslem = yol;
			iz = yol.iz;
		} else if (calisiyor && ayar.mikSeviye !== 100) {
			// RNNoise yok (ya da henüz hazır değil): mikrofon seviyesi WebAudio kazancıyla.
			if (ayni && mikIslem.kazanc) {
				mikIslem.kazanc.gain.value = ayar.mikSeviye / 100;
				iz = mikIslem.iz;
			} else {
				islemiKapat();
				try {
					const kaynak = ac.createMediaStreamSource(mikrofon);
					const kazanc = ac.createGain();
					kazanc.gain.value = ayar.mikSeviye / 100;
					const hedef = ac.createMediaStreamDestination();
					kaynak.connect(kazanc);
					kazanc.connect(hedef);
					mikIslem = { kaynak, kazanc, hedef, akis: mikrofon, ac, iz: hedef.stream.getAudioTracks()[0] };
					iz = mikIslem.iz;
				} catch {
					mikIslem = null;
				}
			}
		} else islemiKapat();
	}
	gidenIz = iz;
	mikDurumuUygula();
	for (const es of esler.values()) esIzBagla(es);
	if (kendiOlcer) kendiOlcer.dur();
	kendiOlcer = sesKanal && mikrofon ? seviyeOlcer(mikIslem ? mikIslem.hedef.stream : mikrofon, kendiSeviye) : null;
	benSatiriCiz();
	sesUyarisiCiz();
}

function mikDurumuUygula() {
	const acik = !(ayar.mikKapali || ayar.sagir);
	if (gidenIz) gidenIz.enabled = acik;
	// Kazanç yolundayken ham iz de kapansın (tarayıcının "mikrofon kullanılıyor" ışığı doğru kalsın).
	if (mikrofon) for (const t of mikrofon.getAudioTracks()) t.enabled = acik;
}

// Susturulmuşken (ya da sağırken) mikrofon tamamen kapalıdır: aygıt bırakılır. Telefon mikrofon açık
// oldukça görüşme kipindedir (Android'de her açık mikrofon böyledir): Bluetooth kulaklık tek kanallı,
// 16 kHz görüşme profiline (HFP) geçer, çalan ses telefonun görüşme işlemlerinden geçer. Susturulmuş
// dinleyen bunlara katlanmasın: paylaşılan müzik tam kalitede çalar. Açınca mikrofon yeniden alınır
// (izin çoktan verildi, birkaç yüz ms). Masaüstünde de böyle: tarayıcının "mikrofon kullanılıyor"
// ışığı susturulmuşken söner.
const mikBirakilsin = () => ayar.mikKapali || ayar.sagir;

// Susturma/sağırlaştırma değişti: gerekiyorsa mikrofonu bırak ya da yeniden al. Yeniden alırken
// (izin çoktan verildi, birkaç yüz ms) yeniden susturulursa sonunda yine bırakılır.
function mikBirakmayiUygula() {
	if (!sesKanal) return;
	sondayiPlanla();
	if (mikBirakilsin()) {
		if (!mikrofon) return;
		mikrofonuBirak();
		mikBirakildi = true;
		gidenIzKur();
		mikDugmeleriCiz();
		return;
	}
	if (!mikBirakildi || mikAliniyor) return;
	mikAliniyor = mikYenidenAl();
	mikDugmeleriCiz();
}
async function mikYenidenAl() {
	const tamam = await mikrofonHazirla();
	mikAliniyor = null;
	if (!sesKanal) {
		mikrofonuBirak();
		return;
	}
	if (mikBirakilsin()) {
		// Alınırken yeniden susturuldu.
		if (mikrofon) {
			mikrofonuBirak();
			gidenIzKur();
		}
		mikDugmeleriCiz();
		return;
	}
	mikBirakildi = false;
	if (!tamam) durum(mikHatasi + '; yalnızca dinliyorsun.', true);
	mikDurumuUygula();
	mikDugmeleriCiz();
	benSatiriCiz();
	sesUyarisiCiz();
	gonder({ type: 'sessiz', sessiz: mikSessizMi(), sagir: ayar.sagir });
}

function esIzBagla(es) {
	const tr = es.tr;
	if (!tr || !tr.sender || !es.pc || es.pc.signalingState === 'closed') return Promise.resolve();
	if (tr.sender.track === gidenIz) return Promise.resolve();
	return tr.sender
		.replaceTrack(gidenIz || null)
		.then(() => bitHiziAyarla(es))
		.catch((h) => console.warn('iz bağlanamadı', es.ad, h));
}
