// The renderer's file and media calls, free of Electron. Desktop main.js wires them to ipcMain;
// the Android Node side (android-node/) answers the same names over the Capacitor bridge.
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const streamServer = require('./stream-server');
const subtitleSources = require('./subtitle-sources');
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

/**
 * @param {{ dataDir: string, picturesDir: string, fontDirs: string[], platform: string,
 *           mediaSource?: (p: string) => any }} env
 */
function createHandlers({ dataDir, picturesDir, fontDirs, mediaSource = localOnly }) {
    const stateFile = path.join(dataDir, 'watch-state.json');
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
            // Fonts go to the renderer as bytes: the subtitle worker can't fetch file:// URLs
            return r && { ass: r.ass, fonts: r.fonts.map(f => fs.readFileSync(f)) };
        },
        'system-font': (id) => (SUB_FONT_FILES[id] || []).map(n => n.includes('.') ? n : n + '.ttf')
            .map(n => fontDirs.map(d => path.join(d, n)).find(f => fs.existsSync(f)))
            .filter(Boolean).map(f => fs.readFileSync(f)),
        'asset-url': (name) => streamServer.getAssetUrl(name),
        'state-load': () => mediaTools.loadState(stateFile),
        'state-save': (state) => {
            try { mediaTools.saveState(stateFile, state); } catch (e) { console.warn('[EchoPlay] state save failed:', e.message); }
            return true;
        },
        'extract-embedded-subtitle': (filePath, subtitleIndex) => streamServer.extractSubtitle(filePath, subtitleIndex),
        'find-subtitles': (filePath, meta, force) => subtitleSources.findSubtitles({ filePath, meta, force, userDataDir: dataDir }),
        'download-subtitle-candidate': (url, filePath, audio) => subtitleSources.downloadCandidate(url, mediaSource(filePath), audioArg(audio)),
        // A subtitle file the user loaded for a video, read again when the video reopens. Subtitle files only.
        'read-subtitle-file': async (filePath) => {
            if (typeof filePath !== 'string' || !/\.(srt|vtt|ass|ssa)$/i.test(filePath)) return null;
            try {
                const st = await fs.promises.stat(filePath);
                if (!st.isFile() || st.size > 20e6) return null;
                return await fs.promises.readFile(filePath);
            } catch { return null; }
        },
        'score-subtitle': (filePath, vtt, audio) => subtitleSources.scoreSubtitle(mediaSource(filePath), vtt, audioArg(audio))
    };
}

module.exports = { createHandlers };
