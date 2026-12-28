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

test('logs playback state when a wait lasts long enough to show the reel', async () => {
    const logs = await withApp(media(files[0][0]), `
        const logs = [], warn = console.warn;
        console.warn = (label, details) => {
            if (label === '[EchoPlay] Oynatma verisi bekleniyor') logs.push(JSON.parse(details));
            else warn(label, details);
        };
        v.dispatchEvent(new Event('waiting'));
        v.dispatchEvent(new Event('playing'));
        await W(350);
        v.dispatchEvent(new Event('waiting'));
        ${helpers.PAGE.waitFor('logs.length > 0', 2000)}
        return logs;`);
    assert.strictEqual(logs.length, 1);
    assert.ok(logs[0].time > 1 && logs[0].bufferedAhead > 0 && logs[0].source === 'file', JSON.stringify(logs));
});

test('local HLS plays when its segments use absolute file paths', async () => {
    const original = media('09_HLS coklu kalite/360p.m3u8');
    const playlist = path.join(dir, 'absolute.m3u8');
    const lines = fs.readFileSync(original, 'utf8').split(/\r?\n/);
    fs.writeFileSync(playlist, lines.map(line => !line || line.startsWith('#') ? line : path.resolve(path.dirname(original), line)).join('\n'));
    const state = await withApp(playlist, `return ${STATE}`);
    assert.ok(state.t > 1 && state.mse && !state.err, JSON.stringify(state));
});

test('direct playback: repeated opens keep one decoder fallback and a late error keeps the position', async () => {
    const s = await withApp(media(files[0][0]), `
        const listeners = new Set(), add = v.addEventListener, remove = v.removeEventListener;
        v.addEventListener = function(type, fn, opts) {
            if (type === 'error') listeners.add(fn);
            add.call(this, type, fn, opts);
        };
        v.removeEventListener = function(type, fn, opts) {
            if (type === 'error') listeners.delete(fn);
            remove.call(this, type, fn, opts);
        };
        for (let i = 0; i < 2; i++) await openLocalFile(videoSrc, currentLocalVideoPath);
        ${helpers.PAGE.waitFor('v.readyState >= 2')}
        v.currentTime = 120;
        ${helpers.PAGE.waitFor('!v.seeking && v.currentTime >= 120')}
        const added = listeners.size;
        Object.defineProperty(v, 'error', { configurable: true, value: { code: 3, message: 'audio decode' } });
        v.dispatchEvent(new Event('error'));
        delete v.error;
        ${helpers.PAGE.waitFor("v.src.startsWith('blob:') && v.currentTime > 121")}
        return { ...${STATE}, added };`);
    assert.ok(s.mse && !s.err && s.t > 121 && s.t < 140 && s.added <= 1, JSON.stringify(s));
});

test('an external open leaves the dropped folder playlist', async () => {
    const f = media(files[0][0]);
    const s = await withApp(f, `
        const dt = new DataTransfer(), input = document.getElementById('folderInput');
        for (const name of ['E01.mp4', 'E02.mp4']) dt.items.add(new File([], name));
        input.files = dt.files;
        input.dispatchEvent(new Event('change'));
        const folder = document.getElementById('playlistItems');
        v.dispatchEvent(new Event('loadedmetadata'));
        const before = folder.innerText || folder.textContent;
        window.electronAPI.openPath(${JSON.stringify(f)});
        ${helpers.PAGE.waitFor("folder.textContent.includes('Tears of Steel')")}
        return { before, after: folder.textContent };`);
    assert.match(s.before, /E01/);
    assert.match(s.after, /Tears of Steel/);
    assert.doesNotMatch(s.after, /E01\.mp4/);
});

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
        v.currentTime = 40; ${helpers.PAGE.waitFor('!v.seeking && v.currentTime >= 40 && v.readyState >= 3')}
        const shown = !document.getElementById('audioTracksList').closest('.panel-col').hidden;
        await switchAudioTrack(currentMediaTracks.audioTracks[1], 1);
        ${helpers.PAGE.waitFor('!v.seeking && v.currentTime > 41 && v.readyState >= 3 || v.error')}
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

// The freeze watchdog logs "Görüntü donması algılandı" with the time: count those
const WATCH_WARN = `const freezes = []; const warn = console.warn;
    console.warn = (...a) => { if (/donması/.test(a[0])) freezes.push(parseFloat(a[1])); warn(...a); };`;

for (const file of ['01_Tears of Steel (2012) 720p.mov', '03_ToS klip - H264 + AC3 5.1 + 3 gomulu altyazi.mkv']) {
    test(`freeze watchdog: picture stuck while sound goes on rebuilds playback at the same spot (${file})`, async () => {
        const s = await withApp(media(file), `${WATCH_WARN}
            v.currentTime = 30; await W(1500);
            // Shown frames stop being reported, as with a stuck decoder; decoding itself goes on
            const rvfc = v.requestVideoFrameCallback; v.requestVideoFrameCallback = () => 0;
            const t0 = Date.now(); while (Date.now() - t0 < 8000 && !freezes.length) await W(100);
            v.requestVideoFrameCallback = rvfc;
            await W(4000);
            return { freezes, t: v.currentTime, paused: v.paused, vis: document.visibilityState, err: v.error && v.error.message };`);
        assert.ok(s.freezes.length >= 1 && s.freezes[0] > 30, JSON.stringify(s));
        assert.ok(s.t > s.freezes[0] + 1 && s.t < s.freezes[0] + 10 && !s.paused && !s.err, JSON.stringify(s));
    });
}

test('freeze watchdog: a still scene in a variable-frame-rate file is not taken for a freeze', async () => {
    const f = path.join(dir, 'vfr.mp4');
    ffmpeg('-f', 'lavfi', '-i', 'testsrc=d=14:r=10:s=320x240', '-f', 'lavfi', '-i', 'sine=d=14',
        '-vf', "select='not(between(t,4,11))'", '-fps_mode', 'vfr', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', f);
    const s = await withApp(f, `${WATCH_WARN}
        const t0 = Date.now(); while (Date.now() - t0 < 16000 && v.currentTime < 12.5 && !v.ended) await W(200);
        return { freezes, t: v.currentTime, vis: document.visibilityState, err: v.error && v.error.message };`);
    assert.ok(s.t >= 12 && !s.freezes.length && !s.err && s.vis === 'visible', JSON.stringify(s));
});

test('Space: many quick taps and holds leave the speed at 1x and playback going', async () => {
    const f = path.join(dir, 'space.mp4');
    ffmpeg('-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=25', '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', '40', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', f);
    const r = await withApp(f, `
        const key = (type) => document.dispatchEvent(new KeyboardEvent(type, { code: 'Space', key: ' ', bubbles: true, cancelable: true }));
        await W(1500);
        for (let i = 0; i < 60; i++) { key('keydown'); await W(i % 6 === 0 ? 400 : 30); key('keyup'); await W(30); }
        if (v.paused) { key('keydown'); await W(30); key('keyup'); }
        await W(300);
        const t0 = v.currentTime; await W(3000);
        return { rate: v.playbackRate, def: v.defaultPlaybackRate, paused: v.paused, moved: v.currentTime - t0, badge: !document.querySelector('.hold-badge').hidden };`);
    assert.strictEqual(r.rate, r.def, JSON.stringify(r));
    assert.strictEqual(r.badge, false, JSON.stringify(r));
    assert.ok(!r.paused && r.moved > 2.5 && r.moved < 3.5, JSON.stringify(r));
});
