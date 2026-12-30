// Watch state file, episode order in a folder and cache housekeeping (no ffmpeg needed).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { tmp } = require('../helpers');
const mt = require('../../media-tools');

test('intro at either end of unequal fingerprints, including the minimum length', () => {
    const opening = Array(150).fill(0), late = Array(450).fill(0xffffffff).concat(opening);
    assert.deepStrictEqual(mt.longestCommon(opening, late), { start: 0, end: 150 * mt.FP_ITEM });
    assert.strictEqual(mt.longestCommon(late, opening).start, 450 * mt.FP_ITEM);
    const short = opening.slice(0, Math.round(15 / mt.FP_ITEM));
    assert.ok(mt.longestCommon(short, short));
    const tail = short.concat(Array(5).fill(0xffffffff));
    assert.strictEqual(mt.longestCommon(tail, opening).end, short.length * mt.FP_ITEM);
});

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

test('next/previous episode: natural order, videos only, none past the ends', async () => {
    const dir = tmp('eps');
    for (const f of ['Show - 10.mkv', 'Show - 2.mkv', 'Show - 1.mkv', 'Show - 1.srt', 'notes.txt', 'Show - 3.MP4']) fs.writeFileSync(path.join(dir, f), '');
    const at = async (f, step) => { const r = await mt.adjacentEpisode(path.join(dir, f), step); return r && path.basename(r); };
    assert.strictEqual(await at('Show - 2.mkv', 1), 'Show - 3.MP4');
    assert.strictEqual(await at('Show - 3.MP4', 1), 'Show - 10.mkv');   // 10 after 3, not after 1
    assert.strictEqual(await at('Show - 1.mkv', -1), null);
    assert.strictEqual(await at('Show - 10.mkv', 1), null);
    assert.strictEqual(await mt.adjacentEpisode(path.join(dir, 'gone.mkv'), 1), null);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('cache pruning keeps the newest entries', async () => {
    const dir = tmp('cache');
    for (let i = 0; i < 5; i++) {
        const p = path.join(dir, 'e' + i);
        fs.mkdirSync(p);
        fs.utimesSync(p, 1000 + i, 1000 + i);   // e4 newest
    }
    assert.strictEqual(await mt.pruneCacheAsync(dir, 2), 3);
    assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['e3', 'e4']);
    assert.strictEqual(await mt.pruneCacheAsync(path.join(dir, 'missing'), 2), 0);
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

test('loadState: a file that is there but unreadable is an error, not an empty history (it would be saved over it)', () => {
    const dir = tmp();   // reading a folder fails with EISDIR, as a locked file does with EBUSY
    assert.throws(() => mt.loadState(dir));
    fs.rmSync(dir, { recursive: true, force: true });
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

test('skip times found while AniSkip cannot be reached are not kept: the next open asks again', async t => {
    const dir = tmp('skip'), file = path.join(dir, 'Show S01E01.mkv');
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    fs.writeFileSync(file, 'x'); fs.writeFileSync(path.join(dir, 'Show S01E02.mkv'), 'y');
    // Both episodes' fingerprints are there already, with the same opening
    const intro = Array.from({ length: 400 }, (_, i) => (Math.imul(i + 1, 2654435761) >>> 0));
    fs.mkdirSync(path.join(dir, 'fingerprints'));
    for (const name of ['Show S01E01.mkv', 'Show S01E02.mkv']) {
        const f = path.join(dir, name), st = fs.statSync(f);
        const key = require('node:crypto').createHash('sha1').update(f + ':' + st.size + ':' + st.mtimeMs).digest('hex');
        fs.writeFileSync(path.join(dir, 'fingerprints', key + '.fp'), Buffer.from(Uint32Array.from(intro).buffer));
    }
    let online = false;
    const results = [{ skipType: 'ed', interval: { startTime: 1300, endTime: 1390 } }];
    t.mock.method(globalThis, 'fetch', async (url) => {
        if (!online) throw new Error('offline');
        return { ok: true, json: async () => (/anilist/.test(url) ? { data: { Media: { idMal: 1 } } } : { found: true, results }) };
    });
    const open = () => mt.skipTimes(file, { title: 'Show', season: 1, episode: 1 }, 1440, dir);
    assert.deepStrictEqual((await open()).map(s => s.type), ['op']);
    online = true;
    assert.deepStrictEqual((await open()).map(s => s.type), ['ed']);
    // A corrected title is looked up again, not answered from what the wrong one found
    results[0] = { skipType: 'recap', interval: { startTime: 10, endTime: 40 } };
    assert.deepStrictEqual((await open()).map(s => s.type), ['ed']);
    assert.deepStrictEqual((await mt.skipTimes(file, { title: 'Show 0', season: 1, episode: 1 }, 1440, dir)).map(s => s.type), ['recap']);
});

test('embedded subtitle text is read from the video once; a changed file or a failed read is read again', async t => {
    const dir = tmp('subs'), file = path.join(dir, 'a.mkv');
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    fs.writeFileSync(file, 'x');
    let reads = 0, text = null;
    const get = (name) => mt.cachedSubtitle(dir, file, name, async () => { reads++; return text; });
    assert.strictEqual(await get('0.vtt'), null);
    text = 'şğı';
    assert.strictEqual(await get('0.vtt'), 'şğı');
    assert.strictEqual(await get('0.vtt'), 'şğı');
    assert.strictEqual(reads, 2);
    await get('1.vtt');
    fs.writeFileSync(file, 'longer');
    await get('0.vtt');
    assert.strictEqual(reads, 4);
});

test('importState does nothing without a legacy file or when both paths are the same', () => {
    const dir = tmp();
    const own = path.join(dir, 'new', 'watch-state.json');
    assert.strictEqual(mt.importState(own, path.join(dir, 'missing.json')), false);
    assert.strictEqual(fs.existsSync(own), false);
    assert.strictEqual(mt.importState(own, own), false);
});

test('late local HLS success and failure cannot replace the next source', async () => {
    const vm = require('node:vm');
    const src = fs.readFileSync(path.join(__dirname, '../../js/media-stream.js'), 'utf8');
    for (const fail of [false, true]) {
        let finish, starts = 0;
        const window = { electronAPI: { readLocalM3u8: () => new Promise((ok, no) => { finish = fail ? no : ok; }) } };
        class Hls { static isSupported() { return true; } constructor() { starts++; } }
        vm.runInNewContext(src, { window, Hls });
        const video = { removeAttribute() {}, play: async () => {} };
        window.MediaStreamAdapter.load(video, 'file:///old.m3u8');
        window.MediaStreamAdapter.load(video, 'file:///new.mp4');
        finish('old'); await new Promise(setImmediate);
        assert.strictEqual(starts, 0);
        assert.strictEqual(video.src, 'file:///new.mp4');
    }
});

test('a local playlist that names another computer is refused, also through a playlist it lists', t => {
    const dir = tmp('m3u8');
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const leaves = (body) => {
        const f = path.join(dir, 'list.m3u8');
        fs.writeFileSync(f, '#EXTM3U\n' + body);
        return mt.playlistLeavesHost(f);
    };
    for (const ref of ['\\\\evil\\s\\a.ts', '//evil/s/a.ts', 'file://evil/s/a.ts', 'file:////evil/s/a.ts', '%5C%5Cevil%5Cs%5Ca.ts',
        '\\\\?\\UNC\\evil\\s\\a.ts', '\\??\\UNC\\evil\\s\\a.ts', 'crypto:\\\\evil\\s\\a.ts']) assert.strictEqual(leaves('#EXTINF:5,\n' + ref + '\n'), true, ref);
    assert.strictEqual(leaves('#EXTINF:5,\0\\\\evil\\s\\a.ts\n'), true);   // ffmpeg ends a line at a NUL
    assert.strictEqual(leaves('#EXT-X-KEY:METHOD=AES-128,URI="\\\\evil\\s\\k"\nseg.ts\n'), true);
    fs.writeFileSync(path.join(dir, 'child.m3u8'), '#EXTM3U\n#EXTINF:5,\n\\\\evil\\s\\a.ts\n');
    assert.strictEqual(leaves('#EXT-X-STREAM-INF:BANDWIDTH=1\nchild.m3u8?x=1\n'), true);
    fs.writeFileSync(path.join(dir, 'seg.ts'), Buffer.from([0x47, 0, 0, 1]));   // a real piece holds NUL bytes
    assert.strictEqual(leaves('#EXT-X-MEDIA-SEQUENCE:0\n#EXTINF:5,\nseg.ts\n'), false);
    for (const ref of ['seg 1.ts', 'sub/seg%201.ts?x=1', 'C:\\film\\a.ts', 'file:///C:/film/a.ts', 'https://cdn.x/a.ts'])
        assert.strictEqual(leaves('#EXT-X-MAP:URI="init.mp4"\n#EXTINF:5,\n' + ref + '\n'), false, ref);
});
