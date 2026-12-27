// Android Node entry: the desktop main process's file and media calls (handlers.js), answered over the
// Capacitor Node plugin. The page side is js/android-bridge.js: { id, method, args } on 'rpc',
// reply { id, ok, value | error }; { name, data } on 'event'.
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { pipeline } = require('node:stream');
const crypto = require('node:crypto');

// ffmpeg/ffprobe ship as lib*.so next to libnode.so in the app's native library dir;
// Node cannot ask Android for that dir, but it is visible in our own memory map.
function nativeLibDir() {
    let maps = '';
    try { maps = fs.readFileSync('/proc/self/maps', 'utf8'); } catch (_) { return null; }   // not Linux: desktop smoke test
    const line = maps.split('\n').find(l => l.endsWith('/libnode.so'));
    return line ? path.dirname(line.slice(line.indexOf('/'))) : null;
}
const binDir = nativeLibDir();
if (binDir) process.env.ECHOPLAY_BIN_DIR = binDir;   // before stream-server is loaded

const { app, channel } = require('bridge');
// os.tmpdir() is /tmp, which Android doesn't have (font dumps go there); this Node ignores TMPDIR
const tmpDir = path.join(app.datadir(), 'tmp');
const fontCacheDir = path.join(tmpDir, 'echoplay-fonts');
fs.mkdirSync(tmpDir, { recursive: true });
require('node:os').tmpdir = () => tmpDir;
const streamServer = require('./stream-server.js');
const { createHandlers } = require('./handlers.js');
const { pruneCacheAsync } = require('./media-tools.js');

// Local paths and the FilesPlugin zero-copy content:// loopback stream bridge (127.0.0.1:<port>/fd/...)
const androidMediaSource = (p) => {
    if (typeof p !== 'string') return null;
    return p.startsWith('/') || streamServer.isFdSource(p) ? p : null;
};

const handlers = createHandlers({
    dataDir: app.datadir(),
    picturesDir: '/storage/emulated/0/Pictures',   // media-tools adds EchoPlay/
    fontDirs: ['/system/fonts'],
    fontCacheDir,
    platform: 'android',
    mediaSource: androidMediaSource,
    // app.datadir() goes with the app on uninstall; Documents/ stays, so a reinstall gets history and settings back
    backupFile: '/storage/emulated/0/Documents/EchoPlay/watch-state.json'
});

// The bridge carries JSON: bytes (fonts, subtitle files) travel as base64
function encode(v) {
    if (v instanceof Uint8Array) return { __b64: Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString('base64') };
    if (Array.isArray(v)) return v.map(encode);
    if (v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) {
        const o = {};
        for (const k of Object.keys(v)) o[k] = encode(v[k]);
        return o;
    }
    return v;
}

channel.on('rpc', async (req) => {
    if (!req || typeof req.id !== 'number') return;
    const fn = req.method === 'state-save' ? handlers.stateSaveAsync
        : (Object.prototype.hasOwnProperty.call(handlers, req.method) ? handlers[req.method] : null);
    try {
        if (!fn) throw new Error('unknown method ' + req.method);
        const args = Array.isArray(req.args) ? req.args : [];
        if (['probe-media', 'get-transmux-url', 'has-video-frames', 'screenshot', 'thumbnails', 'skip-times',
            'extract-ass', 'extract-embedded-subtitle', 'score-subtitle'].includes(req.method) && !androidMediaSource(args[0])) {
            throw new Error('Invalid media source');
        }
        const value = await fn(...args);
        const binary = ['extract-ass', 'system-font', 'read-subtitle-file'].includes(req.method);
        channel.post('rpc', { id: req.id, ok: true, value: binary ? encode(value) : value });
    } catch (e) {
        channel.post('rpc', { id: req.id, ok: false, error: String((e && e.message) || e) });
    }
});

// Files for <video>/<img>: the page is http://localhost and can't load file://.
// Per-run token: other apps on the phone can reach 127.0.0.1 too.
const TOKEN = crypto.randomBytes(16).toString('hex');
const filePrefix = `/file/${TOKEN}/`;
const TYPES = {
    '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska',
    '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.flac': 'audio/flac', '.wav': 'audio/wav',
    '.jpg': 'image/jpeg', '.png': 'image/png', '.m3u8': 'application/vnd.apple.mpegurl', '.ts': 'video/mp2t',
    '.vtt': 'text/vtt', '.srt': 'text/plain', '.ass': 'text/plain', '.ssa': 'text/plain'
};
const fileServer = http.createServer((req, res) => {
    let u;
    try { u = new URL(req.url, 'http://127.0.0.1'); } catch { res.writeHead(400); return res.end(); }   // "//" from another app would take Node down
    if (!u.pathname.startsWith(filePrefix)) { res.writeHead(403); return res.end(); }
    let file;
    try { file = path.resolve('/', decodeURIComponent(u.pathname.slice(filePrefix.length))); }
    catch { res.writeHead(400); return res.end(); }
    // open before stat: without all-files access stat works but open fails (EACCES), and an
    // unhandled stream error would take the whole Node process down
    fs.open(file, 'r', (oerr, fd) => {
    if (oerr) { res.writeHead(oerr.code === 'ENOENT' ? 404 : 403); return res.end(); }
    const fail = (code, headers) => { fs.close(fd, () => {}); res.writeHead(code, headers); res.end(); };
    fs.fstat(fd, (err, st) => {
        if (err || !st.isFile()) return fail(404);
        const headers = {
            'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
            'Accept-Ranges': 'bytes',
            'Access-Control-Allow-Origin': '*'
        };
        // <video> seeks with Range requests
        const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
        let start = 0, end = st.size - 1, status = 200;
        if (m && (m[1] || m[2])) {
            if (m[1]) { start = +m[1]; if (m[2]) end = Math.min(+m[2], end); } else start = Math.max(0, st.size - +m[2]);
            if (start > end || start >= st.size) return fail(416, { 'Content-Range': `bytes */${st.size}` });
            status = 206;
            headers['Content-Range'] = `bytes ${start}-${end}/${st.size}`;
        }
        headers['Content-Length'] = end - start + 1;
        if (req.method === 'HEAD' || !st.size) return fail(status, headers);   // an empty file has no byte range to stream
        res.writeHead(status, headers);
        // pipeline, not pipe: every seek drops the running request, and only pipeline closes the file then
        pipeline(fs.createReadStream(null, { fd, start, end }), res, () => {});
    });
    });
});

// A new Node process gets a new boot id: the page resends what it was still waiting for
const BOOT = crypto.randomBytes(8).toString('hex');
let fileBase = '';
const ready = () => channel.post('event', { name: 'ready', data: { boot: BOOT, fileBase } });
channel.on('ping', () => { if (fileBase) ready(); });

Promise.all([
    streamServer.startServer(),
    new Promise(resolve => fileServer.listen(0, '127.0.0.1', resolve))
]).then(() => {
    fileBase = `http://127.0.0.1:${fileServer.address().port}${filePrefix}`;
    console.log(`[EchoPlay] Node ready, ffmpeg in ${binDir}`);
    ready();
    // Caches only grow otherwise (desktop: main.js). An MKV's fonts are ~35 MB a file, so the phone keeps few
    setTimeout(() => {
        Promise.all([
            pruneCacheAsync(path.join(app.datadir(), 'thumbs'), 50),
            pruneCacheAsync(path.join(app.datadir(), 'subtitle-cache'), 200),
            pruneCacheAsync(path.join(app.datadir(), 'fingerprints'), 150),
            pruneCacheAsync(fontCacheDir, 3)
        ]).catch(e => console.warn('[EchoPlay] cache prune failed:', e.message));
    }, 3000).unref();
});
