# EchoPlay

Dizi ve anime izlemek için Windows video oynatıcısı. Dosyadaki ve yüklediğin altyazıyı sese oturtur. Her bölümün ve her klasörün nerede kaldığını hatırlar, açılış ve kapanış müziklerini atlar.

![EchoPlay başlangıç ekranı: kaldığın video ve devam düğmesi](docs/baslangic.jpg)

## Neler yapar

- Kaldığın yeri hatırlar. Başlangıç ekranında son izlediğin beş video durur; Space ya da Enter ile devam edersin. Bir klasörü sezon gibi takip eder ve hangi bölümlerin bittiğini gösterir. Bölüm bitince sıradakini açar.
- Altyazıyı yönetir. Dosyanın içindeki altyazıları listeler; videoyu açınca hatırladığın parçayı, yoksa Türkçeyi, o da yoksa İngilizceyi açar; kendi .srt, .vtt ve .ass dosyanı yükleyebilirsin. ASS altyazılar kendi stilleriyle görünür.
- Altyazıyı sese oturtur. Sesteki konuşmayı dinler ve altyazıyı ilk repliğe kaydırır. Elle ayar için G ve H tuşları var.
- Açılış ve kapanışı atlar. Bölüm işaretlerinden ya da AniSkip verisinden atlanacak yeri bulur; elle ya da otomatik atlarsın.
- Zor dosyaları oynatır. Tarayıcı motorunun açamadığı ses ve görüntü biçimlerini ffmpeg ile anında çevirir. Birden fazla ses ve altyazı dili seçilebilir.
- Görüntüyü iyileştirir. Netleştirme, gürültü azaltma, renk ayarları ve anime için Anime4K büyütme sunar.
- Küçük pencere. Pencere ekranın köşesinde, diğer pencerelerin üstünde küçük bir oynatıcıya dönüşür.
- Kendini günceller. Yeni sürüm çıkınca sorar, onay verirsen indirip kurar.

![Altyazı ayarları: örnek altyazı videonun o anki karesinin üstünde](docs/altyazi-ayarlari.jpg)

![Ses ve altyazı menüsü: dosyadaki altyazılar, dosya yükleme ve sese göre eşitleme](docs/ses-ve-altyazi.jpg)

## Kurulum

1. [Releases](https://github.com/Arcturus003/EchoPlay/releases/latest) sayfasından `EchoPlay-Setup-<sürüm>.exe` dosyasını indir.
2. Çalıştır. Kurulum tek adımda biter, yönetici izni istemez.

Uygulama şimdilik yalnızca Windows için. Hâlâ geliştiriliyor, bazı özelliklerde hata görebilirsin.

## Chrome eklentisi

Sitelerdeki videoları EchoPlay'in oynatıcısıyla açar. İstersen kurulu masaüstü uygulamasına da gönderir. DRM korumalı videoları açmaz.

1. Releases sayfasından `EchoPlay-Chrome-Extension-<sürüm>.zip` dosyasını indir ve kalıcı bir klasöre çıkar.
2. `chrome://extensions` sayfasında sağ üstten Geliştirici modunu aç.
3. Paketlenmemiş öğe yükle düğmesine bas ve çıkardığın klasörü seç.

YouTube videoları tarayıcıdan alınamadığı için eklenti bilgisayardaki `yt-dlp` ile çalışan küçük bir yardımcı kullanır. Bunun için [Node.js](https://nodejs.org) ve `yt-dlp` kurulu olmalı. Eklentinin kimliğini `chrome://extensions` sayfasından kopyalayıp PowerShell'de çalıştır:

```powershell
powershell -ExecutionPolicy Bypass -File <klasör>\native-host\install.ps1 -ExtensionId <eklenti kimliği>
```

Kaldırmak için aynı komutu `-Uninstall` ile çalıştır. Klasörü taşırsan eklenti kimliği değişir; kurulumu yeni kimlikle tekrarla.

## Kısayollar

| Tuş | Ne yapar |
| --- | --- |
| Space | Oynat, duraklat. Basılı tutarsan 2 kat hızda oynatır. |
| Sol, Sağ | Geri ve ileri sar. Atlanacak bir bölümdeyken Sağ'ı basılı tutmak orayı atlar. |
| Yukarı, Aşağı | Ses. Sonuna gelince %200'e kadar yükseltir. |
| F | Tam ekran |
| P | Küçük pencere |
| O | Dosya aç |
| N, Shift+N | Sonraki, önceki bölüm |
| Enter | Açılışı ya da kapanışı atla |
| G, H | Altyazıyı 0,5 sn geri ya da ileri kaydır |
| J, K | Sesi 0,1 sn geri ya da ileri kaydır |
| V | Altyazıyı gizle ya da göster |
| U | Altyazıyı alta ya da üste al |
| Z | Görüntüyü sığdır, doldur, uzat |
| E | Görüntü iyileştirme |
| S | Ekran görüntüsü |
| L | A-B döngüsü |
| Virgül, Nokta | Kare kare geri ve ileri |
| Ctrl+Sol, Ctrl+Sağ ya da PageUp, PageDown | Önceki, sonraki bölüm işareti |

## Kaynaktan çalıştırma

```powershell
cd akilli-oynatici
npm install
npm start
```

- `npm test`: testleri çalıştırır. Test videoları için önce `npm run test-media`.
- `npm run build`: Windows kurulumunu `akilli-oynatici/dist/` klasörüne üretir.
- `npm run pack:ext`: eklenti zip'ini aynı klasöre üretir.

Eklentiyi kaynaktan yüklemek için önce `npm run build:ext` çalıştır, sonra `video-aggregator-extension` klasörünü Chrome'a yükle.

Electron, ffmpeg ve hls.js üzerine kurulu. Arayüz çerçevesiz düz HTML, CSS ve JavaScript.

---

Ekran görüntülerindeki film: [Sintel](https://durian.blender.org/), © Blender Foundation, CC BY 3.0.
