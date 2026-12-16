# EchoPlay privacy policy

Last updated: 2026-12-16

EchoPlay is a video player for Windows. It has no accounts, no ads and no analytics, and it does not collect
personal data.

## What stays on your device

- Watch history, playback positions, the subtitle and audio track you chose for each file, recent folders and
  your settings. They are stored only in the app's own data folder on your computer and are never uploaded.
- Screenshots you take, which are saved to your Pictures folder.

## What EchoPlay sends over the network, and why

To find subtitles and episode information, EchoPlay sends the title of the video you open (taken from its file
name), the season and episode number, and, once found, the IMDb id of the title to these services:

- Subtitle services: OpenSubtitles (through the Stremio add-on), Wyzie, SubSource, SubDL, Gestdown and
  Türkçealtyazı. EchoPlay downloads the subtitle files they return.
- OpenSubtitles also gets the file's size and a short fingerprint (a checksum of its first and last 64 KB), to find
  the subtitle made for exactly that file. The video can't be rebuilt from it.
- Title lookup: Cinemeta (Stremio) and IMDb's title suggestions.
- Anime episode information and intro/outro times: AniList and AniSkip. AniSkip also gets the episode's length.

The video itself, file paths, user names and device identifiers are not sent. Like any website, these services see
your IP address when EchoPlay contacts them. Each service has its own privacy policy.

When you open a web address in EchoPlay (for example a link handed over by the EchoPlay browser extension),
the player downloads the video from that address, like any browser would.

The edition downloaded from GitHub also checks GitHub for new versions. The Microsoft Store edition is updated
by the Store and does not do this.

## Contact

Questions about this policy: open an issue at https://github.com/Arcturus003/EchoPlay/issues
