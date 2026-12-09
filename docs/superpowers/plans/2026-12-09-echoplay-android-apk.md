# EchoPlay Android APK — Uygulama Planı

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** EchoPlay'i masaüstü sürümüne mümkün olduğunca denk bir Android uygulaması (APK) olarak çıkarmak. Telefondaki bir Lord of Mysteries MKV'si (H.264 + E-AC-3 + ASS) masaüstündeki gibi sesli, ses kanalı seçilebilir ve gömülü altyazılı oynamalı.

**Architecture:** Bugünkü arayüz (`index.html`, `js/*.js`) Capacitor ile Android WebView'e paketlenir. Masaüstünde Electron ana sürecinin yaptığı işi telefonda gömülü bir Node.js (nodejs-mobile) yapar. Node, aynı `stream-server.js`, `media-tools.js` ve `subtitle-sources.js` dosyalarını çalıştırır ve telefona göre derlenmiş `ffmpeg`/`ffprobe` ikili dosyalarını çağırır. Arayüz masaüstünde `window.electronAPI` adlı köprüyü kullanıyor. Telefonda aynı adla bir köprü yazılır; bu köprü çağrıları bir RPC kanalıyla Node'a iletir. Böylece arayüz kodu iki platformda da aynı kalır.

**Tech Stack:** Capacitor 8, `@capawesome/capacitor-nodejs` (nodejs-mobile, Node 24), Android NDK ile Docker içinde derlenmiş FFmpeg 8 (arm64-v8a, LGPL, GPL kod yok), JASSUB (zaten var), Android SDK + Gradle (Android Studio'nun JBR'ı).

**Spec:** Ayrı bir spec yok. Kararlar aşağıdaki "Tasarım kararları" bölümünde. Ölçümler bu oturumda Redmi Note 11 Pro (MT6781, Android 13, Chrome 158) üzerinde yapıldı.

## Bilinenler (ölçüldü)

- Telefonun H.264 ve HEVC donanım çözücüleri 2560×1440'a kadar çalışıyor (`c2.mtk.avc.decoder`, `c2.mtk.hevc.decoder`).
- Telefonda **AC3, E-AC-3 ve DTS çözücüsü yok.** Lord of Mysteries'in iki ses kanalı da E-AC-3.
- Lord of Mysteries dosyası: H.264 High 2538×1080, 2× E-AC-3 2.0, 19 ASS altyazı, 21 TTF ek dosya.
- Web sürümü telefonda doğrulandı: dokunma, menüler, altyazı stilleri (kendi çizdiğimiz katmanla), AC3 uyarısı, Anime4K'nın kendini kapatması.
- Telefonda sistem altyazı stili açık: Android'de `<track>` stilleri uygulanmıyor. Bu yüzden altyazıları kendimiz çiziyoruz (`enhance.js` içindeki `startCueOnly`).

## Tasarım kararları

1. **Tek arayüz kodu.** `js/*.js` platformu yalnızca `window.electronAPI` üzerinden görür. Android köprüsü aynı metot adlarını ve dönüş biçimlerini sağlar. `isElectron` alanı Android'de de `true` olur; masaüstü özellikleri bu alana bakarak açılıyor. Platform farkları için `platform: 'android'` alanı eklenir.
2. **Ortak işleyiciler.** `main.js`'teki `ipcMain` işleyicilerinin gövdeleri, Electron'a bağımlı olmayan bir `handlers.js` dosyasına taşınır. Electron ana süreci de Android'deki Node süreci de bu dosyayı çağırır. Platforma özgü değerler (veri klasörü, resimler klasörü, yazı tipi klasörü) parametre olarak verilir.
3. **İkili dosyaların yeri.** Android 10 ve sonrasında uygulama veri klasöründen program çalıştırılamıyor. Bu yüzden `ffmpeg` ve `ffprobe` APK'ya `jniLibs/arm64-v8a/libffmpeg.so` ve `libffprobe.so` adlarıyla konur; `extractNativeLibs=true` ayarlanır. Node bu dosyaları `nativeLibraryDir` içinden çalıştırır. `getBinaryPath(name)` önce `ECHOPLAY_BIN_DIR` ortam değişkenine bakar (`lib<name>.so`), sonra bugünkü sırayı izler.
4. **Dosya erişimi.** Kişisel, mağaza dışı kurulan bir APK olduğu için "Tüm dosyalara erişim" (`MANAGE_EXTERNAL_STORAGE`) izni istenir. ffmpeg dosyayı gerçek yolundan okur (`/storage/emulated/0/...`). Dosya ve klasör seçiminde Android'in kendi seçicisi (SAF) kullanılır, dönen `content://` adresi gerçek yola çevrilir: `primary:` kökü `/storage/emulated/0/`, `XXXX-XXXX:` kökü `/storage/XXXX-XXXX/` olur. Yola çevrilemeyen bir adres gelirse (ör. bulut sağlayıcısı) dosya bugünkü web yoluyla, ffmpeg'siz oynatılır.
5. **Akış sunucusu.** `stream-server.js` değişmeden `127.0.0.1` üzerinde çalışır. Capacitor sayfayı `http://localhost` şemasıyla sunar (`server.androidScheme: 'http'`), böylece `http://127.0.0.1` akışı karışık içerik (mixed content) engeline takılmaz.
6. **Video çevirme.** Telefonda yazılımla H.264 kodlamak çok yavaş, bu yüzden `libx264` yok. WebView HEVC'yi donanımla oynatabildiği için Android'de `hevc` doğrudan aktarılan kodekler listesine girer. Çevrilmesi gereken video (VP9 dışında desteklenmeyen kodekler) için `h264_mediacodec` kodlayıcısı denenir; o da yoksa "Bu video telefonda çevrilemiyor" uyarısı çıkar.
7. **Ses.** E-AC-3, AC3, DTS ve TrueHD masaüstündeki gibi canlı olarak AAC'ye çevrilir (`-c:a aac`). FFmpeg yalnızca LGPL bileşenlerle derlenir.
8. **Kapsam dışı (v1):** Chrome eklentisinden telefona aktarma, Anime4K (cihaz yetmiyor, kendini kapatıyor), otomatik güncelleme (`electron-updater`), Play Store.

## Global Constraints

- Android minSdk 29 (Android 10), targetSdk 35, yalnızca `arm64-v8a`.
- FFmpeg: `--enable-gpl` yok, `--enable-nonfree` yok. Açık olacak çözücüler: `h264,hevc,av1,vp9,aac,ac3,eac3,dca,truehd,mlp,mp3,opus,vorbis,flac,ass,ssa,subrip,webvtt,mov_text`. Açık olacak filtreler: `aresample,arnndn,atrim,scale,select,showwavespic`. Kodlayıcılar: `aac,png,mjpeg,webvtt,ass`, ayrıca `h264_mediacodec` (`--enable-mediacodec --enable-jni`).
- APK boyutu (arm64, release) ≤ 110 MB.
- Masaüstü davranışı değişmez: `npm test` her görevden sonra masaüstünde geçer.
- Arayüz metinleri Türkçe; kod, yorum ve commit mesajları İngilizce.
- Her GitHub release'e APK da eklenir (Chrome eklentisi zip'i gibi).

## Review Focus

1. **İzin reddi:** Kullanıcı "Tüm dosyalara erişim" iznini vermezse uygulama çökmemeli. Dosya web yoluyla (ffmpeg'siz) açılmalı ve izin isteyen bir uyarı çıkmalı.
2. **Arka plan ve geri dönüş:** Uygulama arka plana atılıp dönünce akış devam etmeli. Android Node sürecini öldürürse köprü Node'u yeniden başlatmalı ve video kaldığı yerden yeniden açılmalı.
3. **Türkçe ve boşluklu dosya yolları:** `[Yameii] Lord of Mysteries - S01E01 [...].mkv` ve `ğüşİ` içeren klasörler; SAF yolunun çevrilmesi ile ffmpeg argümanları bunları bozmamalı.
4. **SD kart ve USB bellek:** `XXXX-XXXX:` kökleri ve geri dönülemeyen (`raw:` / bulut) adresler.
5. **Uzun bölümde sarma:** 24 dakikalık bölümde ses-görüntü kayması 100 ms'nin altında kalmalı (masaüstündeki `av-sync` ölçüsü).

---

## Çalışma sırası: telefon bağlı değilken (2026-12-09 güncellemesi)

Telefon USB'den çıkarılacak. İş iki kola ayrılır:

- **Masa kolu (telefonsuz, şimdi):**
  - Task 0.2 Step 1–2 (ffmpeg derlemesi).
  - Task 0.3 Step 1–4 ve 5b (`ECHOPLAY_BIN_DIR`, Node eklentisi, APK'ya gömme). APK'nın derlenmesi doğrulanır.
  - Faz 1 tamamı (masaüstü testleriyle doğrulanır).
  - Faz 2'nin kodu. Doğrulama `npm test` ve APK'nın derlenmesiyle yapılır.
  - Kapı başarısız olursa (ExoPlayer yönü) Faz 1'deki `handlers.js` ayrımı ve Faz 2'deki dosya seçimi, "birlikte aç", geri tuşu ve yaşam döngüsü yine kullanılır. Boşa gidecek iş, Node'a özel RPC katmanıyla sınırlıdır.
- **USB oturumu (kullanıcı "bağladım" deyince, tek seferde):**
  - Task 0.2 Step 3: çözücü listesi telefonda.
  - Task 0.3 Step 5: LoM ölçümleri. Ölçümleri tek komutla alan betik `android-build/measure.sh`, masa kolunda hazırlanır.
  - Task 0.3 Step 6: KAPI.
  - Faz 2'nin telefonda doğrulanan adımları.
  - Task 3.1: kontrol listesi.

## Faz 0 — Fizibilite denemesi (karar kapısı)

Amaç: Pahalı işlere girmeden önce en riskli üç varsayımı telefonda kanıtlamak. Bu fazın kodu atılabilir bir dalda (`spike/android`) yazılır. Faz 1'e yalnızca Task 0.3'teki kapı geçilirse başlanır.

### Task 0.1: Android araç zinciri ve boş Capacitor APK

**Files:**
- Create: `akilli-oynatici/android/` (Capacitor üretir), `akilli-oynatici/capacitor.config.json`
- Modify: `akilli-oynatici/package.json` (devDependencies: `@capacitor/core`, `@capacitor/cli`, `@capacitor/android`; scripts: `"build:android": "node scripts/vendor.js --web && npx cap sync android && cd android && gradlew assembleDebug"`)

**Interfaces:**
- Produces: `capacitor.config.json` içinde `appId: "com.vega.echoplay"`, `webDir: "web-build"`, `server.androidScheme: "http"`.

- [ ] **Step 1:** Android Studio SDK Manager ile `platforms;android-35`, `build-tools;35.0.0`, `cmdline-tools;latest` ve `ndk;27.x` kurulur. `JAVA_HOME` Android Studio'nun `jbr` klasörü olur.
- [ ] **Step 2:** `npx cap init` ve `npx cap add android` çalıştırılır, sonra `npm run build:android`.
  Beklenen: `android/app/build/outputs/apk/debug/app-debug.apk` oluşur.
- [ ] **Step 3:** `adb install -r app-debug.apk`, uygulama açılır.
  Beklenen: Açılış ekranında "Bir video ya da klasör seç, başlayalım" yazar. `chrome://inspect` üzerinden WebView konsolunda hata yoktur.

### Task 0.2: Android için FFmpeg derlemesi

**Files:**
- Create: `akilli-oynatici/android-build/ffmpeg/Dockerfile`, `akilli-oynatici/android-build/ffmpeg/build.sh`
- Output: `akilli-oynatici/android/app/src/main/jniLibs/arm64-v8a/libffmpeg.so`, `libffprobe.so` (git'e girmez; `.gitignore`)

**Interfaces:**
- Produces: Android'de çalışan iki statik PIE ikili dosya. Global Constraints'teki bileşen listesi.

- [ ] **Step 1:** Dockerfile: NDK r27, FFmpeg 8.x kaynak kodu (sürüm ve SHA256 sabit). `build.sh` şu ayarlarla derler: `--target-os=android --arch=aarch64 --enable-cross-compile --disable-everything --enable-pie --enable-static --disable-shared`, ardından Global Constraints'teki çözücü, demuxer (`matroska,mov,mp4,webm,hls,aac,mp3,flac,ogg,wav`), muxer (`mp4,ipod,webvtt,ass,image2,null,wav`), protocol (`file,pipe`) ve filtre listeleri.
- [ ] **Step 2:** `docker build` ve `build.sh` çalıştırılır.
  Beklenen: İki dosya oluşur. `file libffmpeg.so` çıktısında `ELF 64-bit LSB pie executable, ARM aarch64` yazar.
- [ ] **Step 3:** Telefonda deneme: `adb push libffmpeg.so /data/local/tmp/ffmpeg && adb shell chmod 755 /data/local/tmp/ffmpeg && adb shell /data/local/tmp/ffmpeg -hide_banner -decoders | grep -E "eac3|ac3|dca"`.
  Beklenen: Üç çözücü de listelenir.

### Task 0.3: Gömülü Node + ffmpeg ile Lord of Mysteries oynatma (karar kapısı)

**Files:**
- Modify: `akilli-oynatici/package.json` (`@capawesome/capacitor-nodejs`)
- Create: `akilli-oynatici/android-node/main.js` (deneme: yalnızca `streamServer.startServer()` ve tek bir `getStreamUrl` çağrısı)
- Modify: `akilli-oynatici/stream-server.js:7-20` (`getBinaryPath` içinde `ECHOPLAY_BIN_DIR`)

**Interfaces:**
- Consumes: Task 0.1'in APK'sı, Task 0.2'nin ikili dosyaları.
- Produces: `getBinaryPath(name: string): string`. `process.env.ECHOPLAY_BIN_DIR` varsa `path.join(dir, 'lib' + name + '.so')` döner.

- [ ] **Step 1: Failing test** — yeni `test/unit/stream-server.test.js` (sunucu başlatmaz; `require('../../stream-server.js').getBinaryPath`):
  ```js
  test('getBinaryPath uses ECHOPLAY_BIN_DIR when set', () => {
      process.env.ECHOPLAY_BIN_DIR = '/data/app/x/lib/arm64';
      assert.strictEqual(getBinaryPath('ffmpeg'), path.join('/data/app/x/lib/arm64', 'libffmpeg.so'));
      delete process.env.ECHOPLAY_BIN_DIR;
  });
  ```
- [ ] **Step 2:** `node --test test/unit/stream-server.test.js` çalışır. Beklenen: FAIL.
- [ ] **Step 3:** `getBinaryPath` içine ilk kontrol olarak `ECHOPLAY_BIN_DIR` eklenir.
- [ ] **Step 4:** Test PASS olur, `npm test` masaüstünde geçer.
- [ ] **Step 5:** Deneme: Lord of Mysteries S01E01 telefona kopyalanır (`/sdcard/Movies/EchoTest/`). Node yolu sabit kodlanmış olarak açar. Aşağıdakiler ölçülür ve plana yazılır:
  - Ses: İngilizce kanal (a:1) duyuluyor mu? `webkitAudioDecodedByteCount > 0` olmalı.
  - Ses-görüntü kayması: 0, 600 ve 1300. saniyede < 100 ms olmalı.
  - 10 dakikalık oynatmada CPU yükü, pil yüzdesi kaybı ve cihaz sıcaklığı (`adb shell dumpsys battery`, `top -n 1`).
  - JASSUB: `extractAss` ile 0. ASS kanalı ve yazı tipleri yüklenince 1080p'de kare kaybı < %5 olmalı.
- [ ] **Step 5b:** `@capawesome/capacitor-nodejs` ücretsiz kurulamıyorsa (sponsor erişimi isterse) yerine `@choreruiz/capacitor-node-js` (Node 18) kullanılır. Hangisinin seçildiği plana yazılır; Node 18'de `worker_threads` ve `fetch` çalıştığı (`run-pure.js`, `subtitle-sources.js`) bu adımda denenir.
- [ ] **Step 6 (KAPI):** Kullanıcıya ölçümler gösterilir. Ses yoksa, kayma > 100 ms ise veya JASSUB kare kaybı > %20 ise Faz 1'e geçilmez. O durumda plan "ExoPlayer + ffmpeg ses eklentisi" yönünde yeniden yazılır.
- [ ] **Step 7:** Commit (`spike/android` dalında).

---

## Faz 1 — Ortak çekirdek

### Task 1.1: `handlers.js` — Electron'dan bağımsız işleyiciler

**Files:**
- Create: `akilli-oynatici/handlers.js`
- Modify: `akilli-oynatici/main.js:138-274` (işleyici gövdeleri `handlers.js`'e taşınır; `ipcMain.handle(name, (_e, ...a) => handlers[name](...a))`)
- Test: `akilli-oynatici/test/unit/handlers.test.js`

**Interfaces:**
- Produces: `createHandlers(env: { dataDir: string, picturesDir: string, fontDirs: string[], platform: 'win32'|'android' }): Record<string, (...args) => any>`. Anahtarlar preload'daki kanal adlarıyla aynıdır: `'probe-media'`, `'get-transmux-url'`, `'has-video-frames'`, `'adjacent-episode'`, `'list-folder'`, `'screenshot'`, `'thumbnails'`, `'skip-times'`, `'extract-ass'`, `'system-font'`, `'asset-url'`, `'state-load'`, `'state-save'`, `'extract-embedded-subtitle'`, `'find-subtitles'`, `'download-subtitle-candidate'`, `'read-subtitle-file'`, `'score-subtitle'`, `'read-local-m3u8'`.
- `set-pip` ve `open-path` Electron'a özgüdür, `main.js`'te kalır.

- [ ] **Step 1: Failing test:** `createHandlers({ dataDir: tmp, picturesDir: tmp, fontDirs: [], platform: 'android' })` çağrılır. Sonra `'state-save'` ile `{ positions: { a: 1 }, history: [] }` kaydedilir ve `'state-load'` aynı nesneyi döndürür. Ayrıca `Object.keys(h).sort()` yukarıdaki listeye eşit olmalı.
- [ ] **Step 2:** Test FAIL (modül yok).
- [ ] **Step 3:** Gövdeler taşınır. `system-font`, `fontDirs` içindeki ilk eşleşen dosyayı okur. Windows'ta `[%WINDIR%\Fonts]`, Android'de `['/system/fonts']`.
- [ ] **Step 4:** Yeni test ve tüm `npm test` PASS.
- [ ] **Step 5:** Commit `refactor: move IPC handler bodies to handlers.js`.

### Task 1.2: Android'de kodek kuralları

**Files:**
- Modify: `akilli-oynatici/stream-server.js:28-29, 117` (`SUPPORTED_VIDEO_CODECS`, `needsVideoTranscode`)
- Test: `akilli-oynatici/test/unit/stream-server.test.js` (Task 0.3'te oluşturuldu)

**Interfaces:**
- Produces (ve `module.exports`'a eklenir): `videoNeedsTranscode(codec: string, platform: string): boolean`. `platform === 'android'` iken `hevc` için `false`.

- [ ] **Step 1: Failing test:**
  ```js
  assert.strictEqual(videoNeedsTranscode('hevc', 'android'), false);
  assert.strictEqual(videoNeedsTranscode('hevc', 'win32'), true);
  assert.strictEqual(videoNeedsTranscode('h264', 'android'), false);
  assert.strictEqual(videoNeedsTranscode('mpeg4', 'android'), true);
  ```
- [ ] **Step 2–4:** FAIL, uygulama, PASS. `probe` sonucu bu fonksiyonu kullanır.
- [ ] **Step 5:** Video çevirme yolu Android'de `-c:v h264_mediacodec` dener. Kodlayıcı yoksa (`ffmpeg -encoders` çıktısında geçmiyorsa) `probe` sonucuna `videoUnsupported: true` eklenir. Commit.

## Faz 2 — Android kabuğu

### Task 2.1: Node giriş noktası ve RPC

**Files:**
- Create: `akilli-oynatici/android-node/main.js`, `akilli-oynatici/android-node/package.json`
- Create: `akilli-oynatici/js/android-bridge.js`
- Modify: `akilli-oynatici/index.html` (`android-bridge.js`, `features.js`'ten önce yüklenir; yalnızca `window.Capacitor?.getPlatform() === 'android'` iken etkin olur)
- Test: `akilli-oynatici/test/unit/android-bridge.test.js`

**Interfaces:**
- Consumes: `createHandlers` (Task 1.1).
- Produces:
  - Kanal adı `'rpc'`. İstek `{ id: number, method: string, args: any[] }`, yanıt `{ id, ok: true, value } | { id, ok: false, error: string }`.
  - Node tarafı `'event'` kanalıyla `{ name: 'open-external-file' | 'open-external-url', data }` gönderir.
  - `window.electronAPI` preload'daki bütün metotları içerir. Ek alanlar: `isElectron: true`, `platform: 'android'`, `getPathForFile(file) → file.__androidPath || ''`, `toFileUrl(p) → 'file://' + p`.

- [ ] **Step 1: Failing test:** Sahte bir kanalla (`send` yakalar, `on` sahte yanıt döner) `api.probeMedia('/x.mkv')` çağrılır. Gönderilen istek `{ id: 1, method: 'probe-media', args: ['/x.mkv'] }` olmalı. `{ id: 1, ok: false, error: 'boom' }` yanıtı gelince promise `'boom'` hatasıyla reddedilmeli. `saveState(s, true)` beklemeden (fire-and-forget) gönderilmeli.
- [ ] **Step 2–4:** FAIL, uygulama, PASS.
- [ ] **Step 5:** `android-node/main.js`, `createHandlers({ dataDir: <nodejs-mobile datadir>, picturesDir: '/storage/emulated/0/Pictures/EchoPlay', fontDirs: ['/system/fonts'], platform: 'android' })` ile başlar. `ECHOPLAY_BIN_DIR` değeri Java tarafından ortam değişkeni olarak verilir.
- [ ] **Step 6:** Telefonda: menüden yerel bir dosya açılınca `probeMedia` yanıt verir ve ses kanalı listesi dolar. Commit.

### Task 2.2: Dosya ve klasör seçimi, izinler

**Files:**
- Create: `akilli-oynatici/android/app/src/main/java/com/vega/echoplay/FilesPlugin.java`
- Modify: `AndroidManifest.xml` (`MANAGE_EXTERNAL_STORAGE`, `requestLegacyExternalStorage`)
- Modify: `akilli-oynatici/js/player-main.js` (Android'de "Dosya seç" ve "Klasör seç" eklentiyi çağırır)
- Test: `akilli-oynatici/test/unit/saf-path.test.js` (yol çevirme mantığı JS'te: `js/saf-path.js`)

**Interfaces:**
- Produces:
  - `safToPath(docId: string): string | null`. `"primary:Movies/LoM/E01.mkv"` → `"/storage/emulated/0/Movies/LoM/E01.mkv"`, `"1A2B-3C4D:Anime/x.mkv"` → `"/storage/1A2B-3C4D/Anime/x.mkv"`, `"raw:/storage/emulated/0/Download/a.mkv"` → `"/storage/emulated/0/Download/a.mkv"`, `"msf:123"` → `null`.
  - `FilesPlugin.pickFile() → { docId, name }`, `FilesPlugin.pickFolder() → { docId }`, `FilesPlugin.hasAllFilesAccess() → boolean`, `FilesPlugin.requestAllFilesAccess()`.

- [ ] **Step 1: Failing test:** Yukarıdaki dört örnek ve Türkçe karakterli `"primary:Dizi/Ölüm Notu/Bölüm 1.mkv"`.
- [ ] **Step 2–4:** FAIL, uygulama, PASS.
- [ ] **Step 5:** İzin yoksa açılış ekranında "Videoları açabilmek için dosya erişimine izin ver" düğmesi görünür ve `requestAllFilesAccess` çağrılır. İzin verilmezse dosya bugünkü web yoluyla açılır (Review Focus 1).
- [ ] **Step 6:** Telefonda Lord of Mysteries klasörü seçilir. Sıradaki bölüm butonu ve kaydedilmiş seriler çalışır. Commit.

### Task 2.3: "Birlikte aç", geri tuşu, ekranın açık kalması

**Files:**
- Modify: `AndroidManifest.xml` (`ACTION_VIEW` intent-filter: `video/*`, `application/x-matroska`)
- Modify: `MainActivity.java` (gelen intent'in yolunu Node'a `open-external-file` olayı olarak iletir)
- Modify: `akilli-oynatici/js/player-main.js` (Android geri tuşu: menü açıksa menüyü kapatır, tam ekrandaysa tam ekrandan çıkar, oynatıcıdaysa açılış ekranına döner)

- [ ] **Step 1:** Dosya yöneticisinde bir MKV'ye uzun basılıp "Birlikte aç → EchoPlay" seçilir. Beklenen: Uygulama açılır ve video oynar. Uygulama zaten açıksa aynı pencerede oynar.
- [ ] **Step 2:** Oynatırken ekran kararmaz (`FLAG_KEEP_SCREEN_ON` yalnızca oynarken açıktır).
- [ ] **Step 3:** Geri tuşu yukarıdaki sırayla çalışır. Commit.

### Task 2.4: Yaşam döngüsü (Review Focus 2)

**Files:**
- Modify: `akilli-oynatici/js/android-bridge.js` (Node yanıt vermezse yeniden başlatma)
- Modify: `akilli-oynatici/js/player-main.js` (`resume` olayında akış URL'si ölmüşse `currentTime` konumundan yeniden açar)

- [ ] **Step 1: Failing test** (`android-bridge.test.js`): Sahte kanal 5 sn yanıt vermezse `restartNode` çağrılır ve bekleyen istek yeniden gönderilir.
- [ ] **Step 2–4:** FAIL, uygulama, PASS.
- [ ] **Step 5:** Telefonda 10 dakika arka planda bekletilir, dönünce video kaldığı yerden devam eder. Commit.

## Faz 3 — Özellik eşitliği doğrulaması

### Task 3.1: Telefonda uçtan uca kontrol listesi

**Files:**
- Create: `akilli-oynatici/test/android/checklist.md` (her madde: adım, beklenen, sonuç)
- Create: `akilli-oynatici/scripts/android-cdp.mjs` (bu oturumdaki `cdp.mjs` aracının kalıcı hâli: `adb forward` + Runtime.evaluate + dokunma olayları)

- [ ] **Step 1:** Aşağıdaki her madde Lord of Mysteries ve `sandbox-test/test-videos` kliplerinde denenir, sonuçlar listeye yazılır:
  - Ses kanalı değiştirme (Çince ↔ İngilizce)
  - Gömülü ASS (CR ve Moodisubs) + yazı tipleri
  - Otomatik altyazı arama (TürkçeAltyazı dahil) ve sese göre eşitleme
  - Opening atlama (ses parmak izi)
  - Önizleme küçük resimleri ve ekran görüntüsü (`Pictures/EchoPlay`)
  - Kaldığın yerden devam, kayıtlı seriler, sonraki bölüm
  - Gece modu, ekolayzır, görüntü filtreleri
  - Ses gecikmesi (J/K yerine menü)
  - Review Focus 3–5
- [ ] **Step 2:** Başarısız her madde için ayrı bir görev açılır ve bu plana eklenir. Commit.

## Faz 4 — Dağıtım

### Task 4.1: İmzalı release APK ve GitHub release

**Files:**
- Create: `akilli-oynatici/scripts/pack-apk.js` (`gradlew assembleRelease`, çıktı `dist/EchoPlay-<version>.apk`)
- Modify: `akilli-oynatici/package.json` (`"pack:apk"`)
- Anahtar: `~/.echoplay/release.keystore`. Depoya girmez, şifresi ortam değişkeninden okunur.

- [ ] **Step 1:** `npm run pack:apk` çalışır. Beklenen: APK ≤ 110 MB, `apksigner verify` geçer.
- [ ] **Step 2:** Release adımına APK eklenir (Chrome eklentisi zip'inin yanına). Commit.
