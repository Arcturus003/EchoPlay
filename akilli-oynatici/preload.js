const { contextBridge, ipcRenderer, webUtils } = require('electron');
const { pathToFileURL } = require('url');

contextBridge.exposeInMainWorld('electronAPI', {
  isElectron: true,
  // Tests turn off the subtitle search on open: it goes online and would race their own subtitles
  noAutoSubs: process.env.ECHOPLAY_NO_AUTO_SUBS === '1',
  getPathForFile: (file) => {
    try {
      if (webUtils && typeof webUtils.getPathForFile === 'function') {
        return webUtils.getPathForFile(file);
      }
    } catch (e) {
      console.warn('[Preload] getPathForFile hatası:', e);
    }
    return file ? (file.path || '') : '';
  },
  // Mini player on/off (true = on); resolves to the new state. onPiPChanged reports every change.
  setPiP: (on, aspect) => ipcRenderer.invoke('set-pip', on, aspect),
  onPiPChanged: (callback) => ipcRenderer.on('pip-changed', (_event, on) => callback(on)),
  onOpenExternalFile: (callback) => {
    ipcRenderer.on('open-external-file', (_event, filePath) => callback(filePath));
  },
  onOpenExternalUrl: (callback) => {
    ipcRenderer.on('open-external-url', (_event, data) => callback(data));
  },
  toFileUrl: (filePath) => {
    try {
      return pathToFileURL(filePath).href;
    } catch (e) {
      return 'file:///' + filePath.replace(/\\/g, '/');
    }
  },
  readLocalM3u8: (filePath) => ipcRenderer.invoke('read-local-m3u8', filePath),
  probeMedia: (filePath) => ipcRenderer.invoke('probe-media', filePath),
  hasVideoFrames: (filePath, from, to) => ipcRenderer.invoke('has-video-frames', filePath, from, to),
  getTransmuxStreamUrl: (filePath, audioIndex, startTime, transcodeVideo, audioDelay) => ipcRenderer.invoke('get-transmux-url', filePath, audioIndex, startTime, transcodeVideo, audioDelay),
  adjacentEpisode: (filePath, step) => ipcRenderer.invoke('adjacent-episode', filePath, step),
  listFolder: (filePath) => ipcRenderer.invoke('list-folder', filePath),
  screenshot: (filePath, time) => ipcRenderer.invoke('screenshot', filePath, time),
  thumbnails: (filePath) => ipcRenderer.invoke('thumbnails', filePath),
  skipTimes: (filePath, meta, duration) => ipcRenderer.invoke('skip-times', filePath, meta, duration),
  extractAss: (filePath, subtitleIndex) => ipcRenderer.invoke('extract-ass', filePath, subtitleIndex),
  openPath: (filePath) => ipcRenderer.send('open-path', filePath),
  assetUrl: (name) => ipcRenderer.invoke('asset-url', name),
  systemFont: (id) => ipcRenderer.invoke('system-font', id),
  loadState: () => ipcRenderer.invoke('state-load'),
  // sync: the last save before the window closes must be on disk; the periodic ones don't block the page
  saveState: (state, sync) => sync ? ipcRenderer.sendSync('state-save', state) : ipcRenderer.send('state-save', state),
  extractEmbeddedSubtitle: (filePath, subtitleIndex) => ipcRenderer.invoke('extract-embedded-subtitle', filePath, subtitleIndex),
  findSubtitles: (filePath, meta, force, quick) => ipcRenderer.invoke('find-subtitles', filePath, meta, force, quick),
  downloadSubtitleCandidate: (url, filePath, audio) => ipcRenderer.invoke('download-subtitle-candidate', url, filePath, audio),
  scoreSubtitle: (filePath, vtt, audio) => ipcRenderer.invoke('score-subtitle', filePath, vtt, audio),
  readSubtitleFile: (filePath) => ipcRenderer.invoke('read-subtitle-file', filePath)
});

