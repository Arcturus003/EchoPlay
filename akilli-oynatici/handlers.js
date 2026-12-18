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
        history: union(a.history, b.history, 'key', 15),
        subs: { ...(b.subs || {}), ...(a.subs || {}) } };
    if (a.folders || b.folders) m.folders = union(a.folders, b.folders, 'dir', 6);
    if (a.prefs || b.prefs) m.prefs = { ...(b.prefs || {}), ...(a.prefs || {}) };
    return m;
}

/**
 * @param {{ dataDir: string, picturesDir: string, fontDirs: string[], platform: string,
 *           mediaSource?: (p: string) => any, backupFile?: string }} env
 *   backupFile: a second copy of the state outside dataDir (Android: Documents/, which survives
 *   an uninstall). Merged into the state once, then every save goes to both.
 */
function createHandlers({ dataDir, picturesDir, fontDirs, mediaSource = localOnly, backupFile, platform }) {
    const stateFile = path.join(dataDir, 'watch-state.json');
    // The backup is written only after it was read in: never overwrite a backup this install hasn't
    // merged (e.g. before all-files access is granted it can't be read). The flag lives in the state file.
    let backupMerged = !backupFile;
    return {
        // Local m3u8: relative segment paths become absolute file:// URLs
        'read-local-m3u8': (filePath) => {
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
        },
        'probe-media': (filePath) => streamServer.probeMedia(filePath),
        'get-transmux-url': (filePath, audioIndex, startTime, transcodeVideo, audioDelay) =>
            streamServer.getStreamUrl(filePath, audioIndex, startTime, transcodeVideo, audioDelay),
        'has-video-frames': (filePath, from, to) => streamServer.hasVideoFrames(filePath, from, to),
        'adjacent-episode': (filePath, step) => mediaTools.adjacentEpisode(filePath, step),
        // The videos next to an open file, for the playlist panel (same order as next/previous)
        'list-folder': (filePath) => {
            if (typeof filePath !== 'string' || !fs.existsSync(filePath)) return [];
            // A folder itself comes from the Android folder picker
            const dir = fs.statSync(filePath).isDirectory() ? filePath : path.dirname(filePath);
            return mediaTools.listVideos(dir).map(n => path.join(dir, n));
        },
        'screenshot': (filePath, time) => mediaTools.screenshot(filePath, time, picturesDir),
        'thumbnails': (filePath) => mediaTools.thumbnails(filePath, dataDir),
        'skip-times': (filePath, meta, duration) => mediaTools.skipTimes(filePath, meta, duration),
        'extract-ass': async (filePath, subtitleIndex) => {
            const r = await mediaTools.extractAss(filePath, subtitleIndex);
            // Fonts go to the renderer as bytes: the subtitle worker can't fetch file:// URLs.
            // Android: paths, the page fetches them from Node's file server. Bytes would cross the bridge as
            // one JSON string, and an MKV's fonts (37 MB on Lord of Mysteries) ran the app out of memory.
            return r && { ass: r.ass, fonts: platform === 'android' ? r.fonts : r.fonts.map(f => fs.readFileSync(f)) };
        },
        'system-font': (id) => (SUB_FONT_FILES[id] || []).map(n => n.includes('.') ? n : n + '.ttf')
            .map(n => fontDirs.map(d => path.join(d, n)).find(f => fs.existsSync(f)))
            .filter(Boolean).map(f => fs.readFileSync(f)),
        'asset-url': (name) => streamServer.getAssetUrl(name),
        // canRead: false when Android hasn't given file access yet. A backup then looks missing
        // (ENOENT) even when it is there, so it must not count as merged and be overwritten.
        'state-load': (canRead = true) => {
            let s = mediaTools.loadState(stateFile);
            if (!backupFile) return s;
            backupMerged = !!s.backupMerged;
            if (!backupMerged) {
                let text = null;
                try { text = fs.readFileSync(backupFile, 'utf8'); backupMerged = true; } catch (e) { backupMerged = canRead && e.code === 'ENOENT'; }
                let b = null;
                try { b = text && JSON.parse(text); } catch (e) { backupMerged = false; }   // keep an unreadable backup
                if (b) s = mergeState(s, b);
            }
            delete s.backupMerged;
            return s;
        },
        'state-save': (state) => {
            try { mediaTools.saveState(stateFile, backupFile ? { ...state, backupMerged } : state); } catch (e) { console.warn('[EchoPlay] state save failed:', e.message); }
            if (backupMerged && backupFile) {
                try { fs.mkdirSync(path.dirname(backupFile), { recursive: true }); mediaTools.saveState(backupFile, state); }
                catch (e) { console.warn('[EchoPlay] state backup failed:', e.message); }
            }
            return true;
        },
        // Start screen "reset everything" (the page clears its own storage): state files and caches.
        // An empty file, not a missing one: the Store edition imports the GitHub edition's state when its own is missing.
        'reset-all-data': () => {
            try { mediaTools.saveState(stateFile, backupFile ? { backupMerged } : {}); } catch (e) { console.warn('[EchoPlay] reset failed:', e.message); }
            if (backupMerged && backupFile) { try { mediaTools.saveState(backupFile, {}); } catch (e) { console.warn('[EchoPlay] backup reset failed:', e.message); } }
            for (const n of ['thumbs', 'subtitle-cache']) fs.rmSync(path.join(dataDir, n), { recursive: true, force: true });
            return true;
        },
        'extract-embedded-subtitle': (filePath, subtitleIndex) => streamServer.extractSubtitle(filePath, subtitleIndex),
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
}

module.exports = { createHandlers };
