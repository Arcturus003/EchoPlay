// Subtitle search logic that needs no network: ranking, the audio alignment search, file hash,
// format helpers and the download allowlist.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { tmp } = require('../helpers');
const s = require('../../subtitle-sources');

test('ranking: file-hash match, then Turkish, then release name, then downloads', () => {
    const file = 'Show.S01E02.1080p.WEB-DL.NTb.mkv';
    const c = (o) => ({ source: 'x', lang: 'en', release: '', downloads: 0, hashMatch: false, url: 'u', ...o });
    const ranked = s.rankCandidates([
        c({ release: 'Show.S01E02.720p.HDTV.KILLERS', lang: 'tr', downloads: 50000 }),
        c({ release: 'Show.S01E02.1080p.WEB-DL.NTb', lang: 'tr' }),
        c({ release: 'something else', hashMatch: true }),
        c({ release: 'Show.S01E02.1080p.WEB-DL.NTb', lang: 'en', downloads: 99999 }),
    ], file);
    assert.deepStrictEqual(ranked.map(r => [r.hashMatch, r.lang, r.release]), [
        [true, 'en', 'something else'],
        [false, 'tr', 'Show.S01E02.1080p.WEB-DL.NTb'],
        [false, 'tr', 'Show.S01E02.720p.HDTV.KILLERS'],
        [false, 'en', 'Show.S01E02.1080p.WEB-DL.NTb'],
    ]);
});

test('ranking: the same release from two sources is listed once', () => {
    const r = s.rankCandidates([
        { source: 'OpenSubtitles', lang: 'tr', release: 'A.B.720p', downloads: 1, hashMatch: false },
        { source: 'Addic7ed', lang: 'tr', release: 'a b 720p', downloads: 5, hashMatch: false },
    ], 'a.mkv');
    assert.strictEqual(r.length, 1);
});

test('fingerprint: one file from two sites matches; a resynced copy does not', () => {
    const a = s.toVtt('1\r\n00:00:01,000 --> 00:00:02,000\r\n<i>Merhaba</i> dünya\r\n');
    const b = s.toVtt('1\n00:00:01,000 --> 00:00:02,000\nMerhaba dünya\n');
    const shifted = s.toVtt('1\n00:00:01,500 --> 00:00:02,500\nMerhaba dünya\n');
    assert.strictEqual(s.subtitleFingerprint(a), s.subtitleFingerprint(b));
    assert.notStrictEqual(s.subtitleFingerprint(a), s.subtitleFingerprint(shifted));
});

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

test('alignment: a subtitle of another film is reported as unsure (low margin)', () => {
    const { mask } = film(7);
    const other = film(99).speech;
    const r = s.alignScore(mask, other);
    assert.ok(r.margin < 0.05, `margin ${r.margin}`);
});

test('OpenSubtitles hash: size + 64-bit sum of first and last 64 KiB', () => {
    const dir = tmp('hash');
    const small = path.join(dir, 'small.bin');
    fs.writeFileSync(small, Buffer.alloc(1000));
    assert.strictEqual(s.openSubtitlesHash(small), null);          // too small to hash

    const f = path.join(dir, 'f.bin');
    const buf = Buffer.alloc(200000);
    buf.writeBigUInt64LE(0xFFFFFFFFFFFFFFFFn, 0);                    // forces a 64-bit wrap-around
    buf.writeBigUInt64LE(5n, 200000 - 8);                           // inside the last 64 KiB
    fs.writeFileSync(f, buf);
    // size + (2^64 - 1) + 5, modulo 2^64
    const want = ((200000n + 0xFFFFFFFFFFFFFFFFn + 5n) & 0xFFFFFFFFFFFFFFFFn).toString(16).padStart(16, '0');
    assert.deepStrictEqual(s.openSubtitlesHash(f), { hash: want, size: 200000 });
    fs.rmSync(dir, { recursive: true, force: true });
});

test('SRT to VTT and cue times', () => {
    const vtt = s.toVtt('\uFEFF1\r\n00:01:02,500 --> 00:01:03,000\r\nHi\r\n');
    assert.ok(vtt.startsWith('WEBVTT\n\n1\n00:01:02.500 --> 00:01:03.000'));
    assert.deepStrictEqual(s.cueTimes(vtt), [[62.5, 63]]);
    assert.strictEqual(s.toVtt('WEBVTT\n\nx'), 'WEBVTT\n\nx');
});

test('downloads only from the subtitle sources the app itself returned', async () => {
    for (const url of ['https://evil.example/x.srt', 'https://strem.io.evil.example/x', 'http://opensubtitles-v3.strem.io/x', 'file:///C:/Windows/win.ini']) {
        await assert.rejects(s.downloadCandidate(url, ''), /Bilinmeyen altyazı adresi/, url);
    }
});

test('ffmpeg input: local path as is; a browser stream with its Referer, HLS with any file extension', () => {
    const s = require('../../subtitle-sources');
    assert.deepStrictEqual(s.inputArgs('C:\v\a.mkv'), ['-i', 'C:\v\a.mkv']);
    assert.deepStrictEqual(s.inputArgs({ url: 'https://cdn.example/master.txt', referer: 'https://player.example', hls: true }),
        ['-headers', 'Referer: https://player.example/\r\nOrigin: https://player.example\r\n',
         '-f', 'hls', '-extension_picky', '0', '-allowed_extensions', 'ALL', '-allowed_segment_extensions', 'ALL', '-i', 'https://cdn.example/master.txt']);
    assert.deepStrictEqual(s.inputArgs({ url: 'https://cdn.example/a.mp4', referer: '' }), ['-i', 'https://cdn.example/a.mp4']);
});

// A zip as the sites send it: local headers, then the central directory, then its end record
function zip(entries) {
    const local = [], central = [];
    let offset = 0;
    for (const { name, data, method } of entries) {
        const n = Buffer.from(name), lh = Buffer.alloc(30), ch = Buffer.alloc(46);
        lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(method, 8); lh.writeUInt32LE(data.length, 18); lh.writeUInt16LE(n.length, 26);
        ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(method, 10); ch.writeUInt32LE(data.length, 20); ch.writeUInt16LE(n.length, 28); ch.writeUInt32LE(offset, 42);
        local.push(lh, n, data); central.push(ch, n);
        offset += 30 + n.length + data.length;
    }
    const cd = Buffer.concat(central), end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
    return Buffer.concat([...local, cd, end]);
}

test('zip: the first stored or deflated .srt; other files and unknown compression are skipped', () => {
    const srt = Buffer.from('1\n00:00:01,000 --> 00:00:02,000\nMerhaba\n');
    const zlib = require('node:zlib');
    assert.deepStrictEqual(s.unzipSubtitle(zip([{ name: 'a.nfo', data: Buffer.from('x'), method: 0 }, { name: 'a.srt', data: srt, method: 0 }])), srt);
    assert.deepStrictEqual(s.unzipSubtitle(zip([{ name: 'a.srt', data: zlib.deflateRawSync(srt), method: 8 }])), srt);
    // 14 = LZMA (7-Zip): its bytes are no subtitle, the next file is taken
    assert.deepStrictEqual(s.unzipSubtitle(zip([{ name: 'lzma.srt', data: Buffer.from('garbage'), method: 14 }, { name: 'b.srt', data: srt, method: 0 }])), srt);
    assert.throws(() => s.unzipSubtitle(zip([{ name: 'a.nfo', data: Buffer.from('x'), method: 0 }])), /altyazı yok/);
});

test('TürkçeAltyazı page: only this exact episode (no season packs), single-CD films, known languages', () => {
    const row = (id, flag, cd, dl) => `<div class="altsonsez"><a href="/sub/${id}/x">x</a><div class="aldil"><span class="flag${flag}"></span></div>`
        + `<div class="alcd">${cd}</div><div class="ripdiv">Rel.${id}</div><div class="alindirme">${dl}</div></div>`;
    const html = '<html>' + [row(1, 'tr', 'S01 <b>E02</b>', '1.234'), row(2, 'en', 'S01 E03', '5'), row(3, 'tr', 'S01', '9'), row(4, 'xx', 'S01 E02', '9')].join('');
    assert.deepStrictEqual(s.parseTurkceAltyazi(html, 1, 2).map(c => [c.lang, c.url, c.downloads]), [['tr', 'https://turkcealtyazi.org/sub/1/x', 1234]]);
    const film = '<html>' + [row(5, 'en', '1', '3'), row(6, 'tr', '2', '3')].join('');
    assert.deepStrictEqual(s.parseTurkceAltyazi(film, 1, 0).map(c => c.release), ['Rel.5']);
});

test('languages: every code a source uses maps to one; the chosen language ranks first', () => {
    for (const k of ['de', 'ger', 'deu']) assert.strictEqual(s.LANGS[k], 'de');
    for (const k of ['tr', 'tur', 'pob', 'por', 'eng']) assert.ok(s.LANGS[k], k);
    for (const k of ['pob', 'pt-br', 'br_pt']) assert.strictEqual(s.LANGS[k], 'pb');   // Brazilian is its own language
    for (const k of ['por', 'pt-pt']) assert.strictEqual(s.LANGS[k], 'pt');
    for (const k of ['ben', 'bn-in']) assert.strictEqual(s.LANGS[k], 'bn');
    const c = (lang) => ({ source: 'x', lang, release: '', downloads: 0, hashMatch: false });
    assert.deepStrictEqual(s.rankCandidates([c('en'), c('de')], 'a.mkv', 'de').map(r => r.lang), ['de', 'en']);
});
