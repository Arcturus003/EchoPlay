// Audio/video sync of the exact stream the player gets, and the audio-based subtitle alignment.
// The official subtitle is timed to the picture, so aligning it against the stream's speech tells
// how late the speech is. File 11 has its audio deliberately 2 s late.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { media, tmp } = require('../helpers');
const ss = require('../../stream-server');
const s = require('../../subtitle-sources');

const BROKEN = '11_ToS klip - SES 2sn GEC (bozuk).mkv';
const GOOD = '03_ToS klip - H264 + AC3 5.1 + 3 gomulu altyazi.mkv';
const HEVC = '04_ToS klip - HEVC 10bit + EAC3.mkv';
const SRT = '11_ToS klip - SES 2sn GEC (bozuk).en.srt';
const TOLERANCE = 0.5;   // this clip's subtitles lead the speech by ~0.3 s
let dir;

before(async () => { await ss.startServer(); dir = tmp('avsync'); });
after(() => { ss.stopServer(); fs.rmSync(dir, { recursive: true, force: true }); });

// Saves the first ~100 MB of a stream; resolves with X-Media-Start
const grab = (url, out) => new Promise((resolve, reject) => {
    http.get(url, (res) => {
        const f = fs.createWriteStream(out);
        let bytes = 0;
        res.on('data', c => { bytes += c.length; f.write(c); if (bytes > 100e6) { res.destroy(); f.end(); } });
        res.on('end', () => f.end());
        f.on('finish', () => resolve(parseFloat(res.headers['x-media-start'])));
    }).on('error', reject);
});
// Moves SRT times onto a stream that starts at `base` seconds of the source
const shiftSrt = (srt, base) => srt.replace(/(\d+):(\d+):(\d+),(\d+)/g, (m, h, mi, x, ms) => {
    const t = Math.max(0, Math.round((((+h) * 60 + (+mi)) * 60 + (+x)) * 1000 + (+ms) - base * 1000));
    const p = (n, l) => String(n).padStart(l, '0');
    return `${p(Math.floor(t / 3600000), 2)}:${p(Math.floor(t % 3600000 / 60000), 2)}:${p(Math.floor(t % 60000 / 1000), 2)},${p(t % 1000, 3)}`;
});

// [what, file, seek to, re-encode video, user's audio delay, expected seconds the speech is late]
const cases = [
    ['broken file as it is', BROKEN, 0, false, 0, 2],
    ['broken file, delay -2 s fixes it', BROKEN, 0, false, -2, 0],
    ['broken file, delay +2 s makes it worse', BROKEN, 0, false, 2, 4],
    ['good file from the start', GOOD, 0, false, 0, 0],
    ['good file after a seek (copy mode, keyframe start)', GOOD, 100, false, 0, 0],
    ['good file after a seek with delay +1 s', GOOD, 100, false, 1, 1],
    ['HEVC re-encoded after a seek', HEVC, 60, true, 0, 0],
];
for (const [what, file, start, transcode, delay, late] of cases) {
    test(`A/V sync: ${what}`, async () => {
        const out = path.join(dir, `s${Date.now()}.mp4`);
        const base = await grab(ss.getStreamUrl(media(file), 0, start, transcode, delay), out);
        const r = await s.scoreSubtitle(out, s.toVtt(shiftSrt(fs.readFileSync(media(SRT), 'utf8'), base)));
        assert.ok(r && r.margin >= 0.05, `alignment unsure: ${JSON.stringify(r)}`);
        assert.ok(Math.abs(r.offset - late) <= TOLERANCE, `speech ${r.offset.toFixed(1)} s late, expected ${late}`);
    });
}

test('subtitle alignment on a full film: Tears of Steel subtitle 3 s late is found', async () => {
    const film = media('01_Tears of Steel (2012) 720p.mov');
    const good = await s.scoreSubtitle(film, s.toVtt(fs.readFileSync(media('01_Tears of Steel (2012) 720p.en.srt'), 'utf8')));
    const late = await s.scoreSubtitle(film, s.toVtt(fs.readFileSync(media('01_Tears of Steel (2012) 720p.en.KAYMIS+3sn.srt'), 'utf8')));
    assert.ok(good.margin >= 0.05 && late.margin >= 0.05);
    assert.ok(Math.abs(late.offset - good.offset + 3) <= 0.3, `good ${good.offset}, late ${late.offset}`);
});

test('subtitle of another film is not accepted, not even by the half-split check', async () => {
    const r = await s.scoreSubtitle(media('02_Sintel (2010) 720p.mkv'), s.toVtt(fs.readFileSync(media('01_Tears of Steel (2012) 720p.en.srt'), 'utf8')));
    assert.ok(r.margin < 0.05 && !r.agree, JSON.stringify(r));
});

test('subtitle alignment on a music-heavy film (Sintel, Turkish subtitle)', async () => {
    const r = await s.scoreSubtitle(media('02_Sintel (2010) 720p.mkv'), s.toVtt(fs.readFileSync(media('02_Sintel (2010) 720p.tr.srt'), 'utf8')));
    assert.ok(r.margin >= 0.05 && Math.abs(r.offset) <= TOLERANCE, JSON.stringify(r));
});
