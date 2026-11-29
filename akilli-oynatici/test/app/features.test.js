// Player features in the real app: subtitles (upload, embedded, ASS), Smart Sync with the audio
// delay, resume, next episode and the intro skip button.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const helpers = require('../helpers');
const { media, tmp, PAGE } = helpers;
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

test('intro skip button appears inside the opening and jumps past it', async () => {
    const r = await withApp(media(path.join(SERIES, 'EchoTest S01E02.mp4')), `
        v.currentTime = 40;
        const btn = document.getElementById('skipSegmentBtn');
        ${PAGE.waitFor("btn.style.display === 'block'", 40000)}
        const label = btn.innerText;
        btn.click();
        await W(1000);
        return { label, t: v.currentTime };`);
    assert.match(r.label, /Opening/);
    assert.ok(r.t > 60 && r.t < 75, JSON.stringify(r));   // E02: 30 s cold open, then the 35 s opening
});
