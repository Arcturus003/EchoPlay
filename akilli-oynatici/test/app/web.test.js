// The web version (web-build/, as deployed): videos from other sites with and without CORS,
// HLS, and the phone layout. Runs in a bare Electron window standing in for a browser.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { APP, media, tmp, ffmpeg, serve, launchPage, PAGE } = require('../helpers');

const WEB = path.join(APP, 'web-build');
let dir, site, noCors, withCors, hls;

before(async () => {
    assert.ok(fs.existsSync(path.join(WEB, 'index.html')), 'missing web-build: run npm run build:web');
    dir = tmp('web');
    const vids = path.join(dir, 'videos');
    fs.mkdirSync(vids);
    ffmpeg('-t', '30', '-i', media('01_Tears of Steel (2012) 720p.mov'), '-c', 'copy', '-movflags', '+faststart', path.join(vids, 'clip.mp4'));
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

test('HLS stream plays and lists its qualities', async () => {
    const r = await onPage(`video=${encodeURIComponent(hls.url + '/master.m3u8')}`, `
        ${PAGE.waitFor('v.currentTime > 1 || v.error')}
        return { t: v.currentTime, q: [...document.querySelectorAll('#qualityList .menu-btn')].map(b => b.textContent) };`);
    assert.ok(r.t > 1, JSON.stringify(r));
    assert.deepStrictEqual(r.q, ['Otomatik', '720p', '480p', '360p']);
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
