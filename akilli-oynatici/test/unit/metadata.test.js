// File name -> title / season / episode, as used for the title bar and the subtitle search.
const test = require('node:test');
const assert = require('node:assert');
const { parse, burnedInSubs, aniSkip } = require('../../js/metadata.js');

const cases = {
    'anime fansub releases': [
        ['[SubsPlease] Dr. Stone - 07 (1080p).mkv', 'Dr Stone', 1, 7],
        ['[Erai-raws] Kimetsu no Yaiba - 12 [1080p][Multiple Subtitle].mkv', 'Kimetsu no Yaiba', 1, 12],
        ['Dr. Stone 3rd Season - 07.mp4', 'Dr Stone', 3, 7],
        ['Spy x Family Part 2 - 25.mp4', 'Spy x Family', 2, 25],
        ['Code_Geass_R2_-_05.mp4', 'Code Geass', 2, 5],
        ['bleach_366.mp4', 'bleach', 1, 366],
    ],
    'Turkish names': [
        ['[TempestFansub]Dr.Stone 7. Bölüm 1080p.mp4', 'Dr Stone', 1, 7],
        ['Jujutsu Kaisen 2. Sezon 5. Bölüm.mp4', 'Jujutsu Kaisen', 2, 5],
        ['One_Punch_Man_2.Sezon_12.Bölüm_720p.mp4', 'One Punch Man', 2, 12],
        ['Suikast Sınıfı 2. Sezon 1. Bölüm 1080p.mp4', 'Suikast Sınıfı', 2, 1],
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
    ],
    'films have no episode, and numbers in their title stay': [
        ['Tears of Steel (2012) 720p.mov', 'Tears of Steel', 0, 0],
        ['Inception.2010.1080p.BluRay.x264.mkv', 'Inception', 0, 0],
        ['Blade Runner 2049 (2017).mkv', 'Blade Runner 2049', 0, 0],
        ["Ocean's 11 (2001).mkv", "Ocean's 11", 0, 0],
        ['1917.2019.1080p.mkv', '1917', 0, 0],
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

test('URL parameters override the guess', () => {
    const r = parse('random.mp4', { title: 'Re Zero', s: '2', e: '4' });
    assert.deepStrictEqual([r.title, r.season, r.episode], ['Re Zero', 2, 4]);
});

test('IMDb id in the name is picked up', () => {
    assert.strictEqual(parse('Movie Name tt1234567 1080p.mkv').imdb, 'tt1234567');
});

test('title bar text: SxxByy for episodes, the plain title for films', () => {
    assert.strictEqual(parse('Breaking.Bad.S01E05.mkv').displayTitle, 'Breaking Bad - S01B05');
    assert.strictEqual(parse('Inception.2010.1080p.mkv').displayTitle, 'Inception');
});

test('burned-in subtitles: fansub release without a subtitle stream', () => {
    assert.strictEqual(burnedInSubs('C:\\Downloads\\[Ashikaga Fansub]  Doktor Taş - 06.mp4', 0), true);
    assert.strictEqual(burnedInSubs('C:\\Downloads\\[Blood Moon Dragon] Code Geass - 01 (BD).mkv', 1), false);   // subtitle stream
    assert.strictEqual(burnedInSubs('C:\\Fansub Arsivi\\Sintel.mkv', 0), false);   // only the folder says fansub
    assert.strictEqual(burnedInSubs('Sintel (2010) 720p.mkv', 0), false);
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
    assert.deepStrictEqual(await aniSkip(reply(52991, found), 'Sousou no Frieren', 5, 1470), [
        { type: 'op', start: 153.3, end: 243.3, source: 'AniSkip' },
        { type: 'ed', start: 1370, end: 1460, source: 'AniSkip' }]);
    assert.deepStrictEqual(await aniSkip(reply(null, found), 'Breaking Bad', 5, 2800), []);   // not an anime
    assert.deepStrictEqual(await aniSkip(reply(52991, { found: false, results: [] }), 'Frieren', 5, 1200), []);
    assert.deepStrictEqual(await aniSkip(async () => { throw new Error('offline'); }, 'Frieren', 5, 1470), []);
    assert.deepStrictEqual(await aniSkip(reply(52991, found), 'Frieren', 0, 1470), []);   // no episode number
});

test('a browser tab title gives the name before the site parts', () => {
    assert.strictEqual(parse('Limit Yok izle | Hdfilmcehennemi | Film izle | HD Film izle', {}, '').title, 'Limit Yok');
    const ep = parse('Dr. Stone 2. Sezon 7. Bölüm izle | AnimeSite', {}, '');
    assert.deepStrictEqual([ep.title, ep.season, ep.episode], ['Dr Stone', 2, 7]);
});
