// The web version (web-build/, as deployed): videos from other sites with and without CORS,
// HLS, and the phone layout. Runs in a bare Electron window standing in for a browser.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { APP, media, tmp, ffmpeg, serve, wait, launchPage, PAGE } = require('../helpers');

const WEB = path.join(APP, 'web-build');
let dir, site, noCors, withCors, hls;

before(async () => {
    assert.ok(fs.existsSync(path.join(WEB, 'index.html')), 'missing web-build: run npm run build:web');
    dir = tmp('web');
    const vids = path.join(dir, 'videos');
    fs.mkdirSync(vids);
    ffmpeg('-t', '30', '-i', media('01_Tears of Steel (2012) 720p.mov'), '-c', 'copy', '-movflags', '+faststart', path.join(vids, 'clip.mp4'));
    // Positions are only saved for videos of a minute or more
    ffmpeg('-t', '90', '-i', media('01_Tears of Steel (2012) 720p.mov'), '-vf', 'scale=-2:240', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-movflags', '+faststart', path.join(vids, 'long.mp4'));
    site = await serve(WEB);
    noCors = await serve(vids);                       // like most video hosts
    withCors = await serve(vids, { cors: true });
    hls = await serve(media('09_HLS coklu kalite'), { cors: true });
});
after(() => { for (const s of [site, noCors, withCors, hls]) s && s.close(); fs.rmSync(dir, { recursive: true, force: true }); });

async function onPage(query, body, size = [1280, 720]) {
    const page = await launchPage(`${site.url}/?${query}`, path.join(dir, 'p' + Date.now()), ...size);
    try {
        return await page.evaluate(`await (async () => { const W = ms => new Promise(r => setTimeout(r, ms));
            ${PAGE.waitFor(PAGE.video)}
            const v = ${PAGE.video};
            ${body} })()`);
    } finally { await page.close(); }
}

test('video from a site without CORS still plays; sound features say they are unavailable', async () => {
    const r = await onPage(`video=${encodeURIComponent(noCors.url + '/clip.mp4')}`, `
        ${PAGE.waitFor('v.currentTime > 1 || v.error')}
        return { t: v.currentTime, err: v.error && v.error.code, audioEngine: SpeechSyncEngine.init(v) };`);
    assert.ok(r.t > 1 && !r.err, JSON.stringify(r));
    assert.strictEqual(r.audioEngine, false);   // Web Audio would silence this video
});

test('video from a site with CORS plays with the sound features available', async () => {
    const r = await onPage(`video=${encodeURIComponent(withCors.url + '/clip.mp4')}`, `
        ${PAGE.waitFor('v.currentTime > 1 || v.error')}
        return { t: v.currentTime, cors: v.crossOrigin, audioEngine: SpeechSyncEngine.init(v) };`);
    assert.deepStrictEqual([r.t > 1, r.cors, r.audioEngine], [true, 'anonymous', true], JSON.stringify(r));
});

test('HLS stream plays and lists its qualities; a plain video after it hides the tab', async () => {
    const r = await onPage(`video=${encodeURIComponent(hls.url + '/master.m3u8')}`, `
        ${PAGE.waitFor('v.currentTime > 1 || v.error')}
        const tab = document.getElementById('tabQuality');
        const q = () => [...document.querySelectorAll('#qualityList .menu-btn')].map(b => b.textContent);
        const canDownload = () => getComputedStyle(document.getElementById('downloadBtn')).display !== 'none';
        const hlsState = { t: v.currentTime, shown: !tab.hidden, q: q(), download: canDownload() };
        const blob = await (await fetch('${withCors.url}/clip.mp4')).blob();
        const e = new Event('drop', { bubbles: true, cancelable: true });
        Object.defineProperty(e, 'dataTransfer', { value: { files: [new File([blob], 'clip.mp4', { type: 'video/mp4' })], items: [] } });
        document.body.dispatchEvent(e);
        await W(300);
        return { ...hlsState, after: { shown: !tab.hidden, q: q(), download: canDownload() } };`);
    assert.ok(r.t > 1, JSON.stringify(r));
    assert.ok(r.shown, JSON.stringify(r));
    assert.strictEqual(r.q[0], 'Otomatik');   // the stream starts pinned to the best level, so auto names no level
    assert.deepStrictEqual(r.q.slice(1), ['720p', '480p', '360p']);
    assert.strictEqual(r.download, false, 'the address of a stream is only its playlist');
    assert.deepStrictEqual(r.after, { shown: false, q: [], download: true });
});

test('phone width: settings open as a bottom sheet inside the screen, desktop-only buttons hidden', async () => {
    const r = await onPage(`video=${encodeURIComponent(withCors.url + '/clip.mp4')}`, `
        document.getElementById('settingsBtn').click();
        await W(500);
        const m = document.getElementById('settingsMenu'), b = m.getBoundingClientRect();
        return { width: innerWidth, position: getComputedStyle(m).position, left: b.left, right: b.right, bottom: b.bottom, height: innerHeight,
            rewind: getComputedStyle(document.getElementById('rewindBtn')).display, scrollX: document.documentElement.scrollWidth > innerWidth };`, [375, 740]);
    assert.ok(r.width <= 600, `window too wide for the phone layout: ${r.width}`);
    assert.strictEqual(r.position, 'fixed');
    assert.ok(r.left >= 0 && r.right <= r.width && r.bottom <= r.height, JSON.stringify(r));
    assert.strictEqual(r.rewind, 'none');
    assert.strictEqual(r.scrollX, false, 'page scrolls sideways');
});

// The Android app runs this page with its own electronAPI (js/android-bridge.js): stand in for the part the player reads
test('phone app: a tap shows or hides the controls without pausing, the seek bar jumps once on release, back leaves fullscreen first', async () => {
    // A real page first (the helper waits for one); the script added below runs from the next page on
    const page = await launchPage(`${site.url}/`, path.join(dir, 'phone' + Date.now()), 872, 392);
    try {
        await page.send('Page.enable');   // without it the script below never runs
        await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `window.electronAPI = { platform: 'android', getPathForFile: () => '', setImmersive: (on) => { window.__imm = on; } };` });
        await page.send('Page.navigate', { url: `${site.url}/` });
        const r = await page.evaluate(`await (async () => { const W = ms => new Promise(r => setTimeout(r, ms));
            ${PAGE.waitFor(`document.readyState === 'complete' && window.electronAPI && ${PAGE.video}`)}
            const v = ${PAGE.video};
            // From the start screen, as on the phone: that is what goes fullscreen
            const blob = await (await fetch('${withCors.url}/long.mp4')).blob();
            const drop = new Event('drop', { bubbles: true, cancelable: true });
            Object.defineProperty(drop, 'dataTransfer', { value: { files: [new File([blob], 'long.mp4', { type: 'video/mp4' })], items: [] } });
            document.body.dispatchEvent(drop);
            ${PAGE.waitFor('v.currentTime > 1 || v.error')}
            const w = document.getElementById('videoWrapper');
            const touch = (type, el, x, y) => { const t = new Touch({ identifier: 1, target: el, clientX: x, clientY: y });
                el.dispatchEvent(new TouchEvent(type, { touches: type === 'touchend' ? [] : [t], changedTouches: [t], bubbles: true, cancelable: true })); };
            const tap = async () => { touch('touchstart', v, 300, 150); touch('touchend', v, 300, 150); await W(450); };
            const out = { phone: document.documentElement.classList.contains('phone'), immersiveOnOpen: window.__imm };
            w.classList.add('idle');
            await tap(); out.tapShows = !w.classList.contains('idle');
            await tap(); out.tapHides = w.classList.contains('idle'); out.stillPlaying = !v.paused;
            resetIdleTimer(); await W(400);
            const b = document.getElementById('progressContainer').getBoundingClientRect();
            out.bar = { left: b.left, width: b.width, y: b.top + b.height / 2 }; out.before = v.currentTime;
            return out; })()`);
        // Real touches: the seek bar captures the pointer, which made-up events don't have
        const at = (f) => [{ x: r.bar.left + r.bar.width * f, y: r.bar.y }];
        const touch = (type, touchPoints) => page.send('Input.dispatchTouchEvent', { type, touchPoints });
        await touch('touchStart', at(0.2)); await touch('touchMove', at(0.5)); await touch('touchMove', at(0.7));
        await wait(600);
        r.stillWhileHeld = Math.abs(await page.evaluate(`${PAGE.video}.currentTime`) - r.before) < 0.5;
        await touch('touchEnd', []);
        await wait(800);
        Object.assign(r, await page.evaluate(`(() => { const v = ${PAGE.video}, out = {};
            out.seekedTo = v.currentTime / v.duration;
            out.back = echoBack(); out.immersiveAfterBack = window.__imm;
            out.splashAfterBack = getComputedStyle(document.getElementById('splashScreen')).display;
            return out; })()`));
        assert.strictEqual(r.phone, true);
        assert.strictEqual(r.immersiveOnOpen, true, 'opening a video goes fullscreen');
        assert.ok(r.tapShows && r.tapHides && r.stillPlaying, JSON.stringify(r));
        assert.ok(r.stillWhileHeld, 'the video seeked while the finger was still on the bar');
        assert.ok(Math.abs(r.seekedTo - 0.7) < 0.05, `seeked to ${r.seekedTo}`);
        assert.strictEqual(r.back, true);
        assert.strictEqual(r.immersiveAfterBack, false, 'back leaves fullscreen');
        assert.strictEqual(r.splashAfterBack, 'none', 'the first back stays in the player');
    } finally { await page.close(); }
});

test('folder as a playlist: starts at the first video in name order, next button and the end move on', async () => {
    const names = ['bolum 10.mp4', 'notlar.txt', 'bolum 2.mp4', 'bolum 1.mp4'];
    const r = await onPage('', `
        const files = await Promise.all(${JSON.stringify(names)}.map(async n =>
            new File([n.endsWith('.mp4') ? await (await fetch('${withCors.url}/clip.mp4')).blob() : 'x'], n, { type: n.endsWith('.mp4') ? 'video/mp4' : 'text/plain' })));
        const title = () => document.getElementById('videoTitle').textContent;
        const want = (n) => detectVideoMetadata(n).displayTitle;
        const dt = new DataTransfer(); files.forEach(f => dt.items.add(f));
        const fi = document.getElementById('folderInput'); fi.files = dt.files; fi.dispatchEvent(new Event('change'));
        ${PAGE.waitFor('v.currentTime > 0.5')}
        const first = title() === want('bolum 1.mp4');
        // The playlist panel lists the folder; clicking an item plays it
        document.getElementById('playlistBtn').click();
        const items = () => [...document.querySelectorAll('#playlistItems .playlist-item')].map(b => b.querySelector('.name').textContent + (b.classList.contains('current') ? '*' : ''));
        const panel = { shown: getComputedStyle(document.getElementById('playlistContainer')).display !== 'none', items: items(), count: document.getElementById('playlistCount').textContent };
        document.querySelectorAll('#playlistItems .playlist-item')[2].click();
        ${PAGE.waitFor("title() === want('bolum 10.mp4') && v.currentTime > 0.5")}
        panel.picked = title() === want('bolum 10.mp4');
        document.querySelectorAll('#playlistItems .playlist-item')[0].click();
        ${PAGE.waitFor("title() === want('bolum 1.mp4') && v.currentTime > 0.5")}
        document.getElementById('nextEpBtn').click();
        ${PAGE.waitFor("title() === want('bolum 2.mp4') && v.currentTime > 0.5")}
        const second = title() === want('bolum 2.mp4');
        v.currentTime = v.duration - 1;   // ends, then the next one starts by itself after 5 s
        ${PAGE.waitFor("title() === want('bolum 10.mp4')", 12000)}
        const third = title() === want('bolum 10.mp4');
        document.getElementById('nextEpBtn').click();
        await W(300);
        return { first, second, third, last: ${PAGE.feedback}, panel };`);
    assert.deepStrictEqual(r.panel, { shown: true, items: ['bolum 1*', 'bolum 2', 'bolum 10'], count: '1 / 3', picked: true });
    assert.deepStrictEqual({ ...r, panel: undefined }, { first: true, second: true, third: true, last: 'Son videodasın', panel: undefined });
});

test('next episode by address: E09 goes to E10; an address without a number stays', async () => {
    const at = async (name) => {
        const page = await launchPage(`${site.url}/?video=${encodeURIComponent(withCors.url + '/' + name)}&tabTitle=${encodeURIComponent('Show S01E09')}`, path.join(dir, 'n' + Date.now()));
        try {
            await page.evaluate(`document.getElementById('nextEpBtn').click()`);
            await wait(2500);
            return await page.evaluate(`new URL(location.href).searchParams.get('video').split('/').pop()`);
        } finally { await page.close(); }
    };
    assert.strictEqual(await at('Show.S01E09.mp4'), 'Show.S01E10.mp4');
    assert.strictEqual(await at('clip.mp4'), 'clip.mp4');
});

test('choosing the folder again continues at the episode and second left off', async () => {
    const r = await onPage('', `
        const blob = await (await fetch('${withCors.url}/long.mp4')).blob();
        const pick = () => { const dt = new DataTransfer(); ['Dizi 1.mp4', 'Dizi 2.mp4', 'Dizi 3.mp4'].forEach(n => dt.items.add(new File([blob], n, { type: 'video/mp4', lastModified: 123 })));
            const fi = document.getElementById('folderInput'); fi.files = dt.files; fi.dispatchEvent(new Event('change')); };
        const title = () => document.getElementById('videoTitle').textContent;
        pick(); ${PAGE.waitFor('v.currentTime > 0.5')}
        document.getElementById('nextEpBtn').click(); ${PAGE.waitFor("/2/.test(title()) && v.currentTime > 0.5")}
        v.currentTime = 40; await W(1500); v.pause(); await W(500);
        pick(); ${PAGE.waitFor("v.currentTime > 30", 10000)}
        return { title: title(), t: Math.round(v.currentTime), list: document.getElementById('playlistCount').textContent };`);
    assert.ok(/2/.test(r.title) && r.t >= 39 && r.t < 50 && r.list === '2 / 3', JSON.stringify(r));
});

test('dropping a folder plays it as a playlist, subfolders and other files left out', async () => {
    const r = await onPage('', `
        const blob = await (await fetch('${withCors.url}/clip.mp4')).blob();
        const file = (n) => ({ isFile: true, isDirectory: false, file: (ok) => ok(new File([blob], n, { type: 'video/mp4' })) });
        // readEntries hands out batches until an empty one, like the real API
        const batches = [[file('b 10.mp4'), { isFile: false, isDirectory: true }], [file('b 2.mp4'), { isFile: true, file: (ok) => ok(new File(['x'], 'a.txt')) }], []];
        const dir = { isDirectory: true, createReader: () => ({ readEntries: (ok) => ok(batches.shift()) }) };
        const e = new Event('drop', { bubbles: true, cancelable: true });
        Object.defineProperty(e, 'dataTransfer', { value: { files: [], items: [{ webkitGetAsEntry: () => dir }] } });
        document.body.dispatchEvent(e);
        const title = () => document.getElementById('videoTitle').textContent;
        const want = (n) => detectVideoMetadata(n).displayTitle;
        ${PAGE.waitFor("title() === want('b 2.mp4') && v.currentTime > 0.5")}
        const first = title() === want('b 2.mp4');
        document.getElementById('nextEpBtn').click();
        ${PAGE.waitFor("title() === want('b 10.mp4') && v.currentTime > 0.5")}
        const second = title() === want('b 10.mp4');
        document.getElementById('nextEpBtn').click();
        await W(300);
        return { first, second, last: ${PAGE.feedback} };`);
    assert.deepStrictEqual(r, { first: true, second: true, last: 'Son videodasın' });
});

test('different files with the same display title have independent positions', async () => {
    const t = await onPage('', `
        const blob = await (await fetch('${withCors.url}/long.mp4')).blob();
        const open = name => loadUserVideo(new File([blob], name, { type: 'video/mp4', lastModified: 123 }));
        open('Film (1990).mp4');
        ${PAGE.waitFor('v.currentTime > 0.5')}
        v.currentTime = 40; ${PAGE.waitFor('!v.seeking')} v.pause(); await W(300);
        const started = new Promise(r => v.addEventListener('loadedmetadata', r, {once:true}));
        open('Film (2001).mp4'); await started; await W(1000);
        return v.currentTime;`);
    assert.ok(t > 0 && t < 10, String(t));
});
