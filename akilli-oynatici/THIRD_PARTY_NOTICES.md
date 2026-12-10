# Third-party software in EchoPlay

## FFmpeg (ffmpeg.exe, ffprobe.exe)

EchoPlay ships FFmpeg 9.0.1 ("full" build by gyan.dev) as separate programs in its `bin` folder. This build is
configured with `--enable-gpl --enable-version3` and is licensed under the GNU General Public License, version 3
(https://www.gnu.org/licenses/gpl-3.0.html).

- FFmpeg source code: https://github.com/FFmpeg/FFmpeg/tree/n9.0.1 (and https://ffmpeg.org/download.html)
- The build, its configuration and the sources of the libraries it includes: https://www.gyan.dev/ffmpeg/builds/

FFmpeg is a trademark of Fabrice Bellard, originator of the FFmpeg project.

## Libraries in the player

| Library | License |
|---|---|
| Electron (includes Chromium and Node.js) | MIT; Chromium's notices are in `LICENSES.chromium.html` in the install folder |
| electron-updater (GitHub edition only) | MIT |
| hls.js | Apache-2.0 |
| JASSUB (libass) | MIT (libass: ISC) |
| anime4k-webgpu | MIT |
| Phosphor Icons | MIT |
| Fonts in `vendor/fonts` | SIL Open Font License 1.1 |
