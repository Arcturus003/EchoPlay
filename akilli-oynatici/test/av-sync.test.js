// Run: node test/av-sync.test.js
// Checks the audio/video relation of the exact stream the player receives (fragmented mp4, where
// every track starts at 0 and MSE places it at X-Media-Start), using the official subtitle as the
// picture's timing. Value = how many seconds the speech is late versus the picture.
// Needs the test set (npm run test-media): file 11 has its audio deliberately 2 s late.
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const os = require('node:os');
const ss = require('../stream-server');
const s = require('../subtitle-sources');

const TV = path.join(__dirname, '..', '..', 'sandbox-test', 'test-videos');
const BROKEN = path.join(TV, '11_ToS klip - SES 2sn GEC (bozuk).mkv');
const GOOD = path.join(TV, '03_ToS klip - H264 + AC3 5.1 + 3 gomulu altyazi.mkv');
const HEVC = path.join(TV, '04_ToS klip - HEVC 10bit + EAC3.mkv');
const SRT = path.join(TV, '11_ToS klip - SES 2sn GEC (bozuk).en.srt');
const BIAS = 0.5;   // this clip's subtitles lead the speech by ~0.3-0.4 s

const grab = (url, out, mb) => new Promise((resolve, reject) => {
    http.get(url, (res) => {
        const f = fs.createWriteStream(out); let bytes = 0;
        res.on('data', c => { bytes += c.length; f.write(c); if (bytes > mb * 1e6) { res.destroy(); f.end(); } });
        res.on('end', () => f.end());
        f.on('finish', () => resolve(parseFloat(res.headers['x-media-start'])));
    }).on('error', reject);
});
const relative = (srt, base) => s.toVtt(srt.replace(/(\d+):(\d+):(\d+),(\d+)/g, (m, h, mi, x, ms) => {
    const t = Math.max(0, Math.round((((+h) * 60 + (+mi)) * 60 + (+x)) * 1000 + (+ms) - base * 1000));
    const p = (n, l) => String(n).padStart(l, '0');
    return `${p(Math.floor(t / 3600000), 2)}:${p(Math.floor(t % 3600000 / 60000), 2)}:${p(Math.floor(t % 60000 / 1000), 2)},${p(t % 1000, 3)}`;
}));

(async () => {
    for (const f of [BROKEN, GOOD, HEVC, SRT]) assert.ok(fs.existsSync(f), 'missing test media: npm run test-media');
    const srt = fs.readFileSync(SRT, 'utf8');
    await ss.startServer();
    // [label, file, seek, transcode video, user audio delay, expected lateness]
    const cases = [
        ['broken file as is', BROKEN, 0, false, 0, 2],
        ['broken file, user delay -2', BROKEN, 0, false, -2, 0],
        ['broken file, user delay +2', BROKEN, 0, false, 2, 4],
        ['good file from start', GOOD, 0, false, 0, 0],
        ['good file after seek (copy mode, keyframe start)', GOOD, 100, false, 0, 0],
        ['good file after seek, user delay +1', GOOD, 100, false, 1, 1],
        ['HEVC re-encode after seek', HEVC, 60, true, 0, 0],
    ];
    let failed = 0;
    for (const [label, file, start, transcode, delay, expected] of cases) {
        const out = path.join(os.tmpdir(), `echoplay-avtest-${process.pid}-${Date.now()}.mp4`);
        const base = await grab(ss.getStreamUrl(file, 0, start, transcode, delay), out, 120);
        const r = await s.scoreSubtitle(out, relative(srt, base));
        fs.unlinkSync(out);
        const ok = r && r.margin >= 0.05 && Math.abs(r.offset - expected) <= BIAS;
        if (!ok) failed++;
        console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}: speech ${r ? r.offset.toFixed(1) : '?'} s late (expected ${expected}), start ${base.toFixed(3)}`);
    }
    ss.stopServer();
    assert.strictEqual(failed, 0, failed + ' case(s) failed');
    console.log('OK');
})().catch(e => { console.error(e); process.exit(1); });
