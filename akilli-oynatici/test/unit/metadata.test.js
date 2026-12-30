// File name -> title / season / episode, as used for the title bar and the subtitle search.
const test = require('node:test');
const assert = require('node:assert');
const { parse, aniSkip, nextEpisodeUrl } = require('../../js/metadata.js');

const cases = {
    'anime fansub releases': [
        ['[SubsPlease] Dr. Stone - 07 (1080p).mkv', 'Dr Stone', 1, 7],
        ['[Erai-raws] Kimetsu no Yaiba - 12 [1080p][Multiple Subtitle].mkv', 'Kimetsu no Yaiba', 1, 12],
        ['Dr. Stone 3rd Season - 07.mp4', 'Dr Stone', 3, 7],
        ['Spy x Family Part 2 - 25.mp4', 'Spy x Family', 2, 25],
        ['Code_Geass_R2_-_05.mp4', 'Code Geass', 2, 5],
        ['bleach_366.mp4', 'bleach', 1, 366],
        ['bleach_366.m4v', 'bleach', 1, 366],
        ['bleach_366.m2ts', 'bleach', 1, 366],
        ['Steins;Gate 0 - 04.mkv', 'Steins;Gate 0', 1, 4],   // no year in the name is not the year 0
        ['Show - 12.5 [1080p].mkv', 'Show', 1, 12.5],
    ],
    'Turkish names': [
        ['[TempestFansub]Dr.Stone 7. Bölüm 1080p.mp4', 'Dr Stone', 1, 7],
        ['Jujutsu Kaisen 2. Sezon 5. Bölüm.mp4', 'Jujutsu Kaisen', 2, 5],
        ['One_Punch_Man_2.Sezon_12.Bölüm_720p.mp4', 'One Punch Man', 2, 12],
        ['Suikast Sınıfı 2. Sezon 1. Bölüm 1080p.mp4', 'Suikast Sınıfı', 2, 1],
        ['Naruto Türkçe Altyazılı 5. Bölüm.mkv', 'Naruto', 1, 5],
        ['Naruto izle online 5. Bölüm.mp4', 'Naruto', 1, 5],
        ['Naruto 12.5. Bölüm.mp4', 'Naruto', 1, 12.5],
        ['Re:Zero 1. Bölüm izle', 'Re:Zero', 1, 1],
        ['Steins;Gate 12. Bölüm', 'Steins;Gate', 1, 12],
    ],
    'scene releases': [
        ['Lord of Mysteries - S01E03 1080p.mkv', 'Lord of Mysteries', 1, 3],   // no "-" left before the cut code
        ['Breaking.Bad.S01E05.1080p.WEB-DL.x264.mkv', 'Breaking Bad', 1, 5],
        ['Rascal.Does.Not.Dream.of.Bunny.Girl.Senpai.2018.S01E02.GERMAN.ML.1080p.BD.Opus.2.0.10bit.AV1-PHTMini.mkv', 'Rascal Does Not Dream of Bunny Girl Senpai', 1, 2],
        ['Attack on Titan S04E28v2 [1080p].mkv', 'Attack on Titan', 4, 28],
        ['Vinland Saga Season 2 Episode 13.mp4', 'Vinland Saga', 2, 13],
        ['Doctor Who (2005) S01E03.mkv', 'Doctor Who', 1, 3],
        ['C:\\Videos\\Show S01E01.mp4', 'Show', 1, 1],
        ['Show S01E01E02.mkv', 'Show', 1, 1],
        ['Show.S01E01-E02.1080p.mkv', 'Show', 1, 1],
        ['Show.S01E05.5.1.AAC.mkv', 'Show', 1, 5],
        ['Show S00E01.mkv', 'Show', 0, 1],   // a special, not season 1
    ],
    'other ways to write the episode': [
        ['Friends 2x05.mkv', 'Friends', 2, 5],
        ['Show.EP05.mkv', 'Show', 1, 5],
        ['Show #05.mkv', 'Show', 1, 5],
        ['Show 05v2.mkv', 'Show', 1, 5],
        ['Sword Art Online - 05.mkv', 'Sword Art Online', 1, 5],   // tag words that belong to the name
        ['The Second Coming - 03.mkv', 'The Second Coming', 1, 3],
        ['The Opus - 02.mkv', 'The Opus', 1, 2],
        ['Frieren - 05 1080p WEB-DL Opus 2.0.mkv', 'Frieren', 1, 5],
        ['Frieren - 05 1080p x265 Opus.mkv', 'Frieren', 1, 5],
        ['[Grp] Mob Psycho 100 - 05.mkv', 'Mob Psycho 100', 1, 5],   // the 100 is part of the name
    ],
    'films have no episode, and numbers in their title stay': [
        ['Tears of Steel (2012) 720p.mov', 'Tears of Steel', 0, 0],
        ['Inception.2010.1080p.BluRay.x264.mkv', 'Inception', 0, 0],
        ['Blade Runner 2049 (2017).mkv', 'Blade Runner 2049', 0, 0],
        ["Ocean's 11 (2001).mkv", "Ocean's 11", 0, 0],
        ['1917.2019.1080p.mkv', '1917', 0, 0],
        ['10x10 (2018) 1080p.mkv', '10x10', 0, 0],
    ],
    'streaming CDN URL': [
        ['https://cdn.example/animes/re-zero-kara-hajimeru/1/3-7083395-1080p.mp4?big=1', 'Re Zero Kara Hajimeru', 1, 3],
    ],
};

for (const [group, list] of Object.entries(cases)) {
    test(group, () => {
        for (const [name, title, season, episode] of list) {
            const r = parse(name);
            assert.deepStrictEqual([r.title, r.season, r.episode], [title, season, episode], name);
        }
    });
}

test('a folder plays in episode order, an in-between episode after its number', () => {
    const { byName } = require('../../js/metadata.js');
    const order = ['Show - 2.mkv', 'Show - 11.mp4', 'Show - 12.mp4', 'Show - 12.5.mp4', 'Show - 13.mkv'];
    assert.deepStrictEqual([...order].reverse().sort(byName), order);
    assert.deepStrictEqual(['Film 2.mp4', 'Film.mp4'].sort(byName), ['Film.mp4', 'Film 2.mp4']);
});

test('URL parameters override the guess', () => {
    const r = parse('random.mp4', { title: 'Re Zero', s: '2', e: '4' });
    assert.deepStrictEqual([r.title, r.season, r.episode], ['Re Zero', 2, 4]);
});

test('title bar text: SxxByy for episodes, the plain title for films', () => {
    assert.strictEqual(parse('Breaking.Bad.S01E05.mkv').displayTitle, 'Breaking Bad - S01B05');
    assert.strictEqual(parse('Inception.2010.1080p.mkv').displayTitle, 'Inception');
});

test('chapter titles mark intro/ending/recap/preview to skip', () => {
    const { chapterSkips } = require('../../js/metadata.js');
    const ch = [
        { start: 0, end: 0, title: 'Recap' },
        { start: 40, end: 0, title: 'Opening' },
        { start: 130, end: 0, title: 'Part A' },
        { start: 700, end: 0, title: 'Introduction to the case' },   // a story chapter, not the intro song
        { start: 1300, end: 1390, title: 'Ending' },
        { start: 1390, end: 0, title: 'Preview' }
    ];
    assert.deepStrictEqual(chapterSkips(ch, 1420).map(s => [s.type, s.start, s.end]),
        [['recap', 0, 40], ['op', 40, 130], ['ed', 1300, 1390], ['preview', 1390, 1420]]);
    assert.deepStrictEqual(chapterSkips([{ start: 0, end: 0, title: 'Chapter 1' }], 100), []);
    for (const [title, type] of [['Açılış', 'op'], ['AÇILIŞ 1', 'op'], ['Kapanış', 'ed'], ['KAPANIŞ', 'ed'], ['Özet', 'recap']])
        assert.deepStrictEqual(chapterSkips([{ start: 0, end: 90, title }], 100).map(s => s.type), [type], title);
    assert.deepStrictEqual(chapterSkips([{ start: 0, end: 90, title: 'Açılışın Sırrı' }], 100), []);
});

test('remembered audio/subtitle choice picks the matching track in the next file', () => {
    const { pickTrack } = require('../../js/metadata.js');
    const tracks = [
        { title: 'Ses 1 (JPN)', language: 'jpn' },
        { title: 'Türkçe Dublaj', language: 'tur' },
        { title: 'Signs & Songs', language: 'eng' },
        { title: 'Full Subs', language: 'eng' }
    ];
    assert.strictEqual(pickTrack(tracks, { language: 'eng', title: 'Full Subs' }), tracks[3]);   // language + title
    assert.strictEqual(pickTrack(tracks, { language: 'eng', title: 'Dialogue' }), tracks[3]);    // same kind: full, not signs
    assert.strictEqual(pickTrack(tracks, { language: 'eng', title: 'Commentary' }), tracks[2]);  // language only
    // Another release of the series names the same tracks differently
    const other = [{ title: 'Altyazı 1 (ENG)', language: 'eng' }, { title: 'Forced', language: 'eng' }, { title: 'CC', language: 'eng' }];
    assert.strictEqual(pickTrack(other, { language: 'eng', title: 'English (Dubtitles) SDH [CR]' }), other[2]);
    assert.strictEqual(pickTrack(other, { language: 'eng', title: 'English Signs [CR]' }), other[1]);
    assert.strictEqual(pickTrack(other, { language: 'eng', title: 'English [CR]' }), other[0]);
    assert.strictEqual(pickTrack(tracks, { language: 'und', title: 'Türkçe Dublaj' }), tracks[1]); // untagged: by title
    assert.strictEqual(pickTrack(tracks, { language: 'fre', title: 'Français' }), null);
    assert.strictEqual(pickTrack(tracks, null), null);
});

test('aniSkip: AniList id, then AniSkip times as skip segments; nothing on a miss', async () => {
    const reply = (mal, skip) => async (url) => (url.includes('anilist') ? { data: { Media: { idMal: mal } } } : skip);
    const found = { found: true, results: [
        { skipType: 'op', interval: { startTime: 153.3, endTime: 243.3 } },
        { skipType: 'ed', interval: { startTime: 1370, endTime: 1460 } }] };
    assert.deepStrictEqual(await aniSkip(reply(52991, found), 'Sousou no Frieren', 1, 5, 1470), [
        { type: 'op', start: 153.3, end: 243.3, source: 'AniSkip' },
        { type: 'ed', start: 1370, end: 1460, source: 'AniSkip' }]);
    assert.deepStrictEqual(await aniSkip(reply(null, found), 'Breaking Bad', 1, 5, 2800), []);   // not an anime
    assert.deepStrictEqual(await aniSkip(reply(52991, { found: false, results: [] }), 'Frieren', 1, 5, 1200), []);
    assert.deepStrictEqual(await aniSkip(async () => { throw new Error('404 https://graphql.anilist.co'); }, 'Breaking Bad', 1, 5, 1470), []);
    await assert.rejects(aniSkip(async () => { throw new Error('offline'); }, 'Frieren', 1, 5, 1470));   // not remembered as "nothing to skip"
    let asked;
    const spy = async (url, opts) => { if (opts) asked = JSON.parse(opts.body).variables.s; return reply(1, found)(url); };
    await aniSkip(spy, 'Attack on Titan', 2, 5, 1440);
    assert.strictEqual(asked, 'Attack on Titan Season 2');   // else season 1's times cut into the story
    assert.deepStrictEqual(await aniSkip(reply(52991, found), 'Frieren', 0, 1, 1470), []);   // a special
    assert.deepStrictEqual(await aniSkip(reply(52991, found), 'Frieren', 1, 0, 1470), []);   // no episode number
});

test('next episode address: only the episode number changes, never the host or the query', () => {
    for (const [src, ep, want] of [
        ['https://cdn-1.example.com/Show.S01E01.mp4', 1, 'https://cdn-1.example.com/Show.S01E02.mp4'],
        ['https://x.com/a/Show.S01E09.mp4?t=a-9', 9, 'https://x.com/a/Show.S01E10.mp4?t=a-9'],
        ['https://x.com/show-5/index.m3u8', 5, 'https://x.com/show-6/index.m3u8'],
        ['https://x.com/1/9-abc.mp4', 9, 'https://x.com/1/10-abc.mp4'],
        ['http://10.0.0.1/clip.mp4', 1, 'http://10.0.0.1/clip.mp4'],
    ]) assert.strictEqual(nextEpisodeUrl(src, ep), want);
});

test('a browser tab title gives the name before the site parts', () => {
    assert.strictEqual(parse('Limit Yok izle | Hdfilmcehennemi | Film izle | HD Film izle', {}, '').title, 'Limit Yok');
    const ep = parse('Dr. Stone 2. Sezon 7. Bölüm izle | AnimeSite', {}, '');
    assert.deepStrictEqual([ep.title, ep.season, ep.episode], ['Dr Stone', 2, 7]);
});
