// Linux programının penceresi: sunucunun web arayüzünü gösterir. Arayüz hep sunucudan geldiği için burada yalnızca pencere,
// sunucunun adresi, paylaşılacak ekranın seçimi ve bilgisayarın sesi var. Açan ve güncelleyen: ../main.go.
'use strict';

const { app, BrowserWindow, Menu, Notification, clipboard, desktopCapturer, dialog, ipcMain, session, shell } = require('electron');
const { execFile, spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');

const VERI = path.dirname(__dirname); // ~/.local/share/diszort
const AYAR = path.join(VERI, 'ayar.json');

// ayar: { sunucu, boy: { width, height }, buyuk }. Gerisi (giriş anahtarları, ses ayarları) web arayüzünündür, tarayici
// klasöründe durur.
let ayar = {};
try {
	ayar = JSON.parse(fs.readFileSync(AYAR, 'utf8'));
} catch {} // ilk açılış
function ayarla(degisen) {
	Object.assign(ayar, degisen);
	fs.writeFileSync(AYAR + '.yeni', JSON.stringify(ayar), { mode: 0o600 });
	fs.renameSync(AYAR + '.yeni', AYAR); // yarım dosya kalmasın
}

// ---------------------------------------------------------------- açılış

const istenenAdres = (arg) => URL.parse(arg.find((a) => /^https?:/.test(a)))?.origin; // ./diszort https://sunucu

let pencere;

app.setPath('userData', path.join(VERI, 'tarayici'));
if (!app.requestSingleInstanceLock()) app.exit(); // açık olan öne gelir
app.on('second-instance', (_, arg) => {
	if (pencere.isMinimized()) pencere.restore();
	pencere.show();
	const adres = istenenAdres(arg);
	if (adres && !pencere.webContents.getURL().startsWith(adres + '/')) baglan(adres);
});

// Oyun öndeyken ses takılmasın.
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
// Yoksa https olmayan sunucuda mikrofon açılmaz. Yalnızca açılışta verilebilir (bkz. baglan).
const guvenilen = ayar.sunucu?.startsWith('http:') ? ayar.sunucu : '';
if (guvenilen) app.commandLine.appendSwitch('unsafely-treat-insecure-origin-as-secure', guvenilen);

app.whenReady().then(() => {
	eskileriSil();
	oturumuKur(session.defaultSession);
	// Menü görünmez; kısayolları için.
	const roller = ['reload', 'toggleDevTools', 'resetZoom', 'zoomIn', 'zoomOut', 'togglefullscreen'];
	Menu.setApplicationMenu(Menu.buildFromTemplate([{ label: 'Görünüm', submenu: roller.map((role) => ({ role })) }]));
	app.on('browser-window-created', (_, p) => p.setMenuBarVisibility(false));
	pencereyiAc();
	const adres = istenenAdres(process.argv);
	if (adres && adres !== ayar.sunucu) baglan(adres);
	else if (ayar.sunucu) git(ayar.sunucu + '/');
	else adresSor('');
	guncelTut();
});

// Önceki sürümlerden kalan motor ve uygulama klasörleri.
function eskileriSil() {
	for (const ad of fs.readdirSync(VERI)) {
		const yol = path.join(VERI, ad);
		if (/^(motor|uygulama)-/.test(ad) && ![__dirname, path.dirname(process.execPath)].includes(yol)) fs.rm(yol, { recursive: true }, () => {});
	}
}

function guncelTut() {
	execFile(process.env.DISZORT_PROGRAM, ['--guncelle'], () => {}); // olmazsa sonra yeniden denenir
	setTimeout(guncelTut, 6 * 3600 * 1000);
}

// ---------------------------------------------------------------- pencere

function pencereyiAc() {
	pencere = new BrowserWindow({
		width: 1200,
		height: 800,
		...ayar.boy,
		backgroundColor: '#1e1f22', // sayfa gelene kadar beyaz parlamasın
		icon: path.join(__dirname, 'simge.png'),
		webPreferences: { preload: path.join(__dirname, 'onyukleme.js') },
	});
	if (ayar.buyuk) pencere.maximize();
	pencere.on('close', () => {
		const { width, height } = pencere.getBounds();
		ayarla({ buyuk: pencere.isMaximized(), ...(pencere.isNormal() && { boy: { width, height } }) });
	});
	pencere.on('closed', () => app.quit()); // bir resmin penceresi açık kalsa da
	pencere.on('focus', () => pencere.flashFrame(false));

	const sayfa = pencere.webContents;
	sayfa.on('will-navigate', (e) => {
		if (bizim(e.url)) return;
		e.preventDefault();
		disaridaAc(e.url);
	});
	sayfa.setWindowOpenHandler(({ url }) => {
		if (url.startsWith('blob:')) return { action: 'allow' }; // alınmış resmin aslı: küçük bir pencerede açılır
		if (bizim(url)) git(url); // başka bir gruba ya da kanala bağlantı
		else disaridaAc(url);
		return { action: 'deny' };
	});
	sayfa.on('did-start-navigation', (e) => e.isMainFrame && !e.isSameDocument && sesiBirak());
	// Sunucu (ya da önündeki ara sunucu) sayfayı veremedi.
	const gelmedi = () => {
		adresSor(ayar.sunucu, ayar.sunucu + ' yanıt vermiyor; yeniden deneniyor…');
		baglan(ayar.sunucu, true);
	};
	sayfa.on('did-navigate', (_, adres, kod) => kod >= 400 && gelmedi());
	sayfa.on('did-fail-load', (_, hata, aciklama, adres, anaCerceve) => anaCerceve && hata !== -3 && gelmedi()); // -3: vazgeçildi
	sayfa.on('render-process-gone', () => sayfa.reload());
	// Sayfa ayrılmadan sormak istiyor: süren dosya aktarımı var.
	sayfa.on('will-prevent-unload', (e) => {
		const soru = { type: 'question', message: 'Süren dosya aktarımı yarıda kalır. Yine de ayrılınsın mı?', buttons: ['Ayrıl', 'Kal'], cancelId: 1, defaultId: 1 };
		if (dialog.showMessageBoxSync(pencere, soru) === 0) e.preventDefault();
	});
	sayfa.on('context-menu', (_, p) => {
		const ogeler = [
			p.linkURL && { label: 'Bağlantıyı kopyala', click: () => clipboard.writeText(p.linkURL) },
			p.mediaType === 'image' && { label: 'Resmi kopyala', click: () => sayfa.copyImageAt(p.x, p.y) },
			p.isEditable && { label: 'Kes', role: 'cut' },
			(p.isEditable || p.selectionText) && { label: 'Kopyala', role: 'copy' },
			p.isEditable && { label: 'Yapıştır', role: 'paste' },
		].filter(Boolean);
		if (ogeler.length) Menu.buildFromTemplate(ogeler).popup({ window: pencere });
	});
}

const git = (adres) => pencere.loadURL(adres).catch(() => {}); // gelmezse: did-fail-load

// bizim: sunucunun kendi adresi mi (bu pencerede açılır).
const bizim = (adres) => !!ayar.sunucu && (adres.replace(/^blob:/, '') + '/').startsWith(ayar.sunucu + '/');

function disaridaAc(adres) {
	if (/^(https?|mailto):/.test(adres)) shell.openExternal(adres);
}

function oturumuKur(oturum) {
	oturum.setSpellCheckerLanguages([]); // yoksa her dil için Google'dan sözlük indirir
	// Mikrofon gibi izinler sorulmadan: sunucu kullanıcının seçtiği.
	oturum.setPermissionRequestHandler((_, izin, yanitla, { requestingUrl }) => yanitla(bizim(requestingUrl)));
	oturum.setPermissionCheckHandler((_, izin, kaynak) => bizim(kaynak));
	oturum.setDisplayMediaRequestHandler((istek, ver) => ekranSec(istek.audioRequested).then(ver));
	oturum.on('will-download', (_, inen) => {
		const klasor = app.getPath('downloads');
		fs.mkdirSync(klasor, { recursive: true });
		const { name, ext } = path.parse(inen.getFilename());
		let yol = path.join(klasor, name + ext);
		for (let i = 1; fs.existsSync(yol); i++) yol = path.join(klasor, `${name} (${i})${ext}`);
		inen.setSavePath(yol);
		inen.once('done', (_, durum) => {
			const bildirim = new Notification({ title: durum === 'completed' ? 'İndirildi' : 'İndirilemedi', body: path.basename(yol) });
			bildirim.on('click', () => shell.showItemInFolder(yol));
			bildirim.show();
		});
	});
}

// ---------------------------------------------------------------- sunucu

// Sayfanın yolladıkları (web/uygulamalar.js, sayfa.html).
ipcMain.on('ileti', (_, ileti) => {
	const [tur, adres] = ileti.split(' ');
	if (tur === 'haber' && !pencere.isFocused()) pencere.flashFrame(true);
	else if (tur === 'sunucu-degistir') adresSor(ayar.sunucu);
	else if (tur === 'baglan') baglan(adres);
});

// adresSor: sunucunun adresini soran sayfa.
function adresSor(adres, ileti = '') {
	const html = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt()};`);
	const sayfa = fs.readFileSync(path.join(__dirname, 'sayfa.html'), 'utf8').replace('{{adres}}', () => html(adres)).replace('{{ileti}}', () => html(ileti));
	git('data:text/html;charset=utf-8,' + encodeURIComponent(sayfa));
}

// baglan: adresteki sunucuyu ara, bulununca sayfasını aç. israrli: sunucu dönene kadar (kapanmış ya da ağ yok).
let aranan;
async function baglan(adres, israrli) {
	const bu = (aranan = {}); // yenisi aranınca öncekinden vazgeçilir
	let sunucu;
	while (!sunucu) {
		if (israrli) await new Promise((coz) => setTimeout(coz, 3000));
		try {
			sunucu = await sunucuBul(adres);
		} catch (hata) {
			if (bu === aranan && !israrli) return adresSor(adres, hata.message);
		}
		if (bu !== aranan) return;
	}
	if (sunucu !== ayar.sunucu) ayarla({ sunucu });
	if (sunucu.startsWith('http:') && sunucu !== guvenilen) {
		app.relaunch({ args: process.argv.slice(1).filter((a) => !/^https?:/.test(a)) });
		app.quit();
	} else git(sunucu + '/');
}

// sunucuBul: adreste (https://chat.ornek.com) bir Diszort sunucusu var mı; varsa asıl adresi.
async function sunucuBul(adres) {
	const yanit = await fetch(adres + '/saglik', { signal: AbortSignal.timeout(10000) }).catch(() => {
		throw new Error(adres + ' yanıt vermiyor');
	});
	const saglik = await yanit.json().catch(() => null);
	if (saglik?.durum !== 'tamam') throw new Error(adres + ' bir Diszort sunucusu değil');
	return new URL(yanit.url).origin; // yönlendirilmiş olabilir (http → https)
}

// ---------------------------------------------------------------- ekran paylaşımı

// Wayland'da ekranları program göremez: seçimi masaüstünün kendi penceresi yaptırır (getSources onu açar).
const WAYLAND = process.env.XDG_SESSION_TYPE === 'wayland' && !!process.env.WAYLAND_DISPLAY;
let secim; // seçim penceresi
let sesli; // seçilirken bilgisayarın sesi de istendi

// ekranSec: paylaşılacak ekranı ya da pencereyi sor. null: vazgeçildi.
async function ekranSec(sesIstenebilir) {
	secim?.close();
	const bu = (secim = new BrowserWindow({ parent: pencere, modal: true, width: 740, height: WAYLAND ? 190 : 560, title: 'Ekranını paylaş', backgroundColor: '#2b2d31', show: false }));
	const kapandi = once(bu, 'closed').then(() => null);
	const kaynaklar = () => desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 320, height: 180 } });
	try {
		let [liste] = await Promise.all([WAYLAND ? [] : kaynaklar(), bu.loadFile('secim.html')]);
		liste = liste.filter((k) => k.id !== pencere.getMediaSourceId());
		bu.show();
		const gorunen = liste.map((k) => ({ ad: k.name, ekran: k.id.startsWith('screen:'), resim: k.thumbnail.toDataURL() }));
		const secilen = await Promise.race([bu.webContents.executeJavaScript(`sor(${JSON.stringify(gorunen)}, ${!!sesIstenebilir})`), kapandi]);
		if (!secilen) return null;
		if (WAYLAND) {
			bu.hide();
			liste = await kaynaklar();
		}
		sesli = secilen.ses;
		return liste[secilen.no] ? { video: liste[secilen.no] } : null;
	} catch {
		return null; // masaüstünün penceresinde vazgeçildi ya da seçim penceresi kapandı
	} finally {
		if (!bu.isDestroyed()) bu.destroy();
		if (secim === bu) secim = null;
	}
}

// Bilgisayarın sesi: ../ses.go yakalar, sayfada ize dönüşür (onyukleme.js). Dönen: ses geliyor mu.
let yakalayan;
ipcMain.handle('ses-ac', async ({ sender }) => {
	sesiBirak();
	if (!sesli) return false;
	sesli = false;
	const bu = (yakalayan = spawn(path.join(__dirname, 'diszort'), ['--ses'], { stdio: ['ignore', 'pipe', 'inherit'] }));
	bu.stdout.on('data', (parca) => bu === yakalayan && sender.send('ses', parca));
	bu.on('close', () => bu === yakalayan && sender.send('ses', null)); // ses sunucusu kapandı
	return Promise.race([once(bu.stdout, 'data'), once(bu, 'close').then(() => null)]).then(Boolean, () => false);
});
ipcMain.on('ses-birak', sesiBirak);
function sesiBirak() {
	yakalayan?.kill();
	yakalayan = null;
}
