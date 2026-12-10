// Live subtitle sources (needs internet; run with npm run test:net). Fails if a source changed its API.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const { media, tmp } = require('../helpers');
const { parse } = require('../../js/metadata.js');
const s = require('../../subtitle-sources');

const TOS = '01_Tears of Steel (2012) 720p.mov';

test('IMDb lookup by title', async () => {
    const r = await s.resolveImdb('Tears of Steel', false);
    assert.deepStrictEqual([r.imdb, r.type], ['tt2285752', 'movie']);
    assert.strictEqual((await s.resolveImdb('Breaking Bad', true)).imdb, 'tt0903747');
});

test('Automatic search finds a Turkish subtitle that already fits the audio', async () => {
    const dir = tmp('net');
    const meta = parse(TOS);
    const r = await s.findSubtitles({ filePath: media(TOS), meta, userDataDir: dir, force: true });
    fs.rmSync(dir, { recursive: true, force: true });
    assert.ok(r.best, `nothing found: ${r.reason} ${r.errors}`);
    assert.strictEqual(r.best.lang, 'tr');
    assert.ok(s.cueTimes(r.best.vtt).length > 50);
    // Scored against this file's speech: fits without shifting
    assert.ok(r.best.audio && r.best.audio.margin >= 0.05 && Math.abs(r.best.audio.offset) < 0.5 && r.best.audio.atZero > 0.5, JSON.stringify(r.best.audio));
});

test('Addic7ed (Gestdown) returns episode subtitles that download', async () => {
    const list = await s.searchGestdown('Breaking Bad', 1, 1);
    assert.ok(list.length > 0, 'no Addic7ed results');
    const r = await s.downloadCandidate(list[0].url, '');
    assert.ok(s.cueTimes(r.vtt).length > 50);
});

test('Addic7ed (Gestdown) finds another language when it is the chosen one', async () => {
    const list = await s.searchGestdown('Breaking Bad', 1, 1, ['de']);
    assert.ok(list.length > 0 && list.every(c => c.lang === 'de'), 'no German Addic7ed results');
});

test('TürkçeAltyazı returns episode subtitles that download', async () => {
    const list = await s.searchTurkceAltyazi({ imdb: 'tt0903747', season: 3, episode: 13 });
    assert.ok(list.length > 0, 'no TürkçeAltyazı results');
    const r = await s.downloadCandidate(list[0].url, '');
    assert.ok(s.cueTimes(r.vtt).length > 50);
});
