// Watch state file, episode order in a folder and cache housekeeping (no ffmpeg needed).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { tmp } = require('../helpers');
const mt = require('../../media-tools');

test('watch state: saved positions read back; missing or broken file gives an empty state', () => {
    const dir = tmp('state');
    const file = path.join(dir, 'watch-state.json');
    const empty = { positions: {}, history: [] };
    assert.deepStrictEqual(mt.loadState(file), empty);

    const state = { positions: { 'C:\\a.mkv': 123.4 }, history: [{ key: 'C:\\a.mkv', t: 123.4 }] };
    mt.saveState(file, state);
    assert.deepStrictEqual(mt.loadState(file), state);
    assert.ok(!fs.existsSync(file + '.tmp'), 'temp file left behind');

    fs.writeFileSync(file, '{"positions": {"C:\\\\a.mkv": 12');   // cut off mid-write
    assert.deepStrictEqual(mt.loadState(file), empty);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('next/previous episode: natural order, videos only, none past the ends', () => {
    const dir = tmp('eps');
    for (const f of ['Show - 10.mkv', 'Show - 2.mkv', 'Show - 1.mkv', 'Show - 1.srt', 'notes.txt', 'Show - 3.MP4']) fs.writeFileSync(path.join(dir, f), '');
    const at = (f, step) => { const r = mt.adjacentEpisode(path.join(dir, f), step); return r && path.basename(r); };
    assert.strictEqual(at('Show - 2.mkv', 1), 'Show - 3.MP4');
    assert.strictEqual(at('Show - 3.MP4', 1), 'Show - 10.mkv');   // 10 after 3, not after 1
    assert.strictEqual(at('Show - 1.mkv', -1), null);
    assert.strictEqual(at('Show - 10.mkv', 1), null);
    assert.strictEqual(mt.adjacentEpisode(path.join(dir, 'gone.mkv'), 1), null);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('cache pruning keeps the newest entries', () => {
    const dir = tmp('cache');
    for (let i = 0; i < 5; i++) {
        const p = path.join(dir, 'e' + i);
        fs.mkdirSync(p);
        fs.utimesSync(p, 1000 + i, 1000 + i);   // e4 newest
    }
    assert.strictEqual(mt.pruneCache(dir, 2), 3);
    assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['e3', 'e4']);
    assert.strictEqual(mt.pruneCache(path.join(dir, 'missing'), 2), 0);
    fs.rmSync(dir, { recursive: true, force: true });
});
