# Store listing texts

Three stores: Microsoft Store (below), Chrome Web Store and Google Play (further down). Privacy policy URL for all of
them: https://github.com/Arcturus003/EchoPlay/blob/master/docs/privacy.md

# Microsoft Store

Paste these into Partner Center. Screenshots: only openly licensed films (Blender's Sintel, Big Buck Bunny,
Tears of Steel), never commercial films or series. No streaming sites, no site names, no browser windows.

## Türkçe

**Kısa açıklama**
Kendi videolarınız için dosyadaki altyazıyı açan, sesi ve altyazıyı senkronlayan video oynatıcı.

**Açıklama**
EchoPlay, bilgisayarınızdaki MKV, MP4 ve M3U8 dosyalarını oynatır ve izlemenin etrafındaki işleri sizin
yerinize yapar.

- Altyazıyı kendisi açar: videoyu açınca dosyadaki altyazı parçasından önce hatırladığınızı, yoksa arayüz dilindekini, o da yoksa İngilizceyi açar; kendi .srt, .vtt ve .ass dosyanızı da yükleyebilirsiniz.
- Ses ve altyazı senkronu: kayan altyazıyı tek tuşla düzeltin; dosyadaki ses ve altyazı parçaları arasında
  geçiş yapın, seçiminiz sonraki bölümde de hatırlanır.
- Açılış ve kapanışı atlama: anime ve dizilerde jenerikleri tek tuşla geçin.
- Görüntü iyileştirme: düşük çözünürlüklü animelerde keskinleştirme.
- Kaldığınız yerden devam: izleme geçmişi ve konumlar yalnızca bilgisayarınızda tutulur.
- Ekran görüntüsü, bölüm listesi, sonraki bölüme geçiş.

Hesap, reklam ya da veri toplama yoktur. Jenerik sürelerini bulmak için dizi adı ve bölüm bilgisi AniList ve
AniSkip'e gönderilir; videolarınız bilgisayarınızdan çıkmaz.

Ekran görüntüleri: Sintel, © Blender Foundation, durian.blender.org (CC BY 3.0).

## English

**Short description**
A video player for your own files that turns on the subtitles inside them and keeps sound and subtitles in sync.

**Description**
EchoPlay plays the MKV, MP4 and M3U8 files on your computer and takes care of the chores around watching.

- Turns on subtitles by itself: picks the embedded subtitle track: the one you chose before, else one in your interface language, else English. You can load your own
  .srt, .vtt and .ass files.
- Sound and subtitle sync: fix drifting subtitles with one key; switch between the audio and subtitle tracks in
  the file, and the choice carries over to the next episode.
- Skip intros and outros in anime and series with one key.
- Picture enhancement: sharpening for low-resolution anime.
- Resume where you left off: watch history and positions stay on your computer.
- Screenshots, episode list, next episode.

No accounts, no ads, no data collection. To find intro times, the series title and episode details are sent to
AniList and AniSkip; your videos never leave your computer.

Screenshots: Sintel, © Blender Foundation, durian.blender.org (CC BY 3.0).

## Partner Center fields

- Screenshots: `docs/store-screenshots/` (1-4, in order).
- License terms: custom. "EchoPlay is free. It includes FFmpeg, licensed under the GNU GPL version 3; source
  code: https://github.com/FFmpeg/FFmpeg/tree/n9.0.1 and https://www.gyan.dev/ffmpeg/builds/. All notices are in
  THIRD_PARTY_NOTICES.md in the install folder."
- Category: Music & video (Video players).
- Price: free.
- Why `runFullTrust`: "EchoPlay is a desktop (Electron) video player. It runs the FFmpeg programs in its own package
  to read the user's video files and convert formats Windows can't play, and serves the result to its own window over
  127.0.0.1. It needs no administrator rights and changes no system settings."
- Notes for certification: "No sign-in is needed. To test, drag any MP4 or MKV file onto the window, or use the
  file button on the start screen."
- Age rating questionnaire: a utility app. No violence, sexual content, language, drugs or gambling of its own; no
  purchases; users can't talk to each other or share content; no location. It plays the files the user opens.

# Chrome Web Store

Package: `npm run pack:ext-store` in `akilli-oynatici/` makes `dist/EchoPlay-Chrome-Web-Store-<version>.zip`: no YouTube
part and no native helper, manifest at the root. The interface is Turkish, so the listing language is Turkish.

**Kısa açıklama** (manifest'ten gelir)
Web sayfasındaki videoyu EchoPlay oynatıcısında açar: altyazı yükleme, ses ve altyazı senkronu, görüntü ayarları.

**Açıklama**
EchoPlay, açık olan web sayfasındaki videoyu kendi oynatıcısında açar.

- Sayfada video bulunduğunda köşede "EchoPlay'de aç" düğmesi çıkar. Düğmeyi eklenti penceresinden kapatabilirsiniz.
- Kendi .srt, .vtt ve .ass altyazınızı yükleyin, kayan altyazıyı düzeltin.
- Yazı boyutu, renk ve konum gibi altyazı ayarları, hız ve görüntü ayarları.
- Kaldığınız yeri hatırlar; geçmiş yalnızca tarayıcınızda tutulur.
- Kısayol: Alt+Shift+V. Sağ tık menüsünden de açılır.
- Bilgisayarınızda EchoPlay masaüstü uygulaması kuruluysa videoyu oraya gönderebilir.

DRM korumalı videoları ve YouTube videolarını açmaz. Video indirmez. Yalnızca izleme hakkınız olan içerikle kullanın.

**Privacy tab (in English, for the reviewer)**

- Single purpose: "Opens the video on the current web page in the EchoPlay player."
- `webRequest`: "Sees the address of the video stream a page loads, so the player can open it. Requests are not blocked or changed with it."
- `declarativeNetRequest`: "Sends the site's own Referer with the player tab's video requests, as the site does, and lets the player page show the site's embedded player when the stream itself can't be opened. The rules apply only to the player's own page."
- `scripting`: "Looks for the video element on the page when the user asks to open it, and shows the 'open in EchoPlay' button."
- `storage`: "Keeps the found video addresses for the session, and whether the page button is on."
- `contextMenus`: "Right-click entries that open a video, a video link or the page's video."
- `nativeMessaging`: "Optional: hands the video to the EchoPlay desktop app without a browser prompt, if the user installed the helper. Without the helper the extension uses an echoplay:// link."
- Host permission `<all_urls>`: "The user can open a video from any site, and a video's files usually sit on another host than the page."
- Remote code: no. All scripts and the WebAssembly subtitle renderer are in the package.
- Data use: tick "Website content" (the series title in the page's title goes to AniList to find intro times). Nothing
  else leaves the browser. Certify all three statements.
- Test instructions: "1. Open a page with an MP4 or HLS video, for example
  https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8 in https://hlsjs.video-dev.org/demo/, and play it. 2. Click the EchoPlay icon, then
  'Tarayıcıda Aç'. The video opens in the EchoPlay player in a new tab. 'Masaüstünde Aç' needs the Windows app
  from https://github.com/Arcturus003/EchoPlay and can be skipped."

Category: Entertainment. Images: 128x128 icon, 1-5 screenshots of 1280x800, small promo tile 440x280.

# Google Play

Package: `npm run build:play` in `akilli-oynatici/` makes
`android/app/build/outputs/bundle/playRelease/app-play-release.aab`. Give Play App Signing the existing key
(`~/.echoplay-signing/echoplay-release.jks`), so that the GitHub and Play editions can update each other.

**Uygulama adı** (en çok 30 karakter)
EchoPlay: Video Oynatıcı

**Kısa açıklama** (en çok 80 karakter)
Videolarınızı altyazısıyla oynatır, sesi eşitler, kaldığınız yeri hatırlar.

**Tam açıklama**
EchoPlay, telefonunuzdaki videoları oynatır ve izlemenin etrafındaki işleri sizin yerinize yapar.

- MKV, MP4 ve WebM dosyalarını açar. Telefonun çözemediği ses biçimlerini kendisi çevirir.
- Dosyanın içindeki altyazıyı kendisi açar; kendi .srt, .vtt ve .ass dosyanızı da yükleyebilirsiniz. ASS altyazılar kendi stilleriyle görünür.
- Kayan altyazıyı sese göre eşitler.
- Dosyadaki ses ve altyazı dilleri arasında geçiş yapar, seçiminizi sonraki bölümde hatırlar.
- Klasördeki sıradaki bölümü açar, animelerde açılış ve kapanışı atlar.
- Kaldığınız yerden devam eder.

Hesap ve reklam yoktur. Videolarınız telefonunuzdan çıkmaz.

Android 11 ya da üstü ve 64 bit bir telefon gerekir.

**App name (English)**
EchoPlay: Video Player

**Short description (English)**
Plays your videos with their subtitles, fixes sync, resumes where you stopped.

**Full description (English)**
EchoPlay plays the videos on your phone and takes care of the chores around watching.

- Opens MKV, MP4 and WebM files, and converts audio formats the phone can't decode.
- Turns on the subtitles inside the file; you can also load your own .srt, .vtt and .ass files. ASS subtitles keep their own styling.
- Fits drifting subtitles to the sound.
- Switches between the audio and subtitle languages in the file and remembers your choice for the next episode.
- Opens the next episode in the folder and skips anime intros and outros.
- Resumes where you left off.

No accounts and no ads. Your videos never leave your phone.

Needs Android 11 or later and a 64-bit phone.

**Play Console forms**

- Photo and video permissions, why the photo picker is not enough: "EchoPlay is a video player; playing the videos
  stored on the device is its core function. It needs ongoing access to them, not a one-time pick: it lists the videos
  in a folder, opens the next episode by itself, and reopens recent videos where the user stopped. FFmpeg, which reads
  the files, needs their path and seeks in them, so a copy of each multi-gigabyte film is not practical. If the user
  refuses, single videos can still be opened with the system picker."
- Data safety: data is collected and shared: "Files and docs" (the series title read from the file name goes to AniList
  to find intro times). Purpose: app functionality. Not optional, not linked to the user, encrypted in transit. We
  keep nothing, so there is nothing to delete on request.
- Ads: no. App access: no login. Target audience: 18 and over, or 13 and over; not designed for children.
- Content rating questionnaire: as for the Microsoft Store above.
- Category: Video Players & Editors. Contact e-mail: shown publicly.
- Images: 512x512 icon, 1024x500 feature graphic, 2-8 phone screenshots (Sintel only).
- Release path: internal test, then closed test (at least 12 testers opted in for 14 days in a row), then apply for
  production.
