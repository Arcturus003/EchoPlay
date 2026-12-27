# Third-party software in EchoPlay

One list for every edition: the Windows app, the Android app (APK), the Chrome extension and the web page.

## FFmpeg in the Windows app (ffmpeg.exe, ffprobe.exe)

EchoPlay ships FFmpeg 9.0.1 ("full" build by gyan.dev) as separate programs in its `bin` folder. This build is
configured with `--enable-gpl --enable-version3` and is licensed under the GNU General Public License, version 3
(https://www.gnu.org/licenses/gpl-3.0.html).

- FFmpeg source code: https://github.com/FFmpeg/FFmpeg/tree/n9.0.1 (and https://ffmpeg.org/download.html)
- The build, its configuration and the sources of the libraries it includes: https://www.gyan.dev/ffmpeg/builds/

FFmpeg is a trademark of Fabrice Bellard, originator of the FFmpeg project.

## FFmpeg and Chromaprint in the Android app (libffmpeg.so, libffprobe.so)

The Android app ships FFmpeg 8.0.1 with Chromaprint 1.5.1 linked into it, as separate programs. Both are licensed
under the GNU Lesser General Public License, version 2.1 or later (https://www.gnu.org/licenses/old-licenses/lgpl-2.1.html).
The build uses no GPL and no non-free parts. Chromaprint includes KissFFT (BSD-3-Clause).

- FFmpeg source code: https://github.com/FFmpeg/FFmpeg/tree/n8.0.1
- Chromaprint source code: https://github.com/acoustid/chromaprint/tree/v1.5.1
- The build script and its configuration: `akilli-oynatici/android-build/ffmpeg/` in https://github.com/Arcturus003/EchoPlay

## Libraries

| Library | License |
|---|---|
| Electron (Windows app; includes Chromium and Node.js) | MIT; Chromium's notices are in `LICENSES.chromium.html` in the install folder |
| electron-updater (Windows app, GitHub edition only) | MIT |
| Capacitor, Capawesome Node.js plugin (Android app) | MIT |
| Node.js for Mobile Apps (Android app) | MIT; Node.js's own notices: https://github.com/nodejs/node/blob/main/LICENSE |
| AndroidX libraries (Android app) | Apache-2.0 |
| hls.js | Apache-2.0 |
| JASSUB (libass) | MIT (libass: ISC) |
| anime4k-webgpu | MIT |
| Phosphor Icons | MIT |
| Fonts in `vendor/fonts` | SIL Open Font License 1.1 |
