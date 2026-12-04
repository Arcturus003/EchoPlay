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
