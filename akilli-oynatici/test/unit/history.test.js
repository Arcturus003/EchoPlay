const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');

test('streams with the same title and duration resume independently without storing their URLs', async () => {
    const events = {}, preferences = new Map();
    const element = { addEventListener() {}, classList: { add() {}, remove() {} } };
    const video = { duration: 1500, currentTime: 0, addEventListener: (name, fn) => { events[name] = fn; } };
    const page = {
        video, window: { echoHooks: {}, addEventListener() {} },
        document: { getElementById: () => element }, MediaName: {},
        store: { get: (key, fallback) => preferences.get(key) || fallback, set: (key, value) => preferences.set(key, value) },
        currentLocalVideoPath: '', currentMeta: { displayTitle: 'Series' },
        crypto: webcrypto, TextEncoder, formatTime: String, setTimeout() {},
        parsedDialogues: [], currentSubFile: ''
    };
    const script = fs.readFileSync(require.resolve('../../js/history.js'), 'utf8');
    vm.runInNewContext(script + '\ncreateWatchHistory({ store, fb() {}, hideEndCard() {}, onNewMedia() {}, refreshPlaylist() {}, onUserFile() {} });', page);

    const open = async episode => {
        page.videoSrc = 'https://media.example/watch?episode=' + episode + '&token=temporary';
        video.currentTime = 0;
        page.window.echoHooks.onLoadUserVideo(null);
        await events.loadedmetadata();
    };
    await open(1);
    video.currentTime = 400;
    events.pause();
    await open(2);
    assert.equal(video.currentTime, 0);
    video.currentTime = 230;
    events.pause();
    await open(1);
    assert.equal(video.currentTime, 400);
    await open(2);
    assert.equal(video.currentTime, 230);
    assert.equal(Object.keys(preferences.get('echoplay:positions')).length, 2);
    assert.doesNotMatch(JSON.stringify(preferences.get('echoplay:history')), /media\.example|temporary/);
});
