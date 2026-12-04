// Player features in the real app: subtitles (upload, embedded, ASS), Smart Sync with the audio
// delay, resume, next episode and the intro skip button.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const helpers = require('../helpers');
const { media, tmp, PAGE, ffmpeg } = helpers;
require('../../js/subtitle-engine.js');

const CLIP = '03_ToS klip - H264 + AC3 5.1 + 3 gomulu altyazi.mkv';
const SERIES = '10_EchoTest dizisi';
let dir;
before(() => { dir = tmp('app-feat'); });
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const profile = (name) => path.join(dir, name);
const withApp = (file, body, name = 'p' + Date.now()) => helpers.withApp(file, profile(name), body);

test('uploaded Windows-1254 subtitle shows Turkish letters correctly', async () => {
    const want = globalThis.SubtitleEngine.parseVttCues(globalThis.SubtitleEngine.srtToVtt(fs.readFileSync(media('02_Sintel (2010) 720p.tr.srt'), 'utf8').replace(/^﻿/, '')))
        .slice(0, 5).map(c => c.text);
    const b64 = fs.readFileSync(media('02_Sintel (2010) 720p.tr.cp1254.srt')).toString('base64');
    const got = await withApp(media(CLIP), `
        const dt = new DataTransfer();
        dt.items.add(new File([Uint8Array.from(atob('${b64}'), c => c.charCodeAt(0))], 'tr.srt'));
        const fi = document.getElementById('subFileInput'); fi.files = dt.files; fi.dispatchEvent(new Event('change'));
        ${PAGE.waitFor('parsedDialogues.length > 0')}
        ${PAGE.waitFor("[...v.textTracks].some(t => t.mode === 'showing' && t.cues && t.cues.length)")}
        return parsedDialogues.slice(0, 5).map(c => c.text);`);
    assert.deepStrictEqual(got, want);
    assert.ok(got.join(' ').match(/[ğışİ]/), 'no Turkish letters in the first lines');
});

for (const [kind, file] of [['text', CLIP], ['ASS', '08_ToS klip - ASS altyazi + gomulu font.mkv']]) {
    test(`opening another video drops the previous video's subtitle (${kind})`, async () => {
        const next = media(path.join(SERIES, 'EchoTest S01E01.mp4'));
        const r = await withApp(media(file), `
            await window.selectEmbeddedSubtitle(currentMediaTracks.subtitleTracks[0], null);
            ${PAGE.waitFor('parsedDialogues.length > 0')}
            const t0 = document.getElementById('videoTitle').textContent;
            window.electronAPI.openPath(${JSON.stringify(next)});
            ${PAGE.waitFor("document.getElementById('videoTitle').textContent !== t0 && v.currentTime > 1.5", 20000)}
            await W(500);
            return { lines: parsedDialogues.length, ass: EchoAss.active || !!document.querySelector('.JASSUB canvas'),
                showing: [...v.textTracks].filter(t => t.mode === 'showing' && t.cues && t.cues.length).length };`);
        assert.deepStrictEqual(r, { lines: 0, ass: false, showing: 0 });
    });
}

test('on open, an embedded Turkish subtitle is turned on by itself', async () => {
    const f = path.join(dir, 'tr-embedded.mkv');
    ffmpeg('-t', '60', '-i', media('02_Sintel (2010) 720p.mkv'), '-i', media('02_Sintel (2010) 720p.tr.srt'), '-map', '0:v', '-map', '0:a', '-map', '1:s',
        '-c:v', 'copy', '-c:a', 'copy', '-c:s', 'srt', '-metadata:s:s:0', 'language=tur', f);
    process.env.ECHOPLAY_NO_AUTO_SUBS = '0';   // this test is about the search on open
    try {
        const r = await withApp(f, `${PAGE.waitFor('parsedDialogues.length > 0', 15000)} return { lines: parsedDialogues.length, first: parsedDialogues[0] && parsedDialogues[0].text };`);
        assert.ok(r.lines > 5, JSON.stringify(r));
    } finally { delete process.env.ECHOPLAY_NO_AUTO_SUBS; }
});

test('reopening a file keeps the subtitle shift the user set', async () => {
    const f = path.join(dir, 'tr-shift.mkv');
    ffmpeg('-t', '90', '-i', media('02_Sintel (2010) 720p.mkv'), '-i', media('02_Sintel (2010) 720p.tr.srt'), '-map', '0:v', '-map', '0:a', '-map', '1:s',
        '-c:v', 'copy', '-c:a', 'copy', '-c:s', 'srt', '-metadata:s:s:0', 'language=tur', f);
    process.env.ECHOPLAY_NO_AUTO_SUBS = '0';   // the embedded Turkish track loads by itself on open
    try {
        const first = await withApp(f, `${PAGE.waitFor('parsedDialogues.length > 0', 15000)}
            const key = (code) => document.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true }));
            key('KeyG'); key('KeyG'); key('KeyG');   // 1.5 s earlier
            v.pause(); await W(500);
            return { offset: subtitleSyncOffset, start: parsedDialogues[0].startTime };`, 'shift');
        const again = await withApp(f, `${PAGE.waitFor('parsedDialogues.length > 0 && subtitleSyncOffset !== 0', 15000)}
            return { offset: subtitleSyncOffset, start: parsedDialogues[0].startTime };`, 'shift');
        assert.deepStrictEqual(again, first);
        assert.strictEqual(first.offset, -1.5);
    } finally { delete process.env.ECHOPLAY_NO_AUTO_SUBS; }
});

test('embedded subtitle track: lines load and show on the video', async () => {
    const r = await withApp(media(CLIP), `
        await window.selectEmbeddedSubtitle(currentMediaTracks.subtitleTracks[0], null);
        ${PAGE.waitFor("[...v.textTracks].some(t => t.mode === 'showing' && t.cues && t.cues.length > 10)")}
        return { lines: parsedDialogues.length, showing: [...v.textTracks].some(t => t.mode === 'showing' && t.cues && t.cues.length > 10) };`);
    assert.ok(r.lines > 10 && r.showing, JSON.stringify(r));
});

test('ASS subtitle is drawn by libass over the picture', async () => {
    const r = await withApp(media('08_ToS klip - ASS altyazi + gomulu font.mkv'), `
        await window.selectEmbeddedSubtitle(currentMediaTracks.subtitleTracks[0], null);
        ${PAGE.waitFor("document.querySelector('.JASSUB canvas')")}
        const c = document.querySelector('.JASSUB canvas').getBoundingClientRect(), vr = v.getBoundingClientRect();
        // libass draws on the picture itself: same width as the player, the film's height, centred (letterbox)
        const picH = vr.width * v.videoHeight / v.videoWidth;
        return { active: EchoAss.active, lines: parsedDialogues.length,
            covers: Math.abs(c.width - vr.width) < 2 && Math.abs(c.height - picH) < 3 && Math.abs(c.top - (vr.top + (vr.height - picH) / 2)) < 3 };`);
    assert.deepStrictEqual(r.active && r.covers, true, JSON.stringify(r));
    assert.ok(r.lines > 0);
});

test('Smart Sync on a file with audio 2 s late, then the audio delay fixes the file itself', async () => {
    const srt = fs.readFileSync(media('11_ToS klip - SES 2sn GEC (bozuk).en.srt'), 'utf8');
    const r = await withApp(media('11_ToS klip - SES 2sn GEC (bozuk).mkv'), `
        const sync = async () => {
            parsedDialogues = [];   // so the wait below sees the new upload, not the previous lines
            ${PAGE.uploadSub(srt)}
            ${PAGE.waitFor('parsedDialogues.length > 0')}
            const before = parsedDialogues[0].startTime;
            await fastForwardSync();
            await W(300);
            return { moved: +(parsedDialogues[0].startTime - before).toFixed(1), msg: ${PAGE.feedback} };
        };
        const first = await sync();
        // J lowers the audio delay by 0.1 s: 20 presses = audio 2 s earlier
        for (let i = 0; i < 20; i++) document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyJ', key: 'j', bubbles: true }));
        await W(4000);
        return { first, delay: window.echoAudioDelay, second: await sync() };`);
    assert.ok(Math.abs(r.first.moved - 2) <= 0.5 && /Kilitlendi/.test(r.first.msg), JSON.stringify(r.first));
    assert.strictEqual(r.delay, -2);
    assert.ok(Math.abs(r.second.moved) < 0.5 && /Zaten Sese Uygun/.test(r.second.msg), JSON.stringify(r.second));
});

test('resume: reopening a file continues where it was paused', async () => {
    await withApp(media(CLIP), `v.currentTime = 100; ${PAGE.waitFor('!v.seeking')} v.pause(); await W(300);`, 'resume');
    const r = await withApp(media(CLIP), `await W(1500); return { t: v.currentTime, msg: ${PAGE.feedback} };`, 'resume');
    assert.ok(r.t > 99 && r.t < 110, JSON.stringify(r));
});

test('next episode starts by itself when an episode ends', async () => {
    const title = await withApp(media(path.join(SERIES, 'EchoTest S01E01.mp4')), `
        v.currentTime = v.duration - 2;
        ${PAGE.waitFor("document.getElementById('videoTitle').textContent.includes('B02')", 20000)}
        return document.getElementById('videoTitle').textContent;`);
    assert.match(title, /B02/);
});

test('playlist panel lists the folder, marks the open episode and plays the one clicked', async () => {
    const r = await withApp(media(path.join(SERIES, 'EchoTest S01E02.mp4')), `
        ${PAGE.waitFor("!document.getElementById('playlistContainer').hidden")}
        document.getElementById('playlistBtn').click();
        const menu = document.getElementById('playlistMenu');
        const out = { open: menu.classList.contains('show'), count: document.getElementById('playlistCount').textContent,
            items: [...document.querySelectorAll('#playlistItems .playlist-item')].map(b => b.querySelector('.name').textContent + (b.classList.contains('current') ? '*' : '')) };
        document.querySelectorAll('#playlistItems .playlist-item')[2].click();
        ${PAGE.waitFor("/S01E03/.test(currentLocalVideoPath) && v.currentTime > 0.5", 20000)}
        out.closed = !menu.classList.contains('show');
        out.now = document.getElementById('playlistCount').textContent;
        return out;`);
    assert.deepStrictEqual(r, { open: true, count: '2 / 3', items: ['EchoTest S01E01', 'EchoTest S01E02*', 'EchoTest S01E03'], closed: true, now: '3 / 3' });
});

test('intro skip button appears inside the opening and jumps past it', async () => {
    const r = await withApp(media(path.join(SERIES, 'EchoTest S01E02.mp4')), `
        v.currentTime = 40;
        const btn = document.getElementById('skipSegmentBtn');
        ${PAGE.waitFor("btn.style.display !== 'none'", 40000)}
        const label = btn.innerText;
        btn.click();
        await W(1000);
        return { label, t: v.currentTime };`);
    assert.match(r.label, /Opening/);
    assert.ok(r.t > 60 && r.t < 75, JSON.stringify(r));   // E02: 30 s cold open, then the 35 s opening
});

test('auto skip jumps past the opening once; seeking back into it plays it', async () => {
    const s = await withApp(media(path.join(SERIES, 'EchoTest S01E02.mp4')), `
        document.getElementById('tabTools').click();
        document.querySelector('[data-act="autoskip"]').click();
        v.currentTime = 40;
        ${PAGE.waitFor('v.currentTime > 60', 40000)}
        const skipped = v.currentTime, msg = ${PAGE.feedback};
        v.currentTime = 45; await W(3000);
        return { skipped, msg, again: v.currentTime };`);
    assert.ok(s.skipped > 60 && s.skipped < 75 && /Opening atlandı/.test(s.msg), JSON.stringify(s));
    assert.ok(s.again > 46 && s.again < 55, JSON.stringify(s));
});

test('a title fixed by the manual search is used for the series next time', async () => {
    // the wait lets localStorage reach the disk before the test kills the app
    await withApp(media(path.join(SERIES, 'EchoTest S01E01.mp4')), `rememberTitle({ ...currentMeta, title: 'Gerçek Dizi Adı' }); await W(5000); return currentMeta.title;`, 'alias');
    const t = await withApp(media(path.join(SERIES, 'EchoTest S01E02.mp4')), `return { title: currentMeta.title, file: currentMeta.fileTitle };`, 'alias');
    assert.deepStrictEqual(t, { title: 'Gerçek Dizi Adı', file: 'EchoTest' });
});

for (const [kind, file] of [['direct', '01_Tears of Steel (2012) 720p.mov'], ['converted stream', CLIP]]) {
    test(`picture enhancement draws the video (${kind}) and keeps subtitles visible`, async () => {
        const srt = '1\n00:00:00,000 --> 02:00:00,000\nAltyazı <i>görünür</i>\n';
        const r = await withApp(media(file), `
            ${PAGE.uploadSub(srt)}
            ${PAGE.waitFor('parsedDialogues.length > 0')}
            document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyE', bubbles: true }));
            await W(3000);
            const c = document.querySelector('.enhance-canvas'), cues = document.querySelector('.enhance-cues');
            const out = { active: VideoEnhancer.active, canvas: !!c && c.width > 0, cue: cues && cues.innerText.trim(), msg: ${PAGE.feedback},
                nativeHidden: [...v.textTracks].every(t => t.mode !== 'showing') };
            document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyZ', bubbles: true }));
            out.zoom = getComputedStyle(v).objectFit;
            v.volume = 1; v.muted = false;
            document.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowUp', bubbles: true }));
            out.boost = ${PAGE.feedback};
            return out;`);
        assert.ok(r.active && r.canvas && !/kullanılamıyor|WebGL/.test(r.msg), JSON.stringify(r));
        assert.strictEqual(r.cue, 'Altyazı görünür');
        assert.ok(r.nativeHidden, JSON.stringify(r));
        assert.strictEqual(r.zoom, 'cover');
        assert.match(r.boost, /%110/);
    });
}

test('picture enhancement keeps the picture the right way up', async () => {
    // Red top half, blue bottom half
    const f = path.join(dir, 'updown.mp4');
    ffmpeg('-f', 'lavfi', '-i', 'color=red:s=320x120', '-f', 'lavfi', '-i', 'color=blue:s=320x120', '-filter_complex', '[0][1]vstack', '-t', '10', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', f);
    const r = await withApp(f, `
        document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyE', bubbles: true }));
        await W(1500);
        const c = document.querySelector('.enhance-canvas'), x = document.createElement('canvas').getContext('2d');
        x.canvas.width = c.width; x.canvas.height = c.height; x.drawImage(c, 0, 0);
        const px = (fy) => [...x.getImageData(c.width >> 1, Math.round(c.height * fy), 1, 1).data.slice(0, 3)];
        // the picture sits letterboxed in the middle: sample a quarter into it from each side
        const box = c.height / 2 - c.width * 240 / 320 / 2;
        return { top: px((box + c.width * 240 / 320 * 0.25) / c.height), bottom: px((box + c.width * 240 / 320 * 0.75) / c.height) };`);
    assert.ok(r.top[0] > 200 && r.top[2] < 60 && r.bottom[2] > 200 && r.bottom[0] < 60, JSON.stringify(r));
});

test('chapters: marks on the seek bar, PageDown/PageUp jump, media keys name the film', async () => {
    const r = await withApp(media('02_Sintel (2010) 720p.mkv'), `
        const key = (code) => document.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true }));
        ${PAGE.waitFor('navigator.mediaSession.metadata')}
        const marks = document.querySelectorAll('#progressContainer div[style*="left:"]').length;
        // The chapter name shows on the key press and fades while the converted stream seeks: read it first
        key('PageDown'); ${PAGE.waitFor(`/Chapter/.test(${PAGE.feedback})`, 3000)}
        const msg = ${PAGE.feedback};
        ${PAGE.waitFor('!v.seeking && v.currentTime > 100')}
        const next = v.currentTime;
        key('PageUp');   // right at the chapter start: goes to the chapter before
        ${PAGE.waitFor('!v.seeking && v.currentTime < 50')}
        return { marks, next, msg, back: v.currentTime, title: navigator.mediaSession.metadata.title };`);
    assert.ok(r.marks >= 2, JSON.stringify(r));
    assert.ok(r.next >= 103 && r.next < 106 && /Chapter 02/.test(r.msg), JSON.stringify(r));
    assert.ok(r.back < 5, JSON.stringify(r));
    assert.match(r.title, /Sintel/);
});

test('second subtitle stays on screen at the top when the main subtitle changes', async () => {
    const srt = '1\n00:00:00,000 --> 02:00:00,000\nİkinci <i>satır</i>\n';
    const r = await withApp(media(CLIP), `
        const box = document.getElementById('secondSubtitle');
        const dt = new DataTransfer(); dt.items.add(new File([${JSON.stringify(srt)}], 'en.srt'));
        const fi = document.getElementById('sub2FileInput'); fi.files = dt.files; fi.dispatchEvent(new Event('change'));
        ${PAGE.waitFor("box.innerText.includes('satır')")}
        ${PAGE.uploadSub('1\n00:00:00,000 --> 02:00:00,000\nAna\n')}
        ${PAGE.waitFor("[...v.textTracks].some(t => t.mode === 'showing' && t.cues && t.cues.length)")}
        await W(600);
        const b = box.getBoundingClientRect(), vr = v.getBoundingClientRect();
        return { html: box.innerHTML, top: b.top - vr.top < vr.height * 0.2 };`);
    assert.deepStrictEqual(r, { html: 'İkinci <i>satır</i>', top: true });
});

test('second subtitle from an embedded track', async () => {
    const n = await withApp(media(CLIP), `
        document.getElementById('tabTools').click();
        document.querySelector('[data-act="sub2emb1"]').click();
        ${PAGE.waitFor("/İkinci altyazı/.test(" + PAGE.feedback + ")")}
        return ${PAGE.feedback};`);
    assert.match(n, /İkinci altyazı: .*\((\d{2,}) Diyalog\)/);
});

test('a subtitle turned off stays off when it is shifted (G/H)', async () => {
    const srt = '1\n00:00:00,000 --> 02:00:00,000\nKapali kalmali\n';
    const r = await withApp(media(CLIP), `
        ${PAGE.uploadSub(srt)} ${PAGE.waitFor("[...v.textTracks].some(t => t.mode === 'showing')")}
        document.getElementById('subOffBtn').click(); await W(300);
        document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyG', bubbles: true })); await W(1000);
        return [...v.textTracks].filter(t => t.mode === 'showing').length;`);
    assert.strictEqual(r, 0);
});

test('subtitle position "Üst" (U) moves the cues to the top and back', async () => {
    const srt = '1\n00:00:00,000 --> 02:00:00,000\nUstte\n';
    const r = await withApp(media(CLIP), `
        ${PAGE.uploadSub(srt)} ${PAGE.waitFor("[...v.textTracks].some(t => t.mode === 'showing' && t.cues && t.cues.length)")}
        const cue = () => [...v.textTracks].find(t => t.mode === 'showing').cues[0];
        const key = () => document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyU', bubbles: true }));
        key(); const top = cue().line; key(); return { top, back: cue().line };`);
    assert.deepStrictEqual(r, { top: 4, back: 'auto' });
});

test('mini player: P shrinks the window to the video ratio, Esc brings the old size back', async () => {
    const r = await withApp(media(CLIP), `
        const before = [innerWidth, innerHeight];
        document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyP', bubbles: true })); await W(800);
        const mini = { on: document.body.classList.contains('mini'), w: innerWidth, h: innerHeight,
            next: getComputedStyle(document.getElementById('nextEpBtn')).display, pip: getComputedStyle(document.getElementById('pipBtn')).display };
        document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', bubbles: true })); await W(800);
        return { before, mini, after: [innerWidth, innerHeight], off: !document.body.classList.contains('mini') };`);
    // CLIP is 1280x534; the window content is 480 wide (a few px off: display scaling, frameless window)
    assert.ok(r.mini.on && Math.abs(r.mini.w - 480) <= 4 && Math.abs(r.mini.h - 480 / (1280 / 534)) <= 3, JSON.stringify(r));
    assert.ok(r.mini.next === 'none' && r.mini.pip !== 'none', JSON.stringify(r));
    assert.ok(r.off && Math.abs(r.after[0] - r.before[0]) <= 1 && Math.abs(r.after[1] - r.before[1]) <= 1, JSON.stringify(r));
});

test('a chapter named "Opening" in the file gets the skip button', async () => {
    const meta = path.join(dir, 'chapters.txt'), f = path.join(dir, 'chaptered.mkv');
    fs.writeFileSync(meta, ';FFMETADATA1\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=5000\ntitle=Cold open\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=5000\nEND=20000\ntitle=Opening\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=20000\nEND=60000\ntitle=Part A\n');
    ffmpeg('-t', '60', '-i', media(CLIP), '-i', meta, '-map_metadata', '1', '-map_chapters', '1', '-map', '0:v', '-map', '0:a', '-c', 'copy', f);
    const r = await withApp(f, `
        v.currentTime = 7; const btn = document.getElementById('skipSegmentBtn');
        ${PAGE.waitFor("btn.style.display !== 'none'", 10000)}
        const label = btn.innerText; btn.click(); await W(800);
        return { label, t: v.currentTime };`);
    assert.match(r.label, /Opening'i Atla.*Bölüm/s);
    assert.ok(r.t >= 19.5 && r.t < 23, JSON.stringify(r));
});

test('holding ArrowRight fills the skip ring and skips; Ctrl+Arrow jumps chapters', async () => {
    const meta = path.join(dir, 'chapters-hold.txt'), f = path.join(dir, 'chaptered-hold.mkv');
    fs.writeFileSync(meta, ';FFMETADATA1\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=5000\ntitle=Cold open\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=5000\nEND=20000\ntitle=Opening\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=20000\nEND=60000\ntitle=Part A\n');
    ffmpeg('-t', '60', '-i', media(CLIP), '-i', meta, '-map_metadata', '1', '-map_chapters', '1', '-map', '0:v', '-map', '0:a', '-c', 'copy', f);
    const r = await withApp(f, `
        v.currentTime = 7; const btn = document.getElementById('skipSegmentBtn');
        ${PAGE.waitFor("btn.style.display !== 'none'", 10000)}
        const fg = btn.querySelector('.skip-ring-fg');
        const off = () => parseFloat(fg.style.strokeDashoffset || getComputedStyle(fg).strokeDashoffset);
        const full = off();
        // Partial hold fills, release drains back without skipping
        document.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowRight', bubbles: true }));
        await W(500);
        const mid = off();
        document.dispatchEvent(new KeyboardEvent('keyup', { code: 'ArrowRight', bubbles: true }));
        await W(400);
        const drained = off();
        const stillInOp = v.currentTime < 19;
        // Full hold triggers the skip
        document.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowRight', bubbles: true }));
        await W(1650);
        document.dispatchEvent(new KeyboardEvent('keyup', { code: 'ArrowRight', bubbles: true }));
        await W(300);
        const afterSkip = v.currentTime;
        // Ctrl+ArrowLeft goes back to Opening (5s), Ctrl+ArrowRight goes to Part A (20s)
        document.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowLeft', ctrlKey: true, bubbles: true }));
        await W(400);
        const afterCtrlLeft = v.currentTime;
        document.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowRight', ctrlKey: true, bubbles: true }));
        await W(400);
        const afterCtrlRight = v.currentTime;
        return { full, mid, drained, stillInOp, afterSkip, afterCtrlLeft, afterCtrlRight };`);
    assert.ok(r.mid < r.full * 0.85, 'ring should fill while held: ' + JSON.stringify(r));
    assert.ok(r.drained > r.full * 0.95 && r.stillInOp, 'ring should drain back on release: ' + JSON.stringify(r));
    assert.ok(r.afterSkip >= 19.5 && r.afterSkip < 24, 'full hold should skip opening: ' + JSON.stringify(r));
    assert.ok(r.afterCtrlLeft >= 4.5 && r.afterCtrlLeft < 10, 'Ctrl+Left should jump to previous chapter: ' + JSON.stringify(r));
    assert.ok(r.afterCtrlRight >= 19.5 && r.afterCtrlRight < 24, 'Ctrl+Right should jump to next chapter: ' + JSON.stringify(r));
});

test('speed and volume are kept for the next video and after a restart', async () => {
    const a = media(path.join(SERIES, 'EchoTest S01E01.mp4')), b = media(path.join(SERIES, 'EchoTest S01E02.mp4'));
    const first = await withApp(a, `
        document.querySelector('#speedTabContent [data-speed="1.5"]').click();
        const s = document.getElementById('volumeSlider'); s.value = 0.4; s.dispatchEvent(new Event('input'));
        window.electronAPI.openPath(${JSON.stringify(b)});
        ${PAGE.waitFor("/S01E02/.test(currentLocalVideoPath) && v.currentTime > 1", 20000)}
        await W(2000);   // let localStorage reach the disk
        return { rate: v.playbackRate, vol: +v.volume.toFixed(2) };`, 'keep-settings');
    const again = await withApp(a, `return { rate: v.playbackRate, vol: +v.volume.toFixed(2), slider: document.getElementById('volumeSlider').value,
        active: document.querySelector('#speedTabContent .menu-btn.active').dataset.speed };`, 'keep-settings');
    assert.deepStrictEqual(first, { rate: 1.5, vol: 0.4 });
    assert.deepStrictEqual(again, { rate: 1.5, vol: 0.4, slider: '0.4', active: '1.5' });
});

test('embedded audio and subtitle picked by hand are chosen again in the next file', async () => {
    // Two "episodes" with the same tracks: 07 (DTS eng + AAC tur), 03 (subtitles eng/ger/fre)
    const ep1 = path.join(dir, 'Seri - 01.mkv'), ep2 = path.join(dir, 'Seri - 02.mkv');
    for (const f of [ep1, ep2]) ffmpeg('-t', '40', '-i', media('07_ToS klip - iki ses DTS + AAC.mkv'), '-i', media(CLIP), '-map', '0:v', '-map', '0:a', '-map', '1:s', '-c', 'copy', f);
    process.env.ECHOPLAY_NO_AUTO_SUBS = '0';   // the subtitle choice is applied with the subtitle check on open
    try {
        await withApp(ep1, `
            document.querySelectorAll('#audioTracksList .menu-btn')[1].click(); await W(1500);
            [...document.querySelectorAll('#subtitleTracksList .menu-btn')].find(b => /Deutsch/.test(b.textContent)).click();
            ${PAGE.waitFor('parsedDialogues.length > 0')} await W(2000);   // let localStorage reach the disk
            return 0;`, 'tracks');
        const r = await withApp(ep2, `${PAGE.waitFor('parsedDialogues.length > 0 && activeAudioTrackIndex === 1', 15000)}
            return { audio: currentMediaTracks.audioTracks[activeAudioTrackIndex].language,
                sub: [...v.textTracks].filter(t => t.mode === 'showing').map(t => t.label)[0] };`, 'tracks');
        assert.deepStrictEqual(r, { audio: 'tur', sub: 'Deutsch' });
    } finally { delete process.env.ECHOPLAY_NO_AUTO_SUBS; }
});

test('skip length from the settings moves the arrow keys and the skip buttons', async () => {
    const r = await withApp(media(CLIP), `
        document.getElementById('tabTools').click(); document.querySelector('[data-act="skip30"]').click();
        v.pause(); v.currentTime = 10; await W(500);
        document.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowRight', bubbles: true })); await W(800);
        const after = v.currentTime;
        return { jumped: Math.round(after - 10), label: document.querySelector('#forwardBtn .skip-text').textContent };`);
    assert.deepStrictEqual(r, { jumped: 30, label: '30' });
});

test('a folder continues at the episode really watched, also from the start screen\'s folder list', async () => {
    const d = path.join(dir, 'Dizi Klasörü'); fs.mkdirSync(d);
    const eps = [1, 2, 3].map(n => path.join(d, `Dizi - 0${n}.mkv`));
    for (const e of eps) fs.copyFileSync(media('02_Sintel (2010) 720p.mkv'), e);
    const prof = profile('folder-continue');
    // Choose the folder like the picker does: real files with their paths
    const chooseFolder = async (app) => {
        await app.evaluate(`const fi = document.getElementById('folderInput'); fi.removeAttribute('webkitdirectory'); fi.multiple = true; true`);
        const doc = await app.send('DOM.getDocument', {});
        const q = await app.send('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: '#folderInput' });
        await app.send('DOM.setFileInputFiles', { nodeId: q.result.nodeId, files: eps });
        await app.evaluate(`document.getElementById('folderInput').dispatchEvent(new Event('change')); true`);
    };
    const seen = `const v = document.querySelector('video'); ${PAGE.waitFor('v.currentTime > 1 && currentLocalVideoPath')}`;
    let app = await helpers.launchApp(null, prof);
    try {
        await chooseFolder(app);
        // Episode 1 watched to 300 s, then episode 2 opened by mistake for a few seconds
        await app.evaluate(`${seen} v.currentTime = 300; await new Promise(r => setTimeout(r, 1500)); v.pause(); await new Promise(r => setTimeout(r, 500)); true`);
        await app.evaluate(`window.electronAPI.openPath(${JSON.stringify(eps[1])}); const v = document.querySelector('video');
            ${PAGE.waitFor(`currentLocalVideoPath === ${JSON.stringify(eps[1])} && v.currentTime > 3`)} v.pause(); await new Promise(r => setTimeout(r, 500)); true`);
    } finally { await app.close(); }
    app = await helpers.launchApp(null, prof);
    try {
        const list = await app.evaluate(`${PAGE.waitFor("document.querySelector('#historyList .folder')")}
            const f = document.querySelector('#historyList .folder'); ({ name: f.innerText, two: document.getElementById('historyList').classList.contains('two') })`);
        assert.match(list.name, /Dizi Klasörü/); assert.ok(list.two, JSON.stringify(list));
        const fromList = await app.evaluate(`document.querySelector('#historyList .folder').click(); ${seen} await new Promise(r => setTimeout(r, 1000)); ({ path: currentLocalVideoPath, t: v.currentTime })`);
        assert.ok(fromList.path === eps[0] && fromList.t > 295, JSON.stringify(fromList));
        await chooseFolder(app);
        const again = await app.evaluate(`const v = document.querySelector('video'); await new Promise(r => setTimeout(r, 4000)); ({ path: currentLocalVideoPath, t: v.currentTime })`);
        assert.ok(again.path === eps[0] && again.t > 295, JSON.stringify(again));
    } finally { await app.close(); }
});

test('a folder still continues at its episode after 16 other videos pushed it out of the recent list', async () => {
    const d = path.join(dir, 'Uzun Dizi'); fs.mkdirSync(d);
    const eps = [1, 2, 3].map(n => path.join(d, `Uzun Dizi - 0${n}.mkv`));
    for (const e of eps) fs.copyFileSync(media('02_Sintel (2010) 720p.mkv'), e);
    const prof = profile('folder-forgotten');
    let app = await helpers.launchApp(null, prof);
    try {
        // The folder chosen like the picker does (that remembers it), then episode 2 watched to 300 s
        await app.evaluate(`const fi = document.getElementById('folderInput'); fi.removeAttribute('webkitdirectory'); fi.multiple = true; true`);
        const doc = await app.send('DOM.getDocument', {});
        const q = await app.send('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: '#folderInput' });
        await app.send('DOM.setFileInputFiles', { nodeId: q.result.nodeId, files: eps });
        await app.evaluate(`document.getElementById('folderInput').dispatchEvent(new Event('change'));
            const v = document.querySelector('video'); ${PAGE.waitFor('v.currentTime > 1 && currentLocalVideoPath')}
            v.pause(); window.electronAPI.openPath(${JSON.stringify(eps[1])}); true`);
        await app.evaluate(`const v = document.querySelector('video'); ${PAGE.waitFor(`currentLocalVideoPath === ${JSON.stringify(eps[1])} && v.currentTime > 1`)}
            v.currentTime = 300; await new Promise(r => setTimeout(r, 1500)); v.pause(); await new Promise(r => setTimeout(r, 500)); true`);
    } finally { await app.close(); }
    // 16 other videos watched since: the 15-entry history no longer has this folder
    const stateFile = path.join(prof, 'watch-state.json');
    const st = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    assert.ok((st.folders || []).some(f => f.dir === d && f.last), JSON.stringify(st.folders));
    const others = Array.from({ length: 16 }, (_, i) => ({ key: `C:/Baska/Video ${i}.mkv`, path: `C:/Baska/Video ${i}.mkv`, title: `Video ${i}`, t: 500, dur: 1400, done: false, ts: Date.now() }));
    st.history = others.concat(st.history).slice(0, 15);
    fs.writeFileSync(stateFile, JSON.stringify(st));
    app = await helpers.launchApp(null, prof);
    try {
        const r = await app.evaluate(`${PAGE.waitFor("document.querySelector('#historyList .folder')")}
            document.querySelector('#historyList .folder').click();
            const v = document.querySelector('video'); ${PAGE.waitFor('v.currentTime > 1 && currentLocalVideoPath')}
            await new Promise(r => setTimeout(r, 1000)); ({ path: currentLocalVideoPath, t: v.currentTime })`);
        assert.ok(r.path === eps[1] && r.t > 295, JSON.stringify(r));
    } finally { await app.close(); }
});

test('headphone skip (next track / seek forward) presses the opening skip button at once', async () => {
    const meta = path.join(dir, 'chapters-ms.txt'), f = path.join(dir, 'chaptered-ms.mkv');
    fs.writeFileSync(meta, ';FFMETADATA1\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=5000\ntitle=Cold open\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=5000\nEND=20000\ntitle=Opening\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=20000\nEND=60000\ntitle=Part A\n');
    ffmpeg('-t', '60', '-i', media(CLIP), '-i', meta, '-map_metadata', '1', '-map_chapters', '1', '-map', '0:v', '-map', '0:a', '-c', 'copy', f);
    const app = await helpers.launchApp(f, profile('media-session-skip'));
    try {
        // The page can't fire Media Session actions itself: record the handlers it registers, then reload
        await app.send('Page.enable', {});
        await app.send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__ms = {};
            const set = navigator.mediaSession.setActionHandler.bind(navigator.mediaSession);
            navigator.mediaSession.setActionHandler = (a, fn) => { window.__ms[a] = fn; return set(a, fn); };` });
        await app.evaluate('location.reload(); true');
        await helpers.wait(2000);
        const r = await app.evaluate(`await (async () => { const W = ms => new Promise(r => setTimeout(r, ms));
            ${PAGE.waitFor('window.__ms && window.__ms.nexttrack')} ${PAGE.waitFor(PAGE.video)} const v = ${PAGE.video}; ${PAGE.waitFor('v.currentTime > 1')}
            const btn = document.getElementById('skipSegmentBtn'); let clicks = 0; btn.addEventListener('click', () => clicks++);
            const run = async (action) => {
                v.currentTime = 7; ${PAGE.waitFor("btn.style.display !== 'none'", 10000)}
                const c0 = clicks; window.__ms[action]({ action }); await W(600);
                return { pressed: clicks - c0, t: v.currentTime };
            };
            const next = await run('nexttrack'), fwd = await run('seekforward');
            // No button: seek forward is the plain 10 s jump again
            v.currentTime = 30; await W(500); window.__ms.seekforward({ action: 'seekforward' }); await W(600);
            return { next, fwd, plain: v.currentTime };
        })()`);
        for (const k of ['next', 'fwd']) assert.ok(r[k].pressed === 1 && r[k].t >= 19.5 && r[k].t < 24, k + ': ' + JSON.stringify(r));
        assert.ok(r.plain >= 39.5 && r.plain < 43, JSON.stringify(r));
    } finally { await app.close(); }
});

test('a preferred audio language does not undo the resume: the file continues where it was left', async () => {
    // Played directly (H.264 + AAC): the language switch moves it to the ffmpeg stream, which reloads the video
    const f = path.join(dir, 'two-audio.mp4');
    ffmpeg('-t', '200', '-i', media('01_Tears of Steel (2012) 720p.mov'), '-map', '0:v', '-map', '0:a', '-map', '0:a', '-c:v', 'copy', '-c:a', 'aac',
        '-metadata:s:a:0', 'language=eng', '-metadata:s:a:1', 'language=tur', f);
    const r = await withApp(f, `
        // Left at 100 s with the second audio track picked by hand (remembered as the series' language)
        v.currentTime = 100; await W(1500); v.pause(); await W(300);
        window.rememberTrack('audio', currentMediaTracks.audioTracks[1]);
        window.electronAPI.openPath(${JSON.stringify(media(CLIP))});
        ${PAGE.waitFor(`currentLocalVideoPath === ${JSON.stringify(media(CLIP))} && v.currentTime > 1`)}
        window.electronAPI.openPath(${JSON.stringify(f)});
        ${PAGE.waitFor(`currentLocalVideoPath === ${JSON.stringify(f)} && activeAudioTrackIndex === 1`)}
        await W(3000);
        return { t: v.currentTime, track: activeAudioTrackIndex, mse: v.src.startsWith('blob:') };`);
    assert.ok(r.t > 99 && r.t < 125 && r.track === 1 && r.mse, JSON.stringify(r));
});

test('ASS lift: bottom dialogue gets more margin, signs and top lines stay put', async () => {
    const ass = [
        '[Script Info]', 'PlayResY: 720', '',
        '[V4+ Styles]',
        'Format: Name, Fontname, Fontsize, Alignment, MarginL, MarginR, MarginV',
        'Style: Default,Arial,40,2,10,10,30',
        'Style: Top,Arial,40,8,10,10,30',
        '', '[Events]',
        'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
        'Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,alt satır, virgüllü',
        'Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,50,,kendi marjı olan',
        'Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,{\\an8}üste alınmış',
        'Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,{\\pos(100,200)}tabela',
        'Dialogue: 0,0:00:01.00,0:00:02.00,Top,,0,0,0,,üst stil'
    ].join('\n');
    const out = await withApp(media('08_ToS klip - ASS altyazi + gomulu font.mkv'),
        // URI-encoded: the page body is a template string that would eat the backslashes
        `return EchoAss.lift(decodeURIComponent('${encodeURIComponent(ass)}'), 40).split(String.fromCharCode(10)).filter(l => l.startsWith('Dialogue:'));`);
    assert.deepStrictEqual(out, [
        'Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,70,,alt satır, virgüllü',   // style margin 30 + 40
        'Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,90,,kendi marjı olan',     // own margin 50 + 40
        'Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,{\\an8}üste alınmış',
        'Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,{\\pos(100,200)}tabela',
        'Dialogue: 0,0:00:01.00,0:00:02.00,Top,,0,0,0,,üst stil'
    ]);
});

test('Picture & Audio tab applies brightness, rotation and 5-band EQ and persists them across restart', async () => {
    const prof = profile('av-tab-persist');
    const first = await helpers.withApp(media(CLIP), prof, `
        document.getElementById('tabAv').click();
        const b = document.querySelector('#avTabContent input[data-av="brightness"]');
        b.value = '125'; b.dispatchEvent(new Event('input', { bubbles: true }));
        document.querySelector('#avTabContent [data-act="rot"]').click();
        document.querySelector('#avTabContent [data-act="eqp:dialog"]').click();
        await W(2000);   // let localStorage reach the disk
        return { filter: v.style.filter, transform: v.style.transform, eqVal: document.querySelector('#avTabContent [data-av-val="eq3"]').textContent };`);
    assert.match(first.filter, /brightness\(125%\)/, JSON.stringify(first));
    assert.match(first.transform, /rotate\(90deg\)/, JSON.stringify(first));
    assert.strictEqual(first.eqVal, '+5 dB', JSON.stringify(first));
    const second = await helpers.withApp(media(CLIP), prof, `
        document.getElementById('tabAv').click();
        return { filter: v.style.filter, transform: v.style.transform, presetActive: document.querySelector('#avTabContent [data-act="eqp:dialog"]').classList.contains('active') };`);
    assert.match(second.filter, /brightness\(125%\)/, JSON.stringify(second));
    assert.match(second.transform, /rotate\(90deg\)/, JSON.stringify(second));
    assert.strictEqual(second.presetActive, true, JSON.stringify(second));
});
