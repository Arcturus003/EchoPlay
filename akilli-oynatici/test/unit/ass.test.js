// ASS scripts: reading the dialogue, the bottom margin, and the user's look written into the dialogue styles only
const test = require('node:test');
const assert = require('node:assert');
const Ass = require('../../js/ass.js');

const SCRIPT = `[Script Info]
PlayResY: 720
[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, Alignment, MarginV
Style: Default,Gandhi Sans,50,&H00FFFFFF,2,40
Style: Sign,Impact,30,&H00FFFFFF,8,10
[Events]
Format: Layer, Start, End, Style, Text
Dialogue: 0,0:00:05.50,0:00:07.00,Default,{\\i1}Merhaba, dünya\\Nikinci
Dialogue: 0,0:00:01.00,0:00:02.00,Default,Önce
Dialogue: 0,0:00:01.00,0:00:02.00,Sign,{\\pos(10,10)}TABELA`;
const SETTINGS = { subAss: 'mine', subPos: 'bottom', subSize: 200, subColor: '#ff0000', subOpacity: 100, subBold: true,
    subEdge: 'none', subEdgeColor: '#000000', subBgColor: '#000000', subBgOpacity: 0 };

test('dialogue lines are read in time order, tags out, commas kept', () => {
    const cues = Ass.parse(Ass.rows(SCRIPT));
    assert.strictEqual(cues[0].text, 'Önce');
    assert.deepStrictEqual(cues[2], { startTime: 5.5, endTime: 7, text: 'Merhaba, dünya\nikinci' });
    assert.strictEqual(Ass.marginV(Ass.rows(SCRIPT)), 40);
});

test('the look goes into the dialogue style; signs and the "original" choice stay as they are', () => {
    const styled = Ass.style(SCRIPT, SETTINGS, 'Arial');
    assert.match(styled, /^Style: Default,Arial,100,&H000000FF,2,40$/m);
    assert.match(styled, /^Style: Sign,Impact,30,&H00FFFFFF,8,10$/m);
    assert.strictEqual(Ass.style(SCRIPT, { ...SETTINGS, subAss: 'original' }, 'Arial'), SCRIPT);
    assert.match(Ass.style(SCRIPT, { ...SETTINGS, subAss: 'original', subPos: 'top' }, 'Arial'), /^Style: Default,Gandhi Sans,50,&H00FFFFFF,8,40$/m);
    // SSA numbers its alignments differently: 6 is top centre there
    assert.match(Ass.style(SCRIPT.replace('V4+', 'V4'), { ...SETTINGS, subAss: 'original', subPos: 'top' }, 'Arial'), /^Style: Default,Gandhi Sans,50,&H00FFFFFF,6,40$/m);
});
