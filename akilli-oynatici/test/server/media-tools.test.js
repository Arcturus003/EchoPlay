// ffmpeg-backed player tools: screenshot, seek-bar thumbnails, intro detection, ASS + fonts.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { media, tmp } = require('../helpers');
const mt = require('../../media-tools');

const CLIP = '03_ToS klip - H264 + AC3 5.1 + 3 gomulu altyazi.mkv';
const SERIES = '10_EchoTest dizisi';
let dir;
before(() => { dir = tmp('tools'); });
after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('screenshot: a PNG named after the file and the time', async () => {
    const out = await mt.screenshot(media(CLIP), 75.5, dir);
    assert.strictEqual(path.basename(out), '03_ToS klip - H264 + AC3 5.1 + 3 gomulu altyazi_00-01-15.png');
    assert.deepStrictEqual([...fs.readFileSync(out).subarray(1, 4)], [...Buffer.from('PNG')]);
});

test('seek-bar thumbnails: one image per keyframe, times rising, cached', async () => {
    const r = await mt.thumbnails(media(CLIP), dir);
    assert.ok(r.times.length > 10, `${r.times.length} thumbnails`);
    assert.ok(r.times.every((t, i) => i === 0 || t > r.times[i - 1]));
    assert.ok(fs.existsSync(path.join(r.dir, r.times.length + '.jpg')));
    assert.deepStrictEqual(await mt.thumbnails(media(CLIP), dir), r);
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

test('ASS fonts: a font folder left empty by an interrupted dump is filled on the next try', async () => {
    const file = media('08_ToS klip - ASS altyazi + gomulu font.mkv');
    const first = await mt.extractAss(file, 0);
    const fontDir = path.dirname(first.fonts[0]);
    fs.rmSync(fontDir, { recursive: true, force: true });
    fs.mkdirSync(fontDir, { recursive: true });   // what an app closed mid-dump leaves behind
    const again = await mt.extractAss(file, 0);
    assert.ok(again.fonts.length >= 1, JSON.stringify(again.fonts));
});
