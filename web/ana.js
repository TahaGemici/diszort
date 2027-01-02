// Sunucudan gelen iletilerin dağıtımı, klavye, açılış ve kapanış. (Son yüklenen betik.)
'use strict';

// ileti türü -> işleyicisi (iletiler: sunucu/protokol.go)
const ILETILER = {
	hazir: oturumHazir,
	bekleniyor: kapiCalindi,
	'giris-red': girisReddi,
	'oturum-devralindi'(m) {
		oturumuBitir(m.message);
		girisFormu('baska', m.message, true);
	},
	atildi(m) {
		anahtarSil();
		oturumuBitir(m.message);
	},

	kanallar: kanallarGeldi,
	kimler: kimlerGeldi,
	'ad-degisti': adDegisti,
	'giris-istegi': istekGeldi,
	'istek-kapandi': istekKapandi,
	'sunucu-bilgi': grupBilgisiGeldi,

	yazi: mesajGeldi,
	gecmis: gecmisGeldi,
	yaziyor: yaziyorGeldi,
	'sohbet-temizlendi': sohbetTemizlendi,

	'dosya-durum': sunulanlarGeldi,
	'dosya-sun': sunduklarimOnaylandi,
	'dosya-sinyal': dosyaSinyaliGeldi,

	'ses-girdi': sesKatil,
	'ses-kisi-girdi'(m) {
		if (m.kanal !== sesKanal) return;
		esGirdi(m.ad, m.devam);
		if (!m.devam) sesCal('kisi-girdi');
	},
	'ses-kisi-cikti'(m) {
		if (m.kanal !== sesKanal || !esler.has(m.ad)) return;
		esKapat(m.ad);
		sesCal('kisi-cikti');
	},
	sdp: sdpGeldi,
	ice: iceGeldi,
	yenile: yenileGeldi,
	izle: izleGeldi,
	'ice-sunuculari': iceAyarla,

	hata(m) {
		durum(m.message, true);
		if (m.kod === 'ses-dolu' || m.kod === 'ses-kanal-yok') sesGirisiBasarisiz();
		else if (m.kod === 'yazi-red') yaziReddedildi();
		else if (m.kod === 'dosya-red') paylasimiBirak(m.id, false);
		else if ($('temizle').disabled) {
			$('temizle').disabled = false; // temizlik olmadı
			grupBilgisiIste();
		}
	},
};

// ---------------------------------------------------------------- klavye

document.addEventListener('keydown', (e) => {
	const tus = e.key.toLowerCase();
	if (tus === 'escape') {
		if (!$('yayin-menu').hidden) yayinMenuKapat();
		else if (pencereKapat()) return;
		else if (acikEkran === 'gruplar' && oturumVardi) ekran('uygulama');
		else cekmeceleriKapat();
	}
	const kisayol = { m: mikDegistir, d: sagirDegistir }[tus];
	if (kisayol && e.ctrlKey && e.shiftKey && !e.altKey && oturumVardi) {
		e.preventDefault();
		kisayol();
	}
});

// ---------------------------------------------------------------- kapanış

// Sekme kapanıyor: sesli kanaldan çıkılır (sunucu yerimi askıda tutmasın), dosya bağlantıları kapanır.
window.addEventListener('pagehide', () => {
	durduruldu = true;
	sesKapat();
	for (const bag of [...dosyaBaglari.values()]) bagKapat(bag, '');
	soketBirak();
});
// Geri/ileri önbelleğinden dönüldü.
window.addEventListener('pageshow', (e) => {
	if (e.persisted && (oturumVardi || anahtar)) baglan();
});

// ---------------------------------------------------------------- açılış

for (const e of document.querySelectorAll('[data-ikon]')) ikonKoy(e, e.dataset.ikon);
mikCiz();
yayinMenusuCiz();
eskiIndirmeleriSil();
$('ad').value = depoOku('ad');
if (tarayiciOlur) ilkGrubuAc();
else geriCevir();
