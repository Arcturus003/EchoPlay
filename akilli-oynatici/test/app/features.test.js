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
const withApp = (file, body, name = 'p' + Date.now(), saved) => helpers.withApp(file, profile(name), body, saved);

test('a fresh renderer profile restores backed-up zoom and volume', async () => {
    const fresh = profile('restore-prefs');
    fs.mkdirSync(fresh);
    fs.writeFileSync(path.join(fresh, 'watch-state.json'), JSON.stringify({
        prefs: { 'echoplay:settings': JSON.stringify({ zoom: 'fill', volume: 0.35 }) }
    }));
    const app = await helpers.launchApp(null, fresh);
    try {
        let actual;
        for (let i = 0; i < 20; i++) {
            actual = await app.evaluate(`({ zoom: document.querySelector('video').style.objectFit,
                volume: document.querySelector('video').volume,
                saved: localStorage.getItem('echoplay:settings'), restored: localStorage.getItem('echoplay:prefsRestored') })`).catch(() => null);
            if (actual?.zoom === 'cover' && actual.volume === 0.35) return;
            await helpers.wait(250);
        }
        assert.fail(`Backed-up zoom and volume did not reach the player. ${JSON.stringify(actual)}`);
    } finally { await app.close(); }
});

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
        const r = await withApp(f, `${PAGE.pickSubLang} ${PAGE.waitFor('parsedDialogues.length > 0', 15000)} return { lines: parsedDialogues.length, first: parsedDialogues[0] && parsedDialogues[0].text };`);
        assert.ok(r.lines > 5, JSON.stringify(r));
    } finally { delete process.env.ECHOPLAY_NO_AUTO_SUBS; }
});

test('on open, the embedded subtitle in the interface language is turned on; a Turkish one is not preferred in German', async () => {
    const f = path.join(dir, 'three-langs.mkv'), srt = media('02_Sintel (2010) 720p.tr.srt');
    ffmpeg('-t', '30', '-i', media('02_Sintel (2010) 720p.mkv'), '-i', srt, '-i', srt, '-i', srt, '-map', '0:v', '-map', '0:a', '-map', '1:s', '-map', '2:s', '-map', '3:s',
        '-c:v', 'copy', '-c:a', 'copy', '-c:s', 'srt', '-metadata:s:s:0', 'language=eng', '-metadata:s:s:1', 'language=ger', '-metadata:s:s:2', 'language=tur', f);
    process.env.ECHOPLAY_NO_AUTO_SUBS = '0';   // this test is about the search on open
    try {
        // The language is chosen before the file opens: that is when the player looks for a subtitle
        const r = await withApp(media(CLIP), `document.getElementById('langBtn').click(); document.querySelector('[data-lang="de"]').click();
            window.electronAPI.openPath(${JSON.stringify(f)});
            ${PAGE.waitFor("/three-langs/.test(currentLocalVideoPath) && parsedDialogues.length > 0", 15000)} await W(300);
            return { lang: I18n.lang, active: [...document.querySelectorAll('#subtitleTracksList .menu-btn')].findIndex(b => b.classList.contains('active')),
                german: [...document.querySelectorAll('#subtitleTracksList .menu-btn')].findIndex(b => /\(GER\)/.test(b.textContent)) };`);
        assert.strictEqual(r.lang, 'de');
        assert.ok(r.german >= 0 && r.active === r.german, JSON.stringify(r));
    } finally { delete process.env.ECHOPLAY_NO_AUTO_SUBS; }
});

test('Space is left to a focused dialog button, Ctrl shortcuts to the browser; a long message stays readable; warnings reach player.log', async () => {
    const r = await withApp(media(CLIP), `
        const press = (el, code, ctrlKey) => { const e = new KeyboardEvent('keydown', { code, ctrlKey, bubbles: true, cancelable: true }); el.dispatchEvent(e);
            el.dispatchEvent(new KeyboardEvent('keyup', { code, ctrlKey, bubbles: true })); return e.defaultPrevented; };
        const out = { ctrl: ['KeyF', 'KeyP', 'KeyG', 'KeyO'].map(c => press(document.body, c, true)) };
        document.getElementById('resetAllBtn').click(); await W(300);
        const paused = v.paused;
        out.space = press(document.querySelector('dialog[open] button'), 'Space'); out.samePlay = v.paused === paused;
        document.querySelector('dialog[open]').close('');
        showFeedback('Bu ASS altyazının hızı videoya uymuyor, değiştirmedim.', 300);
        await W(1500);
        const fb = [...document.querySelectorAll('.tap-feedback')].pop();
        out.message = fb ? [getComputedStyle(fb).opacity, fb.getAttribute('role')] : null;
        console.warn('ECHO-TEST-WARNING'); await W(500);
        return out;`, 'keys');
    assert.deepStrictEqual(r, { ctrl: [false, false, false, false], space: false, samePlay: true, message: ['1', 'status'] });
    assert.match(fs.readFileSync(path.join(profile('keys'), 'logs', 'player.log'), 'utf8'), /WARN.*ECHO-TEST-WARNING/);
});

test('reopening a file keeps the subtitle shift and frame-rate fix', async () => {
    const f = path.join(dir, 'tr-shift.mkv');
    ffmpeg('-t', '90', '-i', media('02_Sintel (2010) 720p.mkv'), '-i', media('02_Sintel (2010) 720p.tr.srt'), '-map', '0:v', '-map', '0:a', '-map', '1:s',
        '-c:v', 'copy', '-c:a', 'copy', '-c:s', 'srt', '-metadata:s:s:0', 'language=tur', f);
    process.env.ECHOPLAY_NO_AUTO_SUBS = '0';   // the embedded Turkish track loads by itself on open
    try {
        const first = await withApp(f, `${PAGE.pickSubLang} ${PAGE.waitFor('parsedDialogues.length > 0', 15000)}
            const key = (code) => document.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true }));
            stretchSubtitle(25 / 23.976);   // what smart sync does on a frame-rate mismatch
            key('KeyG'); key('KeyG'); key('KeyG');   // 1.5 s earlier
            v.pause(); await W(500);
            return { offset: subtitleSyncOffset, start: parsedDialogues[0].startTime };`, 'shift');
        const again = await withApp(f, `${PAGE.pickSubLang} ${PAGE.waitFor('parsedDialogues.length > 0 && subtitleSyncOffset !== 0', 15000)}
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

test('a subtitle loaded while an embedded one is still being extracted stays', async () => {
    const r = await withApp(media(CLIP), `
        const late = window.selectEmbeddedSubtitle(currentMediaTracks.subtitleTracks[0], null);
        ${PAGE.uploadSub('1\n00:00:01,000 --> 00:00:09,000\nMINE\n')}
        await late; await W(500);
        return parsedDialogues.map(c => c.text);`);
    assert.deepStrictEqual(r, ['MINE']);
});

test('second subtitle: an embedded track still being extracted does not replace a file loaded meanwhile', async () => {
    const r = await withApp(media(CLIP), `
        document.getElementById('subTabContent').style.display = 'block';
        const b = document.createElement('button'); b.dataset.act = 'sub2emb0';
        document.getElementById('subTabContent').appendChild(b); b.click();
        const dt = new DataTransfer(); dt.items.add(new File(['1\\n00:00:00,000 --> 00:01:00,000\\nMINE 2\\n'], 'a.srt'));
        const fi = document.getElementById('sub2FileInput'); fi.files = dt.files; fi.dispatchEvent(new Event('change'));
        await W(2500);
        return document.getElementById('secondSubtitle').textContent;`);
    assert.strictEqual(r, 'MINE 2');
});

test('second subtitle from an ASS file', async () => {
    const ass = '[Script Info]\nPlayResY: 288\n[Events]\nFormat: Layer, Start, End, Style, Text\nDialogue: 0,0:00:00.00,1:00:00.00,Default,{\\i1}Merhaba, ASS\n';
    const r = await withApp(media(CLIP), `
        const dt = new DataTransfer(); dt.items.add(new File([${JSON.stringify(ass)}], 'a.ass'));
        const fi = document.getElementById('sub2FileInput'); fi.files = dt.files; fi.dispatchEvent(new Event('change'));
        const box = document.getElementById('secondSubtitle');
        ${PAGE.waitFor('box.textContent', 5000)}
        return box.textContent;`);
    assert.strictEqual(r, 'Merhaba, ASS');
});

test('turning the volume down with the slider also ends the boost past 100%', async () => {
    const r = await withApp(media(CLIP), `
        const key = (code) => document.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true }));
        v.muted = false; v.volume = 1;
        for (let i = 0; i < 5; i++) key('ArrowUp');
        const up = volumeBoost, s = document.getElementById('volumeSlider');
        s.value = 0.3; s.dispatchEvent(new Event('input'));
        const down = volumeBoost;
        key('ArrowDown');
        return { up, down, volume: +v.volume.toFixed(2) };`);
    assert.deepStrictEqual(r, { up: 1.5, down: 1, volume: 0.25 });
});

test('an HLS stream that cannot be decoded ends with a message, not in endless retries', async () => {
    const d = path.join(dir, 'mpeg2'); fs.mkdirSync(d);
    ffmpeg('-f', 'lavfi', '-i', 'testsrc=s=352x288:r=25:d=8', '-c:v', 'mpeg2video', '-f', 'hls', '-hls_time', '4', path.join(d, 'm.m3u8'));
    const server = await helpers.serve(d, { cors: true });
    const app = await helpers.launchApp(null, profile('hls-mpeg2'));
    try {
        const r = await app.evaluate(`await (async () => {
            ${PAGE.waitFor("document.readyState === 'complete'")}
            const seen = [];
            new MutationObserver(ms => ms.forEach(m => m.addedNodes.forEach(n => n.className === 'tap-feedback' && seen.push(n.innerText))))
                .observe(document.getElementById('videoWrapper'), { childList: true });
            loadMediaSource(${JSON.stringify(server.url + '/m.m3u8')}, '', true);
            ${PAGE.waitFor("seen.some(s => s.includes('desteklenmiyor'))", 15000)}
            return seen.filter(s => s.includes('desteklenmiyor')).length; })()`);
        assert.strictEqual(r, 1);
    } finally { await app.close(); server.close(); }
});

test('a stream rebuilt while paused stays paused, one that was playing goes on', async () => {
    const r = await withApp(media(CLIP), `
        v.pause(); await W(300); const t = v.currentTime;
        rebuildPipeline(t); await W(3000);
        const paused = v.paused && Math.abs(v.currentTime - t) < 0.5;
        await v.play(); await W(500);
        rebuildPipeline(v.currentTime); await W(3000);
        return { paused, playing: !v.paused };`);
    assert.deepStrictEqual(r, { paused: true, playing: true });
});

test('sleep timer running out during the next-episode countdown cancels the next episode', async () => {
    const r = await withApp(media(path.join(SERIES, 'EchoTest S01E01.mp4')), `
        const title = () => document.getElementById('videoTitle').textContent, t0 = title();
        let fire;
        const real = window.setTimeout;
        window.setTimeout = (f, ms, ...a) => ms === 15 * 60000 ? (fire = f, 1) : real(f, ms, ...a);
        const b = document.createElement('button'); b.dataset.act = 'sleep15';
        document.getElementById('toolsTabContent').appendChild(b); b.click();
        v.currentTime = v.duration - 0.7;
        ${PAGE.waitFor("document.querySelector('.end-fill')", 12000)}
        const counting = !!document.querySelector('.end-fill');
        fire(); await W(6500);
        return { counting, same: title() === t0 };`);
    assert.deepStrictEqual(r, { counting: true, same: true });
});

test('Smart Sync: a shift made by hand meanwhile wins; an ASS subtitle at another speed is reported, not called in sync', async () => {
    const film = '01_Tears of Steel (2012) 720p';
    const S = globalThis.SubtitleEngine;
    const ts = (t) => new Date(Math.round(t * 100) * 10).toISOString().slice(12, 22);
    const cues = S.parseVttCues(S.srtToVtt(fs.readFileSync(media(film + '.en.srt'), 'utf8')));
    const ass = '[Script Info]\nPlayResY: 288\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, Alignment, MarginV\nStyle: Default,Arial,16,2,10\n[Events]\nFormat: Layer, Start, End, Style, Text\n'
        + cues.map(c => `Dialogue: 0,${ts(c.startTime * 23.976 / 25)},${ts(c.endTime * 23.976 / 25)},Default,${c.text.replace(/\n/g, ' ')}`).join('\n');
    const r = await withApp(media(film + '.mov'), `
        ${PAGE.uploadSub(fs.readFileSync(media(film + '.en.KAYMIS+3sn.srt'), 'utf8'))} ${PAGE.waitFor('parsedDialogues.length > 0')}
        const run = fastForwardSync(); adjustSubtitleSync(-0.5); await run;
        const byHand = subtitleSyncOffset;
        await W(300);
        await EchoAss.load(${JSON.stringify(ass)}, 'x.ass');
        await fastForwardSync();
        return { byHand, ass: subtitleSyncOffset, msg: ${PAGE.feedback} };`);
    assert.strictEqual(r.byHand, -0.5);
    assert.strictEqual(r.ass, 0);
    assert.match(r.msg, /ASS/);
});

test('ASS subtitle is drawn by libass over the picture', async () => {
    const r = await withApp(media('08_ToS klip - ASS altyazi + gomulu font.mkv'), `
        await window.selectEmbeddedSubtitle(currentMediaTracks.subtitleTracks[0], null);
        // libass draws on the picture itself: same width as the player, the film's height, centred (letterbox).
        // JASSUB sizes its canvas a moment after adding it: wait for that, not just for the canvas.
        const covers = () => {
            const cv = document.querySelector('.JASSUB canvas');
            if (!cv) return false;
            const c = cv.getBoundingClientRect(), vr = v.getBoundingClientRect(), picH = vr.width * v.videoHeight / v.videoWidth;
            return Math.abs(c.width - vr.width) < 2 && Math.abs(c.height - picH) < 3 && Math.abs(c.top - (vr.top + (vr.height - picH) / 2)) < 3;
        };
        await Promise.race([(async () => { while (!covers()) await W(100); })(), W(5000)]);
        return { active: EchoAss.active, lines: parsedDialogues.length, covers: covers() };`);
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
    assert.ok(Math.abs(r.first.moved - 2) <= 0.5 && /kilitlendi/i.test(r.first.msg), JSON.stringify(r.first));
    assert.strictEqual(r.delay, -2);
    assert.ok(Math.abs(r.second.moved) < 0.5 && /zaten sese uygun/i.test(r.second.msg), JSON.stringify(r.second));
});

test('failed reset keeps local settings and a failed save retries after the file is unlocked', async () => {
    const root = profile('locked-state'), blocked = path.join(root, 'watch-state.json');
    const app = await helpers.launchApp(media(CLIP), root);
    try {
        await app.evaluate(`${PAGE.waitFor(PAGE.video + '.currentTime > 1')} document.querySelector('video').pause();`);
        await helpers.wait(300);
        fs.rmSync(blocked, { force: true });
        fs.mkdirSync(blocked);
        const kept = await app.evaluate(`await (async () => {
            localStorage.setItem('reset-test', 'kept');
            document.getElementById('resetAllBtn').click();
            ${PAGE.waitFor("document.querySelector('dialog.echo-confirm[open]')")}
            document.querySelector('dialog.echo-confirm [value=ok]').click();
            ${PAGE.waitFor("document.querySelector('.tap-feedback') && !document.querySelector('dialog[open]')", 3000)}
            await new Promise(r => setTimeout(r, 500));
            const v = document.querySelector('video');
            v.currentTime = 53;
            v.dispatchEvent(new Event('pause'));
            return localStorage.getItem('reset-test');
        })()`);
        assert.strictEqual(kept, 'kept');
        await helpers.wait(500);
        fs.rmdirSync(blocked);
        await helpers.wait(3000);
        const saved = JSON.parse(fs.readFileSync(path.join(root, 'watch-state.json'), 'utf8'));
        assert.ok(Object.values(saved.positions).some(t => Math.abs(t - 53) < 1));
    } finally { await app.close(); }
});

test('resume: reopening a file continues where it was paused', async () => {
    await withApp(media(CLIP), `v.currentTime = 100; ${PAGE.waitFor('!v.seeking')} v.pause(); await W(300);`, 'resume');
    const r = await withApp(media(CLIP), `await W(1500); const t = v.currentTime; v.currentTime = 30; ${PAGE.waitFor('!v.seeking')} v.pause(); await W(500); return { t, msg: ${PAGE.feedback} };`, 'resume');
    assert.ok(r.t > 99 && r.t < 110, JSON.stringify(r));
    const state = JSON.parse(fs.readFileSync(path.join(profile('resume'), 'watch-state.json')));
    assert.ok(Math.abs(state.positions[media(CLIP)] - 30) < 2);
});

test('next episode starts by itself when an episode ends', async () => {
    const first = path.join(dir, 'AutoNext S01E01.mp4');
    const next = path.join(dir, 'AutoNext S01E02.mp4');
    // A short clip ends naturally without a seek across a long file to reach the countdown.
    ffmpeg('-f', 'lavfi', '-i', 'color=c=black:s=160x90:r=24',
        '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo',
        '-t', '4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', first);
    fs.copyFileSync(first, next);

    const r = await withApp(first, `
        let ended = v.ended;
        v.addEventListener('ended', () => { ended = true; }, { once: true });
        const nextPlaying = () => currentLocalVideoPath === ${JSON.stringify(next)} && !v.paused && v.currentTime > 0;
        ${PAGE.waitFor('nextPlaying()', 20000)}
        return { ended, nextPlaying: nextPlaying(), title: document.getElementById('videoTitle').textContent,
            time: v.currentTime, ready: v.readyState, error: v.error?.code };`);
    assert.ok(r.ended && r.nextPlaying, JSON.stringify(r));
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
        // the list is redrawn after the folder is read again
        ${PAGE.waitFor("document.querySelector('#playlistItems .playlist-item.current') === document.querySelectorAll('#playlistItems .playlist-item')[2]", 5000)}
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

test('Anime4K keeps presenting frames and reuses its device after cancelling preparation', async () => {
    const result = await withApp(media('01_Tears of Steel (2012) 720p.mov'), `
        if (!navigator.gpu) return null;
        document.getElementById('tabAv').click();
        await W(600);
        let last, gap = 0;
        function tick(t) {
            if (last) gap = Math.max(gap, t - last);
            last = t;
            handle = v.requestVideoFrameCallback(tick);
        }
        let handle = v.requestVideoFrameCallback(tick);
        await W(200);
        const select = mode => document.querySelector('#avTabContent [data-act="up:' + mode + '"]').click();
        const warmFrames = new Set();
        const submit = GPUQueue.prototype.submit;
        GPUQueue.prototype.submit = function (...args) {
            if (VideoEnhancer.anime4kPreparing) warmFrames.add(last);
            return submit.apply(this, args);
        };
        let devices = 0;
        const request = GPUAdapter.prototype.requestDevice;
        GPUAdapter.prototype.requestDevice = function (...args) {
            devices++;
            return request.apply(this, args);
        };
        select('anime4k');
        await W(500);
        const preparing = VideoEnhancer.anime4kPreparing;
        select('standard');
        await W(500);
        const cancelled = !VideoEnhancer.active;
        select('anime4k');
        ${PAGE.waitFor('VideoEnhancer.anime4kActive')}
        await W(1000);
        v.cancelVideoFrameCallback(handle);
        const c = document.querySelector('.enhance-canvas');
        const direct = VideoEnhancer.anime4kActive && c && !!c.getContext('webgpu') && getComputedStyle(c).visibility === 'visible';
        const widths = new Set();
        let stayedVisible = direct;
        let queued = 0, resumed = false;
        if (direct) {
            const wrapper = v.parentElement, width = wrapper.clientWidth;
            for (const offset of [80, 160, 0]) {
                wrapper.style.width = (width - offset) + 'px';
                await W(200);
                widths.add(c.width);
                stayedVisible &&= VideoEnhancer.anime4kActive && getComputedStyle(c).visibility === 'visible';
            }
            wrapper.style.removeProperty('width');
            const enqueue = GPUQueue.prototype.submit, finish = GPUQueue.prototype.onSubmittedWorkDone;
            let release;
            const held = new Promise(resolve => { release = resolve; });
            GPUQueue.prototype.submit = function (...args) { queued++; return enqueue.apply(this, args); };
            GPUQueue.prototype.onSubmittedWorkDone = function () { return finish.call(this).then(() => held); };
            await W(500);
            const beforeRelease = queued;
            GPUQueue.prototype.onSubmittedWorkDone = finish;
            release();
            await W(350);
            resumed = queued > beforeRelease && getComputedStyle(c).visibility === 'visible';
            queued = beforeRelease;
        }
        select('standard');
        return { preparing, cancelled, devices, direct, gap, warmFrames: warmFrames.size,
            stayedVisible, widths: widths.size, queued, resumed, stopped: !VideoEnhancer.active }; `);
    if (result) {
        assert.ok(result.preparing && result.cancelled && result.devices === 1, JSON.stringify(result));
        assert.ok(result.warmFrames >= 15, 'GPU warm-up must span video frames: ' + JSON.stringify(result));
        assert.ok(result.direct && result.stopped && result.gap > 0 && result.gap < 200, JSON.stringify(result));
        assert.ok(result.stayedVisible && result.widths === 3, JSON.stringify(result));
        assert.ok(result.queued > 0 && result.queued <= 2 && result.resumed, JSON.stringify(result));
    }
});

// The bare video showed for seconds while Anime4K prepared: colours and sharpness went away and came back
test('the other filters stay on screen while Anime4K prepares', async () => {
    const r = await withApp(media('01_Tears of Steel (2012) 720p.mov'), `
        if (!navigator.gpu) return null;
        document.getElementById('tabAv').click();
        await W(600);
        const act = a => document.querySelector('#avTabContent [data-act="' + a + '"]').click();
        const shown = () => [...document.querySelectorAll('.enhance-canvas')].filter(c => getComputedStyle(c).visibility === 'visible').length;
        act('look:vivid');
        await W(500);
        act('up:anime4k');
        let min = 9;
        const t0 = Date.now();
        while (!VideoEnhancer.anime4kActive && Date.now() - t0 < 20000) { min = Math.min(min, shown()); await W(20); }
        await W(300);
        return { active: VideoEnhancer.anime4kActive, min, after: document.querySelectorAll('.enhance-canvas').length }; `);
    if (r) assert.deepStrictEqual(r, { active: true, min: 1, after: 1 });
});

test('picture enhancement keeps the picture the right way up', async () => {
    // Red top half, blue bottom half
    const f = path.join(dir, 'updown.mp4');
    ffmpeg('-f', 'lavfi', '-i', 'color=red:s=320x120', '-f', 'lavfi', '-i', 'color=blue:s=320x120', '-filter_complex', '[0][1]vstack', '-t', '10', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', f);
    const r = await withApp(f, `
        document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyE', bubbles: true }));
        await W(1500);
        const c = VideoEnhancer.currentFrame(), x = document.createElement('canvas').getContext('2d');
        x.canvas.width = c.width; x.canvas.height = c.height; x.drawImage(c, 0, 0);
        const px = (fy) => [...x.getImageData(c.width >> 1, Math.round(c.height * fy), 1, 1).data.slice(0, 3)];
        // the picture sits letterboxed in the middle: sample a quarter into it from each side
        const box = c.height / 2 - c.width * 240 / 320 / 2;
        return { top: px((box + c.width * 240 / 320 * 0.25) / c.height), bottom: px((box + c.width * 240 / 320 * 0.75) / c.height) };`);
    assert.ok(r.top[0] > 200 && r.top[2] < 60 && r.bottom[2] > 200 && r.bottom[0] < 60, JSON.stringify(r));
});

test('deep colours smooth banding and denoise lowers noise, edges kept', async () => {
    // Top: a ramp in steps of 2 luma levels every 16 px (real banding, under the deband threshold). Bottom: dark | light halves with grain, hard edge at x=320
    const f = path.join(dir, 'fx.mp4');
    ffmpeg('-f', 'lavfi', '-i', "color=gray:s=640x180,format=yuv420p,geq=lum='60+2*floor(X/16)':cb=128:cr=128",
        '-f', 'lavfi', '-i', 'color=0x303030:s=320x180', '-f', 'lavfi', '-i', 'color=0xa0a0a0:s=320x180',
        '-filter_complex', '[1][2]hstack,noise=alls=15:allf=t[n];[0][n]vstack', '-t', '6', '-r', '24', '-c:v', 'libx264', '-qp', '0', '-pix_fmt', 'yuv420p', f);
    const r = await withApp(f, `
        ${PAGE.waitFor('v.readyState >= 2 && v.currentTime > 0.5')} v.pause(); v.currentTime = 1; await W(800);
        const src = (() => { const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight; const x = c.getContext('2d'); x.drawImage(v, 0, 0); return x.getImageData(0, 0, c.width, c.height); })();
        const out = () => { const cv = VideoEnhancer.currentFrame(), x = document.createElement('canvas').getContext('2d');
            x.canvas.width = cv.width; x.canvas.height = cv.height; x.drawImage(cv, 0, 0);
            const s = Math.min(cv.width / v.videoWidth, cv.height / v.videoHeight), d = x.getImageData(0, 0, cv.width, cv.height);
            const x0 = (cv.width - v.videoWidth * s) / 2, y0 = (cv.height - v.videoHeight * s) / 2;
            return (vx, vy) => d.data[(Math.round(y0 + (vy + 0.5) * s - 0.5) * d.width + Math.round(x0 + (vx + 0.5) * s - 0.5)) * 4 + 1]; };
        const at = (img) => (x, y) => img.data[(y * img.width + x) * 4 + 1];
        // ramp, each column averaged over 25 rows so the dither cancels: RMS distance from the straight line (steps far, smooth close)
        const rms = (g) => { const a = []; for (let x = 40; x < 600; x++) { let t = 0; for (let y = 40; y < 140; y += 4) t += g(x, y); a.push(t / 25); }
            const n = a.length, mx = (n - 1) / 2, my = a.reduce((s, q) => s + q, 0) / n; let sxy = 0, sxx = 0;
            a.forEach((q, i) => { sxy += (i - mx) * (q - my); sxx += (i - mx) ** 2; }); const b = sxy / sxx;
            return Math.sqrt(a.reduce((s, q, i) => s + (q - (my + b * (i - mx))) ** 2, 0) / n); };
        const region = (g, x1, x2) => { const a = []; for (let y = 220; y < 330; y += 2) for (let x = x1; x < x2; x += 2) a.push(g(x, y));
            const m = a.reduce((s, q) => s + q, 0) / a.length; return { m, sd: Math.sqrt(a.reduce((s, q) => s + (q - m) ** 2, 0) / a.length) }; };
        const stats = (g) => ({ ramp: rms(g), dark: region(g, 80, 240), light: region(g, 400, 560), edge: region(g, 326, 340).m - region(g, 300, 314).m });
        const before = stats(at(src));
        VideoEnhancer.configure(v, { deband: true }); await W(150); const deband = stats(out());
        VideoEnhancer.configure(v, { denoise: 2 }); await W(150); const denoise = stats(out());
        return { before, deband, denoise };`);
    const j = JSON.stringify(r);
    assert.ok(r.before.ramp > 0.4, j);   // the clip really is banded
    assert.ok(r.deband.ramp < r.before.ramp * 0.6, 'deband smooths the steps ' + j);
    assert.ok(Math.abs(r.deband.dark.m - r.before.dark.m) < 3, 'deband keeps the brightness ' + j);
    assert.ok(r.denoise.dark.sd < r.before.dark.sd * 0.7 && r.denoise.light.sd < r.before.light.sd * 0.7, 'denoise lowers grain ' + j);
    assert.ok(r.denoise.edge > r.before.edge * 0.9, 'denoise keeps the hard edge ' + j);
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

// After a tap the browser also sends a mouse move, and on a phone no mouseleave follows
test('seek bar preview closes after a tap and still follows the mouse', async () => {
    const r = await withApp(media('02_Sintel (2010) 720p.mkv'), `
        const bar = document.getElementById('progressContainer'), live = bar.querySelector('video'), box = live.parentElement;
        ${PAGE.waitFor('live.readyState >= 2')}
        const b = bar.getBoundingClientRect(), at = { bubbles: true, clientX: b.left + b.width / 2, clientY: b.top + b.height / 2 };
        const finger = new Touch({ identifier: 1, target: bar, clientX: at.clientX, clientY: at.clientY });
        bar.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, touches: [finger] }));
        const held = box.style.display;
        bar.dispatchEvent(new TouchEvent('touchend', { bubbles: true, touches: [] }));
        bar.dispatchEvent(new MouseEvent('mousemove', at));
        const tapped = box.style.display;
        bar.dispatchEvent(new PointerEvent('pointermove', { ...at, pointerType: 'mouse' }));
        return { held, tapped, hovered: box.style.display }; `);
    assert.deepStrictEqual(r, { held: 'block', tapped: 'none', hovered: 'block' });
});

test('subtitle preview stays above tabs and scales with its frame', async () => {
    const result = await withApp(media(CLIP), `
        document.getElementById('settingsMenu').classList.add('show');
        document.getElementById('tabSub').click();
        const stage = document.querySelector('.sub-stage'), sample = stage.querySelector('.sub-sample');
        const rect = el => el.getBoundingClientRect();
        const ratio = () => parseFloat(getComputedStyle(sample).fontSize) / rect(stage).height;
        const above = rect(stage).height > 0 && rect(stage).bottom <= rect(document.querySelector('.menu-tabs')).top;
        const initial = ratio();
        stage.style.height = '80px';
        const slider = document.querySelector('[data-sub="subSize"]');
        slider.value = 200;
        slider.dispatchEvent(new Event('input', { bubbles: true }));
        const scaled = Math.abs(ratio() - 2 * initial) < .001;
        document.querySelector('[data-act="postop"]').click();
        const top = rect(sample).top < rect(stage).top + rect(stage).height * .1;
        document.getElementById('tabSpeed').click();
        return { above, scaled, top, hidden: !stage.offsetHeight };`);
    assert.deepStrictEqual(result, { above: true, scaled: true, top: true, hidden: true });
});

test('second subtitle from an embedded track', async () => {
    const n = await withApp(media(CLIP), `
        document.getElementById('tabSub').click();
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
        { const s = document.getElementById('speedSlider'); s.value = 25; s.dispatchEvent(new Event('input')); }
        const s = document.getElementById('volumeSlider'); s.value = 0.4; s.dispatchEvent(new Event('input'));
        window.electronAPI.openPath(${JSON.stringify(b)});
        ${PAGE.waitFor("/S01E02/.test(currentLocalVideoPath) && v.currentTime > 1", 20000)}
        return { rate: v.playbackRate, vol: +v.volume.toFixed(2) };`, 'keep-settings', '"speed":1.5');
    const again = await withApp(a, `return { rate: v.playbackRate, vol: +v.volume.toFixed(2), slider: document.getElementById('volumeSlider').value,
        active: document.getElementById('speedValue').textContent };`, 'keep-settings');
    assert.deepStrictEqual(first, { rate: 1.5, vol: 0.4 });
    assert.deepStrictEqual(again, { rate: 1.5, vol: 0.4, slider: '0.4', active: '1.5x' });
});

test('embedded audio and subtitle picked by hand are chosen again in the next file', async () => {
    // Two "episodes" with the same tracks: 07 (DTS eng + AAC tur), 03 (subtitles eng/ger/fre)
    const ep1 = path.join(dir, 'Seri - 01.mkv'), ep2 = path.join(dir, 'Seri - 02.mkv');
    for (const f of [ep1, ep2]) ffmpeg('-t', '40', '-i', media('07_ToS klip - iki ses DTS + AAC.mkv'), '-i', media(CLIP), '-map', '0:v', '-map', '0:a', '-map', '1:s', '-c', 'copy', f);
    process.env.ECHOPLAY_NO_AUTO_SUBS = '0';   // the subtitle choice is applied with the subtitle check on open
    try {
        await withApp(ep1, `${PAGE.pickSubLang}
            document.querySelectorAll('#audioTracksList .menu-btn')[1].click(); await W(1500);
            [...document.querySelectorAll('#subtitleTracksList .menu-btn')].find(b => /Deutsch/.test(b.textContent)).click();
            ${PAGE.waitFor('parsedDialogues.length > 0')}
            return 0;`, 'tracks', '"subtitleTrack":');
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
            v.pause();
            // The path changes before the probe ends, while episode 1 still plays: wait for episode 2's own load
            window.__ep2 = new Promise(r => v.addEventListener('loadedmetadata', r, { once: true }));
            window.electronAPI.openPath(${JSON.stringify(eps[1])}); true`);
        await app.evaluate(`const v = document.querySelector('video'); await window.__ep2;
            ${PAGE.waitFor(`currentLocalVideoPath === ${JSON.stringify(eps[1])} && v.currentTime > 1`)}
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
        // A reloaded page doesn't reopen the startup file (main.js, first load only): open it again
        const r = await app.evaluate(`await (async () => { const W = ms => new Promise(r => setTimeout(r, ms));
            ${PAGE.waitFor('window.__ms && window.__ms.nexttrack')} window.electronAPI.openPath(${JSON.stringify(f)});
            ${PAGE.waitFor(`currentLocalVideoPath === ${JSON.stringify(f)}`)} ${PAGE.waitFor(PAGE.video)} const v = ${PAGE.video}; ${PAGE.waitFor('v.currentTime > 1')}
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

test('Picture & Audio tab applies brightness, rotation and the 10-band EQ and persists them across restart', async () => {
    const prof = profile('av-tab-persist');
    const first = await helpers.withApp(media(CLIP), prof, `
        document.getElementById('tabTools').click();
        if (document.querySelector('#toolsTabContent [data-act="night"]')) throw Error('Night mode still in Tools');
        document.getElementById('tabAv').click();
        document.querySelector('#sec-eq [data-act="night"]').click();
        const b = document.querySelector('#avTabContent input[data-av="brightness"]');
        b.value = '125'; b.dispatchEvent(new Event('input', { bubbles: true }));
        document.querySelector('#avTabContent [data-act="rot"]').click();
        document.querySelector('#avTabContent [data-act="eqp:dialog"]').click();
        return { filter: v.style.filter, transform: v.style.transform, eqVal: document.querySelector('#avTabContent [data-av-val="eq5"]').textContent };`, '"eqPreset":"dialog"');
    assert.match(first.filter, /brightness\(125%\)/, JSON.stringify(first));
    assert.match(first.transform, /rotate\(90deg\)/, JSON.stringify(first));
    assert.strictEqual(first.eqVal, '+4', JSON.stringify(first));   // Diyalog lifts 1 kHz by 4 dB
    const second = await helpers.withApp(media(CLIP), prof, `
        document.getElementById('tabAv').click();
        const night = () => document.querySelector('#sec-eq [data-act="night"]');
        if (!night().classList.contains('active')) throw Error('Night mode was not restored');
        night().click();
        if (night().classList.contains('active')) throw Error('Night mode stayed on');
        return { filter: v.style.filter, transform: v.style.transform, presetActive: document.querySelector('#avTabContent [data-act="eqp:dialog"]').classList.contains('active') };`);
    assert.match(second.filter, /brightness\(125%\)/, JSON.stringify(second));
    assert.match(second.transform, /rotate\(90deg\)/, JSON.stringify(second));
    assert.strictEqual(second.presetActive, true, JSON.stringify(second));
});

test('new player settings: Space hold 2x, skip X, video filters with look previews, Anime4K, 10-band sound modes, subtitle font; kept across restart', async () => {
    const meta = path.join(dir, 'chapters-new.txt'), f = path.join(dir, 'chaptered-new.mkv');
    fs.writeFileSync(meta, ';FFMETADATA1\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=5000\ntitle=Cold open\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=5000\nEND=20000\ntitle=Opening\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=20000\nEND=60000\ntitle=Part A\n');
    ffmpeg('-t', '60', '-i', media(CLIP), '-i', meta, '-map_metadata', '1', '-map_chapters', '1', '-map', '0:v', '-map', '0:a', '-c', 'copy', f);
    const prof = profile('new-settings');
    const first = await helpers.withApp(f, prof, `
        const out = {};
        const space = (t) => document.dispatchEvent(new KeyboardEvent(t, { code: 'Space', bubbles: true }));
        const badge = () => !document.querySelector('.hold-badge').hidden;

        // Skip button X: hides the Opening button for this segment, Enter no longer skips it
        v.currentTime = 7; const btn = document.getElementById('skipSegmentBtn');
        ${PAGE.waitFor("btn.style.display !== 'none'", 10000)}
        btn.querySelector('.skip-close').click(); await W(1200);
        const tBefore = v.currentTime;
        document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Enter', bubbles: true })); await W(300);
        out.skip = { hidden: btn.style.display === 'none', notSkipped: v.currentTime < 19 && v.currentTime >= tBefore - 0.5 };

        // Space held: 2x with a badge, released: the speed before; a paused video plays and pauses again
        if (v.paused) await v.play();
        space('keydown'); await W(600);
        out.hold = { rate: v.playbackRate, badge: badge() };
        space('keyup'); await W(300);
        out.release = { rate: v.playbackRate, badge: badge(), paused: v.paused };
        v.pause(); await W(200);
        space('keydown'); await W(600);
        out.pausedHold = { rate: v.playbackRate, paused: v.paused };
        space('keyup'); await W(300);
        out.pausedRelease = { rate: v.playbackRate, paused: v.paused };
        await v.play();

        // Picture & Audio tab: one preview per colour look, drawn from the current frame
        document.getElementById('tabAv').click(); await W(300);
        const thumbs = [...document.querySelectorAll('#avTabContent .look-thumb canvas')];
        const px = (c) => [...c.getContext('2d').getImageData(c.width >> 1, c.height >> 1, 1, 1).data.slice(0, 3)];
        out.thumbs = { count: thumbs.length, noirGrey: (([r, g, b]) => Math.max(r, g, b) - Math.min(r, g, b) <= 2)(px(thumbs[thumbs.length - 1])) };

        const act = (a) => document.querySelector('#avTabContent [data-act="' + a + '"]').click();
        for (const a of ['look:noir', 'deband', 'dn:high', 'enhlow']) { act(a); await W(200); }
        await W(800);
        const frame = () => { const cv = VideoEnhancer.currentFrame(), x = document.createElement('canvas').getContext('2d'); x.canvas.width = cv.width; x.canvas.height = cv.height; x.drawImage(cv, 0, 0);
            const d = x.getImageData(0, 0, cv.width, cv.height).data; let lit = 0, colour = 0;
            for (let i = 0; i < d.length; i += 4 * 101) { if (d[i] + d[i + 1] + d[i + 2] > 60) lit++; if (Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]) > 6) colour++; }
            return { lit, colour }; };
        out.filters = { active: VideoEnhancer.active, ...frame(), msg: ${PAGE.feedback} };

        // Anime4K needs WebGPU; without it the setting falls back to standard and says why
        act('up:anime4k');
        await VideoEnhancer.ready();
        const beforeAI = v.getVideoPlaybackQuality();
        await W(3500);
        const afterAI = v.getVideoPlaybackQuality();
        out.aiFrames = afterAI.totalVideoFrames - afterAI.droppedVideoFrames
            - (beforeAI.totalVideoFrames - beforeAI.droppedVideoFrames);
        out.a4k = { gpu: !!navigator.gpu, active: VideoEnhancer.anime4kActive, upscale: JSON.parse(localStorage.getItem('echoplay:settings')).upscale, ...frame(), msg: ${PAGE.feedback} };

        // Sound modes and the 10-band EQ
        act('eqp:action'); await W(200);
        // what the filters really do at each band centre, overlap between bands included
        const want = JSON.parse(localStorage.getItem('echoplay:settings')).eq;
        const heard = SpeechSyncEngine.eqResponse(SpeechSyncEngine.EQ_FREQS);
        out.eqErr = Math.max(...heard.map((db, i) => Math.abs(db - want[i])));
        out.eq = { bands: document.querySelectorAll('#avTabContent .eq-grid input').length, engine: SpeechSyncEngine.EQ_FREQS.length,
            gains: JSON.parse(localStorage.getItem('echoplay:settings')).eq.join(','), shown: document.querySelector('#avTabContent [data-av-val="eq0"]').textContent };
        const s9 = document.querySelector('#avTabContent input[data-av="eq9"]'); s9.value = '-6'; s9.dispatchEvent(new Event('input', { bubbles: true }));
        out.eq.custom = JSON.parse(localStorage.getItem('echoplay:settings')).eqPreset;
        act('eqp:dialog'); await W(200);

        // Subtitle font
        document.getElementById('tabSub').click(); await W(200);
        document.querySelector('#subTabContent [data-act="font:verdana"]').click(); await W(200);
        out.font = [...document.querySelectorAll('style')].some(s => /::cue[^}]*Verdana/.test(s.textContent));
        return out;`, '"subFont":"verdana"');

    assert.deepStrictEqual(first.skip, { hidden: true, notSkipped: true }, JSON.stringify(first.skip));
    assert.deepStrictEqual(first.hold, { rate: 2, badge: true });
    assert.deepStrictEqual(first.release, { rate: 1, badge: false, paused: false });
    assert.deepStrictEqual(first.pausedHold, { rate: 2, paused: false });
    assert.deepStrictEqual(first.pausedRelease, { rate: 1, paused: true });
    assert.deepStrictEqual(first.thumbs, { count: 4, noirGrey: true });
    assert.ok(first.filters.active && first.filters.lit > 50 && first.filters.colour === 0 && !first.filters.msg, 'filters: ' + JSON.stringify(first.filters));
    if (first.a4k.gpu) assert.ok(first.a4k.active && first.a4k.upscale === 'anime4k' && first.a4k.lit > 50 && first.aiFrames >= 36,
        'Anime4K: ' + JSON.stringify({ ...first.a4k, frames: first.aiFrames }));
    else assert.strictEqual(first.a4k.upscale, 'standard', 'no WebGPU: falls back');
    assert.ok(first.eqErr < 0.1, 'EQ response off by ' + first.eqErr + ' dB');
    assert.deepStrictEqual(first.eq, { bands: 10, engine: 10, gains: '5,4,2,0,-1,0,2,3,3,2', shown: '+5', custom: 'custom' });
    assert.strictEqual(first.font, true);

    // After a restart every choice is back and the filter pipeline runs again on its own
    const second = await helpers.withApp(f, prof, `
        await W(1500);
        const s = JSON.parse(localStorage.getItem('echoplay:settings'));
        document.getElementById('tabAv').click(); await W(300);
        const on = (a) => document.querySelector('#avTabContent [data-act="' + a + '"]').classList.contains('active');
        return { look: s.look, deband: s.deband, denoise: s.denoise, enhance: s.enhance, eqPreset: s.eqPreset, subFont: s.subFont,
            active: VideoEnhancer.active, tiles: on('look:noir') && on('dn:high') && on('deband') && on('eqp:dialog'),
            font: [...document.querySelectorAll('style')].some(st => /::cue[^}]*Verdana/.test(st.textContent)) };`);
    assert.deepStrictEqual(second, { look: 'noir', deband: true, denoise: 'high', enhance: 'low', eqPreset: 'dialog', subFont: 'verdana', active: true, tiles: true, font: true }, JSON.stringify(second));
});

test('echoplay:// from the extension: an HLS stream without .m3u8 plays, with the embed\'s Referer', async () => {
    const hlsDir = media('09_HLS coklu kalite');
    const referers = [];
    let afterLocal;
    const server = require('node:http').createServer((req, res) => {
        if (req.url === '/check') {
            afterLocal = req.headers.referer || '';
            res.writeHead(200, { 'Access-Control-Allow-Origin': '*' });
            return res.end('ok');
        }
        referers.push(req.headers.referer || '');
        // A host that checks Referer, like protected anime CDNs
        if (req.headers.referer !== 'https://player.example/') { res.writeHead(403); return res.end(); }
        const name = req.url.startsWith('/stream') ? 'master.m3u8' : decodeURIComponent(req.url.slice(1).split('?')[0]);
        const p = path.join(hlsDir, name);
        if (!p.startsWith(hlsDir) || !fs.existsSync(p)) { res.writeHead(404); return res.end(); }
        res.writeHead(200, { 'Content-Type': name.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp2t', 'Access-Control-Allow-Origin': '*' });
        fs.createReadStream(p).pipe(res);
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    // Unrelated loopback requests must not inherit the stream site's address.
    let otherReferer;
    const other = require('node:http').createServer((req, res) => { otherReferer = req.headers.referer; res.writeHead(200, { 'Access-Control-Allow-Origin': '*' }); res.end('x'); });
    await new Promise(r => other.listen(0, 'localhost', r));
    try {
        const stream = `http://127.0.0.1:${server.address().port}/stream?id=7`;
        const proto = 'echoplay://open?' + new URLSearchParams({ url: stream, type: 'hls', title: 'EchoTest 3. Bölüm', referer: 'https://player.example' });
        const r = await withApp(proto, `
            ${PAGE.waitFor('v.currentTime > 1', 20000)}
            await fetch('http://localhost:${other.address().port}/seg.ts');
            const out = { t: v.currentTime, hls: !!window.hlsInstance, title: document.getElementById('videoTitle').textContent };
            document.getElementById('nextEpBtn').click(); await W(1500);   // the next address is unknown: the video must stay
            const result = { ...out, next: ${PAGE.feedback}, still: !!window.hlsInstance && v.readyState > 0 };
            window.electronAPI.openPath(${JSON.stringify(media(CLIP))});
            ${PAGE.waitFor('!window.hlsInstance && currentLocalVideoPath')}
            await fetch('http://127.0.0.1:${server.address().port}/check');
            return result;`);
        assert.ok(r.t > 1 && r.hls, JSON.stringify(r));
        assert.match(r.title, /EchoTest/);
        assert.deepStrictEqual([r.next, r.still], ['Sonraki bölüm bulunamadı', true]);
        assert.notStrictEqual(otherReferer, 'https://player.example/');
        assert.strictEqual(afterLocal, '');
        assert.ok(referers.length && referers.every(x => x === 'https://player.example/'), JSON.stringify([...new Set(referers)]));
    } finally { server.close(); other.close(); }
});

test('forgetting one episode keeps the other and the folder opens without its old sample', async () => {
    const root = profile('forget-one'), folder = path.dirname(media(path.join(SERIES, 'EchoTest S01E01.mp4')));
    const a = path.join(folder, 'removed.mp4'), b = path.join(folder, 'EchoTest S01E02.mp4');
    fs.mkdirSync(root);
    const state = path.join(root, 'watch-state.json');
    fs.writeFileSync(state, JSON.stringify({
        folders: [{ dir: folder, sample: a, last: { key: a, t: 90, title: 'removed' } }],
        history: [a, b].map(key => ({ key, path: key, title: key, t: 90, dur: 500 })),
        positions: { [a]: 90, [b]: 90 }, subs: { [a]: {}, [b]: { offset: 1 } }
    }));
    const app = await helpers.launchApp(null, root);
    try {
        const count = await app.evaluate(`${PAGE.waitFor("document.querySelector('.resume-remove')")}
            document.querySelector('.resume-remove').click();
            ${PAGE.waitFor("document.querySelector('.folder .count')")}
            document.querySelector('.folder').innerText`);
        assert.match(count, /1\s*\/\s*\d+/);
        const saved = JSON.parse(fs.readFileSync(state));
        assert.deepStrictEqual(saved.positions, { [b]: 90 });
        assert.deepStrictEqual(saved.subs, { [b]: { offset: 1 } });
        assert.deepStrictEqual(saved.history.map(h => h.key), [b]);
        await app.evaluate(`document.querySelector('.folder-reset').click();
            document.querySelector('dialog [value=""]').click();
            ${PAGE.waitFor("!document.querySelector('dialog')")}
            true`);
        assert.deepStrictEqual(JSON.parse(fs.readFileSync(state)).positions, { [b]: 90 });
        await app.evaluate(`document.querySelector('.folder-reset').click();
            document.querySelector('dialog [value="ok"]').click();
            ${PAGE.waitFor("!document.querySelector('.resume-remove')")}
            true`);
        const reset = JSON.parse(fs.readFileSync(state));
        assert.deepStrictEqual(reset.positions, {});
        assert.deepStrictEqual(reset.subs, {});
        assert.strictEqual(reset.folders.length, 1);
    } finally { await app.close(); }
});

test('the audio delay of one file is not built into the stream of the next', async () => {
    const r = await withApp(media(CLIP), `
        for (let i = 0; i < 5; i++) document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyK', key: 'k', bubbles: true }));
        await W(1500);
        const before = window.echoAudioDelay, asked = [], real = MediaStreamAdapter.loadTransmux;
        MediaStreamAdapter.loadTransmux = (el, o) => real(el, { ...o, getUrl: async (...a) => { const u = await o.getUrl(...a); asked.push(new URL(u).searchParams.get('delay')); return u; } });
        window.electronAPI.openPath(currentLocalVideoPath);
        ${PAGE.waitFor('asked.length > 0')}
        return { before, asked: asked[0] };`);
    assert.deepStrictEqual(r, { before: 0.5, asked: '0' });
});

test('an arrow key on the start screen does not block seeking in the video opened next', async () => {
    const app = await helpers.launchApp(null, profile('arrow'));
    try {
        const moved = await app.evaluate(`await (async () => {
            const press = () => document.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowRight', key: 'ArrowRight', bubbles: true }));
            ${PAGE.waitFor("document.readyState === 'complete'")}
            press();
            window.electronAPI.openPath(${JSON.stringify(media(CLIP))});
            ${PAGE.waitFor('video.currentTime > 1')}
            const t = video.currentTime;
            press();
            ${PAGE.waitFor('video.currentTime > t + 8', 5000)}
            return video.currentTime - t; })()`);
        assert.ok(moved > 8, 'moved ' + moved);
    } finally { await app.close(); }
});

test('shortcuts work after a slider was dragged; Down while muted keeps the volume', async () => {
    const r = await withApp(media(CLIP), `
        const slider = document.getElementById('volumeSlider');
        v.volume = 0.3; slider.focus();
        slider.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
        const focused = document.activeElement === slider;
        document.getElementById('muteBtn').click();
        document.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowDown', key: 'ArrowDown', bubbles: true }));
        document.getElementById('muteBtn').click();
        return { focused, muted: v.muted, volume: v.volume, time: [59, 3599, 5000].map(formatTime) };`);
    assert.deepStrictEqual(r, { focused: false, muted: false, volume: 0.3, time: ['0:59', '59:59', '1:23:20'] });
});
