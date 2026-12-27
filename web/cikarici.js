// Ses aygıtından paylaşılan sesten kanaldakilerin sesini çıkarma (yöntem: yanki.js).
'use strict';

// Çalınan her akış (kanaldakilerin konuşması ve paylaşımları) worklet'in ayrı bir girişine (yuva) bağlanır: her birinin
// gecikmesi ayrı bulunur ve yakalanan sesten çıkarılır. Süzgeçleri bir Web Worker bulur (sayfa yorulmasın); sayfa ikisi
// arasında iletir.
const YANKI_YUVA = 20; // kanalda en çok 10 kişi: 9 konuşma + 9 paylaşım
let yankiModulu = null;

// { iz: kanaldakilerin sesi çıkarılmış ses, … }; kurulamazsa null (ham ses gider).
async function cikariciKur(ham) {
	const ac = sesBaglami();
	if (ac.state !== 'running') await Promise.race([ac.resume().catch(() => {}), bekle(1500)]);
	if (ac.state !== 'running') return null;
	const c = { ac, referans: new Map() /* akış -> { yuva, kaynak, kazanc, gecikmeMs } */ };
	c.kapat = () => {
		clearInterval(c.sondaDongusu);
		c.dugum?.port.postMessage({ tur: 'bitir' });
		c.isci?.terminate();
		c.dugum?.disconnect();
		c.kaynak?.disconnect();
		c.iz?.stop();
		for (const r of c.referans.values()) referansiKopar(r);
	};
	try {
		await (yankiModulu ??= ac.audioWorklet.addModule('/yanki.js'));
		c.dugum = new AudioWorkletNode(ac, 'yanki-cikarici', { numberOfInputs: 1 + YANKI_YUVA, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit' });
		c.isci = new Worker('/yanki.js');
		c.kaynak = ac.createMediaStreamSource(new MediaStream([ham]));
		c.kaynak.connect(c.dugum, 0, 0);
		const hedef = ac.createMediaStreamDestination();
		c.dugum.connect(hedef);
		c.iz = hedef.stream.getAudioTracks()[0];
		c.iz.contentHint = 'music';
	} catch (h) {
		yankiModulu = null;
		c.kapat();
		taniGonder({ olay: 'cikarici-yok', metin: hataYazi(h) });
		return null;
	}
	c.isci.postMessage({ tur: 'kur', hiz: ac.sampleRate });
	c.dugum.port.onmessage = ({ data }) => {
		if (data.tur === 'ornek') c.isci.postMessage(data, [data.m.buffer, ...Object.values(data.r).map((d) => d.buffer)]);
		else if (yayin.cikarici === c) {
			const ms = data.gecikme && Math.round(data.gecikme * 1000);
			taniGonder({ olay: 'yakalama-gecikmesi', ms });
			if (ms) yakalamayiTazele(ms);
		}
	};
	c.isci.onmessage = ({ data }) => {
		c.dugum.port.postMessage(data);
		const r = [...c.referans.values()].find((x) => x.yuva === data.yuva);
		if (!r) return;
		const ilk = data.w && !r.gecikmeMs;
		r.gecikmeMs = data.w && Math.round(((data.D0 + data.w.length / 2) / ac.sampleRate) * 10000) / 10;
		if (ilk) taniGonder({ olay: 'yayin-yanki', yuva: r.yuva, gecikmeMs: r.gecikmeMs, azalmaDb: Math.round(data.azalmaDb) });
	};
	// Yakalama gecikmesi yalnızca Firefox'ta sorun (bkz. aygitSesiniPaylas): başta ve 3 dakikada bir ölçülür.
	if (FIREFOX) {
		setTimeout(sondaCal, 3000, c);
		c.sondaDongusu = setInterval(sondaCal, 180000, c);
	}
	return c;
}

// Yuvaları çalınanlara uydur: her <audio>'nun akışı kendi yuvasında, çaldığı seviyede (susturulmuş ya da duruyorsa 0).
function yankiReferansGuncelle() {
	const c = yayin.cikarici;
	if (!c) return;
	const calinanlar = new Map();
	for (const es of esler.values()) for (const { oge } of [es.mik, es.yayin]) if (oge.srcObject) calinanlar.set(oge.srcObject, oge);
	for (const [akis, r] of c.referans) {
		if (calinanlar.has(akis)) continue;
		referansiKopar(r);
		c.referans.delete(akis);
		// Yuvaya bağlanacak yeni akış temiz başlasın.
		for (const hedef of [c.dugum.port, c.isci]) hedef.postMessage({ tur: 'yuva-bos', yuva: r.yuva });
	}
	for (const [akis, oge] of calinanlar) {
		let r = c.referans.get(akis);
		if (!r) {
			const dolu = [...c.referans.values()].map((x) => x.yuva);
			const yuva = [...Array(YANKI_YUVA).keys()].find((k) => !dolu.includes(k));
			const kaynak = dene(() => c.ac.createMediaStreamSource(akis));
			if (yuva == null || !kaynak) continue;
			r = { yuva, kaynak, kazanc: c.ac.createGain(), gecikmeMs: null };
			kaynak.connect(r.kazanc);
			r.kazanc.connect(c.dugum, 0, 1 + yuva);
			c.referans.set(akis, r);
		}
		r.kazanc.gain.value = oge.muted || oge.paused ? 0 : oge.volume;
	}
}
function referansiKopar(r) {
	r.kaynak.disconnect();
	r.kazanc.disconnect();
}

// Yakalama gecikmesini ölç: sayfanın çıkışına duyulmayacak kadar tiz ve kısık (−34 dBFS), kısa bir ses çalınır; paylaşılan
// aygıt o çıkışın "Monitor"u ise worklet onu yakalanan seste bulup gecikmesini söyler.
function sondaCal(c) {
	const { ac } = c;
	if (yayin.cikarici !== c || ac.state !== 'running') return;
	const [frekans, sure, t0] = [18500, 0.04, ac.currentTime + 0.15];
	const osc = ac.createOscillator();
	const kazanc = ac.createGain();
	osc.frequency.value = frekans;
	kazanc.gain.setValueAtTime(0, t0);
	kazanc.gain.linearRampToValueAtTime(0.02, t0 + sure / 2);
	kazanc.gain.linearRampToValueAtTime(0, t0 + sure);
	osc.connect(kazanc);
	kazanc.connect(ac.destination);
	osc.start(t0);
	osc.stop(t0 + sure);
	c.dugum.port.postMessage({ tur: 'sonda', frekans, sure, t0 });
}
