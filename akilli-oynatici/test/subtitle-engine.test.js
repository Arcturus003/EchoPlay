// Run: node test/subtitle-engine.test.js
// Real-world subtitle files: encodings, SRT quirks, VTT headers, styling tags.
const assert = require('node:assert');
require('../js/subtitle-engine');
const E = globalThis.SubtitleEngine;

const parse = (text) => E.parseVttCues(text.startsWith('WEBVTT') ? text : E.srtToVtt(text));
const SRT = '1\r\n00:00:01,000 --> 00:00:02,500\r\nMerhaba dünya\r\n\r\n2\r\n00:00:03,000 --> 00:00:04,000\r\nİkinci satır\r\n';
let failed = 0;
const check = (name, fn) => { try { fn(); console.log('ok  ', name); } catch (e) { failed++; console.log('FAIL', name, '-', e.message); } };

check('UTF-8 with BOM', () => {
    const buf = Buffer.concat([Buffer.from([0xEF, 0xBB, 0xBF]), Buffer.from(SRT, 'utf8')]);
    const c = parse(E.decodeBuffer(buf));
    assert.strictEqual(c.length, 2); assert.strictEqual(c[0].text, 'Merhaba dünya'); assert.strictEqual(c[1].text, 'İkinci satır');
});
check('UTF-16 LE with BOM', () => {
    const buf = Buffer.concat([Buffer.from([0xFF, 0xFE]), Buffer.from(SRT, 'utf16le')]);
    assert.strictEqual(parse(E.decodeBuffer(buf))[1].text, 'İkinci satır');
});
check('UTF-16 BE with BOM', () => {
    const le = Buffer.from(SRT, 'utf16le'); const be = Buffer.alloc(le.length);
    for (let i = 0; i < le.length; i += 2) { be[i] = le[i + 1]; be[i + 1] = le[i]; }
    assert.strictEqual(parse(E.decodeBuffer(Buffer.concat([Buffer.from([0xFE, 0xFF]), be])))[1].text, 'İkinci satır');
});
check('Windows-1254 Turkish', () => {
    const map = { 'ü': 0xFC, 'İ': 0xDD, 'ı': 0xFD };
    const buf = Buffer.from([...SRT].map(ch => map[ch] ?? ch.charCodeAt(0)));
    const c = parse(E.decodeBuffer(buf));
    assert.strictEqual(c[0].text, 'Merhaba dünya'); assert.strictEqual(c[1].text, 'İkinci satır');
});
check('CRLF line endings and exact times', () => {
    const c = parse(SRT); assert.deepStrictEqual([c[0].startTime, c[0].endTime, c[1].startTime], [1, 2.5, 3]);
});
check('SRT with dot milliseconds', () => {
    assert.strictEqual(parse('1\n00:00:01.250 --> 00:00:02.000\nNokta\n')[0].startTime, 1.25);
});
check('a line that is only a number stays ("1984")', () => {
    const c = parse('1\n00:00:01,000 --> 00:00:02,000\n1984\n\n2\n00:00:03,000 --> 00:00:04,000\n42\n');
    assert.deepStrictEqual(c.map(x => x.text), ['1984', '42']);
});
check('two-speaker cue keeps its line break', () => {
    assert.strictEqual(parse('1\n00:00:01,000 --> 00:00:02,000\n- Nereye?\n- Eve.\n')[0].text, '- Nereye?\n- Eve.');
});
check('italic/bold kept, font tags removed', () => {
    assert.strictEqual(parse('1\n00:00:01,000 --> 00:00:02,000\n<i>Fısıltı</i> <font color="#ff0">sarı</font>\n')[0].text, '<i>Fısıltı</i> sarı');
});
check('ASS tags in SRT are hidden, {\\an8} moves the line to the top', () => {
    const c = parse('1\n00:00:01,000 --> 00:00:02,000\n{\\an8}Tabela\n\n2\n00:00:03,000 --> 00:00:04,000\n{\\i1}Eğik{\\i0}\n');
    assert.strictEqual(c[0].text, 'Tabela'); assert.strictEqual(c[0].line, '10%'); assert.strictEqual(c[1].text, 'Eğik');
});
check('VTT header, NOTE block, cue ids and settings', () => {
    const c = parse('WEBVTT - Başlık\n\nNOTE bu bir not\n00:00:00.500 --> 00:00:00.900\n\nsahne-1\n00:00:01.000 --> 00:00:02.000 align:start position:10%\nBir\n\n00:02.000 --> 00:03.000\nİki\n');
    assert.deepStrictEqual(c.map(x => [x.startTime, x.text]), [[1, 'Bir'], [2, 'İki']]);
});
check('overlapping cues stack upwards', () => {
    const c = parse('1\n00:00:01,000 --> 00:00:05,000\nAlt\n\n2\n00:00:02,000 --> 00:00:03,000\nÜst\n');
    assert.strictEqual(c[0].line, undefined); assert.strictEqual(c[1].line, '82%');
});
check('generated VTT round-trips text and timing', () => {
    const c = parse('1\n00:01:02,345 --> 00:01:03,000\n- A\n- <i>B</i>\n');
    const back = E.parseVttCues(E.generateVtt(c));
    assert.deepStrictEqual(back.map(x => [x.startTime, x.endTime, x.text]), [[62.345, 63, '- A\n- <i>B</i>']]);
});

assert.strictEqual(failed, 0, failed + ' check(s) failed');
console.log('OK');
