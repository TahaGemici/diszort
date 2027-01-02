// Windows ve Linux programlarının denemelerinde ortak olanlar: programın penceresindeki sayfaya bağlanma ve sayfada
// yapılanlar.
'use strict';

const fs = require('node:fs');
const { bekle, kosul } = require('./ortak');

// Programın penceresinde açık olan, adresi adres ile başlayan sayfa. kapi: tarayıcının Playwright için açtığı kapıyı
// yazdığı dosya (tarayıcı yeniden açılınca kapı da bağlantı da yenilenir). Playwright tam sayfa değişirken bağlanırsa
// eskisinde takılı kalabilir: sayfa yanıt verene kadar yeniden bağlanılır.
function sayfayaBaglan(kapi, adres, ms) {
	const { chromium } = require('playwright');
	return kosul('programın penceresinde ' + adres, async () => {
		const tarayici = 'http://127.0.0.1:' + fs.readFileSync(kapi, 'utf8').split('\n')[0];
		const acik = await (await fetch(tarayici + '/json', { signal: AbortSignal.timeout(2000) })).json();
		if (!acik.some((s) => s.type === 'page' && s.url.startsWith(adres))) throw new Error(acik.map((s) => s.url).join(' '));
		const t = await chromium.connectOverCDP(tarayici, { noDefaults: true });
		const sayfa = await kosul('sayfa', () => t.contexts()[0].pages()[0]);
		const gorulen = await Promise.race([sayfa.evaluate(() => location.href).catch((h) => h), bekle(2000)]);
		if (gorulen?.startsWith?.(adres)) return sayfa;
		await t.close();
		throw new Error(`${sayfa.url()}: ${gorulen}`);
	}, ms, 100);
}

const gorunsun = (s, secici) => s.locator(secici).first().waitFor({ timeout: 20000 });
async function kapiyiCal(s, ad) {
	await s.locator('#gruplar .grup-satir').click();
	await s.fill('#ad', ad);
	await s.click('#gir');
}
const sesliyeGir = (s) => s.locator('#ses-kanallari .kanal', { hasText: 'Sesli Sohbet' }).click();
async function mesajYaz(s, metin, kanal = 'genel') {
	await s.locator('#yazi-kanallari .kanal', { hasText: kanal }).click();
	await s.fill('#metin', metin);
	// Çok art arda yazılırsa sayfa Enter'ı çift basılmış sayar.
	await kosul('gönderildi: ' + metin, async () => (await s.press('#metin', 'Enter'), !(await s.inputValue('#metin'))));
}

// Sayfada ad'dan gelenin (mik, yayin, goruntu) istatistikleri.
const gelen = (s, ad, kanal) =>
	s.evaluate(async ([ad, kanal]) => {
		const rapor = await esler.get(ad)?.[kanal].tr?.receiver.getStats();
		return [...(rapor?.values() || [])].find((x) => x.type === 'inbound-rtp') || {};
	}, [ad, kanal]);
const duyuluyor = (s, ad) => kosul(`${ad} duyuluyor`, async () => (await gelen(s, ad, 'mik')).totalAudioEnergy > 0.02, 40000);

module.exports = { sayfayaBaglan, gorunsun, kapiyiCal, sesliyeGir, mesajYaz, gelen, duyuluyor };
