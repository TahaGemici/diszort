// Arayüz, tarayıcısız: gerçek index.html ve betikleri jsdom'da, taklit bir tarayıcıyla (arayuz/sahte.js). Konu başına
// bir dosya: arayuz/. Gerçek tarayıcıyla: tarayici.js.
//
//   node test/arayuz.js           (gerekenler: test/package.json)
'use strict';

const { atla, calistir, dene } = require('./ortak');

try {
	require.resolve('jsdom');
} catch {
	atla('jsdom kurulu değil (cd test && npm install)');
}
const { saatiKur } = require('./arayuz/sahte');
const konular = ['giris', 'sohbet', 'dosya', 'ses', 'mikrofon', 'paylasim'].map((ad) => require('./arayuz/' + ad));

calistir(async () => {
	for (const [ad, senaryo] of Object.entries(Object.assign({}, ...konular))) {
		saatiKur();
		await dene(ad, senaryo);
	}
});
