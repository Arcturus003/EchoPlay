// Browser extension: which captured stream it opens, and which domain its Referer rule covers.
const { test } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const path = require('node:path');
const { pickStream, rootDomain, isYouTubeVideo, buildDesktopUrl } = require('../../../video-aggregator-extension/shared.js');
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
});

test('extension picks the biggest MP4, not the latest (a short ad)', () => {
    const seen = [
        { url: 'https://cdn.x.com/film.mp4', type: 'mp4', size: 900e6 },
        { url: 'https://ads.x.com/ad.mp4', type: 'mp4', size: 3e6 },
    ];
    assert.strictEqual(pickStream(seen).url, 'https://cdn.x.com/film.mp4');
    assert.strictEqual(pickStream([]), null);
});

test('Referer rule domain keeps country second levels', () => {
    assert.strictEqual(rootDomain('cdn1.site.com'), 'site.com');
    assert.strictEqual(rootDomain('cdn.site.com.tr'), 'site.com.tr');
    assert.strictEqual(rootDomain('a.b.co.uk'), 'b.co.uk');
    assert.strictEqual(rootDomain('cdn.site.tv'), 'site.tv');
    assert.strictEqual(rootDomain('10.0.0.5'), '10.0.0.5');
});

test('YouTube video pages go to the native helper, other YouTube pages do not', () => {
    for (const u of ['https://www.youtube.com/watch?v=abc', 'https://m.youtube.com/watch?v=abc&t=5', 'https://www.youtube.com/shorts/abc', 'https://youtu.be/abc'])
        assert.ok(isYouTubeVideo(u), u);
    for (const u of ['https://www.youtube.com/', 'https://www.youtube.com/results?search_query=x', 'https://notyoutube.com/watch?v=abc', 'https://youtu.be/', 'x'])
        assert.ok(!isYouTubeVideo(u), u);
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
    assert.strictEqual(pickStream(L(['sublist_aud1.txt', 'sublist_2.txt', 'master.txt'])).url, b + 'master.txt');
    for (const n of ['sublist_aud1.txt', 'audio_eng.m3u8', 'aud-2.m3u8']) assert.ok(isAudioOnly(b + n), n);
    for (const n of ['sublist_2.txt', '720p.m3u8', 'laudable.m3u8']) assert.ok(!isAudioOnly(b + n), n);
});

test('desktop hand-off: the helper opens only echoplay://open links', async () => {
    for (const link of ['https://evil.example/', 'file:///C:/Windows/notepad.exe', 'echoplay://open?url=x" & calc', 'echoplay://open?url=x,/select,C:\\Windows', 42])
        assert.match((await ask({ action: 'openDesktop', link })).error, /Geçersiz EchoPlay/, String(link));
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
    assert.match((await ask({ url: 'https://evil.example/watch?v=abc' })).error, /YouTube/);
    assert.match((await ask({ url: 'https://www.youtube.com/watch?v=abc' }, { ECHOPLAY_YTDLP: path.join(__dirname, 'no-such-ytdlp') })).error, /yt-dlp bulunamad/);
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
