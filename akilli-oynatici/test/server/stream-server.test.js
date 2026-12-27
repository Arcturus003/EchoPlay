// The local ffmpeg server: which files get converted, who may use the server, the stream's timeline,
// and that no ffmpeg is left running.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { media, tmp, ffmpeg, wait } = require('../helpers');
const ss = require('../../stream-server');
require('../../js/subtitle-engine.js');

const CLIP = '03_ToS klip - H264 + AC3 5.1 + 3 gomulu altyazi.mkv';
const get = (url) => new Promise((resolve, reject) => http.get(url, (res) => {
    const chunks = [];
    res.on('data', c => chunks.push(c));
    res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
}).on('error', reject));
// Headers only: the body of /stream is an endless ffmpeg pipe
const head = (url) => new Promise((resolve, reject) => http.get(url, (res) => { resolve({ status: res.statusCode, headers: res.headers }); res.destroy(); }).on('error', reject));
let dir;

before(async () => { await ss.startServer(); dir = tmp('server'); });
after(() => { ss.stopServer(); fs.rmSync(dir, { recursive: true, force: true }); });

test('conversion decisions for each codec mix', async () => {
    // [file, needsTransmux (ffmpeg stream), needsVideoTranscode (re-encode to H.264), audio tracks, subtitle tracks]
    const cases = [
        ['01_Tears of Steel (2012) 720p.mov', false, false, 1, 0],   // H.264 + MP3: plays directly
        ['02_Sintel (2010) 720p.mkv', true, false, 1, 10],             // AC3: audio only
        [CLIP, true, false, 1, 3],
        ['04_ToS klip - HEVC 10bit + EAC3.mkv', true, true, 1, 0],
        ['05_ToS klip - AV1 + Opus.webm', false, false, 1, 0],         // plays directly; streamed, AV1 is copied, not re-encoded
        ['06_ToS klip - VP9 + AC3.mkv', true, false, 1, 0],           // VP9 is copied too
        ['07_ToS klip - iki ses DTS + AAC.mkv', true, false, 2, 0],   // first track DTS
    ];
    for (const [file, transmux, transcode, audio, subs] of cases) {
        const p = await ss.probeMedia(media(file));
        assert.deepStrictEqual([p.needsTransmux, p.needsVideoTranscode, p.audioTracks.length, p.subtitleTracks.length], [transmux, transcode, audio, subs], file);
        assert.ok(p.duration > 60, file);
    }
    assert.strictEqual(await ss.probeMedia(path.join(dir, 'missing.mkv')), null);
});

test('only the app itself may use the server (per-run token)', async () => {
    const url = new URL(ss.getStreamUrl(media(CLIP)));
    const token = url.searchParams.get('token');
    assert.match(token, /^[0-9a-f]{32}$/);
    url.searchParams.delete('token');
    assert.strictEqual((await head(url.href)).status, 403);
    url.searchParams.set('token', 'x'.repeat(32));
    assert.strictEqual((await head(url.href)).status, 403);

    const asset = ss.getAssetUrl('jassub-worker.wasm');
    const ok = await get(asset);
    assert.strictEqual(ok.status, 200);
    assert.strictEqual(ok.headers['content-type'], 'application/wasm');
    assert.strictEqual(ss.getAssetUrl('../../package.json'), null);
    const base = asset.split('/asset/')[0];
    assert.strictEqual((await get(base + '//')).status, 400);   // not a valid address
    for (const p of [`/asset/..%2F..%2Fpackage.json?token=${token}`, `/asset/package.json?token=${token}`, '/asset/jassub-worker.wasm', '/']) {
        assert.notStrictEqual((await get(base + p)).status, 200, p);
    }
});

test('the background tail scan reports the picture end independently of padded audio', async () => {
    const f = path.join(dir, 'tail.mkv');
    ffmpeg('-f', 'lavfi', '-i', 'color=d=2:s=160x90:r=25', '-f', 'lavfi', '-i', 'anullsrc=d=15',
        '-c:v', 'libx264', '-c:a', 'aac', f);
    const first = await ss.probeMedia(f);
    assert.ok(first.duration >= 15);
    assert.strictEqual(first.videoPixelFormat, 'yuv420p');
    const ready = await ss.probeMedia(f, true);
    assert.ok(Math.abs(ready.videoEnd - 2) < 0.1);
});

test('stream timeline starts at 0 even when the file does not (MPEG-TS at 3601 s)', async () => {
    const ts = path.join(dir, 'offset.ts');
    ffmpeg('-t', '40', '-i', media(CLIP), '-map', '0:v:0', '-map', '0:a:0', '-c', 'copy', '-output_ts_offset', '3600', '-f', 'mpegts', ts);
    assert.strictEqual(parseFloat((await head(ss.getStreamUrl(ts, 0, 0))).headers['x-media-start']), 0);
    // A seek in copy mode starts at the keyframe before the target, on the same 0-based timeline
    const at = parseFloat((await head(ss.getStreamUrl(ts, 0, 30))).headers['x-media-start']);
    assert.ok(at > 15 && at <= 30, `seek to 30 s started at ${at}`);
});

test('re-encoded video starts exactly at the seek target', async () => {
    const at = parseFloat((await head(ss.getStreamUrl(media('04_ToS klip - HEVC 10bit + EAC3.mkv'), 0, 42.5, true))).headers['x-media-start']);
    assert.strictEqual(at, 42.5);
});

test('seeks dropped before the stream starts leave no ffmpeg running', async (t) => {
    const children = [];
    const channel = require('node:diagnostics_channel').channel('child_process');
    const record = ({ process }) => children.push(process);
    channel.subscribe(record);
    t.after(() => channel.unsubscribe(record));
    for (let i = 0; i < 4; i++) {
        const req = http.get(ss.getStreamUrl(media(CLIP), 0, 60 + i * 10), () => {});
        req.on('error', () => {});
        setTimeout(() => req.destroy(), 30);
    }
    await wait(5000);
    for (const child of children) {
        if (/^ff(mpeg|probe)(\.exe)?$/i.test(path.basename(child.spawnfile))) {
            assert.ok(child.exitCode !== null || child.signalCode !== null, 'still running: ' + child.pid);
        }
    }
});

test('embedded text subtitle comes out as WebVTT the player can parse', async () => {
    const vtt = await ss.extractSubtitle(media(CLIP), 0);
    const cues = globalThis.SubtitleEngine.parseVttCues(vtt);
    assert.ok(cues.length > 10, `${cues.length} cues`);
    assert.ok(cues.every(c => c.endTime > c.startTime && c.text));
    assert.strictEqual(await ss.extractSubtitle(media(CLIP), 9), null);   // no such track
});

test('web version reads MKV track names from the file header', () => {
    const fd = fs.openSync(media(CLIP), 'r');
    const buf = Buffer.alloc(2 * 1024 * 1024);
    fs.readSync(fd, buf, 0, buf.length, 0);
    fs.closeSync(fd);
    const t = globalThis.SubtitleEngine.parseMatroskaTracks(buf);
    assert.deepStrictEqual([t.audio.length, t.subtitle.length], [1, 3]);
});

test('chapters come out in order, on the player timeline, with their names', async () => {
    const { chapters } = await ss.probeMedia(media('02_Sintel (2010) 720p.mkv'));
    assert.ok(chapters.length > 2, JSON.stringify(chapters));
    assert.deepStrictEqual([chapters[0].start, chapters[1].start, chapters[0].title], [0, 103.125, 'Chapter 01']);
    assert.ok(chapters.every((c, i) => c.end > c.start && (!i || c.start >= chapters[i - 1].start)));
    assert.deepStrictEqual((await ss.probeMedia(media(CLIP))).chapters, []);
});

test('hasVideoFrames: a still gap in a variable-frame-rate file has no frames, a normal range has', async () => {
    const f = path.join(dir, 'vfr.mp4');
    ffmpeg('-f', 'lavfi', '-i', 'testsrc=d=12:r=10:s=320x240', '-vf', "select='not(between(t,3,9))'",
        '-fps_mode', 'vfr', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', f);
    assert.strictEqual(await ss.hasVideoFrames(f, 1, 2.5), true);
    assert.strictEqual(await ss.hasVideoFrames(f, 4, 8), false);
    assert.strictEqual(await ss.hasVideoFrames(media(CLIP), 20, 22), true);
});

test('embedded subtitle keeps Turkish letters when the pipe splits them between chunks', async () => {
    const srt = path.join(dir, 'tr.srt'), mkv = path.join(dir, 'tr.mkv');
    const ts = (s) => `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')},000`;
    const line = 'Şişli’de ığdırlı çöğüşçü öğüt verdi ışığı';   // nearly every byte belongs to a 2-byte letter
    let text = '';
    for (let i = 0; i < 3000; i++) text += `${i + 1}\n${ts(i * 2)} --> ${ts(i * 2 + 1)}\n${line} ${i}\n\n`;   // ~150 KB, many chunks
    fs.writeFileSync(srt, text);
    ffmpeg('-i', srt, '-c:s', 'srt', mkv);
    const vtt = await ss.extractSubtitle(mkv, 0);
    assert.ok(vtt && !vtt.includes('�'), 'no broken letters');
    assert.strictEqual(vtt.split(line).length - 1, 3000);
});
