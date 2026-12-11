// Multi-source subtitle finder (main process).
// Sources: OpenSubtitles V3 (Stremio, keyless) + Gestdown (Addic7ed, keyless).
// Candidates are ranked by file-hash match, release-name match, language and
// downloads, then the top few are scored against the video's speech activity.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { spawn, execFile } = require('node:child_process');
const { getBinaryPath } = require('./stream-server');
const { runPure } = require('./run-pure');
const SubtitleEngine = require('./js/subtitle-engine.js');

const CINEMETA = 'https://v3-cinemeta.strem.io';
const OS_V3 = 'https://opensubtitles-v3.strem.io';
const GESTDOWN = 'https://api.gestdown.info';
const WYZIE = 'https://sub.wyzie.io';
const SUBSOURCE = 'https://api.subsource.net/api/v1';
const SUBDL = 'https://api.subdl.com/api/v1';
const TA = 'https://turkcealtyazi.org';
// Keys ship inside the app (subtitle-keys.json, kept out of git); a missing key skips that source
const KEYS = (() => { try { return require('./subtitle-keys.json'); } catch { return {}; } })();
// Any code a source uses (tr, tur, TR) -> ISO 639-1
const LANGS = Object.fromEntries(SubtitleEngine.SUB_LANGS.flatMap(([c, , , iso3]) => [c, ...iso3].map(k => [k, c])));
const langName = (c) => SubtitleEngine.SUB_LANGS.find(l => l[0] === c)[2];
const WIN = 0.1;            // speech mask resolution, seconds
const MASK_SECONDS = 1200;  // shortcut: only the first 20 min are analysed; enough for alignment
const MASK_PIECE = 300;     // decoded side by side in pieces of this many seconds
const AUDIO_SCORE_TOP = 4;  // how many candidates get audio-scored
const LIST_SIZE = 8;        // distinct files offered in the list
const MAX_DOWNLOADS = 24;   // shortcut: stops looking for distinct files after this many downloads

async function getJson(url, opts = {}) {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000), ...opts, headers: { 'User-Agent': 'EchoPlay', ...(opts.headers || {}) } });
    if (!res.ok) throw new Error(`${res.status} ${url}`);
    return res.json();
}

// SubSource wants its key as a header on downloads too; the URL the renderer holds stays key-free
const authHeaders = (url) => (url.startsWith(SUBSOURCE) && KEYS.subsource ? { 'X-API-Key': KEYS.subsource } : {});

async function getText(url, ms = 10000) {
    const res = url.startsWith(TA) ? await turkceAltyaziDownload(url, ms) : await fetch(url, { signal: AbortSignal.timeout(ms), headers: { 'User-Agent': 'EchoPlay', ...authHeaders(url) } });
    if (!res.ok) throw new Error(`${res.status} ${url}`);
    let buf = Buffer.from(await res.arrayBuffer());
    if (buf[0] === 0x50 && buf[1] === 0x4b) buf = unzipSubtitle(buf);
    // UTF-16 BOM, UTF-8, else Windows-1254 (legacy Turkish files): the same rule as a file opened in the player
    return SubtitleEngine.decodeBuffer(buf);
}

// SubDL and SubSource send zips: return the first .srt/.vtt inside
function unzipSubtitle(buf) {
    const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
    if (end < 0) throw new Error('Bozuk zip');
    let p = buf.readUInt32LE(end + 16);
    for (let i = buf.readUInt16LE(end + 10); i > 0; i--) {
        const method = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20), nameLen = buf.readUInt16LE(p + 28);
        const local = buf.readUInt32LE(p + 42), name = buf.toString('latin1', p + 46, p + 46 + nameLen);
        p += 46 + nameLen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
        if (!/\.(srt|vtt)$/i.test(name) || (method !== 0 && method !== 8)) continue;   // stored/deflate only: LZMA/bzip2 bytes are no subtitle
        const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
        const data = buf.subarray(start, start + size);
        return method === 8 ? zlib.inflateRawSync(data) : data;
    }
    throw new Error('Zip içinde altyazı yok');
}

// OpenSubtitles hash: file size + 64-bit sum of the first and last 64 KiB
function openSubtitlesHash(filePath) {
    const size = fs.statSync(filePath).size;
    if (size < 131072) return null;
    const fd = fs.openSync(filePath, 'r');
    try {
        let sum = BigInt(size);
        for (const pos of [0, size - 65536]) {
            const buf = Buffer.alloc(65536);
            fs.readSync(fd, buf, 0, 65536, pos);
            for (let i = 0; i < 65536; i += 8) sum += buf.readBigUInt64LE(i);
        }
        return { hash: (sum & 0xFFFFFFFFFFFFFFFFn).toString(16).padStart(16, '0'), size };
    } finally {
        fs.closeSync(fd);
    }
}

const norm = (s) => (s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ').trim();
const tokens = (s) => new Set(norm(s).split(' ').filter(t => t.length > 1));

const SERIES_TYPES = new Set(['tvSeries', 'tvMiniSeries']);

// IMDb suggestion API ranks by popularity; Cinemeta is the fallback.
async function resolveImdb(title, isEpisode) {
    const q = encodeURIComponent(title.toLowerCase());
    const hits = await getJson(`https://v3.sg.media-imdb.com/suggestion/x/${q}.json`)
        .then(d => (d.d || []).filter(x => /^tt\d+$/.test(x.id) && x.qid)
            .map(x => ({ imdb: x.id, type: SERIES_TYPES.has(x.qid) ? 'series' : 'movie', name: x.l })))
        .catch(() => []);
    if (!hits.length) {
        for (const type of ['series', 'movie']) {
            const metas = await getJson(`${CINEMETA}/catalog/${type}/top/search=${q}.json`).then(d => d.metas || []).catch(() => []);
            for (const m of metas) hits.push({ imdb: m.imdb_id || m.id, type, name: m.name });
        }
    }
    const wantType = isEpisode ? 'series' : 'movie';
    return hits.find(h => h.type === wantType) || hits[0] || null;
}

async function searchOpenSubtitlesV3(id, hashInfo) {
    const extra = hashInfo ? `/videoHash=${hashInfo.hash}&videoSize=${hashInfo.size}` : '';
    const data = await getJson(`${OS_V3}/subtitles/${id.type}/${id.key}${extra}.json`);
    return (data.subtitles || []).filter(s => LANGS[s.lang]).map(s => ({
        source: 'OpenSubtitles',
        lang: LANGS[s.lang],
        release: s.movieReleaseName || s.subtitleFileName || '',
        downloads: parseInt(s.g, 10) || 0,
        hashMatch: s.m === 'h',
        url: s.url
    }));
}

async function searchGestdown(name, season, episode, langs = ['tr', 'en']) {
    if (!season || !episode) return [];
    // 404 means Addic7ed has no such show, not a failure
    const shows = (await getJson(`${GESTDOWN}/shows/search/${encodeURIComponent(name)}`).catch(e => (e.message.startsWith('404') ? {} : Promise.reject(e)))).shows || [];
    const show = shows.find(s => norm(s.name) === norm(name)) || shows[0];
    if (!show) return [];
    const out = [];
    for (const lang of langs) {
        const d = await getJson(`${GESTDOWN}/subtitles/get/${show.id}/${season}/${episode}/${langName(lang)}`).catch(() => null);
        for (const s of (d && d.matchingSubtitles) || []) {
            if (!s.completed) continue;
            out.push({ source: 'Addic7ed', lang, release: s.version || '', downloads: s.downloadCount || 0, hashMatch: false, url: GESTDOWN + s.downloadUri });
        }
    }
    return out;
}

// The three keyed sources: id = { imdb, season, episode } (season/episode only for series)
async function searchWyzie(id) {
    const ep = id.episode ? `&season=${id.season}&episode=${id.episode}` : '';
    const data = await getJson(`${WYZIE}/search?id=${id.imdb}${ep}&language=${id.langs.join(',')}&format=srt&key=${encodeURIComponent(KEYS.wyzie)}`);
    // Wyzie answers pt-BR / pt-PT
    const lang = (s) => LANGS[String(s.language).toLowerCase()];
    return (Array.isArray(data) ? data : []).filter(s => lang(s) && !s.ai && !s.machine).map(s => ({ // ai/machine: auto-translated
        source: 'Wyzie', lang: lang(s), release: s.release || s.fileName || '',
        downloads: s.downloadCount || 0, hashMatch: false, url: s.url
    }));
}

async function searchSubSource(id) {
    const headers = { 'X-API-Key': KEYS.subsource };
    const season = id.episode ? `&season=${id.season}` : '';
    const movies = (await getJson(`${SUBSOURCE}/movies/search?searchType=imdb&imdb=${id.imdb}${season}`, { headers })).data || [];
    if (!movies.length) return [];
    // One series entry holds the whole season: keep the files that name this episode
    const epRe = id.episode ? new RegExp(`E0*${id.episode}(?!\\d)`, 'i') : null;
    const out = [];
    for (const lang of id.langs) {
        const d = await getJson(`${SUBSOURCE}/subtitles?movieId=${movies[0].movieId}&language=${lang === 'pb' ? 'brazilian_portuguese' : langName(lang).toLowerCase()}&limit=50&sort=popular`, { headers });
        for (const s of d.data || []) {
            const release = [].concat(s.releaseInfo || []).join(' ');
            if (s.files > 1 || (epRe && !epRe.test(release))) continue;
            out.push({ source: 'SubSource', lang, release, downloads: s.downloads || 0, hashMatch: false, url: `${SUBSOURCE}/subtitles/${s.subtitleId}/download` });
        }
        if (out.length) break;   // the wanted language found: English is not needed
    }
    return out;
}

async function searchSubDL(id) {
    const ep = id.episode ? `&type=tv&season_number=${id.season}&episode_number=${id.episode}&full_season=0` : '&type=movie';
    // Wanted language first: with it and EN together a page of English hides the wanted ones
    for (const language of id.langs.map(l => (l === 'pb' ? 'BR_PT' : l.toUpperCase()))) {
        const data = await getJson(`${SUBDL}/subtitles?api_key=${encodeURIComponent(KEYS.subdl)}&imdb_id=${id.imdb}${ep}&languages=${language}&subs_per_page=30&client=custom_integration`);
        if (data.status === false) throw new Error(data.error || 'SubDL hatası');
        const out = (data.subtitles || [])
            // A file spanning several episodes (S01E02-E04) would open on the wrong one
            .filter(s => s.url && !(id.episode && s.episode_end > s.episode_from))
            .map(s => ({
                // Download links work without the key, so it is cut off and never reaches the renderer or the cache
                source: 'SubDL', lang: LANGS[language.toLowerCase()], release: s.release_name || s.name || '', downloads: 0, hashMatch: false, url: 'https://dl.subdl.com' + s.url.split('?')[0]
            }));
        if (out.length) return out;
    }
    return [];
}

// turkcealtyazi.org has no API: an IMDb search redirects to the title page, whose rows link to /sub/<id> pages
const TA_HEADERS = { 'User-Agent': 'Mozilla/5.0 EchoPlay' };
const stripTags = (h) => (h || '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

function parseTurkceAltyazi(html, season, episode) {
    const out = [];
    for (const row of html.split('<div class="altsonsez').slice(1)) {
        const href = row.match(/href="(\/sub\/\d+\/[^"]+)"/), flag = row.match(/class="aldil"><span class="flag(\w+)/);
        const lang = flag && LANGS[flag[1]];
        if (!href || !lang) continue;
        const cd = stripTags((row.match(/class="alcd">([\s\S]*?)<\/div>/) || [])[1]);
        if (episode) {
            // Season packs are multi-file zips and specials have no number: only this exact episode
            const s = cd.match(/S\s*(\d+)/), e = cd.match(/E\s*(\d+)/);
            if (!s || !e || +s[1] !== +season || +e[1] !== +episode) continue;
        } else if (cd !== '1') continue;   // multi-CD films come as several files
        out.push({
            source: 'TürkçeAltyazı', lang,
            release: stripTags((row.match(/class="ripdiv">([\s\S]*?)<\/div>/) || [])[1]),
            downloads: parseInt(stripTags((row.match(/class="alindirme">([^<]*)/) || [])[1]).replace(/\D/g, ''), 10) || 0,
            hashMatch: false, url: TA + href[1]
        });
    }
    return out;
}

async function searchTurkceAltyazi(id) {
    const res = await fetch(`${TA}/find.php?cat=sub&find=${id.imdb}`, { signal: AbortSignal.timeout(10000), headers: TA_HEADERS });
    if (!res.ok) throw new Error(`${res.status} turkcealtyazi.org`);
    return parseTurkceAltyazi(SubtitleEngine.decodeBuffer(Buffer.from(await res.arrayBuffer())), id.season, id.episode);
}

// The /sub page holds a one-time form; posting it returns the zip
async function turkceAltyaziDownload(url, ms) {
    const page = await fetch(url, { signal: AbortSignal.timeout(ms), headers: TA_HEADERS });
    if (!page.ok) throw new Error(`${page.status} ${url}`);
    const html = await page.text();
    const field = (n) => (html.match(new RegExp(`name="${n}" value="([^"]*)"`)) || [])[1];
    if (!field('idid') || !field('altid') || !field('sidid')) throw new Error('turkcealtyazi.org indirme formu bulunamadı');
    return fetch(`${TA}/ind`, {
        method: 'POST', signal: AbortSignal.timeout(ms),
        headers: { ...TA_HEADERS, Referer: url, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ idid: field('idid'), altid: field('altid'), sidid: field('sidid') })
    });
}

function rankCandidates(cands, fileName, pref = 'tr') {
    const fileTok = tokens(fileName);
    for (const c of cands) {
        const rel = tokens(c.release);
        let overlap = 0;
        for (const t of rel) if (fileTok.has(t)) overlap++;
        c.releaseScore = rel.size ? overlap / rel.size : 0;
        c.rank = (c.hashMatch ? 100 : 0) + (c.lang === pref ? 20 : 0) + c.releaseScore * 30 + Math.log10(1 + c.downloads) * 2;
    }
    // Dedupe identical releases from different sources, keep the best-ranked
    const seen = new Map();
    for (const c of cands.sort((a, b) => b.rank - a.rank)) {
        const key = c.lang + '|' + norm(c.release);
        if (!seen.has(key)) seen.set(key, c);
    }
    return [...seen.values()];
}

const toVtt = SubtitleEngine.srtToVtt;

// Same file whatever the site, file name, encoding or <i> tags: its cue times and words.
// A resynced copy has other times, so it counts as its own file.
const subtitleFingerprint = (vtt) => crypto.createHash('sha1').update(norm(vtt.replace(/<[^>]*>/g, ''))).digest('hex');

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

function cachePath(userDataDir, filePath, meta) {
    // Keyed sources in the key: a result saved before a key was added would hide that source's files
    let key = JSON.stringify([meta.title, meta.season, meta.episode, meta.lang || 'tr', Object.keys(KEYS).filter(k => KEYS[k]).sort(), 'dedupe']);
    try { const st = fs.statSync(filePath); key += st.size + ':' + st.mtimeMs; } catch {}
    return path.join(userDataDir, 'subtitle-cache', crypto.createHash('sha1').update(key).digest('hex') + '.json');
}

// quick: the top-ranked subtitle without waiting for the audio scoring (best.audio unset), to show it at once.
// The full call that follows reuses that search and its downloads and only waits for the speech analysis.
const gathered = new Map();   // file|meta -> { at, p }: one search shared by a quick call and the full one
async function findSubtitles({ filePath, meta, userDataDir, force = false, quick = false }) {
    const cacheFile = userDataDir ? cachePath(userDataDir, filePath, meta) : null;
    if (!force && cacheFile && fs.existsSync(cacheFile)) {
        try { return { ...JSON.parse(fs.readFileSync(cacheFile, 'utf8')), cached: true }; } catch {}
    }
    if (filePath) speechMask(filePath);   // the speech analysis runs while the sources answer; scoring awaits it
    const key = filePath + '|' + JSON.stringify(meta);
    for (const [k, g] of gathered) if (Date.now() - g.at > 60000) gathered.delete(k);
    if (!gathered.has(key)) gathered.set(key, { at: Date.now(), p: gatherSubtitles(filePath, meta) });
    const found = await gathered.get(key).p;
    if (!quick) gathered.delete(key);
    const strip = ({ vtt, ...c }) => c;
    if (!found.listed) return { best: null, candidates: [], reason: found.reason, errors: found.errors };
    const listed = found.listed, errors = [...found.errors];
    if (quick) return { best: { ...strip(listed[0]), vtt: listed[0].vtt }, candidates: listed.map(strip), reason: null, errors };

    // Audio-score the top few; the rest stay as manual choices
    const usable = listed.slice(0, AUDIO_SCORE_TOP);
    await Promise.all(usable.map(async (c) => {
        try { c.audio = await scoreSubtitle(filePath, c.vtt); } catch (e) { errors.push(`${c.source}: ${e.message}`); }
    }));

    // Hash match wins; then how well each fits the audio: after its shift when that shift is certain
    // (the player applies it), else as it is. A subtitle made for another cut of the episode (TV vs BD)
    // fits the first minutes unshifted but drifts later: it is never certain, so it no longer beats one
    // that is off by a constant second (Code Geass E03: [gg] TV sub 0.42 unshifted, drifts 2 s after
    // minute 16; a BD-timed sub fits everywhere after -1.0 s).
    const fit = (c) => (!c.audio ? 0 : sureFit(c.audio) ? c.audio.score : c.audio.atZero);
    usable.sort((a, b) => (b.hashMatch - a.hashMatch) || (fit(b) - fit(a)) || (b.rank - a.rank));
    const best = usable[0];
    const result = { best: { ...strip(best), vtt: best.vtt, lang: best.lang }, candidates: listed.map(strip), reason: null, errors };
    // A source that failed (timeout, 5xx) may hold the better subtitle: don't keep a partial answer
    if (cacheFile && !errors.length) {
        fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
        fs.writeFileSync(cacheFile, JSON.stringify(result));
    }
    return result;
}

// The sources' answers for this file, ranked, downloaded, each distinct file once: { listed, errors } or { reason, errors }
async function gatherSubtitles(filePath, meta) {
    const errors = [];
    const fileName = filePath ? path.basename(filePath) : (meta.title || '');
    const isEpisode = meta.episode > 0;
    const pref = LANGS[meta.lang] || 'tr';
    const langs = pref === 'en' ? ['en'] : [pref, 'en'];   // English is the fallback
    let id = meta.imdb ? { imdb: meta.imdb, type: isEpisode ? 'series' : 'movie', name: meta.title } : null;
    if (!id && meta.title) id = await resolveImdb(meta.title, isEpisode).catch(e => { errors.push('Cinemeta: ' + e.message); return null; });

    let hashInfo = null;
    try { if (filePath) hashInfo = openSubtitlesHash(filePath); } catch {}

    const jobs = [];
    if (id) {
        const key = id.type === 'series' ? `${id.imdb}:${meta.season || 1}:${meta.episode || 1}` : id.imdb;
        jobs.push(searchOpenSubtitlesV3({ type: id.type, key }, hashInfo).catch(e => { errors.push('OpenSubtitles: ' + e.message); return []; }));
        jobs.push(searchTurkceAltyazi({ imdb: id.imdb, season: meta.season || 1, episode: isEpisode ? meta.episode : 0 }).catch(e => { errors.push('TürkçeAltyazı: ' + e.message); return []; }));
    }
    if (id) {
        const keyed = { langs, imdb: id.imdb, season: isEpisode ? (meta.season || 1) : 0, episode: isEpisode ? meta.episode : 0 };
        for (const [name, key, search] of [['Wyzie', 'wyzie', searchWyzie], ['SubSource', 'subsource', searchSubSource], ['SubDL', 'subdl', searchSubDL]]) {
            if (KEYS[key]) jobs.push(search(keyed).catch(e => { errors.push(`${name}: ${e.message.replace(/(key|api_key)=[^&\s]+/g, '$1=***')}`); return []; }));
        }
    }
    if (isEpisode) {
        jobs.push(searchGestdown(meta.title || (id && id.name), meta.season || 1, meta.episode, langs).catch(e => { errors.push('Addic7ed: ' + e.message); return []; }));
    }
    let cands = rankCandidates((await Promise.all(jobs)).flat(), fileName, pref).filter(c => langs.includes(c.lang));
    if (cands.some(c => c.lang === pref)) cands = cands.filter(c => c.lang === pref);

    if (!cands.length) {
        const reason = !id ? `"${meta.title}" için IMDb kaydı bulunamadı` : `Kaynaklarda bu bölüm için ${SubtitleEngine.SUB_LANGS.find(l => l[0] === pref)[1]}${pref === 'en' ? '' : ' veya İngilizce'} altyazı yok`;
        return { reason, errors };
    }

    // Sites re-host each other's files under other names: download in rank order and list each file once
    const listed = [];
    const prints = new Set();
    for (let i = 0; i < Math.min(cands.length, MAX_DOWNLOADS) && listed.length < LIST_SIZE; i += 4) {
        const batch = cands.slice(i, Math.min(i + 4, MAX_DOWNLOADS));
        await Promise.all(batch.map(async (c) => {
            try { c.vtt = toVtt(await getText(c.url)); } catch (e) { errors.push(`${c.source}: ${e.message}`); }
        }));
        for (const c of batch) {
            if (!c.vtt || listed.length >= LIST_SIZE) continue;
            const print = subtitleFingerprint(c.vtt);
            if (prints.has(print)) continue;
            prints.add(print);
            listed.push(c);
        }
    }
    if (!listed.length) return { reason: 'Altyazı dosyaları indirilemedi', errors };
    return { listed, errors };
}

async function downloadCandidate(url, filePath, audio = 0) {
    // Only fetch from the sources this module itself returned
    if (!/^https:\/\/([a-z0-9-]+\.)*(strem\.io|gestdown\.info|wyzie\.io|subsource\.net|subdl\.com|turkcealtyazi\.org)\//.test(url)) throw new Error('Bilinmeyen altyazı adresi');
    const vtt = toVtt(await getText(url));
    return { vtt, audio: await scoreSubtitle(filePath, vtt, audio) };
}

module.exports = { LANGS, subtitleFingerprint, unzipSubtitle, getJson, findSubtitles, searchGestdown, searchTurkceAltyazi, parseTurkceAltyazi, downloadCandidate, scoreSubtitle, inputArgs, openSubtitlesHash, rankCandidates, alignScore, cueTimes, toVtt, resolveImdb };
