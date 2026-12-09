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
