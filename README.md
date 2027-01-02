# Diszort

Arkadaş grupları için Discord benzeri küçük bir sohbet. Tarayıcıdan (Chrome, Edge, Safari…) ya da [Windows ve Linux
programından](#istemciler) girilir. Ses, ekran ve dosyalar kişiler arasında doğrudan (P2P) akar; yazılı mesajlar
sunucuda bir hafta durur. Sunucu tek dosyadır: kurulmaz, [indirilip çalıştırılır](#sunucu).

- **Gruplar:** bir sunucuda birden çok grup olur; her birinin kanalları, mesajları ve beyaz listesi ayrıdır. Yeni gelen
  adını yazıp kapıyı çalar; içeridekilerden biri (ya da sunucuyu çalıştıran) kabul edince cihazına bir anahtar
  kaydedilir, bir daha sorulmaz. Türkçe ya da İngilizce küfür ve hakaret ad olarak alınmaz. İçeridekiler kendi adını
  değiştirebilir, birbirini atabilir, kanal ekleyip silebilir.
- **Yazılı kanallar:** bahsetme, bağlantılar, resim önizleme. Bir haftadan eskiler kendiliğinden silinir; istenirse
  sohbet hemen temizlenir.
- **Dosya paylaşımı:** dosya sunucuya yüklenmez, boyut sınırı yoktur: isteyen, paylaşanın açık sayfasından alır. Kopan
  aktarım kaldığı yerden sürer.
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

## İstemciler

Site Chrome tabanlı tarayıcılarda (Chrome, Edge, Brave, Opera…) ve Safari'de çalışır, bir şey kurmak gerekmez. Firefox
desteklenmez, çünkü kayba karşı yedeği ([RED](#ses)) bilmez: Windows ve Linux'ta programı indirmeye, başka yerde Chrome'a
yönlendirilir. Safari ekranı sessiz paylaşır; sesiyle paylaşmak için Mac'te de Chrome gerekir.

Programlar sitenin aynısını kendi pencerelerinde açar; sitedeki **Uygulamayı indir**'den iner. Tarayıcıdan farkları:
izin ve ilk tıklama istemezler, https olmayan sunucuda da mikrofonu açarlar, arka planda yavaşlatılmazlar, önde
değilken gelen mesajda görev çubuğunda yanıp sönerler. Sunucunun adresi bir kez sorulur, siteden indirildiyse hazır
gelir; değiştirmek için grup listesinde **Sunucuyu değiştir**. Kendilerini arka planda güncellerler, yenisi sonraki
açılışta çalışır. Tarayıcının anahtarı programda geçmez: kapı yeniden çalınır, aynı adla girilince tarayıcıdaki anahtar
geçersiz olur.

### Windows programı

Windows 10 ve 11 (x64), kurulum yok:
[diszort-windows-x64.exe](https://github.com/TahaGemici/diszort/releases/latest/download/diszort-windows-x64.exe)
dosyasını bir klasöre koy, çift tıkla. İmzasız olduğu için tarayıcı ve Windows uyarabilir: dosyayı sakla, ilk açılışta
**Ek bilgi → Yine de çalıştır**. Microsoft Edge WebView2'yi kullanır; bilgisayarda yoksa indirmeyi önerir. Ayarları ve
anahtarların `%LOCALAPPDATA%\Diszort`'tadır.

### Linux programı

x64, kurulum yok; kalacağı klasörde:

```sh
wget -O diszort https://github.com/TahaGemici/diszort/releases/latest/download/diszort-linux-x64
chmod +x diszort
./diszort
```

İlk açılışta penceresinin motorunu ([Electron](https://www.electronjs.org)) indirir: 118 MB, diskte ~270 MB. Sonra
uygulama menüsünden açılır. Ekranla birlikte bilgisayarın sesini de paylaşır (PulseAudio ya da PipeWire);
kanaldakilerin konuşması ona karışmaz. Motoru, ayarları ve anahtarların `~/.local/share/diszort`'tadır: kaldırmak için o
klasörü ve programı sil.

Ubuntu (24.04+), motorun sayfayı kapattığı korumalı alana (sandbox) izin vermez; program orada alansız açılır: yalnızca
güvendiğin sunucuya bağlan.

## Ses

- **Mikrofon** her zaman RNNoise'dan (yapay sinir ağıyla gürültü bastırma), ardından konuşma eşiğinden geçer: eşiğin
  altındaki ses gönderilmez (varsayılan −55 dBFS). RNNoise yankıyı silmez: hoparlörle konuşan **yankı engellemeyi**
  açmalı, yoksa ötekiler kendini duyar. Susturunca mikrofon tamamen bırakılır.
- **Paylaşılan ses** işlenmeden, stereo gider (varsayılan 192, en çok 320 kbps); kanaldakilerin konuşması ona karışmaz.
- **Yedek (RED):** her paket bir öncekinin kopyasını taşır, tek tük kaybolan paket duyulmaz. Bedeli iki kat veri.
  Paketlerin %9'u kaybolurken uydurulan ses (`make kayip`) konuşmada %9'dan %0'a, müzikte (192 kbps) %1'e iner; paketler
  üçer üçer kaybolursa kazanç üçte bir kadardır. 192 kbps'nin üstünde pakete sığmaz, orada kapalıdır.
- **Ekran** kendi çözünürlüğünde gider; hızı ve niteliği ağa göre tarayıcı ayarlar. İzlemeyene gönderilmez.
- **Telefon:** sesli kanaldayken ekran kapanmaz; Android'de sayfa arka planda da çalar. Bluetooth kulaklıkla telefonun
  kendi mikrofonu kullanılır: kulaklığınki açılırsa bütün sesler tek kanallı görüşme sesine düşer. Ayarlardan mikrofon
  seçilirse ona dokunulmaz.

## Sınırlar

- Herkes herkese ayrı akış gönderir: kalabalık kanal ve ekran paylaşımı gönderenin yükleme hızını zorlar.
- Bütün bilgisayarın sesi Windows'ta, Mac'te (macOS 14.2+) ve Linux programında paylaşılır; Linux'ta tarayıcı yalnızca
  sekmenin sesini verir. Telefonların çoğu paylaşamaz; izlemek ve dinlemek her yerde olur.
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
make          # sunucuyu depodan çalıştır → http://127.0.0.1:8080 (verisi veri/ klasöründe)
make derle    # sunucu → cikti/diszort-sunucu-linux-x64 (yalnızca Go gerekir)
make linux    # Linux programı → cikti/diszort-linux-x64 (yalnızca Go gerekir)
make windows  # Windows programı → cikti/diszort-windows-x64.exe (gerekenler: gui/windows/derle.sh)
```

Denemeler (Node 22+): `make sunucu`, `arayuz`, `tarayici`, `linux-dene`, `windows-dene`, `kayip`; ne denedikleri
`Makefile`'da.

- `sunucu/` Go: web, gruplar, sohbet, signaling, STUN/TURN (Pion), SQLite; çökünce açan, güncelleyen bekçi. WebSocket
  protokolü `sunucu/protokol.go`'da anlatılır.
- `web/` düz HTML, CSS, JS; derleme adımı yok, sunucuya gömülür.
- `gui/windows/` Go: Windows programı; pencere (Win32) ve içinde sunucunun web arayüzü (WebView2).
- `gui/linux/` Linux programı; penceresi Electron (`uygulama/`, JS), onu indirip açan ve bilgisayarın sesini yakalayan
  Go. Electron'un sürümü `main.go`'da sabittir: Chromium'un güvenlik düzeltmeleri, orası yükseltilince gelir.
- `yenisurum/` sunucunun ve programların ortak güncelleyicisi; `test/` denemeler.

`main`'e her gönderimde (yalnızca `.md` değişmediyse) GitHub Actions hepsini derler, bütün denemeleri derlenen
dosyalarla, Windows programınınkileri Windows'ta çalıştırır; hepsi geçerse yeni sürüm çıkar, çalışan sunucular ve
programlar ona geçer.
