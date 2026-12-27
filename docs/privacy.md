# EchoPlay privacy policy

Last updated: 2026-12-22

EchoPlay is a video player for Windows and Android, with a Chrome extension that opens the video on a web page in
the same player. It has no accounts, no ads and no analytics, and it does not collect personal data.

## What stays on your device

- Watch history, playback positions, the subtitle and audio track you chose for each file, recent folders and
  your settings. They are stored in the app's own data folder on your device, and EchoPlay sends them nowhere. So that
  reinstalling the Android app brings them back, the edition from GitHub keeps a copy in `Documents/EchoPlay`; the one
  from Google Play lets Android include this one file in your phone's own backup to your Google account, if you have
  that backup turned on.
- Screenshots you take, which are saved to your Pictures folder.

## Android: access to your files

The Android app uses the location of a video to find the next episode in the same folder. The
edition from Google Play asks for access to your videos only. The edition from GitHub asks for access to all files,
which it also uses for the copy of your history mentioned above. Your files are not uploaded. For files you pick, Android can remember the grant so you can reopen the video from history.
If the path is unavailable, EchoPlay streams the video on the device through a temporary loopback address.
Providers without random access require a local cache copy. You can cancel that copy during transfer.

## The Chrome extension

The extension notes the addresses of the videos that the pages you visit load, so that it can offer to open them. The
list stays in the browser's memory and is dropped when you leave the page, close the tab or close the browser. When
you open a video, its address, the page's title and the site's address are passed to the player, which requests the
video the way the site does. If you choose to open it in the desktop app, the same details go to the EchoPlay app on
your computer. The extension does not send the addresses you visit or the videos it finds to us or to anyone else;
what goes to the two anime services is described below.

In the edition from GitHub, the address of a YouTube page is passed to the yt-dlp program on your computer, if you
installed that helper. The edition from the Chrome Web Store does not open YouTube videos.

The use of information received from Google APIs will adhere to the Chrome Web Store User Data Policy, including the
Limited Use requirements. The information is used only to open the video you asked for. It is not sold, not used for
advertising and not read by people.

## What EchoPlay sends over the network, and why

To find the intro and outro times of an anime episode, EchoPlay asks two services when the name of the video you open
has an episode number in it. The name comes from the file name, or from the page's title in the Chrome extension.

- AniList gets the series title and the season number.
- AniSkip gets AniList's number for that series, the episode number and the episode's length.

EchoPlay no longer searches for subtitles online: subtitle files come from the video itself or from files you load.

The video itself, file paths, user names and device identifiers are not sent. Like any website, these services see
your IP address when EchoPlay contacts them. Each service has its own privacy policy.

When you open a web address in EchoPlay (for example a link handed over by the EchoPlay browser extension),
the player downloads the video from that address, like any browser would.

The Windows app downloaded from GitHub also checks GitHub for new versions. The editions from the Microsoft Store,
Google Play and the Chrome Web Store are updated by their store and do not do this.

## Contact

Questions about this policy: open an issue at https://github.com/Arcturus003/EchoPlay/issues
