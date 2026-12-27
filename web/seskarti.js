// Sesli kanalın arayüzü.
'use strict';

// ---------------------------------------------------------------- sesli kanal arayüzü

function esKutusuOlustur(es) {
	const kutu = el('div', 'ses-kisi');
	kutu.dataset.ad = es.ad;
	const bilgi = el('div', 'ses-kisi-bilgi');
	const adSatir = el('div', 'ad-satir');
	const durumIkon = durumIkonlari(false, false);
	adSatir.append(el('b', 'ad', es.ad), durumIkon);
	const istatistik = el('span', 'ses-istatistik', 'bağlanıyor…');
	bilgi.append(adSatir, istatistik);
	const sus = dugme('ikon-dugme sus', null, () => {
		es.susturuldu = !es.susturuldu;
		depoYaz('ses-sustur-' + es.ad, es.susturuldu ? '1' : null);
		esSesUygula(es);
		konusmaGuncelle(es.ad, es.konusuyor && !es.susturuldu && !ayar.sagir);
	});
	sus.setAttribute('aria-label', es.ad + ' kişisini sustur veya aç');
	const seviye = seviyeKaydirici(es.seviye, es.ad + ' kişisinin ses seviyesi', (v) => {
		es.seviye = v;
		esSesUygula(es);
		depoYaz('ses-seviye-' + es.ad, v);
	});
	kutu.append(avatarYap(es.ad, 'avatar orta-avatar'), bilgi, sus, seviye);
	$('ses-kisiler').append(kutu);
	Object.assign(es, { kutu, istatistik, susDugme: sus, seviyeGirdi: seviye, durumIkon });
	esSesUygula(es);
	esDurumIkonlariCiz(es);
}

function esDurumIkonlariCiz(es) {
	if (!es.durumIkon) return;
	const d = sesDurumlari.get(es.ad) || {};
	const yeni = durumIkonlari(d.sessiz, d.sagir);
	es.durumIkon.replaceWith(yeni);
	es.durumIkon = yeni;
	es.kutu.classList.toggle('sessiz', !!(d.sessiz || d.sagir));
	es.kutu.classList.toggle('askida', !!d.askida);
	if (es.yayinRozeti) es.yayinRozeti.remove();
	es.yayinRozeti = yayinRozeti(d);
	if (es.yayinRozeti) es.durumIkon.after(es.yayinRozeti);
}

// Ekranını paylaşana (ekransız da) "CANLI".
function yayinRozeti(d) {
	if (!d.yayin) return null;
	const r = el('span', 'canli', 'CANLI');
	r.title = d.yayin.goruntu ? 'Ekranını paylaşıyor' : 'Ekransız paylaşıyor (yalnızca ses)';
	return r;
}

function esIstatistikYaz(es, metin, sinif) {
	if (!es.istatistik) return;
	es.istatistik.textContent = metin;
	es.istatistik.className = 'ses-istatistik' + (sinif ? ' ' + sinif : '');
}

function benSatiriCiz() {
	const s = $('ben-ses-satir');
	if (!sesKanal) {
		s.replaceChildren();
		return;
	}
	const bilgi = el('div', 'ses-kisi-bilgi');
	const adSatir = el('div', 'ad-satir');
	adSatir.append(el('b', 'ad', benimAdim + ' (sen)'), durumIkonlari(ayar.mikKapali || !gidenIz, ayar.sagir));
	const alt = ayar.sagir ? 'sağırlaştırıldın' : !gidenIz ? mikHatasi || 'mikrofon yok' : ayar.mikKapali ? 'mikrofon kapalı' : 'mikrofon açık';
	bilgi.append(adSatir, el('span', 'ses-istatistik' + (!gidenIz ? ' kotu' : ''), alt));
	const cubuk = el('div', 'seviye-cubuk');
	cubuk.append(el('div'));
	cubuk.title = 'Mikrofon seviyen';
	s.replaceChildren(avatarYap(benimAdim, 'avatar orta-avatar'), bilgi, cubuk);
	s.classList.toggle('konusuyor', konusanlar.has(benimAdim));
}

function sesUyarisiCiz() {
	const u = $('ses-uyari');
	// Susturulduğu için bırakılan mikrofon bir sorun değildir (açınca yeniden alınır).
	if (!sesKanal || gidenIz || mikBirakildi || mikAliniyor) {
		u.hidden = true;
		return;
	}
	const tekrar = dugme(null, 'Tekrar dene', async () => {
		const tamam = await mikrofonHazirla();
		if (tamam) {
			durum('Mikrofon açıldı.');
			gonder({ type: 'sessiz', sessiz: mikSessizMi(), sagir: ayar.sagir });
		} else durum(mikHatasi, true);
		mikDugmeleriCiz();
	});
	u.replaceChildren(document.createTextNode((mikHatasi || 'Mikrofon yok') + '; yalnızca dinliyorsun, seni kimse duymuyor.'), tekrar);
	u.hidden = false;
}

function sesArayuzuAc() {
	$('ses-karti').hidden = false;
	$('ses-kart-kanal').textContent = kanalAdi(sesKanal);
	$('ses-baglanti').hidden = false;
	$('ses-baglanti-kanal').textContent = kanalAdi(sesKanal);
	benSatiriCiz();
	sesUyarisiCiz();
	mikDugmeleriCiz();
	kanalListesiCiz();
	sesKartiOzetCiz();
	sesPaneliCiz();
}
function sesArayuzuKapat() {
	$('ses-karti').hidden = true;
	$('ses-baglanti').hidden = true;
	$('ses-ac').hidden = true;
	$('ses-uyari').hidden = true;
	$('ben-ses-satir').replaceChildren();
	$('ben-ses-satir').classList.remove('konusuyor');
	$('ben-avatar').classList.remove('konusuyor');
	mikDugmeleriCiz();
	kanalListesiCiz();
}
function sesKartiAc() {
	$('ses-karti').classList.remove('kucuk');
	$('ses-kucult').setAttribute('aria-expanded', 'true');
}
$('ses-kucult').addEventListener('click', () => {
	const kucuk = $('ses-karti').classList.toggle('kucuk');
	$('ses-kucult').setAttribute('aria-expanded', String(!kucuk));
});

function sesKartiOzetCiz() {
	if (!sesKanal) return;
	const n = esler.size + 1;
	$('ses-kart-ozet').textContent = n === 1 ? '· kanalda yalnızsın' : `· ${n} kişi`;
}

// Sol alttaki ses bağlantısı paneli: genel durum (bağlanıyor / bağlı / zayıf / sunucu koptu).
// "Bağlantı zayıf" (kırmızı) yalnızca HERKESTEN gelen ses gerçekten bozulduğunda (sorun büyük
// olasılıkla bizim bağlantımızda) ya da mikrofonumuz gitmiyorsa çıkar. Tek bir kişinin bağlantısı
// kötüyse panel yeşil kalır, alt satırda ve o kişinin kutusunda belirtilir.
let sonOzet = null;
function sesPaneliCiz(ozet) {
	if (!sesKanal) return;
	if (ozet) sonOzet = ozet;
	else ozet = sonOzet;
	const panel = $('ses-baglanti');
	const sinyal = $('ses-sinyal');
	let durumMetni = 'Ses bağlı';
	let sinif = '';
	let ek = ozet && ozet.metin ? ozet.metin : '';
	const durumlar = [...esler.values()].filter((e) => e.pc).map((e) => e.pc.connectionState);
	const kotuler = ozet ? ozet.kotu.filter((ad) => esler.has(ad)) : [];
	const ortalar = ozet ? ozet.orta.filter((ad) => esler.has(ad)) : [];
	if (!bagliyim) {
		durumMetni = 'Sunucuya yeniden bağlanılıyor';
		sinif = 'orta';
	} else if (durumlar.some((d) => d !== 'connected')) {
		durumMetni = durumlar.some((d) => d === 'connected') ? 'Bazı bağlantılar kuruluyor' : 'Ses bağlanıyor…';
		sinif = 'bekliyor';
	} else if (ozet && ozet.mikSorun) {
		durumMetni = 'Mikrofonun gitmiyor';
		sinif = 'kotu';
	} else if (ozet && ozet.olculen && kotuler.length >= ozet.olculen) {
		durumMetni = 'Bağlantı zayıf';
		sinif = 'kotu';
	} else if (ozet && ozet.olculen && kotuler.length + ortalar.length >= ozet.olculen) {
		durumMetni = 'Ses bağlı · dalgalı';
		sinif = 'orta';
	} else if (kotuler.length) {
		ek = `${kotuler.join(', ')}: bağlantısı zayıf`;
	}
	$('ses-baglanti-durum').textContent = durumMetni;
	panel.classList.toggle('orta', sinif === 'orta' || sinif === 'bekliyor');
	panel.classList.toggle('kotu', sinif === 'kotu');
	sinyal.className = 'sinyal' + (sinif ? ' ' + sinif : '');
	$('ses-baglanti-kanal').textContent = kanalAdi(sesKanal) + (ek ? ' · ' + ek : '');
}
