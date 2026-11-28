// Run: node test/media-tools.test.js [testVideosDir]
// Uses the set built by scripts/test-media.js (default ../sandbox-test/test-videos):
// "10_EchoTest dizisi" has 3 episodes sharing a 35 s intro (E02 opens with 30 s of other footage),
// and file 08 has an ASS subtitle with an attached Comic Sans font.
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const t = require('../media-tools');

const fx = process.argv[2] || path.join(__dirname, '..', '..', 'sandbox-test', 'test-videos');
const ep = (n) => path.join(fx, '10_EchoTest dizisi', `EchoTest S01E0${n}.mp4`);
const [ep1, ep2, ep3] = [ep(1), ep(2), ep(3)];

(async () => {
    // Cache pruning keeps the newest entries; state file round-trips
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'echoplay-test-'));
    for (let i = 0; i < 5; i++) { const f = path.join(tmp, i + '.json'); fs.writeFileSync(f, '{}'); fs.utimesSync(f, i + 1, i + 1); }
    assert.strictEqual(t.pruneCache(tmp, 2), 3, 'pruned 3');
    assert.deepStrictEqual(fs.readdirSync(tmp).sort(), ['3.json', '4.json'], 'newest kept');
    const stateFile = path.join(tmp, 'state.json');
    t.saveState(stateFile, { positions: { a: 12 }, history: [] });
    assert.strictEqual(t.loadState(stateFile).positions.a, 12, 'state round-trip');
    assert.deepStrictEqual(t.loadState(path.join(tmp, 'missing.json')), { positions: {}, history: [] }, 'missing state file');
    fs.rmSync(tmp, { recursive: true, force: true });

    assert.strictEqual(t.adjacentEpisode(ep1, 1), ep2, 'next episode');
    assert.strictEqual(t.adjacentEpisode(ep2, -1), ep1, 'previous episode');
    assert.strictEqual(t.adjacentEpisode(ep3, 1), null, 'no episode after last');

    // Synthetic fingerprint match: b contains a[100..300) at offset 50
    const a = Uint32Array.from({ length: 600 }, (_, i) => (i * 2654435761) >>> 0);
    const b = Uint32Array.from({ length: 600 }, (_, i) => (i >= 50 && i < 250 ? a[i + 50] : (i * 40503 + 7) >>> 0));
    const seg = t.longestCommon(a, b, 5);
    assert.ok(seg && Math.abs(seg.start / t.FP_ITEM - 100) <= 1 && Math.abs(seg.end / t.FP_ITEM - 300) <= 2, 'synthetic segment ' + JSON.stringify(seg));

    const intro = await t.introByFingerprint(ep1);
    console.log('intro E01', intro);
    assert.ok(intro.length && intro[0].start < 2 && Math.abs(intro[0].end - 35) < 3, 'E01 intro ~0-35 s');
    const intro2 = await t.introByFingerprint(ep2);
    console.log('intro E02', intro2);
    assert.ok(intro2.length && Math.abs(intro2[0].start - 30) < 3 && Math.abs(intro2[0].end - 65) < 3, 'E02 intro after cold open ~30-65 s');

    const shot = await t.screenshot(ep1, 5, os.tmpdir());
    assert.ok(shot && fs.statSync(shot).size > 10000, 'screenshot written');
    fs.unlinkSync(shot);

    const th = await t.thumbnails(ep1, os.tmpdir());
    console.log('thumbs', th.times.length, th.times.slice(0, 4));
    assert.ok(th.times.length >= 2 && fs.existsSync(path.join(th.dir, '1.jpg')), 'thumbnails');

    const ass = await t.extractAss(path.join(fx, '08_ToS klip - ASS altyazi + gomulu font.mkv'), 0);
    assert.ok(ass && ass.ass.includes('[Script Info]') && ass.ass.includes('Dialogue:'), 'ASS extracted');
    assert.ok(ass.fonts.some(f => /comic\.ttf$/i.test(f)), 'attached font dumped ' + JSON.stringify(ass.fonts));

    const op = await t.aniSkip('re zero', 1, 1515);
    console.log('aniskip', op);
    assert.ok(op.some(s => s.type === 'op' && s.start >= 0 && s.end - s.start > 60), 'AniSkip OP for Re:Zero');
    console.log('OK');
})().catch(e => { console.error(e); process.exit(1); });
