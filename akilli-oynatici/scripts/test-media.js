// Builds the EchoPlay test media set from Blender open movies (CC-BY 3.0).
// Usage: node scripts/test-media.js [outDir]   (default: ../sandbox-test/test-videos)
// Sources are downloaded once into <outDir>/../_indirilen and reused.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const OUT = path.resolve(process.argv[2] || path.join(ROOT, '..', 'sandbox-test', 'test-videos'));
const SRC = path.join(path.dirname(OUT), '_indirilen');
const FFMPEG = path.join(ROOT, 'bin', 'ffmpeg.exe');
const B = 'https://download.blender.org';
const DOWNLOADS = {
    'tears_of_steel_720p.mov': `${B}/demo/movies/ToS/tears_of_steel_720p.mov`,
    'ToS_Dolby51.ac3': `${B}/demo/movies/ToS/Surround-TOS_DVDSURROUND-Dolby%205.1.ac3`,
    'Sintel.2010.720p.mkv.zip': `${B}/durian/movies/Sintel.2010.720p.mkv.zip`,
    'TOS-en.srt': `${B}/demo/movies/ToS/subtitles/TOS-en.srt`,
    'TOS-de.srt': `${B}/demo/movies/ToS/subtitles/TOS-de.srt`,
    'TOS-fr.srt': `${B}/demo/movies/ToS/subtitles/TOS-fr-orig.srt`,
    'sintel_tr.srt': `${B}/durian/subs/sintel_tr.srt`
};
const CLIP = { start: 120, dur: 180 };  // ToS 2:00-5:00: dense dialogue

const src = (f) => path.join(SRC, f);
const out = (...f) => path.join(OUT, ...f);
// Hard link the big originals: same bytes (hash stays exact), no extra disk space
const link = (a, b) => { try { fs.linkSync(a, b); } catch (e) { fs.copyFileSync(a, b); } };
const ff = (args) => { console.log('ffmpeg', args.slice(-1)[0]); execFileSync(FFMPEG, ['-v', 'error', '-y', ...args], { stdio: 'inherit' }); };

function download() {
    fs.mkdirSync(SRC, { recursive: true });
    for (const [name, url] of Object.entries(DOWNLOADS)) {
        if (fs.existsSync(src(name)) || (name.endsWith('.zip') && fs.existsSync(src(name.replace('.zip', ''))))) continue;
        console.log('download', url);
        execFileSync('curl', ['-sS', '-f', '-L', '-o', src(name), url], { stdio: 'inherit' });
    }
    if (fs.existsSync(src('Sintel.2010.720p.mkv.zip'))) {
        execFileSync('tar', ['-xf', src('Sintel.2010.720p.mkv.zip'), '-C', SRC], { stdio: 'inherit' });
        fs.unlinkSync(src('Sintel.2010.720p.mkv.zip'));
    }
}

// ---- SRT helpers ----------------------------------------------------------------
const toSec = (t) => { const [h, m, s] = t.replace(',', '.').split(':'); return (+h) * 3600 + (+m) * 60 + parseFloat(s); };
const toTs = (s, sep = ',') => { s = Math.max(0, s); const ms = Math.round(s * 1000); const h = Math.floor(ms / 3600000), m = Math.floor(ms % 3600000 / 60000), x = Math.floor(ms % 60000 / 1000); return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}${sep}${String(ms % 1000).padStart(3, '0')}`; };
function parseSrt(text) {
    return text.replace(/\r/g, '').split(/\n\n+/).map(block => {
        const m = block.match(/(\d+:\d+:\d+[,.]\d+)\s*-->\s*(\d+:\d+:\d+[,.]\d+)\n([\s\S]*)/);
        return m && { start: toSec(m[1]), end: toSec(m[2]), text: m[3].trim() };
    }).filter(Boolean);
}
const writeSrt = (cues) => cues.map((c, i) => `${i + 1}\n${toTs(c.start)} --> ${toTs(c.end)}\n${c.text}\n`).join('\n');
const clipCues = (cues, start, dur) => cues.filter(c => c.end > start && c.start < start + dur).map(c => ({ ...c, start: c.start - start, end: c.end - start }));

function assFrom(cues) {
    const ts = (s) => toTs(s, '.').replace(/^0/, '').slice(0, -1);   // h:mm:ss.cc
    const head = `[Script Info]
ScriptType: v4.00+
PlayResX: 1280
PlayResY: 534

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Comic Sans MS,34,&H00FFFFFF,&H000000FF,&H00000000,&H64000000,0,0,0,0,100,100,0,0,1,2.5,1,2,40,40,28,1
Style: Sign,Comic Sans MS,30,&H0000E5FF,&H000000FF,&H00301000,&H00000000,1,0,0,0,100,100,1,0,1,2,0,8,40,40,30,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
    const lines = cues.map(c => `Dialogue: 0,${ts(c.start)},${ts(c.end)},Default,,0,0,0,,${c.text.replace(/\n/g, '\\N')}`);
    // Signs on top that overlap dialogue: checks styles, positioning and overlap
    lines.push('Dialogue: 1,0:00:01.00,0:00:08.00,Sign,,0,0,0,,{\\fad(300,300)}AMSTERDAM — 2032');
    lines.push('Dialogue: 1,0:00:40.00,0:00:46.00,Sign,,0,0,0,,{\\pos(640,120)\\frz-4}LABORATUVAR');
    lines.push('Dialogue: 1,0:01:30.00,0:01:36.00,Sign,,0,0,0,,{\\an7\\c&H00FF80&}Not: renkli ve sola dayalı tabela');
    return head + lines.join('\n') + '\n';
}

function build() {
    fs.rmSync(OUT, { recursive: true, force: true });
    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(out('README_TEST.txt'), README);   // first: marks the folder as ours even if the build stops halfway
    const tosEn = parseSrt(fs.readFileSync(src('TOS-en.srt'), 'utf8'));
    const clipSubs = ['en', 'de', 'fr'].map(l => [l, clipCues(parseSrt(fs.readFileSync(src(`TOS-${l}.srt`), 'utf8')), CLIP.start, CLIP.dur)]);
    for (const [l, cues] of clipSubs) fs.writeFileSync(path.join(SRC, `clip.${l}.srt`), writeSrt(cues));
    const cut = ['-ss', String(CLIP.start), '-t', String(CLIP.dur)];
    const TOS = src('tears_of_steel_720p.mov');

    // 01-02: untouched originals (exact OpenSubtitles hash), full length
    link(TOS, out('01_Tears of Steel (2012) 720p.mov'));
    fs.writeFileSync(out('01_Tears of Steel (2012) 720p.en.srt'), fs.readFileSync(src('TOS-en.srt')));
    const shifted = tosEn.map(c => ({ ...c, start: c.start + 3, end: c.end + 3 }));
    fs.writeFileSync(out('01_Tears of Steel (2012) 720p.en.KAYMIS+3sn.srt'), writeSrt(shifted));
    link(src('Sintel.2010.720p.mkv'), out('02_Sintel (2010) 720p.mkv'));
    const sintelTr = fs.readFileSync(src('sintel_tr.srt'), 'utf8');
    fs.writeFileSync(out('02_Sintel (2010) 720p.tr.srt'), sintelTr);
    // Legacy Turkish encoding (Windows-1254): ğ ş ı İ must still render correctly
    const cp1254 = { 'ğ': 0xF0, 'Ğ': 0xD0, 'ş': 0xFE, 'Ş': 0xDE, 'ı': 0xFD, 'İ': 0xDD, 'ç': 0xE7, 'Ç': 0xC7, 'ö': 0xF6, 'Ö': 0xD6, 'ü': 0xFC, 'Ü': 0xDC };
    fs.writeFileSync(out('02_Sintel (2010) 720p.tr.cp1254.srt'), Buffer.from([...sintelTr].map(ch => cp1254[ch] ?? (ch.charCodeAt(0) < 128 ? ch.charCodeAt(0) : 0x3F))));

    // 03: H.264 + official Dolby 5.1 AC3 + 3 embedded subtitle tracks
    ff([...cut, '-i', TOS, ...cut, '-i', src('ToS_Dolby51.ac3'),
        ...clipSubs.flatMap(([l]) => ['-i', path.join(SRC, `clip.${l}.srt`)]),
        '-map', '0:v', '-map', '1:a', ...clipSubs.flatMap((_, i) => ['-map', `${i + 2}:s`]),
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-c:a', 'copy', '-c:s', 'srt',
        '-metadata:s:a:0', 'language=eng', '-metadata:s:a:0', 'title=Dolby Digital 5.1',
        ...clipSubs.flatMap(([l], i) => [`-metadata:s:s:${i}`, `language=${{ en: 'eng', de: 'ger', fr: 'fre' }[l]}`, `-metadata:s:s:${i}`, `title=${{ en: 'English', de: 'Deutsch', fr: 'Français' }[l]}`]),
        out('03_ToS klip - H264 + AC3 5.1 + 3 gomulu altyazi.mkv')]);

    // 04: HEVC Main10 + E-AC3 (typical modern release)
    ff([...cut, '-i', TOS, ...cut, '-i', src('ToS_Dolby51.ac3'), '-map', '0:v', '-map', '1:a',
        '-c:v', 'libx265', '-preset', 'fast', '-crf', '24', '-pix_fmt', 'yuv420p10le', '-tag:v', 'hvc1', '-x265-params', 'log-level=error',
        '-c:a', 'eac3', '-b:a', '384k', out('04_ToS klip - HEVC 10bit + EAC3.mkv')]);

    // 05: AV1 + Opus in WebM (plays natively)
    ff([...cut, '-i', TOS, '-c:v', 'libsvtav1', '-preset', '8', '-crf', '35', '-c:a', 'libopus', '-b:a', '128k', out('05_ToS klip - AV1 + Opus.webm')]);

    // 06: VP9 + AC3 in MKV (needs AC3 transmux AND VP9 re-encode)
    ff([...cut, '-i', TOS, ...cut, '-i', src('ToS_Dolby51.ac3'), '-map', '0:v', '-map', '1:a',
        '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-b:v', '2M', '-c:a', 'copy', out('06_ToS klip - VP9 + AC3.mkv')]);

    // 07: two audio tracks, clearly different (DTS 5.1 + band-limited stereo AAC)
    ff([...cut, '-i', TOS, ...cut, '-i', src('ToS_Dolby51.ac3'),
        '-filter_complex', '[1:a]pan=stereo|FL=FL+0.7*FC|FR=FR+0.7*FC,highpass=f=400,lowpass=f=2800[tel]',
        '-map', '0:v', '-map', '1:a', '-map', '[tel]',
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22', '-c:a:0', 'dca', '-strict', '-2', '-b:a:0', '768k', '-c:a:1', 'aac', '-b:a:1', '128k',
        '-metadata:s:a:0', 'language=eng', '-metadata:s:a:0', 'title=Orijinal DTS 5.1',
        '-metadata:s:a:1', 'language=tur', '-metadata:s:a:1', 'title=Telefon efekti (stereo)',
        out('07_ToS klip - iki ses DTS + AAC.mkv')]);

    // 08: styled ASS subtitle with an attached font (Comic Sans: obvious when the embedded font is used)
    fs.writeFileSync(path.join(SRC, 'clip.en.ass'), assFrom(clipSubs[0][1]));
    ff([...cut, '-i', TOS, '-i', path.join(SRC, 'clip.en.ass'), '-attach', 'C:/Windows/Fonts/comic.ttf', '-metadata:s:t', 'mimetype=font/ttf',
        '-map', '0:v', '-map', '0:a', '-map', '1:s', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22', '-c:a', 'aac', '-c:s', 'ass',
        '-metadata:s:s:0', 'title=English (ASS, tabelalı)', out('08_ToS klip - ASS altyazi + gomulu font.mkv')]);

    // 09: multi-bitrate HLS (quality menu)
    const hls = out('09_HLS coklu kalite');
    fs.mkdirSync(hls);
    ff(['-ss', '120', '-t', '120', '-i', TOS, '-filter_complex', '[0:v]split=3[a][b][c];[a]scale=-2:720[v0];[b]scale=-2:480[v1];[c]scale=-2:360[v2]',
        '-map', '[v0]', '-map', '0:a', '-map', '[v1]', '-map', '0:a', '-map', '[v2]', '-map', '0:a',
        '-c:v', 'libx264', '-preset', 'veryfast', '-g', '48', '-sc_threshold', '0', '-b:v:0', '2800k', '-b:v:1', '1200k', '-b:v:2', '600k', '-c:a', 'aac', '-b:a', '128k',
        '-f', 'hls', '-hls_time', '6', '-hls_playlist_type', 'vod', '-master_pl_name', 'master.m3u8',
        '-var_stream_map', 'v:0,a:0,name:720p v:1,a:1,name:480p v:2,a:2,name:360p', '-hls_segment_filename', path.join(hls, '%v_%03d.ts'), path.join(hls, '%v.m3u8')]);

    // 10: a three-episode "series" sharing one 35 s intro (next episode, auto-next, intro detection, resume)
    const dizi = out('10_EchoTest dizisi');
    fs.mkdirSync(dizi);
    const S = src('Sintel.2010.720p.mkv');
    const episode = (name, parts) => {
        const inputs = parts.flatMap(([file, s, d]) => ['-ss', String(s), '-t', String(d), '-i', file]);
        const fc = parts.map((_, i) => `[${i}:v]scale=1280:534:force_original_aspect_ratio=decrease,pad=1280:534:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=24[v${i}];[${i}:a]aformat=sample_rates=48000:channel_layouts=stereo[a${i}]`).join(';')
            + ';' + parts.map((_, i) => `[v${i}][a${i}]`).join('') + `concat=n=${parts.length}:v=1:a=1[v][a]`;
        ff([...inputs, '-filter_complex', fc, '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-c:a', 'aac', path.join(dizi, name)]);
    };
    const intro = [S, 0, 35];
    episode('EchoTest S01E01.mp4', [intro, [TOS, 40, 180]]);
    episode('EchoTest S01E02.mp4', [[TOS, 220, 30], intro, [TOS, 250, 180]]);   // cold open, then intro
    episode('EchoTest S01E03.mp4', [intro, [TOS, 430, 180]]);

    // 11: deliberately broken — audio 2 s late (audio delay, Smart Sync and A/V sync tests)
    ff([...cut, '-i', TOS, ...cut, '-itsoffset', '2', '-i', TOS, '-map', '0:v', '-map', '1:a',
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22', '-c:a', 'aac', '-b:a', '160k', out('11_ToS klip - SES 2sn GEC (bozuk).mkv')]);
    fs.writeFileSync(out('11_ToS klip - SES 2sn GEC (bozuk).en.srt'), writeSrt(clipSubs[0][1]));

}

const README = `EchoPlay test seti — Blender açık filmleri (Tears of Steel, Sintel; CC-BY 3.0)
Yeniden üretmek için: cd akilli-oynatici && node scripts/test-media.js

01_Tears of Steel (2012) 720p.mov   — orijinal dosya, 12 dk, H.264 + MP3
  * Otomatik Ara: gerçek Türkçe altyazıyı bulmalı (OpenSubtitles; sese uyumu %60+, kaydırma gerekmez)
  * .en.srt: resmi, senkron İngilizce altyazı
  * .en.KAYMIS+3sn.srt: 3 sn geç kalan altyazı -> Akıllı Senkron "-3.0s" bulmalı
  * Uzun dosya: kaldığın yerden devam, ilerleme çubuğu önizlemesi, sarma
02_Sintel (2010) 720p.mkv            — orijinal dosya, 15 dk, H.264 + gerçek AC3 5.1 + 10 gömülü SRT
  * AC3 canlı dönüştürme ve sarma; Ses ve Altyazı menüsünde 10 dil
  * .tr.srt: resmi Türkçe altyazı (UTF-8)
  * .tr.cp1254.srt: aynı altyazı Windows-1254 kodlu -> ğ ş ı İ bozulmadan görünmeli
03 H264 + AC3 5.1 + 3 gömülü altyazı — gömülü altyazı seçimi (EN/DE/FR), diyalog atlama
04 HEVC 10bit + EAC3                  — HEVC canlı dönüştürme (H.264'e) + EAC3 ses
05 AV1 + Opus (WebM)                  — doğrudan oynatma, dönüştürme yok
06 VP9 + AC3                          — AC3 nedeniyle dönüştürme; VP9 da H.264'e çevrilmeli
07 iki ses DTS + AAC                  — ses parçası değiştirme; ikinci parça "telefon" gibi duyulur
08 ASS altyazı + gömülü font          — yazı Comic Sans olmalı (gömülü font), üstte sarı tabelalar
09_HLS coklu kalite/master.m3u8       — Kalite menüsünde 720p / 480p / 360p
10_EchoTest dizisi/                    — 3 bölüm, ortak 35 sn intro (Sintel açılışı)
  * N / sonraki bölüm, bölüm sonunda otomatik geçiş
  * "Opening'i Atla" (Ses parmak izi): E01 0-35 sn, E02'de 30 sn soğuk açılıştan sonra
11 SES 2sn GEC (bozuk)                — bilerek bozuk: ses görüntüden 2 sn geç
  * Resmi altyazıyla Akıllı Senkron: altyazıyı konuşmaya taşır (+2.0s)
  * J tuşuyla ses gecikmesi -2.0: ses düzelir; ardından Akıllı Senkron "Zaten Sese Uygun" demeli
`;

// build() empties OUT: never a folder with someone else's files
if (process.argv[2] && fs.existsSync(OUT) && fs.readdirSync(OUT).length && !fs.existsSync(out('README_TEST.txt'))) {
    console.error(`${OUT} boş değil ve test seti klasörü değil; silinmedi. Boş ya da yeni bir klasör ver.`);
    process.exit(1);
}
download();
build();
console.log('done:', OUT);
