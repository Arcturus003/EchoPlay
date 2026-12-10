# EchoPlay Microsoft Store Edition Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The same EchoPlay commit also builds an MSIX for the Microsoft Store that keeps every feature and never self-updates.

**Architecture:** A second electron-builder target (`appx`) behind its own npm script. In the app, `process.windowsStore` turns off the GitHub updater and the runtime protocol registration, and triggers a one-time state import. The Chrome extension's native host falls back to Windows protocol activation when the GitHub edition's registry key is missing.

**Tech Stack:** Electron 44, electron-builder 26 (`appx` target, bundled makeappx/signtool), Node `node:test`, the bundled `bin/ffmpeg.exe` for image resizing, PowerShell `New-SelfSignedCertificate` for the test certificate.

**Spec:** `docs/superpowers/specs/2026-12-10-microsoft-store-design.md`

## Global Constraints

- `npm run build` must keep producing exactly today's NSIS setup and `dir` output; the Store build is `npm run build:store` only.
- Inside the Store package: no `electron-updater` call of any kind, no `app.setAsDefaultProtocolClient`.
- The host's link check stays: only `echoplay://open?` links, no `"` and no whitespace.
- When both editions are installed, the registry command (GitHub edition) wins in the host.
- The MSIX version is `package.json` version + `.0`; the MSIX is never attached to a GitHub release.
- Placeholder identity until the owner gives Partner Center values: `identityName "EchoPlayTest"`, `publisher "CN=EchoPlayTest"`, `publisherDisplayName "EchoPlay"`.
- The test certificate and its password live in `C:\Users\Vega\.echoplay-signing\` (outside the repo, next to the Android key), never committed.
- No new npm dependency.
- Owner rules: no commit, push or release unless the owner asks. Run a test only when the owner asked for tests; otherwise `node --check` on every edited JS file. Never launch or kill the installed EchoPlay.exe; the MSIX sideload test (Task 5) needs the owner's go-ahead because it installs a second app.
- Copy in the listing/privacy text: no streaming site names.

## Review Focus

1. Host running with neither edition registered (no registry key, no MSIX): `explorer.exe echoplay://…` opens Windows' "find an app" dialog instead of an error. Expected: acceptable (the user gets a Windows prompt, not silence); the test pins that the fallback is the explorer command, not an error.
2. Store edition first run when the GitHub edition never ran (no legacy file): the import must do nothing and not create an empty file. Test in Task 2.
3. Store edition later runs after the user cleared history: the import must not bring the old history back. Test in Task 2 (own file exists → no copy).
4. A link with `&` characters through the explorer fallback: passed as one argv entry, no shell. Test in Task 3 asserts the args array.
5. `npm run build` after this change still has no `appx` output and still publishes `latest.yml`. Verified in Task 4 step 5.

---

### Task 1: Store behaviour in main.js

**Files:**
- Modify: `akilli-oynatici/main.js:22-29` (AUMID + protocol registration), `akilli-oynatici/main.js:231-278` (updater block)

**Interfaces:**
- Produces: `const IS_STORE = process.windowsStore === true;` at the top of `main.js`, used by Task 2's call site.

- [ ] **Step 1:** Add `IS_STORE` after the requires. Change the first branch to `if (process.platform === 'win32' && app.isPackaged && !IS_STORE)`; in the Store the package manifest owns the AUMID and `echoplay://`, so neither `setAppUserModelId` nor `setAsDefaultProtocolClient` runs. The `else if` (project-folder run) is unchanged.
- [ ] **Step 2:** Wrap everything from `autoUpdater.autoDownload = false;` through the `checkForUpdates` block in `if (!IS_STORE) { … }`. One-line comment: the Store updates the package; electron-updater would download an NSIS setup and leave two installs.
- [ ] **Step 3:** `node --check main.js` → no output.

No unit test: `process.windowsStore` is set by Electron only inside a real package; Task 5 checks both guards on the installed MSIX.

### Task 2: One-time state import for people switching

**Files:**
- Modify: `akilli-oynatici/media-tools.js` (new export `importState`)
- Modify: `akilli-oynatici/main.js` (call before `createHandlers`)
- Test: `akilli-oynatici/test/unit/media-tools.test.js`

**Interfaces:**
- Produces: `importState(stateFile: string, legacyFile: string): boolean` in `media-tools.js`, exported. Copies `legacyFile` to `stateFile` only when `stateFile` does not exist and `legacyFile` does and the two resolve to different paths; creates `stateFile`'s folder; returns true when it copied. Never throws (a failed copy logs a warning and returns false).
- Consumes: `IS_STORE` from Task 1.

- [ ] **Step 1: Write the failing tests** in `test/unit/media-tools.test.js` (the file already has `fs`, `path`, `tmp` from `../helpers` and `mt = require('../../media-tools')`):

```js
test('importState copies the GitHub edition state once', () => {
    const dir = tmp();
    const legacy = path.join(dir, 'old', 'watch-state.json');
    const own = path.join(dir, 'new', 'watch-state.json');
    fs.mkdirSync(path.dirname(legacy)); fs.writeFileSync(legacy, '{"positions":{"a":5}}');
    assert.strictEqual(mt.importState(own, legacy), true);
    assert.strictEqual(fs.readFileSync(own, 'utf8'), '{"positions":{"a":5}}');
    fs.writeFileSync(own, '{}');                       // user cleared history afterwards
    assert.strictEqual(mt.importState(own, legacy), false);
    assert.strictEqual(fs.readFileSync(own, 'utf8'), '{}');
});
test('importState does nothing without a legacy file or when both paths are the same', () => {
    const dir = tmp();
    const own = path.join(dir, 'new', 'watch-state.json');
    assert.strictEqual(mt.importState(own, path.join(dir, 'missing.json')), false);
    assert.strictEqual(fs.existsSync(own), false);
    assert.strictEqual(mt.importState(own, own), false);
});
```

- [ ] **Step 2:** Run `node --test test/unit/media-tools.test.js` → FAIL, `importState is not a function`.
- [ ] **Step 3:** Implement `importState` in `media-tools.js` and add it to `module.exports`.
- [ ] **Step 4:** In `main.js`, before `createHandlers`, when `IS_STORE`:
  `mediaTools.importState(path.join(app.getPath('userData'), 'watch-state.json'), path.join(process.env.APPDATA || '', 'echoplay', 'watch-state.json'));`
  One-line comment: MSIX may show the GitHub edition's file through the same path (then the paths match and nothing is copied); the copy covers a package whose userData differs.
- [ ] **Step 5:** Run `node --test test/unit/media-tools.test.js` → PASS. `node --check main.js media-tools.js`.

### Task 3: "Masaüstünde Aç" without the registry key

**Files:**
- Modify: `video-aggregator-extension/native-host/host.js` (`openDesktop`, new export `launchCommand`)
- Test: `akilli-oynatici/test/unit/extension.test.js` (next to the `protocolCommand` test, line ~98)

**Interfaces:**
- Produces: `launchCommand(regOutput: string, link: string): { exe: string, args: string[] }` in `host.js`, exported. Returns `protocolCommand(regOutput, link)` when that is not null, else `{ exe: 'explorer.exe', args: [link] }` (Windows protocol activation reaches the MSIX's `echoplay://` registration).

- [ ] **Step 1: Write the failing test:**

```js
test('openDesktop falls back to Windows protocol activation when the registry has no EchoPlay', () => {
    const { launchCommand } = require(HOST);
    const link = 'echoplay://open?url=https%3A%2F%2Fa%2Fb.m3u8&title=x&t=1';
    assert.deepStrictEqual(launchCommand('ERROR: The system was unable to find the specified registry key', link), { exe: 'explorer.exe', args: [link] });
    const installed = '    (Default)    REG_SZ    "C:\\Users\\u\\AppData\\Local\\Programs\\echoplay\\EchoPlay.exe" "%1"';
    assert.deepStrictEqual(launchCommand(installed, link), { exe: 'C:\\Users\\u\\AppData\\Local\\Programs\\echoplay\\EchoPlay.exe', args: [link] });
});
```

- [ ] **Step 2:** Run `node --test test/unit/extension.test.js` → FAIL, `launchCommand is not a function`.
- [ ] **Step 3:** Implement `launchCommand`; in `openDesktop` replace `const cmd = !err && protocolCommand(stdout, link); if (!cmd) return done({ error: … })` with `const cmd = launchCommand(err ? '' : stdout, link);`. The spawn code stays as it is (no shell, `detached`). Update the comment above `PROTOCOL_KEY` with one line: Store edition has no key, so the link goes to Windows protocol activation.
- [ ] **Step 4:** Run `node --test test/unit/extension.test.js` → PASS (the existing "Geçersiz EchoPlay" and `protocolCommand` tests still pass). `node --check` on `host.js`.
- [ ] **Step 5:** `host.js` ships inside the extension zip, so bump `video-aggregator-extension/manifest.json` version 1.13 → 1.14 (release rule: the extension changed) and run `npm run build:ext`.

Plan B (only if Task 5 step 6 shows explorer activation is blocked from Chrome's host): make `openDesktop` answer `{ ok: false, fallback: true }` for the no-key case and confirm the extension's `chrome.tabs.update` path runs on that answer. Report to the owner before doing this.

### Task 4: Store build target and tile assets

**Files:**
- Create: `akilli-oynatici/scripts/appx-assets.js`
- Create (generated, committed): `akilli-oynatici/build/appx/StoreLogo.png` (50×50), `Square44x44Logo.png` (44×44), `Square150x150Logo.png` (150×150), `Wide310x150Logo.png` (310×150), `SplashScreen.png` (620×300), `LargeTile.png` (310×310), `SmallTile.png` (71×71)
- Modify: `akilli-oynatici/package.json` (`scripts.build:store`, `build.appx`, `build.files`)

**Interfaces:**
- Produces: `npm run build:store` → `dist/EchoPlay <version>.appx` (electron-builder's appx naming; set `appx.artifactName` to `${productName}-Store-${version}.${ext}`).

- [ ] **Step 1:** Write `scripts/appx-assets.js`: for each name/size above, run `bin/ffmpeg.exe -y -i icon.png -vf "scale=W:H:force_original_aspect_ratio=decrease,pad=W:H:(ow-iw)/2:(oh-ih)/2:color=0x0e0b0a" build/appx/<name>.png` with `execFileSync` (no shell). Square logos use `color=0x00000000` (transparent, `format=rgba` before pad); wide/splash use the window colour `#0e0b0a`. Run it once with `node scripts/appx-assets.js`; check the seven files exist with the listed sizes (`bin/ffprobe -v error -show_entries stream=width,height -of csv=p=0 <file>`).
- [ ] **Step 2:** In `package.json`:
  - `"build:store": "electron-builder --win appx --publish never"`
  - `build.appx`: `{ "identityName": "EchoPlayTest", "publisher": "CN=EchoPlayTest", "publisherDisplayName": "EchoPlay", "displayName": "EchoPlay", "applicationId": "EchoPlay", "languages": ["tr-TR", "en-US"], "backgroundColor": "#0e0b0a", "artifactName": "${productName}-Store-${version}.${ext}" }`
  - `build.files`: add `"!build/**"` (assets are read by the builder, not shipped in app.asar).
- [ ] **Step 3:** `node -e "require('./package.json')"` → no error.
- [ ] **Step 4:** Run `npm run build:store` (background; it takes minutes). Expected: `dist/EchoPlay-Store-<version>.appx` exists; unsigned is fine here. Check its manifest: `tar -xOf` is not available for appx, so unzip `AppxManifest.xml` with PowerShell `[IO.Compression.ZipFile]` and confirm it has `uap:Protocol Name="echoplay"`, the three `FileType` entries (`.mp4`, `.mkv`, `.m3u8`), `Version="<version>.0"`, and the `build/appx` logos.
- [ ] **Step 5:** Run `npm run build` (background). Expected: NSIS setup + `latest.yml` + blockmap in `dist/`, no new `.appx` from this run.

### Task 5: Test certificate, sideload and checks on a real install

Needs the owner's go-ahead: it trusts a self-signed certificate on this machine and installs a second EchoPlay (the Store edition) next to the GitHub one.

**Files:**
- Create (outside repo): `C:\Users\Vega\.echoplay-signing\store-test.pfx`, `store-test.password`
- Create: `akilli-oynatici/scripts/store-test-cert.ps1` (the steps below, so they can be repeated)

- [ ] **Step 1:** `store-test-cert.ps1`: `New-SelfSignedCertificate -Type Custom -Subject "CN=EchoPlayTest" -KeyUsage DigitalSignature -FriendlyName "EchoPlay Store test" -CertStoreLocation Cert:\CurrentUser\My -TextExtension @("2.5.29.37={text}1.3.6.1.5.5.7.3.3","2.5.29.19={text}")`; random password written to `store-test.password`; `Export-PfxCertificate` to `store-test.pfx`; import the public cert into `Cert:\LocalMachine\TrustedPeople` (needs an elevated prompt: the owner runs that line).
- [ ] **Step 2:** Build signed: `$env:CSC_LINK` = pfx path, `$env:CSC_KEY_PASSWORD` = password file content, `npm run build:store`. Expected: signtool succeeds in the log.
- [ ] **Step 3:** Install: `Add-AppxPackage dist\EchoPlay-Store-<version>.appx` (developer mode or the trusted cert). Expected: "EchoPlay" in the Start menu.
- [ ] **Step 4:** Start the Store edition from the Start menu. Check, and write each result down for the owner:
  - no update dialog and nothing about updates in `%LOCALAPPDATA%\Packages\EchoPlayTest_*\LocalCache\Roaming\echoplay\logs\player.log`;
  - history, positions and settings from the GitHub edition are there (spec §4); if they are not, stop and report;
  - a local mkv plays with sound and subtitles (ffmpeg from `resourcesPath` works in the package);
  - a screenshot lands in Pictures.
- [ ] **Step 5:** Run the fallback command by hand: `explorer.exe "echoplay://open?url=<a URL-encoded local m3u8>"`. Expected: Windows asks which EchoPlay to use (both claim the scheme), and picking the Store edition opens the link in it. Do not remove the GitHub edition's registry key to test this: the owner's shortcut depends on it.
- [ ] **Step 6:** From Chrome with the extension: "Masaüstünde Aç" still opens the GitHub edition (registry wins). The explorer path from Chrome's host is exercised only on a machine/profile without the GitHub edition; if not available, report it as unverified (spec §3 risk).
- [ ] **Step 7:** Uninstall the test package: `Get-AppxPackage EchoPlayTest | Remove-AppxPackage`. Leave the certificate (reused next time).

### Task 6: Store material and release notes

**Files:**
- Create: `docs/privacy.md` (repo root `docs/`, so the GitHub URL in the spec works)
- Create: `akilli-oynatici/THIRD_PARTY_NOTICES.md` (shipped: `build.files` includes it via `**/*`)
- Create: `docs/store-listing.md` (Turkish + English description, feature list, screenshot list)
- Modify: memory file `release-includes-extension.md` (add: `npm run build:store`, MSIX uploaded to Partner Center by hand, not attached to GitHub)

- [ ] **Step 1:** `privacy.md` content, from spec §5: what goes over the network (video title, season/episode, IMDb id to the subtitle services; title to AniList/AniSkip; downloaded subtitle text), watch history stays on the device, no accounts, no analytics, no personal data collected; contact = the GitHub issues page.
- [ ] **Step 2:** `THIRD_PARTY_NOTICES.md`: ffmpeg/ffprobe version from `bin/ffmpeg.exe -version` (first line), "built with --enable-gpl --enable-version3, licensed GPLv3", link to the build's source (gyan.dev release page for that version and the FFmpeg git tag), plus the npm runtime libraries shipped in `vendor/` (hls.js Apache-2.0, jassub MIT, anime4k-webgpu MIT, Phosphor MIT) with their license names. Add a "Lisanslar" link in the app's about/settings only if one already lists versions; otherwise the file in the install folder is enough.
- [ ] **Step 3:** `store-listing.md`: features from spec §5 (local playback, automatic subtitles, audio/subtitle sync, dialogue skip, picture enhancement); no site names; screenshot list = local anime/film files only.
- [ ] **Step 4:** Update the memory file (one line for the Store build step).

---

## Owner's part (not code, from the spec)

Partner Center account, reserving "EchoPlay", giving identity name / publisher CN / publisher display name (then replace the three placeholders in `build.appx`), age rating, privacy URL, and checking Wyzie/SubSource/SubDL terms.
