// Browser extension: which captured stream it opens, and which domain its Referer rule covers.
const { test } = require('node:test');
const assert = require('node:assert');
const { pickStream, rootDomain } = require('../../../video-aggregator-extension/shared.js');

test('extension picks the HLS master playlist over media playlists and MP4s', () => {
    const seen = [
        { url: 'https://ads.x.com/pre.mp4', type: 'mp4', size: 2e6 },
        { url: 'https://cdn.x.com/v/master.m3u8', type: 'hls' },
        { url: 'https://cdn.x.com/v/720p.m3u8', type: 'hls' },
    ];
    assert.strictEqual(pickStream(seen).url, 'https://cdn.x.com/v/master.m3u8');
    assert.strictEqual(pickStream(seen.slice(2)).url, 'https://cdn.x.com/v/720p.m3u8');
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
