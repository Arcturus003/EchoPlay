# 🎬 EchoPlay

EchoPlay, modern web teknolojilerini ve Electron.js'i temel alan, akıllı ses senkronizasyonuna sahip, yüksek performanslı ve çapraz platform (Masaüstü & Mobil Web) bir video oynatıcıdır.

> [!WARNING]
> **Erken Erişim Sürümü (Early Access)**
> Bu uygulama şu an geliştirme aşamasındadır ve henüz tamamlanmamıştır. Bazı özellikler tam bir ticari ürün kadar kusursuz çalışmayabilir, nadir de olsa çökmeler veya küçük hatalarla karşılaşabilirsiniz.

## ✨ Öne Çıkan Özellikler

- **🤖 Akıllı Senkron (Smart Sync):** VAD (Ses Etkinliği Tespiti) kullanarak altyazılarınızı tek tıkla videodaki seslere milisaniyesine kadar otomatik senkronize eder.
- **🛡️ HLS Hata Kurtarma:** Kesintili veya sorunlu (M3U8) yayınlarda video donmasını engeller, yayını otomatik olarak kurtarıp kaldığı yerden devam ettirir.
- **📱 Mobil Web Uyumluluğu:** Uygulama, hiçbir kurulum gerektirmeden cep telefonunuzun tarayıcısından da tam uyumlu şekilde (çift dokunma desteğiyle) kullanılabilir.
- **🖼️ Native PiP (Resim İçinde Resim):** Videoyu bilgisayar ekranınızın bir köşesine sabitleyerek diğer işlerinizi yaparken izlemenizi sağlar.
- **🔄 Otomatik Güncelleme:** GitHub üzerinden yeni sürümleri otomatik olarak tespit eder, tek tıkla arka planda indirip kurar.
- **📂 Geniş Format Desteği:** Yerel dosyaları (.mp4, .mkv), canlı yayınları (HLS/m3u8) ve altyazıları (.srt, .vtt) sürükle-bırak ile anında çalıştırır.

## 🚀 Kurulum ve Kullanım

### Windows İçin İndirin
Uygulamanın en güncel sürümünü yüklemek için:
1. Sağ taraftaki **Releases** sekmesine gidin.
2. En son sürümdeki EchoPlay Setup.exe dosyasını indirin ve kurun.

### Mobil ve Web Kullanımı
Eğer uygulamayı bilgisayarınıza kurmadan denemek veya telefonunuzdan erişmek isterseniz:
👉 **[EchoPlay Web Sürümünü Aç](https://echoplay-mobile-vega.netlify.app)**

### Chrome Eklentisi (isteğe bağlı)
Sitelerdeki videoları EchoPlay oynatıcısıyla açar; masaüstü uygulamasıyla aynı oynatıcıyı kullanır.
1. **Releases** sayfasından `EchoPlay-Chrome-Extension-<sürüm>.zip` dosyasını indirip kalıcı bir klasöre çıkarın.
2. `chrome://extensions` → sağ üstten **Geliştirici modu**nu açın → **Paketlenmemiş öğe yükle** → çıkardığınız klasör.

**YouTube için yardımcı program:** YouTube videoları tarayıcı içinden alınamadığı için eklenti, bilgisayardaki `yt-dlp` ile çalışan küçük bir yardımcıya sorar (videonun kendi altyazıları da buradan gelir). [Node.js](https://nodejs.org) ve `yt-dlp` (`pip install yt-dlp` veya `winget install yt-dlp`) kurulu olmalı. Ardından eklentinin kimliğini `chrome://extensions` sayfasından kopyalayıp kendi PowerShell pencerenizde çalıştırın:
```
powershell -ExecutionPolicy Bypass -File <klasör>\native-host\install.ps1 -ExtensionId <eklenti kimliği>
```
Kaldırmak için aynı komutu `-Uninstall` ile çalıştırın. Klasörü taşırsanız eklenti kimliği değişir; kurulumu yeni kimlikle tekrarlayın.

Kaynaktan çalıştırmak için önce oynatıcı dosyalarını üretin (`cd akilli-oynatici`, `npm install`, `npm run build:ext`), sonra `video-aggregator-extension` klasörünü yükleyin. Sürüm zip'ini `npm run pack:ext` üretir (`akilli-oynatici/dist/`).

## ⌨️ Kısayollar
- `Space`: Oynat / Duraklat (Basılı tutarsanız x2 hızında ileri sarar)
- `F`: Tam Ekran
- `Yön Tuşları`: İleri/Geri sarma (Sol/Sağ) ve Ses seviyesi (Aşağı/Yukarı)
- `G / H`: Manuel Altyazı Senkronizasyonu (-0.5sn / +0.5sn)
- `S`: Ekran görüntüsü · `N` / `Shift+N`: Sonraki / önceki bölüm · `L`: A-B döngüsü
- `J / K`: Ses gecikmesi (-0.1sn / +0.1sn) · `,` / `.`: Kare kare ilerleme · `Enter` veya `→` (basılı tut): Opening/Ending atla · `Ctrl + Sol/Sağ Ok`: Bölüm (chapter) atla

## 🧪 Testler
```
cd akilli-oynatici
npm test
```

## 🛠️ Teknolojik Altyapı
- **Electron.js** & **Node.js**
- **HLS.js** (Yayın çözücü ve Akıllı kurtarma motoru)
- **Web Audio API** (VAD - Akıllı Senkron Motoru)
- **electron-updater** (Otonom Güncelleme Dağıtımı)

---
*Geliştirici:* Arcturus003

