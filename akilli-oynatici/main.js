const { app, BrowserWindow, ipcMain, dialog, screen, session } = require('electron');
const { autoUpdater } = require('electron-updater');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const streamServer = require('./stream-server');
const mediaTools = require('./media-tools');
const { cancelOtherMasks } = require('./sync-score');
const { createHandlers } = require('./handlers');
const i18n = require('./js/i18n.js');
// Inside the Microsoft Store package (MSIX): the Store updates the app and the package manifest owns echoplay://
const IS_STORE = process.windowsStore === true;

// GPU Donanım Hızlandırması ve Video Çözücü Desteği (H.264, HEVC / H.265 vb.)
app.commandLine.appendSwitch('enable-features', 'PlatformHEVCDecoderSupport');
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');
// A player behind another window (Alt+Tab) must not be treated as hidden: Chromium then suspends the
// paused video, and playing again starts with a stall while the decoder comes back
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.commandLine.appendSwitch('disable-background-media-suspend');

// The installer's shortcuts carry this id; a file opened by double click starts without a shortcut, and
// Windows would then give the process a made-up id: a second taskbar button next to the pinned one, and
// no EchoPlay name/icon in the media flyout. Same value as build.appId in package.json.
if (process.platform === 'win32' && app.isPackaged && !IS_STORE) {
  app.setAppUserModelId('com.vega.echoplay');
  app.setAsDefaultProtocolClient('echoplay');
} else if (process.platform === 'win32' && !IS_STORE && !process.argv.some(a => a.startsWith('--user-data-dir'))) {
  // Run from the project folder (the shortcut starts electron.exe on it): register echoplay:// for that, or the
  // extension's "open in desktop" goes nowhere. Test runs pass their own profile and must not take the link over.
  app.setAsDefaultProtocolClient('echoplay', process.execPath, [app.getAppPath()]);
}

// echoplay:// links come from any web page: parsed in media-tools so a unit test can cover the checks
const { parseProtocolUrl } = mediaTools;

function extractProtocolUrl(args) {
  if (!Array.isArray(args)) return null;
  for (let i = 1; i < args.length; i++) {
    const parsed = parseProtocolUrl(args[i]);
    if (parsed) return parsed;
  }
  return null;
}

// The stream the extension sent last: ffmpeg may read only this URL (subtitle sync), with the site's Referer
let lastRemote = null;
// Computers whose shared folders the user opened a video from: the page may load files from these only
const openedHosts = new Set();
function mediaSource(p) {
  if (typeof p !== 'string' || !/^https?:/i.test(p)) return p;
  return lastRemote && p === lastRemote.url ? lastRemote : null;
}
function dispatchExternalUrl(win, parsed) {
  if (!win || !parsed) return;
  mediaTools.setActiveMedia(parsed.url);
  cancelOtherMasks(parsed.url);
  lastRemote = { url: parsed.url, host: parsed.host, referer: parsed.referer, hls: parsed.type === 'hls' };
  win.webContents.send('open-external-url', parsed);
}

// Tekil Çalışma Kilidi (Single Instance Lock)
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  let mainWindow;
  const TITLE_BAR = { color: '#0e0b0a', symbolColor: '#c9bcab', height: 32 };

  function extractVideoPath(args) {
    if (!args || !Array.isArray(args)) return null;
    for (let i = 1; i < args.length; i++) {
      const arg = args[i];
      if (arg && !arg.startsWith('-')) {
        // Same extension list the player uses for episodes (.mov/.avi/.ts were ignored before)
        const parsedPath = arg.split('?')[0];
        if (mediaTools.VIDEO_EXT.test(parsedPath) || /\.m3u8$/i.test(parsedPath)) {
          return arg;
        }
      }
    }
    return null;
  }

  function openFromArgs(args) {
    const proto = extractProtocolUrl(args);
    if (proto) return dispatchExternalUrl(mainWindow, proto);
    const filePath = extractVideoPath(args);
    if (filePath) { lastRemote = null; mainWindow.webContents.send('open-external-file', filePath); }
  }

  // A file double-clicked while the app is still starting arrives before the page can take it: keep it
  let pageReady = false;
  const pendingArgs = [];
  app.on('second-instance', (event, commandLine) => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      // A first copy started with a hidden-window flag (e.g. by a helper process) never showed its window:
      // every later launch then went to an invisible app
      if (!mainWindow.isVisible()) mainWindow.show();
      mainWindow.focus();
    }
    if (mainWindow && pageReady) openFromArgs(commandLine);
    else pendingArgs.push(commandLine);
  });

  // Smallest normal window; the mini player lowers it and puts it back
  const MIN_W = 605, MIN_H = 475;
  function createWindow () {
    mainWindow = new BrowserWindow({
      width: 1280, height: 720,
      minWidth: MIN_W, minHeight: MIN_H,
      title: 'EchoPlay',
      icon: path.join(__dirname, 'icon.png'),
      backgroundColor: '#0e0b0a',
      // The page draws the title bar (#appTitlebar) so the mini player can drop it; Windows keeps its own buttons
      titleBarStyle: 'hidden',
      titleBarOverlay: TITLE_BAR,
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        nodeIntegration: false,
        contextIsolation: true,
        webSecurity: true,
        backgroundThrottling: false   // timers and media keep full speed while the window is in the background
      }
    });
    mainWindow.setMenuBarVisibility(false);
    mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    // Player warnings and errors go to logs/player.log: a stall the user saw can be looked up afterwards
    const logFile = path.join(app.getPath('userData'), 'logs', 'player.log');
    let logDirReady = false, logQueue = Promise.resolve();
    mainWindow.webContents.on('console-message', (d) => {
      if (d.level !== 'warning' && d.level !== 'error') return;
      const line = `${new Date().toISOString()} ${d.level === 'error' ? 'ERROR' : 'WARN'} ${d.message}\n`;
      logQueue = logQueue.then(async () => {
        if (!logDirReady) { await fs.promises.mkdir(path.dirname(logFile), { recursive: true }); logDirReady = true; }
        const st = await fs.promises.stat(logFile).catch(() => null);
        if (st && st.size > 1e6) await fs.promises.rename(logFile, logFile + '.1').catch(() => {});
        await fs.promises.appendFile(logFile, line);
      }).catch(() => { /* logging must never break the player */ });
    });
    
    // Only the first load: a reloaded page must not reopen the startup file
    mainWindow.webContents.on('did-finish-load', () => {
      if (pageReady) return;
      pageReady = true;
      if (!mainWindow.isVisible()) mainWindow.show();   // started with a hidden-window flag: see second-instance
      for (const args of [process.argv, ...pendingArgs.splice(0)]) openFromArgs(args);
    });

    mainWindow.loadFile('index.html');
  }

  // MSIX may show the GitHub edition's file through the same path (then nothing is copied); this covers a package
  // whose userData differs
  if (IS_STORE) mediaTools.importState(path.join(app.getPath('userData'), 'watch-state.json'), path.join(process.env.APPDATA || '', 'echoplay', 'watch-state.json'));
  // File and media calls live in handlers.js (shared with the Android build); only Electron-specific ones stay here
  const fontCacheDir = path.join(require('node:os').tmpdir(), 'echoplay-fonts');
  const handlers = createHandlers({
    dataDir: app.getPath('userData'),
    picturesDir: app.getPath('pictures'),
    fontDirs: [path.join(process.env.WINDIR || 'C:\\Windows', 'Fonts')],
    fontCacheDir,
    platform: process.platform,
    mediaSource
  });
  for (const [name, fn] of Object.entries(handlers)) {
    ipcMain.handle(name, (_event, ...args) => {
      if (name === 'probe-media' && args[1] !== true) lastRemote = null;   // local file open: drop the previous extension stream's Referer
      if (name === 'probe-media') { try { openedHosts.add(pathToFileURL(args[0]).hostname); } catch {} }
      if (name === 'state-save') return handlers.stateSaveAsync(...args);
      return fn(...args);
    });
  }
  // Sync: the page saves on unload and must not leave before the write is done
  ipcMain.on('state-save', (event, state) => {
    try { event.returnValue = handlers['state-save'](state); }
    catch (err) { console.warn('[EchoPlay] state save failed:', err.message); event.returnValue = false; }
  });
  ipcMain.on('open-path', (_event, filePath) => {
    if (mainWindow && typeof filePath === 'string') {
      fs.promises.access(filePath).then(() => {
        if (!mainWindow || mainWindow.isDestroyed()) return;
        lastRemote = null;
        mainWindow.webContents.send('open-external-file', filePath);
      }).catch(() => {});
    }
  });

  // Mini player: the window itself becomes a small always-on-top player in a screen corner, at the
  // video's aspect ratio (subtitles, ASS and the enhancement keep working, unlike the video-only native PiP).
  // Where the user moved/resized it is kept for next time, if that place is still on a screen.
  let pip = null, lastPipBounds = null;
  // Windows can't remove the overlay buttons at runtime: in the mini player they turn invisible instead
  const HIDDEN_BAR = { color: '#00000000', symbolColor: '#00000000' };
  const onScreen = (b) => screen.getAllDisplays().some(({ workArea: a }) =>
    b.x >= a.x && b.y >= a.y && b.x + b.width <= a.x + a.width && b.y + b.height <= a.y + a.height);
  function setPip(on, aspect) {
    if (!mainWindow || on === !!pip) return !!pip;
    if (on) {
      if (mainWindow.isFullScreen()) mainWindow.setFullScreen(false);
      pip = { bounds: mainWindow.getNormalBounds(), maximized: mainWindow.isMaximized() };
      if (pip.maximized) mainWindow.unmaximize();
      const ratio = aspect > 0.3 && aspect < 4 ? aspect : 16 / 9;
      mainWindow.setMinimumSize(240, 135);
      mainWindow.setMaximizable(false);   // a double click on the drag strip would maximize it
      mainWindow.setAlwaysOnTop(true, 'floating');
      mainWindow.setTitleBarOverlay(HIDDEN_BAR);
      mainWindow.setAspectRatio(ratio);
      if (lastPipBounds && onScreen(lastPipBounds)) mainWindow.setBounds(lastPipBounds);
      else {
        mainWindow.setContentSize(480, Math.round(480 / ratio));
        const area = screen.getDisplayMatching(mainWindow.getBounds()).workArea, [w, h] = mainWindow.getSize();
        mainWindow.setPosition(area.x + area.width - w - 24, area.y + area.height - h - 24);
      }
    } else {
      lastPipBounds = mainWindow.getBounds();
      mainWindow.setAspectRatio(0);
      mainWindow.setAlwaysOnTop(false);
      mainWindow.setTitleBarOverlay(TITLE_BAR);
      mainWindow.setMaximizable(true);
      mainWindow.setMinimumSize(MIN_W, MIN_H);
      mainWindow.setBounds(pip.bounds);
      if (pip.maximized) mainWindow.maximize();
      pip = null;
    }
    mainWindow.webContents.send('pip-changed', !!pip);
    return !!pip;
  }
  // Start-screen "reset everything": watch state, caches and the page's own storage
  ipcMain.handle('reset-all', async () => {
    handlers['reset-all-data']();
    await session.defaultSession.clearStorageData();
    return true;
  });
  ipcMain.handle('set-pip', (_event, on, aspect) => setPip(!!on, Number(aspect)));

  app.whenReady().then(async () => {
    // A playlist, also one from the web, can name files on another computer; Windows would sign in there by itself
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['file://*/*'] }, (details, callback) => {
      const host = new URL(details.url).hostname;
      callback({ cancel: !!host && !openedHosts.has(host) });
    });
    // Attach Referer/Origin for streams handed off from the Chrome extension via echoplay://
    session.defaultSession.webRequest.onBeforeSendHeaders({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
      try {
        const host = new URL(details.url).hostname.toLowerCase();
        // The stream's segments often sit on another host than its playlist: same site, same Referer
        // (the intro/outro lookups are not the stream's: they must not learn the site)
        const excluded = /(^|\.)(anilist\.co|aniskip\.com|github\.com|githubusercontent\.com|localhost)$|^127\.0\.0\.1$/.test(host);
        const ref = lastRemote && (lastRemote.host === host || !excluded) && lastRemote.referer;
        if (ref) {
          details.requestHeaders.Referer = ref + '/';
          details.requestHeaders.Origin = ref;
        }
      } catch {}
      callback({ requestHeaders: details.requestHeaders });
    });

    await streamServer.startServer();
    createWindow();

    // Caches only grow otherwise: keep the newest entries asynchronously after launch
    const ud = app.getPath('userData');
    setTimeout(() => {
      Promise.all([
        mediaTools.pruneCacheAsync(path.join(ud, 'thumbs'), 50),
        mediaTools.pruneCacheAsync(path.join(ud, 'fingerprints'), 200),
        mediaTools.pruneCacheAsync(path.join(ud, 'subtitle-cache'), 200),
        mediaTools.pruneCacheAsync(fontCacheDir, 20)
      ]).catch(e => console.warn('[EchoPlay] cache prune failed:', e.message));
    }, 3000).unref();

    // electron-updater would download the GitHub NSIS setup next to the Store install
    if (!IS_STORE) {
      autoUpdater.autoDownload = false;

      autoUpdater.on('error', (err) => {
        console.error('Update error:', err);
      });

      // The dialogs speak the language the page shows
      const uiLang = () => mainWindow.webContents.executeJavaScript('window.I18n && I18n.lang').catch(() => 'tr');
      autoUpdater.on('update-available', async (info) => {
        if (!mainWindow || mainWindow.isDestroyed()) return;
        const l = await uiLang(), t = (s) => i18n.t(s, l);
        dialog.showMessageBox(mainWindow, {
          type: 'info',
          title: t('Güncelleme var'),
          message: t(`EchoPlay ${info.version} yayınlandı. Şimdi indirilsin mi?`),
          detail: t(`Kurulu sürüm: ${app.getVersion()}`),
          buttons: [t('İndir'), t('Sonra')],
          cancelId: 1
        }).then((result) => {
          if (result.response === 0) {
            autoUpdater.downloadUpdate().catch(err => {
              console.error('Error downloading update:', err);
              if (mainWindow && !mainWindow.isDestroyed()) {
                dialog.showMessageBox(mainWindow, { type: 'warning', title: t('Güncelleme indirilemedi'), message: t('Güncelleme indirilemedi.'), detail: String(err && err.message || err).slice(0, 300) });
              }
            });
          }
        });
      });

      autoUpdater.on('update-downloaded', async (info) => {
        if (!mainWindow || mainWindow.isDestroyed()) return;
        const l = await uiLang(), t = (s) => i18n.t(s, l);
        dialog.showMessageBox(mainWindow, {
          type: 'info',
          title: t('Güncelleme hazır'),
          message: t(`EchoPlay ${info.version} indirildi. Şimdi yeniden başlatılıp kurulsun mu?`),
          detail: t('Sonra derseniz uygulamayı kapattığınızda kurulur.'),
          buttons: [t('Yeniden başlat'), t('Sonra')],
          cancelId: 1
        }).then((result) => {
          if (result.response === 0) {
            autoUpdater.quitAndInstall();
          }
        });
      });

      if (app.isPackaged) {
        autoUpdater.checkForUpdates().catch(err => {
          console.error('Error checking for updates:', err);
        });
      }
    }
  });

  app.on('before-quit', () => {
    mediaTools.setActiveMedia(null);
    cancelOtherMasks();
  });
  app.on('window-all-closed', function () {
    streamServer.stopServer();
    if (process.platform !== 'darwin') app.quit();
  });
}
