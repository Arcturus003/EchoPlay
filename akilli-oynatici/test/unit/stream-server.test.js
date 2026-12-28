// Binary lookup: on Android the APK ships ffmpeg as lib<name>.so in the native library dir.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { getBinaryPath, videoNeedsTranscode, restrictedInputArgs, readTimeout, extractSubtitle } = require('../../stream-server.js');

test('Android enables HTTP input only for the picked file bridge', () => {
    const original = process.env.ECHOPLAY_BIN_DIR;
    process.env.ECHOPLAY_BIN_DIR = '/data/app/x/lib/arm64';
    try {
        const fd = 'http://127.0.0.1:31415/fd/5937c29b-11e9-4321-815c-5ed81241c6c6/a%20film.mkv';
        assert.deepStrictEqual(restrictedInputArgs(fd), ['-protocol_whitelist', 'http,tcp']);
        for (const file of ['/storage/a.mp4', fd.replace('127.0.0.1', 'example.org'), fd + '/other']) {
            assert.deepStrictEqual(restrictedInputArgs(file), ['-protocol_whitelist', 'file,pipe']);
        }
    } finally {
        if (original === undefined) delete process.env.ECHOPLAY_BIN_DIR;
        else process.env.ECHOPLAY_BIN_DIR = original;
    }
});

test('a playlist named like a video cannot make ffprobe open the files it lists', { skip: process.platform !== 'win32' }, t => {
    const fs = require('node:fs'), dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'echoplay-dash-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    for (const name of ['film.mp4', 'film.m3u8']) {
        const f = path.join(dir, name);
        fs.writeFileSync(f, '<?xml version="1.0"?><MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT10S" profiles="urn:mpeg:dash:profile:isoff-on-demand:2011"><Period><AdaptationSet mimeType="video/mp4">'
            + '<Representation id="1" bandwidth="1"><BaseURL>file:C:/no_such_dir/a.mp4</BaseURL><SegmentBase indexRange="0-100"/></Representation></AdaptationSet></Period></MPD>');
        const r = require('node:child_process').spawnSync(getBinaryPath('ffprobe'), ['-v', 'info', ...restrictedInputArgs(f), f], { encoding: 'utf8' });
        assert.match(r.stderr, /not on whitelist/);
        assert.doesNotMatch(r.stderr, /Opening/);
    }
});

test('getBinaryPath uses ECHOPLAY_BIN_DIR when set', () => {
    process.env.ECHOPLAY_BIN_DIR = '/data/app/x/lib/arm64';
    try {
        assert.strictEqual(getBinaryPath('ffmpeg'), path.join('/data/app/x/lib/arm64', 'libffmpeg.so'));
    } finally {
        delete process.env.ECHOPLAY_BIN_DIR;
    }
});

test('getBinaryPath ignores ECHOPLAY_BIN_DIR when unset', () => {
    assert.ok(!getBinaryPath('ffmpeg').endsWith('libffmpeg.so'));
});

test('videoNeedsTranscode: HEVC is copied on Android only', () => {
    assert.strictEqual(videoNeedsTranscode('hevc', 'android'), false);
    assert.strictEqual(videoNeedsTranscode('hevc', 'win32'), true);
    assert.strictEqual(videoNeedsTranscode('h264', 'android'), false);
    assert.strictEqual(videoNeedsTranscode('av1', 'win32'), false);
    assert.strictEqual(videoNeedsTranscode('vp9', 'win32'), false);
    assert.strictEqual(videoNeedsTranscode('mpeg4', 'android'), true);
    assert.strictEqual(videoNeedsTranscode('', 'android'), false);   // audio-only file
});

test('reading a whole file gets more time the bigger it is', async t => {
    const f = require('node:path').join(require('node:os').tmpdir(), 'echoplay-size-' + process.pid);
    t.after(() => require('node:fs').rmSync(f, { force: true }));
    require('node:fs').writeFileSync(f, 'x');
    assert.strictEqual(await readTimeout(f), 120000);
    t.mock.method(require('node:fs').promises, 'stat', async () => ({ size: 60e9 }));
    assert.strictEqual(await readTimeout(f), 3120000);
});

test('extractSubtitle returns null immediately when the signal is already aborted', async () => {
    assert.strictEqual(await extractSubtitle('no-such-file.mkv', 0, AbortSignal.abort()), null);
});
