const http = require('node:http');
const { spawn, execFile } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');

function getBinaryPath(name) {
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

const SUPPORTED_AUDIO_CODECS = new Set(['aac', 'mp3', 'opus', 'vorbis', 'flac', 'wav']);
const SUPPORTED_VIDEO_CODECS = new Set(['h264', 'avc1', 'vp8', 'vp9', 'av1']);

function probeMedia(filePath) {
    return new Promise((resolve) => {
        if (!filePath) return resolve(null);
        
        execFile(getBinaryPath('ffprobe'), [
            '-v', 'quiet',
            '-print_format', 'json',
            '-show_streams',
            '-show_format',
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
                // The transmux stream is declared as H.264 to MSE, so any other video (VP9, AV1, HEVC) is re-encoded
                const needsVideoTranscode = !!videoCodec && videoCodec !== 'h264';

                resolve({
                    duration: parseFloat(data.format?.duration) || 0,
                    videoCodec,
                    fps,
                    needsVideoTranscode,
                    hasUnsupportedAudio,
                    needsTransmux,
                    audioTracks,
                    subtitleTracks
                });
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
        ]);

        let vtt = '';
        proc.stdout.on('data', chunk => { vtt += chunk.toString('utf8'); });
        proc.on('close', (code) => {
            if (code === 0 && vtt.trim()) {
                resolve(vtt);
            } else {
                resolve(null);
            }
        });
        proc.on('error', () => resolve(null));
    });
}

// Time of the last video keyframe at or before `time`: where ffmpeg -ss starts in stream-copy mode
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

                const args = [];
                if (startTime > 0) {
                    args.push('-ss', startTime.toFixed(3));
                }
                args.push('-i', filePath);
                // Audio delay: read the audio from a second, time-shifted copy of the input
                if (audioDelay) {
                    if (startTime > 0) args.push('-ss', startTime.toFixed(3));
                    args.push('-itsoffset', audioDelay.toFixed(3), '-i', filePath);
                }
                // The mp4 muxer starts every fragment at 0 (it ignores -output_ts_offset), so tell the player
                // which source time "0" is; it sets SourceBuffer.timestampOffset from this header.
                // Copy mode starts at the keyframe before the target; re-encoding starts exactly there.
                const keyframe = startTime > 0 && !transcodeVideo ? await keyframeBefore(filePath, startTime) : startTime;
                const mediaStart = audioDelay < 0 ? Math.min(keyframe, startTime + audioDelay) : keyframe;
                args.push('-dn', '-sn', '-map_chapters', '-1');   // no chapter/data tracks in the MSE stream
                args.push('-map', '0:v:0');
                args.push('-map', `${audioDelay ? 1 : 0}:a:${audioIndex}`);

                if (transcodeVideo) {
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

                res.writeHead(200, {
                    'Content-Type': 'video/mp4',
                    'Access-Control-Allow-Origin': '*',
                    'Access-Control-Expose-Headers': 'X-Media-Start',
                    'X-Media-Start': mediaStart.toFixed(3),
                    'Cache-Control': 'no-cache, no-store',
                    'Connection': 'keep-alive'
                });

                const ffmpegProc = spawn(getBinaryPath('ffmpeg'), args);
                activeFfmpegProcesses.add(ffmpegProc);

                ffmpegProc.stdout.pipe(res);

                ffmpegProc.stderr.on('data', () => {}); // Stderr buffer dolmasını engelle

                const cleanup = () => {
                    activeFfmpegProcesses.delete(ffmpegProc);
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
    getAssetUrl,
    startServer,
    stopServer,
    probeMedia,
    extractSubtitle,
    getStreamUrl
};

