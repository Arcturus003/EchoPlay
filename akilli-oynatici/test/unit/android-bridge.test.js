// window.electronAPI on Android: the renderer's calls go to the Node side as { id, method, args } on 'rpc'.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const vm = require('node:vm');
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
    ch.emit('event', { name: 'ready', data: { fileBase: 'http://127.0.0.1:1/file/t/' } });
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

test('saveState reports a failed write', async () => {
    const ch = fakeChannel();
    const api = createAndroidApi(ch);
    ch.emit('event', { name: 'ready', data: {} });
    const result = api.saveState({ positions: {} }, true);
    assert.deepStrictEqual(ch.sent[0].payload.method, 'state-save');
    ch.emit('rpc', { id: 1, ok: false, error: 'disk full' });
    await assert.rejects(result, /disk full/);
});

test('calls made before Node is ready wait for it', () => {
    const ch = fakeChannel();
    const api = createAndroidApi(ch);
    api.probeMedia('/a.mkv');
    assert.strictEqual(ch.sent.length, 0);
    ch.emit('event', { name: 'ready', data: {} });
    assert.strictEqual(ch.sent.length, 1);
    ch.emit('rpc', { id: 1, ok: true });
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
    ch.emit('rpc', { id: 1, ok: true });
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

test('cold open waits for the server address, and a second ready does not reopen the file', () => {
    const ch = fakeChannel(), api = createAndroidApi(ch), urls = [];
    api.onOpenExternalFile(p => urls.push(api.toFileUrl(p)));
    api.openPath('/sdcard/a #1%.mp4');
    assert.deepStrictEqual(urls, []);
    for (let i = 0; i < 2; i++) ch.emit('event', { name: 'ready', data: { fileBase: 'http://127.0.0.1:9/file/t/' } });
    assert.deepStrictEqual(urls, ['http://127.0.0.1:9/file/t/sdcard/a%20%231%25.mp4']);
});

test('cold open before onOpenExternalFile is registered waits until the listener attaches', () => {
    const ch = fakeChannel(), api = createAndroidApi(ch), opened = [];
    ch.emit('event', { name: 'ready', data: { fileBase: 'http://127.0.0.1:9/file/t/' } });
    api.openPath('/sdcard/early.mkv');
    api.onOpenExternalFile(p => opened.push(p));
    assert.deepStrictEqual(opened, ['/sdcard/early.mkv']);
});

test('events reach the open-file listener; paths become Node file URLs', () => {
    const ch = fakeChannel();
    const api = createAndroidApi(ch);
    ch.emit('event', { name: 'ready', data: { fileBase: 'http://127.0.0.1:9/file/t/' } });
    let opened = null;
    api.onOpenExternalFile(p => { opened = p; });
    ch.emit('event', { name: 'open-external-file', data: '/sdcard/a b.mkv' });
    assert.strictEqual(opened, '/sdcard/a b.mkv');
    assert.strictEqual(api.toFileUrl('/sdcard/a b.mkv'), 'http://127.0.0.1:9/file/t/sdcard/a%20b.mkv');
    assert.strictEqual(api.platform, 'android');
    assert.strictEqual(api.getPathForFile({ __androidPath: '/sdcard/x.mkv' }), '/sdcard/x.mkv');
    assert.strictEqual(api.getPathForFile({}), '');
});

test('lost requests expire before startup and after a same-boot ping', async () => {
    const ch = fakeChannel();
    const ping = () => ch.emit('event', { name: 'ready', data: { boot: 'A' } });
    const api = createAndroidApi(ch, { timeoutMs: 5, deadlineMs: 30, restartNode: ping });
    await assert.rejects(api.loadState(), /timed out/);
    ping();
    await assert.rejects(api.loadState(), /timed out/);
    ch.emit('event', { name: 'ready', data: { boot: 'B' } });
    assert.strictEqual(ch.sent.length, 1);
});

test('picker grants expire without changing history keys, plain replies bypass byte decoding', async () => {
    const ch = fakeChannel(), api = createAndroidApi(ch);
    ch.emit('event', { name: 'ready', data: {} });
    for (let i = 0; i < 5; i++) api.registerStreamUrl('content://p/' + i, 'stream-' + i);
    assert.equal(api.hasStreamUrl('content://p/0'), false);
    const probe = api.probeMedia('content://p/4');
    assert.equal(ch.sent[0].payload.args[0], 'stream-4');
    const meta = { audioTracks: [] };
    ch.emit('rpc', { id: 1, ok: true, value: meta });
    assert.strictEqual(await probe, meta);
});

test('copied cloud files keep a reopenable URI while requests use the current local copy', async () => {
    const calls = [], opened = [];
    const base = 'http://127.0.0.1:9/file/t/';
    const firstUri = 'content://cloud/a', secondUri = 'content://cloud/b';
    const first = firstUri + '#/01.mkv', second = secondUri + '#/01.mkv';
    const legacyDir = '/cache/picked/688cc344-e967-30ad-a2c8-a58f6885b841';
    const old = legacyDir + '/01.mkv', other = '/sdcard/video.mp4';
    const orphan = '/cache/picked/4a990ab7-cdea-3a0b-a419-d25fc307e708/02.mkv';
    let selected = first, message;
    const info = (virtualPath, copyPath) => ({ virtualPath, copyPath });
    const context = {
        Capacitor: {
            getPlatform: () => 'android',
            nativeCallback: (plugin, _method, _params, cb) => { if (plugin === 'Nodejs') message = cb; },
            nativePromise: async (plugin, method, params) => {
                calls.push({ plugin, method, params });
                if (method === 'hasAllFilesAccess') return { value: true, allFiles: true };
                if (method === 'pickFolder') return { path: '/storage/emulated/0/Movies/Series' };
                if (method === 'pickFile') return info(selected, selected === first ? '/cache/a/01.mkv' : '/cache/b/01.mkv');
                if (method === 'openContentUri') return info(firstUri + '#/renamed.mkv', '/cache/reopened/01.mkv');
                if (method === 'pickedGrants') return { [legacyDir]: firstUri };
                if (plugin === 'Nodejs' && params.eventName === 'rpc') {
                    const { id, method: rpc } = params.args[0];
                    const value = rpc === 'state-load' ? {
                        positions: { [old]: 93, [other]: 10, [orphan]: 55 },
                        history: [{ key: old, path: old }, { key: other, path: other }, { key: orphan, path: orphan }],
                        subs: { [old]: { offset: 2 } }, folders: [{ last: { key: old } }]
                    } : true;
                    queueMicrotask(() => message({ eventName: 'rpc', args: [{ id, ok: true, value }] }));
                }
            }
        },
        document: { addEventListener() {} },
        setTimeout, clearTimeout
    };
    vm.runInNewContext(fs.readFileSync(require.resolve('../../js/android-bridge.js'), 'utf8'), context);
    const api = context.electronAPI;
    api.onOpenExternalFile(key => opened.push([key, api.toFileUrl(key)]));
    message({ eventName: 'event', args: [{ name: 'ready', data: { fileBase: base } }] });
    const state = await api.loadState();
    assert.equal(await api.pickFolder(), '/storage/emulated/0/Movies/Series');
    assert.equal(state.positions[first], 93);
    assert.equal(state.positions[other], 10);
    assert.equal(state.positions[orphan], 55);
    assert.equal(state.positions[old], undefined);
    assert.equal(state.history[0].key, first);
    assert.equal(state.history[0].path, first);
    assert.equal(state.history[2].path, orphan);
    assert.equal(state.subs[first].offset, 2);
    assert.equal(state.folders[0].last.key, first);

    await api.openPath(await api.pickFile());
    selected = second;
    await api.openPath(await api.pickFile());
    await api.openPath(state.history[0].path);
    assert.deepStrictEqual(opened, [
        [first, base + 'cache/a/01.mkv'], [second, base + 'cache/b/01.mkv'], [first, base + 'cache/reopened/01.mkv']
    ]);
    assert.deepStrictEqual(calls.filter(c => c.method === 'openContentUri').map(c => c.params.uri), [firstUri]);
    assert.equal(calls.find(c => c.method === 'openContentUri').params.cachedName, '01.mkv');
    await api.probeMedia(first);
    assert.equal(calls.at(-1).params.args[0].args[0], '/cache/reopened/01.mkv');
    assert.equal(await api.resetAll(), true);
    assert.equal(calls.at(-2).method, 'clearPickedCache');
    assert.equal(calls.at(-1).params.args[0].method, 'reset-all-data');
    assert.notEqual(api.toFileUrl(first), base + 'cache/reopened/01.mkv');
});
