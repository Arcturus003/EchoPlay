// File name -> title / season / episode, as used for the title bar and the subtitle search.
const test = require('node:test');
const assert = require('node:assert');
const { parse } = require('../../js/metadata.js');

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
        ['Breaking.Bad.S01E05.1080p.WEB-DL.x264.mkv', 'Breaking Bad', 1, 5],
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
