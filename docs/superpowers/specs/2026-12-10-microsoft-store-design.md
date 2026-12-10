# EchoPlay on the Microsoft Store: design

Date: 2026-12-10. Status: approved by the owner.

## Intent

EchoPlay (the Electron desktop player in `akilli-oynatici/`) gets a Microsoft Store edition next to the
GitHub edition. The owner's answers:

- The Store edition is **free**.
- The **GitHub edition stays**: the NSIS setup, its own updater, the GitHub releases with the extension zip
  and the Android APK, all as today.
- **Give up no feature** if at all possible.

## Goals

- One codebase, one version number: each release also produces a Store package (MSIX) from the same commit.
- The Store edition does everything the GitHub edition does: local files and folders, file associations
  (mp4, mkv, m3u8), `echoplay://` links, the Chrome extension's "Masaüstünde Aç", subtitle search with the
  keyed sources, watch history and settings, screenshots.
- Updates for the Store edition come only from the Store.
- The Store package passes certification on the first submission as far as we can control it.

## Non-goals

- Putting the Chrome extension in the Chrome Web Store, or the Android app in Google Play.
- Paid edition, in-app purchases, ads.
- Changing how the GitHub edition installs or updates.
- New player features.

## Anti-goals (a failure even if the package installs)

- A Store build that still runs `electron-updater` (it would download an NSIS setup and leave two installs).
- The extension's "Masaüstünde Aç" silently doing nothing when only the Store edition is installed.
- Watch history and settings looking empty to someone moving from the GitHub edition to the Store edition.
- A Store listing or screenshots that present streaming sites: the listing is about playing the user's own
  files (Store policy on copyright and piracy).

Owner's decision on remote streams: the Store edition keeps playing links handed to it (`echoplay://open`
from the extension, remote m3u8/mp4 URLs), exactly like the GitHub edition. The app only plays a link it is
given; it does not search, list or browse sites, and the extension is not in the Store. Add a Store-only gate
on remote links only if certification rejects the package for it.

## Constraints found in the project

- Packaging is `electron-builder` with `win.target: ["nsis", "dir"]`, `appId com.vega.echoplay`,
  `protocols: echoplay`, `fileAssociations` mp4/mkv/m3u8, `extraResources` for `bin/` (GPL ffmpeg/ffprobe
  9.0.1 "full" build from gyan.dev, ~222 MB each) and `models/`. Installer is ~233 MB.
- `main.js` registers `echoplay://` at runtime with `app.setAsDefaultProtocolClient` (lines ~22-29) and runs
  `electron-updater` against GitHub releases (lines ~231-275).
- The extension's "Masaüstünde Aç" goes through the native messaging host
  (`video-aggregator-extension/native-host/host.js`, installed by the user with `install.ps1`). The host reads
  `HKCU\Software\Classes\echoplay\shell\open\command` and spawns that command, because Chrome blocks an
  external protocol an extension sets on a tab without a click, and the shell asked from Chrome's helper
  process answered "no app for echoplay". The extension falls back to `chrome.tabs.update(tab, link)` only if
  the host doesn't answer at all.
- An MSIX package registers `echoplay://` in its manifest, not under `HKCU\Software\Classes`. So with only the
  Store edition installed, the host's registry lookup fails and it answers "EchoPlay kayıtlı değil".
- MSIX redirects the app's writes to `%APPDATA%` into a per-package location. Existing files in the real
  `%APPDATA%\echoplay` are expected to stay readable from the package (copy-on-write); this must be checked
  on a real install, not assumed.
- Subtitle API keys (Wyzie, SubSource, SubDL) live in gitignored `subtitle-keys.json` and ship inside the app.
- No `LICENSE` file in the repo; ffmpeg is GPL (`--enable-gpl --enable-version3`), shipped as separate
  executables.
- No Windows SDK on this machine; `electron-builder` brings its own MSIX tools (`makeappx`) in its tool bundle.

## Approaches considered

- **A. Second package from the same code (MSIX via electron-builder `appx`). Picked by the owner.**
  The Store build turns off the self-updater and the runtime protocol registration; "Masaüstünde Aç" gets a
  path that works without the registry key. Free (Microsoft signs the package), no special permission to
  ask for.
- B. MSIX with virtualization turned off (`unvirtualizedResources` restricted capability): least code
  change and one shared AppData, but Microsoft must approve the capability and may refuse or delay.
- C. List the existing NSIS setup in the Store as an unpackaged Win32 app: no code change, but the setup
  must be signed with a certificate from a trusted CA (about $100-400 a year, or Azure Trusted Signing at
  about $10 a month).

Correction to what was said in the conversation about A: the extension does **not** need to ask Chrome's
one-time "open EchoPlay?" question. The native host stays and gets a fallback (below), so no feature and no
extra click is lost.

## The design

### 1. Store build target

- Add `appx` to the Windows targets as a separate script (`npm run build:store`), so `npm run build` keeps
  producing exactly today's NSIS setup.
- `appx` config: `identityName`, `publisher` (the `CN=...` Partner Center gives), `publisherDisplayName`,
  `displayName "EchoPlay"`, `applicationId "EchoPlay"`, `languages ["tr-TR", "en-US"]`,
  `backgroundColor` matching the window (`#0e0b0a`). The three identity values come from the owner's Partner
  Center account (see "The owner's part").
- Protocols and file associations come from the existing `protocols` / `fileAssociations` config, which
  electron-builder writes into the MSIX manifest.
- Tile and store logos generated from `icon.png` into `build/appx/` (StoreLogo, Square44x44Logo,
  Square150x150Logo, Wide310x150Logo, SplashScreen, with the scale variants electron-builder expects).
- Version: the MSIX version is the `package.json` version at release time + `.0` (2.0.12 becomes 2.0.12.0).
- Local testing before Partner Center values exist (builder's call): build with a placeholder publisher
  (`CN=EchoPlayTest`), sign with a self-signed test certificate, install with Windows developer mode on; rebuild
  with the real identity values for submission.

### 2. Behaviour inside the Store package

Detected with Electron's `process.windowsStore` (true inside an MSIX package):

- `electron-updater` is not started at all, and nothing in the UI offers a GitHub update.
- `app.setAsDefaultProtocolClient` is skipped (the manifest owns `echoplay://`).
- Everything else runs unchanged: `bin/` ffmpeg/ffprobe from `process.resourcesPath`, the local stream
  server on 127.0.0.1, `userData` at `app.getPath('userData')`.

### 3. "Masaüstünde Aç" with the Store edition

In `native-host/host.js` `openDesktop`: when the registry key is missing (Store edition), launch the link
through Windows protocol activation from the host process, e.g. `explorer.exe "<link>"`. The link check
stays as it is (only `echoplay://open?` links, no quotes or spaces). The extension and its fallback stay as
they are. The GitHub edition keeps today's path (registry command first).

If protocol activation from the host turns out to be blocked as well, the builder reports it before
looking for another route; this is the one point of the design that rests on an untested assumption.

Who has the host (builder's call): the Chrome extension is distributed only through the GitHub release (zip +
`install.ps1`), for both editions; the Store package does not carry `native-host/` or the extension. A
Store-only user who wants the extension takes it from GitHub like everyone else, and then "Masaüstünde Aç"
works through the fallback. The Store listing does not advertise the extension.

When both editions are installed (builder's call): the host keeps today's order, so the registry command (the
GitHub edition) wins and no "which app" prompt appears in the extension flow.

If protocol activation from the host is blocked (builder's call): the agreed plan B is the extension's existing
fallback, `chrome.tabs.update(tab, link)`, which shows Chrome's one-time "open EchoPlay?" question. The host
answers "not handled" instead of an error so that fallback runs. Verify the primary path first.

### 4. History and settings for people switching

Builder's call, because empty history is an anti-goal: build a one-time import instead of relying on MSIX
read-through. On the Store edition's first run, if its own `watch-state.json` does not exist yet and the
GitHub edition's file exists at the real `%APPDATA%\echoplay\watch-state.json`, copy it in. That one file holds
history, positions, per-file subtitle choices, folders and the settings (`prefs`); caches (subtitle cache,
thumbnails) and logs are rebuilt and are not copied. Verify on a real install that the packaged app can read
the real path; if MSIX hides it, report it before choosing another route.

When both editions are installed, they are two apps with separate data after that first read, and both claim
`echoplay://` and the video file types; Windows asks which one to use. This is accepted, not engineered
around.

### 5. Store submission material (in the repo)

- `docs/privacy.md`, linked in Partner Center by its GitHub page
  (`https://github.com/Arcturus003/EchoPlay/blob/master/docs/privacy.md`, which renders the markdown; no Pages
  setup) (builder's call): what the app
  sends over the network (video titles, season/episode and IMDb ids to subtitle services and AniList/AniSkip;
  the subtitle text it downloads), that it keeps watch history only on the device, collects no personal data
  and has no accounts or analytics.
- Third-party notices shipped with the app: ffmpeg's GPL notice and the link to the exact source of the
  bundled build. The Store build keeps the same full GPL ffmpeg (builder's call): the Store accepts GPLv3
  apps that supply their own license terms (GIMP ships there under GPLv3), and an LGPL build would drop
  codecs and filters. Partner Center gets custom license terms that point to the GPL and the source.
- Subtitle keys (builder's call): the Store build ships the same `subtitle-keys.json`. If the owner finds a
  source's terms forbid it, the Store build leaves that source's key out (the source is then skipped, as it
  already is when a key is missing).
- Listing text and screenshots: local playback, subtitles found automatically, audio/subtitle sync, dialogue
  skip, picture enhancement. No streaming sites in text or screenshots.

### 6. Release flow

Each release builds NSIS (as today) and MSIX. The MSIX is **not** attached to the GitHub release (it cannot be
installed outside the Store without sideloading); it is uploaded to Partner Center by hand.

## The owner's part (cannot be done from code)

- Open a Microsoft Partner Center developer account (individual), reserve the name "EchoPlay", and give the
  builder the identity name, publisher `CN` and publisher display name.
- Fill in the age rating questionnaire and the listing in Partner Center; give the privacy policy URL.
- Check that the Wyzie, SubSource and SubDL terms allow use in a free Store app with the key inside the app.

## Left to the builder

- Exact asset sizes and the script that makes them from `icon.png`.
- Where the `process.windowsStore` checks sit in `main.js`, and whether a small helper is clearer.
- The exact protocol-activation command in `host.js` and its test.
- The test certificate's creation and trust steps on this machine.
