package main

import (
	"database/sql"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	_ "modernc.org/sqlite"
)

// Bir grubun veritabanı (SQLite): gruplar/<grup>/sohbet.db.
//
// Yalnızca YAZILI kanalların son bir haftalık mesajları ve paylaşılan dosyaların KAYITLARI (ad, boyut, tür)
// diske yazılır. Dosyaların kendisi sunucuya gelmez: paylaşanın cihazından doğrudan (P2P) alınır.
// Ses/görüntü hiçbir zaman kaydedilmez.
type veritabani struct {
	*sql.DB
	yol string
}

const sema = `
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
	son_giris INTEGER
);

CREATE TABLE IF NOT EXISTS kanal (
	id TEXT PRIMARY KEY,
	ad TEXT NOT NULL,
	tur TEXT NOT NULL,
	sira INTEGER NOT NULL DEFAULT 0,
	olusturma INTEGER NOT NULL
);

-- Paylaşılan dosyanın kaydı: dosyanın kendisi sunucuda değil, paylaşanın cihazında (P2P).
CREATE TABLE IF NOT EXISTS dosya (
	id TEXT PRIMARY KEY,
	kanal TEXT NOT NULL,
	ad TEXT NOT NULL,
	boyut INTEGER NOT NULL,
	tur TEXT NOT NULL,
	zaman INTEGER NOT NULL
);

-- Grubun kendi ayarları: kimlik (grubun değişmeyen kimliği), kisi_limiti.
CREATE TABLE IF NOT EXISTS ayar (
	ad TEXT PRIMARY KEY,
	deger TEXT NOT NULL
);
`

func veritabaniAc(yol string) (*veritabani, error) {
	// Anahtarlar da burada: dosyayı (ve SQLite'ın yanına açtıklarını) yalnızca sahibi okuyabilir.
	f, err := os.OpenFile(yol, os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return nil, err
	}
	f.Close()
	// secure_delete: silinen mesaj dosyada da kalmasın (yeri sıfırla doldurulur). Adreste Windows yolu: /C:/…
	u := url.URL{Scheme: "file", Path: "/" + strings.TrimPrefix(filepath.ToSlash(yol), "/"), RawQuery: "_txlock=immediate&_pragma=busy_timeout(4000)" +
		"&_pragma=journal_mode(WAL)&_pragma=synchronous(NORMAL)&_pragma=secure_delete(ON)"}
	d, err := sql.Open("sqlite", u.String())
	if err != nil {
		return nil, err
	}
	d.SetMaxOpenConns(1) // bütün sorgular zaten sunucunun tek kilidi altında
	if _, err := d.Exec(sema); err != nil {
		d.Close()
		return nil, err
	}
	return &veritabani{d, yol}, nil
}

// birlikte: birden çok yazma: ya hepsi olur ya hiçbiri.
func (v *veritabani) birlikte(is func(t *sql.Tx) error) error {
	t, err := v.Begin()
	if err != nil {
		return err
	}
	if err := is(t); err != nil {
		t.Rollback()
		return err
	}
	return t.Commit()
}

type sorgulanan interface {
	Query(string, ...any) (*sql.Rows, error)
	Exec(string, ...any) (sql.Result, error)
}

// metinler: tek sütunlu sorgunun bütün satırları.
func metinler(v sorgulanan, sorgu string, params ...any) ([]string, error) {
	satirlar, err := v.Query(sorgu, params...)
	if err != nil {
		return nil, err
	}
	defer satirlar.Close()
	sonuc := []string{}
	for satirlar.Next() {
		var s string
		if err := satirlar.Scan(&s); err != nil {
			return nil, err
		}
		sonuc = append(sonuc, s)
	}
	return sonuc, satirlar.Err()
}

func (v *veritabani) sayi(sorgu string, params ...any) (n int64, err error) {
	err = v.QueryRow(sorgu, params...).Scan(&n)
	return
}

func simdiMs() int64 { return time.Now().UnixMilli() }

// boyut: veritabanı dosyalarının diskteki boyutu (WAL günlüğü dahil).
func (v *veritabani) boyut() (toplam int64) {
	for _, ek := range []string{"", "-wal", "-shm"} {
		if b, err := os.Stat(v.yol + ek); err == nil {
			toplam += b.Size()
		}
	}
	return
}

// ---------------------------------------------------------------- mesajlar

// mesaj, dosya: istemciye giden biçimleri.
type mesaj struct {
	ID    int64  `json:"id"`
	Ad    string `json:"ad"`
	Metin string `json:"metin"`
	Zaman int64  `json:"zaman"`
	Dosya *dosya `json:"dosya,omitempty"`
}

type dosya struct {
	ID    string `json:"id"`
	Ad    string `json:"ad"`
	Boyut int64  `json:"boyut"`
	Tur   string `json:"tur"`
}

func mesajYaz(v sorgulanan, kanal, ad, metin string, d *dosya) (*mesaj, error) {
	m := &mesaj{Ad: ad, Metin: metin, Zaman: simdiMs(), Dosya: d}
	var dosyaID any
	if d != nil {
		dosyaID = d.ID
	}
	s, err := v.Exec("INSERT INTO mesaj (kanal, ad, metin, dosya_id, zaman) VALUES (?, ?, ?, ?, ?)", kanal, ad, metin, dosyaID, m.Zaman)
	if err != nil {
		return nil, err
	}
	m.ID, err = s.LastInsertId()
	return m, err
}

func (v *veritabani) mesajEkle(kanal, ad, metin string) (*mesaj, error) {
	return mesajYaz(v, kanal, ad, metin, nil)
}

// dosyaMesajiEkle: paylaşılan dosyanın kaydı ve sohbetteki mesajı birlikte yazılır.
func (v *veritabani) dosyaMesajiEkle(kanal, ad string, d *dosya) (m *mesaj, err error) {
	err = v.birlikte(func(t *sql.Tx) (err error) {
		if _, err = t.Exec("INSERT INTO dosya (id, kanal, ad, boyut, tur, zaman) VALUES (?, ?, ?, ?, ?, ?)", d.ID, kanal, d.Ad, d.Boyut, d.Tur, simdiMs()); err != nil {
			return err
		}
		m, err = mesajYaz(t, kanal, ad, "", d)
		return err
	})
	return
}

// mesajlar: kanalın son mesajları (eskiden yeniye); once: 0 değilse bu id'den eski olanlar. ilk: kanalda
// duran en eski mesajın id'si (0: mesaj yok).
func (v *veritabani) mesajlar(kanal string, once int64, adet int) (liste []*mesaj, ilk int64, err error) {
	if once == 0 {
		once = 1 << 62
	}
	satirlar, err := v.Query(`SELECT m.id, m.ad, m.metin, m.zaman, d.id, d.ad, d.boyut, d.tur FROM mesaj m
		LEFT JOIN dosya d ON d.id = m.dosya_id WHERE m.kanal = ? AND m.id < ? ORDER BY m.id DESC LIMIT ?`, kanal, once, adet)
	if err != nil {
		return nil, 0, err
	}
	defer satirlar.Close()
	liste = []*mesaj{}
	for satirlar.Next() {
		m := &mesaj{}
		var id, ad, tur sql.NullString
		var boyut sql.NullInt64
		if err := satirlar.Scan(&m.ID, &m.Ad, &m.Metin, &m.Zaman, &id, &ad, &boyut, &tur); err != nil {
			return nil, 0, err
		}
		if id.Valid {
			m.Dosya = &dosya{id.String, ad.String, boyut.Int64, tur.String}
		}
		liste = append([]*mesaj{m}, liste...)
	}
	if err := satirlar.Err(); err != nil {
		return nil, 0, err
	}
	satirlar.Close()
	ilk, err = v.ilkMesaj(kanal)
	return
}

func (v *veritabani) ilkMesaj(kanal string) (int64, error) {
	return v.sayi("SELECT COALESCE(MIN(id), 0) FROM mesaj WHERE kanal = ?", kanal)
}

// sahipDosyalari: idler içinden, sohbette ad kişisinin paylaştığı dosyalar (kişi yalnızca kendi paylaştığı
// dosyayı sunabilir; mesajı silinen dosya da artık sunulamaz).
func (v *veritabani) sahipDosyalari(ad string, idler []string) ([]string, error) {
	params := []any{ad}
	for _, id := range idler {
		params = append(params, id)
	}
	return metinler(v, "SELECT DISTINCT d.id FROM dosya d JOIN mesaj m ON m.dosya_id = d.id WHERE m.ad = ? AND d.id IN (NULL"+
		strings.Repeat(", ?", len(idler))+")", params...)
}

func (v *veritabani) sayilar() (mesaj, dosya int64, err error) {
	err = v.QueryRow("SELECT (SELECT COUNT(*) FROM mesaj), (SELECT COUNT(*) FROM dosya)").Scan(&mesaj, &dosya)
	return
}

// temizle: mesajları ve onların dosya kayıtlarını siler; beyaz liste, kanallar ve ayarlar kalır. kanal: ""
// = tüm kanallar; once: 0 = hepsi, yoksa bu zamandan (ms) eski olanlar. Dönen dosyalar artık sunulamaz.
func (v *veritabani) temizle(kanal string, once int64) (silinen int64, dosyalar []string, err error) {
	if once == 0 {
		once = 1 << 62
	}
	const hangileri = "zaman < ? AND (? = '' OR kanal = ?)"
	err = v.birlikte(func(t *sql.Tx) (err error) {
		if dosyalar, err = metinler(t, "SELECT DISTINCT dosya_id FROM mesaj WHERE dosya_id IS NOT NULL AND "+hangileri, once, kanal, kanal); err != nil {
			return err
		}
		s, err := t.Exec("DELETE FROM mesaj WHERE "+hangileri, once, kanal, kanal)
		if err != nil {
			return err
		}
		if silinen, err = s.RowsAffected(); err != nil {
			return err
		}
		_, err = t.Exec("DELETE FROM dosya WHERE id NOT IN (SELECT dosya_id FROM mesaj WHERE dosya_id IS NOT NULL)")
		return err
	})
	return
}

// kucult: silinenlerin yeri diske döner, WAL günlüğündeki eski sayfalar da gider.
func (v *veritabani) kucult() error {
	_, err := v.Exec("VACUUM; PRAGMA wal_checkpoint(TRUNCATE)")
	return err
}

// ---------------------------------------------------------------- beyaz liste (kişiler + anahtarları)

type kisi struct {
	Ad        string `json:"ad"`
	Olusturma int64  `json:"olusturma"`
	SonGiris  *int64 `json:"son_giris"`
}

func (v *veritabani) kisiler() ([]kisi, error) {
	satirlar, err := v.Query("SELECT ad, olusturma, son_giris FROM kisi ORDER BY olusturma, ad")
	if err != nil {
		return nil, err
	}
	defer satirlar.Close()
	liste := []kisi{}
	for satirlar.Next() {
		var k kisi
		if err := satirlar.Scan(&k.Ad, &k.Olusturma, &k.SonGiris); err != nil {
			return nil, err
		}
		liste = append(liste, k)
	}
	return liste, satirlar.Err()
}

// kisiAnahtarla: anahtarın sahibi ("" = yok).
func (v *veritabani) kisiAnahtarla(anahtar string) (ad string, err error) {
	if err = v.QueryRow("SELECT ad FROM kisi WHERE anahtar = ?", anahtar).Scan(&ad); err == sql.ErrNoRows {
		err = nil
	}
	return
}

// kisiKaydet: kişiyi beyaz listeye ekler; ad zaten varsa anahtarı yenilenir (cihaz değişti / yeniden onay).
func (v *veritabani) kisiKaydet(ad, anahtar string) error {
	_, err := v.Exec(`INSERT INTO kisi (ad, anahtar, olusturma, son_giris) VALUES (?1, ?2, ?3, ?3)
		ON CONFLICT(ad) DO UPDATE SET anahtar = excluded.anahtar, son_giris = excluded.son_giris`, ad, anahtar, simdiMs())
	return err
}

func (v *veritabani) kisiSonGiris(ad string) error {
	_, err := v.Exec("UPDATE kisi SET son_giris = ? WHERE ad = ?", simdiMs(), ad)
	return err
}

func (v *veritabani) kisiSil(ad string) error {
	_, err := v.Exec("DELETE FROM kisi WHERE ad = ?", ad)
	return err
}

// ---------------------------------------------------------------- ayarlar ve kanallar

func (v *veritabani) ayarOku(ad string) (deger string, err error) {
	if err = v.QueryRow("SELECT deger FROM ayar WHERE ad = ?", ad).Scan(&deger); err == sql.ErrNoRows {
		err = nil
	}
	return
}

func (v *veritabani) ayarYaz(ad, deger string) error {
	_, err := v.Exec("INSERT INTO ayar (ad, deger) VALUES (?, ?) ON CONFLICT(ad) DO UPDATE SET deger = excluded.deger", ad, deger)
	return err
}

func (v *veritabani) kanallar() ([]kanal, error) {
	satirlar, err := v.Query("SELECT id, ad, tur FROM kanal ORDER BY sira, olusturma, id")
	if err != nil {
		return nil, err
	}
	defer satirlar.Close()
	var liste []kanal
	for satirlar.Next() {
		var k kanal
		if err := satirlar.Scan(&k.ID, &k.Ad, &k.Tur); err != nil {
			return nil, err
		}
		liste = append(liste, k)
	}
	return liste, satirlar.Err()
}

func (v *veritabani) kanalEkle(k kanal) error {
	_, err := v.Exec("INSERT INTO kanal (id, ad, tur, sira, olusturma) VALUES (?, ?, ?, (SELECT COALESCE(MAX(sira), 0) + 1 FROM kanal), ?)",
		k.ID, k.Ad, k.Tur, simdiMs())
	return err
}

// kanalSil: kanalı ve içindeki mesajları siler; silinen dosyaların id'lerini döndürür (artık sunulmasınlar).
func (v *veritabani) kanalSil(id string) (dosyalar []string, err error) {
	err = v.birlikte(func(t *sql.Tx) (err error) {
		if dosyalar, err = metinler(t, "SELECT DISTINCT dosya_id FROM mesaj WHERE kanal = ? AND dosya_id IS NOT NULL", id); err != nil {
			return err
		}
		for _, sorgu := range []string{"DELETE FROM mesaj WHERE kanal = ?", "DELETE FROM dosya WHERE kanal = ?", "DELETE FROM kanal WHERE id = ?"} {
			if _, err = t.Exec(sorgu, id); err != nil {
				return err
			}
		}
		return nil
	})
	return
}
