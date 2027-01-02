// Windows ve Linux programları (gui/): web istemcisi, kendi penceresinde. Chrome tabanlı olmayan tarayıcıdan gelen de
// bunlara yönlenir.
'use strict';

const program = window.chrome?.webview ?? window.diszort; // bu sayfa programlardan birinin penceresindeyse ona ileti yolu

// Ziyaretçinin sistemi; programı olmayanda (Mac, telefon) boş.
const sistem = /Windows/.test(navigator.userAgent) ? 'windows' : /X11.*Linux x86_64/.test(navigator.userAgent) ? 'linux' : '';
const sistemBolumu = $('uygulamalar').querySelector(`[data-sistem="${sistem}"]`);
if (sistemBolumu) $('uygulamalar').querySelector('header').after(sistemBolumu);

for (const d of document.querySelectorAll('.uygulamalar-ac')) {
	d.hidden = !!program || !sistem;
	d.addEventListener('click', () => pencereAc('uygulamalar'));
}
$('sunucu-degistir').hidden = !program;
$('sunucu-degistir').addEventListener('click', () => program.postMessage('sunucu-degistir'));
// Mesaj geldi, kapı çalındı: pencere önde değilse görev çubuğunda yanıp söner.
function haberVer() {
	program?.postMessage('haber');
}

// Kiminde wget (Arch), kiminde curl (Ubuntu) kurulu gelmez.
$('sunucu-adresi').textContent = location.origin;
$('linux-komutu').textContent = `(wget -O diszort ${location.origin}/indir/linux || curl -fLo diszort ${location.origin}/indir/linux) && chmod +x diszort && ./diszort ${location.origin}`;
$('linux-kopyala').hidden = !navigator.clipboard; // https değil: elle seçilir
$('linux-kopyala').addEventListener('click', async () => {
	await navigator.clipboard.writeText($('linux-komutu').textContent);
	durum('Komut kopyalandı.');
});

// Yalnızca Chrome tabanlı tarayıcılar (Edge, Brave, Opera… ve programların kendisi). iPhone ve iPad'de başka motor
// yoktur: geri çevrilmez.
const tarayiciOlur = /Chrome\//.test(navigator.userAgent) || (/Apple/.test(navigator.vendor) && navigator.maxTouchPoints > 1);
function geriCevir() {
	$('tarayici-olmaz-metin').textContent = `Bu tarayıcı desteklenmiyor. ${sistemBolumu ? 'Uygulamayı indir ya da bu sayfayı' : 'Bu sayfayı'} Chrome'da aç (Edge, Brave, Opera da olur).`;
	if (sistemBolumu) $('tarayici-olmaz').append(sistemBolumu);
	$('tarayici-olmaz').hidden = false;
}
