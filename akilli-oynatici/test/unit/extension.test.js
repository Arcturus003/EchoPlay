// Browser extension: which captured stream it opens, and what it hands to the desktop app.
const { test } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const path = require('node:path');
const { pickStream, isYouTubeVideo, findVideo, buildDesktopUrl, isAudioOnly } = require('../../../video-aggregator-extension/shared.js');
const HOST = path.resolve(__dirname, '../../../video-aggregator-extension/native-host/host.js');
const { pick } = require(HOST);

test('extension picks the HLS master playlist over media playlists and MP4s', () => {
    const seen = [
        { url: 'https://ads.x.com/pre.mp4', type: 'mp4', size: 2e6 },
        { url: 'https://cdn.x.com/v/master.m3u8', type: 'hls' },
        { url: 'https://cdn.x.com/v/720p.m3u8', type: 'hls' },
    ];
    assert.strictEqual(pickStream(seen).url, 'https://cdn.x.com/v/master.m3u8');
    assert.strictEqual(pickStream(seen.slice(2)).url, 'https://cdn.x.com/v/720p.m3u8');
    // no master: the tallest media playlist, even if an older one
    const media = [{ url: 'https://cdn.x.com/v/1080/a.m3u8', type: 'hls' }, { url: 'https://cdn.x.com/v/360p.m3u8', type: 'hls' }, { url: 'https://cdn.x.com/v/seg-2024.m3u8', type: 'hls' }];
    assert.strictEqual(pickStream(media).url, 'https://cdn.x.com/v/1080/a.m3u8');
    // digits inside a longer number are not a resolution
    const id = [{ url: 'https://cdn.x.com/v/720p.m3u8', type: 'hls' }, { url: 'https://cdn.x.com/v/1080123/360p.m3u8', type: 'hls' }];
    assert.strictEqual(pickStream(id).url, 'https://cdn.x.com/v/720p.m3u8');
});

test('index.m3u8 is used for masters and for each quality: the master above them, else the tallest, never the audio', () => {
    const L = (...paths) => paths.map(p => ({ url: 'https://cdn.x.com/v/' + p + '?t=a/b', type: 'hls' }));
    const name = (...paths) => new URL(pickStream(L(...paths)).url).pathname.slice(3);
    assert.strictEqual(name('master.m3u8', '1080p/index.m3u8', '360p/index.m3u8'), 'master.m3u8');
    assert.strictEqual(name('1080p/index.m3u8', '360p/index.m3u8'), '1080p/index.m3u8');
    assert.strictEqual(name('index.m3u8', '1080p/index.m3u8', '360p/index.m3u8'), 'index.m3u8');
    assert.strictEqual(name('720/index.m3u8', '1080p/stream.m3u8'), '1080p/stream.m3u8');
    assert.strictEqual(name('0/index.m3u8', 'audio/index.m3u8'), '0/index.m3u8');
    assert.strictEqual(name('1080p/index.m3u8', 'audio/master.m3u8'), '1080p/index.m3u8');
    assert.strictEqual(name('film.1080p/playlist.m3u8', 'film.1080p/chunklist_b500.m3u8'), 'film.1080p/playlist.m3u8');
});

test('capture ignores errors and redirects, and slow MP4 checks cannot block tabs or outlive navigation', async () => {
    const event = { addListener() {} }, noop = async () => {};
    let capture, navigate;
    const data = {};
    const chrome = {
        webRequest: { onHeadersReceived: { addListener(fn) { capture = fn; } } },
        tabs: { onUpdated: { addListener(fn) { navigate = fn; } }, onRemoved: event },
        storage: { session: { get: async () => structuredClone(data), set: async v => Object.assign(data, v) },
            local: { get: async () => ({ pageButton: false }) } },
        action: { setBadgeText: noop, setBadgeBackgroundColor: noop, setBadgeTextColor: noop },
        declarativeNetRequest: { updateSessionRules: noop }, runtime: { onMessage: event, onInstalled: event },
        commands: { onCommand: event }, contextMenus: { onClicked: event }
    };
    let finish;
    const pending = new Promise(resolve => { finish = resolve; });
    const script = require('node:fs').readFileSync(path.join(path.dirname(HOST), '../background.js'), 'utf8');
    require('node:vm').runInNewContext(script, { chrome, importScripts() {}, URL, AbortSignal, fetch: () => pending });
    const send = (tabId, name, statusCode) => capture({ tabId, url: 'https://cdn.example/' + name, statusCode });
    const drain = () => new Promise(resolve => setImmediate(resolve));
    send(1, 'old.m3u8', 200);
    send(1, 'slow.mp4', 206);
    navigate(1, { status: 'loading' });
    send(2, 'master.m3u8', 404);
    send(2, 'redirect.m3u8', 302);
    send(2, 'good.m3u8', 200);
    await drain();
    assert.ok(!data.tabVideoUrls[1]);
    assert.deepStrictEqual(Array.from(data.tabVideoUrls[2], v => v.url), ['https://cdn.example/good.m3u8']);
    send(1, 'new.mp4', 206);
    finish({ ok: false });
    await drain();
    assert.deepStrictEqual(Array.from(data.tabVideoUrls[1], v => v.url), ['https://cdn.example/new.mp4']);
    // The address changes without a load: a video fetched just before stays, an old one goes
    data.tabVideoUrls[2][0].ts -= 60000;
    send(2, 'next.m3u8', 200);
    await drain();
    navigate(2, { url: 'https://site.example/episode-2' });
    await drain();
    assert.deepStrictEqual(Array.from(data.tabVideoUrls[2], v => v.url), ['https://cdn.example/next.m3u8']);
});

test('extension picks the biggest MP4, not the latest (a short ad)', () => {
    const seen = [
        { url: 'https://cdn.x.com/film.mp4', type: 'mp4', size: 900e6 },
        { url: 'https://ads.x.com/ad.mp4', type: 'mp4', size: 3e6 },
    ];
    assert.strictEqual(pickStream(seen).url, 'https://cdn.x.com/film.mp4');
    assert.strictEqual(pickStream([]), null);
});

test('YouTube video pages go to the native helper, other YouTube pages do not', () => {
    for (const u of ['https://www.youtube.com/watch?v=abc', 'https://m.youtube.com/watch?v=abc&t=5', 'https://www.youtube.com/shorts/abc', 'https://youtu.be/abc'])
        assert.ok(isYouTubeVideo(u), u);
    for (const u of ['https://www.youtube.com/', 'https://www.youtube.com/results?search_query=x', 'https://notyoutube.com/watch?v=abc', 'https://youtu.be/', 'x'])
        assert.ok(!isYouTubeVideo(u), u);
});

// shared.js alone, without youtube.js, is what the store package has
test('Chrome Web Store edition: a YouTube page gives a message, not a video', async () => {
    assert.deepStrictEqual(await findVideo({ url: 'https://www.youtube.com/watch?v=abc' }), { error: 'errYouTube' });
});

test('every text the extension asks for exists in both languages', () => {
    const fs = require('node:fs'), dir = path.join(path.dirname(HOST), '..');
    const read = (f) => fs.readFileSync(path.join(dir, f), 'utf8');
    const [tr, en] = ['tr', 'en'].map(l => JSON.parse(read(`_locales/${l}/messages.json`)));
    assert.deepStrictEqual(Object.keys(tr), Object.keys(en));
    const used = [['shared.js', /i18n\('(\w+)'\)/g], ['background.js', /i18n\('(\w+)'\)/g], ['popup.js', /i18n\('(\w+)'\)/g],
        ['popup.html', /data-i18n="(\w+)"/g], ['manifest.json', /__MSG_(\w+)__/g], ['native-host/host.js', /'(err[A-Z]\w+)'/g]]
        .flatMap(([f, re]) => [...read(f).matchAll(re)].map(m => m[1]));
    assert.deepStrictEqual([...new Set(used)].sort(), Object.keys(tr).sort());
});

test('YouTube helper prefers the HLS master over muxed and video-only files', () => {
    const formats = [
        { protocol: 'https', url: 'https://v/videoonly', vcodec: 'avc1', acodec: 'none', height: 1080 },
        { protocol: 'https', url: 'https://v/muxed360', vcodec: 'avc1', acodec: 'mp4a', height: 360 },
        { protocol: 'm3u8_native', url: 'https://v/one-variant.m3u8', manifest_url: 'https://m/master.m3u8', vcodec: 'avc1', acodec: 'none' },
    ];
    assert.deepStrictEqual(pick({ title: 'T', formats }), { url: 'https://m/master.m3u8', type: 'hls', title: 'T', sub: null });
    assert.strictEqual(pick({ formats: formats.slice(0, 2) }).url, 'https://v/muxed360');
    assert.ok(pick({ formats: formats.slice(0, 1) }).error, 'video-only would play silent');
});

test('YouTube helper picks Turkish captions first, in json3', () => {
    const j = (u) => [{ ext: 'vtt', url: u + '.vtt' }, { ext: 'json3', url: u + '.json3' }];
    const f = [{ protocol: 'm3u8_native', manifest_url: 'https://m/master.m3u8' }];
    const sub = (subtitles, automatic_captions) => pick({ formats: f, subtitles, automatic_captions }).sub;
    assert.deepStrictEqual(sub({ en: j('en'), tr: j('tr') }, { 'tr-orig': j('asr') }), { url: 'tr.json3', label: 'Türkçe' });
    assert.deepStrictEqual(sub({ live_chat: j('chat') }, { 'tr-orig': j('asr'), tr: j('mt') }), { url: 'asr.json3', label: 'Türkçe (otomatik)' });
    assert.deepStrictEqual(sub({ live_chat: j('chat'), en: j('en') }, { tr: j('mt') }), { url: 'mt.json3', label: 'Türkçe (otomatik çeviri)' });
    assert.deepStrictEqual(sub({ en: j('en') }, {}), { url: 'en.json3', label: 'en' });
    assert.deepStrictEqual(sub({ fr: [j('fr')[0]], en: j('en') }, {}), { url: 'en.json3', label: 'en' });
    assert.strictEqual(sub({ live_chat: j('chat') }, {}), null);
});

// Chrome's framing on stdin/stdout
function ask(message, env) {
    return new Promise((resolve) => {
        const p = spawn(process.execPath, [HOST], { env: { ...process.env, ...env } });
        const out = [];
        p.stdout.on('data', d => out.push(d));
        p.on('close', () => { const b = Buffer.concat(out); resolve(JSON.parse(b.subarray(4, 4 + b.readUInt32LE(0)).toString())); });
        const body = Buffer.from(JSON.stringify(message)); const head = Buffer.alloc(4); head.writeUInt32LE(body.length);
        p.stdin.end(Buffer.concat([head, body]));
    });
}

test('without a master playlist the extension never picks the audio rendition (no picture)', () => {
    const { isAudioOnly } = require('../../../video-aggregator-extension/shared.js');
    const b = 'https://srv12.cdn.example/hls/film.mp4/txt/';
    const L = (names) => names.map(n => ({ url: b + n, type: 'hls' }));
    assert.strictEqual(pickStream(L(['sublist_2.txt', 'sublist_aud1.txt'])).url, b + 'sublist_2.txt');
    assert.strictEqual(pickStream(L(['sublist_aud1.txt'])).url, b + 'sublist_aud1.txt');   // nothing else seen
    const mp4 = { type: 'mp4', url: b + 'episode.mp4' };
    assert.strictEqual(pickStream([...L(['sublist_aud1.txt']), mp4]), mp4);
    assert.strictEqual(pickStream(L(['sublist_aud1.txt', 'sublist_2.txt', 'master.txt'])).url, b + 'master.txt');
    for (const n of ['sublist_aud1.txt', 'audio_eng.m3u8', 'aud-2.m3u8']) assert.ok(isAudioOnly(b + n), n);
    for (const n of ['sublist_2.txt', '720p.m3u8', 'laudable.m3u8']) assert.ok(!isAudioOnly(b + n), n);
});

test('desktop hand-off: the helper opens only echoplay://open links', async () => {
    for (const link of ['https://evil.example/', 'file:///C:/Windows/notepad.exe', 'echoplay://open?url=x" & calc', 'echoplay://open?url=x,/select,C:\\Windows', 42])
        assert.match((await ask({ action: 'openDesktop', link })).error, /^errBadLink$/, String(link));
});

test('desktop hand-off: the registered echoplay command gets the link in place of %1', () => {
    const { protocolCommand } = require(HOST);
    const link = 'echoplay://open?url=https%3A%2F%2Fcdn.example%2Fa.m3u8&type=hls';
    const dev = '\r\nHKEY_CURRENT_USER\\Software\\Classes\\echoplay\\shell\\open\\command\r\n    (Default)    REG_SZ    "C:\\p\\electron.exe" "C:\\Dev Folder\\app" "%1"\r\n';
    assert.deepStrictEqual(protocolCommand(dev, link), { exe: 'C:\\p\\electron.exe', args: ['C:\\Dev Folder\\app', link] });
    const installed = '    (Varsayılan)    REG_SZ    "C:\\Users\\u\\AppData\\Local\\Programs\\echoplay\\EchoPlay.exe" "%1"';
    assert.deepStrictEqual(protocolCommand(installed, link), { exe: 'C:\\Users\\u\\AppData\\Local\\Programs\\echoplay\\EchoPlay.exe', args: [link] });
    assert.strictEqual(protocolCommand('ERROR: not found', link), null);
});

test('openDesktop falls back to Windows protocol activation when the registry has no EchoPlay', () => {
    const { launchCommand } = require(HOST);
    const link = 'echoplay://open?url=https%3A%2F%2Fa%2Fb.m3u8&title=x&t=1';
    assert.deepStrictEqual(launchCommand('ERROR: The system was unable to find the specified registry key', link), { exe: 'explorer.exe', args: [link] });
    const installed = '    (Default)    REG_SZ    "C:\\Users\\u\\AppData\\Local\\Programs\\echoplay\\EchoPlay.exe" "%1"';
    assert.deepStrictEqual(launchCommand(installed, link), { exe: 'C:\\Users\\u\\AppData\\Local\\Programs\\echoplay\\EchoPlay.exe', args: [link] });
});

test('YouTube helper answers over native messaging and runs yt-dlp only for YouTube', async () => {
    assert.match((await ask({ url: 'https://evil.example/watch?v=abc' })).error, /^onlyYouTube$/);
    assert.match((await ask({ url: 'https://www.youtube.com/watch?v=abc' }, { ECHOPLAY_YTDLP: path.join(__dirname, 'no-such-ytdlp') })).error, /^noYtdlp$/);
});

test('buildDesktopUrl encodes stream URL, site referer, title and YouTube subtitle into echoplay://', () => {
    const u = new URL(buildDesktopUrl(
        { url: 'https://anime.example/ep/1', title: 'Dr. Stone 1. Bölüm' },
        'https://cdn.example/master.m3u8?t=1',
        'hls',
        { url: 'https://www.youtube.com/api/timedtext?fmt=json3', label: 'Türkçe' }
    ));
    assert.strictEqual(u.protocol, 'echoplay:');
    assert.strictEqual(u.searchParams.get('url'), 'https://cdn.example/master.m3u8?t=1');
    assert.strictEqual(u.searchParams.get('type'), 'hls');
    assert.strictEqual(u.searchParams.get('referer'), 'https://anime.example');
    assert.strictEqual(u.searchParams.get('title'), 'Dr. Stone 1. Bölüm');
    assert.strictEqual(u.searchParams.get('ytSub'), 'https://www.youtube.com/api/timedtext?fmt=json3');
    assert.strictEqual(u.searchParams.get('ytSubLabel'), 'Türkçe');
});

test('buildDesktopUrl prefers the origin that loaded the stream (embedded player) over the page', () => {
    const u = new URL(buildDesktopUrl({ url: 'https://anime.example/ep/1', title: 'x' }, 'https://cdn.example/v.m3u8', 'hls', null, 'https://player.example'));
    assert.strictEqual(u.searchParams.get('referer'), 'https://player.example');
});

test('a parent playlist only beats the highest stream when it actually lists variants', async () => {
    const streams = ['index.m3u8', '1080p/video.m3u8'].map(p => ({ type: 'hls', url: 'https://cdn.example/' + p }));
    let manifest = '#EXTM3U\n#EXTINF:4,\npart.ts', rules;
    const chrome = { runtime: { id: 'test' }, storage: { session: { get: async () => ({ tabVideoUrls: { 1: streams } }) } },
        declarativeNetRequest: { updateSessionRules: async r => { rules = r.addRules; } } };
    const script = require('node:fs').readFileSync(path.join(path.dirname(HOST), '../shared.js'), 'utf8');
    const find = require('node:vm').runInNewContext(script + '\nfindVideo', {
        chrome, URL, AbortSignal, fetch: async () => ({ ok: true, text: async () => manifest })
    });
    const tab = { id: 1, url: 'https://page.example/' };
    assert.strictEqual(await find(tab), streams[1]);
    manifest = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=123\n1080p/video.m3u8';
    assert.strictEqual(await find(tab), streams[0]);
    assert.strictEqual(rules.length, 0);
});

test('overlapping HLS probes each keep their site rule until the response arrives', async () => {
    const tabs = [{ id: 1, url: 'https://first.example/' }, { id: 2, url: 'https://second.example/' }];
    const urls = ['https://cdn.example/first/720p.m3u8', 'https://cdn.example/second/720p.m3u8'];
    const tabVideoUrls = {
        1: [{ type: 'hls', url: urls[0] }],
        2: [{ type: 'hls', url: urls[1] }]
    };
    const firstStarted = Promise.withResolvers();
    const releaseFirst = Promise.withResolvers();
    const observed = [];
    let referer = '';
    const chrome = {
        runtime: { id: 'test' },
        storage: { session: { get: async () => ({ tabVideoUrls }) } },
        declarativeNetRequest: { updateSessionRules: async ({ addRules }) => {
            referer = addRules[0]?.action.requestHeaders[0].value || '';
        } }
    };
    const script = require('node:fs').readFileSync(path.join(path.dirname(HOST), '../shared.js'), 'utf8');
    const find = require('node:vm').runInNewContext(script + '\nfindVideo', {
        chrome, URL, AbortSignal,
        fetch: async url => {
            if (url.includes('/first/')) {
                firstStarted.resolve();
                await releaseFirst.promise;
            }
            observed.push([url, referer]);
            return { ok: true, text: async () => '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=123\n720p.m3u8' };
        }
    });
    const first = find(tabs[0]);
    await firstStarted.promise;
    const second = find(tabs[1]);
    await new Promise(setImmediate);
    releaseFirst.resolve();
    const results = await Promise.all([first, second]);
    const masters = urls.map(url => url.replace('720p.m3u8', 'master.m3u8'));
    assert.deepStrictEqual(results.map(r => r.url), masters);
    assert.deepStrictEqual(observed, [[masters[0], tabs[0].url], [masters[1], tabs[1].url]]);
    assert.strictEqual(referer, '');
});

test('a stream cut into .mp4 pieces is not checked piece by piece; big files are kept, and never push the playlist out', async () => {
    const event = { addListener() {} }, noop = async () => {}, data = {};
    let capture;
    const chrome = {
        webRequest: { onHeadersReceived: { addListener(fn) { capture = fn; } } }, tabs: { onUpdated: event, onRemoved: event },
        storage: { session: { get: async () => structuredClone(data), set: async v => Object.assign(data, structuredClone(v)) },
            local: { get: async () => ({ pageButton: false }) } },
        action: { setBadgeText: noop, setBadgeBackgroundColor: noop, setBadgeTextColor: noop },
        declarativeNetRequest: { updateSessionRules: noop }, runtime: { onMessage: event, onInstalled: event },
        commands: { onCommand: event }, contextMenus: { onClicked: event }
    };
    const script = require('node:fs').readFileSync(path.join(path.dirname(HOST), '../background.js'), 'utf8');
    require('node:vm').runInNewContext(script, { chrome, importScripts() {}, URL, AbortSignal, isAudioOnly, fetch: async () => { checks++; return { ok: false }; } });
    let checks = 0;
    const see = async (name, size) => {
        capture({ tabId: 1, url: 'https://cdn.example/v/' + name, statusCode: 200, responseHeaders: [{ name: 'Content-Length', value: String(size) }] });
        await new Promise(resolve => setImmediate(resolve));
    };
    await see('master.m3u8', 900);
    for (let i = 0; i < 60; i++) await see(`piece-${i}.mp4`, 9e5);
    assert.deepStrictEqual([checks, data.tabVideoUrls[1].length], [0, 1]);
    for (let i = 0; i < 60; i++) await see(`seg-${i}.mp4`, 30e6);
    const list = data.tabVideoUrls[1];
    assert.strictEqual(list.length, 50);
    assert.strictEqual(pickStream(list).url, 'https://cdn.example/v/master.m3u8');
    assert.strictEqual(list.at(-1).url, 'https://cdn.example/v/seg-59.mp4');
});

test('YouTube SPA navigation injects the open pill on URL change without waiting for complete', async () => {
    const event = { addListener() {} }, noop = async () => {}, injected = [];
    let navigate;
    const chrome = {
        webRequest: { onHeadersReceived: event },
        tabs: { onUpdated: { addListener(fn) { navigate = fn; } }, onRemoved: event },
        storage: { session: { get: async () => ({}), set: noop }, local: { get: async () => ({ pageButton: true }) } },
        action: { setBadgeText: noop, setBadgeBackgroundColor: noop, setBadgeTextColor: noop },
        declarativeNetRequest: { updateSessionRules: noop }, runtime: { onMessage: event, onInstalled: event },
        commands: { onCommand: event }, contextMenus: { onClicked: event },
        scripting: { executeScript: async (args) => { injected.push(args); } }
    };
    const script = require('node:fs').readFileSync(path.join(path.dirname(HOST), '../background.js'), 'utf8');
    require('node:vm').runInNewContext(script, { chrome, importScripts() {}, URL, AbortSignal, isYouTubeVideo, youTubeStream() {} });
    navigate(7, { url: 'https://www.youtube.com/watch?v=abc' }, { id: 7, url: 'https://www.youtube.com/watch?v=abc' });
    await new Promise(resolve => setImmediate(resolve));
    assert.strictEqual(injected.length, 1);
    assert.strictEqual(injected[0].target.tabId, 7);
});
