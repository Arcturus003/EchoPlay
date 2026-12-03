// Main-process helpers for player features: sibling episodes, screenshots, seek-bar
// thumbnails, OP/ED skip times (AniSkip for anime, chromaprint intro match otherwise),
// and ASS subtitle extraction with embedded fonts.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { getBinaryPath } = require('./stream-server');
const { runPure } = require('./run-pure');

const VIDEO_EXT = /\.(mp4|mkv|webm|m4v|mov|avi|ts|m2ts)$/i;

function run(args, { stdout = false, stderr = false, timeoutMs = 120000, cwd } = {}) {
    return new Promise((resolve) => {
        const proc = spawn(getBinaryPath('ffmpeg'), args, cwd ? { cwd } : undefined);
        const out = [], err = [];
        if (stdout) proc.stdout.on('data', c => out.push(c)); else proc.stdout.resume();
        proc.stderr.on('data', c => { if (stderr) err.push(c); });
        const timer = setTimeout(() => proc.kill('SIGKILL'), timeoutMs);
        proc.on('error', () => { clearTimeout(timer); resolve({ code: -1, out: Buffer.alloc(0), err: '' }); });
        proc.on('close', (code) => { clearTimeout(timer); resolve({ code, out: Buffer.concat(out), err: Buffer.concat(err).toString('utf8') }); });
    });
}

const fileKey = (filePath) => {
    const st = fs.statSync(filePath);
    return crypto.createHash('sha1').update(filePath + ':' + st.size + ':' + st.mtimeMs).digest('hex');
};

// ---- Sibling episodes -------------------------------------------------------------
function listVideos(dir) {
    return fs.readdirSync(dir).filter(f => VIDEO_EXT.test(f))
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
}

function adjacentEpisode(filePath, step) {
    if (!filePath || !fs.existsSync(filePath)) return null;
    const dir = path.dirname(filePath);
    const files = listVideos(dir);
    const i = files.indexOf(path.basename(filePath));
    const next = files[i + step];
    return i >= 0 && next ? path.join(dir, next) : null;
}

// ---- Screenshot -------------------------------------------------------------------
async function screenshot(filePath, time, picturesDir) {
    const outDir = path.join(picturesDir, 'EchoPlay');
    fs.mkdirSync(outDir, { recursive: true });
    const stamp = new Date(time * 1000).toISOString().substr(11, 8).replace(/:/g, '-');
    const out = path.join(outDir, `${path.parse(filePath).name}_${stamp}.png`);
    const r = await run(['-v', 'error', '-y', '-ss', time.toFixed(3), '-i', filePath, '-frames:v', '1', out]);
    return r.code === 0 && fs.existsSync(out) ? out : null;
}

// ---- Seek-bar thumbnails (keyframes only: fast even for long files) ---------------
const thumbJobs = new Map();
function thumbnails(filePath, cacheRoot) {
    const key = fileKey(filePath);
    if (thumbJobs.has(key)) return thumbJobs.get(key);
    if (thumbJobs.size >= 100) thumbJobs.delete(thumbJobs.keys().next().value);
    const job = (async () => {
        const dir = path.join(cacheRoot, 'thumbs', key);
        const index = path.join(dir, 'index.json');
        if (fs.existsSync(index)) {
            try { return JSON.parse(fs.readFileSync(index, 'utf8')); } catch {}
        }
        fs.mkdirSync(dir, { recursive: true });
        const r = await run(['-v', 'info', '-skip_frame', 'nokey', '-i', filePath, '-an', '-sn',
            '-vf', 'scale=176:-2,showinfo', '-fps_mode', 'passthrough', '-q:v', '6', path.join(dir, '%d.jpg')],
            { stderr: true, timeoutMs: 300000 });
        const times = [...r.err.matchAll(/pts_time:([\d.]+)/g)].map(m => parseFloat(m[1]));
        if (!times.length) { thumbJobs.delete(key); return null; }
        const result = { dir, times };
        const tmp = index + '.tmp';
        fs.writeFileSync(tmp, JSON.stringify(result));
        fs.renameSync(tmp, index);
        return result;
    })();
    thumbJobs.set(key, job);
    job.catch(() => thumbJobs.delete(key));
    return job;
}

// ---- OP/ED skip times -------------------------------------------------------------
async function getJson(url, opts = {}) {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000), ...opts, headers: { 'User-Agent': 'EchoPlay', ...(opts.headers || {}) } });
    if (!res.ok) throw new Error(`${res.status}`);
    return res.json();
}

async function aniSkip(title, episode, duration) {
    if (!title || !episode) return [];
    const q = await getJson('https://graphql.anilist.co', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: 'query($s:String){Media(search:$s,type:ANIME){idMal}}', variables: { s: title } })
    }).catch(() => null);
    const mal = q && q.data && q.data.Media && q.data.Media.idMal;
    if (!mal) return [];
    const d = await getJson(`https://api.aniskip.com/v2/skip-times/${mal}/${episode}?types[]=op&types[]=ed&types[]=recap&episodeLength=${Math.round(duration || 0)}`).catch(() => null);
    return (d && d.found ? d.results : []).map(r => ({ type: r.skipType, start: r.interval.startTime, end: r.interval.endTime, source: 'AniSkip' }));
}

// Chromaprint intro match against a neighbouring episode (same idea as Jellyfin Intro Skipper)
const FP_ITEM = 0.1238;          // seconds per chromaprint item
const FP_SECONDS = 420;          // only the first 7 minutes; intros live there
const MAX_INTRO = 150;           // seconds; real openings are 1-2.5 min
async function fingerprint(filePath) {
    const r = await run(['-v', 'error', '-t', String(FP_SECONDS), '-i', filePath, '-vn', '-ac', '1',
        '-f', 'chromaprint', '-fp_format', 'raw', '-'], { stdout: true });
    if (r.code !== 0 || r.out.length < 400) return null;
    return new Uint32Array(r.out.buffer.slice(r.out.byteOffset, r.out.byteOffset + (r.out.length & ~3)));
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
    for (let shift = -b.length + minLen; shift < a.length - minLen; shift++) {
        let runStart = -1, misses = 0;
        const lo = Math.max(0, -shift), hi = Math.min(a.length, b.length - shift);
        for (let i = lo; i <= hi; i++) {
            const match = i < hi && popcount(a[i] ^ b[i + shift]) <= 6;
            if (match) { if (runStart < 0) runStart = i; misses = 0; continue; }
            if (runStart >= 0 && i < hi && ++misses <= 3) continue;   // tolerate short glitches
            if (runStart >= 0) {
                const end = i - misses;
                if (end - runStart >= minLen && (!best || end - runStart > best.end - best.start)) best = { start: runStart, end };
            }
            runStart = -1; misses = 0;
        }
    }
    return best && { start: best.start * FP_ITEM, end: best.end * FP_ITEM };
}

// Episodes of one series have names that differ only in numbers (and [group]/[CRC] tags)
const seriesStem = (p) => path.parse(p).name.replace(/\[[^\]]*\]|\([^)]*\)/g, '').replace(/\d+/g, '#').trim().toLowerCase();

async function introByFingerprint(filePath) {
    const other = [adjacentEpisode(filePath, 1), adjacentEpisode(filePath, -1)]
        .find(p => p && seriesStem(p) === seriesStem(filePath));
    if (!other) return [];
    const [a, b] = await Promise.all([fingerprint(filePath), fingerprint(other)]);
    if (!a || !b) return [];
    // ~20M popcounts: keep it off the main thread
    const seg = await runPure(`const FP_ITEM = ${FP_ITEM};
${popcount}
${longestCommon}`, 'longestCommon', [a, b]);
    // A shared stretch longer than any real opening means the files are cuts of the same video, not episodes
    return seg && seg.end - seg.start <= MAX_INTRO ? [{ type: 'op', start: seg.start, end: seg.end, source: 'Ses parmak izi' }] : [];
}

const skipCache = new Map();
async function skipTimes(filePath, meta, duration) {
    const key = filePath ? fileKey(filePath) : JSON.stringify(meta);
    if (skipCache.has(key)) return skipCache.get(key);
    let failed = false;
    let result = await aniSkip(meta && meta.title, meta && meta.episode, duration).catch(() => { failed = true; return []; });
    if (!result.length && filePath) result = await introByFingerprint(filePath).catch(() => { failed = true; return []; });
    if (!failed || result.length) {
        if (skipCache.size >= 100) skipCache.delete(skipCache.keys().next().value);
        skipCache.set(key, result);
    }
    return result;
}

// ---- ASS/SSA extraction with embedded fonts ----------------------------------------
const fontDumpJobs = new Map();
async function extractAss(filePath, subtitleIndex) {
    const r = await run(['-v', 'error', '-i', filePath, '-map', `0:s:${subtitleIndex}`, '-c:s', 'copy', '-f', 'ass', 'pipe:1'], { stdout: true });
    if (r.code !== 0 || !r.out.length) return null;
    const key = fileKey(filePath);
    const fontDir = path.join(os.tmpdir(), 'echoplay-fonts', key);
    // ".done" marks a finished dump: a folder left by an interrupted one is dumped again
    if (!fs.existsSync(path.join(fontDir, '.done'))) {
        if (!fontDumpJobs.has(key)) {
            const dump = (async () => {
                fs.mkdirSync(fontDir, { recursive: true });
                // Dumping attachments needs an output; ffmpeg exits non-zero but writes the files
                const dr = await run(['-v', 'error', '-y', '-dump_attachment:t', '', '-i', filePath], { timeoutMs: 60000, cwd: fontDir });
                // code null (timeout) or -1 (spawn error): dump may be partial or didn't run; try again next time
                if (dr.code !== null && dr.code !== -1) fs.writeFileSync(path.join(fontDir, '.done'), '');
            })().finally(() => fontDumpJobs.delete(key));
            fontDumpJobs.set(key, dump);
        }
        await fontDumpJobs.get(key);
    }
    const fonts = fs.readdirSync(fontDir).filter(f => /\.(ttf|otf|ttc|woff2?)$/i.test(f)).map(f => path.join(fontDir, f));
    return { ass: r.out.toString('utf8'), fonts };
}

// ---- Cache housekeeping -------------------------------------------------------------
// Keep only the newest `keep` entries (files or folders) in a cache directory
function pruneCache(dir, keep) {
    if (!fs.existsSync(dir)) return 0;
    const entries = fs.readdirSync(dir).map(name => {
        const p = path.join(dir, name);
        return { p, t: fs.statSync(p).mtimeMs };
    }).sort((a, b) => b.t - a.t);
    for (const e of entries.slice(keep)) fs.rmSync(e.p, { recursive: true, force: true });
    return Math.max(0, entries.length - keep);
}

// ---- Watch state (positions + history) as a JSON file: survives crashes, unlike localStorage
function loadState(file) {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return { positions: {}, history: [] }; }
}

function saveState(file, state) {
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(state));
    fs.renameSync(tmp, file);   // atomic replace: a crash mid-write never leaves a half file
}

module.exports = { VIDEO_EXT, pruneCache, loadState, saveState, adjacentEpisode, listVideos, screenshot, thumbnails, skipTimes, aniSkip, introByFingerprint, longestCommon, extractAss, FP_ITEM };
