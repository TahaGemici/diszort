// Mikrofon: alınması, bırakılması ve eşlere giden izi (RNNoise → seviye → konuşma eşiği).
'use strict';

let mikrofon = null; // açık mikrofonun akışı
let mikYolu = null; // mikrofondan eşlere giden ize: { tur, akis, iz, … }
let gidenIz = null; // eşlere giden iz
let mikHatasi = ''; // alınamadıysa nedeni: kanalda yalnızca dinlenir
let mikMesgul = false; // alınamadı ama geçici (başka uygulamada, telefon çalıyor): sayfa öne gelince yeniden denenir
let mikAliniyor = null; // süren alma (Promise)
let mikYeniden = false; // alınırken ayar değişti: bir daha alınır
let mikDeneniyor = false; // ayarlarda "Mikrofonu dene"
let mikBeklesin = false; // paylaşılacak ses aygıtı açılıyor (bkz. aygitSesiniPaylas)
let kendiOlcer = null;

// Mikrofon ancak konuşulabiliyorken açıktır; susturulunca aygıt bırakılır. Telefon, mikrofon açık oldukça görüşme
// kipindedir: Bluetooth kulaklık dar bantlı görüşme profiline geçer, çalan müzik bozulur. Masaüstünde de tarayıcının
// "mikrofon kullanılıyor" ışığı söner. Açınca birkaç yüz ms'de yeniden alınır.
const mikKapaliMi = () => ayar.mikKapali || ayar.sagir;
const mikGerekli = () => !mikBeklesin && (sesKanal || sesGirisi ? !mikKapaliMi() : mikDeneniyor);
const mikCanli = () => mikrofon?.getAudioTracks()[0].readyState === 'live';

// Mikrofonu olması gereken duruma getir: kanala girince/çıkınca, susturma değişince, mikrofon bitince. Alınıyorsa sonunu
// bekleten söz döner.
function mikrofonuUydur() {
	if (!mikGerekli()) mikrofonuBirak();
	else if (!mikCanli()) return mikrofonuAl();
}
// Ayarı ya da kulaklık değişti: yenisi alınır, eşlere takılır, eskisi kapanır (konuşma kesilmez).
function mikrofonuYenile() {
	mikYeniden = !!mikAliniyor;
	if (mikGerekli()) mikrofonuAl();
}
function mikrofonuAl() {
	mikAliniyor ??= (async () => {
		do {
			mikYeniden = false;
			// Chrome, Android'de görüşme kipine girip girmemeye ancak başka giriş açık değilken karar verir.
			if (ANDROID) mikrofonuBirak();
			await mikrofonIste().then(mikrofonuKullan, mikrofonAlinamadi);
		} while (mikYeniden && mikGerekli());
		mikAliniyor = null;
		mikCiz();
		sessizBildir();
	})();
	mikCiz();
	return mikAliniyor;
}

function mikrofonuKullan(akis) {
	if (!mikGerekli()) return akisiDurdur(akis); // istenirken susturuldu ya da kanaldan çıkıldı
	if (mikHatasi) durum('Mikrofon açıldı.');
	mikHatasi = '';
	const eski = mikrofon;
	mikrofon = akis;
	const [iz] = akis.getAudioTracks();
	iz.contentHint = 'speech';
	iz.addEventListener('ended', () => mikrofon === akis && mikrofonBitti());
	gidenIzKur();
	akisiDurdur(eski);
}
function mikrofonAlinamadi(h) {
	const metin =
		{
			NotFoundError: 'Mikrofon bulunamadı',
			OverconstrainedError: 'Mikrofon bulunamadı',
			NotReadableError: 'Mikrofon başka bir uygulamada kullanılıyor',
			NotAllowedError: 'Mikrofon izni verilmedi',
		}[h.name] || 'Mikrofon açılamadı';
	if (mikCanli()) return durum(metin, true); // eskisi sürüyor
	mikHatasi = metin;
	mikMesgul = !['NotFoundError', 'OverconstrainedError', 'NotAllowedError'].includes(h.name);
	if (mikGerekli()) durum(metin + (mikDeneniyor ? '.' : '; yalnızca dinliyorsun.'), true);
}

function mikrofonuBirak() {
	if (!mikrofon) return;
	akisiDurdur(mikrofon);
	mikrofon = null;
	gidenIzKur();
}
// Kendiliğinden bitti: aygıt çıkarıldı, telefon çaldı, izin geri alındı.
function mikrofonBitti() {
	mikHatasi = 'Mikrofon bağlantısı kesildi';
	mikMesgul = true;
	mikrofonuBirak();
	durum(mikHatasi + '; yeniden alınıyor…', true);
	setTimeout(mikrofonuUydur, 500);
}

// Gürültüyü RNNoise bastırır; bu tarayıcıda çalışmıyorsa tarayıcınınki açılır (ikisi birden sesi bozar). Otomatik kazanç
// hep kapalı: konuşma boyunca seviyeyi oynatıyor, sessizlikte gürültüyü yükseltiyordu.
async function mikrofonIste() {
	kulaklik = await kulaklikBul();
	await Promise.race([rnnoiseYukle(), bekle(3000)]);
	mikRnnoise = !!rnnoise;
	const iste = () => {
		const aygit = ayar.mikId || kulaklik?.deviceId;
		const audio = { echoCancellation: ayar.yankiEngel && !kulaklik, noiseSuppression: !mikRnnoise, autoGainControl: false, channelCount: { ideal: 1 }, sampleRate: { ideal: 48000 } };
		return navigator.mediaDevices.getUserMedia({ audio: aygit ? { ...audio, deviceId: { exact: aygit } } : audio });
	};
	try {
		return await iste();
	} catch (h) {
		if (!['OverconstrainedError', 'NotFoundError'].includes(h.name) || !(ayar.mikId || kulaklik?.deviceId)) throw h;
		// Seçili mikrofon çıkarılmış: varsayılanı dene.
		ayar.mikId = '';
		ayarKaydet();
		if (kulaklik) kulaklik.deviceId = '';
		return iste();
	}
}

// ---------------------------------------------------------------- Android'de kulaklık
//
// Chrome, yankı engellemeli mikrofon açılınca telefonu görüşme kipine alır: çalan ses görüşme yolundan geçer, Bluetooth
// kulaklık tek kanallı görüşme profiline (HFP) düşer. Kulaklıkta yankı olmaz: engelleme kapalı istenir, telefon medya
// kipinde kalır (media/audio/android/audio_manager_android.cc). Bluetooth kulaklığın kendi mikrofonu da HFP demektir:
// ses telefonun mikrofonundan ("Speakerphone") alınır. Aygıtlar Chrome'un sabit adlarından tanınır; adlar izin verilmeden
// gizlidir (ilk girişte varsayılan mikrofon açılır).
let kulaklik = null; // son açılışta: { tur: 'bluetooth' | 'kablolu', deviceId }
let kulaklikNotuVerildi = false;
// tur: 'audioinput' ya da 'audiooutput'. Tarayıcının "varsayılan" gibi takma girdileri atlanır.
async function sesAygitlari(tur) {
	const hepsi = (await navigator.mediaDevices?.enumerateDevices().catch(() => null)) || [];
	return hepsi.filter((a) => a.kind === tur && !['', 'default', 'communications'].includes(a.deviceId));
}

async function kulaklikBul() {
	if (!ANDROID || ayar.mikId) return null;
	const girisler = await sesAygitlari('audioinput');
	const bul = (...adlar) => girisler.find((a) => adlar.includes(a.label.toLowerCase()));
	if (bul('wired headset', 'usb audio')) return { tur: 'kablolu', deviceId: '' }; // varsayılan mikrofon onunkidir
	if (!bul('bluetooth headset')) return null;
	const deviceId = bul('speakerphone')?.deviceId || '';
	if (deviceId && !kulaklikNotuVerildi) {
		kulaklikNotuVerildi = true;
		const not = 'Bluetooth kulaklık: sesin telefonun mikrofonundan alınıyor, böylece kulaklık müzik kalitesinde kalıyor.';
		setTimeout(() => durum(not), 4000); // kanala giriş bildirimi silinmesin
	}
	return { tur: 'bluetooth', deviceId };
}
// Konuşurken kulaklık takıldı ya da çıktı: mikrofon yeni duruma göre yeniden alınır. Değişiklikler art arda gelir.
let kulaklikDenetimi = null;
function kulaklikDegistiMi() {
	clearTimeout(kulaklikDenetimi);
	kulaklikDenetimi = setTimeout(async () => {
		const yeni = await kulaklikBul();
		if (mikrofon && (yeni?.tur !== kulaklik?.tur || yeni?.deviceId !== kulaklik?.deviceId)) mikrofonuYenile();
	}, 1000);
}

// ---------------------------------------------------------------- mikrofonun yolu

// RNNoise (gurultu.js worklet'i ve rnnoise.wasm) bir kez yüklenir.
let rnnoise = null; // wasm dosyası; null: yok, tarayıcının gürültü bastırması kullanılır
let rnnoiseYuklemesi = null;
let mikRnnoise = false; // açık mikrofon RNNoise'dan geçecek mi (tarayıcınınki kapalı istendi)
function rnnoiseYukle() {
	rnnoiseYuklemesi ??= (async () => {
		try {
			const [yanit] = await Promise.all([fetch('/rnnoise.wasm'), sesBaglami().audioWorklet.addModule('/gurultu.js')]);
			if (!yanit.ok) throw new Error('HTTP ' + yanit.status);
			rnnoise = await yanit.arrayBuffer();
		} catch (h) {
			taniGonder({ olay: 'rnnoise-yok', metin: hataYazi(h) });
		}
	})();
	return rnnoiseYuklemesi;
}

// Eşlere giden iz: RNNoise → seviye → eşik (gurultu.js); RNNoise yoksa yalnızca seviye. Ses bağlamı durmuşken WebAudio
// sessizlik üretir: mikrofonun kendisi gider. Yol aynıysa yalnızca seviye ve eşik uygulanır.
function gidenIzKur() {
	const tur = !mikrofon ? '' : sesBaglami().state !== 'running' ? 'ham' : mikRnnoise ? 'rnnoise' : ayar.mikSeviye === 100 ? 'ham' : 'kazanc';
	if ((mikYolu?.akis || null) === mikrofon && (mikYolu?.tur || '') === tur) return mikAyariniUygula();
	kendiOlcer?.dur();
	mikYolu?.islem?.port?.postMessage({ tur: 'kapat' });
	mikYolu?.kaynak?.disconnect();
	mikYolu = tur ? dene(() => mikYoluKur(tur)) || { tur, akis: mikrofon, iz: mikrofon.getAudioTracks()[0] } : null; // kurulamazsa ham
	gidenIz = mikYolu?.iz || null;
	gurultuCiz(null);
	kendiOlcer = mikrofon && seviyeOlcer(mikYolu.hedef?.stream || mikrofon, kendiSeviye);
	izleriHerkeseBagla();
	mikCiz();
}
function mikYoluKur(tur) {
	if (tur === 'ham') return;
	const yol = { tur, akis: mikrofon };
	const ac = sesBaglami();
	yol.kaynak = ac.createMediaStreamSource(mikrofon);
	yol.hedef = ac.createMediaStreamDestination();
	yol.islem = tur === 'kazanc' ? ac.createGain() : new AudioWorkletNode(ac, 'gurultu', { outputChannelCount: [1], channelCount: 1, channelCountMode: 'explicit', processorOptions: { wasm: rnnoise, ...mikAyari() } });
	yol.kaynak.connect(yol.islem);
	yol.islem.connect(yol.hedef);
	yol.iz = yol.hedef.stream.getAudioTracks()[0];
	if (tur === 'kazanc') yol.islem.gain.value = ayar.mikSeviye / 100;
	else
		yol.islem.port.onmessage = ({ data }) => {
			if (data.tur === 'olcum') return gurultuCiz((yol.olcum = data));
			// WebAssembly bu tarayıcıda çalışmadı: mikrofon tarayıcının gürültü bastırmasıyla yeniden alınır.
			rnnoise = null;
			taniGonder({ olay: 'rnnoise-yok', metin: data.metin });
			mikrofonuYenile();
		};
	return yol;
}
// Eşik dBFS'dir, ayarlardaki seviye çubuğuyla aynı ölçekte (null: kapalı).
const mikAyari = () => ({ kazanc: ayar.mikSeviye / 100, esik: ayar.esik ? -60 + ayar.esik / 2 : null });
function mikAyariniUygula() {
	const islem = mikYolu?.islem;
	if (islem?.gain) islem.gain.value = ayar.mikSeviye / 100;
	islem?.port?.postMessage({ tur: 'ayar', ...mikAyari() });
}

function kendiSeviye(konusuyor, seviye) {
	konusmaGuncelle(benimAdim, konusuyor && !!sesKanal);
	for (const dolgu of document.querySelectorAll('#ben-ses-satir .cubuk > div')) dolgu.style.width = seviye * 100 + '%';
	if (mikYolu?.tur !== 'rnnoise') $('ayar-olcer-dolgu').style.width = seviye * 100 + '%';
}

// Sunucuya: mikrofonum kapalı mı (susturdum ya da alınamadı), sağır mıyım.
const mikSessizMi = () => mikKapaliMi() || !gidenIz;
function sessizBildir() {
	if (sesKanal) gonder({ type: 'sessiz', sessiz: mikSessizMi(), sagir: ayar.sagir });
}
