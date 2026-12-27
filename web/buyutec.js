// Resim büyüteci: sohbetteki resme dokununca açılır, resim ekrana sığdırılır. Ekrandan büyükse resme dokunmak (ya da
// büyüteç düğmesi) tam genişliğe geçirir; uzun resim kaydırılarak gezilir. Sığdırınca ince bir şerit kalacak uzun
// resimler doğrudan tam genişlikte açılır. Boşluğa dokunmak, ✕, Esc ve telefonun geri tuşu kapatır.
'use strict';

let buyutecTam = null; // tam genişlikte mi; null: resim daha yüklenmedi
let buyutecGecmiste = false; // geri tuşu siteden çıkmasın diye geçmişe eklenen girdi duruyor

function buyutecAc(url, ad) {
	buyutecTam = null;
	$('buyutec').classList.remove('tam', 'buyuyebilir');
	$('buyutec-boy').hidden = true;
	$('buyutec-resim').alt = ad;
	$('buyutec-resim').src = $('buyutec-ac').href = url;
	pencereAc('buyutec', () => {
		$('buyutec-resim').removeAttribute('src');
		if (buyutecGecmiste) history.back();
	});
	history.pushState({ buyutec: true }, '');
	buyutecGecmiste = true;
}
window.addEventListener('popstate', () => {
	buyutecGecmiste = false;
	pencereKapat('buyutec');
});

function buyutecDuzenle() {
	const resim = $('buyutec-resim');
	const kap = $('buyutec-kaydir');
	if ($('buyutec').hidden || !resim.naturalWidth) return;
	const stil = getComputedStyle(kap);
	const dolgu = (...yanlar) => yanlar.reduce((t, yan) => t + (parseFloat(stil['padding' + yan]) || 0), 0);
	const tam = Math.min(1, (kap.clientWidth - dolgu('Left', 'Right')) / resim.naturalWidth);
	const sigan = Math.min(tam, (kap.clientHeight - dolgu('Top', 'Bottom')) / resim.naturalHeight);
	const buyuyebilir = tam > sigan * 1.15;
	buyutecTam ??= resim.naturalWidth * sigan < Math.min(280, (resim.naturalWidth * tam) / 2);
	buyutecTam &&= buyuyebilir;
	$('buyutec').classList.toggle('buyuyebilir', buyuyebilir);
	$('buyutec').classList.toggle('tam', buyutecTam);
	$('buyutec-boy').hidden = !buyuyebilir;
	$('buyutec-boy').setAttribute('aria-label', buyutecTam ? 'Ekrana sığdır' : 'Tam boy göster');
	ikonKoy($('buyutec-boy'), buyutecTam ? 'kucult' : 'buyut');
}
$('buyutec-resim').addEventListener('load', buyutecDuzenle);
window.addEventListener('resize', buyutecDuzenle);

// Sığdır ↔ tam genişlik. Resmin dokunulan yeri tam genişlikte de parmağın altında kalır.
function buyutecBoyDegistir(e) {
	const resim = $('buyutec-resim');
	const kap = $('buyutec-kaydir');
	const once = resim.getBoundingClientRect();
	buyutecTam = !buyutecTam;
	buyutecDuzenle();
	const sonra = resim.getBoundingClientRect();
	if (buyutecTam && e.target === resim) kap.scrollTop += sonra.top + ((e.clientY - once.top) / once.height) * sonra.height - e.clientY;
	else kap.scrollTop = 0;
}
$('buyutec-boy').addEventListener('click', buyutecBoyDegistir);
$('buyutec-kapat').addEventListener('click', () => pencereKapat('buyutec'));
$('buyutec-kaydir').addEventListener('click', (e) => {
	const kap = $('buyutec-kaydir');
	if (e.target === kap && (e.offsetX >= kap.clientWidth || e.offsetY >= kap.clientHeight)) return; // kaydırma çubuğu
	if (e.target !== kap && $('buyutec').classList.contains('buyuyebilir')) buyutecBoyDegistir(e);
	else pencereKapat('buyutec');
});
