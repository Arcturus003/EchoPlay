// Subtitle visibility checked on screen: the hide switch, and "Kapalı" with the enhancement overlay.
// Native cues are drawn inside <video> and can't be read from the DOM, so this counts pixels in
// screenshots of the window.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const helpers = require('../helpers');
const { media, tmp, ffmpeg, PAGE } = helpers;

let dir, gray;
before(() => {
    dir = tmp('app-sublook');
    // Plain mid-grey picture (64,64,64): any white/yellow/cyan or near-black pixel in the subtitle band is the subtitle
    gray = path.join(dir, 'gray.mp4');
    ffmpeg('-f', 'lavfi', '-i', 'color=c=0x404040:s=1280x720:r=24', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo',
        '-t', '30', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', gray);
});
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const SRT = '1\n00:00:00,000 --> 02:00:00,000\nALTYAZI DENEME YAZISI\n';

// In-page helpers: hide the controls and feedback, then count pixel kinds in a band of the video
const SETUP = `
    window.__key = (code) => document.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true }));
    window.__act = (a) => { document.getElementById('tabTools').click(); const b = document.querySelector('[data-act="' + a + '"]'); if (!b) throw new Error('no button ' + a); b.click(); };
    window.__quiet = () => { document.getElementById('videoWrapper').classList.add('idle'); document.querySelectorAll('.tap-feedback').forEach(x => x.remove()); document.getElementById('settingsMenu').classList.remove('show'); };
    window.__band = async (b64, from, to) => {
        const img = await createImageBitmap(await (await fetch('data:image/png;base64,' + b64)).blob());
        const c = new OffscreenCanvas(img.width, img.height), x = c.getContext('2d'); x.drawImage(img, 0, 0);
        // The picture inside the element (object-fit: contain leaves bars when the window isn't 16:9)
        const v = document.querySelector('video'), e = v.getBoundingClientRect(), s = img.width / innerWidth;
        const k = Math.min(e.width / v.videoWidth, e.height / v.videoHeight), pw = v.videoWidth * k, ph = v.videoHeight * k;
        const r = { left: e.left + (e.width - pw) / 2 + 2, top: e.top + (e.height - ph) / 2, width: pw - 4, height: ph };
        const y0 = Math.round((r.top + r.height * from) * s), y1 = Math.round((r.top + r.height * to) * s);
        return { data: x.getImageData(Math.round(r.left * s), y0, Math.round(r.width * s), y1 - y0).data };
    };
    window.__kinds = async (b64, from = 0.55, to = 0.98) => {
        const { data } = await __band(b64, from, to);
        const k = { white: 0, yellow: 0, cyan: 0, dark: 0, veryDark: 0 };
        for (let i = 0; i < data.length; i += 4) {
            const r = data[i], g = data[i + 1], b = data[i + 2];
            if (r > 200 && g > 200 && b > 200) k.white++;
            else if (r > 200 && g > 200 && b < 120) k.yellow++;
            else if (r < 170 && g > 180 && b > 190) k.cyan++;
            if (r < 40 && g < 40 && b < 40) k.dark++;
            if (r < 16 && g < 16 && b < 16) k.veryDark++;
        }
        return k;
    };
    window.__diff = async (a, b, from, to) => {
        const [x, y] = [(await __band(a, from, to)).data, (await __band(b, from, to)).data];
        let n = 0; for (let i = 0; i < x.length; i += 4) if (Math.abs(x[i] - y[i]) + Math.abs(x[i + 1] - y[i + 1]) + Math.abs(x[i + 2] - y[i + 2]) > 60) n++;
        return n;
    };`;

async function open(file, profileName) {
    const app = await helpers.launchApp(file, path.join(dir, profileName || 'p' + Date.now()));
    await app.evaluate(`await (async () => { const W = ms => new Promise(r => setTimeout(r, ms));
        ${PAGE.waitFor(PAGE.video)} const v = ${PAGE.video}; ${PAGE.waitFor('v.currentTime > 0.5 || v.error')}
        v.pause(); ${SETUP} })()`);
    // Screenshot, then measure in the page
    app.look = async (prep, from, to) => {
        await app.evaluate(`await (async () => { ${prep || ''}; await new Promise(r => setTimeout(r, 500)); __quiet(); await new Promise(r => setTimeout(r, 400)); })()`);
        return app.evaluate(`await __kinds(${JSON.stringify(await app.screenshot())}, ${from || 0.55}, ${to || 0.98})`);
    };
    return app;
}

test('subtitle hide (V) removes it from the screen and brings it back', async () => {
    const app = await open(gray);
    try {
        await app.evaluate(`await (async () => { ${PAGE.uploadSub(SRT)}
            ${PAGE.waitFor('parsedDialogues.length > 0')} ${PAGE.waitFor("[...document.querySelector('video').textTracks].some(t => t.mode === 'showing')")} })()`);
        const shown = await app.look();
        const hidden = await app.look(`__key('KeyV')`);
        const lines = await app.evaluate('parsedDialogues.length');
        const again = await app.look(`__key('KeyV')`);
        assert.ok(shown.white > 300, 'shown: ' + JSON.stringify(shown));
        assert.ok(hidden.white < 20 && hidden.dark < 50 && lines > 0, 'hidden but still loaded: ' + JSON.stringify({ hidden, lines }));
        assert.ok(again.white > 300, 'shown again: ' + JSON.stringify(again));
    } finally { await app.close(); }
});

test('with picture enhancement on, "Kapalı" removes the subtitle even while paused', async () => {
    const app = await open(gray);
    try {
        await app.evaluate(`await (async () => { ${PAGE.uploadSub(SRT)} ${PAGE.waitFor('parsedDialogues.length > 0')}
            __key('KeyE'); await new Promise(r => setTimeout(r, 800)); })()`);
        const on = await app.look();
        const off = await app.look(`document.getElementById('subOffBtn').click()`);
        assert.ok(on.white > 300 && off.white < 20, JSON.stringify({ on, off }));
    } finally { await app.close(); }
});
