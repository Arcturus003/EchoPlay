// Run: node test/subtitle-sources.test.js   (needs bin/ffmpeg.exe, sandbox-test videos, network)
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const s = require('../subtitle-sources');

// Test set from scripts/test-media.js; official Blender subtitles are the timing ground truth
const vids = path.join(__dirname, '..', '..', 'sandbox-test', 'test-videos');
const video = path.join(vids, '01_Tears of Steel (2012) 720p.mov');
const sintel = path.join(vids, '02_Sintel (2010) 720p.mkv');
const { execFileSync } = require('node:child_process');
const shiftVtt = (vtt, k, d) => s.toVtt(s.cueTimes(vtt).map(([a, b], i) => `${i + 1}\n${ts(a * k + d)} --> ${ts(b * k + d)}\nx\n`).join('\n'));
const ts = (x) => { const ms = Math.round(Math.max(0, x) * 1000); return `${String(Math.floor(ms / 3600000)).padStart(2, '0')}:${String(Math.floor(ms % 3600000 / 60000)).padStart(2, '0')}:${String(Math.floor(ms % 60000 / 1000)).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`; };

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

    // Audio alignment against official subtitles. No silent skip: missing media is a failure.
    assert.ok(fs.existsSync(video) && fs.existsSync(sintel), 'test media missing: run npm run test-media');
    const synced = s.toVtt(fs.readFileSync(path.join(vids, '01_Tears of Steel (2012) 720p.en.srt'), 'utf8'));
    const shifted = s.toVtt(fs.readFileSync(path.join(vids, '01_Tears of Steel (2012) 720p.en.KAYMIS+3sn.srt'), 'utf8'));
    const a = await s.scoreSubtitle(video, synced);
    const b = await s.scoreSubtitle(video, shifted);
    console.log('ToS synced', a, '| +3 s', b);
    assert.ok(Math.abs(a.offset) <= 0.2 && a.scale === 1 && a.margin >= 0.05, 'synced: no change, confident');
    assert.ok(Math.abs(b.offset + 3) <= 0.2 && b.margin >= 0.05, '+3 s file: -3 s');
    assert.ok(a.atZero > b.atZero, 'synced fits better without shifting');
    for (const d of [-100, 45]) {
        const r = await s.scoreSubtitle(video, shiftVtt(synced, 1, d));
        assert.ok(Math.abs(r.offset + d) <= 0.2, `shift ${d} s recovered (got ${r.offset})`);
    }
    const drift = await s.scoreSubtitle(video, shiftVtt(synced, 25 / 23.976, 0));   // PAL-timed subtitle on film video
    console.log('ToS 25->23.976 fps', drift);
    assert.ok(Math.abs(drift.scale - 23.976 / 25) < 0.002 && Math.abs(drift.offset) <= 0.35, 'frame-rate drift corrected');

    // Sintel: music-heavy, few lines. Plain band energy aligned it 30 s off; RNNoise must keep it within 0.5 s
    const sintelEn = s.toVtt(execFileSync(path.join(__dirname, '..', 'bin', 'ffmpeg.exe'), ['-v', 'error', '-i', sintel, '-map', '0:s:1', '-f', 'srt', '-'], { encoding: 'utf8' }));
    const si = await s.scoreSubtitle(sintel, sintelEn);
    const si12 = await s.scoreSubtitle(sintel, shiftVtt(sintelEn, 1, 12));
    console.log('Sintel synced', si, '| +12 s', si12);
    assert.ok(Math.abs(si.offset) <= 0.5 && si.margin >= 0.05, 'Sintel synced within 0.5 s');
    assert.ok(Math.abs(si12.offset + 12) <= 0.5, 'Sintel +12 s recovered');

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
