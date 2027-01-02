# Diszort

Arkadaş grupları için Discord benzeri küçük bir sohbet. Tarayıcıdan girilir; isteyene [Windows
programı](#windows-programı), [Mac ve telefon uygulaması](#mac-ve-telefon) ve Linux'ta [terminal
istemcisi](#terminal-istemcisi) de var. Ses, ekran ve dosyalar kişiler arasında doğrudan (P2P) akar; yazılı mesajlar
sunucuda bir hafta durur. Sunucu tek dosyadır: kurulmaz, [indirilip çalıştırılır](#sunucu).

- **Gruplar:** bir sunucuda birden çok grup olur; her birinin kanalları, mesajları ve beyaz listesi ayrıdır. Yeni gelen
  adını yazıp kapıyı çalar; içeridekilerden biri (ya da sunucuyu çalıştıran) kabul edince cihazına bir anahtar
  kaydedilir, bir daha sorulmaz. Türkçe ya da İngilizce küfür ve hakaret ad olarak alınmaz. İçeridekiler kendi adını
  değiştirebilir, birbirini atabilir, kanal ekleyip silebilir.
- **Yazılı kanallar:** bahsetme, bağlantılar, resim önizleme. Bir haftadan eskiler kendiliğinden silinir; istenirse
  sohbet hemen temizlenir.
- **Dosya paylaşımı:** dosya sunucuya yüklenmez, boyut sınırı yoktur: isteyen, paylaşanın açık sayfasından (ya da
  terminalinden) alır. Kopan aktarım kaldığı yerden sürer.
- **Sesli kanallar:** kanal başına 10 kişi; gürültü bastırma, konuşma eşiği, kayba karşı yedek, kişi başı ses.
- **Ekran ve ses paylaşımı:** ekranını sesiyle, istersen yalnızca bilgisayarının sesini stereo paylaşırsın. İzleyen
  görüntüyü kapatabilir, sesini kendi için kısabilir.
- **Debug paneli:** sesli kanaldaki her kişiyle senin aranda toplam paket kaybı, oranı ve ortalama ping (N kişide N − 1
  satır).
- **Kopmalara dayanıklı:** sunucu yeniden başlasa da, telefon siteyi arka plana alsa da konuşma sürer.

## Sunucu

x64 Linux'ta tek dosya; root ya da başka bir program gerekmez (web sayfası, veritabanı ve STUN/TURN içindedir).
Boştayken ~25 MB bellek kullanır. Boş bir klasörde:

```sh
curl -fsSLO https://github.com/TahaGemici/diszort/releases/latest/download/diszort-sunucu-linux-x64
chmod +x diszort-sunucu-linux-x64
mkdir -p "gruplar/Arkadaşlar"
./diszort-sunucu-linux-x64
```

Site http://127.0.0.1:8080 adresinde açılır. Girmek isteyen bu terminalde de sorulur:

```
[Arkadaşlar] taha girmek istiyor. Kabul edilsin mi? (e/h)
```

İlk kişi (kendin) böyle girer; sonrakileri içeridekiler siteden de kabul edebilir. Birden çok kişi bekliyorsa yanıta
numarası da yazılır (`e3`, `h3`); `?` bekleyenleri listeler. Durdurmak: `Ctrl+C`.

Her şey programın yanında durur: `gruplar/` (mesajlar, beyaz listeler), isteğe bağlı [`ayarlar.txt`](#ayarlar) ve ses
teşhisinin günlüğü `tani.log`. Taşımak ya da yedeklemek için sunucuyu durdurup klasörü kopyala.

### Gruplar

`gruplar` içindeki her klasör bir gruptur, adı grubun adıdır. Değişiklikler sunucu çalışırken de görülür.

- **Açmak:** `mkdir "gruplar/Oyun Gecesi"`
- **Adını değiştirmek:** klasörün adını değiştir; üyeler ve mesajlar kalır.
- **Kapatmak:** klasörü `gruplar`'dan çıkar ya da sil.
- **Sıfırlamak:** klasördeki `sohbet.db`'yi sil: beyaz liste, mesajlar ve kanallar gider.

### Dışarıya açmak

Tarayıcılar mikrofonu yalnızca HTTPS'te açar. Sunucunun önüne bir alan adıyla [Caddy](https://caddyserver.com) koy;
sertifikayı kendisi alır. `/etc/caddy/Caddyfile`:

```
chat.ornek.com {
	encode zstd gzip
	reverse_proxy 127.0.0.1:8080
	header Strict-Transport-Security "max-age=31536000"
}
```

**Açık olması gereken portlar:** TCP 80 ve 443 (HTTPS), UDP ve TCP 3478 (STUN/TURN), UDP 49152–61000 (TURN aktarımı).
Makinenin dış IP'si kendiliğinden bulunur.

### Arka planda çalıştırmak

tmux'ta (`sudo apt install tmux`) çalışırsa terminal kapanınca da sürer:

```sh
tmux new -A -s diszort
```

Açılan pencerede `./diszort-sunucu-linux-x64`. Ayrılmak `Ctrl+B`, sonra `D`; dönmek aynı komut. Makineyle birlikte
açılsın diye `crontab -e` ile (klasörün yolunu değiştir):

```
@reboot cd /home/ben/diszort && tmux new-session -d -s diszort ./diszort-sunucu-linux-x64
```

### Güncelleme

Kendiliğinden: açılışta ve saatte bir bakar; yeni sürüm varsa ve sesli kanallar boşsa indirir, özetini (sha256)
denetler, onunla yeniden açılır. Açık sayfalar da yenilenir. Açılamayan sürümden öncekine dönülür. Belirli bir sürümde
kalmak için `OTOMATIK_GUNCELLEME=0` yaz, dosyayı [o sürümden](https://github.com/TahaGemici/diszort/releases) indir.
Sürümlerin adı çıktıkları dakikadır (`v26.12.25_18_30`).

### Ayarlar

`ayarlar.txt`'de satır satır `AD=değer`; hepsi isteğe bağlı, açılışta okunur. Ortam değişkeni de olur
(`DISZORT_PORT=9000 ./diszort-sunucu-linux-x64`).

| Ayar | Varsayılan | Anlamı |
|---|---|---|
| `HOST`, `PORT` | 127.0.0.1, 8080 | sitenin dinlediği yer (dışarıdan Caddy ile girilir) |
| `MAX_KULLANICI` | 10 | yeni grubun beyaz liste sınırı, 2–50 (sonra içeriden değiştirilir) |
| `MAX_KISI` | 10 | sesli kanal başına en çok kişi |
| `DIS_IP` | kendiliğinden | TURN'ün duyurduğu IPv4 adresi; yanlış bulunursa buradan ver |
| `TURN_PORT` | 3478 | STUN/TURN (UDP ve TCP) |
| `RELAY_MIN_PORT`, `RELAY_MAX_PORT` | 49152, 61000 | TURN aktarımının UDP portları |
| `GIRIS_ARALIK_MS` | 10000 | giriş freni: bir gruba iki giriş denemesinin arası |
| `SES_ASKI_MS` | 60000 | bağlantısı kopanın sesli kanaldaki yeri en az bu kadar korunur |
| `OTOMATIK_GUNCELLEME` | 1 | 0: kendini güncellemez |
| `GUNCELLEME_ARALIGI_MS` | 3600000 | yeni sürüme bakma aralığı |
| `TANI` | 1 | 0: ses teşhisi yazılmaz |

### Sorun olunca

- Sunucu ne yaptığını terminale yazar (girişler, atılanlar, güncellemeler; mesajları yazmaz).
- `curl http://127.0.0.1:8080/saglik`: sürüm, grup ve kişi sayıları, dış IP. Doğrudan bağlanamayanların sesi hiç
  kurulmuyorsa önce dış IP'ye ve açık portlara bak.
- `tani.log`: sesli kanaldaki her istemcinin 10 saniyede bir ve önemli olaylarda gördükleri (her kişiyle bağlantısı,
  kaybı, tamponu; mikrofonunun yolu). Ses sorununda iki tarafın satırlarına birlikte bakılır; alanlar
  `web/debug.js`'te.

## Uygulamalar

Siteyi açan tarayıcıdan girer, bir şey kurması gerekmez. Uygulama isteyen sitedeki **Uygulamayı indir**'e basar.
Tarayıcının anahtarı Chrome ve Edge'in kurduğu uygulamada geçerlidir; ötekilerde kapı yeniden çalınır ve aynı adla
girilince tarayıcıdaki anahtar geçersiz olur.

### Windows programı

Windows 10 ve 11 (x64), kurulum yok:
[diszort-windows-x64.exe](https://github.com/TahaGemici/diszort/releases/latest/download/diszort-windows-x64.exe)
dosyasını bir klasöre koy, çift tıkla. İmzasız olduğu için tarayıcı ve Windows uyarabilir: dosyayı sakla, ilk açılışta
**Ek bilgi → Yine de çalıştır**.

Sitenin aynısını kendi penceresinde açar (Microsoft Edge WebView2 ile; bilgisayarda yoksa indirmeyi önerir). Tarayıcıdan
farkı: izin ve ilk tıklama istemez, https olmayan sunucuda da mikrofonu açar, arka planda yavaşlatılmaz, önde değilken gelen
mesajda görev çubuğunda yanıp söner. Sunucunun adresi bir kez sorulur, siteden indirildiyse hazır gelir; değiştirmek için
grup listesinde **Sunucuyu değiştir**. Kendini arka planda günceller, yenisi sonraki açılışta çalışır. Ayarları ve
anahtarların `%LOCALAPPDATA%\Diszort`'tadır.

### Mac ve telefon

Site uygulama olarak kurulur: kendi simgesi ve penceresi olur, hep sunucunun sürümüdür.

- **Mac:** Chrome ve Edge'de adres çubuğundaki yükleme simgesi; Safari'de Dosya → Dock'a Ekle (ekranla ses paylaşamaz).
- **iPhone, iPad:** Safari'de Paylaş → Ana Ekrana Ekle.
- **Android:** Chrome'un menüsünde Ana ekrana ekle.

### Terminal istemcisi

Linux'ta tarayıcı açmadan, terminalden; web'dekilerin hepsi vardır, yalnızca başkalarının ekranını göstermez (sesi
gelir). Tek dosya, kurulum yok (x64, glibc 2.34+; PulseAudio ya da PipeWire):

```sh
curl -fsSLo diszort https://github.com/TahaGemici/diszort/releases/latest/download/diszort-linux-x64
chmod +x diszort
./diszort
```

İlk açılışta sunucunun adresi sorulur, sonra gruplar listelenir. Ayarlar ve anahtarların programın yanındaki
`diszort.json`'dadır; klasörü taşıyınca kimliğin de taşınır, başka bir yere bir şey yazılmaz. Program her açılışta
kendini günceller (kapatmak: `ayar güncelleme kapalı`).

**Solda sohbet, sağda komutlar.** Solda yazılan açık kanala mesaj olarak gider, sağda yazılan komuttur; `yardım` hepsini
listeler, `Tab` komutları, adları ve dosya yollarını tamamlar. Pencere 90 sütundan darsa yalnızca seçili bölme görünür.

| Tuş | |
|---|---|
| `Alt+←` `Alt+→` ya da `F6` | bölmeler arasında geç |
| `Alt+↑` `Alt+↓` · `Alt+1`…`Alt+9` | kanal değiştir |
| `↑` `↓` `PgUp` `PgDn` · `Esc` | kaydır · en alta |
| `Alt+Enter` | yeni satır |
| `Alt+M` · `Alt+D` | mikrofon · sağırlaştır |
| `Ctrl+C` | kapat |

| Komut | |
|---|---|
| `gruplar` · `grup Oyun Gecesi` | gruplar, başka gruba geç |
| `kanallar` · `git muhabbet` · `kanal ekle ses Oyun` · `kanal sil Oyun` | kanallar |
| `ses Sesli Sohbet` · `ayrıl` · `mik` · `sağır` | sesli kanal |
| `seviye zeynep 70` · `sustur zeynep` | birinin sesi, yalnızca sende (`seviye zeynep paylaşım 50`: paylaşımı) |
| `paylaş` · `paylaş ekran` · `paylaş ses` · `paylaş gizle` · `paylaş dur` | ekranını ve bilgisayarının sesini paylaş |
| `dosya ~/video.mp4` · `indir 3` · `bırak 3` · `aktarımlar` | dosyalar (pencereye sürüklemek de olur) |
| `kişiler` · `kabul ad` · `reddet ad` · `at ad` · `limit 12` | kapıdakiler ve beyaz liste |
| `nick Yeni Ad` | adını değiştir |
| `sunucu` · `temizle #genel` | grubun veritabanı, sohbeti temizle |
| `ayar` · `ayar mikrofon 2` · `ayar yankı açık` · `aygıtlar` · `dene` | ayarlar, mikrofonu dene |
| `durum` · `debug` · `güncelle` | bağlantılar, kayıp ve ping, yeni sürüm |

Bilgisayarın sesi paylaşılırken Diszort'un kendi çaldıkları karışmaz: kimse kendini duymaz. Ekran 1920×1080'e kadar, 30
kare/sn (`ayar kare 60`) gider; Wayland'de masaüstü hangi ekran olduğunu bir kez sorar. Girdi ya da çıktı terminal
değilse program satır satır okur ve yazar (betikler için).

## Ses

- **Mikrofon** her zaman RNNoise'dan (yapay sinir ağıyla gürültü bastırma), ardından konuşma eşiğinden geçer: eşiğin
  altındaki ses gönderilmez (varsayılan −55 dBFS). RNNoise yankıyı silmez: hoparlörle konuşan **yankı engellemeyi**
  açmalı, yoksa ötekiler kendini duyar. Susturunca mikrofon tamamen bırakılır.
- **Paylaşılan ses** işlenmeden, stereo gider (varsayılan 192, en çok 320 kbps); yalnızca kanaldakilerin ona karışan
  konuşması çıkarılır.
- **Yedek (RED):** her paket bir öncekinin kopyasını taşır, tek tük kaybolan paket duyulmaz. Bedeli iki kat veri.
  %10 kayıpta uydurulan ses (`make kayip`): konuşmada %10'dan, müzikte (192 kbps) %5'ten %0'a iner; paketler üçer üçer
  kaybolursa kazanç üçte bir kadardır. 192 kbps'nin üstünde pakete sığmaz, orada kapalıdır. Firefox RED bilmez:
  onunla bağlantılar yedeksizdir.
- **Ekran** kendi çözünürlüğünde gider; hızı ve niteliği ağa göre tarayıcı ayarlar. İzlemeyene gönderilmez.
- **Telefon:** sesli kanaldayken ekran kapanmaz; Android'de sayfa arka planda da çalar. Bluetooth kulaklıkla telefonun
  kendi mikrofonu kullanılır: kulaklığınki açılırsa bütün sesler tek kanallı görüşme sesine düşer. Ayarlardan mikrofon
  seçilirse ona dokunulmaz.

## Sınırlar

- Herkes herkese ayrı akış gönderir: kalabalık kanal ve ekran paylaşımı gönderenin yükleme hızını zorlar.
- Ekran ve ses paylaşımı tarayıcıya bağlıdır. En iyisi Chrome, Edge ve Windows programı: sekmenin sesi her yerde, bütün
  bilgisayarın sesi Windows'ta ve Mac'te (macOS 14.2+). Firefox ve Safari ekranla ses vermez; ses bir aygıttan alınır
  (Linux'ta "Monitor of …", Windows'ta "Stereo Karışımı", Mac'te BlackHole gibi bir sanal aygıt). Telefonların çoğu
  paylaşamaz; izlemek ve dinlemek her yerde olur.
- Doğrudan bağlanamayanların akışı sunucudan (TURN) geçer ve onun bant genişliğini kullanır: ekran en çok 3 Mbit/s, dosya
  ~0,5 MB/sn. Yalnızca IPv4.
- Konuşma algılayan kulaklıklar (AirPods, Sony, Pixel Buds, Galaxy Buds) sen konuşunca çalan sesi kısar; kulaklığın
  ayarından kapatılır.

## Güvenlik

- Ses, görüntü ve dosyalar kişiler arasında şifreli akar (TURN'den geçerken de) ve sunucuya kaydedilmez. Sunucuda
  yalnızca yazılı mesajlar ve paylaşılan dosyaların adı ve boyutu durur, bir hafta.
- Siteyi açan herkes grupların adını ve kaç kişinin çevrimiçi olduğunu görür; gerisini yalnızca içindekiler.
- Anahtarlar grubun veritabanında ve kişinin cihazında durur. TURN'ün sırrı her açılışta yeniden üretilir, şifresi
  yalnızca bir gruba girmiş olanlara verilir.

## Geliştirme

```sh
make        # sunucuyu depodan çalıştır → http://127.0.0.1:8080 (verisi veri/ klasöründe)
make derle  # sunucu → cikti/diszort-sunucu-linux-x64 (yalnızca Go gerekir)
make cli    # terminal istemcisi → cikti/diszort-linux-x64 (gerekenler: cli/derle.sh)
make gui    # Windows programı → cikti/diszort-windows-x64.exe (gerekenler: gui/derle.sh)
```

Denemeler (Node 22+): `make sunucu`, `arayuz`, `tarayici`, `cli-dene`, `gui-dene`, `yanki`, `kayip`; ne denedikleri
`Makefile`'da.

- `sunucu/` Go: web, gruplar, sohbet, signaling, STUN/TURN (Pion), SQLite; çökünce açan, güncelleyen bekçi. WebSocket
  protokolü `sunucu/protokol.go`'da anlatılır.
- `web/` düz HTML, CSS, JS; derleme adımı yok, sunucuya gömülür.
- `gui/` Go: Windows programı; pencere (Win32) ve içinde sunucunun web arayüzü (WebView2).
- `cli/` Go: terminal istemcisi; `ses/` ses motoru, `pulse/` ses sunucusu, `gurultu/` RNNoise, `ekran/` ekran yakalama ve
  VP8.
- `yenisurum/` sunucunun ve istemcilerin ortak güncelleyicisi; `test/` denemeler.

`main`'e her gönderimde (yalnızca `.md` değişmediyse) GitHub Actions hepsini derler, bütün denemeleri derlenen
dosyalarla, Windows programınınkileri Windows'ta çalıştırır; hepsi geçerse yeni sürüm çıkar, çalışan sunucular ve
istemciler ona geçer.
