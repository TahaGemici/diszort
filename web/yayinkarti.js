// Paylaşımların arayüzü: ses kartındaki yayın kartları ve paylaşım menüsü.
'use strict';

// Kendi paylaşımının kartının anahtarı null, kanaldakilerinki eşin kendisidir. Kartlar her çizimde yeniden yaratılmaz ve
// yer değiştirmez: oynayan görüntü durmasın.
const yayinKartlari = new Map();
function yayinlarCiz() {
	const istenen = [...esler.values()].filter((es) => sesDurumlari.get(es.ad)?.yayin);
	if (yayinVar()) istenen.unshift(null);
	for (const [es, kart] of yayinKartlari) {
		if (istenen.includes(es)) continue;
		kart.kok.remove();
		yayinKartlari.delete(es);
	}
	for (const es of istenen) {
		if (!yayinKartlari.has(es)) {
			const kart = es ? yayinKarti(es) : benimYayinKartim();
			yayinKartlari.set(es, kart);
			if (es) $('yayinlar').append(kart.kok);
			else $('yayinlar').prepend(kart.kok);
		}
		yayinKartlari.get(es).ciz();
	}
	$('yayinlar').hidden = !istenen.length;
	esler.forEach(olcerleriUydur);
}
// Ses duyuldukça kart ışır, çubuğu seviyesini gösterir.
function kartSesi(es, caliyor, seviye) {
	const kart = yayinKartlari.get(es);
	if (!kart) return;
	kart.kok.classList.toggle('ses-var', caliyor);
	kart.cubuk.firstChild.style.width = seviye * 100 + '%';
}

const canliYazisi = () => el('span', 'canli', 'CANLI');
function seviyeCubugu(baslik) {
	const cubuk = el('div', 'cubuk', el('div'));
	cubuk.title = baslik;
	return cubuk;
}
function videoYap() {
	const video = el('video');
	video.autoplay = video.muted = video.playsInline = true; // paylaşımın sesi ayrı kanaldan gelir
	return video;
}
function videoyaBagla(video, iz) {
	if ((video.srcObject?.getVideoTracks()[0] || null) !== iz) video.srcObject = iz && new MediaStream([iz]);
	if (iz && video.paused) video.play().catch(() => {});
}
function tamEkran(kap, video) {
	if (document.fullscreenElement) document.exitFullscreen();
	else if (kap.requestFullscreen) kap.requestFullscreen().catch(() => {});
	else video.webkitEnterFullscreen?.(); // iPhone
}

// Kanaldaki birininki. Görüntüyü kapatınca sana gönderilmez; sesin seviyesi ve susturması yalnızca sende.
function yayinKarti(es) {
	const adi = el('b');
	const aciklama = el('span', 'yayin-metin kesik');
	const video = videoYap();
	const bekleniyor = el('div', 'yayin-bekle', 'Görüntü bekleniyor…');
	const sahne = el('div', 'yayin-sahne', video, bekleniyor);
	const buyut = () => tamEkran(sahne, video);
	sahne.ondblclick = buyut;
	const tam = dugme('ikon-dugme', ikon('tam-ekran'), buyut, 'Tam ekran');
	const izle = dugme('dugme ikincil', null, () => izlemeAyarla(es, !es.izliyorum));
	const cubuk = seviyeCubugu('Paylaşılan sesin seviyesi');
	const [sus, seviye] = sesDenetimleri(es, es.yayin, () => `${es.ad} paylaşımının`);
	const sesSatiri = el('div', 'yayin-ses', sus, cubuk, seviye);
	const kok = el('div', 'yayin-kart', el('div', 'yayin-ust', canliYazisi(), adi, aciklama, tam, izle), sahne, sesSatiri);
	const ciz = () => {
		adi.textContent = kok.dataset.ad = es.ad;
		const { goruntu, ses } = sesDurumlari.get(es.ad).yayin;
		const { iz } = es.goruntu;
		const izleniyor = goruntu && es.izliyorum;
		aciklama.textContent = goruntu ? ' ekranını paylaşıyor' : ' ekransız paylaşıyor · yalnızca ses';
		sahne.hidden = tam.hidden = !izleniyor;
		videoyaBagla(video, izleniyor ? iz : null);
		bekleniyor.hidden = iz?.readyState === 'live' && !iz.muted;
		izle.hidden = !goruntu;
		izle.textContent = es.izliyorum ? 'Görüntüyü kapat' : 'Görüntüyü aç';
		izle.title = es.izliyorum ? 'Görüntü sana gönderilmesin (ses sürer, bant genişliği harcanmaz)' : 'Ekranı izle';
		sesSatiri.hidden = !ses;
		es.yayin.ciz();
		kok.classList.toggle('susturuldu', es.yayin.susturuldu);
	};
	return { kok, cubuk, ciz };
}

function benimYayinKartim() {
	const metin = el('span', 'yayin-metin kesik');
	const sesEkle = dugme('dugme ikincil', 'Ses ekle', aygittanPaylas, 'Bilgisayarın sesini de paylaş (ses aygıtından)');
	const gizle = dugme('dugme ikincil', null, () => ekransizAyarla(!yayin.ekransiz));
	const durdur = dugme('dugme tehlike', 'Durdur', yayinDurdur, 'Paylaşımı durdur');
	const video = videoYap();
	const cubuk = seviyeCubugu('Paylaştığın sesin seviyesi');
	const sesSatiri = el('div', 'yayin-ses', ikon('hoparlor'), cubuk);
	const kok = el('div', 'yayin-kart ben', el('div', 'yayin-ust', canliYazisi(), metin, sesEkle, gizle, durdur), video, sesSatiri);
	const ciz = () => {
		const kisi = esSayisi();
		const izleyen = [...esler.values()].filter((es) => !es.bekleniyor && es.izliyor).length;
		const kime = !kisi ? 'kanalda yalnızsın' : !yayin.ekransiz && `${izleyen}/${kisi} kişi izliyor`;
		metin.textContent = [yayin.ekransiz ? 'Ekransız paylaşıyorsun · yalnızca ses gidiyor' : 'Ekranını paylaşıyorsun', kime].filter(Boolean).join(' · ');
		metin.title = yayin.aygit ? 'Ses: ' + yayin.aygit.ad : '';
		sesEkle.hidden = !!yayin.hamSes || ekranSesiVar();
		gizle.hidden = !yayin.hamSes;
		gizle.textContent = yayin.ekransiz ? 'Ekranı göster' : 'Ekranı gizle';
		gizle.title = !yayin.ekransiz ? 'Ekran gönderilmesin, yalnızca ses gitsin' : yayin.goruntu ? 'Ekran da gönderilsin (yeniden seçmeden)' : 'Ekranı da paylaş (seçim penceresi açılır)';
		video.hidden = yayin.ekransiz;
		videoyaBagla(video, yayin.ekransiz ? null : yayin.goruntu);
		sesSatiri.hidden = !yayin.hamSes;
	};
	return { kok, cubuk, ciz };
}

// ---------------------------------------------------------------- paylaşım menüsü

function yayinMenusuCiz() {
	const menu = $('yayin-menu');
	$('yayin-ac').hidden = !yayinVar() && !ekranPaylasilabilir();
	$('yayin-ac').classList.toggle('secili', yayinVar());
	if (menu.hidden) return;
	const sesli = ekranSesiVar();
	const ogeler = !yayinVar()
		? [
				['ekran', 'Ekranını paylaş', sesli ? 'Ekran, pencere ya da sekme; istersen sesiyle' : 'Ekran ya da pencere; sesi sonra eklersin', () => yayinBaslat(false)],
				['hoparlor', 'Ekransız paylaş', sesli ? 'Yalnızca ses: sekmenin ya da bilgisayarın sesi' : 'Yalnızca ses: bilgisayarın sesi (ses aygıtından)', () => yayinBaslat(true)],
			]
		: [
				!yayin.hamSes && !sesli && ['hoparlor', 'Ses ekle', 'Bilgisayarın sesi (ses aygıtından)', aygittanPaylas],
				yayin.hamSes && yayin.ekransiz && ['ekran', 'Ekranı göster', yayin.goruntu ? 'Aynı paylaşım, yeniden seçmeden' : 'Ekranı da paylaş (seçim penceresi açılır)', () => ekransizAyarla(false)],
				yayin.hamSes && !yayin.ekransiz && ['ekran-kapali', 'Ekranı gizle', 'Yalnızca ses gitsin', () => ekransizAyarla(true)],
				['dur', 'Paylaşımı durdur', null, yayinDurdur],
			];
	const not = sesli
		? 'Ses için seçim penceresinde sesi paylaşma seçeneğini aç: sekmenin sesi her bilgisayarda gider, tüm bilgisayarın sesi Windows ve Mac\'te "Tüm ekran" seçilince.'
		: 'Bu tarayıcı ekranla birlikte ses paylaşamaz; ses bir ses aygıtından alınır: tarayıcının çaldığı hoparlörün "Monitor of …" aygıtı kendiliğinden seçilir (bulunamazsa sorulur).';
	menu.replaceChildren(
		...ogeler.filter(Boolean).map(([simge, baslik, aciklama, is]) => {
			const oge = dugme(null, ikon(simge), () => {
				yayinMenuKapat();
				is();
			});
			oge.append(el('span', 'bilgi', el('b', null, baslik), aciklama && el('small', null, aciklama)));
			oge.setAttribute('role', 'menuitem');
			return oge;
		}),
		el('p', null, not + ' Hoparlörden dinliyorsan kulaklık kullan (mikrofonun sesi geri alır).'),
	);
}
function yayinMenuKapat() {
	$('yayin-menu').hidden = true;
	$('yayin-ac').setAttribute('aria-expanded', false);
}
$('yayin-ac').addEventListener('click', () => {
	const menu = $('yayin-menu');
	if (!menu.hidden) return yayinMenuKapat();
	menu.hidden = false;
	$('yayin-ac').setAttribute('aria-expanded', true);
	yayinMenusuCiz();
	// Ses kartı taşanı kırpar: menü ekrana göre konumlanır; altta yer yoksa düğmenin üstüne açılır.
	const { right, top, bottom } = $('yayin-ac').getBoundingClientRect();
	const altta = bottom + 6 + menu.offsetHeight <= innerHeight - 8;
	menu.style.left = Math.max(8, right - menu.offsetWidth) + 'px';
	menu.style.top = (altta ? bottom + 6 : Math.max(8, top - 6 - menu.offsetHeight)) + 'px';
});
document.addEventListener('click', (e) => {
	if (!e.target.closest('#yayin-ac, #yayin-menu')) yayinMenuKapat();
});
