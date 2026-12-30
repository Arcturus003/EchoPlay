/**
 * SubtitleEngine - EchoPlay Derin Altyazı Motoru
 * SRT / WebVTT ayrıştırma, karakter kodlama tespiti (UTF-8 & CP1254),
 * çakışma (overlap) istifleme ve Blob URL yönetimini kapsüller.
 */
(function(window) {
    'use strict';

    function parseTimestamp(timeStr) {
        const m = /^(?:(\d+):)?([0-5]?\d):([0-5]?\d(?:[.,]\d+)?)$/.exec((timeStr || '').trim());
        if (!m) return NaN;
        return Number(m[1] || 0) * 3600 + Number(m[2]) * 60 + Number(m[3].replace(',', '.'));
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
        const b = ArrayBuffer.isView(arrayBuffer)
            ? new Uint8Array(arrayBuffer.buffer, arrayBuffer.byteOffset, arrayBuffer.byteLength)
            : new Uint8Array(arrayBuffer);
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

    // Cue text is plain in memory (plus <i> <b> <u>); only written VTT has these codes
    const ENTITIES = { amp: '&', lt: '<', gt: '>', nbsp: '\u00a0', lrm: '\u200e', rlm: '\u200f' };
    const vttEscape = (s) => s.replace(/&/g, '&amp;').replace(/<(?!\/?[ibu]>)/gi, '&lt;');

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
                const [end, ...settings] = parts[1].trim().split(/\s+/);
                const endTime = parseTimestamp(end);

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
                    // keep <i> <b> <u>, drop <font>, <v Name>, <00:01.000>; "1 < 2" and "<3" are text
                    .replace(/<(?!\/?[ibu]>)(?:\/?[a-z][^>]*|[\d:.]{5,})>/gi, '')
                    .replace(/&(amp|lt|gt|nbsp|lrm|rlm);/g, (m, n) => ENTITIES[n])
                    .trim();
                if (cleanText && Number.isFinite(endTime) && startTime < endTime) {
                    const cue = { startTime, endTime, text: cleanText };
                    const pos = settings.find(s => /^line:(?:-?\d+|(?:\d{1,2}(?:\.\d+)?|100(?:\.0+)?)%)$/.test(s));
                    if (pos) cue.line = pos.slice(5);
                    else if (top) cue.line = '10%';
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

    // SRT (or VTT, returned as it is) to WebVTT; the main process uses it too (sync-score.js)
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
            .map(e => ({ start: e.tStartMs / 1000, end: (e.tStartMs + (e.dDurationMs || 0)) / 1000, text: e.segs.map(s => s.utf8 || '').join('').trim() }))
            .filter(l => l.text);
        return generateVtt(lines.map((l, i) => ({ startTime: l.start, endTime: Math.min(l.end, lines[i + 1] ? lines[i + 1].start : l.end), text: l.text })));
    }

    function generateVtt(cues) {
        let vtt = "WEBVTT\n\n";
        for (let i = 0; i < cues.length; i++) {
            const c = cues[i];
            const settings = c.line ? ` line:${c.line}` : "";
            vtt += `${formatVttTime(c.startTime)} --> ${formatVttTime(c.endTime)}${settings}\n${vttEscape(c.text)}\n\n`;
        }
        return vtt;
    }

    function adjustSync(cues, deltaSeconds) {
        if (!cues || cues.length === 0) return cues;
        for (let i = 0; i < cues.length; i++) {
            // May go below 0, or shifting back would not restore the first lines; formatVttTime writes those as 0
            cues[i].startTime += deltaSeconds;
            cues[i].endTime += deltaSeconds;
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
                    if (videoElement.textTracks[i] !== newTrack.track) videoElement.textTracks[i].mode = 'hidden';
                }
                // Preserve 'showing' if the user turned subtitles back on before a hidden track finished loading
                if (show) newTrack.track.mode = 'showing';
                else if (newTrack.track.mode !== 'showing') newTrack.track.mode = 'hidden';
                placeCues(newTrack.track);
            }
        };

        videoElement.appendChild(newTrack);
        if (!show && newTrack.track) newTrack.track.mode = 'hidden';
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
        const dec = new TextDecoder('utf-8');
        const vint = (pos, keepMarker) => {
            const b = u8[pos];
            if (!b) return null;
            let len = 1, mask = 0x80;
            const max = keepMarker ? 4 : 8;
            while (len <= max && !(b & mask)) { len++; mask >>= 1; }
            if (len > max || pos + len > u8.length) return null;
            let val = keepMarker ? b : (b & (mask - 1));
            for (let i = 1; i < len; i++) val = val * 256 + u8[pos + i];
            return { val, len };
        };

        // Locate the Tracks element (0x1654AE6B) rather than its SeekHead reference
        let tracksStart = -1, tracksEnd = -1;
        for (let i = 0; i < u8.length - 8; i++) {
            if (u8[i] === 0x16 && u8[i + 1] === 0x54 && u8[i + 2] === 0xAE && u8[i + 3] === 0x6B) {
                const tv = vint(i + 4, false);
                const start = tv ? i + 4 + tv.len : -1;
                if (start > 0 && start < u8.length && (u8[start] === 0xAE || u8[start] === 0xBF || u8[start] === 0xEC)) {
                    tracksStart = start;
                    tracksEnd = Math.min(u8.length, start + 512 * 1024, start + tv.val);
                    break;
                }
            }
        }
        if (tracksStart === -1) return tracks;

        let p = tracksStart;
        while (p < tracksEnd - 2) {
            const el = vint(p, true);
            const sz = el && vint(p + el.len, false);
            if (!el || !sz) break;
            const bodyStart = p + el.len + sz.len;
            const next = Math.min(tracksEnd, bodyStart + sz.val);
            if (next < bodyStart) break;
            if (el.val === 0xAE) {
                let trackType = 0, codec = '', lang = 'und', name = '';
                let k = bodyStart;
                while (k < next - 1) {
                    const cid = vint(k, true);
                    const csz = cid && vint(k + cid.len, false);
                    if (!cid || !csz) break;
                    const vPos = k + cid.len + csz.len;
                    const cEnd = vPos + csz.val;
                    if (cEnd > next || cEnd < vPos) break;
                    if (cid.val === 0x83 && csz.val === 1) trackType = u8[vPos];
                    else if (cid.val === 0x86 && csz.val < 64) codec = dec.decode(u8.subarray(vPos, cEnd)).replace(/\0/g, '').trim();
                    else if (cid.val === 0x22B59C && csz.val < 16) lang = dec.decode(u8.subarray(vPos, cEnd)).replace(/\0/g, '').trim();
                    else if (cid.val === 0x536E && csz.val < 256) name = dec.decode(u8.subarray(vPos, cEnd)).replace(/\0/g, '').trim();
                    k = cEnd;
                }
                if (trackType === 2) tracks.audio.push({ codec, name: name || ('Ses (' + lang.toUpperCase() + ')'), lang });
                else if (trackType === 17) tracks.subtitle.push({ codec, name: name || ('Altyazı (' + lang.toUpperCase() + ')'), lang });
            }
            p = next;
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
        parseMatroskaTracks
    };
    // The main process reads downloaded subtitles with the same decoding and SRT conversion
    if (typeof module !== 'undefined' && module.exports) module.exports = window.SubtitleEngine;

})(typeof window !== 'undefined' ? window : globalThis);
