// Diszort — sohbet veritabanı (SQLite).
//
// Yalnızca YAZILI kanalların mesajları ve paylaşılan dosyaların KAYITLARI (ad, boyut, tür) diske
// yazılır. Dosyaların kendisi sunucuya gelmez: paylaşanın tarayıcısından doğrudan (P2P) alınır.
// Ses/görüntü hiçbir zaman kaydedilmez. Dosya: <veri>/sohbet.db
//
// Node'un içindeki SQLite (node:sqlite) kullanılır: ayrı paket kurulmaz, derlenmez. Sorgular eşzamanlıdır
// (geçmişin 50 mesajı milisaniyenin altında): "oku, denetle, yaz" zincirinin ortasına başka bir
// bağlantının iletisi ya da kopması giremez.
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const SEMA = `
PRAGMA journal_mode=WAL;
PRAGMA synchronous=NORMAL;
PRAGMA busy_timeout=4000;

CREATE TABLE IF NOT EXISTS mesaj (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	kanal TEXT NOT NULL,
	ad TEXT NOT NULL,
	metin TEXT NOT NULL DEFAULT '',
	dosya_id TEXT,
	zaman INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS mesaj_kanal ON mesaj (kanal, id);
CREATE INDEX IF NOT EXISTS mesaj_dosya ON mesaj (dosya_id) WHERE dosya_id IS NOT NULL;

-- Beyaz liste: ad = kişi kimliği, anahtar = cihaz anahtarı (onayda üretilir, yeniden onayda döner).
CREATE TABLE IF NOT EXISTS kisi (
	ad TEXT PRIMARY KEY,
	anahtar TEXT NOT NULL UNIQUE,
	olusturma INTEGER NOT NULL,
	son_giris INTEGER,
	yonetici INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS kanal (
	id TEXT PRIMARY KEY,
	ad TEXT NOT NULL,
	tur TEXT NOT NULL,
	sira INTEGER NOT NULL DEFAULT 0,
	olusturma INTEGER NOT NULL
);

-- Paylaşılan dosyanın kaydı: dosyanın kendisi sunucuda değil, paylaşanın tarayıcısında (P2P).
CREATE TABLE IF NOT EXISTS dosya (
	id TEXT PRIMARY KEY,
	kanal TEXT NOT NULL,
	ad TEXT NOT NULL,
	boyut INTEGER NOT NULL,
	tur TEXT NOT NULL,
	zaman INTEGER NOT NULL
);

-- Basit anahtar/değer ayarları (ör. kisi_limiti). .env yalnızca varsayılanı verir; buradaki değer onu geçersiz kılar.
CREATE TABLE IF NOT EXISTS ayar (
	ad TEXT PRIMARY KEY,
	deger TEXT NOT NULL
);
`;

function sayi(deger) {
	const n = Number(deger);
	return Number.isFinite(n) ? n : 0;
}

// Satır → istemciye giden mesaj biçimi.
function mesajCevir(satir) {
	const m = { id: satir.id, ad: satir.ad, metin: satir.metin || '', zaman: satir.zaman };
	if (satir.dosya_id) {
		m.dosya = {
			id: satir.dosya_id,
			ad: satir.dosya_ad || 'dosya',
			boyut: sayi(satir.dosya_boyut),
			tur: satir.dosya_tur || 'application/octet-stream',
		};
	}
	return m;
}

const MESAJ_SORGUSU =
	'SELECT m.*, d.ad AS dosya_ad, d.boyut AS dosya_boyut, d.tur AS dosya_tur FROM mesaj m ' +
	'LEFT JOIN dosya d ON d.id = m.dosya_id ';

// Silinecek mesajların koşulları: kanal ('' = hepsi) ve zaman (0 = hepsi; yoksa bundan eskiler).
function temizlikKosulu({ kanal = '', once = 0 }) {
	const parcalar = [];
	const params = [];
	if (kanal) {
		parcalar.push('kanal = ?');
		params.push(kanal);
	}
	if (once > 0) {
		parcalar.push('zaman < ?');
		params.push(once);
	}
	return { parcalar, params };
}
const nerede = (parcalar) => (parcalar.length ? ' WHERE ' + parcalar.join(' AND ') : '');
const soruIsaretleri = (dizi) => dizi.map(() => '?').join(',');

function sqliteYukle() {
	try {
		return require('node:sqlite').DatabaseSync;
	} catch (e) {
		throw new Error(`bu Node'da SQLite yok (${process.version}; en az 22.13 gerekir): ${e.message}`);
	}
}

function ac(klasor) {
	const DatabaseSync = sqliteYukle();
	fs.mkdirSync(klasor, { recursive: true });
	const yol = path.join(klasor, 'sohbet.db');
	const db = new DatabaseSync(yol);
	console.log(`[veritabanı] ${yol}`);
	db.exec(SEMA);

	// Değişmeyen sorgular bir kez hazırlanır; değişken sayıda ? içerenler her seferinde (birikmesin).
	const hazirlanan = new Map();
	const hazirla = (sql) => {
		let s = hazirlanan.get(sql);
		if (!s) hazirlanan.set(sql, (s = db.prepare(sql)));
		return s;
	};
	const calistir = (sql, ...params) => {
		const s = hazirla(sql).run(...params);
		return { id: Number(s.lastInsertRowid), degisen: Number(s.changes) };
	};
	const tek = (sql, ...params) => hazirla(sql).get(...params) || null;
	const hepsi = (sql, ...params) => hazirla(sql).all(...params);
	// Birden çok yazma: ya hepsi olur ya hiçbiri.
	const birlikte = (is) => {
		db.exec('BEGIN IMMEDIATE');
		try {
			const sonuc = is();
			db.exec('COMMIT');
			return sonuc;
		} catch (e) {
			try {
				db.exec('ROLLBACK');
			} catch {}
			throw e;
		}
	};

	// Veritabanı dosyalarının diskteki boyutu (WAL günlüğü dahil).
	function diskBoyutu() {
		let toplam = 0;
		for (const ek of ['', '-wal', '-shm']) {
			try {
				toplam += fs.statSync(yol + ek).size;
			} catch {}
		}
		return toplam;
	}

	// Yeni mesaj yaz; yazılan satırı istemci biçiminde döndürür.
	function mesajEkle({ kanal, ad, metin = '', dosya = null }) {
		const zaman = Date.now();
		const sonuc = calistir('INSERT INTO mesaj (kanal, ad, metin, dosya_id, zaman) VALUES (?, ?, ?, ?, ?)', kanal, ad, metin, dosya ? dosya.id : null, zaman);
		const mesaj = { id: sonuc.id, ad, metin, zaman };
		if (dosya) mesaj.dosya = { id: dosya.id, ad: dosya.dosyaAd, boyut: dosya.boyut, tur: dosya.tur };
		return mesaj;
	}

	return {
		yol,

		mesajEkle,

		// Paylaşılan dosyanın kaydı ve sohbetteki mesajı birlikte yazılır (biri olmadan öteki kalmaz).
		dosyaMesajiEkle({ kanal, ad, dosya }) {
			return birlikte(() => {
				calistir('INSERT INTO dosya (id, kanal, ad, boyut, tur, zaman) VALUES (?, ?, ?, ?, ?, ?)', dosya.id, kanal, dosya.dosyaAd, dosya.boyut, dosya.tur, Date.now());
				return mesajEkle({ kanal, ad, dosya });
			});
		},

		// Bir kanalın son mesajları (eskiden yeniye). once: bu id'den daha eski olanlar.
		mesajlar(kanal, once = 0, adet = 50) {
			const satirlar = once
				? hepsi(MESAJ_SORGUSU + 'WHERE m.kanal = ? AND m.id < ? ORDER BY m.id DESC LIMIT ?', kanal, once, adet)
				: hepsi(MESAJ_SORGUSU + 'WHERE m.kanal = ? ORDER BY m.id DESC LIMIT ?', kanal, adet);
			return satirlar.reverse().map(mesajCevir);
		},

		// Kanalda duran en eski mesajın id'si (0: mesaj yok).
		ilkMesaj(kanal) {
			return sayi(tek('SELECT MIN(id) AS id FROM mesaj WHERE kanal = ?', kanal).id);
		},

		// --- beyaz liste (kişiler + anahtarları)
		kisiSayisi() {
			return tek('SELECT COUNT(*) AS n FROM kisi').n;
		},

		kisiler() {
			return hepsi('SELECT ad, olusturma, son_giris, yonetici FROM kisi ORDER BY olusturma, ad');
		},

		kisiAnahtarla(anahtar) {
			return tek('SELECT ad, anahtar, yonetici FROM kisi WHERE anahtar = ?', anahtar);
		},

		kisiAd(ad) {
			return tek('SELECT ad, anahtar, yonetici FROM kisi WHERE ad = ?', ad);
		},

		// Kişiyi beyaz listeye ekler; ad zaten varsa anahtarı yenilenir (cihaz değişti / yeniden onay).
		kisiKaydet({ ad, anahtar, yonetici = 0 }) {
			calistir(
				'INSERT INTO kisi (ad, anahtar, olusturma, son_giris, yonetici) VALUES (?, ?, ?, ?, ?) ' +
					'ON CONFLICT(ad) DO UPDATE SET anahtar = excluded.anahtar, son_giris = excluded.son_giris',
				ad,
				anahtar,
				Date.now(),
				Date.now(),
				yonetici ? 1 : 0,
			);
		},

		kisiSonGiris(ad) {
			calistir('UPDATE kisi SET son_giris = ? WHERE ad = ?', Date.now(), ad);
		},

		kisiSil(ad) {
			calistir('DELETE FROM kisi WHERE ad = ?', ad);
		},

		// --- basit ayarlar (anahtar/değer). Örn. kişi limiti beyaz listedekiler tarafından değiştirilir.
		ayarOku(ad) {
			const satir = tek('SELECT deger FROM ayar WHERE ad = ?', ad);
			return satir ? satir.deger : null;
		},

		ayarYaz(ad, deger) {
			calistir('INSERT INTO ayar (ad, deger) VALUES (?, ?) ON CONFLICT(ad) DO UPDATE SET deger = excluded.deger', ad, String(deger));
		},

		// --- kanallar (yazılı/sesli). Kanal listesi veritabanında tutulur; mesajlar 'kanal' id'siyle bağlanır.
		kanallarGetir() {
			return hepsi('SELECT id, ad, tur FROM kanal ORDER BY sira, olusturma, id').map((s) => ({ id: s.id, ad: s.ad, tur: s.tur }));
		},

		kanalEkle({ id, ad, tur }) {
			calistir(
				'INSERT INTO kanal (id, ad, tur, sira, olusturma) VALUES (?, ?, ?, (SELECT COALESCE(MAX(sira), 0) + 1 FROM kanal), ?)',
				id,
				ad,
				tur,
				Date.now(),
			);
		},

		// Kanalı ve içindeki mesajları siler; silinen dosyaların id'lerini döndürür (artık sunulmasınlar).
		kanalSil(id) {
			return birlikte(() => {
				const dosyalar = hepsi('SELECT DISTINCT dosya_id AS id FROM mesaj WHERE kanal = ? AND dosya_id IS NOT NULL', id);
				calistir('DELETE FROM mesaj WHERE kanal = ?', id);
				calistir('DELETE FROM dosya WHERE kanal = ?', id);
				calistir('DELETE FROM kanal WHERE id = ?', id);
				return dosyalar.map((d) => d.id);
			});
		},

		// idler içinden, sohbette `ad` kişisinin paylaştığı dosyalar (kişi yalnızca kendi paylaştığı
		// dosyayı sunabilir; mesajı silinen dosya da artık sunulamaz).
		sahipDosyalari(ad, idler) {
			if (!idler.length) return [];
			return db
				.prepare(`SELECT DISTINCT d.id FROM dosya d JOIN mesaj m ON m.dosya_id = d.id WHERE m.ad = ? AND d.id IN (${soruIsaretleri(idler)})`)
				.all(ad, ...idler)
				.map((s) => s.id);
		},

		sayilar() {
			return { mesaj: tek('SELECT COUNT(*) AS n FROM mesaj').n, dosya: tek('SELECT COUNT(*) AS n FROM dosya').n };
		},

		// Diskteki boyut (bayt): sohbet.db + WAL günlüğü.
		boyut: diskBoyutu,

		// Sohbeti temizle: yalnızca mesajlar ve onların dosya kayıtları silinir. Beyaz liste (kisi),
		// kanallar ve ayarlar DOKUNULMAZ. kanal: '' = tüm kanallar; once: 0 = hepsi, yoksa bu
		// zamandan (ms) eski mesajlar. Sonra VACUUM ile dosya küçültülür (silinen yer diske döner).
		// Dönüş: silinen mesaj sayısı, artık sunulamayacak dosyalar ve önceki/sonraki boyut.
		sohbetiTemizle({ kanal = '', once = 0 } = {}) {
			const onceki = diskBoyutu();
			const { parcalar, params } = temizlikKosulu({ kanal, once });
			const { mesaj, dosyalar } = birlikte(() => {
				const idler = hepsi('SELECT DISTINCT dosya_id AS id FROM mesaj' + nerede([...parcalar, 'dosya_id IS NOT NULL']), ...params).map((d) => d.id);
				const silinen = calistir('DELETE FROM mesaj' + nerede(parcalar), ...params).degisen;
				calistir('DELETE FROM dosya WHERE id NOT IN (SELECT dosya_id FROM mesaj WHERE dosya_id IS NOT NULL)');
				return { mesaj: silinen, dosyalar: idler };
			});
			// Küçültme yalnızca yer kazandırır: olmazsa (ör. diskte VACUUM'a yetecek boş yer yok) mesajlar
			// yine de silinmiştir, iş başarısız sayılmaz.
			try {
				db.exec('VACUUM');
				db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
			} catch (e) {
				console.error('[veritabanı] küçültülemedi (mesajlar silindi):', e.message);
			}
			return { mesaj, dosyalar, onceki, sonraki: diskBoyutu() };
		},

		kapat() {
			db.close();
		},
	};
}

module.exports = { ac };
