// Ses ayarları ve grup penceresi.
'use strict';

// ---------------------------------------------------------------- ses ayarları penceresi

let denemeMik = null; // ayarlarda "Mikrofonu dene" için geçici akış (sesli kanalda değilken)
let denemeOlcer = null;
let denemeSirasi = 0; // deneme başlayınca ve bitince artar: izin beklenirken biten deneme mikrofonu açık bırakmasın
let denemeAciliyor = false;
let denemeYolu = null; // denemede mikrofonun yolu (RNNoise → seviye → eşik): seviye ve eşik işlenmiş sesle görünür

async function aygitlariDoldur() {
	if (!navigator.mediaDevices || typeof navigator.mediaDevices.enumerateDevices !== 'function') return;
	let aygitlar = [];
	try {
		aygitlar = await navigator.mediaDevices.enumerateDevices();
	} catch {
		return;
	}
	const doldur = (secim, tur, secili, varsayilanAd) => {
		secim.replaceChildren();
		const v = el('option', null, varsayilanAd);
		v.value = '';
		secim.append(v);
		let i = 0;
		for (const a of aygitlar.filter((x) => x.kind === tur && x.deviceId && x.deviceId !== 'default' && x.deviceId !== 'communications')) {
			const o = el('option', null, a.label || `${tur === 'audioinput' ? 'Mikrofon' : 'Hoparlör'} ${++i}`);
			o.value = a.deviceId;
			secim.append(o);
		}
		secim.value = [...secim.options].some((o) => o.value === secili) ? secili : '';
	};
	doldur($('ayar-mik'), 'audioinput', ayar.mikId, 'Varsayılan mikrofon');
	const cikisDesteklenir = typeof HTMLMediaElement !== 'undefined' && typeof HTMLMediaElement.prototype.setSinkId === 'function';
	doldur($('ayar-cikis'), 'audiooutput', ayar.cikisId, cikisDesteklenir ? 'Varsayılan hoparlör' : 'Sistemin varsayılanı (bu tarayıcıda seçilemiyor)');
	$('ayar-cikis').disabled = !cikisDesteklenir;
}

function esikCiz() {
	$('ayar-esik').value = String(ayar.esik);
	$('ayar-esik-deger').textContent = ayar.esik > 0 ? '%' + ayar.esik : 'kapalı';
	$('ayar-olcer-esik').style.left = ayar.esik + '%';
	$('ayar-olcer-esik').hidden = ayar.esik === 0;
}
function ayarlarAc() {
	$('ayar-yanki').checked = ayar.yankiEngel;
	esikCiz();
	gurultuDurumuYaz();
	$('ayar-olcer-dolgu').classList.remove('kapali');
	$('ayar-mik-seviye').value = String(ayar.mikSeviye);
	$('ayar-mik-seviye-deger').textContent = '%' + ayar.mikSeviye;
	$('ayar-kalite').value = String(ayar.kalite);
	$('ayar-yayin-kalite').value = String(ayar.yayinSes);
	$('ayar-mik-red').checked = ayar.mikRed;
	redKutulariniCiz();
	// Paylaşım seçenekleri yalnızca paylaşabilen tarayıcıda (çoğu telefon paylaşamaz).
	$('ayar-paylasim').hidden = !yayinVar() && !ekranPaylasilabilir();
	$('ayar-sesler').checked = ayar.sesler;
	$('ayar-mik-dene').hidden = !!sesKanal;
	$('ayar-olcer-dolgu').style.width = '0%';
	$('ayarlar').hidden = false;
	aygitlariDoldur();
	$('ayarlar-kapat').focus();
}
function ayarlarKapat() {
	if ($('ayarlar').hidden) return;
	$('ayarlar').hidden = true;
	denemeyiBitir();
}
function denemeyiBitir() {
	denemeSirasi++;
	denemeAciliyor = false;
	if (denemeOlcer) denemeOlcer.dur();
	denemeOlcer = null;
	if (denemeYolu) mikYoluKapat(denemeYolu);
	denemeYolu = null;
	if (denemeMik) denemeMik.getTracks().forEach((t) => t.stop());
	denemeMik = null;
	$('ayar-mik-dene').textContent = 'Mikrofonu dene';
}
$('ben-ayarlar').addEventListener('click', ayarlarAc);
$('ayarlar-kapat').addEventListener('click', ayarlarKapat);
$('ayarlar').addEventListener('click', (e) => {
	if (e.target === $('ayarlar')) ayarlarKapat();
});
$('ayar-mik-dene').addEventListener('click', async () => {
	if (denemeMik || denemeAciliyor) return denemeyiBitir();
	sesBaglami();
	const sira = ++denemeSirasi;
	denemeAciliyor = true;
	let akis;
	try {
		akis = await mikrofonAc();
	} catch (h) {
		if (sira === denemeSirasi) denemeAciliyor = false;
		durum(mikHataMetni(h), true);
		return;
	}
	if (sira !== denemeSirasi) return akis.getTracks().forEach((t) => t.stop());
	denemeAciliyor = false;
	denemeMik = akis;
	aygitlariDoldur(); // izin verilince aygıt adları görünür
	$('ayar-mik-dene').textContent = 'Denemeyi bitir';
	// Mikrofonun yolundan (RNNoise → seviye → eşik) geçirilir: çubuk işlenmiş seviyeyi, yazı RNNoise'un
	// sonucunu ve eşiğin geçilip geçilmediğini gösterir. Yol kurulamazsa ham seviye.
	const ac = sesBaglami();
	if (rnnoiseOlur() && ac && ac.state === 'running') {
		await Promise.all([gurultuModulu(ac).soz, rnnoiseYukle()]);
		if (sira !== denemeSirasi) return;
		denemeYolu = mikYoluKur(denemeMik, ac, () => {});
	}
	gurultuDurumuYaz();
	if (!denemeYolu) {
		denemeOlcer = seviyeOlcer(denemeMik, (k, seviye) => {
			$('ayar-olcer-dolgu').style.width = Math.round(Math.min(1, seviye * (ayar.mikSeviye / 100)) * 100) + '%';
		});
	}
});

// Mikrofon ayarı değişti: sesli kanaldaysak yeni akışı al, eşlere bağla, eskisini kapat
// (yeniden anlaşma gerekmez; konuşma kesilmez).
async function mikrofonuYenile() {
	if (denemeMik) {
		denemeyiBitir();
		$('ayar-mik-dene').click();
	}
	// Susturulduğu için bırakılmışsa yeni ayar açınca alınan mikrofona uygulanır.
	if (!sesKanal || mikBirakildi || mikAliniyor) return;
	// Android'de eskisi önce kapatılır: Chrome görüşme kipine girip girmemeye yalnızca açık başka giriş
	// yokken karar veriyor (yoksa yankı engellemesiz yeni mikrofonla görüşme kipinde kalınırdı).
	if (androidMi()) {
		mikrofonuBirak();
		gidenIzKur();
	}
	try {
		const akis = await mikrofonAc();
		if (mikrofonGereksiz(akis)) return;
		mikrofonuKullan(akis);
	} catch (h) {
		durum(mikHataMetni(h), true);
		if (!mikrofon) {
			// Eskisi önce kapatılmıştı (Android): yalnızca dinleniyor.
			mikHatasi = mikHataMetni(h);
			benSatiriCiz();
			sesUyarisiCiz();
		}
	}
	gonder({ type: 'sessiz', sessiz: mikSessizMi(), sagir: ayar.sagir });
}

$('ayar-mik').addEventListener('change', () => {
	ayar.mikId = $('ayar-mik').value;
	ayarKaydet();
	mikrofonuYenile();
});
$('ayar-yanki').addEventListener('change', () => {
	ayar.yankiEngel = $('ayar-yanki').checked;
	ayarKaydet();
	mikrofonuYenile();
});
// Konuşma eşiği: konuşurken de hemen uygulanır (mikrofonun yoluna iletilir, mikrofon yeniden açılmaz).
$('ayar-esik').addEventListener('input', () => {
	ayar.esik = Math.min(100, Math.max(0, Math.round(Number($('ayar-esik').value) || 0)));
	ayarKaydet();
	esikCiz();
	for (const yol of [mikIslem, denemeYolu]) if (yol && yol.dugum) mikYoluAyarla(yol);
});
$('ayar-mik-seviye').addEventListener('input', () => {
	ayar.mikSeviye = Number($('ayar-mik-seviye').value);
	$('ayar-mik-seviye-deger').textContent = '%' + ayar.mikSeviye;
	ayarKaydet();
	if (denemeYolu) mikYoluAyarla(denemeYolu);
	if (sesKanal && mikrofon) gidenIzKur();
});
$('ayar-cikis').addEventListener('change', () => {
	ayar.cikisId = $('ayar-cikis').value;
	ayarKaydet();
	for (const es of esler.values()) {
		for (const a of [es.ses, es.yayinSesOgesi]) {
			if (a && typeof a.setSinkId === 'function') a.setSinkId(ayar.cikisId).catch(() => durum('Bu çıkış aygıtı seçilemedi.', true));
		}
	}
});
$('ayar-kalite').addEventListener('change', () => {
	ayar.kalite = Number($('ayar-kalite').value) || AYAR_VARSAYILAN.kalite;
	ayarKaydet();
	opusHedefleriniYenile();
});
$('ayar-yayin-kalite').addEventListener('change', () => {
	const v = Number($('ayar-yayin-kalite').value);
	ayar.yayinSes = YAYIN_SES_SECENEKLERI.includes(v) ? v : AYAR_VARSAYILAN.yayinSes;
	ayarKaydet();
	redKutulariniCiz();
	opusHedefleriniYenile();
});
// RED kutuları: tarayıcı bilmiyorsa ya da bu kalitede yedek pakete sığmıyorsa kapalı (üstüne gelince
// nedeni yazar). Kapalıyken kutu boş görünür; seçim saklanır, sığan bir kaliteye dönünce geri gelir.
function redKutulariniCiz() {
	const destek = redDestegi();
	const ac = 'Kayıplara karşı yedek (RED): her paket bir öncekinin kopyasını da taşır, tek tük kaybolan paket kurtarılır; art arda kayıpta az işe yarar. Bit hızı iki katına çıkar. Karşıdaki de Chrome tabanlıysa çalışır (Firefox\'a yedeksiz gider).';
	const yok = 'Bu tarayıcı kayıplara karşı yedeği (RED) desteklemiyor (Firefox). Chrome tabanlı bir tarayıcıda (Chrome, Edge…) kullanılabilir.';
	const kutu = (id, kullanilir, secili, neden) => {
		const k = $(id);
		const etiket = $(id + '-etiket');
		k.disabled = !kullanilir;
		k.checked = kullanilir && secili;
		etiket.classList.toggle('kapali', !kullanilir);
		etiket.title = kullanilir ? ac : neden;
		k.title = etiket.title;
	};
	kutu('ayar-mik-red', destek, ayar.mikRed, yok);
	const sigar = yayinRedSigar();
	kutu('ayar-yayin-red', destek && sigar, ayar.yayinRed, !destek ? yok : `Bu kalitede desteklenmiyor: yedek pakete sığmaz. En çok ${RED_SIGAN_HIZ} kbps'de kullanılabilir.`);
}
$('ayar-mik-red').addEventListener('change', () => {
	ayar.mikRed = $('ayar-mik-red').checked;
	ayarKaydet();
	opusHedefleriniYenile();
});
$('ayar-yayin-red').addEventListener('change', () => {
	ayar.yayinRed = $('ayar-yayin-red').checked;
	ayarKaydet();
	opusHedefleriniYenile();
});
$('ayar-sesler').addEventListener('change', () => {
	ayar.sesler = $('ayar-sesler').checked;
	ayarKaydet();
});
if (navigator.mediaDevices && 'ondevicechange' in navigator.mediaDevices) {
	navigator.mediaDevices.addEventListener('devicechange', () => {
		if (!$('ayarlar').hidden) aygitlariDoldur();
		kulaklikDegistiMi();
	});
}

// ---------------------------------------------------------------- grup penceresi: veritabanı ve temizlik
//
// Grubun veritabanının diskteki boyutu, mesaj ve dosya kaydı sayısı. "Sohbeti temizle" yalnızca yazılı
// mesajları (ve dosya kayıtlarını) siler: tüm kanallar ya da tek kanal, hepsi ya da bir günden eskiler.
// Beyaz liste, kanallar ve ayarlar değişmez. Bir haftadan eskileri sunucu kendiliğinden siler.

let grupAyarOncekiOdak = null;
function grupAyariAc() {
	cekmeceleriKapat();
	grupAyarOncekiOdak = document.activeElement;
	$('grup-ayar-baslik').textContent = grup.ad;
	const secim = $('temizle-kanal');
	const onceki = secim.value;
	secim.replaceChildren();
	const hepsi = el('option', null, 'Tüm yazılı kanallar');
	hepsi.value = '';
	secim.append(hepsi);
	for (const k of kanallar.filter((x) => x.tur === 'yazi')) {
		const o = el('option', null, '#' + k.ad);
		o.value = k.id;
		secim.append(o);
	}
	secim.value = [...secim.options].some((o) => o.value === onceki) ? onceki : '';
	for (const id of ['vt-boyut', 'vt-mesaj', 'vt-dosya', 'vt-bos', 'vt-surum']) $(id).textContent = '…';
	$('grup-ayar').hidden = false;
	$('grup-ayar-kapat').focus();
	gonder({ type: 'sunucu-bilgi' });
}
function grupAyariKapat() {
	if ($('grup-ayar').hidden) return;
	$('grup-ayar').hidden = true;
	if (grupAyarOncekiOdak && grupAyarOncekiOdak.focus) grupAyarOncekiOdak.focus();
}
function grupBilgisiGeldi(m) {
	$('vt-boyut').textContent = boyutYaz(m.veritabani);
	$('vt-mesaj').textContent = sayiYaz(m.mesaj);
	$('vt-dosya').textContent = sayiYaz(m.dosya);
	$('vt-bos').textContent = m.bosAlan == null ? 'bilinmiyor' : boyutYaz(m.bosAlan);
	$('vt-surum').textContent = m.surum;
	$('temizle').disabled = false;
}
$('grup-ayar-ac').addEventListener('click', grupAyariAc);
$('grup-ayar-kapat').addEventListener('click', grupAyariKapat);
$('grup-ayar').addEventListener('click', (e) => {
	if (e.target === $('grup-ayar')) grupAyariKapat();
});
$('temizle').addEventListener('click', () => {
	const kanal = $('temizle-kanal').value;
	const gunSecimi = $('temizle-gun');
	const gun = Number(gunSecimi.value) || 0;
	const kapsam = kanal ? `#${kanalAdi(kanal)} kanalındaki` : 'Tüm yazılı kanallardaki';
	const ne = gun ? `${gunSecimi.options[gunSecimi.selectedIndex].textContent.toLocaleLowerCase('tr')} mesajlar` : 'bütün mesajlar';
	pencereAc({
		baslik: 'Sohbeti temizle',
		metin: `${kapsam} ${ne} ve paylaşılan dosyaların kayıtları kalıcı olarak silinecek. Beyaz liste, kanallar ve ayarlar değişmez. Bu geri alınamaz.`,
		tamam: 'Temizle',
		tehlike: true,
		onay: () => {
			if (!istekGonder({ type: 'sohbet-temizle', kanal, gun })) return;
			$('temizle').disabled = true;
			$('vt-boyut').textContent = 'temizleniyor…';
		},
	});
});
// Zamanı m.once'den eski mesajlar (0: hepsi) sunucudan silindi: ekrandan da kalkar. m.ad: silen; boşsa bir
// haftası dolanları sunucu silmiştir, haber verilmez.
function sohbetTemizlendi(m) {
	const ilgili = (kanal) => !m.kanal || m.kanal === kanal;
	if (m.ad) {
		$('temizle').disabled = false;
		durum(`${m.ad} sohbeti temizledi (${m.kanal ? '#' + kanalAdi(m.kanal) : 'tüm kanallar'}${m.once ? ', 1 günden eski' : ''}): ${sayiYaz(m.silinen)} mesaj silindi.`);
	}
	if (!m.once) for (const id of [...okunmamis.keys()]) if (ilgili(id)) okunmamis.delete(id);
	kanalListesiCiz();
	const kalan = mesajVerisi.filter((x) => m.once && x.zaman >= m.once);
	if (ilgili(aktifKanal) && kalan.length < mesajVerisi.length) {
		mesajVerisi = kalan;
		gecmisBitti = true; // öncekilerin hepsi silindi
		mesajlariCiz(dibeYapisik);
	}
	if (paylasimlarim.size) sunduklarimiBildir(); // mesajı silinen dosyalar artık sunulmaz
	if (!$('grup-ayar').hidden) gonder({ type: 'sunucu-bilgi' });
}
