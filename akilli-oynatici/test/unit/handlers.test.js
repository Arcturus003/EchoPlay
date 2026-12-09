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
        'adjacent-episode', 'asset-url', 'download-subtitle-candidate', 'extract-ass', 'extract-embedded-subtitle',
        'find-subtitles', 'get-transmux-url', 'has-video-frames', 'list-folder', 'probe-media', 'read-local-m3u8',
        'read-subtitle-file', 'score-subtitle', 'screenshot', 'skip-times', 'state-load', 'state-save', 'system-font',
        'thumbnails'
    ]);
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

test('system-font reads the first matching file in fontDirs', () => {
    const a = tmp(), b = tmp();
    fs.writeFileSync(path.join(b, 'arial.ttf'), 'B');
    fs.writeFileSync(path.join(b, 'arialbd.ttf'), 'BD');
    fs.writeFileSync(path.join(a, 'arialbd.ttf'), 'A-BD');
    const h = createHandlers({ dataDir: a, picturesDir: a, fontDirs: [a, b], platform: 'win32' });
    assert.deepStrictEqual(h['system-font']('arial').map(String), ['B', 'A-BD']);
    assert.deepStrictEqual(h['system-font']('nope'), []);
    for (const d of [a, b]) fs.rmSync(d, { recursive: true, force: true });
});

test('remote URLs are refused unless main allows them', async () => {
    const dir = tmp();
    const h = createHandlers({ dataDir: dir, picturesDir: dir, fontDirs: [], platform: 'android' });
    assert.strictEqual(await h['score-subtitle']('https://example.com/a.m3u8', 'WEBVTT', 0), null);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('list-folder takes a video or its folder (Android folder picker)', () => {
    const dir = tmp();
    for (const n of ['E02.mkv', 'E01.mkv', 'notes.txt']) fs.writeFileSync(path.join(dir, n), '');
    const h = createHandlers({ dataDir: dir, picturesDir: dir, fontDirs: [], platform: 'android' });
    const want = ['E01.mkv', 'E02.mkv'].map(n => path.join(dir, n));
    assert.deepStrictEqual(h['list-folder'](path.join(dir, 'E02.mkv')), want);
    assert.deepStrictEqual(h['list-folder'](dir), want);
    fs.rmSync(dir, { recursive: true, force: true });
});
