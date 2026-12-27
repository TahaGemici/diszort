// Çekmeceler, klavye, açılış ve kapanış.
'use strict';

// ---------------------------------------------------------------- çekmeceler (dar ekran)

function cekmeceleriKapat() {
	$('kanal-panosu').classList.remove('acik');
	$('uye-panosu').classList.remove('acik');
	$('ortu').hidden = true;
}
$('menu').addEventListener('click', () => {
	const acik = !$('kanal-panosu').classList.contains('acik');
	cekmeceleriKapat();
	if (acik) {
		$('kanal-panosu').classList.add('acik');
		$('ortu').hidden = false;
	}
});
$('kenar-kapat').addEventListener('click', cekmeceleriKapat);
$('uye-kapat').addEventListener('click', cekmeceleriKapat);
$('ortu').addEventListener('click', cekmeceleriKapat);
// Geniş ekranda üye panelini gizle/göster (kalıcı); dar ekranda çekmece olarak aç.
if (depoOku('uyeler-gizli', '') === '1') {
	$('uygulama').classList.add('uyeler-gizli');
	$('uye-ac').setAttribute('aria-pressed', 'false');
}
$('uye-ac').addEventListener('click', () => {
	if (medyaSorgu('(max-width: 1100px)')) {
		const acik = !$('uye-panosu').classList.contains('acik');
		cekmeceleriKapat();
		if (acik) {
			$('uye-panosu').classList.add('acik');
			$('ortu').hidden = false;
		}
		return;
	}
	const gizli = $('uygulama').classList.toggle('uyeler-gizli');
	$('uye-ac').setAttribute('aria-pressed', String(!gizli));
	depoYaz('uyeler-gizli', gizli ? '1' : null);
});

// ---------------------------------------------------------------- klavye

document.addEventListener('keydown', (e) => {
	if (e.key === 'Escape') {
		if (!$('buyutec').hidden) buyutecKapat();
		else if (!$('yayin-menu').hidden) yayinMenuKapat();
		else if (!$('ses-kaynagi').hidden) sesKaynagiKapat();
		else if (!$('pencere').hidden) pencereKapat();
		else if (!$('ayarlar').hidden) ayarlarKapat();
		else if (!$('grup-ayar').hidden) grupAyariKapat();
		else if (!$('debug').hidden) debugKapat();
		else if (acikEkran === 'gruplar' && oturumVardi) ekran('uygulama');
		else cekmeceleriKapat();
		return;
	}
	if (e.ctrlKey && e.shiftKey && !e.altKey && oturumVardi) {
		const tus = e.key.toLowerCase();
		if (tus === 'm') {
			e.preventDefault();
			mikDegistir();
		} else if (tus === 'd') {
			e.preventDefault();
			sagirDegistir();
		}
	}
	if (sesKanal) sesleriAc();
});

// ---------------------------------------------------------------- kapanış

// Sekme kapanırken sesli kanaldan açıkça çık (sunucu yeri askıda tutmasın).
window.addEventListener('pagehide', () => {
	if (sesKanal && bagliyim) gonder({ type: 'ses-cik' });
	durduruldu = true;
	sesKapat(false); // arka planda kapatılma notunu da siler: normal kapanışta sese geri dönülmez
	for (const bag of [...dosyaBaglari.values()]) bagKapat(bag, '');
	if (ws) soketBirak(ws);
});
window.addEventListener('pageshow', (e) => {
	// Geri/ileri önbelleğinden dönüldü: bağlantıyı yeniden kur.
	if (e.persisted && (oturumVardi || anahtar)) {
		durduruldu = false;
		baglan();
	}
});

// ---------------------------------------------------------------- açılış

simgeleriCiz(document);
mikDugmeleriCiz();
yayinMenusuCiz(); // paylaş düğmesi yalnızca tarayıcı ekran paylaşımı sunuyorsa görünür (çoğu telefonda yok)
eskiIndirmeleriSil();
$('ad').value = depoOku('ad');
// Adresteki grup, yoksa son girilen: anahtarı varsa doğrudan girilir. Değilse liste; adresteki grup listede
// varsa onun girişi.
{
	const adresteki = adresOku().grup;
	const id = adresteki || depoOku('grup');
	if (id && depoOku('anahtar-' + id)) grubaGir(id);
	else {
		gruplariAc().then(() => {
			if (!adresteki || acikEkran !== 'gruplar' || !gruplar) return;
			if (gruplar.some((g) => g.id === adresteki)) grubaGir(adresteki);
			else {
				gruplarDurumu('Adresteki grup artık yok.', true);
				gruplarNotu = true;
			}
		});
	}
}
