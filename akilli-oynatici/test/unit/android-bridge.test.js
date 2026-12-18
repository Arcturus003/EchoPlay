// window.electronAPI on Android: the renderer's calls go to the Node side as { id, method, args } on 'rpc'.
const test = require('node:test');
const assert = require('node:assert');
const { createAndroidApi } = require('../../js/android-bridge.js');

// A fake Capacitor/Node channel: records what is sent, lets the test answer
function fakeChannel() {
    const sent = [], handlers = {};
    return {
        sent,
        send: (name, payload) => sent.push({ name, payload }),
        on: (name, cb) => { handlers[name] = cb; },
        emit: (name, payload) => handlers[name] && handlers[name](payload)
    };
}

test('a call is sent as an rpc request and an error reply rejects it', async () => {
    const ch = fakeChannel();
    const api = createAndroidApi(ch);
    ch.emit('event', { name: 'ready', data: { fileBase: 'http://127.0.0.1:1/file?token=t&path=' } });
    const p = api.probeMedia('/x.mkv');
    assert.deepStrictEqual(ch.sent[0], { name: 'rpc', payload: { id: 1, method: 'probe-media', args: ['/x.mkv'] } });
    ch.emit('rpc', { id: 1, ok: false, error: 'boom' });
    await assert.rejects(p, /boom/);
});

test('a reply resolves its call, bytes come back as Uint8Array', async () => {
    const ch = fakeChannel();
    const api = createAndroidApi(ch);
    ch.emit('event', { name: 'ready', data: {} });
    const p = api.extractAss('/x.mkv', 0);
    ch.emit('rpc', { id: 1, ok: true, value: { ass: 'A', fonts: [{ __b64: 'AQID' }] } });
    const r = await p;
    assert.strictEqual(r.ass, 'A');
    assert.ok(r.fonts[0] instanceof Uint8Array);
    assert.deepStrictEqual([...r.fonts[0]], [1, 2, 3]);
});

test('saveState is sent at once without waiting for a reply', () => {
    const ch = fakeChannel();
    const api = createAndroidApi(ch);
    ch.emit('event', { name: 'ready', data: {} });
    assert.strictEqual(api.saveState({ positions: {} }, true), true);
    assert.deepStrictEqual(ch.sent[0].payload.method, 'state-save');
});

test('calls made before Node is ready wait for it', () => {
    const ch = fakeChannel();
    const api = createAndroidApi(ch);
    api.probeMedia('/a.mkv');
    assert.strictEqual(ch.sent.length, 0);
    ch.emit('event', { name: 'ready', data: {} });
    assert.strictEqual(ch.sent.length, 1);
});

test('no reply in time: restartNode is called; a restarted Node gets the request again', async () => {
    const ch = fakeChannel();
    let restarts = 0;
    const api = createAndroidApi(ch, { timeoutMs: 30, restartNode: () => { restarts++; } });
    ch.emit('event', { name: 'ready', data: { boot: 'A' } });
    api.probeMedia('/a.mkv');
    await new Promise(r => setTimeout(r, 60));
    assert.strictEqual(restarts, 1);
    ch.emit('event', { name: 'ready', data: { boot: 'B' } });   // a new Node process
    const rpc = ch.sent.filter(s => s.name === 'rpc');
    assert.strictEqual(rpc.length, 2);
    assert.strictEqual(rpc[1].payload.id, rpc[0].payload.id);
});

test('a slow call is not sent twice while the same Node is alive', async () => {
    const ch = fakeChannel();
    const api = createAndroidApi(ch, { timeoutMs: 30, restartNode: () => ch.emit('event', { name: 'ready', data: { boot: 'A' } }) });
    ch.emit('event', { name: 'ready', data: { boot: 'A' } });
    const p = api.scoreSubtitle('/a.mkv', 'WEBVTT', 0);
    await new Promise(r => setTimeout(r, 100));
    assert.strictEqual(ch.sent.filter(s => s.name === 'rpc').length, 1);
    ch.emit('rpc', { id: 1, ok: true, value: [] });
    assert.deepStrictEqual(await p, []);
});

test('events reach the open-file listener; paths become Node file URLs', () => {
    const ch = fakeChannel();
    const api = createAndroidApi(ch);
    ch.emit('event', { name: 'ready', data: { fileBase: 'http://127.0.0.1:9/file?token=t&path=' } });
    let opened = null;
    api.onOpenExternalFile(p => { opened = p; });
    ch.emit('event', { name: 'open-external-file', data: '/sdcard/a b.mkv' });
    assert.strictEqual(opened, '/sdcard/a b.mkv');
    assert.strictEqual(api.toFileUrl('/sdcard/a b.mkv'), 'http://127.0.0.1:9/file?token=t&path=%2Fsdcard%2Fa%20b.mkv');
    assert.strictEqual(api.platform, 'android');
    assert.strictEqual(api.getPathForFile({ __androidPath: '/sdcard/x.mkv' }), '/sdcard/x.mkv');
    assert.strictEqual(api.getPathForFile({}), '');
});
