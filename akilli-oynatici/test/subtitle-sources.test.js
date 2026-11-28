// Run: node test/subtitle-sources.test.js   (needs bin/ffmpeg.exe, sandbox-test videos, network)
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const s = require('../subtitle-sources');

const vids = path.join(__dirname, '..', '..', 'sandbox-test', 'test-videos');
const video = path.join(vids, '1_TearsOfSteel_H264_AAC.mp4');

(async () => {
    // Pure helpers
    assert.deepStrictEqual(s.cueTimes(s.toVtt('1\n00:00:01,500 --> 00:00:02,000\nhi\n')), [[1.5, 2]]);
    const ranked = s.rankCandidates([
        { lang: 'en', release: 'Show S01E01 WEB', downloads: 900, hashMatch: false },
        { lang: 'tr', release: '[SubsPlease] Show - 01 (1080p)', downloads: 10, hashMatch: false },
        { lang: 'tr', release: 'other', downloads: 5, hashMatch: true }
    ], '[SubsPlease] Show - 01 (1080p).mkv');
    assert.strictEqual(ranked[0].hashMatch, true, 'hash match ranks first');
    assert.strictEqual(ranked[1].release.startsWith('[SubsPlease]'), true, 'release match beats downloads');

    // Audio alignment on a real clip: the synced file fits at ~0, the +3 s file needs ~-3 s
    if (fs.existsSync(video)) {
        const synced = s.toVtt(fs.readFileSync(path.join(vids, 'TearsOfSteel_Turkce_Senkronlu.srt'), 'utf8'));
        const shifted = s.toVtt(fs.readFileSync(path.join(vids, 'TearsOfSteel_Turkce_KAYMIS_3sn_Testi.srt'), 'utf8'));
        const a = await s.scoreSubtitle(video, synced);
        const b = await s.scoreSubtitle(video, shifted);
        console.log('synced', a, 'shifted', b);
        assert.ok(Math.abs(a.offset) <= 0.5, 'synced offset near 0');
        assert.ok(Math.abs(b.offset + 3) <= 0.6, 'shifted offset near -3');
        assert.ok(a.atZero > b.atZero, 'synced fits better without shifting');
    }

    // Live sources
    const r = await s.findSubtitles({ filePath: null, meta: { title: 're zero', season: 1, episode: 1 } });
    console.log('re zero:', r.best && [r.best.source, r.best.lang, r.best.release], r.candidates.length, r.errors);
    assert.ok(r.best && r.best.lang === 'tr' && r.best.vtt.includes('-->'), 'Turkish Re:Zero subtitle found');
    const m = await s.findSubtitles({ filePath: video, meta: { title: 'Tears of Steel', season: 0, episode: 0 } });
    console.log('tears of steel:', m.best && [m.best.source, m.best.lang, m.best.release, m.best.audio], m.candidates.length, m.errors);
    assert.ok(m.best, 'movie subtitle found');
    const g = await s.searchGestdown('Breaking Bad', 1, 1);
    assert.ok(g.length > 0 && g[0].url.startsWith('https://api.gestdown.info/'), 'Gestdown returns candidates');
    const gv = await s.downloadCandidate(g[0].url, null);
    assert.ok(gv.vtt.startsWith('WEBVTT') && gv.vtt.includes('-->'), 'Gestdown download converts to VTT');
    console.log('OK');
})().catch(e => { console.error(e); process.exit(1); });
