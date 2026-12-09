const http = require('node:http');
const { spawn, execFile } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');

function getBinaryPath(name) {
    // 0. Android APK: binaries ship as lib<name>.so in the app's native library dir
    if (process.env.ECHOPLAY_BIN_DIR) return path.join(process.env.ECHOPLAY_BIN_DIR, 'lib' + name + '.so');
    const ext = process.platform === 'win32' ? '.exe' : '';
    // 1. Packaged Electron extraResources (resources/bin/<name>.exe)
    if (process.resourcesPath) {
        const prodPath = path.join(process.resourcesPath, 'bin', name + ext);
        if (fs.existsSync(prodPath)) return prodPath;
    }
    // 2. Local development folder (__dirname/bin/<name>.exe)
    const devPath = path.join(__dirname, 'bin', name + ext);
    if (fs.existsSync(devPath)) return devPath;

    // 3. Fallback to system PATH
    return name;
}

let server = null;
let serverPort = null;
let activeFfmpegProcesses = new Set();
// Per-run secret: without it any web page could ask this local server to read files
const streamToken = crypto.randomBytes(16).toString('hex');

const SUPPORTED_AUDIO_CODECS = new Set(['aac', 'mp3', 'opus', 'vorbis', 'flac']);
const SUPPORTED_VIDEO_CODECS = new Set(['h264', 'avc1', 'vp8', 'vp9', 'av1']);

// MSE takes H.264 and AV1 in fragmented MP4 as they are; any other video (VP9, HEVC...) is re-encoded.
// Re-encoding 1080p in real time costs seconds on every start and seek. Android Chrome also
// decodes HEVC in MSE (MediaCodec), so there it is copied too.
function videoNeedsTranscode(codec, platform) {
    if (!codec || codec === 'h264' || codec === 'av1') return false;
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

// Where the picture really stops, on the player's timeline. An MKV's duration can run seconds past it
// (25:11 for a picture ending at 24:58, one audio track padded to the end): the player then shows a frozen
// frame until the end. 0 when unknown or no video. Only the last minute is read.
function videoEnd(filePath, base, duration, videoStream) {
    return new Promise((resolve) => {
        if (!(duration > 0) || !videoStream) return resolve(0);
        execFile(getBinaryPath('ffprobe'), ['-v', 'error', '-read_intervals', `${Math.max(0, base + duration - 60)}%`,
            '-select_streams', String(videoStream.index), '-show_entries', 'packet=pts_time,duration_time', '-of', 'csv=p=0', filePath],
            { timeout: 10000, maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => {
                if (err) return resolve(0);
                let end = 0;
                for (const line of (stdout || '').split(/\r?\n/)) {
                    const [pts, dur] = line.split(',').map(Number);
                    if (isFinite(pts)) end = Math.max(end, pts + (isFinite(dur) ? dur : 0));
                }
                resolve(end > 0 ? end - base : 0);
            });
    });
}

function probeMedia(filePath) {
    return new Promise((resolve) => {
        if (!filePath) return resolve(null);
        
        execFile(getBinaryPath('ffprobe'), [
            '-v', 'quiet',
            '-print_format', 'json',
            '-show_streams',
            '-show_format',
            '-show_chapters',
            filePath
        ], { maxBuffer: 10 * 1024 * 1024 }, (err, stdout) => {
            if (err || !stdout) {
                console.warn('[StreamServer] ffprobe hatası veya ffprobe bulunamadı:', err?.message);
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

                for (const s of streams) {
                    if (s.codec_type === 'video' && !videoCodec) {
                        videoCodec = (s.codec_name || '').toLowerCase();
                        const [num, den] = String(s.avg_frame_rate || s.r_frame_rate || '0/1').split('/').map(Number);
                        fps = den ? num / den : 0;
                    } else if (s.codec_type === 'audio') {
                        const codec = (s.codec_name || '').toLowerCase();
                        const lang = s.tags?.language || 'und';
                        const title = s.tags?.title || `Ses ${audioIndex + 1} (${lang.toUpperCase()})`;
                        audioTracks.push({
                            streamIndex: s.index,
                            audioIndex: audioIndex++,
                            codec,
                            title,
                            language: lang,
                            channels: s.channels || 2,
                            isSupported: SUPPORTED_AUDIO_CODECS.has(codec),
                            isDefault: s.disposition?.default === 1
                        });
                    } else if (s.codec_type === 'subtitle') {
                        const codec = (s.codec_name || '').toLowerCase();
                        const lang = s.tags?.language || 'und';
                        const title = s.tags?.title || `Altyazı ${subtitleIndex + 1} (${lang.toUpperCase()})`;
                        subtitleTracks.push({
                            streamIndex: s.index,
                            subtitleIndex: subtitleIndex++,
                            codec,
                            title,
                            language: lang,
                            isDefault: s.disposition?.default === 1
                        });
                    }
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
                Promise.all([
                    videoEnd(filePath, base, duration, streams.find(s => s.codec_type === 'video' && !s.disposition?.attached_pic)),
                    encoderOk
                ]).then(([end, encoder]) => resolve({
                    duration,
                    videoEnd: end,
                    videoCodec,
                    fps,
                    needsVideoTranscode,
                    videoUnsupported: !encoder,
                    hasUnsupportedAudio,
                    needsTransmux,
                    audioTracks,
                    subtitleTracks,
                    chapters
                }));
            } catch (parseErr) {
                console.error('[StreamServer] probe json parse hatası:', parseErr);
                resolve(null);
            }
        });
    });
}

function extractSubtitle(filePath, subtitleIndex) {
    return new Promise((resolve) => {
        if (!filePath || subtitleIndex === undefined) return resolve(null);

        const proc = spawn(getBinaryPath('ffmpeg'), [
            '-v', 'quiet',
            '-i', filePath,
            '-map', `0:s:${subtitleIndex}`,
            '-f', 'webvtt',
            'pipe:1'
        ], { timeout: 120000 });   // a stalled read (network share) must not leave the player waiting forever

        // Decode once at the end: a chunk can end in the middle of a 2-byte letter (ş, ğ, ı)
        const chunks = [];
        proc.stdout.on('data', chunk => chunks.push(chunk));
        proc.on('close', (code) => {
            const vtt = Buffer.concat(chunks).toString('utf8');
            if (code === 0 && vtt.trim()) {
                resolve(vtt);
            } else {
                resolve(null);
            }
        });
        proc.on('error', () => resolve(null));
    });
}

// Start times of the video track and the chosen audio track (they often differ), relative to the
// file start. MPEG-TS files start at 1.4 s or even hours in; the player's timeline (and ffmpeg's -ss,
// and extracted subtitles) count from the file start, so `base` is the absolute file start.
const startsCache = new Map();
function streamStarts(filePath, audioIndex) {
    const key = filePath + '|' + audioIndex;
    if (!startsCache.has(key)) {
        if (startsCache.size >= 100) startsCache.delete(startsCache.keys().next().value);
        const p = new Promise((resolve) => {
            execFile(getBinaryPath('ffprobe'), ['-v', 'error', '-show_entries', 'stream=codec_type,start_time,has_b_frames,avg_frame_rate,r_frame_rate,sample_rate:format=start_time', '-of', 'json', filePath],
                { timeout: 15000 }, (err, stdout) => {
                    try {
                        const d = JSON.parse(stdout);
                        const v = d.streams.find(x => x.codec_type === 'video');
                        const a = d.streams.filter(x => x.codec_type === 'audio')[audioIndex];
                        const base = parseFloat(d.format && d.format.start_time) || 0;
                        const rel = (s) => (s && isFinite(parseFloat(s.start_time)) ? parseFloat(s.start_time) - base : 0);
                        const rate = (r) => { const [n, m] = String(r || '').split('/').map(Number); return n > 0 && m > 0 ? n / m : 0; };
                        const fps = v ? rate(v.avg_frame_rate) || rate(v.r_frame_rate) : 0;
                        // A copied picture with B-frames starts that many frames late in the mp4 (its first frame
                        // shows at pts = reorder delay); the AAC encoder puts 1024 samples of priming before the sound
                        const videoDelay = v && fps ? (parseInt(v.has_b_frames, 10) || 0) / fps : 0;
                        const aacPriming = 1024 / ((a && parseInt(a.sample_rate, 10)) || 48000);
                        resolve({ base, video: rel(v), audio: rel(a), videoDelay, aacPriming });
                    } catch (e) {
                        startsCache.delete(key);
                        resolve({ base: 0, video: 0, audio: 0, videoDelay: 0, aacPriming: 0 });
                    }
                });
        });
        startsCache.set(key, p);
    }
    return startsCache.get(key);
}

// Time of the last video keyframe at or before `time`: where ffmpeg -ss starts in stream-copy mode.
// ffprobe's -read_intervals and pts_time are absolute timestamps, not relative to the file start.
function keyframeBefore(filePath, time) {
    return new Promise((resolve) => {
        execFile(getBinaryPath('ffprobe'), ['-v', 'error', '-select_streams', 'v:0', '-skip_frame', 'nokey',
            '-show_entries', 'frame=pts_time', '-of', 'csv=p=0', '-read_intervals', `${Math.max(0, time - 30)}%${time + 0.05}`, filePath],
            { timeout: 10000 }, (err, stdout) => {
                const keys = (stdout || '').split(/\s+/).map(Number).filter(t => isFinite(t) && t <= time + 0.001);
                resolve(keys.length ? Math.max(...keys) : time);
            });
    });
}

// Whether the file has video frames between two player times. A variable-frame-rate file may hold one
// frame for seconds on a still scene; then no new frame showing is not a frozen decoder.
async function hasVideoFrames(filePath, from, to) {
    if (typeof filePath !== 'string' || !isFinite(from) || !isFinite(to) || to <= from) return true;
    const { base } = await streamStarts(filePath, 0);
    return new Promise((resolve) => {
        execFile(getBinaryPath('ffprobe'), ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time',
            '-of', 'csv=p=0', '-read_intervals', `${base + from}%${base + to}`, filePath],
            { timeout: 10000 }, (err, stdout) => {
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
            const reqUrl = new URL(req.url, `http://127.0.0.1:${serverPort}`);
            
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

                // The fragmented-mp4 muxer starts EVERY track at 0 on its own: it ignores -output_ts_offset and
                // -itsoffset, and drops any gap between audio and video. So both tracks are cut from the same
                // instant (the keyframe in copy mode), the player is told that instant (X-Media-Start ->
                // SourceBuffer.timestampOffset), and any audio lead/lag is baked into the audio samples.
                const starts = await streamStarts(filePath, audioIndex);
                const copySeek = startTime > 0 && !transcodeVideo;
                const seekTo = copySeek
                    ? Math.max(0, (await keyframeBefore(filePath, starts.base + startTime)) - starts.base) : startTime;
                // The player may have seeked again (and dropped this request) while ffprobe ran:
                // no listener would ever kill an ffmpeg started now
                if (req.socket.destroyed || res.destroyed) return;
                const videoAt = Math.max(starts.video, seekTo), audioAt = Math.max(starts.audio, seekTo);
                // seconds the audio must play after the picture: the file's own offset + the user's delay - the AAC priming.
                // No B-frame term: the muxer shifts both tracks by the picture's reorder delay already (adding it made
                // the sound 80 ms late). The copied picture is read from an input seeked past the keyframe (below):
                // ffmpeg counts its time from that later -ss, so the sound, counted from the keyframe, landed that much
                // late too (199 ms in all after a seek on a 1440p episode; now 0 to -22 ms)
                const videoSeekPad = copySeek ? (starts.videoDelay ? 3 / 23 : 0) + 0.01 : 0;
                const audioShift = (audioAt - videoAt) + audioDelay - starts.aacPriming - videoSeekPad;
                const mediaStart = videoAt;

                const args = [];
                if (copySeek) {
                    // ffmpeg seeks 3/23 s before -ss when the video has B-frames (its dts heuristic): an -ss right on
                    // the keyframe lands on the keyframe before it, and in copy mode that whole earlier GOP comes
                    // along while the audio is cut at -ss: the picture ran a GOP (4 s) behind the sound. So the
                    // picture is read from its own input, seeked just past the keyframe without trimming (it starts
                    // on that keyframe), and the sound from a second input cut exactly at the keyframe.
                    args.push('-noaccurate_seek', '-ss', (seekTo + videoSeekPad).toFixed(3), '-i', filePath);
                    args.push('-ss', seekTo.toFixed(3), '-i', filePath);
                } else {
                    if (seekTo > 0) args.push('-ss', seekTo.toFixed(3));
                    args.push('-i', filePath);
                }
                const audioInput = copySeek ? 1 : 0;
                args.push('-dn', '-sn', '-map_chapters', '-1');   // no chapter/data tracks in the MSE stream
                args.push('-map', '0:v:0?');   // ? : audio-only files (.mka, .ac3) have no picture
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
                    args.push('-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '22', '-tune', 'zerolatency', '-pix_fmt', 'yuv420p');
                } else {
                    args.push('-c:v', 'copy');
                }

                args.push(
                    '-c:a', 'aac',
                    '-b:a', '192k',
                    '-ac', '2',
                    '-strict', '-2',
                    '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
                    '-f', 'mp4',
                    'pipe:1'
                );

                const headers = {
                    'Content-Type': 'video/mp4',
                    'Access-Control-Allow-Origin': '*',
                    'Access-Control-Expose-Headers': 'X-Media-Start',
                    'X-Media-Start': mediaStart.toFixed(3),
                    'Cache-Control': 'no-cache, no-store',
                    'Connection': 'keep-alive'
                };

                const ffmpegProc = spawn(getBinaryPath('ffmpeg'), args);
                activeFfmpegProcesses.add(ffmpegProc);

                let started = false;
                ffmpegProc.stdout.once('data', (firstChunk) => {
                    if (res.destroyed) return;
                    started = true;
                    res.writeHead(200, headers);
                    res.write(firstChunk);
                    ffmpegProc.stdout.pipe(res);
                });

                ffmpegProc.stderr.on('data', () => {}); // Stderr buffer dolmasını engelle

                const cleanup = () => {
                    activeFfmpegProcesses.delete(ffmpegProc);
                    if (!started && !res.headersSent && !res.destroyed) {
                        res.writeHead(500);
                        res.end('Transmux failed');
                    }
                    try {
                        if (ffmpegProc.stdout && !ffmpegProc.stdout.destroyed) {
                            ffmpegProc.stdout.destroy();
                        }
                        ffmpegProc.kill('SIGKILL');
                    } catch (e) {
                        console.warn('[StreamServer] Process cleanup error:', e.message);
                    }
                };

                req.on('close', cleanup);
                res.on('close', cleanup);
                res.on('finish', cleanup);
                res.on('error', cleanup);
                ffmpegProc.on('error', cleanup);
                ffmpegProc.on('close', cleanup);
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

function stopServer() {
    for (const proc of activeFfmpegProcesses) {
        try {
            if (proc.stdout && !proc.stdout.destroyed) {
                proc.stdout.destroy();
            }
            proc.kill('SIGKILL');
        } catch (e) {
            console.warn('[StreamServer] Process kill error:', e.message);
        }
    }
    activeFfmpegProcesses.clear();
    if (server) {
        server.close();
        server = null;
        serverPort = null;
    }
}

module.exports = {
    getBinaryPath,
    videoNeedsTranscode,
    getAssetUrl,
    startServer,
    stopServer,
    probeMedia,
    extractSubtitle,
    getStreamUrl,
    hasVideoFrames
};

