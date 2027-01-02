// Sesli kanalın arayüzü: kişiler, kendi satırın ve düğmelerin, bağlantı paneli.
'use strict';

// Kanala girince ve çıkınca.
function sesArayuzuCiz() {
	$('ses-karti').hidden = $('ses-baglanti').hidden = !sesKanal;
	$('ses-kart-kanal').textContent = kanalAdi(sesKanal);
	$('ses-ac').hidden = true;
	sesKartiOzetCiz();
	mikCiz();
	sesPaneliCiz();
	kanalListesiCiz();
	yayinlarCiz();
}
function sesKartiOzetCiz() {
	$('ses-kart-ozet').textContent = esler.size ? `· ${esler.size + 1} kişi` : '· kanalda yalnızsın';
}
function sesKartiAc(ac = true) {
	$('ses-karti').classList.toggle('kucuk', !ac);
	$('ses-kucult').setAttribute('aria-expanded', ac);
}
$('ses-kucult').addEventListener('click', () => sesKartiAc($('ses-karti').classList.contains('kucuk')));

// ---------------------------------------------------------------- kişiler

function esKutusuYap(es) {
	es.adSatiri = el('div', 'ad-satir');
	es.istatistik = el('small', 'ses-istatistik');
	es.kutu = el('div', 'ses-kisi', avatarYap(es.ad), el('div', 'bilgi', es.adSatiri, es.istatistik), ...sesDenetimleri(es, es.mik, () => `${es.ad} kişisinin`));
	es.kutu.dataset.ad = es.ad;
	$('ses-kisiler').append(es.kutu);
	esDurumuYaz(es);
}
function esKutusunaAdYaz(es) {
	es.kutu.dataset.ad = es.ad;
	es.kutu.querySelector('.avatar').replaceWith(avatarYap(es.ad));
	esKutusuCiz(es);
}
function esKutusuCiz(es) {
	const d = sesDurumlari.get(es.ad) || {};
	es.adSatiri.replaceChildren(...[el('b', null, es.ad), yayinRozeti(d), durumIkonlari(d)].filter(Boolean));
	es.kutu.classList.toggle('askida', !!d.askida);
	es.kutu.classList.toggle('susturuldu', es.mik.susturuldu);
	es.mik.ciz();
}
// Ekranını paylaşana (ekransız da) "CANLI".
function yayinRozeti({ yayin }) {
	if (!yayin) return null;
	const r = el('span', 'canli', 'CANLI');
	r.title = yayin.goruntu ? 'Ekranını paylaşıyor' : 'Ekransız paylaşıyor (yalnızca ses)';
	return r;
}

// Gelen bir sesin (konuşma ya da paylaşım) susturma düğmesi ve seviyesi. kimin() → "bora kişisinin".
function sesDenetimleri(es, ses, kimin) {
	const degisti = () => {
		gelenSesiKaydet(ses);
		esSesUygula(es);
	};
	const sus = dugme('ikon-dugme', null, () => {
		ses.susturuldu = !ses.susturuldu;
		degisti();
	});
	const seviye = el('input', 'ses-seviye');
	Object.assign(seviye, { type: 'range', min: 0, max: 100, value: ses.seviye, title: 'Ses seviyesi (yalnızca sende)' });
	seviye.hidden = !!dene(() => ses.oge.matches(':volume-locked')); // iPhone'da düzeyi yalnızca telefonun tuşları ayarlar
	seviye.oninput = () => {
		ses.seviye = Number(seviye.value);
		degisti();
	};
	ses.ciz = () => {
		ikonKoy(sus, ses.susturuldu ? 'hoparlor-kapali' : 'hoparlor');
		sus.classList.toggle('kapali', ses.susturuldu);
		sus.title = ses.susturuldu ? `${kimin()} sesini aç` : `${kimin()} sesini yalnızca kendin için kapat`;
		sus.setAttribute('aria-label', sus.title);
		seviye.setAttribute('aria-label', `${kimin()} ses seviyesi`);
	};
	ses.ciz();
	return [sus, seviye];
}

// Kutudaki bağlantı satırı: tür ve gecikme; sorun varsa o. Sunucu üzerinden (TURN) gidenler turuncu, sorunlular kırmızı.
function esDurumuYaz(es, ipucu = '') {
	const { yol, kalite } = es;
	const durum = es.pc?.connectionState;
	let sinif = { failed: 'kotu', disconnected: 'orta' }[durum] || '';
	let metin = { failed: 'bağlantı koptu · yeniden deneniyor', disconnected: 'bağlantı kesiliyor…' }[durum] || 'bağlanıyor…';
	if (durum === 'connected' && yol) {
		const mikGitmiyor = es.sifirGiden >= 3;
		const calmiyor = duranSesler().includes(es.mik.oge);
		metin = [yol.turn ? 'TURN' : 'P2P', yol.ms != null && `${yol.ms} ms`, kalite && 'ses takılıyor', mikGitmiyor && 'mikrofon gitmiyor', calmiyor && '⚠ çalmıyor'].filter(Boolean).join(' · ');
		sinif = kalite === 'kotu' || mikGitmiyor ? 'kotu' : yol.turn ? 'turn' : kalite || calmiyor || yol.ms > 400 ? 'orta' : '';
	}
	es.istatistik.textContent = metin;
	es.istatistik.title = ipucu;
	es.istatistik.className = 'ses-istatistik ' + sinif;
}

// ---------------------------------------------------------------- kendim

// Mikrofonun ya da sağırlığın durumu değişti: düğmeler (kullanıcı kartında ve ses kartında), kendi satırım, uyarı.
function mikCiz() {
	const kapali = mikKapaliMi();
	const cizDugme = (id, simge, basili, baslik, tus) => {
		const d = $(id);
		ikonKoy(d, simge);
		d.classList.toggle('kapali', basili);
		d.setAttribute('aria-pressed', basili);
		d.setAttribute('aria-label', baslik);
		d.title = `${baslik} (Ctrl+Shift+${tus})`;
	};
	for (const yer of ['ben', 'kart']) {
		cizDugme(yer + '-mikrofon', kapali ? 'mik-kapali' : 'mik', kapali, kapali ? 'Mikrofonu aç' : 'Mikrofonu kapat', 'M');
		cizDugme(yer + '-sagir', ayar.sagir ? 'kulaklik-kapali' : 'kulaklik', ayar.sagir, ayar.sagir ? 'Sesleri aç' : 'Sağırlaştır: gelen sesleri kapat', 'D');
	}
	const dinliyor = mikGerekli() && !gidenIz && !mikAliniyor;
	const halim = ayar.sagir ? 'sağırlaştırıldın' : kapali ? 'mikrofon kapalı' : mikAliniyor ? 'mikrofon açılıyor…' : dinliyor ? 'yalnızca dinliyorsun' : '';
	$('ben-alt').textContent = sesKanal ? halim || kanalAdi(sesKanal) : sesGirisi ? 'bağlanıyor…' : 'çevrimiçi';
	if (!sesKanal) return $('ben-ses-satir').replaceChildren();
	const cubuk = el('div', 'cubuk', el('div'));
	cubuk.title = 'Mikrofon seviyen';
	const alt = el('small', 'ses-istatistik' + (dinliyor ? ' kotu' : ''), dinliyor ? mikHatasi || 'mikrofon yok' : halim || 'mikrofon açık');
	const ad = el('div', 'ad-satir', el('b', null, benimAdim + ' (sen)'), durumIkonlari({ sessiz: kapali || dinliyor, sagir: ayar.sagir }));
	$('ben-ses-satir').replaceChildren(avatarYap(benimAdim), el('div', 'bilgi', ad, alt), cubuk);
	$('ses-uyari').hidden = !dinliyor;
	$('ses-uyari-metin').textContent = `${mikHatasi || 'Mikrofon yok'}; yalnızca dinliyorsun, seni kimse duymuyor.`;
}
$('ses-uyari-dene').addEventListener('click', mikrofonuUydur);

// ---------------------------------------------------------------- bağlantı paneli (sol altta)

// "Bağlantı zayıf" ancak herkesten gelen ses bozuksa: sorun büyük olasılıkla bizdedir. Tek kişinin sorunu alt satırda ve
// onun kutusunda görünür.
function sesPaneliCiz() {
	if (!sesKanal) return;
	const baglantilar = [...esler.values()].filter((es) => es.pc);
	const bagli = baglantilar.filter((es) => es.pc.connectionState === 'connected');
	const olculen = bagli.filter((es) => es.kalite != null);
	const kotu = olculen.filter((es) => es.kalite === 'kotu');
	const [metin, sinif] = !bagliyim
		? ['Sunucuya yeniden bağlanılıyor', 'orta']
		: bagli.length < baglantilar.length
			? [bagli.length ? 'Bazı bağlantılar kuruluyor' : 'Ses bağlanıyor…', 'orta bekliyor']
			: bagli.some((es) => es.sifirGiden >= 3)
				? ['Mikrofonun gitmiyor', 'kotu']
				: olculen.length && kotu.length === olculen.length
					? ['Bağlantı zayıf', 'kotu']
					: olculen.length && olculen.every((es) => es.kalite)
						? ['Ses bağlı · dalgalı', 'orta']
						: ['Ses bağlı', ''];
	const yollar = bagli.map((es) => es.yol).filter((yol) => yol?.ms != null);
	const ek = !sinif && kotu.length ? kotu.map((es) => es.ad).join(', ') + ': bağlantısı zayıf' : yollar.length && `${yollar.some((yol) => yol.turn) ? 'TURN' : 'P2P'} · ${Math.min(...yollar.map((yol) => yol.ms))} ms`;
	$('ses-baglanti').className = 'ses-baglanti ' + sinif;
	$('ses-baglanti-durum').textContent = metin;
	$('ses-baglanti-kanal').textContent = [kanalAdi(sesKanal), ek].filter(Boolean).join(' · ');
}
