// Audio/video sync of the exact stream the player gets, and the audio-based subtitle alignment.
// The official subtitle is timed to the picture, so aligning it against the stream's speech tells
// how late the speech is. File 11 has its audio deliberately 2 s late.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { media, tmp, ffmpeg } = require('../helpers');
const ss = require('../../stream-server');
const s = require('../../sync-score');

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
        // Not the margin: how clearly the speech stands out of this clip's music changes with the delay, and the
        // expected second is known here. A wrong stream would have to hit it by chance, 1 s out of 240.
        assert.ok(r && Math.abs(r.offset - late) <= TOLERANCE, `speech expected ${late} s late: ${JSON.stringify(r)}`);
    });
}

// The checks above follow the speech only. The picture: after a copy-mode seek ffmpeg once started it a
// whole GOP early (its B-frame seek heuristic), 4 s behind the sound. Each stream frame must be the
// source frame at X-Media-Start + its time, not one from seconds before.
test('A/V sync: the picture after a seek is the source picture at X-Media-Start', async () => {
    const out = path.join(dir, `p${Date.now()}.mp4`);
    const base = await grab(ss.getStreamUrl(media(GOOD), 0, 100.5, false, 0), out);
    const gray = (...args) => ffmpeg(...args, '-vf', 'fps=24,scale=16:9,format=gray', '-f', 'rawvideo', '-');
    const src = gray('-ss', String(base - 6), '-t', '12', '-i', media(GOOD)), got = gray('-i', out, '-t', '5');
    const frame = (buf, i) => buf.subarray(i * 144, i * 144 + 144);
    const dist = (a, b) => a.reduce((s, v, k) => s + Math.abs(v - b[k]), 0) / 144;
    const lags = [];
    for (let i = 12; i < got.length / 144 - 1; i += 6) {
        const d = Array.from({ length: src.length / 144 }, (_, j) => dist(frame(got, i), frame(src, j)));
        const j = d.indexOf(Math.min(...d));
        lags.push((base - 6 + j / 24) - (base + i / 24));   // source time of the frame minus where it plays
    }
    lags.sort((a, b) => a - b);
    const lag = lags[lags.length >> 1];
    assert.ok(Math.abs(lag) < 0.25, `picture ${lag.toFixed(2)} s off the timeline`);
});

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
