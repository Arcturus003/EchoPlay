/**
 * MediaName - guesses series title, season and episode from a file name or URL.
 * Pure function so it can be tested in Node (test/metadata.test.js).
 * params: URL query values that override the guess (s/season, e/episode/b/bolum, title/dizi).
 */
(function (root) {
    'use strict';

    // S01E05, also a double episode: S01E01E02, S01E01-E02 (the first one counts)
    const SXEX = /\bS0*(\d{1,2})\s*E0*(\d{1,4})(?:-?E\d{1,4})*(?:v\d)?\b/i;

    function parse(src, params, baseHref) {
        params = params || {};
        const urlParams = { get: (k) => (params[k] == null ? null : String(params[k])) };

        let season = parseInt(urlParams.get('s') || urlParams.get('season') || "0");
        let episode = parseInt(urlParams.get('e') || urlParams.get('episode') || urlParams.get('b') || urlParams.get('bolum') || "0");
        let title = urlParams.get('title') || urlParams.get('dizi');

        let pathname = "";
        let filename = "";
        try {
            // Only real URLs/paths go through URL(): "Re:Zero ..." would otherwise parse as scheme "re:"
            if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(src) && !/^(\/|\.\/|blob:)/i.test(src)) throw new Error('plain name');
            const parsedUrl = new URL(src, baseHref || 'file:///');
            pathname = decodeURIComponent(parsedUrl.pathname);
            filename = pathname.split(/[\\/]/).pop();
        } catch (e) {
            // A browser tab title: "Limit Yok izle | Site | Film izle | HD Film izle" names the video first
            pathname = String(src).split(/\s+\|\s+/)[0];
            filename = pathname.split(/[\\/]/).pop();
        }

        // Kalıp 1: OpenAni / Zyapbot CDN (/animes/<slug>/<season>/<episode>-...)
        const animeMatch = pathname.match(/\/animes\/([^\/]+)\/(\d+)\/(\d+)/i);
        let extractedSlug = "";
        if (animeMatch) {
            extractedSlug = animeMatch[1];
            if (!season) season = parseInt(animeMatch[2]);
            if (!episode) episode = parseInt(animeMatch[3]);
        }

        // --- Dosya adını normalize et ---
        let stripped = filename
            .replace(/\.(mp4|m4v|mkv|webm|m3u8|avi|ts|m2ts|mts|mov|wmv|flv|mpe?g|ogv|3gp)$/i, '')
            .replace(/\[[^\]]*\]/g, ' ')    // [TempestFansub], [1080p], [ABCD1234]
            .replace(/\([^)]*\)/g, ' ');    // (BD 1080p), (WEB)

        // Alt çizgiyi boşluğa
        stripped = stripped.replace(/_/g, ' ');

        // An in-between episode: " - 12.5", "S01E12.5", "12.5. Bölüm" (not the 5.1 of the sound)
        const HALF = /(?<=(?:\s-\s|\dE)\d{1,4})\.5(?!\d|\.\d(?!\d))|(?<=\d)\.5(?=\.?\s*(?:bölüm|bolum))/i;
        const half = HALF.test(stripped);
        stripped = stripped.replace(HALF, '');

        // "7. Bölüm", "2. Sezon" kalıplarını normalize et (noktayı kaldır)
        stripped = stripped
            .replace(/(\d+)\.\s*(?=(?:bölüm|bolum|sezon|season))/gi, '$1 ')
            .replace(/\./g, ' ')    // Kalan tüm noktaları boşluğa
            // "EP05", "Show #05", "Show 05v2" -> forms the patterns below know
            .replace(/\bEP(?=\d)|(?<=\s)#(?=\d{1,4}(?:\s|$))/gi, 'EP ')
            .replace(/\b(\d{1,4})v\d\b/gi, '$1')
            .replace(/\s{2,}/g, ' ').trim();

        // Last year-like number of the name (1080p/2160p are not years)
        const years = [...filename.matchAll(/(?:^|\D)((?:19|20)\d{2})(?![\dp])/gi)];
        const year = years.length ? years[years.length - 1][1] : null;
        let movie = false;
        // "Friends 2x05"; with a year it can be a film's name ("10x10 (2018)")
        if (!year) stripped = stripped.replace(/\b(\d{1,2})x(\d{2,3})\b/i, 'S$1E$2');

        // --- SEZON TESPİTİ ---
        let special = false;   // S00E01: season 0 is real there, not "unknown"
        if (!season) {
            const sp = [
                /\b(\d{1,2})(?:st|nd|rd|th)\s+(?:season|sezon)\b/i,   // 3rd Season
                /\b(\d{1,2})\s+(?:season|sezon)\b/i,                   // 2 Sezon
                /\b(?:season|sezon)\s+0*(\d{1,2})\b/i,                 // Season 2
                /\b(?:part|cour|kisim|kısım)\s+0*(\d{1,2})\b/i,        // Part 2
                /\bR(\d)\b/,                                            // R2
                /\bS0*(\d{1,2})\b(?!\w)/i,                              // S2
            ];
            // SxxExx birleşik kontrolü
            const sxex = stripped.match(SXEX);
            if (sxex) {
                season = parseInt(sxex[1]);
                special = season === 0;
            } else {
                for (const p of sp) { const m = stripped.match(p); if (m) { season = parseInt(m[1]); break; } }
            }
        }
        if (!season && !special) season = 1;

        // --- BÖLÜM TESPİTİ ---
        if (!episode) {
            // SxxExx birleşik kontrolü
            const sxex = stripped.match(SXEX);
            if (sxex) {
                episode = parseInt(sxex[2]);
            } else {
                const ep = [
                    /\b(?:ep|episode)\s+0*(\d{1,4})\b/i,                   // Episode 5
                    /\b(\d{1,4})\s+(?:bölüm|bolum)\b/i,                    // 7 Bölüm
                    /\b(?:bölüm|bolum)\s+0*(\d{1,4})\b/i,                  // Bölüm 7
                    /\bE0*(\d{1,4})\b/i,                                    // E05
                    /\s-\s0*(\d{1,4})(?:v\d)?(?:\s|$)/i,                    // - 07
                ];
                for (const p of ep) { const m = stripped.match(p); if (m) { episode = parseInt(m[1]); break; } }
                // A year marks a film: "Blade Runner 2049 (2017)", "Ocean's 11 (2001)" are not episodes
                if (!episode && year) movie = true;
                else if (!episode) { const m = stripped.match(/\s(\d{1,4})\s*$/); if (m) episode = parseInt(m[1]); }   // sondaki numara
            }
            if (half && episode) episode += 0.5;
        }
        // Nothing found: a film (or unknown), not "episode 1"; subtitle search treats episode > 0 as a series
        if (!episode) { movie = true; season = 0; episode = 0; }

        // --- BAŞLIK TEMİZLEME ---
        if (!title) {
            if (extractedSlug) {
                title = extractedSlug
                    .replace(/[-_]+/g, ' ')
                    .replace(/\b\w/g, c => c.toUpperCase());
            } else {
                // Film: the title ends before the year ("1917 2019 1080p" -> "1917"). Scene series: before SxxExx, the
                // language/source/codec tags after it are not the name ("Show.2018.S01E02.GERMAN.ML.BD.AV1-GRP" -> "Show 2018")
                const sx = SXEX.exec(stripped);
                const cut = movie && year ? stripped.lastIndexOf(year) : sx && sx.index > 0 ? sx.index : -1;
                let clean = (cut > 0 ? stripped.slice(0, cut) : stripped)
                    // \b doesn't count ı and ş as letters: the end of a Turkish word needs \p{L}
                    .replace(/(?<![\p{L}\d])türkçe\s*altyaz[ıi](?:l[ıi])?(?![\p{L}\d])/giu, ' ')
                    // "Opus" names the sound only next to other tags; alone it can be the title
                    .replace(/(?<=\b(?:\d{3,4}p|x26[45]|hevc|av1|(?:10|8)bit|bd|bluray|web|dl|rip|bdrip|flac|aac)\s+)opus\b(?:\s+\d\s+\d\b)?|\bopus\s+\d\s+\d\b/gi, ' ')
                    // Kalite/Codec
                    .replace(/\b(1080p|720p|480p|360p|2160p|4k|uhd|fhd|hd|sd|web[\s-]*dl|web[\s-]*rip|bdrip|dvdrip|bluray|blu\s*ray|x264|x265|hevc|h\s*264|h\s*265|avc|aac|flac|10bit|8bit|hi10p|dual\s*audio|multi\s*sub|eng?\s*sub|tr\s*alt|hardcoded|softcoded|online\s+izle|izle(?:\s+online)?)\b/gi, ' ')
                    // SxxExx
                    .replace(SXEX, ' ')
                    // Season/Sezon
                    .replace(/\b\d{1,2}(?:st|nd|rd|th)\s+(?:season|sezon)\b/gi, ' ')
                    .replace(/\b\d{1,2}\s+(?:season|sezon)\b/gi, ' ')
                    .replace(/\b(?:season|sezon)\s+0*\d{1,2}\b/gi, ' ')
                    .replace(/\b(?:part|cour|kisim|kısım)\s+0*\d{1,2}\b/gi, ' ')
                    // Episode/Bölüm
                    .replace(/\b(?:ep|episode)\s+0*\d{1,4}(?:v\d)?\b/gi, ' ')
                    .replace(/\bE0*\d{1,4}(?:v\d)?\b/gi, ' ')
                    .replace(/\b\d{1,4}\s+(?:bölüm|bolum)\b/gi, ' ')
                    .replace(/\b(?:bölüm|bolum)\s+0*\d{1,4}\b/gi, ' ')
                    .replace(/\b(?:bölüm|bolum)\b/gi, ' ')
                    .replace(/\bsecond\s+season\b/gi, ' ')
                    // Fansub tire formatı: - 07
                    .replace(/\s-\s0*\d{1,4}(?:v\d)?\b/gi, ' ')
                    // Versiyon/R tag/S tag
                    .replace(/\bv\d\b/gi, ' ')
                    .replace(/\bR\d\b/g, ' ')
                    .replace(/\bS0*\d{1,2}\b/gi, ' ')
                    .replace(/\s{2,}/g, ' ')
                    // A separator left behind once the episode code is cut: "Show - S01E03" -> "Show"
                    .replace(/^[\s\-–—]+|[\s\-–—]+$/g, '');
                // A number left at the end is dropped only if it is the episode or the year: "Mob Psycho 100 - 05" keeps its 100
                if (!movie) clean = clean.replace(/\s(\d{1,4})\s*$/, (m, n) => +n === episode || (year && +n === +year) ? '' : m).trim();
                title = clean.length >= 2 ? clean : "Video";
            }
        }

        const displayTitle = movie ? title : `${title} - S${season < 10 ? '0' : ''}${season}B${episode < 10 ? '0' : ''}${episode}`;
        return { season, episode, title, displayTitle };
    }

    // Chapters the release itself names as intro/ending/recap/preview, as skip segments.
    // chapters: [{ start, end, title }] sorted by start; a missing end runs to the next chapter.
    // The end is not \b, which doesn't count ş as a letter; [ıi] also takes the capital I of "AÇILIŞ"
    const CHAPTER_KIND = [
        ['op', /^(intro|opening|op(\s*\d+)?|avant|aç[ıi]l[ıi]ş|jener[iİ]k)(?![\p{L}\d_])/iu],
        ['ed', /^(ending|ed(\s*\d+)?|outro|credits|end credits|kapan[ıi]ş)(?![\p{L}\d_])/iu],
        ['recap', /^(recap|previously|özet|önceki bölümde)(?![\p{L}\d_])/iu],
        ['preview', /^(preview|next episode|sonraki bölüm|fragman)(?![\p{L}\d_])/iu]
    ];
    function chapterSkips(chapters, duration) {
        const out = [];
        (chapters || []).forEach((c, i) => {
            const kind = CHAPTER_KIND.find(([, re]) => re.test(String(c.title || '').trim()));
            if (!kind) return;
            const next = chapters[i + 1];
            const end = c.end > c.start ? c.end : next ? next.start : duration;
            if (end - c.start >= 3) out.push({ type: kind[0], start: c.start, end, source: 'Bölüm' });
        });
        return out;
    }

    // What a track is for, from its name: another release names the same thing differently
    // ("English (Dubtitles) SDH [CR]" here, "CC" there), and the first track of the language is often another kind
    const trackKind = (title) => /\b(sdh|cc|hearing|dubtitles?)\b/i.test(title || '') ? 'sdh'
        : /sign|song|forced/i.test(title || '') ? 'signs' : /comment/i.test(title || '') ? 'commentary' : 'full';

    // The track that matches a remembered choice ({ language, title }): same language and title, else the same
    // language and kind, else the same language, else the same title. 'und' (no language tag) matches by title only.
    function pickTrack(tracks, pref) {
        if (!pref || !tracks || !tracks.length) return null;
        const lang = pref.language && pref.language !== 'und' ? pref.language : null;
        return tracks.find(t => lang && t.language === lang && t.title === pref.title)
            || tracks.find(t => lang && t.language === lang && trackKind(t.title) === trackKind(pref.title))
            || tracks.find(t => lang && t.language === lang)
            || tracks.find(t => pref.title && t.title === pref.title) || null;
    }

    // OP/ED/recap times from AniSkip for an anime episode: AniList finds the MAL id by title.
    // getJson(url, opts) is the caller's fetcher (Node in the desktop app, fetch in the browser).
    // Throws when a service can't be reached, so the caller doesn't keep "nothing to skip" for a failed look-up.
    async function aniSkip(getJson, title, season, episode, duration) {
        if (!title || !season || !episode) return [];   // season 0: specials aren't in the season's episode numbers
        const none = (e) => { if (/^(HTTP )?404\b/.test(e.message)) return null; throw e; };   // both services answer 404 for "not found"
        const q = await getJson('https://graphql.anilist.co', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ query: 'query($s:String){Media(search:$s,type:ANIME){idMal}}', variables: { s: season > 1 ? `${title} Season ${season}` : title } })   // shortcut: a text search, can miss a season with its own name; look at AniList's sequels if that shows up
        }).catch(none);
        const mal = q && q.data && q.data.Media && q.data.Media.idMal;
        if (!mal) return [];
        const d = await getJson(`https://api.aniskip.com/v2/skip-times/${mal}/${episode}?types[]=op&types[]=ed&types[]=recap&episodeLength=${Math.round(duration || 0)}`).catch(none);
        return (d && d.found ? d.results : []).map(r => ({ type: r.skipType, start: r.interval.startTime, end: r.interval.endTime, source: 'AniSkip' }));
    }

    // The next episode's address: the number changes in the last part of the path that has it (the file name, else a
    // folder), never in the host ("cdn-1") or the query (a token). The same address back: no episode number found.
    function nextEpisodeUrl(src, episode) {
        const next = (old) => String(Math.floor(episode) + 1).padStart(old.split('.')[0].length, '0');   // E09 -> E10, 007 -> 008
        const [, host = '', path, rest] = /^([a-z]+:\/\/[^/?#]*)?([^?#]*)([^]*)$/i.exec(src);
        // Zyapbot/OpenAni addresses: /season/episode-...
        if (/\/\d+\/\d+-/.test(path)) return host + path.replace(/(\/\d+\/)(\d+)-/, (m, season, old) => season + next(old) + '-') + rest;
        const number = new RegExp(`([eE_.-])(0*${episode})\\b`), parts = path.split('/');
        const at = parts.findLastIndex(p => number.test(p));
        if (at >= 0) parts[at] = parts[at].replace(number, (m, sep, old) => sep + next(old));
        return host + parts.join('/') + rest;
    }

    // Files that count as videos: folder playlists, next episode, drag and drop (main process uses it too)
    // The last four need the desktop's full ffmpeg: browsers and the Android build can't decode them
    const fullFfmpeg = typeof window === 'undefined' ? process.platform !== 'android' : !!root.electronAPI && root.electronAPI.platform !== 'android';
    const VIDEO_EXT = fullFfmpeg ? /\.(mp4|mkv|webm|m4v|mov|avi|ts|m2ts|mts|flv|3gp|wmv|mpe?g|ogv)$/i : /\.(mp4|mkv|webm|m4v|mov|avi|ts|m2ts|mts|flv|3gp)$/i;

    // The order of a folder's videos. Without the extension: its dot put "12.5.mp4" before "12.mp4"
    const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
    const byName = (a, b) => collator.compare(a.replace(VIDEO_EXT, ''), b.replace(VIDEO_EXT, '')) || collator.compare(a, b);

    const api = { parse, chapterSkips, pickTrack, aniSkip, nextEpisodeUrl, byName, VIDEO_EXT };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    else root.MediaName = api;
})(typeof window !== 'undefined' ? window : globalThis);
