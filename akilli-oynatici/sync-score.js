// Scores a subtitle against the video's speech (main process): the audio check behind "sync subtitles to audio".
// A speech mask per 100 ms window is correlated with the cue times; the best shift and how clear it is come back.
const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');
const { getBinaryPath } = require('./stream-server');
const { runPure } = require('./run-pure');
const SubtitleEngine = require('./js/subtitle-engine.js');

const WIN = 0.1;            // speech mask resolution, seconds
const MASK_SECONDS = 1200;  // shortcut: only the first 20 min are analysed; enough for alignment
const MASK_PIECE = 300;     // decoded side by side in pieces of this many seconds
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
function modelDir() {
    for (const d of [process.resourcesPath && path.join(process.resourcesPath, 'models'), path.join(__dirname, 'models')]) {
        if (d && fs.existsSync(path.join(d, 'sh.rnnn'))) return d;
    }
    return null;
}

// Speech activity mask, per 100 ms window: 1 where the voice band is louder than the file's
// own adaptive threshold. RNNoise first strips music and effects: with plain band energy a
// music-heavy film (Sintel) aligned 30+ s off; with RNNoise it lands within 0.4 s.
// Raw PCM starts at the first audio sample, but the player's clock starts at the container start.
// When the audio track starts later (or earlier), the mask must be shifted by that lead.
// A local file path, or { url, referer, hls } for a stream from the browser extension: the host checks the
// site's Referer, and such sites name HLS playlists and segments .txt/.jpg, which ffmpeg refuses by default
function inputArgs(src) {
    if (typeof src === 'string') return ['-i', src];
    const a = [];
    if (src.referer) a.push('-headers', `Referer: ${src.referer}/\r\nOrigin: ${src.referer}\r\n`);
    // -f hls: ffmpeg won't detect a playlist named .txt by its content
    if (src.hls) a.push('-f', 'hls', '-extension_picky', '0', '-allowed_extensions', 'ALL', '-allowed_segment_extensions', 'ALL');
    return [...a, '-i', src.url];
}

function audioLead(filePath, audio = 0) {
    return new Promise((resolve) => {
        execFile(getBinaryPath('ffprobe'), ['-v', 'error', '-select_streams', `a:${audio}`, '-show_entries', 'stream=start_time:format=start_time',
            '-of', 'json', ...inputArgs(filePath)], { timeout: 30000 }, (err, stdout) => {
            try {
                const d = JSON.parse(stdout);
                const a = parseFloat(d.streams[0].start_time), f = parseFloat(d.format.start_time);
                resolve(isFinite(a) && isFinite(f) ? a - f : 0);
            } catch (e) { resolve(0); }
        });
    });
}

const maskCache = new Map();
function speechMask(src, audio = 0) {
    const filePath = (typeof src === 'string' ? src : src.url) + '|' + audio;   // cache key
    if (maskCache.has(filePath)) return maskCache.get(filePath);
    if (maskCache.size >= 50) maskCache.delete(maskCache.keys().next().value);
    const p = new Promise((resolve) => {
        const dir = modelDir();
        const filter = (dir ? 'aresample=48000,arnndn=m=sh.rnnn,' : '') + 'highpass=f=300,lowpass=f=3400';
        const lead = audioLead(src, audio);
        // RNNoise runs on one core: the minutes are decoded as pieces side by side (a phone: 35 s -> ~8 s for 12 min)
        const piece = (start) => new Promise((done) => {
            const proc = spawn(getBinaryPath('ffmpeg'), ['-v', 'quiet', '-ss', String(start), '-t', String(MASK_PIECE), ...inputArgs(src), '-map', `0:a:${audio}`,
                '-af', filter, '-ac', '1', '-ar', '8000', '-f', 's16le', 'pipe:1'], dir ? { cwd: dir } : undefined);
            const chunks = [];
            proc.stdout.on('data', c => chunks.push(c));
            proc.on('error', () => done(null));
            proc.on('close', () => done(Buffer.concat(chunks)));
        });
        Promise.all(Array.from({ length: MASK_SECONDS / MASK_PIECE }, (_, i) => piece(i * MASK_PIECE))).then(async (pieces) => {
            try {
                if (pieces.includes(null)) return resolve(null);
                // Every piece but the last fills its length, so each later one keeps its place in time. The
                // first starts where the audio does (its lead): padded in front, the whole mask starts at 0.
                const full = MASK_PIECE * 8000 * 2;
                const last = pieces.map(b => b.length > 0).lastIndexOf(true);
                const fit = (b, i) => {
                    if (i === last) return b;
                    const pad = Buffer.alloc(Math.max(0, full - b.length));
                    return (i === 0 ? Buffer.concat([pad, b]).subarray(-full) : Buffer.concat([b, pad]).subarray(0, full));
                };
                let buf = Buffer.concat(pieces.slice(0, last + 1).map(fit));
                if (buf.byteOffset % 2 !== 0) buf = Buffer.from(buf);
                const samples = new Int16Array(buf.buffer, buf.byteOffset, Math.floor(buf.length / 2));
                const w = 8000 * WIN;
                const energy = [];
                for (let i = 0; i + w <= samples.length; i += w) {
                    let sum = 0;
                    for (let j = i; j < i + w; j++) sum += samples[j] * samples[j];
                    energy.push(Math.log10(1 + sum / w));
                }
                if (energy.length < 50) return resolve(null);
                const sorted = [...energy].sort((a, b) => a - b);
                const med = sorted[Math.floor(sorted.length * 0.5)], p90 = sorted[Math.floor(sorted.length * 0.9)];
                const th = med + 0.4 * (p90 - med);
                const mask = Uint8Array.from(energy, e => (e > th ? 1 : 0));
                const shift = last > 0 ? 0 : Math.round((await lead) / WIN);   // more pieces: already placed from 0
                if (shift > 0) { const padded = new Uint8Array(mask.length + shift); padded.set(mask, shift); return resolve(padded); }
                resolve(shift < 0 ? mask.slice(-shift) : mask);
            } catch {
                resolve(null);
            }
        });
    });
    maskCache.set(filePath, p);
    p.then(v => { if (!v) maskCache.delete(filePath); });
    return p;
}

// Fraction of subtitle time that lands on speech. Searches a shift within +/-120 s and the
// common frame-rate mismatches (PAL 25 vs film 23.976/24), like ffsubsync's ratio search.
// Result: subtitle time t belongs at t * scale + offset.
function alignScore(mask, cues, maxShift = 1200) {
    const n = mask.length;
    const fit = (k) => {
        const idx = [];
        const seen = new Uint8Array(n);
        for (const [a, b] of cues) {
            for (let i = Math.max(0, Math.floor(a * k / WIN)); i < Math.min(n, Math.ceil(b * k / WIN)); i++) {
                if (!seen[i]) { seen[i] = 1; idx.push(i); }
            }
        }
        if (idx.length < 20) return null;
        const hitsAt = (s) => { let h = 0; for (const i of idx) { const j = i + s; if (j >= 0 && j < n && mask[j]) h++; } return h / idx.length; };
        const curve = new Float64Array(2 * maxShift + 1);
        let best = { shift: 0, score: -1 };
        for (let s = -maxShift; s <= maxShift; s++) { const sc = curve[s + maxShift] = hitsAt(s); if (sc > best.score) best = { shift: s, score: sc }; }
        // margin: lead over the best shift more than 2 s away; small margin = ambiguous fit
        let runnerUp = 0;
        for (let s = -maxShift; s <= maxShift; s++) if (Math.abs(s - best.shift) > 20) runnerUp = Math.max(runnerUp, curve[s + maxShift]);
        let atZero = 0;
        if (k === 1) for (let s = -3; s <= 3; s++) atZero = Math.max(atZero, hitsAt(s));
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

// The shift found for a subtitle can be trusted: a clear lead, or both halves agreeing on it
const sureFit = (a) => !!a && (a.margin >= 0.05 || a.agree === true);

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

module.exports = { scoreSubtitle, inputArgs, alignScore, cueTimes, toVtt };
