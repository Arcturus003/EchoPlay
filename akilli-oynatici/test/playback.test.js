// Run: node test/playback.test.js
// Opens files in the real app (Electron, driven over the DevTools protocol) and checks that the
// transmux/MSE path keeps playing where it used to stall:
//  - MPEG-TS whose timestamps start at 3601.4 s (the player's timeline must start at 0)
//  - a 30 Mbps file, past the point where the browser's ~150 MB buffer limit used to stop feeding
// Also checks that a stream request dropped while the server is still probing leaves no ffmpeg behind.
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn, execFileSync, execSync } = require('node:child_process');
const ss = require('../stream-server');

const APP = path.join(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'echoplay-playback-'));
const SRC = path.join(APP, '..', 'sandbox-test', 'test-videos', '03_ToS klip - H264 + AC3 5.1 + 3 gomulu altyazi.mkv');
const ffmpeg = (...args) => execFileSync(ss.getBinaryPath('ffmpeg'), ['-v', 'error', '-y', ...args]);
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const ffmpegCount = () => process.platform === 'win32'
    ? (execSync('tasklist /FI "IMAGENAME eq ffmpeg.exe" /NH').toString().match(/ffmpeg\.exe/g) || []).length
    : Number(execSync('pgrep -c ffmpeg || true').toString()) || 0;

// Starts the app on `file`, evaluates `expr` (an async expression) in the page, returns its value
async function inApp(file, expr, port) {
    const app = spawn(require('electron'), [APP, `--user-data-dir=${path.join(TMP, 'profile-' + port)}`, `--remote-debugging-port=${port}`, file], { stdio: 'ignore' });
    try {
        let page;
        for (let i = 0; i < 60 && !page; i++) {
            await wait(500);
            page = await fetch(`http://127.0.0.1:${port}/json/list`).then(r => r.json()).then(l => l.find(t => t.type === 'page')).catch(() => null);
        }
        const ws = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise(r => { ws.onopen = r; });
        const reply = new Promise(r => { ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id === 1) { if (process.env.DBG) console.log(JSON.stringify(d).slice(0, 600)); r(d.result.result.value); } }; });
        ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: expr, awaitPromise: true, returnByValue: true } }));
        return await reply;
    } finally {
        // Kill the whole tree (GPU/renderer children too) and wait: the single-instance lock and
        // open file handles must be gone before the next launch
        const exited = new Promise(r => app.once('exit', r));
        if (process.platform === 'win32') { try { execSync(`taskkill /F /T /PID ${app.pid}`, { stdio: 'ignore' }); } catch (e) {} }
        else app.kill('SIGKILL');
        await exited;
        await wait(1000);
    }
}

(async () => {
    assert.ok(fs.existsSync(SRC), 'missing test media: npm run test-media');
    let failed = 0;
    const check = (ok, label, detail) => { if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}: ${JSON.stringify(detail)}`); };

    // 1. Dropped request while probing: no ffmpeg may survive it
    await ss.startServer();
    const before = ffmpegCount();
    for (let i = 0; i < 4; i++) {
        const req = http.get(ss.getStreamUrl(SRC, 0, 60 + i * 10), () => {});
        req.on('error', () => {});
        setTimeout(() => req.destroy(), 30);
    }
    await wait(5000);
    check(ffmpegCount() === before, 'aborted seeks leave no ffmpeg', { before, after: ffmpegCount() });
    ss.stopServer();

    // 2. MPEG-TS starting at 3601.4 s
    const ts = path.join(TMP, 'offset.ts');
    ffmpeg('-t', '30', '-i', SRC, '-map', '0:v:0', '-map', '0:a:0', '-c', 'copy', '-output_ts_offset', '3600', '-f', 'mpegts', ts);
    const t1 = await inApp(ts, `(async()=>{await new Promise(r=>setTimeout(r,7000));const v=document.querySelector('video');return {t:v.currentTime,err:v.error&&v.error.message}})()`, 9761);
    check(t1 && t1.t > 3 && !t1.err, 'TS with a 3601 s start plays from 0', t1);

    // 3. 30 Mbps (AC3 forces the transmux path), played at 4x past the old ~42 s wall
    const hi = path.join(TMP, 'hibitrate.mkv');
    ffmpeg('-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=24,noise=alls=30:allf=t', '-f', 'lavfi', '-i', 'sine=f=440:sample_rate=48000',
        '-t', '100', '-c:v', 'libx264', '-preset', 'ultrafast', '-b:v', '30M', '-maxrate', '30M', '-minrate', '30M', '-bufsize', '30M', '-g', '48',
        '-pix_fmt', 'yuv420p', '-c:a', 'ac3', hi);
    const t2 = await inApp(hi, `(async()=>{await new Promise(r=>setTimeout(r,3000));const v=document.querySelector('video');v.playbackRate=4;await new Promise(r=>setTimeout(r,18000));return {t:v.currentTime,err:v.error&&v.error.message}})()`, 9762);
    check(t2 && t2.t > 55 && !t2.err, '30 Mbps file keeps playing past 55 s', t2);

    fs.rmSync(TMP, { recursive: true, force: true });
    assert.strictEqual(failed, 0, failed + ' case(s) failed');
    console.log('OK');
})().catch(e => { console.error(e); process.exit(1); });
