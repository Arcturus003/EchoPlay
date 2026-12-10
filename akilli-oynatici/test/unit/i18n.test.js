// Interface translation: whole phrases, numbers, keyboard hints, fragments in composed messages, and
// that a title inside a message stays as it is.
const test = require('node:test');
const assert = require('node:assert');
const { LANGS, translate, t } = require('../../js/i18n.js');

test('i18n: phrases, patterns, hints and fragments', () => {
    assert.strictEqual(t('Tam ekran', 'en'), 'Full screen');
    assert.strictEqual(t('Tam ekran', 'tr'), 'Tam ekran');
    assert.strictEqual(t('Ekran görüntüsü (S)', 'de'), 'Bildschirmfoto (S)');
    assert.strictEqual(t('%87', 'fr'), '87 %');
    assert.strictEqual(t('B05', 'en'), 'E05');
    assert.strictEqual(t('Bas', 'en'), 'Bass');   // a word, not the B05 episode pattern
    assert.strictEqual(t('OpenSubtitles TR (120 diyalog) · Sese uyum %87 · +1.2s senkronlandı', 'en'),
        'OpenSubtitles TR (120 lines) · audio match 87% · shifted +1.2s');
    // A language name inside a sentence is translated (lower case in Portuguese); a file name is not
    assert.strictEqual(t('Kaynaklarda bu bölüm için Almanca veya İngilizce altyazı yok', 'pb'),
        'Nenhuma fonte tem legenda em alemão ou inglês para este episódio');
    assert.strictEqual(t('Yüklendi: Alt', 'en'), 'Loaded: Alt');
    assert.strictEqual(translate('Bilinmeyen bir cümle', 'en'), null);
});

test('i18n: every row has all languages, none empty, no Turkish key twice', () => {
    const { ROWS } = require('../../js/i18n.js');
    const seen = new Set();
    for (const row of ROWS) {
        assert.strictEqual(row.length, LANGS.length, row[0]);
        assert.ok(row.every(x => typeof x === 'string' && x.trim()), row[0]);
        assert.ok(!seen.has(row[0]), 'twice: ' + row[0]);
        seen.add(row[0]);
    }
});
