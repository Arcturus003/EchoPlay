// Main-process helpers for player features: sibling episodes, screenshots, seek-bar
// thumbnails, OP/ED skip times (AniSkip for anime, chromaprint intro match otherwise),
// and ASS subtitle extraction with embedded fonts.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { fileURLToPath } = require('node:url');
const { getBinaryPath, restrictedInputArgs, readTimeout } = require('./stream-server');
const { runPure } = require('./run-pure');
async function getJson(url, opts = {}) {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000), ...opts, headers: { 'User-Agent': 'EchoPlay', ...(opts.headers || {}) } });
    if (!res.ok) throw new Error(`${res.status} ${url}`);
    return res.json();
}

const MediaName = require('./js/metadata.js');
const { VIDEO_EXT, byName } = MediaName;

// Background scan cancellation: switching to another episode cancels in-flight thumbnails / chromaprint runs
let activeBgPath = '';
let activeBgController = new AbortController();
function setActiveMedia(filePath) {
    if (filePath && filePath === activeBgPath) return activeBgController.signal;
    activeBgPath = filePath;
    activeBgController.abort();
    thumbJobs.clear();
    fpJobs.clear();
    fontDumpJobs.clear();
    if (!filePath) skipCache.clear();
    activeBgController = new AbortController();
    return activeBgController.signal;
}
function signalForMedia(filePath) {
    if (!filePath) return undefined;
    return activeBgPath && activeBgPath !== filePath ? AbortSignal.abort() : activeBgController.signal;
}

function lowerProcessPriority(proc) {
    if (!proc || !proc.pid || typeof os.setPriority !== 'function') return;
    try { os.setPriority(proc.pid, os.constants.priority.PRIORITY_LOW); }
    catch {
        try { os.setPriority(proc.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch {}
    }
}

function run(args, { bin = 'ffmpeg', stdout = false, stderr = false, timeoutMs = 120000, cwd, lowPriority = false, signal } = {}) {
    return new Promise((resolve) => {
        if (signal && signal.aborted) return resolve({ code: -1, aborted: true, out: Buffer.alloc(0), err: '' });
        const finalArgs = (lowPriority && bin === 'ffmpeg') ? ['-threads', '1', '-filter_threads', '1', ...args] : args;
        const proc = spawn(getBinaryPath(bin), finalArgs, { ...(cwd ? { cwd } : {}), windowsHide: true });
        if (lowPriority) lowerProcessPriority(proc);
        const out = [], err = [];
        let aborted = false;
        if (stdout) proc.stdout.on('data', c => out.push(c)); else proc.stdout.resume();
        proc.stderr.on('data', c => { if (stderr) err.push(c); });
        const onAbort = () => {
            aborted = true;
            try {
                if (proc.stdout && !proc.stdout.destroyed) proc.stdout.destroy();
                if (proc.stderr && !proc.stderr.destroyed) proc.stderr.destroy();
                proc.kill('SIGKILL');
            } catch {}
        };
        if (signal) signal.addEventListener('abort', onAbort, { once: true });
        const timer = setTimeout(() => proc.kill('SIGKILL'), timeoutMs);
        const finish = (code) => {
            clearTimeout(timer);
            if (signal) signal.removeEventListener('abort', onAbort);
            resolve({ code: aborted ? -1 : code, aborted, out: Buffer.concat(out), err: Buffer.concat(err).toString('utf8') });
        };
        proc.on('error', () => finish(-1));
        proc.on('close', (code) => finish(code));
    });
}

const isHttpUrl = (p) => typeof p === 'string' && /^https?:/i.test(p);
async function fileKeyAsync(filePath) {
    if (isHttpUrl(filePath)) return crypto.createHash('sha1').update(filePath).digest('hex');
    const st = await fs.promises.stat(filePath);
    return crypto.createHash('sha1').update(filePath + ':' + st.size + ':' + st.mtimeMs).digest('hex');
}

async function pathExists(p) {
    try { await fs.promises.access(p); return true; } catch { return false; }
}

// ---- Sibling episodes -------------------------------------------------------------
async function listVideos(dir) {
    const entries = await fs.promises.readdir(dir, { withFileTypes: true });
    return entries.filter(f => f.isFile() && VIDEO_EXT.test(f.name)).map(f => f.name).sort(byName);
}

async function adjacentEpisode(filePath, step) {
    if (!filePath || isHttpUrl(filePath) || !(await pathExists(filePath))) return null;
    const dir = path.dirname(filePath);
    const files = await listVideos(dir).catch(() => []);
    const i = files.indexOf(path.basename(filePath));
    const next = files[i + step];
    return i >= 0 && next ? path.join(dir, next) : null;
}

// ---- Screenshot -------------------------------------------------------------------
async function screenshot(filePath, time, picturesDir) {
    if (!filePath || !isFinite(time) || time < 0) return null;
    const outDir = path.join(picturesDir, 'EchoPlay');
    try { await fs.promises.mkdir(outDir, { recursive: true }); } catch { return null; }
    const stamp = new Date(time * 1000).toISOString().slice(11, 23).replace(/[:.]/g, '-');
    let rawBase = path.parse(filePath.split('?')[0]).name;
    if (isHttpUrl(filePath)) { try { rawBase = decodeURIComponent(rawBase); } catch {} }
    const safeBase = (rawBase || 'video').replace(/[/\\:*?"<>|]/g, '_').slice(0, 150);   // a file name holds 255 characters at most
    const out = path.join(outDir, `${safeBase}_${stamp}_${Date.now()}-${crypto.randomBytes(3).toString("hex")}.png`);
    const r = await run(['-v', 'error', '-n', '-ss', time.toFixed(3), ...restrictedInputArgs(filePath), '-i', filePath, '-frames:v', '1', out]);
    return r.code === 0 && (await pathExists(out)) ? out : null;
}

// ---- Seek-bar thumbnails --------------------------------------------------------
const thumbJobs = new Map();
const MAX_THUMBNAILS = 360;
async function thumbnails(filePath, cacheRoot, duration) {
    const signal = signalForMedia(filePath);
    const root = path.join(cacheRoot, 'thumbs');
    const dir = path.join(root, await fileKeyAsync(filePath));
    if (signal?.aborted) return null;
    if (thumbJobs.has(dir)) return thumbJobs.get(dir);
    const job = (async () => {
        try {
            const saved = JSON.parse(await fs.promises.readFile(path.join(dir, 'index.json'), 'utf8'));
            if (saved.version === 2) return { dir, times: saved.times };
        } catch {}
        if (signal?.aborted) return null;
        await fs.promises.mkdir(root, { recursive: true });
        if (signal?.aborted) return null;
        const stage = await fs.promises.mkdtemp(path.join(root, '.work-'));
        try {
            const spacing = Number.isFinite(duration) ? Math.max(2, duration / (MAX_THUMBNAILS - 1)) : 2;
            const filter = `select=isnan(prev_selected_t)+gte(t-prev_selected_t\\,${spacing}),scale=176:-2,showinfo`;
            const r = await run(['-v', 'info', '-nostats', '-y', '-skip_frame', 'nokey', ...restrictedInputArgs(filePath), '-i', filePath,
                '-an', '-sn', '-vf', filter, '-fps_mode', 'passthrough', '-frames:v', String(MAX_THUMBNAILS),
                '-threads', '1', '-q:v', '6', path.join(stage, '%d.jpg')],
                { stderr: true, timeoutMs: 300000, lowPriority: true, signal });
            if (r.code !== 0 || signal?.aborted) return null;
            const times = [...r.err.matchAll(/pts_time:(\S+)/g)].slice(0, MAX_THUMBNAILS).map(m => Number(m[1]));
            if (!times.length || !times.every(Number.isFinite)) return null;
            await fs.promises.writeFile(path.join(stage, 'index.json'), JSON.stringify({ version: 2, times }));
            if (signal?.aborted) return null;
            fs.rmSync(dir, { recursive: true, force: true });
            fs.renameSync(stage, dir);
            return { dir, times };
        } finally {
            await fs.promises.rm(stage, { recursive: true, force: true });
        }
    })().finally(() => { if (thumbJobs.get(dir) === job) thumbJobs.delete(dir); });
    thumbJobs.set(dir, job);
    return job;
}

// ---- OP/ED skip times -------------------------------------------------------------
const aniSkip = (title, season, episode, duration) => MediaName.aniSkip(getJson, title, season, episode, duration);

// Chromaprint intro match against a neighbouring episode (same idea as Jellyfin Intro Skipper)
const FP_ITEM = 0.1238;          // seconds per chromaprint item
const FP_SECONDS = 420;          // only the first 7 minutes; intros live there
const MAX_INTRO = 150;           // seconds; real openings are 1-2.5 min
const fpJobs = new Map();
async function fingerprint(filePath, cacheRoot, signal) {
    const key = await fileKeyAsync(filePath);
    const fpDir = path.join(cacheRoot || path.join(os.tmpdir(), 'echoplay-fp'), 'fingerprints');
    const fpFile = path.join(fpDir, key + '.fp');
    try {
        const cached = await fs.promises.readFile(fpFile);
        if (cached.length >= 400) {
            return new Uint32Array(cached.buffer.slice(cached.byteOffset, cached.byteOffset + (cached.length & ~3)));
        }
    } catch {}
    if (signal?.aborted) return null;
    if (fpJobs.has(key)) return fpJobs.get(key);
    const job = (async () => {
        const r = await run(['-v', 'error', '-t', String(FP_SECONDS), ...restrictedInputArgs(filePath), '-i', filePath, '-vn', '-ac', '1',
            '-f', 'chromaprint', '-fp_format', 'raw', '-'], { stdout: true, lowPriority: true, signal });
        if (r.aborted || signal?.aborted || r.code !== 0 || r.out.length < 400) return null;
        const len = r.out.length & ~3;
        const arr = new Uint32Array(r.out.buffer.slice(r.out.byteOffset, r.out.byteOffset + len));
        try {
            await fs.promises.mkdir(fpDir, { recursive: true });
            const tmp = fpFile + '.' + crypto.randomUUID() + '.tmp';
            await fs.promises.writeFile(tmp, Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength));
            await fs.promises.rename(tmp, fpFile);
        } catch {}
        return arr;
    })().finally(() => { if (fpJobs.get(key) === job) fpJobs.delete(key); });
    fpJobs.set(key, job);
    return job;
}

function popcount(x) {
    x -= (x >>> 1) & 0x55555555;
    x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
    return (((x + (x >>> 4)) & 0x0F0F0F0F) * 0x01010101) >>> 24;
}

// Longest run where a[i] ~ b[i + shift]; returns the segment in a's timeline
function longestCommon(a, b, minSeconds = 15) {
    let best = null;
    const minLen = Math.round(minSeconds / FP_ITEM);
    for (let shift = -a.length + minLen; shift <= b.length - minLen; shift++) {
        let runStart = -1, misses = 0;
        const lo = Math.max(0, -shift), hi = Math.min(a.length, b.length - shift);
        for (let i = lo; i <= hi; i++) {
            const match = i < hi && popcount(a[i] ^ b[i + shift]) <= 6;
            if (match) { if (runStart < 0) runStart = i; misses = 0; continue; }
            if (runStart >= 0 && i < hi && ++misses <= 3) continue;   // tolerate short glitches
            if (runStart >= 0) {
                const end = i - misses + (i < hi ? 1 : 0);
                if (end - runStart >= minLen && (!best || end - runStart > best.end - best.start)) best = { start: runStart, end };
            }
            runStart = -1; misses = 0;
        }
    }
    return best && { start: best.start * FP_ITEM, end: best.end * FP_ITEM };
}

// Episodes of one series have names that differ only in numbers (and [group]/[CRC] tags)
const seriesStem = (p) => path.parse(p).name.replace(/\[[^\]]*\]|\([^)]*\)/g, '').replace(/\d+/g, '#').trim().toLowerCase();

async function introByFingerprint(filePath, cacheRoot, signal) {
    if (isHttpUrl(filePath)) return [];
    const dir = path.dirname(filePath);
    const files = await listVideos(dir);
    const i = files.indexOf(path.basename(filePath));
    if (i < 0 || signal?.aborted) return [];
    const other = [files[i + 1], files[i - 1]].find(p => p && seriesStem(p) === seriesStem(filePath));
    if (!other) return [];
    const [a, b] = await Promise.all([fingerprint(filePath, cacheRoot, signal), fingerprint(path.join(dir, other), cacheRoot, signal)]);
    if (!a || !b || (signal && signal.aborted)) return [];
    // ~20M popcounts: keep it off the main thread
    const seg = await runPure(`const FP_ITEM = ${FP_ITEM};
${popcount}
${longestCommon}`, 'longestCommon', [a, b], signal);
    // A shared stretch longer than any real opening means the files are cuts of the same video, not episodes
    return seg && seg.end - seg.start <= MAX_INTRO ? [{ type: 'op', start: seg.start, end: seg.end, source: 'Ses parmak izi' }] : [];
}

const skipCache = new Map();
async function skipTimes(filePath, meta, duration, cacheRoot) {
    const signal = filePath ? signalForMedia(filePath) : undefined;
    // The name is part of the key: times found under a misread title must not outlive the correction
    const name = JSON.stringify([meta?.title, meta?.season, meta?.episode]);
    const key = crypto.createHash('sha1').update((filePath ? await fileKeyAsync(filePath) : '') + name).digest('hex');
    if (skipCache.has(key)) return skipCache.get(key);
    const cacheFile = cacheRoot && filePath && !isHttpUrl(filePath) && path.join(cacheRoot, 'fingerprints', key + '.json');
    if (cacheFile) {
        try {
            const saved = JSON.parse(await fs.promises.readFile(cacheFile, 'utf8'));
            if (Array.isArray(saved) && saved.length) return saved;
        } catch {}
    }
    if (signal?.aborted) return [];
    let failed = false;
    let result = await aniSkip(meta && meta.title, meta && meta.season, meta && meta.episode, duration).catch(() => { failed = true; return []; });
    // Skip audio chromaprint scan completely when the file already carries an OP chapter
    if (!result.length && filePath && !(meta && meta.hasOp)) {
        if (signal && signal.aborted) return [];
        result = await introByFingerprint(filePath, cacheRoot, signal).catch(() => { failed = true; return []; });
        if (signal && signal.aborted) failed = true;
    }
    if (signal?.aborted) return [];
    // Don't persist misses: a sibling episode or an AniSkip entry may arrive later. Nor what was found while AniSkip
    // couldn't be reached: it has only the opening, and would keep the ending from ever being asked for.
    if (cacheFile && result.length && !failed) {
        try {
            await fs.promises.mkdir(path.dirname(cacheFile), { recursive: true });
            if (!signal?.aborted) await fs.promises.writeFile(cacheFile, JSON.stringify(result));
        } catch {}
    }
    if (!failed) {
        if (skipCache.size >= 100) skipCache.delete(skipCache.keys().next().value);
        skipCache.set(key, result);
    }
    return result;
}

// ---- Embedded subtitle text, kept on disk ---------------------------------------------
// A track is spread over the whole file, so taking it out reads all of it: once per file is enough.
// name: track and format ("0.vtt"). read() gives the text, or null when it failed (not kept).
async function cachedSubtitle(cacheRoot, filePath, name, read) {
    if (!cacheRoot || !filePath || isHttpUrl(filePath)) return read();
    const signal = signalForMedia(filePath);
    const key = await fileKeyAsync(filePath).catch(() => null);
    if (!key) return read();
    const file = path.join(cacheRoot, 'subtitle-cache', `${key}-${name}`);
    const saved = await fs.promises.readFile(file, 'utf8').catch(() => '');
    if (saved) return saved;
    const text = await read();
    if (text && !signal?.aborted) {
        const part = file + '.' + crypto.randomUUID() + '.tmp';
        try {
            await fs.promises.mkdir(path.dirname(file), { recursive: true });
            await fs.promises.writeFile(part, text);
            await fs.promises.rename(part, file);
        } catch { fs.promises.rm(part, { force: true }).catch(() => {}); }
    }
    return text;
}

// ---- ASS/SSA extraction with embedded fonts ----------------------------------------
const FONT_EXT = /\.(ttf|otf|ttc|woff2?)$/i;
// ffmpeg arguments that write each embedded font under a name of ours. Left to itself ffmpeg uses the name in
// the file, and 8.0 (Android) follows "../": a downloaded MKV could overwrite files elsewhere. null: unreadable
async function fontDumpArgs(filePath, signal) {
    const r = await run(['-v', 'error', '-select_streams', 't', '-show_entries', 'stream=index:stream_tags=filename', '-of', 'json', ...restrictedInputArgs(filePath), '-i', filePath], { bin: 'ffprobe', stdout: true, timeoutMs: 60000, signal, lowPriority: true });
    if (r.code !== 0) return null;
    let streams;
    try { streams = JSON.parse(r.out.toString('utf8')).streams || []; } catch { return null; }
    return streams.flatMap((s, i) => {
        const ext = FONT_EXT.exec((s.tags && s.tags.filename) || '');
        return ext ? [`-dump_attachment:t:${i}`, i + ext[0].toLowerCase()] : [];
    });
}

const fontDumpJobs = new Map();
let fontPrune = Promise.resolve();
async function extractAss(filePath, subtitleIndex, fontCacheDir = path.join(os.tmpdir(), 'echoplay-fonts'), cacheRoot, fontCacheLimit) {
    const signal = signalForMedia(filePath);
    const ass = await cachedSubtitle(cacheRoot, filePath, `${subtitleIndex}.ass`, async () => {
        const r = await run(['-v', 'error', ...restrictedInputArgs(filePath), '-i', filePath, '-map', `0:s:${subtitleIndex}`, '-c:s', 'copy', '-f', 'ass', 'pipe:1'], { stdout: true, timeoutMs: await readTimeout(filePath), signal, lowPriority: true });
        return r.code === 0 && r.out.length ? r.out.toString('utf8') : null;
    });
    if (!ass) return null;
    const key = await fileKeyAsync(filePath);
    const fontDir = path.join(fontCacheDir, key);
    // A new episode can reuse a directory that the previous prune was about to remove.
    if (fontCacheLimit) await fontPrune;
    // ".done" marks a finished dump: a folder left by an interrupted one is dumped again
    if (!(await pathExists(path.join(fontDir, '.done')))) {
        if (signal?.aborted) return null;
        if (!fontDumpJobs.has(fontDir)) {
            const dump = (async () => {
                fs.mkdirSync(fontDir, { recursive: true });
                // Dumping attachments needs an output; ffmpeg exits non-zero but writes the files
                const args = await fontDumpArgs(filePath, signal);
                const dr = args && args.length ? await run(['-v', 'error', '-y', ...args, ...restrictedInputArgs(filePath), '-i', filePath], { timeoutMs: 60000, cwd: fontDir, signal, lowPriority: true }) : null;
                // args null, code null (timeout) or -1 (spawn error): dump may be partial or didn't run; try again next time
                if (!signal?.aborted && args && (!dr || (dr.code !== null && dr.code !== -1))) fs.writeFileSync(path.join(fontDir, '.done'), '');
            })().finally(() => { if (fontDumpJobs.get(fontDir) === dump) fontDumpJobs.delete(fontDir); });
            fontDumpJobs.set(fontDir, dump);
        }
        await fontDumpJobs.get(fontDir);
    }
    if (signal?.aborted) return null;
    const entries = await fs.promises.readdir(fontDir).catch(() => []);
    const fonts = entries.filter(f => FONT_EXT.test(f)).map(f => path.join(fontDir, f));
    if (fontCacheLimit) {
        const now = new Date();
        await fs.promises.utimes(fontDir, now, now).catch(() => {});
        fontPrune = fontPrune.then(() => pruneCacheAsync(fontCacheDir, fontCacheLimit, { preserve: fontDir, signal }));
        await fontPrune;
    }
    if (signal?.aborted) return null;
    return { ass, fonts };
}

// ---- Cache housekeeping -------------------------------------------------------------
// Keep only the newest `keep` entries (files or folders) in a cache directory
async function pruneCacheAsync(dir, keep, { preserve, signal } = {}) {
    let names;
    try { names = await fs.promises.readdir(dir); } catch { return 0; }
    const entries = (await Promise.all(names.map(async (name) => {
        const p = path.join(dir, name);
        try { return { p, t: (await fs.promises.stat(p)).mtimeMs }; } catch { return null; }
    }))).filter(Boolean).sort((a, b) => Number(b.p === preserve) - Number(a.p === preserve) || b.t - a.t);
    if (signal?.aborted) return 0;
    await Promise.all(entries.slice(keep).map(e => fs.promises.rm(e.p, { recursive: true, force: true }).catch(() => {})));
    return Math.max(0, entries.length - keep);
}

// ---- Watch state (positions + history) as a JSON file: survives crashes, unlike localStorage
function parseWatchState(text) {
    const state = JSON.parse(text);
    const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
    if (!record(state) || ['positions', 'subs', 'prefs'].some(k => k in state && !record(state[k])) ||
        ['history', 'folders'].some(k => k in state && (!Array.isArray(state[k]) || !state[k].every(record)))) {
        throw new Error('Invalid watch state');
    }
    return state;
}

function loadState(file) {
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch (e) {
        if (e.code !== 'ENOENT') throw e;   // there, but locked (backup, virus scan): "empty" would be saved over it
        return { positions: {}, history: [] };
    }
    try { return parseWatchState(text); } catch (e) {
        // Keep the unreadable file: the next save would overwrite it with an empty history
        const bad = file + '.bad';
        fs.renameSync(file, fs.existsSync(bad) ? bad + '.' + crypto.randomUUID() : bad);
        return { positions: {}, history: [] };
    }
}

const stateWriteQueues = new Map();
const tempStateFile = file => file + '.' + crypto.randomUUID() + '.tmp';

function saveState(file, state) {
    const tmp = tempStateFile(file);
    try {
        fs.writeFileSync(tmp, JSON.stringify(state), { flush: true });   // on disk before the rename: a power cut must not leave an empty file
        fs.renameSync(tmp, file);
        stateWriteQueues.delete(file); // invalidate pending saves after a reset or final synchronous flush
    } catch (err) {
        try { fs.unlinkSync(tmp); } catch {}
        throw err;
    }
}

function saveStateAsync(file, state) {
    const payload = JSON.stringify(state);
    let queue = stateWriteQueues.get(file);
    if (!queue) stateWriteQueues.set(file, queue = { tail: Promise.resolve() });
    const next = queue.tail.catch(() => {}).then(async () => {
        if (stateWriteQueues.get(file) !== queue) return;
        const tmp = tempStateFile(file);
        try {
            await fs.promises.writeFile(tmp, payload, { flush: true });
            // Keep validation and atomic replacement in the same turn as a synchronous exit save.
            if (stateWriteQueues.get(file) === queue) fs.renameSync(tmp, file);
            else await fs.promises.unlink(tmp);
        } catch (err) {
            await fs.promises.unlink(tmp).catch(() => {});
            throw err;
        }
    }).finally(() => {
        if (queue.tail === next && stateWriteQueues.get(file) === queue) stateWriteQueues.delete(file);
    });
    queue.tail = next;
    return next;
}

// Store edition, first run: take the GitHub edition's state once. Never over an existing file, so history the
// user cleared later doesn't come back.
function importState(stateFile, legacyFile) {
    if (path.resolve(stateFile).toLowerCase() === path.resolve(legacyFile).toLowerCase()) return false;
    if (fs.existsSync(stateFile) || !fs.existsSync(legacyFile)) return false;
    try {
        fs.mkdirSync(path.dirname(stateFile), { recursive: true });
        fs.copyFileSync(legacyFile, stateFile, fs.constants.COPYFILE_EXCL);
        return true;
    } catch (e) { console.warn('[EchoPlay] state import failed:', e.message); return false; }
}

// ---- Playlists that point at another computer --------------------------------------------
// The computer a path or file: address names (\\host\share, //host/share, file://host/share), '' for a local one
function networkHost(ref) {
    let p = String(ref).trim();
    try { p = decodeURIComponent(p); } catch {}
    p = p.replace(/^file:/i, '').replace(/^\/{3}(?![\\/])/, '/');
    const m = /^(?:[\\/]{2,}|[\\/]\?\?[\\/]+)(?:[?.][\\/]+)?(?:UNC[\\/]+)?([^\\/]*)/i.exec(p);
    return m ? m[1].toLowerCase() : '';
}

// Windows signs in to a file share by itself: a downloaded .m3u8 naming one would send the user's password hash there.
// True when a local playlist, or one it lists, names a computer other than the one it is on itself.
function playlistLeavesHost(file, own = networkHost(file), nested = false) {
    let text;
    try {
        if (fs.statSync(file).size > 20e6) return true;   // no real playlist is this big: don't read it, don't trust it
        text = fs.readFileSync(file, 'utf8');
    } catch { return false; }
    if (text.includes('\0')) return true;   // ffmpeg ends a line at a NUL, so it would see addresses the check below doesn't
    const refs = text.split(/[\r\n]+/).map(l => l.trim()).filter(Boolean)
        .flatMap(l => l[0] !== '#' ? [l] : [...l.matchAll(/URI=("[^"]*"|[^,\s]*)/gi)].map(m => m[1].replace(/"/g, '')))
        .filter(u => !/^(https?|data):/i.test(u));
    const foreign = (u) => {
        if (/^[a-z][a-z0-9+.-]+:/i.test(u) && !/^file:/i.test(u)) return true;   // crypto:\\host and the like
        const host = networkHost(u);
        return !!host && host !== own;
    };
    if (refs.some(foreign)) return true;
    // Only a master lists playlists (the colon: MEDIA-SEQUENCE is in every media playlist, whose .ts pieces aren't text)
    if (nested || !/#EXT-X-(STREAM-INF|MEDIA|I-FRAME-STREAM-INF):/.test(text)) return false;
    return refs.some(u => {
        let name = u.split('?')[0];
        try { name = /^file:/i.test(name) ? fileURLToPath(name) : decodeURIComponent(name); } catch {}
        return [u, name].some(n => playlistLeavesHost(path.resolve(path.dirname(file), n), own, true));
    });
}

// Parse echoplay://open?url=...&type=...&title=...&referer=...&ytSub=...&ytSubLabel=...
function parseProtocolUrl(raw) {
    if (typeof raw !== 'string' || !/^echoplay:\/\//i.test(raw)) return null;
    try {
        const u = new URL(raw);
        const mediaUrl = u.searchParams.get('url') || '';
        const parsed = new URL(mediaUrl);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
        const safeHttp = (v) => {
            if (!v) return '';
            try { const x = new URL(v); return (x.protocol === 'http:' || x.protocol === 'https:') ? x.href : ''; } catch { return ''; }
        };
        const refererHref = safeHttp(u.searchParams.get('referer'));
        return {
            url: parsed.href,
            host: parsed.hostname.toLowerCase(),
            type: u.searchParams.get('type') || 'video',
            title: u.searchParams.get('title') || '',
            referer: refererHref ? new URL(refererHref).origin : '',
            ytSub: safeHttp(u.searchParams.get('ytSub')),
            ytSubLabel: u.searchParams.get('ytSubLabel') || 'Türkçe'
        };
    } catch { return null; }
}

module.exports = { parseProtocolUrl, VIDEO_EXT, pruneCacheAsync, parseWatchState, loadState, saveState, saveStateAsync, importState, adjacentEpisode, listVideos, screenshot, thumbnails, skipTimes, aniSkip, introByFingerprint, longestCommon, cachedSubtitle, extractAss, setActiveMedia, signalForMedia, playlistLeavesHost, FP_ITEM };
