// Audio sync scoring that needs no network: the alignment search and format helpers.
const test = require('node:test');
const assert = require('node:assert');
const s = require('../../sync-score');

// Synthetic "film": 10 min of speech bursts (seeded, so the test is repeatable). Cues are the
// bursts as a subtitle would time them; the aligner must undo a known shift / frame-rate stretch.
function film(seed = 7) {
    let x = seed;
    const rnd = () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648);
    const mask = new Uint8Array(6000);   // 100 ms windows
    const speech = [];
    for (let t = 5; t < 590; t += 3 + rnd() * 8) {
        const len = 1 + rnd() * 3;
        speech.push([t, t + len]);
        for (let i = Math.round(t * 10); i < Math.round((t + len) * 10); i++) mask[i] = 1;
        t += len;
    }
    return { mask, speech };
}

test('alignment: finds a plain shift (subtitle 7 s early)', () => {
    const { mask, speech } = film();
    const r = s.alignScore(mask, speech.map(([a, b]) => [a - 7, b - 7]));
    assert.strictEqual(r.scale, 1);
    assert.ok(Math.abs(r.offset - 7) < 0.15, `offset ${r.offset}`);
    assert.ok(r.margin >= 0.05, `margin ${r.margin}`);
});

test('alignment: finds a 25 vs 23.976 fps subtitle and stretches it', () => {
    const { mask, speech } = film();
    const k = 25 / 23.976;
    const r = s.alignScore(mask, speech.map(([a, b]) => [a / k, b / k]));
    assert.ok(Math.abs(r.scale - k) < 1e-9, `scale ${r.scale}`);
    assert.ok(Math.abs(r.offset) < 0.15, `offset ${r.offset}`);
});

test('alignment: an already-correct subtitle stays at 0 and scores high at zero', () => {
    const { mask, speech } = film();
    const r = s.alignScore(mask, speech);
    assert.ok(Math.abs(r.offset) < 0.15 && r.scale === 1);
    assert.ok(r.atZero > 0.9, `atZero ${r.atZero}`);
});

test('alignment: counts overlapping cues once and clips them to the mask', () => {
    const mask = new Uint8Array(100);
    mask.fill(1, 0, 12);
    mask.fill(1, 40, 59);
    mask.fill(1, 89, 100);
    const r = s.alignScore(mask, [[-1, 0.7], [0.2, 1.2], [4, 5.9], [8.9, 11]], 150);
    assert.strictEqual(r.offset, 0);
    assert.strictEqual(r.score, 1);
    assert.ok(Math.abs(r.margin - (1 - 23 / 42)) < 1e-12);
});

test('alignment: a subtitle of another film is reported as unsure (low margin)', () => {
    const { mask } = film(7);
    const other = film(99).speech;
    const r = s.alignScore(mask, other);
    assert.ok(r.margin < 0.05, `margin ${r.margin}`);
});

test('SRT to VTT and cue times', () => {
    const vtt = s.toVtt('\uFEFF1\r\n00:01:02,500 --> 00:01:03,000\r\nHi\r\n');
    assert.ok(vtt.startsWith('WEBVTT\n\n1\n00:01:02.500 --> 00:01:03.000'));
    assert.deepStrictEqual(s.cueTimes(vtt), [[62.5, 63]]);
    assert.strictEqual(s.toVtt('WEBVTT\n\nx'), 'WEBVTT\n\nx');
});

test('ffmpeg input: local path as is; a browser stream restricts protocols and formats', () => {
    const s = require('../../sync-score');
    const { MEDIA_FORMATS } = require('../../stream-server');
    const proto = ['-protocol_whitelist', 'http,https,tls,tcp,httpproxy,crypto,data'];
    // On Windows the format whitelist comes first (stream-server.js restrictedInputArgs)
    assert.deepStrictEqual(s.inputArgs('C:\\v\\a.mkv').slice(-2), ['-i', 'C:\\v\\a.mkv']);
    assert.deepStrictEqual(s.inputArgs({ url: 'https://cdn.example/master.txt', referer: 'https://player.example', hls: true }),
        [...proto, '-headers', 'Referer: https://player.example/\r\nOrigin: https://player.example\r\n',
         '-f', 'hls', '-extension_picky', '0', '-allowed_extensions', 'ALL', '-allowed_segment_extensions', 'ALL', '-i', 'https://cdn.example/master.txt']);
    assert.deepStrictEqual(s.inputArgs({ url: 'https://cdn.example/a.mp4', referer: '' }),
        [...proto, '-format_whitelist', MEDIA_FORMATS, '-i', 'https://cdn.example/a.mp4']);
});
