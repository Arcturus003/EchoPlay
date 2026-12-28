// ffmpeg-backed player tools: screenshot, seek-bar thumbnails, intro detection, ASS + fonts.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { media, tmp, ffmpeg } = require('../helpers');
const mt = require('../../media-tools');
const { createHandlers } = require('../../handlers');

const CLIP = '03_ToS klip - H264 + AC3 5.1 + 3 gomulu altyazi.mkv';
const SERIES = '10_EchoTest dizisi';
let dir;
before(() => { dir = tmp('tools'); });
after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('screenshot: a PNG named after the file and the time', async () => {
    const out = await mt.screenshot(media(CLIP), 75.5, dir);
    assert.ok(path.basename(out).startsWith(path.parse(CLIP).name + '_00-01-15-500_'));
    const second = await mt.screenshot(media(CLIP), 75.5, dir);
    assert.ok(second && fs.existsSync(second));
    assert.notStrictEqual(out, second);
    assert.deepStrictEqual([...fs.readFileSync(out).subarray(1, 4)], [...Buffer.from('PNG')]);
});

test('seek-bar thumbnails: sampled keyframes are ordered and cached', async () => {
    const r = await mt.thumbnails(media(CLIP), dir);
    assert.ok(r.times.length > 10, `${r.times.length} thumbnails`);
    assert.ok(r.times.every((t, i) => i === 0 || t > r.times[i - 1]));
    assert.ok(fs.existsSync(path.join(r.dir, r.times.length + '.jpg')));
    assert.deepStrictEqual(await mt.thumbnails(media(CLIP), dir), r);
    fs.rmSync(r.dir, { recursive: true });
    await mt.thumbnails(media(CLIP), dir);
    assert.ok(fs.existsSync(path.join(r.dir, '1.jpg')));
});

test('seek-bar thumbnails sample dense keyframes and remove interrupted output', async t => {
    const cache = path.join(dir, 'sampled');
    const clip = path.join(dir, 'dense-keyframes.mp4');
    ffmpeg('-f', 'lavfi', '-i', 'testsrc2=size=64x64:rate=30', '-t', '12', '-c:v', 'libx264', '-g', '1', clip);
    const result = await mt.thumbnails(clip, cache, 12);
    assert.deepStrictEqual(result.times, [0, 2, 4, 6, 8, 10]);
    assert.strictEqual(fs.readdirSync(result.dir).filter(name => name.endsWith('.jpg')).length, 6);
    fs.rmSync(result.dir, { recursive: true });

    const mkdtemp = fs.promises.mkdtemp;
    t.mock.method(fs.promises, 'mkdtemp', async prefix => {
        const stage = await mkdtemp(prefix);
        fs.writeFileSync(path.join(stage, '1.jpg'), 'partial');
        mt.setActiveMedia(null);
        return stage;
    });
    assert.strictEqual(await mt.thumbnails(clip, cache, 12), null);
    assert.deepStrictEqual(fs.readdirSync(path.join(cache, 'thumbs')), []);
});

test('intro detection: the 35 s opening shared by the episodes', async () => {
    const [seg] = await mt.introByFingerprint(media(path.join(SERIES, 'EchoTest S01E01.mp4')));
    assert.ok(seg, 'no intro found');
    assert.strictEqual(seg.type, 'op');
    assert.ok(seg.start < 2 && Math.abs(seg.end - 35) < 2, JSON.stringify(seg));
});

test('intro detection: two cuts of the same video are not "episodes" (no false intro)', async () => {
    const d = path.join(dir, 'cuts');
    fs.mkdirSync(d);
    // Same name stem, same content: the shared part is far longer than any opening
    fs.copyFileSync(media(CLIP), path.join(d, 'Movie part 1.mkv'));
    fs.copyFileSync(media(CLIP), path.join(d, 'Movie part 2.mkv'));
    assert.deepStrictEqual(await mt.introByFingerprint(path.join(d, 'Movie part 1.mkv')), []);
});

test('ASS subtitle comes out whole, with its embedded font', async () => {
    const r = await mt.extractAss(media('08_ToS klip - ASS altyazi + gomulu font.mkv'), 0);
    assert.match(r.ass, /\[Events\][\s\S]*Dialogue:/);
    assert.ok(r.fonts.length >= 1 && r.fonts.every(f => /\.(ttf|otf|ttc|woff2?)$/i.test(f) && fs.statSync(f).size > 1000), JSON.stringify(r.fonts));
});

test('Android removes old font directories as episodes open and keeps the current fonts', async () => {
    const dataDir = path.join(dir, 'android'), fontCacheDir = path.join(dataDir, 'fonts');
    for (let i = 0; i < 3; i++) {
        const old = path.join(fontCacheDir, 'old-' + i);
        fs.mkdirSync(old, { recursive: true });
        fs.utimesSync(old, i, i);
    }
    const handlers = createHandlers({ dataDir, fontCacheDir, platform: 'android' });
    const result = await handlers['extract-ass'](media('08_ToS klip - ASS altyazi + gomulu font.mkv'), 0);
    assert.deepStrictEqual(fs.readdirSync(fontCacheDir).sort(), [path.basename(path.dirname(result.fonts[0])), 'old-1', 'old-2'].sort());
    assert.ok(result.fonts.every(f => fs.existsSync(f)));
});

test('ASS fonts: a font folder left empty by an interrupted dump is filled on the next try', async () => {
    const file = media('08_ToS klip - ASS altyazi + gomulu font.mkv');
    const first = await mt.extractAss(file, 0);
    const fontDir = path.dirname(first.fonts[0]);
    fs.rmSync(fontDir, { recursive: true, force: true });
    fs.mkdirSync(fontDir, { recursive: true });   // what an app closed mid-dump leaves behind
    const again = await mt.extractAss(file, 0);
    assert.ok(again.fonts.length >= 1, JSON.stringify(again.fonts));
});

test('ASS fonts: a font named "../../x.ttf" in the file is written inside the font folder', async () => {
    const font = path.join(dir, 'f.ttf'), file = path.join(dir, 'sub', 'deep', 'evil.mkv');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(font, 'x'.repeat(2000));
    const src = media('08_ToS klip - ASS altyazi + gomulu font.mkv');
    ffmpeg('-t', '5', '-i', src, '-attach', font, '-attach', font, '-map', '0:v', '-map', '0:s:0', '-c', 'copy',
        '-metadata:s:t', 'mimetype=font/ttf', '-metadata:s:t:0', 'filename=notes.txt', '-metadata:s:t:1', 'filename=../../escaped.ttf', file);
    const r = await mt.extractAss(file, 0);
    assert.deepStrictEqual(r.fonts.map(f => path.basename(f)), ['1.ttf']);
    assert.strictEqual(fs.statSync(r.fonts[0]).size, 2000);
    assert.ok(!fs.existsSync(path.join(path.dirname(r.fonts[0]), '../../escaped.ttf')));
    fs.rmSync(path.dirname(r.fonts[0]), { recursive: true, force: true });
});
