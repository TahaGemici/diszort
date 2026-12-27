// Arayüz, tarayıcısız: gerçek index.html ve betikleri jsdom'da, taklit bir tarayıcıyla (arayuz/sahte.js). Konu başına
// bir dosya: arayuz/. Gerçek tarayıcıyla: tarayici.js.
//
//   node test/arayuz.js           (gerekenler: test/package.json)
'use strict';

const { atla, calistir } = require('./ortak');

try {
	require.resolve('jsdom');
} catch {
	atla('jsdom kurulu değil (cd test && npm install)');
}
const konular = ['giris', 'sohbet', 'dosya', 'ses', 'mikrofon', 'paylasim'].map((ad) => require('./arayuz/' + ad));
// Sayfaların açılışı üst üste binip süre tutan denemeleri bozmasın diye aralıklı başlarlar.
calistir(Object.assign({}, ...konular), 150);
