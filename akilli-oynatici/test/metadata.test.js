// Run: node test/metadata.test.js
const assert = require('node:assert');
const { parse } = require('../js/metadata');

// [input, title, season, episode]
const cases = [
    ['[TempestFansub]Dr.Stone 7. Bölüm 1080p.mp4', 'Dr Stone', 1, 7],
    ['[SubsPlease] Dr. Stone - 07 (1080p).mkv', 'Dr Stone', 1, 7],
    ['Naruto Shippuden S02E05.mp4', 'Naruto Shippuden', 2, 5],
    ['Jujutsu Kaisen 2. Sezon 5. Bölüm.mp4', 'Jujutsu Kaisen', 2, 5],
    ['Dr. Stone 3rd Season - 07.mp4', 'Dr Stone', 3, 7],
    ['One_Punch_Man_2.Sezon_12.Bölüm_720p.mp4', 'One Punch Man', 2, 12],
    ['Code_Geass_R2_-_05.mp4', 'Code Geass', 2, 5],
    ['Spy x Family Part 2 - 25.mp4', 'Spy x Family', 2, 25],
    ['Vinland Saga Season 2 Episode 13.mp4', 'Vinland Saga', 2, 13],
    ['bleach_366.mp4', 'bleach', 1, 366],
    ['code_geass_bolum_1.mp4', 'code geass', 1, 1],
    ['Breaking.Bad.S01E05.1080p.WEB-DL.x264.mkv', 'Breaking Bad', 1, 5],
    ['[Erai-raws] Kimetsu no Yaiba - 12 [1080p][Multiple Subtitle].mkv', 'Kimetsu no Yaiba', 1, 12],
    ['Suikast Sınıfı 2. Sezon 1. Bölüm 1080p.mp4', 'Suikast Sınıfı', 2, 1],
    ['Attack on Titan S04E28v2 [1080p].mkv', 'Attack on Titan', 4, 28],
    ['C:\\Videos\\Show S01E01.mp4', 'Show', 1, 1],
    ['Re:Zero 1. Bölüm izle', 'Re:Zero', 1, 1],
    ['Steins;Gate 12. Bölüm', 'Steins;Gate', 1, 12],
    ['https://cdn.example/animes/re-zero-kara-hajimeru/1/3-7083395-1080p.mp4?big=1', 'Re Zero Kara Hajimeru', 1, 3],
    // Films: no episode, and a number in the name is part of the title
    ['Tears of Steel (2012) 720p.mov', 'Tears of Steel', 0, 0],
    ['Inception.2010.1080p.BluRay.x264.mkv', 'Inception', 0, 0],
    ['Blade Runner 2049 (2017).mkv', 'Blade Runner 2049', 0, 0],
    ["Ocean's 11 (2001).mkv", "Ocean's 11", 0, 0],
    ['1917.2019.1080p.mkv', '1917', 0, 0],
    ['Doctor Who (2005) S01E03.mkv', 'Doctor Who', 1, 3],
];

let failed = 0;
for (const [input, title, season, episode] of cases) {
    const r = parse(input);
    const ok = r.title === title && r.season === season && r.episode === episode;
    if (!ok) { failed++; console.log('FAIL', input, '->', [r.title, r.season, r.episode], 'want', [title, season, episode]); }
}

// IMDb id in the name, and URL parameters override the guess
assert.strictEqual(parse('Movie Name tt1234567 1080p.mkv').imdb, 'tt1234567');
const p = parse('random.mp4', { title: 'Re Zero', s: '2', e: '4' });
assert.deepStrictEqual([p.title, p.season, p.episode], ['Re Zero', 2, 4]);

// A film's title bar shows no invented "S01B01"
assert.strictEqual(parse('Inception.2010.1080p.mkv').displayTitle, 'Inception');

assert.strictEqual(failed, 0, failed + ' case(s) failed');
console.log('OK', cases.length, 'names');
