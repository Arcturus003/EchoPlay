const { app, BrowserWindow, ipcMain, dialog } = require('electron');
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

// Tekil Çalışma Kilidi (Single Instance Lock)
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  let mainWindow;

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

  app.on('second-instance', (event, commandLine) => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
      const filePath = extractVideoPath(commandLine);
      if (filePath) {
        mainWindow.webContents.send('open-external-file', filePath);
      }
    }
  });

  function createWindow () {
    mainWindow = new BrowserWindow({
      width: 1280, height: 720,
      title: 'EchoPlay',
      icon: path.join(__dirname, 'icon.png'),
      backgroundColor: '#0f0f13',
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        nodeIntegration: false,
        contextIsolation: true,
        webSecurity: true
      }
    });
    mainWindow.setMenuBarVisibility(false);
    
    mainWindow.webContents.on('did-finish-load', () => {
      const filePath = extractVideoPath(process.argv);
      if (filePath) {
        mainWindow.webContents.send('open-external-file', filePath);
      }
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

  ipcMain.handle('download-subtitle-candidate', async (_event, url, filePath) => {
    return await subtitleSources.downloadCandidate(url, filePath);
  });

  ipcMain.handle('score-subtitle', async (_event, filePath, vtt) => {
    return await subtitleSources.scoreSubtitle(filePath, vtt);
  });

  let isMini = false;
  let oldBounds = null;
  ipcMain.on('toggle-pip', () => {
    if (!mainWindow) return;
    if (isMini) {
      if (oldBounds) mainWindow.setBounds(oldBounds);
      mainWindow.setAlwaysOnTop(false);
      isMini = false;
    } else {
      oldBounds = mainWindow.getBounds();
      mainWindow.setBounds({ width: 480, height: 270 });
      mainWindow.setAlwaysOnTop(true);
      isMini = true;
    }
  });

  app.whenReady().then(async () => {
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
            dialog.showMessageBox(mainWindow, { type: 'warning', title: 'Güncelleme indirilemedi', message: 'Güncelleme indirilemedi.', detail: String(err && err.message || err).slice(0, 300) });
          });
        }
      });
    });

    autoUpdater.on('update-downloaded', (info) => {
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

    autoUpdater.checkForUpdates().catch(err => {
      console.error('Error checking for updates:', err);
    });
  });

  app.on('window-all-closed', function () {
    streamServer.stopServer();
    if (process.platform !== 'darwin') app.quit();
  });
}
