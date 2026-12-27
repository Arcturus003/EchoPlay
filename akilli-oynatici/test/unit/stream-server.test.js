// Binary lookup: on Android the APK ships ffmpeg as lib<name>.so in the native library dir.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { getBinaryPath, videoNeedsTranscode, restrictedInputArgs } = require('../../stream-server.js');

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
    assert.strictEqual(videoNeedsTranscode('vp9', 'win32'), true);
    assert.strictEqual(videoNeedsTranscode('mpeg4', 'android'), true);
    assert.strictEqual(videoNeedsTranscode('', 'android'), false);   // audio-only file
});
