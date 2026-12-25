package main

// WebSocket protokolü (/rtc?grup=<kimlik>, JSON). Bir bağlantı tek bir gruba açılır; aşağıda "herkes"
// o gruptakilerdir. Grupların listesi giriş istemez: GET /gruplar → {gruplar:[{id, ad, cevrimici, davet}]}
// (davet: davet koduyla girilebilir).
//
// İstemci -> sunucu:
//
//	{type:'giris', ad, id, anahtar, davet, ses}
//	                                           anahtar geçerliyse doğrudan girer; davet kodu geçerliyse
//	                                           beyaz listeye alınıp girer; yoksa kapıyı çalar (bekleniyor).
//	                                           id: istemcinin sekmesi. ses: yeniden bağlanırken sürdürülecek
//	                                           sesli kanal (askıdaki yer korunur)
//	{type:'giris-karari', id, kabul}           içerideki biri isteği kabul/red eder (kabulde anahtar üretilir)
//	{type:'giris-iptal'}                       kapıyı çalan isteğini geri çeker
//	{type:'at', ad}                            kişiyi beyaz listeden atar (anahtarı iptal, bağlantısı düşer)
//	{type:'beyaz-liste'}                       beyaz listeyi ister
//	{type:'kisi-limiti', deger}                beyaz liste sınırı (2–50; veritabanına yazılır)
//	{type:'yazi', kanal, metin}                yazılı kanala mesaj (kişi başı 10 sn'de 12)
//	{type:'gecmis', kanal, once}               son 50 mesaj; once verilirse ondan eskiler
//	{type:'yaziyor', kanal}                    "yazıyor" göstergesi
//	{type:'ses-gir', kanal, devam, sessiz, sagir, yayin} / {type:'ses-cik'}
//	                                           sesli kanala gir/çık (devam: eş bağlantıları ayakta;
//	                                           yayin: süren ekran paylaşımı, yeniden bağlanınca)
//	{type:'kanal-ekle', tur, ad} / {type:'kanal-sil', kanal}   tur: 'yazi' | 'ses'
//	{type:'sdp', to, sdp, oturum} / {type:'ice', to, ice, oturum}
//	                                           WebRTC (aynı sesli kanaldaki kişiye). oturum: eş
//	                                           bağlantısının kimliği (eskisine ait yanıt/aday ayıklanır)
//	{type:'yenile', to, oturum, tam, teklif}   yanıtlayan: "bağlantımız bozuk" → teklif eden ICE'yi
//	                                           yeniler ya da baştan kurar (tam: baştan kur; alıcı
//	                                           tamponunda birikme). teklif: "ses kalitemi değiştirdim"
//	                                           → teklif eden yalnızca yeni teklif verir (Firefox'ta
//	                                           Opus hedefi ancak yeniden anlaşmada uygulanır)
//	{type:'sessiz', sessiz, sagir}             mikrofon kapalı / sağırlaştırılmış mı
//	{type:'yayin', yayin}                      ekran paylaşımı: null (yok) ya da {goruntu, ses}.
//	                                           goruntu:false = ekransız (yalnızca ses gider: bilgisayarın
//	                                           ya da sekmenin sesi). Akışlar P2P gider.
//	{type:'izle', to, izle}                    paylaşılan ekranı izle / kapat (aynı sesli kanaldaki
//	                                           yayıncıya; kapatana görüntü gönderilmez, ses gider)
//	{type:'olcum', esler:{ad:{alinan, kayip, ping}}}
//	                                           sesli kanaldaki her kişiden, ikisi de kanaldayken alınan ve
//	                                           kaybolan toplam paket, ortalama ping (ms; yoksa null)
//	{type:'olcumler'}                          kanaldaki bütün çiftlerin ölçümü (debug paneli)
//	{type:'dosya-paylas', kanal, id, ad, boyut, tur}
//	                                           P2P dosya: sohbete kaydı yazılır, dosya gönderende kalır.
//	                                           id: istemcinin ürettiği 24 hex
//	{type:'dosya-sun', idler}                  bu bağlantının şu an sunduğu dosyalar (yeniden bağlanınca);
//	                                           yalnızca kendi paylaştıkları geçerli sayılır
//	{type:'dosya-sinyal', to, veri}            P2P dosya aktarımı için WebRTC tanışması (herhangi bir
//	                                           çevrimiçi kişiye; veri sunucuda yorumlanmaz)
//	{type:'sunucu-bilgi'}                      grubun veritabanı boyutu, mesaj/dosya sayısı
//	{type:'sohbet-temizle', kanal, gun}        mesajları sil ('' = tüm kanallar; gun: 0 = hepsi, 1 = bir
//	                                           günden eskiler). Beyaz liste, kanallar, ayarlar kalır
//	{type:'ice-iste'}                          taze STUN/TURN şifresi (ice-sunuculari döner)
//	{type:'tani', veri}                        ses teşhisi (yalnızca tani.log'a yazılır; TANI=0 kapatır)
//	{type:'ping'}                              canlılık yoklaması (pong döner)
//
// Sunucu -> istemci:
//
//	{type:'hazir', ad, grup:{id, ad}, anahtar, surum, kanallar, kimler, beyazListeAdlari, maxKullanici, max,
//	 sunulanDosyalar, ice, turnNesli, girisAralikMs, girisKova}
//	                                           giriş kabul edildi. surum değişirse sayfa kendini yeniler;
//	                                           turnNesli değişirse TURN yeniden başlamıştır (TURN üzerinden
//	                                           akan bağlantılar yenilenir)
//	{type:'bekleniyor', ad, anahtarGecersiz}   kapıyı çaldın, karar bekleniyor
//	{type:'giris-red', message, kod, bekle?}   kod: grup-yok, fren (bekle: ms), anahtar, ad, davet (davet
//	                                           kodu gerekli ya da yanlış), ad-kullaniliyor, dolu, kimse-yok,
//	                                           reddedildi, cok-istek, zaman-asimi, yeni-istek (aynı adla
//	                                           sonradan gelen istek bunun yerine geçti)
//	{type:'giris-istegi', id, ad, kayitli} / {type:'istek-kapandi', id, kabul, ad}
//	                                           içeridekilere onay isteği ve sonucu (kayitli: ad zaten
//	                                           beyaz listede)
//	{type:'atildi', message}                   beyaz listeden atıldın
//	{type:'oturum-devralindi', message}        aynı kişi başka yerden girdi (bu bağlantı durur)
//	{type:'beyaz-liste', kisiler, maxKullanici}
//	{type:'kanallar', kanallar} / {type:'kimler', kimler, beyazListeAdlari, maxKullanici}
//	                                           (kanallar'da bağlantısı kopan kişi askida:true, ekran
//	                                           paylaşan yayin:{goruntu, ses} ile görünür)
//	{type:'yazi', kanal, mesaj} / {type:'gecmis', kanal, once, mesajlar, bitti, ilk}
//	                                           mesaj.dosya: {id, ad, boyut, tur}; dosya paylaşanın
//	                                           cihazında (P2P). once: istekteki. ilk: kanalda duran en
//	                                           eski mesajın id'si (0: boş). Ondan eskiler silinmiştir;
//	                                           bağlantı kopukken yapılan temizlik böyle anlaşılır
//	{type:'yaziyor', kanal, ad} / {type:'sessiz', ad, sessiz, sagir}
//	{type:'ses-girdi', kanal, kisiler, ice, devam} / {type:'ses-kisi-girdi', kanal, ad, devam} /
//	{type:'ses-kisi-cikti', kanal, ad} / {type:'ses-kapatildi', kanal}
//	{type:'sdp', from, sdp, oturum} / {type:'ice', from, ice, oturum} / {type:'yenile', from, oturum, tam, teklif}
//	{type:'izle', from, izle}
//	{type:'olcumler', kanal, ciftler:[{a, b, ab:{alinan, kayip}, ba:{alinan, kayip}, ping}]}
//	                                           ab: a'dan b'ye giden paketler, b'nin saydığı (null: henüz
//	                                           bildirmedi). ping: iki tarafın ortalaması, ms (null: yok)
//	{type:'dosya-durum', sunulan}              şu an çevrimiçi biri tarafından sunulan dosya id'leri
//	{type:'dosya-sun', idler, red}             dosya-sun yanıtı: geçerli sayılanlar ve sayılmayanlar
//	                                           (mesajı silinmiş ya da başkasının: istemci bırakır)
//	{type:'dosya-sinyal', from, veri}          (hedef çevrimiçi değilse from: hedef, veri.tur:'ulasilamadi')
//	{type:'sunucu-bilgi', veritabani, mesaj, dosya, bosAlan, surum}   boyutlar bayt
//	{type:'sohbet-temizlendi', kanal, once, ad, silinen}
//	                                           zamanı once'den (ms; 0: hepsi) eski mesajlar silindi; açık
//	                                           sayfalar da kaldırır. ad: silen ('' = sunucu, süresi doldu)
//	{type:'ice-sunuculari', ice}
//	{type:'hata', message, kod?, id?}          kod: ses-dolu, ses-kanal-yok, giris-gerekli, yazi-red
//	                                           (sıradaki ilk 'yazi' kaydedilmedi), dosya-red (id'li
//	                                           dosya paylaşılmadı)
//	{type:'pong'}
//
// Her çiftte teklifi adı alfabetik olarak büyük olan yapar (çakışma olmaz). Adlar grup içinde benzersiz.

// isleyiciler: istemciden gelen iletiler; sunucunun kilidi altında çalışır.
var isleyiciler map[string]func(*baglanti, ileti)

func init() {
	isleyiciler = map[string]func(*baglanti, ileti){
		"giris":          girisYap,
		"giris-iptal":    girisIptal,
		"giris-karari":   girisKarari,
		"at":             kisiAt,
		"beyaz-liste":    beyazListe,
		"kisi-limiti":    kisiLimitiAyarla,
		"yazi":           yaziGonder,
		"gecmis":         gecmisGonder,
		"yaziyor":        yaziyor,
		"ses-gir":        sesGir,
		"ses-cik":        sesCik,
		"sessiz":         sessizlik,
		"yayin":          yayinDurumu,
		"sdp":            eseIlet,
		"ice":            eseIlet,
		"yenile":         eseIlet,
		"izle":           eseIlet,
		"olcum":          olcumBildir,
		"olcumler":       olcumler,
		"kanal-ekle":     kanalEkle,
		"kanal-sil":      kanalSil,
		"dosya-paylas":   dosyaPaylas,
		"dosya-sun":      dosyaSun,
		"dosya-sinyal":   dosyaSinyal,
		"sunucu-bilgi":   sunucuBilgisi,
		"sohbet-temizle": sohbetTemizle,
		"ice-iste":       iceIste,
		"tani":           taniKaydet,
		"ping":           func(b *baglanti, _ ileti) { b.gonder(o{"type": "pong"}) },
	}
}
