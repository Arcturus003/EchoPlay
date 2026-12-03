// The real app, opened on each kind of file: does it play, through the right path, and keep playing
// through seeks, track switches and heavy files.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const helpers = require('../helpers');
const { media, tmp, ffmpeg, mkvmerge } = helpers;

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
    assert.deepStrictEqual(q.slice(1), ['720p', '480p', '360p']);
    assert.match(q[0], /^Otomatik/);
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
        const shown = !document.getElementById('audioTracksList').closest('.panel-col').hidden;
        await switchAudioTrack(currentMediaTracks.audioTracks[1], 1);
        await W(4000);
        return { shown, t: v.currentTime, err: v.error && v.error.message };`);
    assert.ok(s.shown && s.t > 41 && s.t < 50 && !s.err, JSON.stringify(s));
});

test('one audio track: no language picker is offered', async () => {
    const hidden = await withApp(media('02_Sintel (2010) 720p.mkv'), `
        await W(1500);
        return document.getElementById('audioTracksList').closest('.panel-col').hidden;`);
    assert.strictEqual(hidden, true);
});

test('MKV with zlib-compressed tracks (old mkvmerge) falls back to the ffmpeg stream', async () => {
    // The probe sees plain H.264 + AAC, but Chromium can't read compressed tracks (Code Geass BD release)
    const base = path.join(dir, 'zlib-base.mkv'), f = path.join(dir, 'zlib.mkv');
    ffmpeg('-ss', '120', '-t', '30', '-i', media('01_Tears of Steel (2012) 720p.mov'), '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-ac', '2', base);
    mkvmerge('-o', f, '--compression', '0:zlib', '--compression', '1:zlib', base);
    const s = await withApp(f, `await W(3000); return ${STATE}`);
    assert.ok(s.mse && s.t > 2 && !s.err, JSON.stringify(s));
});

test('resume works for a file that falls back to the ffmpeg stream', async () => {
    // The fallback reloads the video from 0 right after the resume seek; the saved position must survive it
    const base = path.join(dir, 'zlib-long-base.mkv'), f = path.join(dir, 'zlib-long.mkv');
    ffmpeg('-ss', '120', '-t', '100', '-i', media('01_Tears of Steel (2012) 720p.mov'), '-vf', 'scale=-2:360', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-ac', '2', base);
    mkvmerge('-o', f, '--compression', '0:zlib', '--compression', '1:zlib', base);
    const profile = path.join(dir, 'resume-profile');
    await helpers.withApp(f, profile, 'v.currentTime = 50; await W(2500); v.pause(); await W(1000); return v.currentTime;');
    const s = await helpers.withApp(f, profile, `await W(4000); return ${STATE}`);
    assert.ok(s.mse && s.t > 49 && s.t < 60, JSON.stringify(s));
});

test('audio-only file with AC3 (no picture) plays through the ffmpeg stream', async () => {
    const f = path.join(dir, 'ac3-only.mkv');
    ffmpeg('-t', '30', '-i', media('03_ToS klip - H264 + AC3 5.1 + 3 gomulu altyazi.mkv'), '-map', '0:a:0', '-c:a', 'copy', f);
    const s = await withApp(f, `await W(2000); const a0 = v.webkitAudioDecodedByteCount; await W(1500);
        return { ...${STATE}, audio: v.webkitAudioDecodedByteCount > a0,
            warned: [...document.querySelectorAll('.tap-feedback')].some(x => /Görüntü akışı/.test(x.innerText)) }`);
    assert.ok(s.mse && s.t > 2 && !s.err && s.audio && !s.warned, JSON.stringify(s));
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

test('converted stream: rapid seeks and pauses do not freeze video frames', async () => {
    const s = await withApp(media('03_ToS klip - H264 + AC3 5.1 + 3 gomulu altyazi.mkv'), `
        for (const t of [45, 10, 60, 20, 50, 15]) {
            v.currentTime = t; v.pause(); await W(180); v.play().catch(() => {}); await W(220);
        }
        await W(1500);
        const f0 = v.getVideoPlaybackQuality().totalVideoFrames, t0 = v.currentTime;
        await W(2000);
        const f1 = v.getVideoPlaybackQuality().totalVideoFrames, t1 = v.currentTime;
        return { f0, f1, t0, t1, err: v.error && v.error.message };`);
    assert.ok(!s.err && s.t1 > s.t0 + 1 && s.f1 > s.f0 + 10, JSON.stringify(s));
});
