// The renderer's file and media calls, free of Electron. Desktop main.js wires them to ipcMain;
// the Android Node side (android-node/) answers the same names over the Capacitor bridge.
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const streamServer = require('./stream-server');
const syncScore = require('./sync-score');
const mediaTools = require('./media-tools');

// The subtitle font picked in the Altyazı tab, for ASS (libass can't see installed fonts). Only these files.
const SUB_FONT_FILES = {
    default: ['trebuc', 'trebucbd'], smallcaps: ['trebuc', 'trebucbd'], segoe: ['segoeui', 'segoeuib'], arial: ['arial', 'arialbd'],
    verdana: ['verdana', 'verdanab'], georgia: ['georgia', 'georgiab'], cambria: ['cambria.ttc', 'cambriab'], consolas: ['consola', 'consolab'],
    courier: ['cour', 'courbd'], comic: ['comic', 'comicbd'], script: ['segoesc', 'segoescb']
};

// Without a mediaSource from main, ffmpeg may read local files only (no URL from a web page)
const localOnly = (p) => (typeof p === 'string' && /^https?:/i.test(p) ? null : p);

// audio: which audio track (a:N) the user hears; the subtitle is fitted to that one
const audioArg = (a) => (Number.isInteger(a) && a >= 0 && a < 64 ? a : 0);

// This install's state (a) with an older copy (b): lists by key, newest first; a wins on the same key
function mergeState(a, b) {
    const union = (x = [], y = [], id, cap) => {
        const seen = new Set(), out = [];
        for (const e of [...x, ...y]) if (e && !seen.has(e[id])) { seen.add(e[id]); out.push(e); }
        return out.sort((p, q) => (q.ts || 0) - (p.ts || 0)).slice(0, cap);
    };
    const m = { ...b, ...a,
        positions: { ...(b.positions || {}), ...(a.positions || {}) },
        history: union(a.history, b.history, 'key', 100),
        subs: { ...(b.subs || {}), ...(a.subs || {}) } };
    if (a.folders || b.folders) m.folders = union(a.folders, b.folders, 'dir', 6);
    if (a.prefs || b.prefs) m.prefs = { ...(b.prefs || {}), ...(a.prefs || {}) };
    return m;
}

/**
 * @param {{ dataDir: string, picturesDir: string, fontDirs: string[], platform: string,
 *           mediaSource?: (p: string) => any, backupFile?: string, fontCacheDir?: string }} env
 *   backupFile: a second copy of the state outside dataDir (Android: Documents/, which survives
 *   an uninstall). Merged into the state once, then updated periodically and on exit.
 */
function createHandlers({ dataDir, picturesDir, fontDirs, mediaSource = localOnly, backupFile, platform, fontCacheDir = path.join(dataDir, 'echoplay-fonts') }) {
    const stateFile = path.join(dataDir, 'watch-state.json');
    // The backup is written only after it was read in: never overwrite a backup this install hasn't
    // merged (e.g. before all-files access is granted it can't be read). The flag lives in the state file.
    let backupMerged = !backupFile, pendingReset = false, backupAccessible = false;
    const fonts = new Map();
    let revision = 0, lastBackup = 0, backupTimer;
    function invalidateSaves() {
        clearTimeout(backupTimer);
        lastBackup = 0;
        revision++;
    }
    function saveBackup(state) {
        fs.mkdirSync(path.dirname(backupFile), { recursive: true });
        mediaTools.saveState(backupFile, state);
    }
    async function saveBackupAsync(state, version) {
        await fs.promises.mkdir(path.dirname(backupFile), { recursive: true });
        if (version !== revision || !backupFile || pendingReset) return;
        await mediaTools.saveStateAsync(backupFile, state);
        if (version === revision) lastBackup = Date.now();
    }
    function finishReset(state) {
        if (!backupAccessible) return 'pending';
        try {
            saveBackup(state);
            mediaTools.saveState(stateFile, { ...state, backupMerged: true });
            backupMerged = true;
            pendingReset = false;
            return true;
        } catch (e) {
            console.warn('[EchoPlay] backup reset pending:', e.message);
            return 'pending';
        }
    }
    const handlers = {
        // Local m3u8: relative segment paths become absolute file:// URLs
        'read-local-m3u8': (filePath) => {
            try {
                // Only playlists: this handler must not become a way to read arbitrary files
                if (typeof filePath !== 'string' || !/\.m3u8$/i.test(filePath) || !fs.existsSync(filePath)) return null;
                const content = fs.readFileSync(filePath, 'utf8');
                const dir = path.dirname(filePath);
                const abs = (u) => {
                    if (/^(https?|file|data):/i.test(u)) return u;
                    // Playlists saved from the web hold URLs ("seg%201.ts", "a.ts?x=1"), unless a file really has that name
                    if (!fs.existsSync(path.resolve(dir, u))) {
                        u = u.split('?')[0];
                        try { u = decodeURIComponent(u); } catch (e) {}   // a lone "%" is part of the name
                    }
                    return pathToFileURL(path.resolve(dir, u)).href;
                };
                const fixedContent = content.split('\n').map(line => {
                    const trimmed = line.trim();
                    // Tags name files too: the init segment (EXT-X-MAP), the key, separate audio
                    if (trimmed.startsWith('#')) return line.replace(/URI="([^"]+)"/g, (m, u) => `URI="${abs(u)}"`);
                    return trimmed ? abs(trimmed) : line;
                }).join('\n');
                return 'data:application/vnd.apple.mpegurl;base64,' + Buffer.from(fixedContent).toString('base64');
            } catch (err) {
                console.error('[EchoPlay] Local M3U8 okuma hatası:', err);
                return null;
            }
        },
        'probe-media': (filePath, waitForEnd = false) => {
            if (waitForEnd === true) return streamServer.probeMedia(filePath, true);
            mediaTools.setActiveMedia(filePath);
            syncScore.cancelOtherMasks(filePath);
            return streamServer.probeMedia(filePath, false);
        },
        'get-transmux-url': (filePath, audioIndex, startTime, transcodeVideo, audioDelay) =>
            streamServer.getStreamUrl(filePath, audioIndex, startTime, transcodeVideo, audioDelay),
        'has-video-frames': (filePath, from, to) => streamServer.hasVideoFrames(filePath, from, to),
        'adjacent-episode': (filePath, step) => mediaTools.adjacentEpisode(filePath, step),
        // The videos next to an open file, for the playlist panel (same order as next/previous)
        'list-folder': async (filePath) => {
            if (typeof filePath !== 'string' || /^(https?|content):/i.test(filePath)) return [];
            // A folder itself comes from the Android folder picker
            const st = await fs.promises.stat(filePath).catch(() => null);
            if (!st) return [];
            const dir = st.isDirectory() ? filePath : path.dirname(filePath);
            return (await mediaTools.listVideos(dir)).map(n => path.join(dir, n));
        },
        'screenshot': (filePath, time) => mediaTools.screenshot(filePath, time, picturesDir),
        'thumbnails': (filePath, duration) => mediaTools.thumbnails(filePath, dataDir, duration),
        'skip-times': (filePath, meta, duration) => mediaTools.skipTimes(filePath, meta, duration, dataDir),
        'extract-ass': async (filePath, subtitleIndex) => {
            const r = await mediaTools.extractAss(filePath, subtitleIndex, fontCacheDir, dataDir, platform === 'android' ? 3 : undefined);
            // Fonts go to the renderer as bytes: the subtitle worker can't fetch file:// URLs.
            // Android: paths, the page fetches them from Node's file server. Bytes would cross the bridge as
            // one JSON string, and an MKV's fonts (37 MB on Lord of Mysteries) ran the app out of memory.
            return r && { ass: r.ass, fonts: platform === 'android' ? r.fonts : await Promise.all(r.fonts.map(f => fs.promises.readFile(f))) };
        },
        'system-font': async (id) => {
            if (typeof id !== 'string' || !Object.hasOwn(SUB_FONT_FILES, id)) return [];
            if (!fonts.has(id)) {
                const read = Promise.all(SUB_FONT_FILES[id].map(async n => {
                    for (const dir of fontDirs) {
                        try { return await fs.promises.readFile(path.join(dir, n.includes('.') ? n : n + '.ttf')); }
                        catch (e) { if (e.code !== 'ENOENT') throw e; }
                    }
                })).then(files => files.filter(Boolean));
                fonts.set(id, read);
                read.catch(() => fonts.delete(id));
            }
            return fonts.get(id);
        },
        'asset-url': (name) => streamServer.getAssetUrl(name),
        // canRead: false when Android hasn't given file access yet. A backup then looks missing
        // (ENOENT) even when it is there, so it must not count as merged and be overwritten.
        'state-load': (canRead = true, documentsBackup = true) => {
            // Play uses Android system backup only. GitHub may temporarily lack permission.
            if (!documentsBackup) { invalidateSaves(); backupFile = null; }
            let s = mediaTools.loadState(stateFile);
            if (!backupFile) return s;
            backupMerged = !!s.backupMerged;
            backupAccessible = canRead;
            pendingReset = !!s.pendingReset;
            delete s.pendingReset;
            if (pendingReset) {
                // Never import a pre-reset backup, even after a restart or another local save.
                delete s.backupMerged;
                finishReset(s);
            } else if (!backupMerged) {
                let text = null;
                try { text = fs.readFileSync(backupFile, 'utf8'); }
                catch (e) { backupMerged = canRead && e.code === 'ENOENT'; }
                if (text !== null) {
                    try { s = mergeState(s, mediaTools.parseWatchState(text)); backupMerged = true; }
                    catch { backupMerged = false; }   // keep an unreadable backup
                }
            }
            delete s.backupMerged;
            return s;
        },
        'state-save': (state) => {
            invalidateSaves();
            mediaTools.saveState(stateFile, backupFile ? { ...state, backupMerged, pendingReset } : state);
            if (backupMerged && backupFile && !pendingReset) saveBackup(state);
            return true;
        },
        // Start screen "reset everything" (the page clears its own storage): state files and caches.
        // An empty file, not a missing one: the Store edition imports the GitHub edition's state when its own is missing.
        'reset-all-data': () => {
            invalidateSaves();
            mediaTools.setActiveMedia(null);
            syncScore.cancelOtherMasks();
            // A cache file still held by an ffmpeg that is just closing must not keep the history from being cleared
            for (const dir of [...['thumbs', 'subtitle-cache', 'fingerprints'].map(n => path.join(dataDir, n)), fontCacheDir]) {
                try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); }
                catch (e) { console.warn('[EchoPlay] cache not removed:', e.message); }
            }
            for (const name of fs.readdirSync(dataDir)) {
                if (/^watch-state\.json\.bad(?:\.[\da-f-]{36})?$/i.test(name)) fs.rmSync(path.join(dataDir, name), { force: true });
            }
            mediaTools.saveState(stateFile, backupFile ? { pendingReset: true } : {});
            if (!backupFile) return true;
            pendingReset = true;
            backupMerged = false;
            return finishReset({});
        },
        'extract-embedded-subtitle': (filePath, subtitleIndex) => mediaTools.cachedSubtitle(dataDir, filePath, `${subtitleIndex}.vtt`,
            () => streamServer.extractSubtitle(filePath, subtitleIndex, mediaTools.signalForMedia(filePath))),
        // A subtitle file the user loaded for a video, read again when the video reopens. Subtitle files only.
        'read-subtitle-file': async (filePath) => {
            if (typeof filePath !== 'string' || !/\.(srt|vtt|ass|ssa)$/i.test(filePath)) return null;
            try {
                const st = await fs.promises.stat(filePath);
                if (!st.isFile() || st.size > 20e6) return null;
                return await fs.promises.readFile(filePath);
            } catch { return null; }
        },
        'score-subtitle': (filePath, vtt, audio) => syncScore.scoreSubtitle(mediaSource(filePath), vtt, audioArg(audio))
    };
    // Everything that reads a playlist's files, here or in ffmpeg. Only Windows has such shares in plain paths
    if (platform === 'win32') {
        for (const name of ['read-local-m3u8', 'probe-media', 'get-transmux-url', 'has-video-frames', 'screenshot', 'thumbnails',
            'skip-times', 'extract-ass', 'extract-embedded-subtitle', 'score-subtitle']) {
            const fn = handlers[name];
            handlers[name] = (filePath, ...args) => {
                if (typeof filePath !== 'string' || !/\.m3u8$/i.test(filePath) || /^https?:/i.test(filePath)
                    || !mediaTools.playlistLeavesHost(filePath)) return fn(filePath, ...args);
                console.warn('[EchoPlay] playlist refused, it names another computer:', filePath);
                // An empty playlist: with null the page would load the file itself
                return name === 'read-local-m3u8' ? 'data:application/vnd.apple.mpegurl,' : null;
            };
        }
    }
    // Non-enumerable async save for periodic renderer saves (keeps Object.keys(handlers) identical while avoiding sync I/O)
    Object.defineProperty(handlers, 'stateSaveAsync', {
        value: async (state, flush = false) => {
            const version = ++revision;
            await mediaTools.saveStateAsync(stateFile, backupFile ? { ...state, backupMerged, pendingReset } : state);
            if (version === revision && backupMerged && backupFile && !pendingReset) {
                clearTimeout(backupTimer);
                const delay = lastBackup + 30000 - Date.now();
                if (flush || delay <= 0) await saveBackupAsync(state, version);
                else backupTimer = setTimeout(() => {
                    saveBackupAsync(state, version).catch(e => console.warn('[EchoPlay] backup failed:', e.message));
                }, delay).unref();
            }
            return true;
        }
    });
    return handlers;
}

module.exports = { createHandlers };
