// Paylaşılan sesten kanaldakilerin sesini çıkarma.
//
// Ekranla birlikte ses vermeyen tarayıcıda paylaşılan ses, bilgisayarda çalan her şeyi duyan bir ses aygıtından alınır
// (aygitsesi.js): kanaldakilerin konuşması çıkarılmazsa herkes kendi sesini paylaşımdan geri duyar. Sayfa ne çaldığını
// bilir (referans) ve bu yol dijitaldir: yakalanan kopya, referansın gecikmiş ve ölçeklenmiş hâlidir. Tarayıcının yankı
// engelleyicisi kullanılmaz: o, çıkaramadığı kalıntıyı da bastırıp müziği kesik kesik gönderir. Burada ses hiçbir eşikle
// kesilmez; kimse konuşmuyorken çıkış, yakalanan sesin ta kendisidir.
//
// Çalınan her akış (bir kişinin mikrofonu ya da paylaşımı) ayrı bir yuvadır: tarayıcı her birini kendi tamponundan çalar,
// gecikmeleri farklıdır.
//
//   1. Tahmin (Web Worker, YankiTahminleri): yuva başına yarım saniyede bir, son ~1,4 saniyeden. Kopyanın kaç örnek sonra
//      geldiği ilintiyle bulunur, sonra o gecikmenin çevresinde kısa bir süzgeç (kazanç, kesirli gecikme) en küçük
//      karelerle hesaplanır. Müzik referansla ilintisizdir: uzun pencerede ortalaması sıfıra gider. (Örnek örnek
//      uyarlanan süzgeci, NLMS, hep çalan müzik sürekli sarsıyordu.)
//   2. Çıkarma (AudioWorklet, YankiCikarici): her yuvanın süzgeci kendi referansına uygulanır, çıkan kopya yakalanan
//      sesten çıkarılır.
//
// Bu dosyayı AudioWorklet de Web Worker da yükler; ikisi arasında sayfa iletir (cikarici.js). Denemesi: test/yanki.js.
'use strict';

const PAKET = 4096; // worklet'in tahmine bir kerede gönderdiği örnek (48 kHz'de ~85 ms)
const DOKUNUS = 48; // süzgecin uzunluğu (örnek)
const EN_GEC = 0.7; // aranan gecikme, sn: ses çıkışı + yakalama tamponları (olağanı 20-150 ms)
const EN_ERKEN = 0.1; // yankı referanstan önce de gelebilir

// ---------------------------------------------------------------- çıkarma (AudioWorklet)

// Bir akışın geçmişi (stereo halka), tahmine gidecek paketi (tek kanal) ve süzgeci { D0, w }: kopya[n] = Σ w[j] · akış[n − D0 − j].
const akisYap = (boy) => ({ L: new Float32Array(boy), R: new Float32Array(boy), paket: new Float32Array(PAKET), sesVar: false, suzgec: null, eski: null, gecis: false, olcek: 1, uyum: 0, guc: 0 });

function suz(suzgec, halka, n) {
	let toplam = 0;
	if (suzgec) for (let j = 0, i = n - suzgec.D0; j < DOKUNUS; j++, i--) toplam += suzgec.w[j] * halka[i & (halka.length - 1)];
	return toplam;
}

class YankiCikarici {
	constructor(hiz) {
		this.hiz = hiz;
		this.boy = 2 ** Math.ceil(Math.log2((EN_GEC + 2 * EN_ERKEN) * hiz));
		this.yakalanan = akisYap(this.boy);
		this.yuvalar = [];
		this.yer = 0; // halkaların ortak yazma yeri
		this.dolu = 0; // paketlerin dolan kısmı
		this.bekletme = 0; // yankı referanstan önce geliyorsa yakalanan ses bu kadar örnek geciktirilir
	}

	yuvaBosalt(k) {
		this.yuvalar[k] = undefined;
		this.bekletmeyiAyarla();
	}
	// w null: yankı kalmadı. Yeni süzgece bir blok boyunca eskisinden geçilir (tık olmasın).
	suzgecAyarla(k, { D0, w }) {
		const y = this.yuvalar[k];
		if (!y) return;
		Object.assign(y, { eski: y.suzgec, suzgec: w && { D0, w }, gecis: true, olcek: 1, uyum: 0, guc: 0 });
		this.bekletmeyiAyarla();
	}
	bekletmeyiAyarla() {
		this.bekletme = Math.max(0, ...this.yuvalar.map((y) => -(y?.suzgec?.D0 ?? 0)));
	}

	// Bir blok işle: hepsi [sol, sağ]; ses gelmeyen yuvanınki boş. Paket dolduysa { m: yakalanan, r: { yuva: referans } }.
	isle(yakalanan, referanslar, cikis) {
		const n = cikis[0].length;
		this.kaydet(this.yakalanan, yakalanan, n);
		for (let k = 0; k < referanslar.length; k++) {
			if (referanslar[k]?.length) this.yuvalar[k] ??= akisYap(this.boy);
			if (this.yuvalar[k]) this.kaydet(this.yuvalar[k], referanslar[k], n);
		}
		const bas = this.yer - this.bekletme;
		for (let i = 0; i < n; i++) {
			const a = (bas + i) & (this.boy - 1);
			cikis[0][i] = this.yakalanan.L[a];
			cikis[1][i] = this.yakalanan.R[a];
		}
		for (const y of this.yuvalar) if (y?.suzgec || y?.eski) this.kopyaCikar(y, bas, cikis, n);
		this.yer = (this.yer + n) & (this.boy - 1);
		this.dolu += n;
		return this.dolu < PAKET ? null : this.paketle();
	}
	kaydet(akis, giris, n) {
		const L = giris?.[0];
		const R = giris?.[1] || L;
		for (let i = 0; i < n; i++) {
			const a = (this.yer + i) & (this.boy - 1);
			akis.L[a] = L ? L[i] : 0;
			akis.R[a] = L ? R[i] : 0;
			const x = akis.L[a] + akis.R[a];
			akis.paket[this.dolu + i] = x;
			if (x !== 0) akis.sesVar = true;
		}
	}
	paketle() {
		this.dolu = 0;
		const al = (akis) => {
			const { paket } = akis;
			Object.assign(akis, { paket: new Float32Array(PAKET), sesVar: false });
			return paket;
		};
		const r = {};
		this.yuvalar.forEach((y, k) => {
			if (y?.sesVar) r[k] = al(y);
		});
		return { m: al(this.yakalanan), r };
	}

	kopyaCikar(y, bas, cikis, n) {
		let uyum = 0;
		let guc = 0;
		for (let i = 0; i < n; i++) {
			const g = y.gecis ? (i + 1) / n : 1;
			const kl = g * suz(y.suzgec, y.L, bas + i) + (1 - g) * suz(y.eski, y.L, bas + i);
			const kr = g * suz(y.suzgec, y.R, bas + i) + (1 - g) * suz(y.eski, y.R, bas + i);
			const a = (bas + i) & (this.boy - 1);
			uyum += this.yakalanan.L[a] * kl + this.yakalanan.R[a] * kr;
			guc += kl * kl + kr * kr;
			cikis[0][i] -= y.olcek * kl;
			cikis[1][i] -= y.olcek * kr;
		}
		y.eski = null;
		y.gecis = false;
		// Gecikme sıçrayınca süzgeç tutmaz: kopyanın yakalananla uyumu (~0,2 sn'lik ortalama) düşer, ölçeği de sıfıra iner
		// (yankı ikiye katlanmasın); yeni gecikme birkaç yüz ms'de bulunur. Olağan oynamada ölçek 1 kalır.
		const ag = Math.min(1, n / (0.2 * this.hiz));
		y.uyum += ag * (uyum - y.uyum);
		y.guc += ag * (guc - y.guc);
		if (y.guc > n * 1e-8) {
			const oran = y.uyum / y.guc;
			y.olcek = oran >= 0.6 ? 1 : Math.max(0, oran / 0.6);
		}
	}
}

// ---------------------------------------------------------------- tahmin (Web Worker)

// Yerinde karmaşık FFT (radix-2).
function fft(re, im) {
	const N = re.length;
	for (let i = 1, j = 0; i < N; i++) {
		let bit = N >> 1;
		for (; j & bit; bit >>= 1) j ^= bit;
		j ^= bit;
		if (i < j) for (const x of [re, im]) [x[i], x[j]] = [x[j], x[i]];
	}
	for (let yarim = 1; yarim < N; yarim *= 2) {
		for (let k = 0; k < yarim; k++) {
			const c = Math.cos((Math.PI * k) / yarim);
			const s = -Math.sin((Math.PI * k) / yarim);
			for (let a = k; a < N; a += 2 * yarim) {
				const b = a + yarim;
				const xr = re[b] * c - im[b] * s;
				const xi = re[b] * s + im[b] * c;
				re[b] = re[a] - xr;
				im[b] = im[a] - xi;
				re[a] += xr;
				im[a] += xi;
			}
		}
	}
}

// A·x = b (A simetrik, pozitif tanımlı; Gauss elemesi). Çözülemezse null.
function coz(A, b) {
	const n = b.length;
	const x = Float64Array.from(b);
	for (let i = 0; i < n; i++) {
		if (!(A[i][i] > 0)) return null;
		for (let k = i + 1; k < n; k++) {
			const c = A[k][i] / A[i][i];
			for (let j = i; j < n; j++) A[k][j] -= c * A[i][j];
			x[k] -= c * x[i];
		}
	}
	for (let i = n - 1; i >= 0; i--) {
		for (let j = i + 1; j < n; j++) x[i] -= A[i][j] * x[j];
		x[i] /= A[i][i];
	}
	return x;
}

const SEYREK = 4; // gecikme, dörtte bire seyreltilmiş seste aranır
const GUVEN = 9; // ilintinin tepesi ortalamadan kaç standart sapma yüksek olmalı

// Bir yuvanın yankısı: referans (r) ve yakalananın (m) son kısmından.
class YankiTahmini {
	constructor(hiz) {
		this.hiz = hiz;
		this.pencere = 2 ** Math.ceil(Math.log2(1.3 * hiz)); // bakılan son kısım
		this.boy = this.pencere + Math.round(EN_GEC * hiz) + DOKUNUS + 1024; // referans daha geriden okunur
		this.r = new Float32Array(this.boy);
		this.m = new Float32Array(this.boy);
		this.yeni = 0; // son denemeden beri gelen örnek
		this.aday = undefined; // son bulunan gecikme
		this.gecikme = undefined; // kabul edilen
		this.suzgec = null;
	}
	ekle(r, m) {
		for (const [dizi, ek] of [[this.r, r], [this.m, m]]) {
			dizi.copyWithin(0, ek.length);
			dizi.set(ek, this.boy - ek.length);
		}
		this.yeni += m.length;
	}

	// Yarım saniyede bir dener: yeni süzgeç { D0, w, azalmaDb }, yankı artık yoksa { w: null }, değişiklik yoksa null.
	// yakalanan(): öteki yuvaların kopyaları çıkarılmış ses (iki kişi birden konuşurken biri ötekinde gürültü olmasın).
	dene(yakalanan) {
		if (this.yeni < this.hiz / 2) return null;
		this.yeni = 0;
		if (this.konusmaSuresi() < 0.5) return null;
		const m = yakalanan();
		const { gecikme, guven } = this.gecikmeBul(m);
		if (guven >= GUVEN) {
			// Yeni yer, çok belirginse ya da art arda iki denemede aynıysa; süzgecin kapsadığı kadar yakınsa eskisi kalır.
			const kesin = guven >= 2 * GUVEN || Math.abs(gecikme - this.aday) <= 2 * SEYREK;
			this.aday = gecikme;
			if (kesin && !(Math.abs(gecikme - this.gecikme) <= DOKUNUS / 4)) this.gecikme = gecikme;
		}
		const s = this.gecikme !== undefined && this.suzgecBul(m);
		if (!s) return null;
		if (s.anlamli < 10) {
			// Açıklanan enerji tesadüften ayırt edilemiyor.
			if (guven >= GUVEN) return null;
			this.gecikme = undefined;
			this.suzgec = null;
			return { w: null };
		}
		this.suzgec = { D0: this.gecikme - DOKUNUS / 2, w: s.w, azalmaDb: s.azalmaDb };
		if (Math.abs(s.tepe - DOKUNUS / 2) > DOKUNUS / 4) this.gecikme += s.tepe - DOKUNUS / 2; // yavaş kayma: bir dahaki ortalanır
		return this.suzgec;
	}
	konusmaSuresi() {
		let sesli = 0;
		for (let i = this.boy - this.pencere; i < this.boy; i += 512) {
			if (this.r.subarray(i, i + 512).reduce((t, x) => t + x * x, 0) / 512 > 4e-6) sesli += 512;
		}
		return sesli / this.hiz;
	}

	// Referansla yakalananın ilintisinin (GCC-PHAT) tepesi: gecikme (örnek) ve tepenin belirginliği.
	gecikmeBul(m) {
		// İki gerçek ses tek karmaşık FFT'de: z = referans + i · yakalanan (sıfır dolgulu).
		const N = (2 * this.pencere) / SEYREK;
		const re = new Float64Array(N);
		const im = new Float64Array(N);
		for (let i = 0; i < this.pencere; i++) {
			re[(i / SEYREK) | 0] += this.r[this.boy - this.pencere + i];
			im[(i / SEYREK) | 0] += m[this.boy - this.pencere + i];
		}
		fft(re, im);
		// R[k] = (Z[k] + Z*[−k]) / 2, M[k] = (Z[k] − Z*[−k]) / 2i; çapraz tayf C = M · R*.
		const cre = new Float64Array(N);
		const cim = new Float64Array(N);
		let ortalama = 0;
		for (let k = 0; k < N; k++) {
			const j = (N - k) % N;
			const [rr, ri] = [(re[k] + re[j]) / 2, (im[k] - im[j]) / 2];
			const [mr, mi] = [(im[k] + im[j]) / 2, (re[j] - re[k]) / 2];
			cre[k] = mr * rr + mi * ri;
			cim[k] = mi * rr - mr * ri;
			ortalama += Math.hypot(cre[k], cim[k]) / N;
		}
		// Genlikler (neredeyse) eşitlenir: tepe, sesin renginden bağımsız ve sivri olur.
		for (let k = 0; k < N; k++) {
			const agirlik = (Math.hypot(cre[k], cim[k]) + ortalama * 1e-3 + 1e-30) ** -0.85;
			cre[k] *= agirlik;
			cim[k] *= agirlik;
		}
		fft(cre, cim); // ters dönüşüm yerine: ilinti(t), −t yerinde
		const ilinti = (t) => cre[(N - t) % N];
		const [bas, son] = [-Math.round((EN_ERKEN * this.hiz) / SEYREK), Math.round((EN_GEC * this.hiz) / SEYREK)];
		let tepe = bas;
		for (let t = bas; t <= son; t++) if (ilinti(t) > ilinti(tepe)) tepe = t;
		let [n, toplam, kareler] = [0, 0, 0];
		for (let t = bas; t <= son; t++) {
			if (Math.abs(t - tepe) < 6) continue;
			n++;
			toplam += ilinti(t);
			kareler += ilinti(t) ** 2;
		}
		const sapma = Math.sqrt(Math.max(1e-30, kareler / n - (toplam / n) ** 2));
		return { gecikme: tepe * SEYREK, guven: (ilinti(tepe) - toplam / n) / sapma };
	}

	// Gecikmenin çevresinde en küçük kareler: yakalanan[n] ≈ Σ w[k] · referans[n − D0 − k].
	suzgecBul(m) {
		const { r, pencere } = this;
		const D0 = this.gecikme - DOKUNUS / 2;
		const son = Math.min(this.boy, this.boy + D0); // yankı referanstan önce geliyorsa yakalananın biraz eskisi
		const oz = new Float64Array(DOKUNUS); // referansın öz ilintisi
		const capraz = new Float64Array(DOKUNUS); // yakalananla ilintisi
		let enerji = 0;
		for (let n = son - pencere; n < son; n++) enerji += m[n] * m[n];
		for (let k = 0; k < DOKUNUS; k++) {
			for (let n = son - pencere; n < son; n++) {
				const x = r[n - D0 - k];
				oz[k] += r[n - D0] * x;
				capraz[k] += m[n] * x;
			}
		}
		oz[0] *= 1.001; // referansta enerjisi olmayan bantlarda katsayılar şişmesin
		const w = coz(Array.from(oz, (_, i) => Array.from(oz, (_, j) => oz[Math.abs(i - j)])), capraz);
		if (!w) return null;
		const aciklanan = w.reduce((t, x, k) => t + x * capraz[k], 0);
		const kalan = Math.max(enerji - aciklanan, enerji * 1e-9);
		const tepe = w.reduce((en, x, k) => (Math.abs(x) > Math.abs(w[en]) ? k : en), 0);
		// anlamli: tesadüfen açıklanabilecek enerjinin (≈ dokunuş · kalan / pencere) kaç katı.
		return { w: Float32Array.from(w), tepe, anlamli: (aciklanan * pencere) / (DOKUNUS * kalan), azalmaDb: 10 * Math.log10(enerji / kalan) };
	}

	// Bulunan kopyayı sesten çıkar.
	kopyaCikar(ses) {
		const { D0, w } = this.suzgec;
		for (let n = Math.max(0, D0 + DOKUNUS - 1); n < Math.min(this.boy, this.boy + D0); n++) {
			let kopya = 0;
			for (let j = 0; j < DOKUNUS; j++) kopya += w[j] * this.r[n - D0 - j];
			ses[n] -= kopya;
		}
	}
}

class YankiTahminleri {
	constructor(hiz) {
		this.hiz = hiz;
		this.yuvalar = new Map();
	}
	yuvaBosalt(k) {
		this.yuvalar.delete(k);
	}
	// Paketi bütün yuvalara ekle (sessiz olana sıfır: zamanları aynı kalsın), sonra her birini dene. Dönüş: yeni süzgeçler.
	paket({ m, r }) {
		for (const k of Object.keys(r).map(Number)) if (!this.yuvalar.has(k)) this.yuvalar.set(k, new YankiTahmini(this.hiz));
		for (const [k, t] of this.yuvalar) t.ekle(r[k] || new Float32Array(m.length), m);
		const suzgecler = [];
		for (const [yuva, t] of this.yuvalar) {
			const s = t.dene(() => {
				const kalan = t.m.slice();
				for (const diger of this.yuvalar.values()) if (diger !== t && diger.suzgec) diger.kopyaCikar(kalan);
				return kalan;
			});
			if (s) suzgecler.push({ tur: 'suzgec', yuva, ...s });
		}
		return suzgecler;
	}
}

// ---------------------------------------------------------------- yakalama gecikmesi

// Sayfa kendi çıkışına duyulmayacak kadar tiz ve kısık, kısa bir ses çalar (cikarici.js, sondaCal). Paylaşılan aygıt o
// çıkışın "Monitor"u ise ses yakalananda görünür: gecikme = o frekansta (Goertzel) en güçlü bloğun ortası − sondanın ortası.
class SondaBulucu {
	constructor(hiz, { frekans, sure, t0 }) {
		Object.assign(this, { hiz, t0, orta: t0 + sure / 2, katsayi: 2 * Math.cos((2 * Math.PI * frekans) / hiz) });
		this.once = { toplam: 0, n: 0 }; // sondadan önceki güç
		this.enGuc = 0;
		this.enZaman = 0;
	}
	// zaman: bloğun başı (sn). Sondadan 1,5 sn sonra { gecikme: sn } döner; ses öncekinden belirgin değilse null'dur.
	blok([L, R = L], zaman) {
		const n = L.length;
		let [s1, s2] = [0, 0];
		for (let i = 0; i < n; i++) [s1, s2] = [(L[i] + R[i]) / 2 + this.katsayi * s1 - s2, s1];
		const guc = (s1 * s1 + s2 * s2 - this.katsayi * s1 * s2) / (n * n);
		if (zaman < this.t0) {
			this.once.toplam += guc;
			this.once.n++;
		} else if (zaman > this.t0 + 1.5) {
			const belirgin = this.enGuc > 1e-8 && this.enGuc > (30 * this.once.toplam) / this.once.n;
			return { gecikme: belirgin ? this.enZaman + n / this.hiz / 2 - this.orta : null };
		} else if (guc > this.enGuc) {
			this.enGuc = guc;
			this.enZaman = zaman;
		}
		return null;
	}
}

// ---------------------------------------------------------------- yüklendiği yere göre

/* global registerProcessor, AudioWorkletProcessor, sampleRate, currentTime, WorkerGlobalScope, module */
if (typeof registerProcessor === 'function') {
	// Girişler: yakalanan ses, sonra yuvalar.
	class Islemci extends AudioWorkletProcessor {
		constructor() {
			super();
			this.cikarici = new YankiCikarici(sampleRate);
			this.sonda = null;
			this.bitti = false;
			this.port.onmessage = ({ data }) => {
				if (data.tur === 'suzgec') this.cikarici.suzgecAyarla(data.yuva, data);
				else if (data.tur === 'yuva-bos') this.cikarici.yuvaBosalt(data.yuva);
				else if (data.tur === 'sonda') this.sonda = new SondaBulucu(sampleRate, data);
				else if (data.tur === 'bitir') this.bitti = true;
			};
		}
		process([yakalanan, ...referanslar], [cikis]) {
			if (this.bitti) return false;
			const paket = this.cikarici.isle(yakalanan, referanslar, cikis);
			if (paket) this.port.postMessage({ tur: 'ornek', ...paket }, [paket.m, ...Object.values(paket.r)].map((x) => x.buffer));
			const sonuc = yakalanan.length && this.sonda?.blok(yakalanan, currentTime);
			if (sonuc) {
				this.sonda = null;
				this.port.postMessage({ tur: 'sonda', ...sonuc });
			}
			return true;
		}
	}
	registerProcessor('yanki-cikarici', Islemci);
} else if (typeof WorkerGlobalScope === 'function') {
	let tahminler = null;
	self.onmessage = ({ data }) => {
		if (data.tur === 'kur') tahminler = new YankiTahminleri(data.hiz);
		else if (data.tur === 'yuva-bos') tahminler.yuvaBosalt(data.yuva);
		else for (const suzgec of tahminler.paket(data)) self.postMessage(suzgec);
	};
} else module.exports = { YankiCikarici, YankiTahminleri, SondaBulucu };
