// Android's folder/file picker gives a document id; ffmpeg needs a real path
const test = require('node:test');
const assert = require('node:assert');
const { safToPath } = require('../../js/saf-path.js');

test('safToPath turns picker document ids into file paths', () => {
    assert.strictEqual(safToPath('primary:Movies/LoM/E01.mkv'), '/storage/emulated/0/Movies/LoM/E01.mkv');
    assert.strictEqual(safToPath('1A2B-3C4D:Anime/x.mkv'), '/storage/1A2B-3C4D/Anime/x.mkv');
    assert.strictEqual(safToPath('raw:/storage/emulated/0/Download/a.mkv'), '/storage/emulated/0/Download/a.mkv');
    assert.strictEqual(safToPath('msf:123'), null);
    assert.strictEqual(safToPath('primary:Dizi/Ölüm Notu/Bölüm 1.mkv'), '/storage/emulated/0/Dizi/Ölüm Notu/Bölüm 1.mkv');
});

test('safToPath: a volume root and bad input', () => {
    assert.strictEqual(safToPath('primary:'), '/storage/emulated/0');
    assert.strictEqual(safToPath('primary:Movies/../../data'), null);
    assert.strictEqual(safToPath(''), null);
    assert.strictEqual(safToPath(null), null);
    assert.strictEqual(safToPath('home:Movies/a.mkv'), '/storage/emulated/0/Documents/Movies/a.mkv');
    assert.strictEqual(safToPath('video:42'), null);
});
