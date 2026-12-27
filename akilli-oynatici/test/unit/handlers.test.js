// The renderer's file/media calls, without Electron: main.js (desktop) and the Android Node side share them.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHandlers } = require('../../handlers.js');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'echoplay-handlers-'));

test('handler names match the preload channels', () => {
    const h = createHandlers({ dataDir: tmp(), picturesDir: tmp(), fontDirs: [], platform: 'android' });
    assert.deepStrictEqual(Object.keys(h).sort(), [
        'adjacent-episode', 'asset-url', 'extract-ass', 'extract-embedded-subtitle',
        'get-transmux-url', 'has-video-frames', 'list-folder', 'probe-media', 'read-local-m3u8',
        'read-subtitle-file', 'reset-all-data', 'score-subtitle', 'screenshot', 'skip-times', 'state-load', 'state-save', 'system-font',
        'thumbnails'
    ]);
});

test('failed saves and resets report the error and preserve the last readable state', t => {
    const dir = tmp();
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const h = createHandlers({ dataDir: dir });
    h['state-save']({ positions: { a: 17 } });
    t.mock.method(fs, 'renameSync', () => { throw new Error('write failed'); });
    assert.throws(() => h['state-save']({}));
    assert.throws(() => h['reset-all-data']());
    assert.deepStrictEqual(h['state-load']().positions, { a: 17 });
});

test('reset while Documents is hidden never merges the old backup after access returns', t => {
    const dir = tmp(), backupFile = path.join(dir, 'backup.json');
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const start = () => createHandlers({ dataDir: dir, backupFile });
    const first = start();
    first['state-load'](false);
    assert.strictEqual(first['reset-all-data'](), 'pending');
    const second = start();
    second['state-load'](false);
    second['state-save']({ history: [{ key: 'new' }] });
    fs.writeFileSync(backupFile, JSON.stringify({ history: [{ key: 'old' }] }));
    assert.deepStrictEqual(start()['state-load'](true).history, [{ key: 'new' }]);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(backupFile, 'utf8')).history, [{ key: 'new' }]);
    assert.deepStrictEqual(start()['state-load'](true).history, [{ key: 'new' }]);
});

test('state-save then state-load returns the same state', () => {
    const dir = tmp();
    const h = createHandlers({ dataDir: dir, picturesDir: dir, fontDirs: [], platform: 'android' });
    const state = { positions: { a: 1 }, history: [] };
    assert.strictEqual(h['state-save'](state), true);
    assert.deepStrictEqual(h['state-load'](), state);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('backupFile: a fresh install gets the history back from the backup', () => {
    const dir = tmp(), keep = tmp();
    const backupFile = path.join(keep, 'EchoPlay', 'watch-state.json');
    fs.mkdirSync(path.dirname(backupFile));
    fs.writeFileSync(backupFile, JSON.stringify({ positions: { a: 5 }, history: [{ key: 'a', ts: 1 }], folders: [{ dir: '/m', ts: 1 }], prefs: { settings: { speed: 1.5 } } }));
    const h = createHandlers({ dataDir: dir, picturesDir: dir, fontDirs: [], platform: 'android', backupFile });
    const s = h['state-load']();
    assert.deepStrictEqual(s.history, [{ key: 'a', ts: 1 }]);
    assert.deepStrictEqual(s.folders, [{ dir: '/m', ts: 1 }]);
    assert.deepStrictEqual(s.positions, { a: 5 });
    assert.deepStrictEqual(s.prefs, { settings: { speed: 1.5 } });
    fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(keep, { recursive: true, force: true });
});

test('invalid watch state is kept and a valid backup can restore it', t => {
    const dir = tmp(), file = path.join(dir, 'watch-state.json'), backupFile = path.join(dir, 'backup.json');
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    fs.writeFileSync(file, 'null');
    fs.writeFileSync(backupFile, '{"history":[{"key":"restored"}]}');
    const h = createHandlers({ dataDir: dir, backupFile });
    const state = h['state-load']();
    assert.deepStrictEqual(state.history, [{ key: 'restored' }]);
    assert.strictEqual(fs.readFileSync(file + '.bad', 'utf8'), 'null');
    assert.strictEqual(h['state-save'](state), true);
    assert.deepStrictEqual(h['state-load']().history, state.history);
});

test('reset removes extracted font files and retained corrupt history', t => {
    const dir = tmp(), fontCacheDir = path.join(dir, 'tmp', 'echoplay-fonts');
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    fs.mkdirSync(fontCacheDir, { recursive: true });
    fs.writeFileSync(path.join(fontCacheDir, 'font.ttf'), 'font');
    const retained = path.join(dir, 'watch-state.json.bad');
    fs.writeFileSync(retained, 'null');
    assert.strictEqual(createHandlers({ dataDir: dir, fontCacheDir })['reset-all-data'](), true);
    assert.strictEqual(fs.existsSync(fontCacheDir), false);
    assert.strictEqual(fs.existsSync(retained), false);
});

test('backupFile: the whole 100-entry history comes back', () => {
    const dir = tmp();
    const backupFile = path.join(dir, 'backup.json');
    fs.writeFileSync(backupFile, JSON.stringify({ history: Array.from({ length: 100 }, (_, i) => ({ key: 'k' + i, ts: i })) }));
    assert.strictEqual(createHandlers({ dataDir: dir, picturesDir: dir, fontDirs: [], platform: 'android', backupFile })['state-load']().history.length, 100);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('local m3u8: segments, init segment and key become file URLs, web addresses stay', () => {
    const dir = tmp(), list = path.join(dir, 'a.m3u8');
    const absolute = path.resolve(dir, '..', 'absolute segment.m4s');
    fs.writeFileSync(list, `#EXTM3U\n#EXT-X-MAP:URI="init.mp4"\n#EXT-X-KEY:METHOD=AES-128,URI="https://x.com/k"\n#EXTINF:4,\nseg1.m4s\n#EXTINF:4,\n${absolute}\n`);
    const h = createHandlers({ dataDir: dir, picturesDir: dir, fontDirs: [], platform: 'win32' });
    const url = (n) => require('node:url').pathToFileURL(path.join(dir, n)).href;
    assert.strictEqual(Buffer.from(h['read-local-m3u8'](list).split(',')[1], 'base64').toString(),
        `#EXTM3U\n#EXT-X-MAP:URI="${url('init.mp4')}"\n#EXT-X-KEY:METHOD=AES-128,URI="https://x.com/k"\n#EXTINF:4,\n${url('seg1.m4s')}\n#EXTINF:4,\n${require('node:url').pathToFileURL(absolute).href}\n`);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('local m3u8: names written as URLs find their files, a file that really has such a name too', () => {
    const dir = tmp(), list = path.join(dir, 'a.m3u8');
    for (const n of ['seg 1.ts', 'a.ts', 'b%20c.ts']) fs.writeFileSync(path.join(dir, n), 'x');
    fs.writeFileSync(list, '#EXTM3U\nseg%201.ts\na.ts?x=1\nb%20c.ts\nseg 1.ts\n100%.ts\n');
    const h = createHandlers({ dataDir: dir, picturesDir: dir, fontDirs: [], platform: 'win32' });
    const got = Buffer.from(h['read-local-m3u8'](list).split(',')[1], 'base64').toString().split('\n').filter(l => l.startsWith('file:'));
    assert.deepStrictEqual(got.map(u => path.basename(require('node:url').fileURLToPath(u))), ['seg 1.ts', 'a.ts', 'b%20c.ts', 'seg 1.ts', '100%.ts']);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('backupFile: without file access a missing backup is not "merged", so a later save cannot overwrite it', () => {
    const dir = tmp(), keep = tmp();
    const backupFile = path.join(keep, 'EchoPlay', 'watch-state.json');   // hidden from the app: looks missing
    const h = createHandlers({ dataDir: dir, picturesDir: dir, fontDirs: [], platform: 'android', backupFile });
    h['state-load'](false);
    h['state-save']({ positions: {}, history: [{ key: 'new', ts: 1 }] });
    assert.strictEqual(fs.existsSync(backupFile), false);
    // access granted (the page reloads): the backup now shows up and is merged
    fs.mkdirSync(path.dirname(backupFile));
    fs.writeFileSync(backupFile, JSON.stringify({ history: [{ key: 'old', ts: 0 }] }));
    assert.deepStrictEqual(createHandlers({ dataDir: dir, picturesDir: dir, fontDirs: [], platform: 'android', backupFile })['state-load'](true).history.map(e => e.key), ['new', 'old']);
    fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(keep, { recursive: true, force: true });
});

test('backupFile: what the new install saved first is merged with the backup, and saves reach both', () => {
    const dir = tmp(), keep = tmp();
    const backupFile = path.join(keep, 'EchoPlay', 'watch-state.json');
    fs.mkdirSync(path.dirname(backupFile));
    fs.writeFileSync(backupFile, JSON.stringify({ positions: { old: 1, both: 1 }, history: [{ key: 'old', ts: 1 }, { key: 'both', ts: 2 }] }));
    fs.writeFileSync(path.join(dir, 'watch-state.json'), JSON.stringify({ positions: { both: 9, new: 3 }, history: [{ key: 'new', ts: 5 }, { key: 'both', ts: 4 }] }));
    const h = createHandlers({ dataDir: dir, picturesDir: dir, fontDirs: [], platform: 'android', backupFile });
    const s = h['state-load']();
    assert.deepStrictEqual(s.history.map(e => e.key), ['new', 'both', 'old']);
    assert.deepStrictEqual(s.positions, { old: 1, both: 9, new: 3 });
    h['state-save']({ positions: { x: 1 }, history: [{ key: 'x', ts: 9 }] });
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(backupFile, 'utf8')).history, [{ key: 'x', ts: 9 }]);
    // merged once: a later load does not bring back what the user removed since
    assert.deepStrictEqual(h['state-load']().history, [{ key: 'x', ts: 9 }]);
    fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(keep, { recursive: true, force: true });
});

test('system-font reads the first matching file in fontDirs', async () => {
    const a = tmp(), b = tmp();
    fs.writeFileSync(path.join(b, 'arial.ttf'), 'B');
    fs.writeFileSync(path.join(b, 'arialbd.ttf'), 'BD');
    fs.writeFileSync(path.join(a, 'arialbd.ttf'), 'A-BD');
    const h = createHandlers({ dataDir: a, picturesDir: a, fontDirs: [a, b], platform: 'win32' });
    assert.deepStrictEqual((await h['system-font']('arial')).map(String), ['B', 'A-BD']);
    assert.deepStrictEqual(await h['system-font']('nope'), []);
    for (const d of [a, b]) fs.rmSync(d, { recursive: true, force: true });
});

test('remote URLs are refused unless main allows them', async () => {
    const dir = tmp();
    const h = createHandlers({ dataDir: dir, picturesDir: dir, fontDirs: [], platform: 'android' });
    assert.strictEqual(await h['score-subtitle']('https://example.com/a.m3u8', 'WEBVTT', 0), null);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('list-folder takes a video or its folder (Android folder picker)', async () => {
    const dir = tmp();
    for (const n of ['E02.mkv', 'E01.mkv', 'notes.txt']) fs.writeFileSync(path.join(dir, n), '');
    const h = createHandlers({ dataDir: dir, picturesDir: dir, fontDirs: [], platform: 'android' });
    fs.mkdirSync(path.join(dir, 'E03.mkv'));
    const want = ['E01.mkv', 'E02.mkv'].map(n => path.join(dir, n));
    assert.deepStrictEqual(await h['list-folder'](path.join(dir, 'E02.mkv')), want);
    assert.deepStrictEqual(await h['list-folder'](dir), want);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('Play reset never waits for or writes a Documents backup', () => {
    const dir = tmp(), backupFile = path.join(dir, 'backup.json');
    const h = createHandlers({ dataDir: dir, platform: 'android', backupFile });
    h['state-load'](false, false);
    assert.strictEqual(h['reset-all-data'](), true);
    assert.deepStrictEqual(h['state-load'](false, false), {});
    assert.ok(!fs.existsSync(backupFile));
    fs.rmSync(dir, { recursive: true, force: true });
});

test('pending periodic saves cannot undo a final save or reset', async t => {
    const dir = tmp(), backupFile = path.join(dir, 'backup.json');
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const h = createHandlers({ dataDir: dir, backupFile });
    h['state-load']();
    const first = h.stateSaveAsync({ x: 1 });
    const second = h.stateSaveAsync({ x: 2 });
    h['state-save']({ x: 3 });
    await Promise.all([first, second]);
    assert.deepStrictEqual(h['state-load'](), { x: 3 });
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(backupFile)), { x: 3 });
    const pending = h.stateSaveAsync({ x: 4 });
    h['reset-all-data']();
    await pending;
    assert.deepStrictEqual(h['state-load'](), {});
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(backupFile)), {});
});

test('periodic saves throttle the Android backup and a final flush writes the newest revision', async t => {
    const dir = tmp(), backupFile = path.join(dir, 'backup.json');
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const h = createHandlers({ dataDir: dir, backupFile });
    h['state-load']();
    await h.stateSaveAsync({ x: 1 });
    await h.stateSaveAsync({ x: 2 });
    assert.deepStrictEqual(h['state-load'](), { x: 2 });
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(backupFile)), { x: 1 });
    await h.stateSaveAsync({ x: 3 }, true);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(backupFile)), { x: 3 });
});
