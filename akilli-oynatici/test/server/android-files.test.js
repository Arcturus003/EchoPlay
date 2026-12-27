// The Android file server (android-node/main.js), run here with a stand-in for the Capacitor bridge.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { APP, tmp } = require('../helpers');

// `body` runs once the server is up, with file(name) = its address there; what it returns comes back
function onServer(dir, body) {
    // In the APK the Node files sit next to main.js; its "./x.js" are the app's own files here
    const script = `
        const Module = require('node:module'), http = require('node:http'), path = require('node:path'), fs = require('node:fs');
        const [app, dir] = process.argv.slice(1), load = Module._load;
        const get = (url) => new Promise((ok, no) => http.get(url, r => { let b = ''; r.on('data', c => b += c).on('end', () => ok([r.statusCode, b])); }).on('error', no));
        const post = async (_, e) => {
            if (!e.data || !e.data.fileBase) return;
            const { createAndroidApi } = require(path.join(app, 'js/android-bridge.js'));
            const handlers = {};
            const api = createAndroidApi({ on(name, cb) { handlers[name] = cb; } });
            handlers.event(e);
            const file = (n) => api.toFileUrl(path.join(dir, n).split(path.sep).join('/')), port = new URL(e.data.fileBase).port;
            console.log('RESULT' + JSON.stringify(await (async () => { ${body} })()));
            process.exit(0);
        };
        Module._load = function (name, parent, main) {
            if (name === 'bridge') return { app: { datadir: () => dir }, channel: { on() {}, post } };
            if (/^\\.\\/(stream-server|handlers|media-tools)\\.js$/.test(name) && /android-node/.test(parent.filename)) name = path.join(app, name);
            return load.call(this, name, parent, main);
        };
        require(path.join(app, 'android-node', 'main.js'));`;
    const r = spawnSync(process.execPath, ['-e', script, APP, dir], { encoding: 'utf8', timeout: 20000 });
    fs.rmSync(dir, { recursive: true, force: true });
    const line = r.stdout.split('\n').find(l => l.startsWith('RESULT'));
    assert.ok(line, r.stderr);
    return JSON.parse(line.slice(6));
}

test('Android file server: an empty file and a malformed address do not take Node down', () => {
    const dir = tmp('android');
    fs.writeFileSync(path.join(dir, 'empty.srt'), '');
    fs.writeFileSync(path.join(dir, 'a.srt'), 'abc');
    assert.deepStrictEqual(onServer(dir, `return [await get(file('empty.srt')), await get({ host: '127.0.0.1', port, path: '//' }), await get(file('a.srt'))];`),
        [[200, ''], [400, ''], [200, 'abc']]);
});

test('Android file server: relative HLS playlists and segments retain the token', () => {
    const dir = tmp('android');
    fs.mkdirSync(path.join(dir, '720p'));
    fs.writeFileSync(path.join(dir, 'master.m3u8'), '720p/index.m3u8');
    fs.writeFileSync(path.join(dir, '720p', 'index.m3u8'), '../part%201.ts?x=1');
    fs.writeFileSync(path.join(dir, 'part 1.ts'), 'segment');
    assert.deepStrictEqual(onServer(dir, `
        const master = file('master.m3u8');
        const child = new URL((await get(master))[1], master);
        const part = new URL((await get(child))[1], child);
        return [await get(part), await get(new URL('/file/invalid/part.ts', child)), await get(file('a') + '%')];
    `), [[200, 'segment'], [403, ''], [400, '']]);
});

test('Android file server: a dropped request (every seek is one) closes its file', () => {
    const dir = tmp('android');
    fs.writeFileSync(path.join(dir, 'big.mkv'), Buffer.alloc(30e6));
    const left = onServer(dir, `
        let open = 0; const o = fs.open, c = fs.close;
        fs.open = (p, ...a) => { const cb = a.pop(); return o.call(fs, p, ...a, (e, fd) => { if (!e) open++; cb(e, fd); }); };
        fs.close = (fd, cb) => { open--; return c.call(fs, fd, cb); };
        await Promise.all(Array.from({ length: 10 }, () => new Promise(ok => {
            const q = http.get(file('big.mkv'), { agent: false }, r => { r.once('data', () => { q.destroy(); ok(); }); r.on('error', () => {}); });
            q.on('error', () => {});
        })));
        await new Promise(r => setTimeout(r, 1500));
        return open;`);
    assert.strictEqual(left, 0);
});
