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
    assert.strictEqual(fs.readFileSync(file + '.bad', 'utf8'), '{"positions": {"C:\\\\a.mkv": 12', 'corrupt file not kept');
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

test('echoplay:// links: only http(s) media, referer cut to its origin, unsafe extras dropped', () => {
    const link = (p) => 'echoplay://open?' + new URLSearchParams(p);
    const ok = mt.parseProtocolUrl(link({ url: 'https://cdn.example/a.m3u8', type: 'hls', title: 'Bölüm 1', referer: 'https://site.example/watch/1?x=2', ytSub: 'https://www.youtube.com/api/timedtext?v=1' }));
    assert.deepStrictEqual(ok, { url: 'https://cdn.example/a.m3u8', host: 'cdn.example', type: 'hls', title: 'Bölüm 1', referer: 'https://site.example', ytSub: 'https://www.youtube.com/api/timedtext?v=1', ytSubLabel: 'Türkçe' });
    for (const url of ['file:///C:/Windows/win.ini', 'javascript:alert(1)', 'not a url', '']) assert.strictEqual(mt.parseProtocolUrl(link({ url })), null, url);
    assert.strictEqual(mt.parseProtocolUrl('https://cdn.example/a.mp4'), null);
    const bad = mt.parseProtocolUrl(link({ url: 'https://cdn.example/a.mp4', referer: 'javascript:alert(1)', ytSub: 'file:///C:/x.json' }));
    assert.strictEqual(bad.referer, '');
    assert.strictEqual(bad.ytSub, '');
});

test('importState copies the GitHub edition state once', () => {
    const dir = tmp();
    const legacy = path.join(dir, 'old', 'watch-state.json');
    const own = path.join(dir, 'new', 'watch-state.json');
    fs.mkdirSync(path.dirname(legacy)); fs.writeFileSync(legacy, '{"positions":{"a":5}}');
    assert.strictEqual(mt.importState(own, legacy), true);
    assert.strictEqual(fs.readFileSync(own, 'utf8'), '{"positions":{"a":5}}');
    fs.writeFileSync(own, '{}');                       // user cleared history afterwards
    assert.strictEqual(mt.importState(own, legacy), false);
    assert.strictEqual(fs.readFileSync(own, 'utf8'), '{}');
});

test('importState does nothing without a legacy file or when both paths are the same', () => {
    const dir = tmp();
    const own = path.join(dir, 'new', 'watch-state.json');
    assert.strictEqual(mt.importState(own, path.join(dir, 'missing.json')), false);
    assert.strictEqual(fs.existsSync(own), false);
    assert.strictEqual(mt.importState(own, own), false);
});
