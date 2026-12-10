/**
 * SubtitleEngine - EchoPlay Derin Altyazı Motoru
 * SRT / WebVTT ayrıştırma, karakter kodlama tespiti (UTF-8 & CP1254),
 * çakışma (overlap) istifleme ve Blob URL yönetimini kapsüller.
 */
(function(window) {
    'use strict';

    function parseTimestamp(timeStr) {
        if (!timeStr) return 0;
        const cleanStr = timeStr.trim().replace(',', '.');
        const parts = cleanStr.split(':');
        let seconds = 0;
        if (parts.length === 3) {
            seconds = parseFloat(parts[0]) * 3600 + parseFloat(parts[1]) * 60 + parseFloat(parts[2]);
        } else if (parts.length === 2) {
            seconds = parseFloat(parts[0]) * 60 + parseFloat(parts[1]);
        }
        return isNaN(seconds) ? 0 : seconds;
    }

    function formatVttTime(seconds) {
        // Work in whole milliseconds: (62.345 % 1) * 1000 is 344.99..., which floor() turned into 344
        const total = Math.max(0, Math.round(seconds * 1000));
        const h = Math.floor(total / 3600000);
        const m = Math.floor((total % 3600000) / 60000);
        const s = Math.floor((total % 60000) / 1000);
        const ms = total % 1000;
        return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}.${ms.toString().padStart(3, '0')}`;
    }

    function decodeBuffer(arrayBuffer) {
        const b = new Uint8Array(arrayBuffer.buffer ? arrayBuffer.buffer.slice(arrayBuffer.byteOffset, arrayBuffer.byteOffset + arrayBuffer.byteLength) : arrayBuffer);
        // UTF-16 files (common from Windows tools) carry a byte order mark
        if (b[0] === 0xFF && b[1] === 0xFE) return new TextDecoder('utf-16le').decode(b);
        if (b[0] === 0xFE && b[1] === 0xFF) return new TextDecoder('utf-16be').decode(b);
        try {
            return new TextDecoder('utf-8', { fatal: true }).decode(arrayBuffer);
        } catch (err) {
            try {
                return new TextDecoder('windows-1254').decode(arrayBuffer);
            } catch (e2) {
                return new TextDecoder('iso-8859-9').decode(arrayBuffer);
            }
        }
    }

    function parseVttCues(vttText) {
        const cues = [];
        if (!vttText) return cues;
        const lines = vttText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
        let i = 0;

        while (i < lines.length) {
            const line = lines[i].trim();
            if (line.includes('-->')) {
                const parts = line.split('-->');
                const startTime = parseTimestamp(parts[0]);
                const endTime = parseTimestamp(parts[1].trim().split(' ')[0]);

                i++;
                const textLines = [];
                while (i < lines.length && lines[i].trim() !== "" && !lines[i].includes('-->')) {
                    // A bare number right before a timing line is the next cue's index (SRT without blank line);
                    // anywhere else it is dialogue ("1984")
                    const isIndex = /^\d+$/.test(lines[i].trim()) && i + 1 < lines.length && lines[i + 1].includes('-->');
                    if (!isIndex) textLines.push(lines[i].trim());
                    i++;
                }
                const raw = textLines.join('\n');
                // {\an8}: SRT authors' way of putting a line at the top (signs, overlapping speech)
                const top = /\{\\an[789]\}/.test(raw);
                const cleanText = raw
                    .replace(/\{\\[^}]*\}/g, '')                        // other ASS override tags
                    .replace(/<(?!\/?(?:i|b|u)>)[^>]+>/gi, '')            // keep <i> <b> <u>, drop <font> etc.
                    .trim();
                if (cleanText && !isNaN(startTime)) {
                    const cue = { startTime, endTime, text: cleanText };
                    if (top) cue.line = '10%';
                    cues.push(cue);
                }
            } else {
                i++;
            }
        }

        cues.sort((a, b) => a.startTime - b.startTime);

        // Çakışma (Overlap) Konumlandırma: Alttan yukarıya doğru istifle (%90, %82, %74)
        for (let j = 0; j < cues.length; j++) {
            let activeOverlaps = 0;
            for (let k = j - 1; k >= 0; k--) {
                if (cues[k].endTime > cues[j].startTime) {
                    activeOverlaps++;
                } else if (cues[j].startTime - cues[k].endTime > 120) {
                    break;
                }
            }
            if (activeOverlaps > 0 && !cues[j].line) {
                cues[j].line = Math.max(15, 90 - (activeOverlaps * 8)) + "%";
            }
        }
        return cues;
    }

    // SRT (or VTT, returned as it is) to WebVTT; the main process uses it too (subtitle-sources.js)
    function srtToVtt(srtText) {
        const body = srtText.replace(/^﻿/, '').replace(/\r/g, '');
        if (body.startsWith('WEBVTT')) return body;
        return 'WEBVTT\n\n' + body.replace(/(\d{1,2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
    }

    // YouTube captions (timedtext fmt=json3). Its VTT repeats each auto-caption line word by word in
    // 10 ms cues; json3 has every line once. A line ends when the next begins, so one shows at a time.
    function youtubeJson3ToVtt(json) {
        const lines = (json.events || [])
            .filter(e => e.segs && !e.aAppend)
            .map(e => ({ start: e.tStartMs / 1000, end: (e.tStartMs + (e.dDurationMs || 0)) / 1000, text: e.segs.map(s => s.utf8 || '').join('').trim().replace(/&/g, '&amp;').replace(/</g, '&lt;') }))
            .filter(l => l.text);
        return generateVtt(lines.map((l, i) => ({ startTime: l.start, endTime: Math.min(l.end, lines[i + 1] ? lines[i + 1].start : l.end), text: l.text })));
    }

    function generateVtt(cues) {
        let vtt = "WEBVTT\n\n";
        for (let i = 0; i < cues.length; i++) {
            const c = cues[i];
            const settings = c.line ? ` line:${c.line}` : "";
            vtt += `${formatVttTime(c.startTime)} --> ${formatVttTime(c.endTime)}${settings}\n${c.text}\n\n`;
        }
        return vtt;
    }

    function adjustSync(cues, deltaSeconds) {
        if (!cues || cues.length === 0) return cues;
        for (let i = 0; i < cues.length; i++) {
            cues[i].startTime = Math.max(0, cues[i].startTime + deltaSeconds);
            cues[i].endTime = Math.max(0, cues[i].endTime + deltaSeconds);
        }
        return cues;
    }

    let activeBlobUrl = null;

    // show = false: load the cues (sync, dialog skip use them) but keep them off screen
    function applyToVideo(cues, videoElement, label = 'Türkçe', show = true) {
        const cleanVtt = generateVtt(cues);
        const blob = new Blob([cleanVtt], { type: 'text/vtt' });
        
        if (activeBlobUrl) {
            URL.revokeObjectURL(activeBlobUrl);
        }
        activeBlobUrl = URL.createObjectURL(blob);

        let existingTrack = document.getElementById('subtitleTrack');
        if (existingTrack) {
            if (existingTrack.track) existingTrack.track.mode = 'hidden';
            if (existingTrack.src) URL.revokeObjectURL(existingTrack.src);
            existingTrack.remove();
        }

        const newTrack = document.createElement('track');
        newTrack.id = 'subtitleTrack';
        newTrack.label = label;
        newTrack.kind = 'subtitles';
        newTrack.srclang = 'tr';
        newTrack.default = show;
        newTrack.src = activeBlobUrl;

        newTrack.onload = () => {
            if (videoElement.textTracks && videoElement.textTracks.length > 0) {
                for (let i = 0; i < videoElement.textTracks.length; i++) {
                    videoElement.textTracks[i].mode = 'hidden';
                }
                newTrack.track.mode = show ? 'showing' : 'hidden';
                placeCues(newTrack.track);
            }
        };

        videoElement.appendChild(newTrack);
        return activeBlobUrl;
    }

    // 'top': cues near the top of the picture, clear of subtitles burned into the video (fansub releases)
    let cuePosition = 'bottom';
    let topLift = 0;   // % of the video height the cue box is moved up by (CSS --sub-lift)
    const origCuePos = new WeakMap();
    function placeCues(track) {
        for (const c of track.cues || []) {
            if (!origCuePos.has(c)) origCuePos.set(c, { snapToLines: c.snapToLines, line: c.line });
            if (cuePosition === 'top') { c.snapToLines = false; c.line = 4; }
            else {
                const orig = origCuePos.get(c);
                c.snapToLines = orig.snapToLines;
                // A cue placed high on the picture ({n8}) keeps its spot while the cue box is lifted over the controls
                c.line = !orig.snapToLines && typeof orig.line === 'number' && orig.line < 50 ? orig.line + topLift : orig.line;
            }
        }
    }
    function setTopLift(videoElement, pct) {
        if (Math.abs(pct - topLift) < 0.2) return;
        topLift = pct;
        for (const t of videoElement.textTracks) placeCues(t);
    }
    function setCuePosition(videoElement, pos) {
        cuePosition = pos;
        for (const t of videoElement.textTracks) placeCues(t);
    }

    function parseMatroskaTracks(buffer) {
        const u8 = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer instanceof ArrayBuffer ? buffer : buffer.buffer);
        const tracks = { audio: [], subtitle: [] };
        
        let tracksPos = -1;
        for (let i = 0; i < u8.length - 8; i++) {
            if (u8[i] === 0x16 && u8[i+1] === 0x54 && u8[i+2] === 0xAE && u8[i+3] === 0x6B) {
                for (let j = i + 4; j < Math.min(i + 40, u8.length); j++) {
                    if (u8[j] === 0xAE) { tracksPos = i; break; }
                }
                if (tracksPos !== -1) break;
            }
        }
        if (tracksPos === -1) return tracks;

        let p = tracksPos + 4;
        const maxEnd = Math.min(u8.length, tracksPos + 512 * 1024);

        while (p < maxEnd - 4) {
            if (u8[p] === 0xAE) {
                let trackType = 0;
                let codec = '';
                let lang = 'und';
                let name = '';

                const entryLimit = Math.min(maxEnd, p + 1024);
                for (let k = p; k < entryLimit - 4; k++) {
                    if (u8[k] === 0xAE && k > p + 10) break;
                    if (u8[k] === 0x83 && u8[k+1] === 0x81) {
                        trackType = u8[k+2];
                    }
                    if (u8[k] === 0x86) {
                        let sLen = u8[k+1] & 0x7F;
                        if (sLen > 0 && sLen < 64) {
                            let str = '';
                            for (let x = 0; x < sLen; x++) str += String.fromCharCode(u8[k + 2 + x]);
                            codec = str.replace(/\0/g, '').trim();
                        }
                    }
                    if (u8[k] === 0x22 && u8[k+1] === 0xB5 && u8[k+2] === 0x9C) {
                        let sLen = u8[k+3] & 0x7F;
                        if (sLen > 0 && sLen < 16) {
                            let str = '';
                            for (let x = 0; x < sLen; x++) str += String.fromCharCode(u8[k + 4 + x]);
                            lang = str.replace(/\0/g, '').trim();
                        }
                    }
                    if (u8[k] === 0x53 && u8[k+1] === 0x6E) {
                        let sLen = u8[k+2] & 0x7F;
                        if (sLen > 0 && sLen < 64) {
                            let str = '';
                            for (let x = 0; x < sLen; x++) str += String.fromCharCode(u8[k + 3 + x]);
                            name = str.replace(/\0/g, '').trim();
                        }
                    }
                }

                if (trackType === 2) {
                    tracks.audio.push({ codec, name: name || ('Ses (' + lang.toUpperCase() + ')'), lang });
                } else if (trackType === 17) {
                    tracks.subtitle.push({ codec, name: name || ('Altyazı (' + lang.toUpperCase() + ')'), lang });
                }
            }
            p++;
        }
        return tracks;
    }

    window.SubtitleEngine = {
        parseTimestamp,
        formatVttTime,
        decodeBuffer,
        parseVttCues,
        srtToVtt,
        youtubeJson3ToVtt,
        generateVtt,
        adjustSync,
        applyToVideo,
        setCuePosition,
        setTopLift,
        parseMatroskaTracks,
        // Online search languages: [ISO 639-1, menu label, English name (Addic7ed/SubSource), other codes sources use (lower case: ISO 639-2 for OpenSubtitles and MKV tracks, Wyzie, SubDL)]
        SUB_LANGS: [
            ['tr', 'Türkçe', 'Turkish', ['tur']], ['en', 'İngilizce', 'English', ['eng']],
            ['de', 'Almanca', 'German', ['ger', 'deu']], ['fr', 'Fransızca', 'French', ['fre', 'fra']],
            ['es', 'İspanyolca', 'Spanish', ['spa']], ['it', 'İtalyanca', 'Italian', ['ita']],
            ['pt', 'Portekizce', 'Portuguese', ['por', 'pt-pt']],
            ['pb', 'Portekizce (Brezilya)', 'Portuguese (Brazilian)', ['pob', 'pt-br', 'br_pt']], ['ru', 'Rusça', 'Russian', ['rus']],
            ['ar', 'Arapça', 'Arabic', ['ara']], ['nl', 'Felemenkçe', 'Dutch', ['dut', 'nld']],
            ['pl', 'Lehçe', 'Polish', ['pol']], ['el', 'Yunanca', 'Greek', ['gre', 'ell']],
            ['sv', 'İsveççe', 'Swedish', ['swe']], ['ja', 'Japonca', 'Japanese', ['jpn']],
            ['ko', 'Korece', 'Korean', ['kor']], ['zh', 'Çince', 'Chinese', ['chi', 'zho']],
            ['id', 'Endonezce', 'Indonesian', ['ind']], ['hi', 'Hintçe', 'Hindi', ['hin']],
            ['ur', 'Urduca', 'Urdu', ['urd']], ['bn', 'Bengalce', 'Bengali', ['ben', 'bn-in']]
        ]
    };
    // The main process reads downloaded subtitles with the same decoding and SRT conversion
    if (typeof module !== 'undefined' && module.exports) module.exports = window.SubtitleEngine;

})(typeof window !== 'undefined' ? window : globalThis);
