const { app, BrowserWindow, ipcMain, dialog, screen, session } = require('electron');
const { autoUpdater } = require('electron-updater');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const streamServer = require('./stream-server');
const subtitleSources = require('./subtitle-sources');
const mediaTools = require('./media-tools');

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
if (process.platform === 'win32' && app.isPackaged) {
  app.setAppUserModelId('com.vega.echoplay');
  app.setAsDefaultProtocolClient('echoplay');
} else if (process.platform === 'win32' && !process.argv.some(a => a.startsWith('--user-data-dir'))) {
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

const remoteReferers = new Map();
// The stream the extension sent last: ffmpeg may read only this URL (subtitle sync), with the site's Referer
let lastRemote = null;
function mediaSource(p) {
  if (typeof p !== 'string' || !/^https?:/i.test(p)) return p;
  return lastRemote && p === lastRemote.url ? lastRemote : null;
}
function dispatchExternalUrl(win, parsed) {
  if (!win || !parsed) return;
  lastRemote = { url: parsed.url, referer: parsed.referer, hls: parsed.type === 'hls' };
  if (parsed.referer && parsed.host) {
    if (remoteReferers.size >= 50) remoteReferers.delete(remoteReferers.keys().next().value);
    remoteReferers.set(parsed.host, parsed.referer);
  }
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
    if (filePath) mainWindow.webContents.send('open-external-file', filePath);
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

  function createWindow () {
    mainWindow = new BrowserWindow({
      width: 1280, height: 720,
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
    
    // Only the first load: a reloaded page must not reopen the startup file
    mainWindow.webContents.on('did-finish-load', () => {
      if (pageReady) return;
      pageReady = true;
      if (!mainWindow.isVisible()) mainWindow.show();   // started with a hidden-window flag: see second-instance
      for (const args of [process.argv, ...pendingArgs.splice(0)]) openFromArgs(args);
    });

    mainWindow.loadFile('index.html');
  }

  // Yerel m3u8 dosyalarını okuma ve göreceli yolları güvenle mutlak file:// yollarına çevirme
  ipcMain.handle('read-local-m3u8', async (event, filePath) => {
    try {
      // Only playlists: this handler must not become a way to read arbitrary files
      if (typeof filePath !== 'string' || !/\.m3u8$/i.test(filePath) || !fs.existsSync(filePath)) return null;
      const content = fs.readFileSync(filePath, 'utf8');
      const dir = path.dirname(filePath);
      const fixedContent = content.split('\n').map(line => {
        const trimmed = line.trim();
        if (trimmed && !trimmed.startsWith('#') && !trimmed.startsWith('http') && !trimmed.startsWith('file:')) {
          return pathToFileURL(path.join(dir, trimmed)).href;
        }
        return line;
      }).join('\n');
      return 'data:application/vnd.apple.mpegurl;base64,' + Buffer.from(fixedContent).toString('base64');
    } catch (err) {
      console.error('[EchoPlay] Local M3U8 okuma hatası:', err);
      return null;
    }
  });

  ipcMain.handle('probe-media', async (_event, filePath) => {
    return await streamServer.probeMedia(filePath);
  });

  ipcMain.handle('get-transmux-url', async (_event, filePath, audioIndex, startTime, transcodeVideo, audioDelay) => {
    return streamServer.getStreamUrl(filePath, audioIndex, startTime, transcodeVideo, audioDelay);
  });

  ipcMain.handle('has-video-frames', (_event, filePath, from, to) => streamServer.hasVideoFrames(filePath, from, to));

  ipcMain.handle('adjacent-episode', (_event, filePath, step) => mediaTools.adjacentEpisode(filePath, step));
  // The videos next to an open file, for the playlist panel (same order as next/previous)
  ipcMain.handle('list-folder', (_event, filePath) => {
    if (typeof filePath !== 'string' || !fs.existsSync(filePath)) return [];
    const dir = path.dirname(filePath);
    return mediaTools.listVideos(dir).map(n => path.join(dir, n));
  });
  ipcMain.handle('screenshot', (_event, filePath, time) => mediaTools.screenshot(filePath, time, app.getPath('pictures')));
  ipcMain.handle('thumbnails', (_event, filePath) => mediaTools.thumbnails(filePath, app.getPath('userData')));
  ipcMain.handle('skip-times', (_event, filePath, meta, duration) => mediaTools.skipTimes(filePath, meta, duration));
  ipcMain.handle('extract-ass', async (_event, filePath, subtitleIndex) => {
    const r = await mediaTools.extractAss(filePath, subtitleIndex);
    // Fonts go to the renderer as bytes: the subtitle worker can't fetch file:// URLs
    return r && { ass: r.ass, fonts: r.fonts.map(f => fs.readFileSync(f)) };
  });
  // The subtitle font picked in the Altyazı tab, for ASS (libass can't see installed fonts). Only these files.
  const SUB_FONT_FILES = {
    default: ['trebuc', 'trebucbd'], smallcaps: ['trebuc', 'trebucbd'], segoe: ['segoeui', 'segoeuib'], arial: ['arial', 'arialbd'],
    verdana: ['verdana', 'verdanab'], georgia: ['georgia', 'georgiab'], cambria: ['cambria.ttc', 'cambriab'], consolas: ['consola', 'consolab'],
    courier: ['cour', 'courbd'], comic: ['comic', 'comicbd'], script: ['segoesc', 'segoescb']
  };
  ipcMain.handle('system-font', (_event, id) => {
    const dir = path.join(process.env.WINDIR || 'C:\\Windows', 'Fonts');
    return (SUB_FONT_FILES[id] || []).map(n => path.join(dir, n.includes('.') ? n : n + '.ttf'))
      .filter(f => fs.existsSync(f)).map(f => fs.readFileSync(f));
  });
  ipcMain.handle('asset-url', (_event, name) => streamServer.getAssetUrl(name));
  const stateFile = () => path.join(app.getPath('userData'), 'watch-state.json');
  ipcMain.handle('state-load', () => mediaTools.loadState(stateFile()));
  ipcMain.on('state-save', (event, state) => {
    try { mediaTools.saveState(stateFile(), state); } catch (e) { console.warn('[EchoPlay] state save failed:', e.message); }
    event.returnValue = true;
  });
  ipcMain.on('open-path', (_event, filePath) => {
    if (mainWindow && typeof filePath === 'string' && fs.existsSync(filePath)) mainWindow.webContents.send('open-external-file', filePath);
  });

  ipcMain.handle('extract-embedded-subtitle', async (_event, filePath, subtitleIndex) => {
    return await streamServer.extractSubtitle(filePath, subtitleIndex);
  });


  ipcMain.handle('find-subtitles', async (_event, filePath, meta, force) => {
    return await subtitleSources.findSubtitles({ filePath, meta, force, userDataDir: app.getPath('userData') });
  });

  // audio: which audio track (a:N) the user hears; the subtitle is fitted to that one
  const audioArg = (a) => (Number.isInteger(a) && a >= 0 && a < 64 ? a : 0);
  ipcMain.handle('download-subtitle-candidate', async (_event, url, filePath, audio) => {
    return await subtitleSources.downloadCandidate(url, mediaSource(filePath), audioArg(audio));
  });

  ipcMain.handle('score-subtitle', async (_event, filePath, vtt, audio) => {
    return await subtitleSources.scoreSubtitle(mediaSource(filePath), vtt, audioArg(audio));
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
      mainWindow.setMinimumSize(0, 0);
      mainWindow.setBounds(pip.bounds);
      if (pip.maximized) mainWindow.maximize();
      pip = null;
    }
    mainWindow.webContents.send('pip-changed', !!pip);
    return !!pip;
  }
  ipcMain.handle('set-pip', (_event, on, aspect) => setPip(!!on, Number(aspect)));

  app.whenReady().then(async () => {
    // Attach Referer/Origin for streams handed off from the Chrome extension via echoplay://
    session.defaultSession.webRequest.onBeforeSendHeaders({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
      try {
        const host = new URL(details.url).hostname.toLowerCase();
        const ref = remoteReferers.get(host);
        if (ref) {
          details.requestHeaders.Referer = ref + '/';
          details.requestHeaders.Origin = ref;
        }
      } catch {}
      callback({ requestHeaders: details.requestHeaders });
    });

    await streamServer.startServer();
    createWindow();

    // Caches only grow otherwise: keep the newest entries
    const ud = app.getPath('userData');
    try {
      mediaTools.pruneCache(path.join(ud, 'thumbs'), 50);
      mediaTools.pruneCache(path.join(ud, 'subtitle-cache'), 200);
      mediaTools.pruneCache(path.join(require('node:os').tmpdir(), 'echoplay-fonts'), 20);
    } catch (e) { console.warn('[EchoPlay] cache prune failed:', e.message); }

    autoUpdater.autoDownload = false;

    autoUpdater.on('error', (err) => {
      console.error('Update error:', err);
    });

    autoUpdater.on('update-available', (info) => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      dialog.showMessageBox(mainWindow, {
        type: 'info',
        title: 'Güncelleme var',
        message: `EchoPlay ${info.version} yayınlandı. Şimdi indirilsin mi?`,
        detail: `Kurulu sürüm: ${app.getVersion()}`,
        buttons: ['İndir', 'Sonra'],
        cancelId: 1
      }).then((result) => {
        if (result.response === 0) {
          autoUpdater.downloadUpdate().catch(err => {
            console.error('Error downloading update:', err);
            if (mainWindow && !mainWindow.isDestroyed()) {
              dialog.showMessageBox(mainWindow, { type: 'warning', title: 'Güncelleme indirilemedi', message: 'Güncelleme indirilemedi.', detail: String(err && err.message || err).slice(0, 300) });
            }
          });
        }
      });
    });

    autoUpdater.on('update-downloaded', (info) => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      dialog.showMessageBox(mainWindow, {
        type: 'info',
        title: 'Güncelleme hazır',
        message: `EchoPlay ${info.version} indirildi. Şimdi yeniden başlatılıp kurulsun mu?`,
        detail: 'Sonra derseniz uygulamayı kapattığınızda kurulur.',
        buttons: ['Yeniden başlat', 'Sonra'],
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
  });

  app.on('window-all-closed', function () {
    streamServer.stopServer();
    if (process.platform !== 'darwin') app.quit();
  });
}
