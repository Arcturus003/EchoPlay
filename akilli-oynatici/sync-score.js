// Scores a subtitle against the video's speech (main process): the audio check behind "sync subtitles to audio".
// A speech mask per 100 ms window is correlated with the cue times; the best shift and how clear it is come back.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');
const { getBinaryPath, restrictedInputArgs, MEDIA_FORMATS } = require('./stream-server');
const { runPure } = require('./run-pure');
const SubtitleEngine = require('./js/subtitle-engine.js');

const WIN = 0.1;            // speech mask resolution, seconds
const MASK_SECONDS = 1200;  // shortcut: only the first 20 min are analysed; enough for alignment
const toVtt = SubtitleEngine.srtToVtt;

function cueTimes(vtt) {
    const out = [];
    const re = /(?:(\d{1,2}):)?(\d{2}):(\d{2})[.,](\d{3})\s*-->\s*(?:(\d{1,2}):)?(\d{2}):(\d{2})[.,](\d{3})/g;
    let m;
    while ((m = re.exec(vtt))) {
        const t = (h, mi, s, ms) => (+(h || 0)) * 3600 + (+mi) * 60 + (+s) + (+ms) / 1000;
        out.push([t(m[1], m[2], m[3], m[4]), t(m[5], m[6], m[7], m[8])]);
    }
    return out;
}

// RNNoise speech model ("somnolent-hogwash", rnnoise-models; not subject to copyright).
// ffmpeg can't read inside app.asar, so it ships as an extra resource like the binaries.
let cachedModelDir;
function modelDir() {
    if (cachedModelDir !== undefined) return cachedModelDir;
    for (const d of [process.resourcesPath && path.join(process.resourcesPath, 'models'), path.join(__dirname, 'models')]) {
        if (d && fs.existsSync(path.join(d, 'sh.rnnn'))) return (cachedModelDir = d);
    }
    return (cachedModelDir = null);
}

// Speech activity mask, per 100 ms window: 1 where the voice band is louder than the file's
// own adaptive threshold. RNNoise first strips music and effects: with plain band energy a
// music-heavy film (Sintel) aligned 30+ s off; with RNNoise it lands within 0.4 s.
// Raw PCM starts at the first audio sample, but the player's clock starts at the container start.
// When the audio track starts later (or earlier), the mask must be shifted by that lead.
// A local file path, or { url, referer, hls } for a stream from the browser extension: the host checks the
// site's Referer, and such sites name HLS playlists and segments .txt/.jpg, which ffmpeg refuses by default
function inputArgs(src) {
    if (typeof src === 'string') return [...restrictedInputArgs(src), '-i', src];
    const a = ['-protocol_whitelist', 'http,https,tls,tcp,httpproxy,crypto,data'];
    if (src.referer) a.push('-headers', `Referer: ${src.referer}/\r\nOrigin: ${src.referer}\r\n`);
    // -f hls: ffmpeg won't detect a playlist named .txt by its content
    if (src.hls) a.push('-f', 'hls', '-extension_picky', '0', '-allowed_extensions', 'ALL', '-allowed_segment_extensions', 'ALL');
    else a.push('-format_whitelist', MEDIA_FORMATS);
    return [...a, '-i', src.url];
}

function audioTiming(filePath, audio, signal) {
    return new Promise((resolve) => {
        execFile(getBinaryPath('ffprobe'), ['-v', 'error', '-select_streams', `a:${audio}`, '-show_entries', 'stream=start_time:format=start_time,duration',
            '-of', 'json', ...inputArgs(filePath)], { timeout: 30000, windowsHide: true, signal }, (err, stdout) => {
            try {
                const d = JSON.parse(stdout);
                const a = parseFloat(d.streams[0].start_time), f = parseFloat(d.format.start_time);
                const duration = parseFloat(d.format.duration);
                resolve({
                    lead: isFinite(a) && isFinite(f) ? a - f : 0,
                    seconds: duration > 0 ? Math.min(duration, MASK_SECONDS) : MASK_SECONDS
                });
            } catch { resolve({ lead: 0, seconds: MASK_SECONDS }); }
        });
    });
}

const maskCache = new Map();
const activeMaskJobs = new Map();   // baseSrc -> Set<AbortController>
function cancelOtherMasks(keepBase) {
    for (const [base, controllers] of activeMaskJobs) {
        if (base === keepBase) continue;
        for (const c of controllers) c.abort();
        activeMaskJobs.delete(base);
    }
}

function speechMask(src, audio = 0) {
    const baseSrc = typeof src === 'string' ? src : src.url;
    let version = '';   // a file replaced under the same name has other audio
    try { const st = fs.statSync(baseSrc); version = `|${st.size}|${st.mtimeMs}`; } catch {}   // a stream URL has none
    const filePath = baseSrc + '|' + audio + version;   // cache key
    if (maskCache.has(filePath)) return maskCache.get(filePath);
    if (maskCache.size >= 50) maskCache.delete(maskCache.keys().next().value);
    const jobAbort = new AbortController();
    let set = activeMaskJobs.get(baseSrc);
    if (!set) activeMaskJobs.set(baseSrc, set = new Set());
    set.add(jobAbort);

    const p = (async () => {
        const { signal } = jobAbort;
        const { lead, seconds } = await audioTiming(src, audio, signal);
        if (signal.aborted || Math.abs(lead) >= seconds) return null;
        const dir = modelDir();
        const filter = (dir ? 'aresample=48000,arnndn=m=sh.rnnn,' : '') + 'highpass=f=300,lowpass=f=3400';
        const energy = await new Promise((resolve) => {
            const proc = spawn(getBinaryPath('ffmpeg'), ['-v', 'quiet', '-threads', '1', '-filter_threads', '1',
                '-t', String(seconds), ...inputArgs(src), '-map', `0:a:${audio}`,
                '-af', filter, '-ac', '1', '-ar', '8000', '-f', 's16le', 'pipe:1'],
                { ...(dir ? { cwd: dir } : {}), windowsHide: true, signal, killSignal: 'SIGKILL' });
            try { if (proc.pid) os.setPriority(proc.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch {}
            const samples = new Int16Array(8000 * WIN);
            const windowBytes = Buffer.from(samples.buffer);
            const energy = [];
            let filled = 0;
            const idle = setTimeout(() => proc.kill('SIGKILL'), 60000);
            proc.stdout.on('data', chunk => {
                idle.refresh();
                for (let offset = 0; offset < chunk.length;) {
                    const count = chunk.copy(windowBytes, filled, offset);
                    offset += count;
                    filled += count;
                    if (filled !== windowBytes.length) continue;
                    let sum = 0;
                    for (const sample of samples) sum += sample * sample;
                    energy.push(Math.log10(1 + sum / samples.length));
                    filled = 0;
                }
            });
            proc.on('error', () => { clearTimeout(idle); resolve(null); });
            proc.on('close', code => {
                clearTimeout(idle);
                resolve(code === 0 && !signal.aborted ? energy : null);
            });
        });
        if (!energy || signal.aborted || energy.length < 50) return null;
        const sorted = [...energy].sort((a, b) => a - b);
        const med = sorted[Math.floor(sorted.length * 0.5)], p90 = sorted[Math.floor(sorted.length * 0.9)];
        const th = med + 0.4 * (p90 - med);
        const mask = Uint8Array.from(energy, e => (e > th ? 1 : 0));
        const shift = Math.round(lead / WIN);
        if (shift > 0) { const padded = new Uint8Array(mask.length + shift); padded.set(mask, shift); return padded; }
        return shift < 0 ? mask.slice(-shift) : mask;
    })().catch(() => null).finally(() => {
        const cur = activeMaskJobs.get(baseSrc);
        if (cur) { cur.delete(jobAbort); if (!cur.size) activeMaskJobs.delete(baseSrc); }
    });
    maskCache.set(filePath, p);
    const discard = () => { if (maskCache.get(filePath) === p) maskCache.delete(filePath); };
    jobAbort.signal.addEventListener('abort', discard, { once: true });
    p.then(v => { if (!v) discard(); });
    return p;
}

// Fraction of subtitle time that lands on speech. Searches a shift within +/-120 s and the
// common frame-rate mismatches (PAL 25 vs film 23.976/24), like ffsubsync's ratio search.
// Result: subtitle time t belongs at t * scale + offset.
function alignScore(mask, cues, maxShift = 1200) {
    const n = mask.length;
    const speech = new Uint32Array(n + 1);
    for (let i = 0; i < n; i++) speech[i + 1] = speech[i] + (mask[i] ? 1 : 0);
    const fit = (k) => {
        const seen = new Uint8Array(n);
        for (const [a, b] of cues) {
            const start = Math.max(0, Math.floor(a * k / WIN));
            const end = Math.min(n, Math.ceil(b * k / WIN));
            if (start < end) seen.fill(1, start, end);
        }
        let idxLen = 0;
        const starts = [], ends = [];
        for (let i = 0; i < n;) {
            if (!seen[i]) { i++; continue; }
            const start = i;
            while (i < n && seen[i]) i++;
            starts.push(start);
            ends.push(i);
            idxLen += i - start;
        }
        if (idxLen < 20) return null;
        const invLen = 1 / idxLen;

        // Count each contiguous subtitle span with two prefix reads, even when it covers many windows.
        const curve = new Float64Array(2 * maxShift + 1);
        let best = { shift: 0, score: -1 };
        for (let s = -maxShift; s <= maxShift; s++) {
            let h = 0;
            for (let p = 0; p < starts.length; p++) {
                const start = Math.max(0, starts[p] + s);
                const end = Math.min(n, ends[p] + s);
                if (start < end) h += speech[end] - speech[start];
            }
            const sc = curve[s + maxShift] = h * invLen;
            if (sc > best.score) best = { shift: s, score: sc };
        }
        // margin: lead over the best shift more than 2 s away; small margin = ambiguous fit
        let runnerUp = 0;
        for (let s = -maxShift; s <= maxShift; s++) if (Math.abs(s - best.shift) > 20) runnerUp = Math.max(runnerUp, curve[s + maxShift]);
        let atZero = 0;
        if (k === 1) {
            const r = Math.min(3, maxShift);
            for (let s = -r; s <= r; s++) atZero = Math.max(atZero, curve[s + maxShift]);
        }
        return { scale: k, offset: best.shift * WIN, score: best.score, margin: best.score - runnerUp, atZero };
    };
    const base = fit(1);
    if (!base) return null;
    let best = base;
    for (const k of [25 / 23.976, 23.976 / 25, 24 / 23.976, 23.976 / 24, 25 / 24, 24 / 25]) {
        const r = fit(k);
        if (r && r.score > best.score) best = r;
    }
    // A frame-rate fix stretches every line: only take it when it clearly beats a plain shift
    if (best !== base && !(best.score > base.score * 1.15 && best.score - base.score > 0.05)) best = base;
    return { ...best, atZero: base.atZero };
}

async function scoreSubtitle(filePath, vtt, audio = 0) {
    const mask = filePath ? await speechMask(filePath, audio) : null;
    if (!mask) return null;
    // ~7M comparisons per candidate: keep it off the main thread
    const align = (cues) => runPure(`const WIN = ${WIN};
${alignScore}`, 'alignScore', [mask, cues]);
    const cues = cueTimes(vtt);
    const fit = await align(cues);
    // Constant music and dense dialogue (anime) flatten the curve, so the lead can stay small on a right
    // answer. Then fit each half alone: a right subtitle finds the same shift twice, a wrong one doesn't.
    // Measured: Dr. Stone E07 margin 0.042, halves 6.2/6.1 s; wrong episode/film halves 17-140 s apart.
    if (fit && fit.margin < 0.05 && fit.margin >= 0.02) {
        const h = Math.floor(cues.length / 2);
        const [a, b] = await Promise.all([align(cues.slice(0, h)), align(cues.slice(h))]);
        fit.agree = !!(a && b && Math.abs(a.offset - fit.offset) <= 0.5 && Math.abs(b.offset - fit.offset) <= 0.5);
    }
    return fit;
}

module.exports = { scoreSubtitle, cancelOtherMasks, inputArgs, alignScore, cueTimes, toVtt };
