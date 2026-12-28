const http = require('node:http');
const { spawn, execFile } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');

const binaryPathCache = new Map();
function getBinaryPath(name) {
    // 0. Android APK: binaries ship as lib<name>.so in the app's native library dir
    if (process.env.ECHOPLAY_BIN_DIR) return path.join(process.env.ECHOPLAY_BIN_DIR, 'lib' + name + '.so');
    if (binaryPathCache.has(name)) return binaryPathCache.get(name);
    const ext = process.platform === 'win32' ? '.exe' : '';
    let resolved = name;
    // 1. Packaged Electron extraResources (resources/bin/<name>.exe)
    if (process.resourcesPath) {
        const prodPath = path.join(process.resourcesPath, 'bin', name + ext);
        if (fs.existsSync(prodPath)) resolved = prodPath;
    }
    // 2. Local development folder (__dirname/bin/<name>.exe)
    if (resolved === name) {
        const devPath = path.join(__dirname, 'bin', name + ext);
        if (fs.existsSync(devPath)) resolved = devPath;
    }
    binaryPathCache.set(name, resolved);
    return resolved;
}

let server = null;
let serverPort = null;
let activeFfmpegProcesses = new Set();
// Per-run secret: without it any web page could ask this local server to read files
const streamToken = crypto.randomBytes(16).toString('hex');

const SUPPORTED_AUDIO_CODECS = new Set(['aac', 'mp3', 'opus', 'vorbis', 'flac']);
const SUPPORTED_VIDEO_CODECS = new Set(['h264', 'avc1', 'vp8', 'vp9', 'av1']);

// Conservative defaults. The renderer refines HEVC, AV1 and VP9 support against the device's MSE profiles.
function videoNeedsTranscode(codec, platform) {
    if (!codec || codec === 'h264' || codec === 'av1' || codec === 'vp9') return false;
    return !(platform === 'android' && codec === 'hevc');
}

// Encoders this ffmpeg build has, asked once
let encoderList = null;
function hasEncoder(name) {
    encoderList = encoderList || new Promise(resolve => execFile(getBinaryPath('ffmpeg'), ['-hide_banner', '-encoders'],
        { windowsHide: true, maxBuffer: 4e6 }, (err, stdout) => {
            if (err) encoderList = null;   // a failed run (busy phone) is asked again next time
            resolve(err ? '' : stdout);
        }));
    return encoderList.then(list => list.split('\n').some(l => l.trim().split(/\s+/)[1] === name));
}

const SW_ENCODER = {
    name: 'libx264',
    hw: false,
    inputArgs: ['-threads', '0'],
    videoArgs: ['-c:v', 'libx264', '-threads', '0', '-preset', 'ultrafast', '-crf', '22', '-pix_fmt', 'yuv420p']
};

const HW_ENCODER_CANDIDATES = [
    {
        name: 'h264_nvenc',
        hw: true,
        inputArgs: ['-hwaccel', 'auto'],
        videoArgs: ['-c:v', 'h264_nvenc', '-preset', 'p2', '-tune', 'll', '-rc', 'vbr', '-cq', '22', '-b:v', '0', '-bf', '0', '-rc-lookahead', '0', '-zerolatency', '1', '-pix_fmt', 'nv12']
    },
    {
        name: 'h264_qsv',
        hw: true,
        inputArgs: ['-hwaccel', 'auto'],
        videoArgs: ['-c:v', 'h264_qsv', '-preset', 'veryfast', '-global_quality', '22', '-look_ahead', '0', '-bf', '0', '-async_depth', '1', '-pix_fmt', 'nv12']
    },
    {
        name: 'h264_amf',
        hw: true,
        inputArgs: ['-hwaccel', 'auto'],
        videoArgs: ['-c:v', 'h264_amf', '-usage', 'ultralowlatency', '-quality', 'speed', '-rc', 'cqp', '-qp_i', '22', '-qp_p', '22', '-bf', '0', '-pix_fmt', 'nv12']
    }
];

let desktopEncoderPromise = null;
const cpuOnlyFiles = new Set();   // the GPU encoder broke off in the middle of these; other files keep it
function probeEncoder(cand) {
    return hasEncoder(cand.name).then(found => !found ? false : new Promise(resolve => {
        execFile(getBinaryPath('ffmpeg'), [
            '-v', 'error', '-f', 'lavfi', '-i', 'color=black:s=256x256:r=24',
            '-frames:v', '1', ...cand.videoArgs, '-f', 'null', '-'
        ], { timeout: 4000, windowsHide: true }, (err) => resolve(!err));
    }));
}

function selectDesktopEncoder() {
    if (desktopEncoderPromise) return desktopEncoderPromise;
    desktopEncoderPromise = (async () => {
        for (const cand of HW_ENCODER_CANDIDATES) {
            if (await probeEncoder(cand)) {
                console.log(`[StreamServer] GPU video kodlayıcı seçildi: ${cand.name}`);
                return cand;
            }
        }
        return SW_ENCODER;
    })();
    return desktopEncoderPromise;
}

const isHttpSource = (p) => typeof p === 'string' && /^https?:/i.test(p);
const isFdSource = (p) => typeof p === 'string'
    && /^http:\/\/127\.0\.0\.1:\d{1,5}\/fd\/[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\/[^/?#\\\s]+$/.test(p);
// ffmpeg goes by content, not by name: a "film.mp4" holding a DASH or concat list would open the files it names, also on
// another computer, and Windows signs in there by itself. So only real media; HLS lists are checked in handlers.js.
const MEDIA_FORMATS = 'matroska,webm,mov,mp4,m4a,3gp,3g2,mj2,avi,mpegts,mpeg,mpegvideo,m4v,h264,hevc,obu,ivf,asf,flv,ogg,rm,mxf,nut,dv,wtv,'
    + 'wav,w64,aiff,caf,mp3,aac,flac,ac3,eac3,dts,truehd,ape,tta,wv,amr';
function restrictedInputArgs(filePath) {
    if (process.platform !== 'android' && !process.env.ECHOPLAY_BIN_DIR) {
        if (process.platform !== 'win32' || isHttpSource(filePath)) return [];
        return ['-format_whitelist', MEDIA_FORMATS + (/\.m3u8$/i.test(filePath) ? ',hls,webvtt' : '')];
    }
    return ['-protocol_whitelist', isFdSource(filePath) ? 'http,tcp' : 'file,pipe'];
}
async function fileSignature(filePath) {
    if (isHttpSource(filePath)) return filePath;
    const st = await fs.promises.stat(filePath);
    return `${filePath}|${st.size}|${st.mtimeMs}`;
}

function computeStarts(streams, format, audioIndex) {
    const v = streams.find(x => x.codec_type === 'video' && !x.disposition?.attached_pic) || streams.find(x => x.codec_type === 'video');
    const a = streams.filter(x => x.codec_type === 'audio')[audioIndex];
    const base = parseFloat(format && format.start_time) || 0;
    const rel = (s) => (s && isFinite(parseFloat(s.start_time)) ? parseFloat(s.start_time) - base : 0);
    const rate = (r) => { const [n, m] = String(r || '').split('/').map(Number); return n > 0 && m > 0 ? n / m : 0; };
    const fps = v ? rate(v.avg_frame_rate) || rate(v.r_frame_rate) : 0;
    // A copied picture with B-frames starts that many frames late in the mp4 (its first frame
    // shows at pts = reorder delay); the AAC encoder puts 1024 samples of priming before the sound
    const videoDelay = v && fps ? (parseInt(v.has_b_frames, 10) || 0) / fps : 0;
    const aacPriming = 1024 / ((a && parseInt(a.sample_rate, 10)) || 48000);
    const stereoAac = a?.codec_name === 'aac' && a.channels === 2 && a.profile === 'LC';
    return { base, video: rel(v), audio: rel(a), videoDelay, aacPriming, stereoAac };
}

function rememberStart(key, val) {
    if (!startsCache.has(key) && startsCache.size >= 150) startsCache.delete(startsCache.keys().next().value);
    startsCache.set(key, val);
}

// Where the picture really stops, on the player's timeline. An MKV's duration can run seconds past it
// (25:11 for a picture ending at 24:58, one audio track padded to the end): the player then shows a frozen
// frame until the end. 0 when unknown or no video. Only the last minute is read.
function videoEnd(filePath, base, duration, videoStream) {
    return new Promise((resolve) => {
        if (!(duration > 0) || !videoStream) return resolve(0);
        const proc = execFile(getBinaryPath('ffprobe'), ['-v', 'error', '-read_intervals', `${Math.max(0, base + duration - 60)}%`,
            '-select_streams', String(videoStream.index), '-show_entries', 'packet=pts_time,duration_time', '-of', 'csv=p=0', ...restrictedInputArgs(filePath), filePath],
            { timeout: 10000, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => {
                activeFfmpegProcesses.delete(proc);
                if (err) return resolve(0);
                let end = 0;
                for (const line of (stdout || '').split(/\r?\n/)) {
                    const [pts, dur] = line.split(',').map(Number);
                    if (isFinite(pts)) end = Math.max(end, pts + (isFinite(dur) ? dur : 0));
                }
                resolve(end > 0 ? end - base : 0);
            });
        activeFfmpegProcesses.add(proc);
    });
}

const probeCache = new Map();
async function probeMedia(filePath, waitForEnd = false) {
    const result = await probeTracks(filePath);
    if (!result) return null;
    if (waitForEnd) await result.end;
    return result.meta;
}

async function probeTracks(filePath) {
    if (!filePath) return null;
    let sig;
    try {
        sig = await fileSignature(filePath);
    } catch {
        return null;
    }
    if (probeCache.has(sig)) return probeCache.get(sig);
    if (probeCache.size >= 100) probeCache.delete(probeCache.keys().next().value);

    const job = new Promise((resolve) => {
        const proc = execFile(getBinaryPath('ffprobe'), [
            '-v', 'quiet',
            '-print_format', 'json',
            '-show_streams',
            '-show_format',
            '-show_chapters',
            ...restrictedInputArgs(filePath),
            filePath
        ], { timeout: 30000, windowsHide: true, maxBuffer: 10 * 1024 * 1024 }, (err, stdout) => {
            activeFfmpegProcesses.delete(proc);
            if (err || !stdout) {
                console.warn('[StreamServer] ffprobe hatası veya ffprobe bulunamadı:', err?.message);
                probeCache.delete(sig);
                return resolve(null);
            }
            try {
                const data = JSON.parse(stdout);
                const streams = data.streams || [];
                
                let audioIndex = 0;
                const audioTracks = [];
                let subtitleIndex = 0;
                const subtitleTracks = [];
                let videoCodec = '';
                let fps = 0;
                let videoBitDepth = 8;
                let videoProfile = '';
                let videoWidth = 0;
                let videoHeight = 0;
                let videoLevel = 0;

                const mainVideo = streams.find(s => s.codec_type === 'video' && !s.disposition?.attached_pic)
                    || streams.find(s => s.codec_type === 'video');
                if (mainVideo) {
                    videoCodec = (mainVideo.codec_name || '').toLowerCase();
                    const [num, den] = String(mainVideo.avg_frame_rate || mainVideo.r_frame_rate || '0/1').split('/').map(Number);
                    fps = den ? num / den : 0;
                    videoProfile = mainVideo.profile || '';
                    videoWidth = mainVideo.width || 0;
                    videoHeight = mainVideo.height || 0;
                    videoLevel = mainVideo.level || 0;
                    const pf = mainVideo.pix_fmt || '';
                    const bprs = Number(mainVideo.bits_per_raw_sample) || 0;
                    if (/12/.test(pf) || /12/.test(videoProfile) || bprs >= 12) videoBitDepth = 12;
                    else if (/10|p010/i.test(pf) || /10/.test(videoProfile) || bprs >= 10) videoBitDepth = 10;
                }

                for (const s of streams) {
                    if (s.codec_type === 'audio') {
                        const codec = (s.codec_name || '').toLowerCase();
                        const lang = s.tags?.language || 'und';
                        const title = s.tags?.title || `Ses ${audioIndex + 1} (${lang.toUpperCase()})`;
                        audioTracks.push({
                            audioIndex: audioIndex++,
                            codec,
                            title,
                            language: lang,
                            channels: s.channels || 2,
                            isSupported: SUPPORTED_AUDIO_CODECS.has(codec),
                        });
                    } else if (s.codec_type === 'subtitle') {
                        const codec = (s.codec_name || '').toLowerCase();
                        const lang = s.tags?.language || 'und';
                        const title = s.tags?.title || `Altyazı ${subtitleIndex + 1} (${lang.toUpperCase()})`;
                        subtitleTracks.push({
                            subtitleIndex: subtitleIndex++,
                            codec,
                            title,
                            language: lang
                        });
                    }
                }

                const trackSlots = Math.max(1, audioTracks.length);
                for (let ai = 0; ai < trackSlots; ai++) {
                    rememberStart(`${sig}|${ai}`, computeStarts(streams, data.format, ai));
                }

                const isSupportedVideo = SUPPORTED_VIDEO_CODECS.has(videoCodec);
                const hasUnsupportedAudio = audioTracks.length > 0 && !audioTracks[0].isSupported;
                const needsTransmux = hasUnsupportedAudio || (!isSupportedVideo && !!videoCodec);
                const needsVideoTranscode = videoNeedsTranscode(videoCodec, process.platform);
                // Chapter times on the player's timeline, which starts at 0 (see streamStarts)
                const base = parseFloat(data.format?.start_time) || 0;
                const chapters = (data.chapters || []).map(c => ({
                    start: Math.max(0, parseFloat(c.start_time) - base),
                    end: Math.max(0, parseFloat(c.end_time) - base),
                    title: c.tags?.title || ''
                })).filter(c => isFinite(c.start)).sort((a, b) => a.start - b.start);

                const duration = parseFloat(data.format?.duration) || 0;
                // Android re-encodes with the phone's hardware encoder; if this ffmpeg has none, the video can't play
                const encoderOk = needsVideoTranscode && process.platform === 'android' ? hasEncoder('h264_mediacodec') : true;
                const meta = {
                    duration,
                    videoEnd: 0,
                    videoCodec,
                    videoBitDepth,
                    videoProfile,
                    videoPixelFormat: mainVideo?.pix_fmt || '',
                    videoWidth,
                    videoHeight,
                    videoLevel,
                    fps,
                    needsVideoTranscode,
                    videoUnsupported: false,
                    hasUnsupportedAudio,
                    needsTransmux,
                    audioTracks,
                    subtitleTracks,
                    chapters
                };
                const end = videoEnd(filePath, base, duration, mainVideo?.disposition?.attached_pic ? null : mainVideo)
                    .then(value => { meta.videoEnd = value; });
                Promise.resolve(encoderOk).then(encoder => {
                    meta.videoUnsupported = !encoder;
                    resolve({ meta, end });
                });
            } catch (parseErr) {
                console.error('[StreamServer] probe json parse hatası:', parseErr);
                probeCache.delete(sig);
                resolve(null);
            }
        });
        activeFfmpegProcesses.add(proc);
    });
    probeCache.set(sig, job);
    return job;
}

// A subtitle track is spread over the whole file, so all of it is read: 2 min plus its size at 20 MB/s (a slow USB
// disk). The size of a picked Android stream isn't known here: as for 10 GB.
async function readTimeout(filePath) {
    const size = isHttpSource(filePath) ? 10e9 : (await fs.promises.stat(filePath).catch(() => ({ size: 0 }))).size;
    return Math.round(120000 + size / 20e3);
}

// signal: another video was opened, stop reading this one
async function extractSubtitle(filePath, subtitleIndex, signal) {
    if (!filePath || subtitleIndex === undefined || signal?.aborted) return null;
    const timeout = await readTimeout(filePath);   // a stalled read (network share) must not leave the player waiting forever
    if (signal?.aborted) return null;
    return new Promise((resolve) => {
        const proc = spawn(getBinaryPath('ffmpeg'), [
            '-v', 'quiet',
            ...restrictedInputArgs(filePath), '-i', filePath,
            '-map', `0:s:${subtitleIndex}`,
            '-f', 'webvtt',
            'pipe:1'
        ], { timeout, signal, killSignal: 'SIGKILL', windowsHide: true });

        // Decode once at the end: a chunk can end in the middle of a 2-byte letter (ş, ğ, ı)
        const chunks = [];
        activeFfmpegProcesses.add(proc);
        proc.stdout.on('data', chunk => chunks.push(chunk));
        proc.on('close', (code) => {
            activeFfmpegProcesses.delete(proc);
            const vtt = Buffer.concat(chunks).toString('utf8');
            if (code === 0 && vtt.trim()) {
                resolve(vtt);
            } else {
                resolve(null);
            }
        });
        proc.on('error', () => { activeFfmpegProcesses.delete(proc); resolve(null); });
    });
}

// Start times of the video track and the chosen audio track (they often differ), relative to the
// file start. MPEG-TS files start at 1.4 s or even hours in; the player's timeline (and ffmpeg's -ss,
// and extracted subtitles) count from the file start, so `base` is the absolute file start.
const startsCache = new Map();
async function streamStarts(filePath, audioIndex, signal) {
    // sig includes size + mtime: a file replaced under the same name (a better release) has other start times
    const sig = await fileSignature(filePath).catch(() => filePath);
    const key = `${sig}|${audioIndex}`;
    if (startsCache.has(key)) return startsCache.get(key);
    // Don't share an in-flight request: its socket may be closed by the next seek.
    return new Promise((resolve) => {
        execFile(getBinaryPath('ffprobe'), ['-v', 'error', '-show_entries',
            'stream=codec_type,codec_name,channels,profile,start_time,has_b_frames,avg_frame_rate,r_frame_rate,sample_rate:stream_disposition=attached_pic:format=start_time',
            '-of', 'json', ...restrictedInputArgs(filePath), filePath],
            { timeout: 15000, windowsHide: true, signal }, (err, stdout) => {
                try {
                    const d = JSON.parse(stdout);
                    const starts = computeStarts(d.streams || [], d.format, audioIndex);
                    rememberStart(key, starts);
                    resolve(starts);
                } catch {
                    resolve({ base: 0, video: 0, audio: 0, videoDelay: 0, aacPriming: 0 });
                }
            });
    });
}

// Time of the last video keyframe at or before `time`: where ffmpeg -ss starts in stream-copy mode.
// ffprobe's -read_intervals and pts_time are absolute timestamps, not relative to the file start.
function keyframeBefore(filePath, time, signal) {
    return new Promise((resolve) => {
        if (signal && signal.aborted) return resolve(time);
        execFile(getBinaryPath('ffprobe'), ['-v', 'error', '-select_streams', 'V:0',
            '-show_entries', 'packet=pts_time,flags', '-of', 'csv=p=0', '-read_intervals', `${Math.max(0, time - 30)}%${time + 0.05}`,
            ...restrictedInputArgs(filePath), filePath],
            { timeout: 10000, windowsHide: true, signal }, (err, stdout) => {
                if (err) return resolve(time);
                let last = -Infinity;
                for (const line of stdout.split('\n')) {
                    const [pts, flags] = line.split(',');
                    const t = parseFloat(pts);
                    if (flags?.includes('K') && t <= time + 0.001 && t > last) last = t;
                }
                resolve(Number.isFinite(last) ? last : time);
            });
    });
}

// Whether the file has video frames between two player times. A variable-frame-rate file may hold one
// frame for seconds on a still scene; then no new frame showing is not a frozen decoder.
async function hasVideoFrames(filePath, from, to) {
    if (typeof filePath !== 'string' || !isFinite(from) || !isFinite(to) || to <= from) return true;
    const { base } = await streamStarts(filePath, 0);
    return new Promise((resolve) => {
        execFile(getBinaryPath('ffprobe'), ['-v', 'error', '-select_streams', 'V:0', '-show_entries', 'packet=pts_time',
            '-of', 'csv=p=0', '-read_intervals', `${base + from}%${base + to}`, ...restrictedInputArgs(filePath), filePath],
            { timeout: 10000, windowsHide: true }, (err, stdout) => {
                if (err) return resolve(true);   // can't tell: treat as a real freeze
                resolve((stdout || '').split(/\s+/).map(Number)
                    .some(t => isFinite(t) && t > base + from + 0.01 && t < base + to));
            });
    });
}

function startServer() {
    return new Promise((resolve) => {
        if (server && serverPort) return resolve(serverPort);

        server = http.createServer(async (req, res) => {
            let reqUrl;
            try { reqUrl = new URL(req.url, `http://127.0.0.1:${serverPort}`); } catch { res.writeHead(400); return res.end(); }   // "//"
            
            if (reqUrl.pathname === '/stream' && reqUrl.searchParams.get('token') !== streamToken) {
                res.writeHead(403);
                return res.end('Forbidden');
            }
            // Static renderer assets that must be fetched over http (wasm can't be fetched from file://)
            const asset = reqUrl.pathname.startsWith('/asset/') && ASSETS[reqUrl.pathname.slice(7)];
            if (asset && reqUrl.searchParams.get('token') === streamToken) {
                fs.readFile(path.join(__dirname, 'vendor', 'jassub', reqUrl.pathname.slice(7)), (err, data) => {
                    if (err) { res.writeHead(404); return res.end(); }
                    res.writeHead(200, { 'Content-Type': asset, 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'max-age=86400' });
                    res.end(data);
                });
                return;
            }
            if (reqUrl.pathname === '/stream') {
                const filePath = reqUrl.searchParams.get('file');
                const audioIndex = parseInt(reqUrl.searchParams.get('audio') || '0', 10);
                const startTime = parseFloat(reqUrl.searchParams.get('start') || '0');
                const transcodeVideo = reqUrl.searchParams.get('transcodeVideo') === '1';
                const audioDelay = parseFloat(reqUrl.searchParams.get('delay') || '0') || 0;

                if (!filePath) {
                    res.writeHead(400);
                    return res.end('Eksik dosya yolu');
                }

                const reqAbort = new AbortController();
                let currentProc = null;
                let started = false;
                let closed = false;
                const onDisconnect = () => {
                    if (closed) return;
                    closed = true;
                    reqAbort.abort();
                    if (currentProc) {
                        activeFfmpegProcesses.delete(currentProc);
                        kill(currentProc);
                        currentProc = null;
                    }
                };
                res.on('close', onDisconnect);
                res.on('finish', onDisconnect);
                res.on('error', onDisconnect);

                // The fragmented-mp4 muxer starts EVERY track at 0 on its own: it ignores -output_ts_offset and
                // -itsoffset, and drops any gap between audio and video. So both tracks are cut from the same
                // instant (the keyframe in copy mode), the player is told that instant (X-Media-Start ->
                // SourceBuffer.timestampOffset), and any audio lead/lag is baked into the audio samples.
                const [starts, chosenEncoder] = await Promise.all([
                    streamStarts(filePath, audioIndex, reqAbort.signal),
                    transcodeVideo && process.platform === 'win32' ? (cpuOnlyFiles.has(filePath) ? SW_ENCODER : selectDesktopEncoder()) : null
                ]);
                if (closed || req.socket?.destroyed || res.destroyed) return;
                const copySeek = startTime > 0 && !transcodeVideo;
                const seekTo = copySeek
                    ? Math.max(0, (await keyframeBefore(filePath, starts.base + startTime, reqAbort.signal)) - starts.base) : startTime;
                // The player may have seeked again (and dropped this request) while ffprobe ran:
                // no listener would ever kill an ffmpeg started now
                if (closed || req.socket?.destroyed || res.destroyed) return;
                const videoAt = Math.max(starts.video, seekTo), audioAt = Math.max(starts.audio, seekTo);
                // seconds the audio must play after the picture: the file's own offset + the user's delay - the AAC priming.
                // No B-frame term: the muxer shifts both tracks by the picture's reorder delay already (adding it made
                // the sound 80 ms late). The copied picture is read from an input seeked past the keyframe (below):
                // ffmpeg counts its time from that later -ss, so the sound, counted from the keyframe, landed that much
                // late too (199 ms in all after a seek on a 1440p episode; now 0 to -22 ms)
                const videoSeekPad = copySeek ? (starts.videoDelay ? 3 / 23 : 0) + 0.01 : 0;
                const copyAudio = starts.stereoAac && startTime === 0 && audioDelay === 0 && Math.abs(audioAt - videoAt) < 0.005;
                const audioShift = copyAudio ? 0 : (audioAt - videoAt) + audioDelay - starts.aacPriming - videoSeekPad;
                const mediaStart = videoAt;
                const input = [...restrictedInputArgs(filePath), '-i', filePath];

                const buildArgs = (enc) => {
                    const args = ['-hide_banner', '-loglevel', 'error'];
                    if (copySeek) {
                        // ffmpeg seeks 3/23 s before -ss when the video has B-frames (its dts heuristic): an -ss right on
                        // the keyframe lands on the keyframe before it, and in copy mode that whole earlier GOP comes
                        // along while the audio is cut at -ss: the picture ran a GOP (4 s) behind the sound. So the
                        // picture is read from its own input, seeked just past the keyframe without trimming (it starts
                        // on that keyframe), and the sound from a second input cut exactly at the keyframe.
                        args.push('-noaccurate_seek', '-ss', (seekTo + videoSeekPad).toFixed(3), ...input);
                        args.push('-ss', seekTo.toFixed(3), ...input);
                    } else {
                        if (enc && enc.inputArgs) args.push(...enc.inputArgs);
                        if (seekTo > 0) args.push('-ss', seekTo.toFixed(3));
                        args.push(...input);
                    }
                    const audioInput = copySeek ? 1 : 0;
                    args.push('-dn', '-sn', '-map_chapters', '-1');   // no chapter/data tracks in the MSE stream
                    args.push('-map', '0:V:0?');   // exclude album art
                    args.push('-map', `${audioInput}:a:${audioIndex}?`);   // ? : video-only files have no audio track
                    if (Math.abs(audioShift) >= 0.005) {
                        args.push('-af', audioShift > 0
                            ? `adelay=${Math.round(audioShift * 1000)}:all=1`
                            : `atrim=start=${(-audioShift).toFixed(3)},asetpts=PTS-STARTPTS`);
                    }

                    if (transcodeVideo && process.platform === 'android') {
                        // LGPL build without libx264: the phone's hardware H.264 encoder
                        args.push('-c:v', 'h264_mediacodec', '-b:v', '8M', '-pix_fmt', 'yuv420p');
                    } else if (transcodeVideo) {
                        args.push(...(enc || SW_ENCODER).videoArgs);
                    } else {
                        args.push('-c:v', 'copy');
                    }

                    if (copyAudio) args.push('-c:a', 'copy');
                    else args.push('-c:a', 'aac', '-b:a', '192k', '-ac', '2');
                    args.push(
                        '-strict', '-2',
                        '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
                        '-f', 'mp4',
                        'pipe:1'
                    );
                    return args;
                };

                const headers = {
                    'Content-Type': 'video/mp4',
                    'Access-Control-Allow-Origin': '*',
                    'Access-Control-Expose-Headers': 'X-Media-Start',
                    'X-Media-Start': mediaStart.toFixed(3),
                    'Cache-Control': 'no-cache, no-store',
                    'Connection': 'keep-alive'
                };

                const launchFfmpeg = (enc, canFallbackToSw) => {
                    if (closed || req.socket?.destroyed || res.destroyed) return;
                    const proc = spawn(getBinaryPath('ffmpeg'), buildArgs(enc), { windowsHide: true });
                    currentProc = proc;
                    activeFfmpegProcesses.add(proc);

                    proc.stdout.once('data', (firstChunk) => {
                        if (closed || res.destroyed || currentProc !== proc) return;
                        started = true;
                        res.writeHead(200, headers);
                        res.write(firstChunk);
                        proc.stdout.pipe(res, { end: false });
                    });

                    proc.stderr.on('data', () => {}); // Stderr buffer dolmasını engelle

                    let handled = false;
                    const onProcExit = (code) => {
                        if (handled) return;
                        handled = true;
                        activeFfmpegProcesses.delete(proc);
                        if (currentProc !== proc) return;
                        currentProc = null;
                        if (closed || res.destroyed || req.socket?.destroyed) return;
                        if (started) {
                            if (code === 0) return res.end();
                            // Headers are committed. The player's retry must start a fresh CPU stream.
                            if (canFallbackToSw) cpuOnlyFiles.add(filePath);
                            return res.destroy();
                        }
                        if (canFallbackToSw) {
                            console.warn(`[StreamServer] ${enc.name} başlatılamadı, çok çekirdekli libx264'e düşülüyor.`);
                            return launchFfmpeg(SW_ENCODER, false);
                        }
                        res.writeHead(500);
                        res.end('Transmux failed');
                    };

                    proc.on('error', onProcExit);
                    proc.on('close', onProcExit);
                };

                launchFfmpeg(chosenEncoder, !!(transcodeVideo && chosenEncoder && chosenEncoder.hw));
            } else {
                res.writeHead(404);
                res.end('Not found');
            }
        });

        server.listen(0, '127.0.0.1', () => {
            serverPort = server.address().port;
            console.log(`[StreamServer] Canlı yayın sunucusu portta hazır: ${serverPort}`);
            resolve(serverPort);
        });
    });
}

function getStreamUrl(filePath, audioIndex = 0, startTime = 0, transcodeVideo = false, audioDelay = 0) {
    if (!serverPort) return null;
    return `http://127.0.0.1:${serverPort}/stream?file=${encodeURIComponent(filePath)}&audio=${audioIndex}&start=${startTime}&transcodeVideo=${transcodeVideo ? 1 : 0}&delay=${Number(audioDelay) || 0}&token=${streamToken}&t=${Date.now()}`;
}

const ASSETS = {
    'jassub-worker.wasm': 'application/wasm',
    'jassub-worker-modern.wasm': 'application/wasm',
    'default.woff2': 'font/woff2'
};

function getAssetUrl(name) {
    return serverPort && ASSETS[name] ? `http://127.0.0.1:${serverPort}/asset/${name}?token=${streamToken}` : null;
}

function kill(proc) {
    if (!proc) return;
    try {
        if (proc.stdout && !proc.stdout.destroyed) proc.stdout.destroy();
        if (proc.stderr && !proc.stderr.destroyed) proc.stderr.destroy();
        proc.kill('SIGKILL');
    } catch (e) {
        console.warn('[StreamServer] Process kill error:', e.message);
    }
}

function stopServer() {
    for (const proc of activeFfmpegProcesses) kill(proc);
    activeFfmpegProcesses.clear();
    if (server) {
        server.close();
        server.closeAllConnections?.();
        server = null;
        serverPort = null;
    }
}

module.exports = {
    getBinaryPath,
    isFdSource,
    MEDIA_FORMATS,
    restrictedInputArgs,
    videoNeedsTranscode,
    getAssetUrl,
    startServer,
    stopServer,
    probeMedia,
    extractSubtitle,
    readTimeout,
    getStreamUrl,
    hasVideoFrames
};

