package main

// WebSocket protokolü (/rtc?grup=<kimlik>, JSON). Bir bağlantı tek bir gruba açılır; aşağıda "herkes" o
// gruptakilerdir. Grupların listesi giriş istemez: GET /gruplar → {gruplar:[{id, ad, cevrimici}]}.
//
// Her çiftte WebRTC teklifini adı alfabetik olarak büyük olan yapar (çakışma olmaz). Adlar grup içinde benzersiz. Ad
// değişikliği bu yönü çevirirse o çift, bağlantısını yeni yönle baştan kurar.
//
// İstemci -> sunucu:
//
//	{type:'giris', ad, id, anahtar, ses}       anahtar geçerliyse doğrudan girer, yoksa kapıyı çalar; vazgeçen
//	                                           bağlantıyı kapatır. id: istemcinin sekmesi. ses: yeniden
//	                                           bağlanırken sürdürülecek sesli kanal (askıdaki yer korunur)
//	{type:'giris-karari', id, kabul}           kapıdaki kabul/red edilir (kabulde anahtar üretilir)
//	{type:'ad-degistir', ad}                   kendi adını değiştirir (anahtarı aynı kalır)
//	{type:'at', ad}                            kişiyi beyaz listeden atar (anahtarı iptal, bağlantısı düşer)
//	{type:'kisi-limiti', deger}                beyaz liste sınırı (2–50)
//	{type:'sunucu-bilgi'}
//	{type:'kanal-ekle', tur, ad} / {type:'kanal-sil', kanal}   tur: 'yazi' | 'ses'
//	{type:'sohbet-temizle', kanal, gun}        kanal '': hepsi. gun 0: bütün mesajlar, 1: bir günden eskiler
//
//	{type:'yazi', kanal, metin}                kişi başı 10 saniyede 12
//	{type:'gecmis', kanal, once}               son 50 mesaj; once verilirse ondan eskiler
//	{type:'yaziyor', kanal}
//
//	{type:'ses-gir', kanal, devam, sessiz, sagir, yayin} / {type:'ses-cik'}
//	                                           devam: yeniden bağlandı, eş bağlantıları ayakta
//	{type:'sessiz', sessiz, sagir}             mikrofonu kapalı / sağırlaştırılmış mı
//	{type:'yayin', yayin}                      ekran paylaşımı: null ya da {goruntu, ses}; goruntu:false =
//	                                           ekransız (yalnızca ses). Akışlar P2P gider
//	{type:'sdp', to, sdp, oturum} / {type:'ice', to, ice, oturum}
//	                                           WebRTC tanışması, aynı sesli kanaldaki kişiye. oturum: eş
//	                                           bağlantısının kimliği (eskisine ait yanıt/aday ayıklanır)
//	{type:'yenile', to, oturum, tam, teklif}   yanıtlayandan teklif edene: bağlantımız bozuk, ICE'yi yenile
//	                                           (tam: baştan kur; teklif: yalnızca yeni teklif ver)
//	{type:'izle', to, izle, oturum}            paylaşılan ekranı izle / kapat (kapatana görüntü gönderilmez);
//	                                           değişince ve kanalda her (yeniden) görüşünce. oturum: bağlantımız
//	                                           (onunki başkaysa teklif eden baştan kurar)
//
//	{type:'dosya-paylas', kanal, id, ad, boyut, tur}
//	                                           sohbete kaydı yazılır, dosya gönderende kalır. id: 24 hex
//	{type:'dosya-sun', idler}                  bu bağlantının şu an sunduğu dosyalar (kendi paylaştıkları)
//	{type:'dosya-sinyal', to, veri}            dosya aktarımının WebRTC tanışması; veri sunucuda yorumlanmaz
//
//	{type:'ice-iste'}                          taze STUN/TURN şifresi
//	{type:'tani', veri}                        ses teşhisi (yalnızca tani.log'a yazılır)
//	{type:'ping'}
//
// Sunucu -> istemci:
//
//	{type:'hazir', ad, grup:{id, ad}, anahtar, surum, kanallar, kimler, beyazListeAdlari, maxKullanici, max,
//	 sunulanDosyalar, ice, turnNesli, girisAralikMs}
//	                                           girdin. surum değişmişse sayfa kendini yeniler; turnNesli
//	                                           değişmişse TURN yeniden başlamıştır (üzerinden akan bağlantılar
//	                                           yenilenir)
//	{type:'bekleniyor', anahtarGecersiz}       kapıyı çaldın; karar bekleniyor
//	{type:'giris-red', message, kod, bekle?}   kod: grup-yok, fren (bekle: ms), anahtar, ad, ad-uygunsuz,
//	                                           ad-kullaniliyor, dolu, reddedildi, cok-istek, zaman-asimi,
//	                                           yeni-istek
//	{type:'atildi', message} / {type:'oturum-devralindi', message}   bağlantı biter
//	{type:'giris-istegi', id, ad, kayitli} / {type:'istek-kapandi', id, kabul, ad}
//	                                           kapıdaki kişi (kayitli: adı zaten beyaz listede; artık değilse
//	                                           istek yinelenir)
//	{type:'ad-degisti', eski, yeni}            herkese (değiştirene de). Eski mesajları da artık yeni adladır
//	{type:'sunucu-bilgi', veritabani, mesaj, dosya, bosAlan, surum}   boyutlar bayt
//	{type:'kanallar', kanallar} / {type:'kimler', kimler, beyazListeAdlari, maxKullanici}
//	                                           bir şey değişince herkese. kimler: çevrimiçilerin adları. Sesli
//	                                           kanalın kisiler'i: {ad, sessiz, sagir, askida?, yayin?}; askida:
//	                                           bağlantısı koptu, dönebilir
//
//	{type:'yazi', kanal, mesaj}                mesaj: {id, ad, metin, zaman, dosya?:{id, ad, boyut, tur}}
//	{type:'gecmis', kanal, once, mesajlar, ilk}
//	                                           ilk: kanalda duran en eski mesajın id'si (0: boş); ondan eskiler
//	                                           silinmiştir
//	{type:'yaziyor', kanal, ad}
//	{type:'sohbet-temizlendi', kanal, once, ad, silinen}
//	                                           zamanı once'den (ms; 0: hepsi) eski mesajlar silindi. ad: silen
//	                                           ('': süresi doldu)
//
//	{type:'ses-girdi', kanal, kisiler, ice, devam} / {type:'ses-kisi-girdi', kanal, ad, devam} /
//	{type:'ses-kisi-cikti', kanal, ad}
//	{type:'sdp', from, sdp, oturum} / {type:'ice', from, ice, oturum} / {type:'yenile', from, oturum, tam, teklif} /
//	{type:'izle', from, izle, oturum}
//
//	{type:'dosya-durum', sunulan}              çevrimiçi biri tarafından sunulan dosyalar
//	{type:'dosya-sun', idler, red}             geçerli sayılanlar ve sayılmayanlar (mesajı silinmiş)
//	{type:'dosya-sinyal', from, veri}          hedef çevrimiçi değilse from: hedef, veri.tur: 'ulasilamadi'
//
//	{type:'ice-sunuculari', ice}
//	{type:'hata', message, kod?, id?}          kod: ses-dolu, ses-kanal-yok, yazi-red (sıradaki ilk 'yazi'
//	                                           kaydedilmedi), dosya-red (id'li dosya paylaşılmadı)
//	{type:'pong'}

// isleyiciler: istemciden gelen iletiler; sunucunun kilidi altında çalışır (baglanti.isle).
var isleyiciler map[string]func(*baglanti, ileti)

func init() {
	isleyiciler = map[string]func(*baglanti, ileti){
		"giris":        girisYap,
		"giris-karari": girisKarari,
		"ad-degistir":  adDegistir,
		"at":           kisiAt,
		"kisi-limiti":  kisiLimitiAyarla,

		"kanal-ekle":     kanalEkle,
		"kanal-sil":      kanalSil,
		"sunucu-bilgi":   sunucuBilgisi,
		"sohbet-temizle": sohbetTemizle,

		"yazi":    yaziGonder,
		"gecmis":  gecmisGonder,
		"yaziyor": yaziyor,

		"ses-gir": sesGir,
		"ses-cik": sesCik,
		"sessiz":  sessizlik,
		"yayin":   yayinDurumu,
		"sdp":     eseIlet,
		"ice":     eseIlet,
		"yenile":  eseIlet,
		"izle":    eseIlet,

		"dosya-paylas": dosyaPaylas,
		"dosya-sun":    dosyaSun,
		"dosya-sinyal": dosyaSinyal,

		"ice-iste": iceIste,
		"tani":     taniKaydet,
		"ping":     func(b *baglanti, _ ileti) { b.gonder(o{"type": "pong"}) },
	}
}
