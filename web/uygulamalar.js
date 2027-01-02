// Tarayıcı sekmesi dışında Diszort: Windows programı (gui/), Linux'un terminal istemcisi (cli/), sayfanın uygulama olarak
// kurulması (Mac, telefon).
'use strict';

const windowsProgrami = window.chrome?.webview; // bu sayfa Windows programının penceresindeyse
const uygulamada = windowsProgrami || medyaSorgu('(display-mode: standalone)');

for (const d of document.querySelectorAll('.uygulamalar-ac')) {
	d.hidden = uygulamada;
	d.addEventListener('click', () => pencereAc('uygulamalar'));
}
$('sunucu-degistir').hidden = !windowsProgrami;
$('sunucu-degistir').addEventListener('click', () => windowsProgrami.postMessage('sunucu-degistir'));
// Mesaj geldi, kapı çalındı: pencere önde değilse görev çubuğunda yanıp söner.
function haberVer() {
	windowsProgrami?.postMessage('haber');
}

// Ziyaretçinin sistemi en üstte.
const sistem = /Windows/.test(navigator.userAgent) ? 'windows' : /X11.*Linux/.test(navigator.userAgent) ? 'linux' : 'sayfa';
$('uygulamalar').querySelector('header').after($('uygulamalar').querySelector(`[data-sistem="${sistem}"]`));

$('sunucu-adresi').textContent = location.origin;
$('linux-komutu').textContent = `curl -fsSLo diszort ${location.origin}/indir/linux && chmod +x diszort && ./diszort ${location.origin}`;
$('linux-kopyala').hidden = !navigator.clipboard; // https değil: elle seçilir
$('linux-kopyala').addEventListener('click', async () => {
	await navigator.clipboard.writeText($('linux-komutu').textContent);
	durum('Komut kopyalandı.');
});

// Chrome ve Edge: kurulabiliyorsa düğmeyle.
window.addEventListener('beforeinstallprompt', (e) => {
	e.preventDefault(); // telefonda kendiliğinden sormasın
	$('sayfayi-kur').hidden = false;
	$('sayfayi-kur').onclick = () => e.prompt();
});
window.addEventListener('appinstalled', () => ($('sayfayi-kur').hidden = true));
