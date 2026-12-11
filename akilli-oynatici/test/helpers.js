// Shared test helpers: paths to the test media, ffmpeg, a small static server, and driving the real
// app (or a plain page) in Electron over the DevTools protocol. No dependencies beyond Electron.
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn, execFileSync, execSync } = require('node:child_process');

const APP = path.join(__dirname, '..');
const TV = path.join(APP, '..', 'sandbox-test', 'test-videos');
const ffmpegBin = () => require('../stream-server').getBinaryPath('ffmpeg');

// Test media from `npm run test-media`. Missing media fails loudly: a skipped test hides regressions.
function media(name) {
    const p = path.join(TV, name);
    assert.ok(fs.existsSync(p), `missing test media "${name}": run npm run test-media`);
    return p;
}

const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), `echoplay-${prefix}-`));
const ffmpeg = (...args) => execFileSync(ffmpegBin(), ['-v', 'error', '-y', ...args]);
// MKVToolNix writes MKV variants ffmpeg can't (e.g. zlib-compressed tracks, as old fansub releases have)
function mkvmerge(...args) {
    const bin = ['C:/Program Files/MKVToolNix/mkvmerge.exe', '/usr/bin/mkvmerge', '/opt/homebrew/bin/mkvmerge'].find(p => fs.existsSync(p));
    assert.ok(bin, 'mkvmerge missing: install MKVToolNix (winget install MoritzBunkus.MKVToolNix)');
    execFileSync(bin, ['-q', ...args]);
}
const wait = (ms) => new Promise(r => setTimeout(r, ms));

function ffmpegCount() {
    if (process.platform === 'win32') return (execSync('tasklist /FI "IMAGENAME eq ffmpeg.exe" /NH').toString().match(/ffmpeg\.exe/gi) || []).length;
    return Number(execSync('pgrep -c ffmpeg || true').toString()) || 0;
}

// Static files from `dir`; `cors` adds Access-Control-Allow-Origin. Supports Range (video seeking).
function serve(dir, { cors = false } = {}) {
    const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.woff2': 'font/woff2',
        '.mp4': 'video/mp4', '.m3u8': 'application/vnd.apple.mpegurl', '.ts': 'video/mp2t' };
    const server = http.createServer((req, res) => {
        let p = path.join(dir, decodeURIComponent(new URL(req.url, 'http://x').pathname));
        if (!p.startsWith(dir)) { res.writeHead(403); return res.end(); }
        if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, 'index.html');
        if (!fs.existsSync(p)) { res.writeHead(404); return res.end(); }
        const size = fs.statSync(p).size;
        const head = { 'Content-Type': types[path.extname(p)] || 'application/octet-stream', 'Accept-Ranges': 'bytes' };
        if (cors) head['Access-Control-Allow-Origin'] = '*';
        const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
        if (m) {
            const a = +m[1], b = m[2] ? +m[2] : size - 1;
            res.writeHead(206, { ...head, 'Content-Range': `bytes ${a}-${b}/${size}`, 'Content-Length': b - a + 1 });
            fs.createReadStream(p, { start: a, end: b }).pipe(res);
        } else {
            res.writeHead(200, { ...head, 'Content-Length': size });
            fs.createReadStream(p).pipe(res);
        }
    });
    return new Promise(r => server.listen(0, '127.0.0.1', () => r({ url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() })));
}

// Moves the app's window to a secondary monitor so tests don't cover the user's main screen.
// Done from the main process over the Node inspector (Chromium's CDP window calls don't exist in
// Electron), so the app needs no test-only code. No second monitor: the window stays where it is.
const MOVE_WINDOW = `(() => {
    // Requiring electron before main.js has loaded breaks it for the app ("BrowserWindow is not a constructor")
    if (!process.mainModule || !process.mainModule.loaded) return false;
    const { BrowserWindow, screen } = process.mainModule.require('electron');
    const win = BrowserWindow.getAllWindows()[0];
    if (!win) return false;
    const other = screen.getAllDisplays().find(d => d.id !== screen.getPrimaryDisplay().id);
    if (other) win.setPosition(other.workArea.x + 20, other.workArea.y + 20);
    return true;
})()`;
async function moveToSecondScreen(inspectorUrl) {
    const ws = new WebSocket(inspectorUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    const evaluate = () => new Promise(r => {
        ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id === 1) r(d.result && d.result.result && d.result.result.value); };
        ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: MOVE_WINDOW, returnByValue: true } }));
    });
    for (let i = 0; i < 200 && !(await evaluate()); i++) await wait(25);
    ws.close();
}

// Starts Electron with `args` on its own profile and returns { evaluate(expr), close() }.
// `evaluate` runs an expression (await allowed, last value returned) in the page.
async function launch(args, profile) {
    const portFile = path.join(profile, 'DevToolsActivePort');
    fs.rmSync(portFile, { force: true });   // a reused profile still has the last run's port
    const proc = spawn(require('electron'), ['--inspect=0', ...args.slice(0, 1), `--user-data-dir=${profile}`, '--remote-debugging-port=0', ...args.slice(1)], { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, ECHOPLAY_NO_AUTO_SUBS: process.env.ECHOPLAY_NO_AUTO_SUBS || '1' } });
    let stderr = '', started = false;
    const moved = new Promise((resolve) => {
        proc.stderr.on('data', (c) => {
            stderr += c;
            const m = /Debugger listening on (ws:\/\/\S+)/.exec(stderr);
            // Chromium prints "DevTools listening" once the app is ready
            if (m && !started && /DevTools listening/.test(stderr)) { started = true; moveToSecondScreen(m[1]).then(resolve, resolve); }
        });
        setTimeout(resolve, 15000);
    });
    await moved;
    let exited = null;
    proc.once('exit', (code) => { exited = code; });
    // The page target, once it shows the real page (not the blank one before navigation)
    let page;
    for (let i = 0; i < 160 && !page && exited === null; i++) {
        await wait(250);
        if (!fs.existsSync(portFile)) continue;
        const port = fs.readFileSync(portFile, 'utf8').split('\n')[0];
        page = await fetch(`http://127.0.0.1:${port}/json/list`).then(r => r.json())
            .then(l => l.find(t => t.type === 'page' && t.url && t.url !== 'about:blank')).catch(() => null);
    }
    if (!page) {
        if (exited === null) proc.kill();
        throw new Error(`Electron page did not come up (exit ${exited}): ${stderr.slice(-3000)}`);
    }
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    let id = 0;
    const pending = new Map();
    ws.onmessage = (m) => { const d = JSON.parse(m.data); if (pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } };
    const send = (method, params) => new Promise(r => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
    const evaluate = async (expr) => {
        const d = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, replMode: true });
        if (d.error) throw new Error('DevTools: ' + d.error.message);
        if (d.result.exceptionDetails) throw new Error('in page: ' + (d.result.exceptionDetails.exception || {}).description);
        return d.result.result.value;
    };
    // The player page (not the blank document before it) must have loaded before a test talks to it
    for (let i = 0; i < 100 && !(await evaluate(`document.readyState === 'complete' && !!document.querySelector('video')`).catch(() => false)); i++) await wait(100);
    return {
        evaluate,
        send,   // raw DevTools call, e.g. DOM.setFileInputFiles for a real file chosen in a picker
        // What the window shows, as base64 PNG: native subtitle cues can't be read from the DOM
        async screenshot() { return (await send('Page.captureScreenshot', { format: 'png' })).result.data; },
        async close() {
            ws.close();
            // Kill the whole tree and wait: the profile and the files must be free for the next launch
            const exited = new Promise(r => proc.once('exit', r));
            if (process.platform === 'win32') { try { execSync(`taskkill /F /T /PID ${proc.pid}`, { stdio: 'ignore' }); } catch (e) {} }
            else proc.kill('SIGKILL');
            await exited;
            await wait(500);
        }
    };
}

// The EchoPlay desktop app, opening `file` like a double-click would
const launchApp = (file, profile) => launch([APP, ...(file ? [file] : [])], profile);
// A page in a bare Electron window of the given size (a browser stand-in for the web version)
const launchPage = (url, profile, width = 1280, height = 720) => launch([path.join(__dirname, 'page-main.js'), `--page-url=${url}`, `--page-size=${width}x${height}`], profile);

// Page-side snippets used by the app tests
const PAGE = {
    video: `document.querySelector('video')`,
    // Last on-screen feedback message
    feedback: `[...document.querySelectorAll('.tap-feedback')].map(x => x.innerText.trim()).filter(Boolean).pop() || ''`,
    // Loads subtitle text through the real "upload subtitle" input
    uploadSub: (text, name = 'sub.srt') => `{ const dt = new DataTransfer(); dt.items.add(new File([${JSON.stringify(text)}], ${JSON.stringify(name)}));
        const fi = document.getElementById('subFileInput'); fi.files = dt.files; fi.dispatchEvent(new Event('change')); }`,
    waitFor: (cond, ms = 15000) => `{ const t0 = Date.now(); while (!(${cond}) && Date.now() - t0 < ${ms}) await new Promise(r => setTimeout(r, 200)); }`
};

// The first automatic subtitle search waits for the user to pick a search language: picks Turkish
PAGE.pickSubLang = `${PAGE.waitFor(`JSON.parse(localStorage.getItem('echoplay:settings') || '{}').subLang || document.querySelector('[data-act="lang:tr"]')`, 8000)}
    if (!JSON.parse(localStorage.getItem('echoplay:settings') || '{}').subLang) document.querySelector('[data-act="lang:tr"]').click();`;

// Chromium writes localStorage to disk seconds after a change; tests kill the app, so a restart test
// first waits until `needle` (part of the saved JSON) is in the profile's storage files
async function storedOnDisk(profile, needle, ms = 20000) {
    const dir = path.join(profile, 'Local Storage', 'leveldb');
    const has = () => fs.existsSync(dir) && fs.readdirSync(dir).some(f => {
        try { return fs.readFileSync(path.join(dir, f), 'latin1').includes(needle); } catch (e) { return false; }   // LOCK is held
    });
    for (const t0 = Date.now(); Date.now() - t0 < ms; await wait(200)) if (has()) return true;
    return has();
}

// Opens `file` in the app on `profile`, waits until it plays, then runs `body`: the body of an async
// function in the page, where `v` is the video and `W(ms)` waits. Returns what `body` returns.
// `saved`: wait until this text is in localStorage on disk before closing (for restart tests);
// `savedMs`: how long to wait for it (Chromium delays commits after many writes).
async function withApp(file, profile, body, saved, savedMs) {
    const app = await launchApp(file, profile);
    try {
        const r = await app.evaluate(`await (async () => { const W = ms => new Promise(r => setTimeout(r, ms));
            ${PAGE.waitFor(PAGE.video)}
            const v = ${PAGE.video};
            ${PAGE.waitFor('v.currentTime > 1 || v.error')}
            ${body} })()`);
        if (saved && !(await storedOnDisk(profile, saved, savedMs))) throw new Error('not saved to disk: ' + saved);
        return r;
    } finally { await app.close(); }
}

module.exports = { withApp, storedOnDisk, APP, TV, media, tmp, ffmpeg, mkvmerge, wait, ffmpegCount, serve, launchApp, launchPage, PAGE };
