// Ses ayarları ve grup penceresi.
'use strict';

// ---------------------------------------------------------------- ses ayarları

// [öğe, ayar, değişince]
const AYARLAR = [
	['ayar-mik', 'mikId', mikrofonuYenile],
	['ayar-mik-seviye', 'mikSeviye', gidenIzKur],
	['ayar-esik', 'esik', gidenIzKur],
	['ayar-yanki', 'yankiEngel', mikrofonuYenile],
	['ayar-cikis', 'cikisId', cikisSecildi],
	['ayar-kalite', 'kalite', opusHedefleriniYenile],
	['ayar-mik-red', 'mikRed', opusHedefleriniYenile],
	['ayar-yayin-kalite', 'yayinSes', opusHedefleriniYenile],
	['ayar-yayin-red', 'yayinRed', opusHedefleriniYenile],
	['ayar-sesler', 'sesler'],
];
for (const [id, ad, degisince] of AYARLAR) {
	const oge = $(id);
	oge.addEventListener(oge.type === 'range' ? 'input' : 'change', () => {
		ayar[ad] = oge.type === 'checkbox' ? oge.checked : typeof ayar[ad] === 'number' ? Number(oge.value) : oge.value;
		ayarKaydet();
		ayarlariCiz();
		degisince?.();
	});
}
function cikisSecildi() {
	esler.forEach(esSesUygula);
	new Audio().setSinkId(ayar.cikisId).catch(() => durum('Bu çıkış aygıtı seçilemedi.', true));
}

function ayarlarAc() {
	$('ayar-paylasim').hidden = !yayinVar() && !ekranPaylasilabilir();
	$('ayar-mik-dene').hidden = !!sesKanal; // kanaldayken mikrofon zaten açık
	ayarlariCiz();
	gurultuCiz(mikYolu?.olcum);
	aygitlariDoldur();
	pencereAc('ayarlar', () => mikDeneniyor && mikrofonuDene(false));
}
$('ben-ayarlar').addEventListener('click', ayarlarAc);

function ayarlariCiz() {
	for (const [id, ad] of AYARLAR) {
		const oge = $(id);
		if (oge.type === 'checkbox') oge.checked = ayar[ad];
		else oge.value = ayar[ad];
		if (oge.selectedIndex < 0) oge.selectedIndex = 0; // seçili aygıt takılı değil: varsayılan
	}
	$('ayar-mik-seviye-deger').textContent = '%' + ayar.mikSeviye;
	$('ayar-esik-deger').textContent = ayar.esik ? '%' + ayar.esik : 'kapalı';
	$('ayar-olcer-esik').style.left = ayar.esik + '%';
	$('ayar-olcer-esik').hidden = !ayar.esik;
	const redYok = !kodekSirasi(true) && 'Bu tarayıcı kayıplara karşı yedeği (RED) desteklemiyor (Firefox). Chrome tabanlı bir tarayıcıda (Chrome, Edge…) kullanılabilir.';
	redKutusuCiz('ayar-mik-red', redYok);
	redKutusuCiz('ayar-yayin-red', redYok || (!yayinRedSigar() && `Bu kalitede desteklenmiyor: yedek pakete sığmaz. En çok ${RED_SIGAN_HIZ} kbps'de kullanılabilir.`));
}
// Kullanılamıyorsa (engel: nedeni) kutu kapalı ve boş görünür; seçim saklanır.
function redKutusuCiz(id, engel) {
	$(id).disabled = !!engel;
	if (engel) $(id).checked = false;
	$(id + '-etiket').classList.toggle('kapali', !!engel);
	$(id + '-etiket').title =
		engel ||
		"Kayıplara karşı yedek (RED): her paket bir öncekinin kopyasını da taşır, tek tük kaybolan paket kurtarılır; art arda kayıpta az işe yarar. Bit hızı iki katına çıkar. Karşıdaki de Chrome tabanlıysa çalışır (Firefox'a yedeksiz gider).";
}

async function aygitlariDoldur() {
	const doldur = async (id, tur, varsayilan, ad) => $(id).replaceChildren(secenek('', varsayilan), ...(await sesAygitlari(tur)).map((a, i) => secenek(a.deviceId, a.label || `${ad} ${i + 1}`)));
	const cikisSecilir = 'setSinkId' in HTMLMediaElement.prototype;
	$('ayar-cikis').disabled = !cikisSecilir;
	await doldur('ayar-mik', 'audioinput', 'Varsayılan mikrofon', 'Mikrofon');
	await doldur('ayar-cikis', 'audiooutput', cikisSecilir ? 'Varsayılan hoparlör' : 'Sistemin varsayılanı (bu tarayıcıda seçilemiyor)', 'Hoparlör');
	ayarlariCiz();
}
navigator.mediaDevices?.addEventListener('devicechange', () => {
	if (!$('ayarlar').hidden) aygitlariDoldur();
	kulaklikDegistiMi();
});

// Kanala girmeden mikrofonu dene: çubuk eşlere gidecek sesin seviyesini gösterir.
async function mikrofonuDene(acik) {
	mikDeneniyor = acik;
	if (acik) sesBaglami();
	$('ayar-mik-dene').textContent = acik ? 'Denemeyi bitir' : 'Mikrofonu dene';
	await mikrofonuUydur();
	if (!mikDeneniyor) return;
	if (!mikrofon) return mikrofonuDene(false);
	aygitlariDoldur(); // aygıt adları izin verilince görünür
}
$('ayar-mik-dene').addEventListener('click', () => mikrofonuDene(!mikDeneniyor));

// RNNoise'un sonucu (saniyede ~10 kez, gurultu.js; null: mikrofon kapalı).
function gurultuCiz(olcum) {
	const dolgu = $('ayar-olcer-dolgu');
	dolgu.style.width = olcum ? seviyeOrani(olcum.cikisDb) * 100 + '%' : 0;
	dolgu.classList.toggle('kapali', !!olcum && !olcum.acik);
	$('ayar-gurultu-durum').textContent = 'Gürültü bastırma: ' + (rnnoiseYuklemesi && !rnnoise ? 'tarayıcınınki (RNNoise bu tarayıcıda çalışmadı)' : 'RNNoise (hep açık)');
	$('ayar-gurultu-sonuc').textContent = !olcum
		? ''
		: `şu an: konuşma olasılığı ${yuzdeYaz(olcum.konusma)}, gürültü ${Math.round(olcum.rnnDb - olcum.girisDb)} dB` + (!ayar.esik ? '' : olcum.acik ? ' · ses gidiyor' : ' · eşiğin altında, ses gitmiyor');
}

// ---------------------------------------------------------------- grup penceresi

$('grup-ayar-ac').addEventListener('click', () => {
	$('grup-ayar-baslik').textContent = grup.ad;
	$('temizle-kanal').replaceChildren(secenek('', 'Tüm yazılı kanallar'), ...turdeki('yazi').map((k) => secenek(k.id, '#' + k.ad)));
	for (const id of ['vt-boyut', 'vt-mesaj', 'vt-dosya', 'vt-bos', 'vt-surum']) $(id).textContent = '…';
	pencereAc('grup-ayar');
	grupBilgisiIste();
});
// Açıldığında ve açıkken grup değişince.
function grupBilgisiIste() {
	if (!$('grup-ayar').hidden) gonder({ type: 'sunucu-bilgi' });
}
function grupBilgisiGeldi(m) {
	$('vt-boyut').textContent = boyutYaz(m.veritabani);
	$('vt-mesaj').textContent = sayiYaz(m.mesaj);
	$('vt-dosya').textContent = sayiYaz(m.dosya);
	$('vt-bos').textContent = m.bosAlan == null ? 'bilinmiyor' : boyutYaz(m.bosAlan);
	$('vt-surum').textContent = m.surum;
	$('temizle').disabled = false;
}

// Yalnızca yazılı mesajlar ve dosya kayıtları silinir.
$('temizle').addEventListener('click', () => {
	const kanal = $('temizle-kanal').value;
	const gun = Number($('temizle-gun').value);
	const nerede = kanal ? `#${kanalAdi(kanal)} kanalındaki` : 'Tüm yazılı kanallardaki';
	sor({
		baslik: 'Sohbeti temizle',
		metin: `${nerede} ${gun ? '1 günden eski' : 'bütün'} mesajlar ve paylaşılan dosyaların kayıtları kalıcı olarak silinecek. Beyaz liste, kanallar ve ayarlar değişmez. Bu geri alınamaz.`,
		tamam: 'Temizle',
		tehlike: true,
		onay() {
			istekGonder({ type: 'sohbet-temizle', kanal, gun });
			if (!bagliyim) return;
			$('temizle').disabled = true;
			$('vt-boyut').textContent = 'temizleniyor…';
		},
	});
});
