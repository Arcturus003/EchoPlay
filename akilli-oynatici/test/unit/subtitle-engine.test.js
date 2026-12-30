// Subtitle parsing as real-world SRT/VTT files need it: encodings, layout tags, overlaps, exact times.
const test = require('node:test');
const assert = require('node:assert');
require('../../js/subtitle-engine.js');
const S = globalThis.SubtitleEngine;

const TR = 'Merhaba dünya, ğüşıöç İĞÜŞÖÇ';
const SRT = `1\n00:00:01,000 --> 00:00:02,500\n${TR}\n`;
const bytes = (arr) => new Uint8Array(arr).buffer;
// Encodes the Turkish test line as Windows-1254 by hand (TextEncoder only writes UTF-8)
const CP1254 = { 'ğ': 0xF0, 'ü': 0xFC, 'ş': 0xFE, 'ı': 0xFD, 'ö': 0xF6, 'ç': 0xE7, 'İ': 0xDD, 'Ğ': 0xD0, 'Ü': 0xDC, 'Ş': 0xDE, 'Ö': 0xD6, 'Ç': 0xC7 };
const cp1254 = (s) => bytes([...s].map(c => CP1254[c] || c.charCodeAt(0)));
const utf16 = (s, le) => bytes([...(le ? [0xFF, 0xFE] : [0xFE, 0xFF]), ...[...s].flatMap(c => { const n = c.charCodeAt(0); return le ? [n & 255, n >> 8] : [n >> 8, n & 255]; })]);

test('decodes every encoding Turkish subtitles come in', () => {
    const utf8 = new TextEncoder().encode(SRT);
    for (const [name, buf] of [
        ['UTF-8', utf8.buffer],
        ['UTF-8 with BOM', bytes([0xEF, 0xBB, 0xBF, ...utf8])],
        ['UTF-16 LE', utf16(SRT, true)],
        ['UTF-16 BE', utf16(SRT, false)],
        ['Windows-1254', cp1254(SRT)],
    ]) {
        const cues = S.parseVttCues(S.srtToVtt(S.decodeBuffer(buf).replace(/^﻿/, '')));
        assert.strictEqual(cues.length, 1, name);
        assert.strictEqual(cues[0].text, TR, name);
    }
});

test('decodes a UTF-16 BOM inside a byte view without including bytes outside it', () => {
    const data = new Uint8Array(utf16(TR, true));
    const padded = Uint8Array.of(0xff, 0xfe, 0x21, ...data, 0x21, 0);
    assert.strictEqual(S.decodeBuffer(padded.subarray(3, 3 + data.length)), TR);
});

test('exact times from SRT, CRLF files and dot milliseconds', () => {
    const cues = S.parseVttCues(S.srtToVtt('1\r\n01:02:03,456 --> 01:02:04,007\r\nA\r\n\r\n2\r\n00:00:05.100 --> 00:00:06.200\r\nB\r\n'));
    assert.deepStrictEqual(cues.map(c => [c.startTime, c.endTime, c.text]), [[5.1, 6.2, 'B'], [3723.456, 3724.007, 'A']].sort((a, b) => a[0] - b[0]));
});

test('a dialogue line that is only a number stays; a cue index is dropped', () => {
    // second cue has no blank line before it, so "2" is its index
    const cues = S.parseVttCues(S.srtToVtt('1\n00:00:01,000 --> 00:00:02,000\nYear:\n1984\n2\n00:00:03,000 --> 00:00:04,000\nNext\n'));
    assert.deepStrictEqual(cues.map(c => c.text), ['Year:\n1984', 'Next']);
});

test('keeps line breaks and i/b/u, drops font tags and ASS overrides, {\\an8} goes to the top', () => {
    const [a, b] = S.parseVttCues(S.srtToVtt('1\n00:00:01,000 --> 00:00:02,000\n- Hi\n- <i>Hey</i> <font color="red">you</font>\n\n2\n00:00:05,000 --> 00:00:06,000\n{\\an8}{\\pos(10,10)}SIGN\n'));
    assert.strictEqual(a.text, '- Hi\n- <i>Hey</i> you');
    assert.strictEqual(a.line, undefined);
    assert.strictEqual(b.text, 'SIGN');
    assert.strictEqual(b.line, '10%');
});

test('"<" and "&" in a line are text: kept in memory, coded in the written VTT, the same after reading back', () => {
    const text = 'I <3 you, 1 < 2 & 3 > 2\n<i>Q&A</i>';
    const [c] = S.parseVttCues('00:00:01,000 --> 00:00:02,000\n' + text + '\n');
    assert.strictEqual(c.text, text);
    const vtt = S.generateVtt([c]);
    assert.match(vtt, /I &lt;3 you, 1 &lt; 2 &amp; 3 > 2\n<i>Q&amp;A<\/i>/);
    assert.strictEqual(S.parseVttCues(vtt)[0].text, text);
    assert.strictEqual(S.parseVttCues('00:01.000 --> 00:02.000\n<v Ann><00:01.500>Hi</v>\n')[0].text, 'Hi');
});

test('WebVTT header, NOTE blocks, cue ids and settings are not dialogue', () => {
    const cues = S.parseVttCues('WEBVTT\n\nNOTE written by hand\n\nintro\n00:00:01.000 --> 00:00:02.000 align:start line:0\nHello\n');
    assert.deepStrictEqual(cues.map(c => [c.startTime, c.endTime, c.text]), [[1, 2, 'Hello']]);
});

test('overlapping lines stack upwards instead of covering each other', () => {
    const cues = S.parseVttCues(S.srtToVtt('1\n00:00:01,000 --> 00:00:05,000\nA\n\n2\n00:00:02,000 --> 00:00:04,000\nB\n\n3\n00:00:03,000 --> 00:00:04,000\nC\n'));
    assert.deepStrictEqual(cues.map(c => c.line), [undefined, '82%', '74%']);
});

test('generated VTT reads back with the same text and millisecond times', () => {
    // 1.005 * 1000 is 1004.999... in floating point: must still be written as .005
    const cues = [{ startTime: 1.005, endTime: 3600.001, text: 'Bir\nİki', line: '10%' }];
    const vtt = S.generateVtt(cues);
    assert.match(vtt, /00:00:01\.005 --> 01:00:00\.001 line:10%/);
    const back = S.parseVttCues(vtt);
    assert.deepStrictEqual(back.map(c => [c.startTime, c.endTime, c.text]), [[1.005, 3600.001, 'Bir\nİki']]);
});

test('manual sync moves every line, and shifting back restores the first ones', () => {
    const cues = S.adjustSync([{ startTime: 1, endTime: 2, text: 'a' }, { startTime: 10, endTime: 11, text: 'b' }], -1.5);
    assert.match(S.generateVtt(cues), /00:00:00\.000 --> 00:00:00\.500[\s\S]*00:00:08\.500 --> 00:00:09\.500/);
    S.adjustSync(cues, 1.5);
    assert.deepStrictEqual(cues.map(c => [c.startTime, c.endTime]), [[1, 2], [10, 11]]);
});

test('YouTube json3 captions become one cue per line, each ending when the next starts', () => {
    const vtt = S.youtubeJson3ToVtt({ events: [
        { tStartMs: 0, dDurationMs: 99000 },                                     // window setup, no text
        { tStartMs: 1000, dDurationMs: 4000, segs: [{ utf8: '>> Ben' }, { utf8: ' de', tOffsetMs: 200 }] },
        { tStartMs: 2500, aAppend: 1, segs: [{ utf8: '\n' }] },                 // line break of the rolling window
        { tStartMs: 3000, dDurationMs: 1000, segs: [{ utf8: 'a < b & c' }] },
        { tStartMs: 9000, dDurationMs: 500, segs: [{ utf8: ' \n' }] },          // empty line
    ] });
    const cues = S.parseVttCues(vtt);
    assert.deepStrictEqual(cues.map(c => [c.startTime, c.endTime]), [[1, 3], [3, 4]]);
    assert.strictEqual(cues[0].text, '>> Ben de');
    assert.match(vtt, /a &lt; b &amp; c/);
});

test('invalid intervals are skipped, line positions survive a round trip', () => {
    for (const range of ['bad --> 00:03.000', '00:01.000 --> 00:60.000', '00:02 --> 00:02', '00:05 --> 00:04']) {
        assert.deepStrictEqual(S.parseVttCues(range + '\nText'), []);
    }
    const cues = S.parseVttCues('00:01.000 --> 00:03.000 align:start line:10%\nSign');
    assert.strictEqual(cues[0].line, '10%');
    assert.deepStrictEqual(S.parseVttCues(S.generateVtt(cues)), cues);
});

test('applyToVideo with show=false loads hidden and never hides a track the user already turned back on', () => {
    const prevDoc = globalThis.document;
    let mounted = null;
    globalThis.document = {
        getElementById: (id) => (mounted && mounted.id === id ? mounted : null),
        createElement: () => ({ remove() { mounted = null; } })
    };
    try {
        const makeVideo = () => {
            const video = {
                textTracks: [],
                appendChild(el) {
                    mounted = el;
                    el.track = { mode: el.default ? 'showing' : 'disabled', cues: [] };
                    video.textTracks.push(el.track);
                }
            };
            return video;
        };
        const v1 = makeVideo();
        S.applyToVideo([{ startTime: 1, endTime: 2, text: 'Hi' }], v1, 'Test', false);
        assert.strictEqual(mounted.default, false);
        assert.strictEqual(mounted.track.mode, 'hidden');
        // User turns subtitles back on before onload finishes
        mounted.track.mode = 'showing';
        mounted.onload();
        assert.strictEqual(mounted.track.mode, 'showing');

        // Still off when onload finishes
        const v2 = makeVideo();
        S.applyToVideo([{ startTime: 1, endTime: 2, text: 'Hi' }], v2, 'Test', false);
        mounted.onload();
        assert.strictEqual(mounted.track.mode, 'hidden');
    } finally {
        if (prevDoc === undefined) delete globalThis.document;
        else globalThis.document = prevDoc;
    }
});
