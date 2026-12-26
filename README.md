# Diszort

Arkadaş grupları için tarayıcıdan (ya da [terminalden](#terminal-istemcisi-cli)) girilen, Discord benzeri küçük bir
sohbet sunucusu. Bir sunucuda birden çok grup olur; her birine yalnızca içindekilerin onayıyla girilir. Yazılı
mesajlar yalnızca sunucuda, bir hafta durur; sesli kanallarda ses ve ekran paylaşımı (ekranlı ya da ekransız,
yalnızca ses) kişiler arasında doğrudan (P2P) akar, doğrudan bağlanamayanlar için sunucudaki TURN aktarır.
Dosyalar da sunucuya yüklenmez, paylaşandan doğrudan alınır. Sunucu tek bir dosyadır: kurulmaz,
[indirilip çalıştırılır](#sunucu).

## Özellikler

- **Gruplar:** sunucudaki `gruplar` klasörünün içindeki her klasör bir gruptur; kanalları, mesajları ve beyaz
  listesi kendisine aittir. Siteyi açan herkes grupların listesini görür, gireceğini seçip adını yazar. İçeriden
  kimse grup açamaz, adını değiştiremez, silemez: bunlar yalnızca [sunucudaki klasörle](#gruplar) olur.
- **Beyaz liste:** her grubun kendisinin. Yeni gelen adını yazar; içeridekilerden biri ya da sunucuyu çalıştıran
  ([kendi terminalinden](#sunucu)) kabul ederse cihazına o grup için kişisel bir anahtar kaydedilir ve sonraki
  girişlerde soru sorulmaz. İçeridekiler birbirini atabilir.
- **Yazılı kanallar:** mesajlar yalnızca sunucuda durur (girenlerin cihazına kaydedilmez), bir haftadan eskiler
  kendiliğinden silinir; bahsetme, tıklanabilir bağlantılar, resim büyüteci.
- **P2P dosya paylaşımı, boyut sınırı yok:** dosya sunucuya yüklenmez; sohbete yalnızca adı ve boyutu
  düşer, isteyen doğrudan paylaşanın tarayıcısından alır. Paylaşan sayfayı açık tuttukça indirilebilir
  (sayfayı yenilerse "Yeniden paylaş" ile aynı dosyayı yeniden sunar). Kopan aktarım kaldığı yerden
  sürer; büyük dosyalar belleğe değil doğrudan diske yazılır. Küçük resimler sohbette önizlenir.
- **Sesli kanallar:** kanal başına 10 kişiye kadar, yüksek kaliteli Opus (~96 kbps), konuşma göstergesi,
  kişi başı ses seviyesi, susturma ve sağırlaştırma, mikrofon/hoparlör seçimi.
- **Mikrofonun yolu: RNNoise ve konuşma eşiği.** Mikrofon her zaman RNNoise'dan geçer (Xiph/Mozilla'nın
  yapay sinir ağıyla gürültü bastırıcısı, Jitsi'nin WebAssembly derlemesi: `web/rnnoise.wasm`, lisanslar
  `web/rnnoise.LICENSE.txt`; `web/gurultu.js`, AudioWorklet). Hep açık, kapatılamaz; ses ayarları
  kullanıldığını ve o anki sonucunu (konuşma olasılığı, bastırılan gürültü) yazar. Tarayıcının kendi
  gürültü bastırması bu yüzden kapalı istenir (iki kez bastırmak sesi bozar); RNNoise kurulamazsa
  (AudioWorklet/WebAssembly yok, dosya gelmedi) tarayıcınınki açılır. Ölçüm (yalnız gürültü, 6 sn):
  fan uğultusu −40…−50 dB, 4 kHz altı tıslama −58 dB, 50 Hz vızıltı −12 dB, geniş bantlı tıslama
  −10…−13 dB, tam bant beyaz gürültü yalnızca ~−2 dB (RNNoise'un zayıf yeri); konuşmaya dokunmuyor.
  Gerçek Chromium ve Firefox'ta fanlı konuşmada: konuşma −28 dBFS'te aynen, aralardaki fan −49'dan
  −68 dBFS'e. İşlemci: tek çekirdeğin ~%2'si; gecikme 10 ms. RNNoise 48 kHz için eğitildi; ses bağlamı
  44,1 kHz'de çalışan sistemlerde de çalışıyor, bastırması biraz daha az. Ardından mikrofon seviyesi ve
  **konuşma eşiği** (Discord'daki giriş hassasiyeti; %0 kapalı, varsayılan %10 = −55 dBFS, ayarlardaki
  seviye çubuğuyla aynı ölçek, çubukta çizgi olarak görünür): ses eşiğin altındayken gönderilmez; eşiği
  geçince hemen açılır, altında 300 ms kalınca kapanır (kelime sonları kesilmez). Konuşurken de
  değiştirilebilir. Otomatik kazanç (AGC) yok (hep kapalı istenir). **Yankı engelleme** aç/kapa,
  varsayılan kapalı (çıkış aygıtından bağımsız): hoparlörle konuşan açar, yoksa kanaldakiler kendi
  seslerini geri duyar. RNNoise yankıyı silmez: yankı da konuşma. Bilgisayar sesi (paylaşım) bu yoldan
  geçmez.
- **Susturunca mikrofon tamamen kapanır** (her cihazda; sağırlaştırınca da): tarayıcının kayıt
  göstergesi söner. Telefonda açık mikrofon telefonu görüşme kipinde tutar (Bluetooth kulaklık tek
  kanallı, boğuk görüşme sesine geçer; çalan ses telefonun görüşme işlemlerinden geçer): susturulmuş
  dinleyende paylaşılan müzik tam kalitede çalar. Açınca mikrofon bir anda yeniden alınır.
- **Telefonda:** sesli kanaldayken ekran kendiliğinden kapanmaz. Android'de sayfa arka planda ve ekran
  kilitliyken de çalışır: sesli kanaldayken döngüde sessiz bir ses çalınır, tarayıcı bildirimde bir
  oynatıcı gösterir (Android, oynatmayan ya da kayıt yapmayan uygulamayı arka planda dondurur).
  Bildirimdeki duraklat bir şey yapmaz; başka bir uygulama sesi alırsa (müzik, arama) o sesin üstüne
  çıkılmaz. Paket gelip ses çalınmıyorsa (arka plandan dönünce görülen) ses kendiliğinden yeniden bağlanır.
  Kulaklıkla konuşurken çalan ses görüşme kalitesine düşmez: Chrome (Samsung Internet vb. de) Android'de
  yankı engellemeli bir mikrofon açılınca telefonu görüşme kipine alır, Bluetooth kulaklık tek kanallı
  görüşme profiline geçer; yankı engellemesi kapalı mikrofonda almaz (Chromium kaynağı). Kulaklık
  takılıyken yankı engelleme (açılmışsa da) kapalı istenir (kulaklıkta yankı olmaz); Bluetooth kulaklıkta ses
  telefonun kendi mikrofonundan alınır (kulaklığın mikrofonu onu yine görüşme profiline geçirirdi),
  telefon konuşana yakın olmalı. Konuşurken kulaklık takılıp çıkarılırsa (Bluetooth bağlanıp
  koparsa) mikrofon yeni duruma göre yeniden açılır (kulaklık çıkınca ses hoparlörden çalar: yankı
  engelleme ayardaki gibi, varsayılan kapalı). Ses ayarlarında mikrofon seçildiyse ona dokunulmaz. Klasik Bluetooth kulaklık
  zaten aynı anda hem stereo müzik çalıp hem mikrofonunu kullanamaz (her uygulamada mikrofon devreye
  girince görüşme sesine düşer); telefonun mikrofonunu kullanmak bunun bilinen çözümüdür. Görüşme
  kipinde Android başka uygulamalarınki de dahil bütün sesleri görüşme yoluna verir, A2DP'yi hiç
  kullanmaz (Android ses politikası: frameworks/av, enginedefault/src/Engine.cpp). Bu yol konuşma
  için yapılmıştır (tek kanal, 8 kHz'e kadar): konuşmada bozulma pek fark edilmez, müzikte barizdir.
  Ses bağlamının gecikmesi de bunu gösterir: A2DP'de ~250 ms, görüşme kipinde ~100 ms.
- **Kayıplara karşı yedek (RED):** ses paketi (konuşma da paylaşılan ses de) bir öncekinin kopyasını da
  taşır; tek tük kaybolan paket bir sonrakinden yerine konur. Ses ayarlarında kalite seçiminin yanındaki
  RED kutusuyla mikrofon ve paylaşım için ayrı ayrı açılıp kapanır (varsayılan açık); her gönderen kendi
  sesine karar verir (tarayıcı RED'i karşının açıklamasında Opus'tan önce geliyorsa kullanır: sayfa
  karşının açıklamasını uygularken sırayı kendi seçimine göre dizer). Alıcının uydurmak zorunda kaldığı
  ses %10 rastgele kayıpta konuşmada ~%6'dan ~%0,4-1'e, müzikte ~%6'dan ~%0,3-0,8'e iner; bedeli bit
  hızının iki katı. Kayıplar art arda gelince (ortalama 3 paketlik patlamalar, gerçek ağa daha yakın)
  kazanç az: konuşmada %27-54, müzikte %5-27 (test/kayip.js), çünkü tarayıcının RED'i yalnızca bir
  önceki çerçeveyi taşır (libwebrtc kRedNumberOfRedundantEncodings = 1; daha derini ya da aralıklısı
  tarayıcının deneme bayrağı ister, sayfa değiştiremez). RED'i bilmeyen tarayıcıyla (Firefox: ne
  gönderir ne alır; kutu kapalı görünür) o bağlantı iki yönde de düz Opus'tur.
- **Ekran paylaşımı ve birlikte dinleme** (ses kartındaki paylaş düğmesi):
  - *Bilgisayar sesi işlenmez:* tarayıcının yankı engellemesi, gürültü bastırması ve otomatik kazancı
    kapalı istenir; RNNoise ve konuşma eşiği uygulanmaz. Tek işlem, bilgisayarın sesine karışan
    kanaldakilerin konuşmasının (sayfanın kendi çaldığı) çıkarılmasıdır: o olmasa herkes kendi sesini
    geri duyardı; kimse konuşmuyorken ses olduğu gibi gider, müzik değişmez (gerçek Chromium denemesi).
    Hep stereo. Gönderilen veri kanal sayısıyla değil bit hızıyla (kbps) belirlenir: iki kanal aynıysa
    (mono içerik) Opus kanalların farkına neredeyse bit harcamaz, değişken bit hızında daha az da gönderir
    (ölçüm, gerçek müzik, libopus: 160 ayarında gerçek stereo 182, aynı kanallı stereo 143, mono 173
    kbps; 320 ayarında 344 / 308). Mono seçeneği yok: libwebrtc tek kanalı konuşma kipinde
    (OPUS_APPLICATION_VOIP) kodluyor, bu kip 60-100 Hz altını kesiyor (ölçüm: 20-60 Hz −4 dB); mono veri
    kazandırmadan bası azaltırdı. Mikrofon ise mono: kaynağı tek kanal ve konuşmada o süzgeç işe yarar
    (uğultu, masa darbesi, "p" patlaması).
  - *Kalite* (ses ve paylaşım ayarları). Paylaşılan ses (bilgisayarın sesi; stereo Opus, mikrofon ayrı
    kanalda, tek kanal): 320 / 256 / 192 (varsayılan) / 128 / 96 kbps, yanında RED kutusu. Tarayıcılar
    sesi sıkıştırmadan gönderemez (Firefox'ta Opus'tan başka müzik kodeği yok); kodlayıcıya giden ses
    her tarayıcıda 16 bit. En yükseği 320: Spotify'ın en yüksek kayıplı kalitesi ("Çok yüksek", Ogg Vorbis
    320 kbps; Opus aynı hızda daha verimli). Opus'un kendi sınırı 510 (tek çerçeve en çok 1275 bayt);
    Spotify'ın kayıpsız (FLAC) kalitesinin tarayıcıda karşılığı yok. Yedek aynı pakette gider ve
    tarayıcıda paket 1200 baytı geçemez: gerçek müzikte 192'de sığıyor (%10 rastgele kayıpta uydurulan
    ses %3,1 → %0,4), 256'da çoğu zaman sığmıyor (%3,6 → %1,5), 320'de (çerçeve ~800 bayt) sığmıyor;
    bu yüzden 256 ve 320'de RED kutusu kapalı (üstüne gelince nedenini yazar), seçim saklanır. 192 de
    aslından ayırt edilmez. Yedek yalnızca iki taraf da Chrome tabanlıysa (Chrome, Edge, Samsung
    Internet…) çalışır: Firefox RED'i hiç bilmez (en yenisi 160'ta da yok), o yüzden Firefox'la her
    bağlantı (konuşma da) yedeksizdir. Linux'ta bilgisayarın sesini ancak Firefox paylaşabilir (Chrome
    Linux'ta "Monitor of …" aygıtlarını bilerek gizliyor); Chrome'da sekmenin sesi yedekli gider.
    Ekranın ayarı yok: ekranın kendi çözünürlüğünde, tarayıcıların ekran yakalama sınırı olan 120
    kare/sn'ye kadar yakalanır, bit hızına tavan konmaz; tarayıcı bit hızını, gerekirse çözünürlüğü ve
    kare hızını ağa ve işlemciye göre kendisi ayarlar. Tavan vermemek yetmiyor (Chrome kendi
    varsayılanında, HD'de 2,5 Mbit/s'de kalıyor; ölçüm: tavansız 1,6, 100 Mbit/s tavanla 9,5 Mbit/s):
    pratikte sınırsız bir tavan (100 Mbit/s) verilir. Sunucu üzerinden (TURN) giden bağlantıda en çok 3
    Mbit/s (sunucu aktarım başına ~4 Mbit/s'nin üstünü atar). Firefox kendi sınırlarının üstüne çıkmaz:
    kodlayıcısı 60 kare/sn'yi geçmez (media.navigator.video.max_fr, Firefox'un about:config ayarı),
    ~3,1 megapikselden büyük kareyi küçültür (max_fs: 2048×1536 kadar) ve 1080p'de en çok ~5 Mbit/s
    gönderir (ölçüm: 10 Mbit/s tavanda 5,2; 1920×1200 üstünde 10). Görüntüde ayrıca yedek gerekmez:
    tarayıcılar kayıp paketi yeniden ister (NACK/RTX) ve kayıp görünce düzeltme paketi (ULPFEC) ekler.
    Ses kalitesi ve RED Firefox'ta yalnızca yeniden anlaşmayla değişir: sayfa bunu kendisi yapar
    (yanıtladığı bağlantıda karşıdan yeni teklif ister), konuşma kesilmez.
  - *Ekranını paylaş*: ekran, pencere ya da sekme; istenirse sesiyle. İstemeyen görüntüyü kapatır
    (ona hiç gönderilmez, ses yine gelir).
  - *Ekransız paylaş*: bilgisayarın ya da Spotify/YouTube çalan sekmenin sesini paylaşmak da bir ekran
    paylaşımıdır, yalnızca ekran kimseye gönderilmez: ses kanala stereo ve yüksek kalitede gider.
    Paylaşan ekranı sonradan yeniden seçmeden gösterip gizleyebilir. Firefox ve Safari ekran
    paylaşımında ses vermediği için orada ses bir ses aygıtından alınır: tarayıcının çaldığı hoparlörün
    (ses ayarlarında seçilen ya da sistemin varsayılanı) "Monitor of …" aygıtı sorulmadan seçilir;
    bulunamazsa (Windows'ta "Stereo Karışımı", Mac'te sanal aygıt) sorulur. Kanaldakilerin
    konuşması bu sesten çıkarılır: sayfa ne çaldığını
    bilir, gecikmesini ve seviyesini bulup yakalanan sesten çıkarır (tarayıcının yankı engelleyicisi
    kullanılmaz, müzik eşiksiz ve kesilmeden gider). Paylaşılan aygıt tarayıcının ilk açtığı ses
    girişi olmalı: Firefox sonradan açılan ikinci aygıtı ayrı bir arabellekten geçiriyor (ölçümde
    mikrofon önce açıkken yakalama 0,8-0,9 sn gecikti, dinleyen ~4 sn gecikme ve 1-5 sn'lik boşluklar
    duydu; aygıt önce açılınca 79 ms, sonradan açılan mikrofonla da). Bu yüzden Firefox'ta mikrofon
    açıkken paylaşım başlatılırsa mikrofon bir an (~0,5 sn) bırakılıp geri alınır. Firefox'ta yakalama
    gecikmesi ölçülür (duyulmayacak kadar tiz, kısık bir sesle); 300 ms'yi aşarsa yakalama aynı
    sırayla kendiliğinden yeniden açılır.
  - Paylaşım, kanaldakilerde bir yayın kartı olarak görünür (CANLI): ekranlıysa görüntü, sesliyse ses
    satırı. Herkes paylaşımın sesini kendi için susturur ya da kısar; ses geldikçe kart ışır.
  - İzlemek ve dinlemek her cihazda olur (telefonda görüntüyü kapatıp yalnızca dinlenebilir).
    Paylaşmak tarayıcıya bağlıdır: paylaş düğmesi yalnızca tarayıcı ekran paylaşımı sunuyorsa görünür
    (masaüstü tarayıcılar; iPhone'da yok, Android'de tarayıcıya göre).
- **Bağlantı göstergesi:** yalnızca ses gerçekten bozulunca (alıcının uydurmak zorunda kaldığı ses) uyarır;
  tek kişinin bağlantısı kötüyse yalnızca onun kutusunda görünür.
- **Debug paneli** (sesli kanal kartındaki ölçüm düğmesi; terminalde `debug`): sesli kanalda kaldığın süre
  boyunca kanaldaki her kişi çifti için, iki yönde kaybolan toplam paket, kayıp yüzdesi ve ortalama ping.
  Herkes kendi aldığını sunucuya bildirir, panel hepsininkini gösterir. Sayım kanala her girişte baştan başlar.
- **Sunucu penceresi** (sol üstteki veritabanı simgesi): grubun veritabanının boyutu ve mesaj sayısı;
  *Sohbeti temizle* tüm kanallarda ya da tek kanalda, bir haftayı beklemeden hepsini ya da bir günden
  eskileri siler. Yalnızca yazılı mesajlar silinir; beyaz liste, kanallar ve ayarlar kalır.
- **Kopmalara dayanıklı:** sunucu bağlantısı koparsa ya da telefon siteyi arka plana alırsa ses sürer,
  bağlantı kendiliğinden geri gelir.
- **Gecikme birikmez:** sesi çalan çıkış bir an durursa (telefonda mikrofon açılıp kapanınca Android ses
  kipini değiştirir; çalma ilk başlarken de olabiliyor) gelen ses alıcının tamponunda birikir;
  tarayıcı bunu ancak sesi hızlandırarak eritir (2 sn'lik duruş gerçek müzikte de konuşmada da
  ~10 sn sürdü, ses bu sürede yer yer %45'e kadar hızlı çaldı; bir telefonda paylaşılan müzikte
  1,4-1,6 sn birikme ölçüldü). Tampon hedefinin 350 ms üstünde ~4 sn kalırsa o kişiyle bağlantı
  kendiliğinden yeniden kurulur (yerel ağda ~30 ms'lik bir kesinti).
- Kanallar arayüzden eklenip silinir; masaüstünde ve telefonda çalışır.

## Sunucu

x64 bir Linux makinede tek dosya. Kurulum yok; başka bir program ya da root gerekmez (web sayfası ve STUN/TURN
sunucusu içindedir), boştayken ~25 MB bellek kullanır. Boş bir klasörde:

```sh
curl -fsSLO https://github.com/TahaGemici/diszort/releases/latest/download/diszort-sunucu-linux-x64
chmod +x diszort-sunucu-linux-x64
mkdir -p "gruplar/Arkadaşlar"
./diszort-sunucu-linux-x64
```

Site http://127.0.0.1:8080 adresinde açılır. Bir gruba girmek isteyen bu terminalde de sorulur:

```
[Arkadaşlar] taha girmek istiyor. Kabul edilsin mi? (e/h)
```

`e` yazıp Enter'a basınca girer. İlk kişi (kendin) böyle girer; sonrakileri içeridekiler siteden de kabul edebilir.

Durdurmak `Ctrl+C`. Her şeyi programın yanında durur: `gruplar/` (mesajlar, beyaz listeler), isteğe bağlı
[`ayarlar.txt`](#ayarlar) ve ses teşhisinin günlüğü `tani.log`. Taşımak, yedeklemek ya da geri yüklemek: sunucuyu
durdurup klasörü kopyala.

### Gruplar

`gruplar` içindeki her klasör bir gruptur, klasörün adı grubun adıdır. Sunucu çalışırken de değiştirilebilir;
birkaç saniyede görür.

- **Açmak:** `mkdir "gruplar/Oyun Gecesi"`. İçeride kimse olmadığından ilk kişi sunucunun terminalinden kabul edilir.
- **Kabul etmek:** kapıyı çalan hem içeridekilere hem sunucunun terminalinde sorulur, ilk yanıt geçerlidir. Birden
  çok kişi bekliyorsa yanıta kişinin numarası da yazılır (`e3`, `h3`); `?` bekleyenleri listeler. Yanıt alamayan
  iki dakika sonra düşer, yeniden isteyebilir. Herkes anahtarını kaybettiyse de buradan girilir.
- **Sıfırlamak:** klasördeki `sohbet.db`'yi sil: beyaz liste, mesajlar ve kanallar gider.
- **Adını değiştirmek:** klasörün adını değiştir; üyeler ve mesajlar kalır.
- **Kapatmak:** klasörü `gruplar`'dan çıkar ya da sil (mesajları ve beyaz listesi de içindedir).

### Dışarıya açmak

Tarayıcılar mikrofonu yalnızca HTTPS'te açar (tek istisna: sunucunun çalıştığı makinede 127.0.0.1). Sunucunun önüne
bir alan adıyla [Caddy](https://caddyserver.com) koy; sertifikayı kendisi alır ve yeniler. `/etc/caddy/Caddyfile`:

```
chat.ornek.com {
	encode zstd gzip
	reverse_proxy 127.0.0.1:8080
	header Strict-Transport-Security "max-age=31536000"
}
```

**Açık olması gereken portlar:** TCP 80 ve 443 (HTTPS), UDP ve TCP 3478 (STUN/TURN), UDP 49152–61000 (TURN
aktarımı). TURN Caddy'den geçmez; makinenin dış IP'si kendiliğinden bulunur.

### Arka planda çalıştırmak

tmux'ta (`sudo apt install tmux`) çalışırsa terminal kapanınca da sürer, girmek isteyen olunca geri dönüp kabul
edersin:

```sh
tmux new -A -s diszort
```

Açılan pencerede `./diszort-sunucu-linux-x64`. Ayrılmak: `Ctrl+B`, sonra `D` (sunucu çalışmayı sürdürür). Geri dönmek:
aynı komut. Makine açılınca kendiliğinden başlasın diye `crontab -e` ile şu satırı ekle (klasörün yolunu değiştir):

```
@reboot cd /home/ben/diszort && tmux new-session -d -s diszort ./diszort-sunucu-linux-x64
```

Program çökerse kendini yeniden açar.

### Güncelleme

Kendiliğinden: açılışta ve saatte bir yeni sürüme bakar; yayınlanmışsa ve hiçbir sesli kanalda kimse yoksa indirir,
özetini (sha256) denetler ve onunla yeniden açılır; açık sayfalar da kendiliğinden yenilenir. Yeni sürüm açılamazsa
öncekine döner ve onu bir daha denemez. Kapatmak: `ayarlar.txt`'e `OTOMATIK_GUNCELLEME=0`.

Sürümlerin adı çıktıkları dakikadır (Türkiye saatiyle `vYY.AA.GG_SS_DD`, ör. `v26.12.25_18_30`). Belirli bir sürümü
kullanmak için otomatik güncellemeyi kapat, dosyayı [o sürümden](https://github.com/TahaGemici/diszort/releases) indir.

## Terminal istemcisi (CLI)

Tarayıcı açmadan, terminalden: aynı sunucuya bağlanır, web'deki işlevlerin hepsi var (yazılı ve sesli
kanallar, RNNoise ve konuşma eşiği, kayıplara karşı yedek (RED, Firefox'ta olmayan), yankı engelleme,
ekran ve bilgisayarın sesini paylaşma, sınırsız P2P dosya, giriş istekleri, beyaz liste, kanal ve sunucu
yönetimi). Başkalarının ekranını göstermez (sesleri gelir). Kurulum yok, tek dosya (~15 MB).

**Linux** (x64; tmux gerekir: `sudo apt install tmux`):

```sh
curl -fsSLo diszort https://github.com/TahaGemici/diszort/releases/latest/download/diszort-linux-x64
chmod +x diszort
./diszort
```

**Windows 10 ve 11** (x64):
[diszort-windows-x64.exe](https://github.com/TahaGemici/diszort/releases/latest/download/diszort-windows-x64.exe)
dosyasını indir, kendi klasörüne koy, çift tıkla (ya da terminalde çalıştır). Dosya imzasız olduğu için
Windows ilk açılışta "kişisel bilgisayarınızı korudu" diyebilir: **Ek bilgi → Yine de çalıştır**. Başka bir
şey gerekmez.

İlk açılışta sunucunun adresi sorulur, sonra gruplar listelenir: birini seçip adını yazarsın, içeridekilerden biri ya
da [sunucuyu çalıştıran](#gruplar) kabul edince girersin. Sonraki açılışlarda son grubuna doğrudan girilir. Ayarlar
programın yanındaki `diszort.json`'da durur (gruplardaki anahtarların da: dosyayı yalnızca sen okuyabilirsin); mesajlar
kaydedilmez, başka bir yere bir şey yazılmaz. Klasörü taşıyınca kimliğin de taşınır.

**Güncelleme kendiliğinden:** her açılışta yeni sürüm yayınlanmış mı diye bakar; varsa indirir,
özetini (sha256) denetler, kendini değiştirip yeni sürümle açılır (ağ yoksa beklemeden eski sürümle
açılır). Kapatmak: komut bölmesinde `ayar güncelleme kapalı`. Çalışırken yeni sürüm çıkarsa durum
çubuğunda yazar; elle: `güncelle` (ya da `./diszort --guncelle`).

**İki bölme, fare yok:** solda sohbet, sağda komutlar. Linux'ta bölmeler tmux'undur (yoksa söyler),
Windows'ta aynı pencerede programın kendisi çizer.

- **Sohbet (sol):** üstte durum çubuğu (bağlantı, sesli kanal, paylaşım, aktarımlar), solda kanallar,
  sesli kanaldakiler (konuşan yeşil yanar; sessiz, sağır, ekran/ses paylaşıyor) ve çevrimiçi kişiler,
  ortada açık kanalın mesajları. Orada yazılan her şey açık kanala mesaj olarak gider.
- **Komutlar (sağ):** yazılan komut olarak gider, başına `/` gerekmez (`yardım` hepsini listeler; Tab
  komutları, kanal, kişi ve dosya adlarını tamamlar; dosya sürüklersen açık kanalda paylaşılsın mı diye
  sorar).
- **Bölmeler arası `Alt+←` / `Alt+→`.** `Ctrl+C` (hangi bölmede olursa) hepsini kapatır; terminal
  penceresini kapatmak da Diszort'u kapatır (arkada açık kalmaz). Diszort açıkken yeniden başlatılırsa
  ikincisi açılmaz (Linux'ta açık olana bağlanır, Windows'ta açık olduğunu söyler).
- **Linux:** kendi tmux'unun içindeysen o pencere yan yana bölünür (bölmeler arası `Ctrl+B` ve ok);
  Diszort'un kendi tmux'u ise ayrı çalışır, senin tmux ayarlarına dokunmaz.
- **Windows:** bölmeler arası `F6` da olur; pencere 90 sütundan darsa yalnızca seçili bölme görünür.
  Komutlar ayrı bir pencerede de verilebilir: Diszort açıkken terminalde `.\diszort-windows-x64.exe komut`.

| Sohbette | Tuş |
|---|---|
| Kanallar arasında | `Alt+↑` / `Alt+↓` · `Alt+1`…`Alt+9` (soldaki sırayla) |
| Kaydır | `↑` / `↓` (fare tekerleği de), `PgUp` / `PgDn`, `Esc` en alta; yukarıda eski mesajlar kendiliğinden gelir |
| Yazarken | `Alt+Enter` yeni satır (Windows'ta `Shift+Enter`) · `Tab` @ad tamamlar · dosya sürükle: paylaşılsın mı diye sorar |
| Ses | `Alt+M` mikrofon · `Alt+D` sağırlaştır |
| Komut bölmesine geç / kapat | `Alt+→` · `Ctrl+C` |

| Komutlarda | Komut |
|---|---|
| Gruplar, başka gruba geç | `gruplar` · `grup Oyun Gecesi` |
| Kanallar, kanala geç | `kanallar` · `git muhabbet` |
| Sesli kanal | `ses Sesli Sohbet` · `ayrıl` · `mik` · `sağır` |
| Birinin sesi (yalnızca sende) | `seviye zeynep 70` · `sustur zeynep` · `seviye zeynep paylaşım 50` |
| Paylaşım | `paylaş` (ekran + ses) · `paylaş ekran` · `paylaş ses` · `paylaş gizle` · `paylaş dur` |
| Dosya | `dosya ~/video.mp4` (ya da dosyayı sürükle) · `indir 3` · `aktarımlar` |
| Kapıyı çalan, beyaz liste | `kabul ad` · `reddet ad` · `kişiler` · `at ad` · `limit 12` |
| Kanal ve sunucu | `kanal ekle ses Oyun` · `kanal sil Oyun` · `sunucu` · `temizle #genel` |
| Ayarlar | `ayar` · `ayar mik 2` · `ayar eşik 15` · `ayar yankı açık` · `ayar güncelleme kapalı` · `aygıtlar` · `dene` |
| Durum, güncelleme | `durum` (eşler: P2P/TURN, gecikme, kayıp; paylaşım; aktarımlar) · `debug` (her kişi çifti: toplam kayıp, ortalama ping) · `güncelle` |

Tmux'un iki bölmesi Linux'un yerel soketiyle konuşur (soyut ad alanında: dosya oluşmaz), Windows'taki
ayrı komut penceresi bir adlı boruyla; yalnızca aynı kullanıcının süreçleri bağlanabilir.

- **Linux'ta gerekenler:** x64 (glibc 2.34+: Ubuntu 22.04, Debian 12, Fedora 35 ve sonrası), PulseAudio ya
  da PipeWire (masaüstü dağıtımlarında hazır). Ekran paylaşımı X11'de doğrudan; Wayland'de masaüstünün
  ekran paylaşım penceresi bir kez sorar (seçim hatırlanır; xdg-desktop-portal ve PipeWire, GNOME, KDE
  ve wlroots masaüstlerinde hazır).
- **Bilgisayarın sesini paylaşmak:** oyun, müzik, tarayıcı… hepsi gider, Diszort'un kendi çaldıkları
  (kanaldakilerin sesi) hiç karışmaz; kimse kendi sesini geri duymaz (Windows'ta 10'un 2004 sürümü ve
  sonrası). Belli bir aygıtı paylaşmak için: `paylaş ses <aygıt>`.
- **Ekran:** 1920×1080'e kadar (büyüğü küçültülür), 30 kare/sn (`ayar kare 60`), VP8; bit hızı her
  izleyenin bağlantısına göre ayarlanır, izleyen yokken görüntü kodlanmaz (işlemcinin asıl yükü; X11'de
  ekran yakalanmaz da).
- **Paylaşılan dosyalar** program açık kaldıkça (sonraki açılışlarda da) sunulur; indirilenler
  `İndirilenler`/`~/Downloads` klasörüne.
- **Hafif:** iki kişilik görüşmede tek çekirdeğin ~%9'u ve ~22 MB bellek (aynı makinede başsız
  Chromium'da aynı görüşme ~%27 ve ~250 MB). Gürültü bastırma web'dekiyle aynı RNNoise'dur
  (`web/rnnoise.wasm` derlemede C'ye çevrilir).

**Web ile nasıl uyumlu kalıyor:** CLI, Go ile yazılmış ayrı bir istemcidir (WebRTC: Pion; ses:
PulseAudio/PipeWire'ın protokolü ya da Windows'ta WASAPI, Opus, RNNoise, SpeexDSP; ekran: X11, PipeWire ya
da Windows'ta DXGI, libvpx, libyuv; kitaplıklar programa gömülü) ve web'le aynı protokolü konuşur. Web'in
arayüzündeki değişiklikler (düzen, düğmeler, görünüm) CLI'ı etkilemez. Protokol ya da ses davranışı
değişirse (yeni bir ileti, SDP ayarı) aynı değişiklik `cli/`'a da yapılır. Unutulursa CI yakalar: her
gönderimde CLI gerçek Chromium'la aynı kanalda denenir (giriş, kapıyı çalma, yazı, komut konsolu, iki
yönde ses ve RED, debug, yankı engelleme, ses ve ekran paylaşımı, iki yönde dosya, grup değiştirme); bozulan
bir şey sürüm çıkmadan kırmızı yanar.

## Ayarlar

Sunucunun yanındaki `ayarlar.txt`'de, satır satır `AD=değer`; hepsi isteğe bağlıdır, dosya hiç olmayabilir. Yalnızca
açılışta okunur: değiştirince sunucuyu yeniden başlat. Aynı adlar ortam değişkeni olarak da verilebilir
(`DISZORT_PORT=9000 ./diszort-sunucu-linux-x64`).

| Ayar | Varsayılan | Anlamı |
|---|---|---|
| `PORT`, `HOST` | 8080, 127.0.0.1 | sitenin dinlediği yer; 127.0.0.1 kalsın ki dışarıdan yalnızca HTTPS'ten (Caddy) girilsin |
| `MAX_KULLANICI` | 10 | yeni açılan grubun beyaz listesinde en fazla kişi (sonra içeriden değiştirilir, 2–50) |
| `MAX_KISI` | 10 | sesli kanal başına en fazla kişi (mesh: fazlası zorlar) |
| `OTOMATIK_GUNCELLEME` | 1 | açılışta ve arada bir yeni sürüme bak, sesli kanallar boşken güncelle (0: kapalı) |
| `GUNCELLEME_ARALIGI_MS` | 3600000 | yeni sürüme bakma aralığı |
| `DIS_IP` | kendiliğinden | TURN'ün tarayıcılara söylediği IPv4 adresi; açılışta yazar, yanlışsa buradan ver |
| `TURN_PORT` | 3478 | STUN/TURN (UDP, UDP'yi engelleyen ağlar için TCP de) |
| `RELAY_MIN_PORT`, `RELAY_MAX_PORT` | 49152, 61000 | TURN aktarımının UDP portları |
| `GIRIS_ARALIK_MS`, `GIRIS_KOVA` | 10000, 1 | giriş freni: grup başına 10 saniyede 1 deneme; en çok bu kadar deneme birikir |
| `SES_ASKI_MS` | 60000 | bağlantısı kopanın sesli kanaldaki yeri bu kadar korunur |
| `TANI` | 1 | ses teşhisini `tani.log`'a yaz (0: kapalı); bkz. Yönetim |

## Yönetim

- **Günlük:** sunucu ne yaptığını terminale yazar (girişler, atılanlar, güncellemeler; mesajları yazmaz).
- **Sağlık:** `curl http://127.0.0.1:8080/saglik` (sürüm, grup, çevrimiçi ve sesli kanaldaki kişi sayısı, dış IP).
- **Ses teşhisi:** `tail -20 tani.log`.

Ses teşhisi: sesli kanaldaki her tarayıcı 10 saniyede bir (ve önemli olaylarda) kendi gördüğünü
gönderir, sunucu yalnızca `tani.log`'a yazar (`[grup] ad: {…}`; dosya büyüyünce baştan başlar). Kişi başı:
bağlantı durumu ve türü, konuşmasının ve paylaşımının gelen bit hızı, kaybı, uydurulan sesi, alıcı tamponunun tuttuğu süre
(`tamponMs`, sese eklenen gecikme) ve hedefi, tamponu eritmek/doldurmak için sesten atılan/eklenen
süre (`hizlandirmaMs`/`yavaslatmaMs`, müzikte duyulur), uydurma olayları, titreşim, çalıyor mu;
mikrofonun yolu (`micAyarlar.yol`: RNNoise çalışıyor mu, son ölçüm — konuşma olasılığı, bastırmadan
önce/sonra ve eşikten önceki seviye, eşik açık mı —, eşik, seviye); paylaştığım sesin o kişiye gidişi
(`yayinGiden`: kbps, paket/sn — düzenliyse 50), ekranımın gidişi
(`goruntuGiden`: kbps, çözünürlük, kare/sn, sınırlayan — `cpu`/`bandwidth` —, tavan); seçili paylaşım
kalitesi (`yayinKalite` kbps) ve RED isteği (`redAyar`); sayfa önde mi,
ekran açık mı; mikrofonun ve paylaşılan sesin aygıtı, yakalamadaki kopukluklar (`kopukluk`).
Olaylar: `arka-plan` / `one-geldi` (dönüşten ~6 sn sonra durumun tamamı, `arkaPlanSn`),
`birikme` / `yeniden-kur-istendi`, `calma-takildi`, `durum`, `yeniden-kur`, `teklif-hata`,
`rnnoise-yok` (RNNoise kurulamadı: dosya, modül ya da wasm; tarayıcının gürültü bastırmasına dönüldü). Ses
aygıtından paylaşanda: `yakalama-gecikmesi` (Firefox; sayfa kendi çıkışına duyulmayacak kadar tiz ve kısık,
40 ms'lik bir ses çalar, paylaşılan "Monitor"da kaç ms sonra göründüğünü ölçer: çıkış yolu
`cikisMs` + yakalama yolu; paylaşım başında, 3 dakikada bir ve mikrofon açılıp kapanınca;
`mikrofon`: o an mikrofon açık mı), `yakalama-tazele` (gecikme yüksek ölçüldü: mikrofon bırakılıp
yakalama yeniden açıldı), `yayin-aygit` (`mikOnceBirakildi`: aygıt açılırken mikrofon bir an
bırakıldı) ve `yakalama-kopuklugu` (yakalanan sesteki tam sessizlikler, ms; `*` 200 ms'den uzun;
müzikteki gerçek sessizlikleri de sayar). Sorun sürerken iki cihazın satırlarına birlikte bakılır.

## Geliştirme

```sh
make            # sunucuyu depodan çalıştır (Go) → http://127.0.0.1:8080; verisi veri/ klasöründe
make derle      # sunucuyu tek dosya olarak derle (Go) → cikti/diszort-sunucu-linux-x64
make cli        # terminal istemcisini (Go) derle, birim denemeleri → cikti/diszort-linux-x64 (bkz. cli/derle.sh)
make cli-windows # terminal istemcisinin Windows sürümünü (Linux'ta, mingw-w64 ile) derle → cikti/diszort-windows-x64.exe
make sunucu     # sunucu denemeleri
make arayuz     # arayüz denemeleri (jsdom)
make tarayici   # gerçek Chromium'la sesli kanal denemeleri (Playwright)
make cli-dene   # terminal istemcisini gerçek Chromium'la dene (PulseAudio, Playwright; ekran için Xvfb)
make yanki      # paylaşılan sesten kanaldakilerin sesini çıkarma (benzetim)
make kayip      # paket kaybında RED'in etkisi (gerçek Chromium, araya paket düşüren UDP aracısı)
```

Denemeler Node 22+ ister; sunucuyu kendileri derleyip geçici bir klasörde açar.

`main`'e her gönderimde (yalnızca `.md` değiştirenler dışında) GitHub Actions sunucuyu ve CLI'ı derler, bütün
denemeleri derlenen dosyalara karşı (CLI'ın Windows sürümünü bir Windows makinesinde) çalıştırır ve hepsi geçerse
sürüm çıkarır: `diszort-sunucu-linux-x64`, `diszort-linux-x64`, `diszort-windows-x64.exe`, `surum.json` (dosyaların
özetleri; güncelleme buna bakar).

Yapı: `sunucu/` (Go: web, gruplar, sohbet, signaling, STUN/TURN (Pion), SQLite; kendini güncelleyen bekçi),
`web/` (düz HTML/CSS/JS, sunucuya gömülür), `cli/` (terminal istemcisi, Go: kök klasörde uygulama — sunucu
bağlantısı, gruplar, sohbet, eşler, dosya, komutlar, terminal —, `ses/` ses motoru, `pulse/` PulseAudio/PipeWire
istemcisi, `wasapi/` Windows'un sesi, `gurultu/` RNNoise, `ekran/` ekran yakalama ve VP8; `derle.sh` tek dosya,
`windows/` Windows sürümünün derlemesi), `yenisurum/` (ikisinin ortak güncelleyicisi), `test/`. WebSocket protokolü
`sunucu/protokol.go` içinde açıklanmıştır.

## Güvenlik

- Depoda gizli bilgi yoktur. Beyaz liste anahtarları yalnızca sunucuda, grubun veritabanında ve kişinin cihazında
  durur. TURN sırrı her açılışta yeniden üretilir, diske yazılmaz; şifresi yalnızca bir gruba girmiş olanlara verilir.
- Siteyi açan herkes grupların adını ve kaç kişinin çevrimiçi olduğunu görür; kişileri, kanalları ve mesajları
  yalnızca grubun içindekiler.
- Ses, görüntü ve dosyaların içeriği sunucuya gelmez ve hiçbir yere kaydedilmez (TURN'den geçen de şifrelidir);
  yalnızca yazılı mesajlar ve paylaşılan dosyaların adı/boyutu, bir hafta saklanır.

## Sınırlar

- Ses ve yayın mesh ile taşınır: herkes kanaldaki herkese ayrı akış gönderir, bu yüzden kanal başına
  ~10 kişi. Ekran paylaşan, izleyen her kişiye ayrı görüntü gönderir (tavan yok, her bağlantının hızını
  tarayıcı ağa göre ayarlar; sunucu üzerinden (TURN) giden bağlantıda en çok 3 Mbit/s); görüntüyü
  kapatana ve ekransız paylaşımda kimseye gönderilmez. Paylaşılan ses kişi
  başı varsayılan 192 kbps (yedekle hatta ~390), en çok 320 (yedeksiz): telefonla mobil veriden
  dinleyen için saatte ~175 MB ya da ~145 MB. Konuşma RED'le hatta ~150-190 kbps. Daha
  kalabalık odalar için SFU gerekir.
- Ekran ve ses paylaşımı tarayıcıya bağlıdır: Chrome/Edge'de en iyisi (sekmenin sesi her işletim
  sisteminde, tüm bilgisayarın sesi Windows'ta "Tüm ekran" seçilince). Firefox ve Safari ekranla
  birlikte ses vermez: ses bir ses aygıtından alınır (Linux'ta "Monitor of …"; Windows'ta "Stereo
  Karışımı" açılmalı, Mac'te BlackHole gibi sanal bir aygıt gerekir). Telefon tarayıcılarının çoğu hiç
  paylaşamaz. İzlemek ve dinlemek her yerde olur. Hoparlörden dinleyenin mikrofonu çalan sesi de alır;
  kulaklık önerilir.
- Konuşma algılayan kulaklıklar (AirPods'un Konuşma Farkındalığı, Sony'nin Speak-to-Chat'i, Pixel Buds,
  Galaxy Buds'ın ses algılaması) takan kişi konuşunca çalan sesi kısar ya da durdurur, konuşma bitince
  birkaç saniyede geri getirir: paylaşılan müzik "konuşunca kısılıyor" gibi duyulur. Bu kulaklığın
  özelliğidir; ayarlarından kapatılır.
- P2P dosya, paylaşanın sayfası açıkken alınabilir. Chrome/Edge (masaüstü) büyük dosyayı doğrudan seçilen
  yere yazar; diğer tarayıcılar önce tarayıcının dosya alanına (kotası diskin bir kısmı) yazar.
- TURN'den geçen ses ve görüntü sunucunun bant genişliğini kullanır (kişi başı konuşma ~200 kbps,
  paylaşılan ses ~390 kbps'ye kadar, ekran en çok 3 Mbit/s); TURN'den geçen dosya aktarımı ~0,5 MB/sn
  ile sınırlıdır (doğrudan bağlanabilenler sınırsız). Yalnızca IPv4.
