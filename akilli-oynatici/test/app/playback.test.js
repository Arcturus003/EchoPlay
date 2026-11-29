// The real app, opened on each kind of file: does it play, through the right path, and keep playing
// through seeks, track switches and heavy files.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const helpers = require('../helpers');
const { media, tmp, ffmpeg } = helpers;

let dir;
before(() => { dir = tmp('app-play'); });
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const withApp = (file, body) => helpers.withApp(file, path.join(dir, 'p' + Date.now()), body);
const STATE = `({ t: v.currentTime, err: v.error && v.error.message, mse: v.src.startsWith('blob:'), title: document.getElementById('videoTitle').textContent })`;

// [file, plays through ffmpeg + MSE (true) or directly (false)]
const files = [
    ['01_Tears of Steel (2012) 720p.mov', false],
    ['02_Sintel (2010) 720p.mkv', true],
    ['04_ToS klip - HEVC 10bit + EAC3.mkv', true],
    ['05_ToS klip - AV1 + Opus.webm', false],
    ['06_ToS klip - VP9 + AC3.mkv', true],
    ['07_ToS klip - iki ses DTS + AAC.mkv', true],
    ['08_ToS klip - ASS altyazi + gomulu font.mkv', false],
    ['09_HLS coklu kalite/master.m3u8', true],   // hls.js also feeds MSE
];
for (const [file, mse] of files) {
    test(`opens and plays: ${file}`, async () => {
        const s = await withApp(media(file), `return ${STATE}`);
        assert.ok(s.t > 1 && !s.err, JSON.stringify(s));
        assert.strictEqual(s.mse, mse, 'playback path');
    });
}

test('HLS: quality menu lists every level', async () => {
    const q = await withApp(media('09_HLS coklu kalite/master.m3u8'), `return [...document.querySelectorAll('#qualityList .menu-btn')].map(b => b.textContent)`);
    assert.deepStrictEqual(q, ['Otomatik', '720p', '480p', '360p']);
});

test('converted stream: seek far forward and back again keeps playing', async () => {
    const s = await withApp(media('02_Sintel (2010) 720p.mkv'), `
        const at = async (t) => { v.currentTime = t; const t0 = Date.now(); while (Date.now() - t0 < 15000 && !(v.currentTime > t + 2)) await W(200); return v.currentTime; };
        return { fwd: await at(600), back: await at(30), err: v.error && v.error.message };`);
    assert.ok(s.fwd > 602 && s.back > 32 && s.back < 60 && !s.err, JSON.stringify(s));
});

test('second audio track: switching keeps the position and playback', async () => {
    const s = await withApp(media('07_ToS klip - iki ses DTS + AAC.mkv'), `
        v.currentTime = 40; await W(1500);
        await switchAudioTrack(currentMediaTracks.audioTracks[1], 1);
        await W(4000);
        return { t: v.currentTime, err: v.error && v.error.message };`);
    assert.ok(s.t > 41 && s.t < 50 && !s.err, JSON.stringify(s));
});

test('MPEG-TS whose timestamps start at 3601 s plays from 0', async () => {
    const ts = path.join(dir, 'offset.ts');
    ffmpeg('-t', '30', '-i', media('03_ToS klip - H264 + AC3 5.1 + 3 gomulu altyazi.mkv'), '-map', '0:v:0', '-map', '0:a:0', '-c', 'copy', '-output_ts_offset', '3600', '-f', 'mpegts', ts);
    const s = await withApp(ts, `await W(3000); return ${STATE}`);
    assert.ok(s.t > 3 && !s.err, JSON.stringify(s));
});

test('30 Mbps file keeps playing past the browser buffer limit', async () => {
    const hi = path.join(dir, 'hibitrate.mkv');
    ffmpeg('-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=24,noise=alls=30:allf=t', '-f', 'lavfi', '-i', 'sine=f=440:sample_rate=48000',
        '-t', '100', '-c:v', 'libx264', '-preset', 'ultrafast', '-b:v', '30M', '-maxrate', '30M', '-minrate', '30M', '-bufsize', '30M', '-g', '48',
        '-pix_fmt', 'yuv420p', '-c:a', 'ac3', hi);
    const s = await withApp(hi, `v.playbackRate = 4; await W(18000); return ${STATE}`);
    assert.ok(s.t > 55 && !s.err, JSON.stringify(s));   // the old code stopped at ~42 s
});
