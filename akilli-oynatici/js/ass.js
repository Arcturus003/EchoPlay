/**
 * AssText - reads and restyles ASS/SSA subtitle scripts. Pure text work, so Node can test it (test/unit/ass.test.js);
 * drawing them (libass) is in features.js.
 */
(function (root) {
    'use strict';

    // The script line by line. Style and Dialogue rows also get their columns by name; every other line is just { line }.
    function assRows(content) {
        let sec = '', styleCols = null, eventCols = null;
        return content.split(/\r?\n/).map(line => {
            const t = line.trim(), colon = line.indexOf(':') + 1, kind = t.slice(0, t.indexOf(':') + 1).toLowerCase();
            if (/^\[.*\]$/.test(t)) sec = t.toLowerCase();
            const parts = line.slice(colon).split(',');
            if (kind === 'format:') {
                const names = parts.map(x => x.trim().toLowerCase());
                if (sec.includes('styles')) styleCols = names; else if (sec === '[events]') eventCols = names;
            }
            const cols = kind === 'style:' ? styleCols : kind === 'dialogue:' ? eventCols : null;
            if (!cols) return { line };
            // The last column (Text) may hold commas itself
            const v = parts.slice(0, cols.length - 1).concat(parts.slice(cols.length - 1).join(','));
            const get = (name) => (v[cols.indexOf(name)] || '').trim();
            return {
                line, kind, get, has: (name) => cols.includes(name),
                style: get(kind === 'style:' ? 'name' : 'style').replace(/^\*/, ''),
                with(changes) {   // the same row with some columns replaced; a column the script lacks is left out
                    const out = v.slice();
                    for (const k of Object.keys(changes)) if (cols.includes(k)) out[cols.indexOf(k)] = String(changes[k]);
                    return line.slice(0, colon) + out.join(',');
                }
            };
        });
    }
    const mostUsed = (uses) => Object.keys(uses).sort((a, b) => uses[b] - uses[a])[0];
    // Bottom margin of the most used bottom-aligned dialogue style, in script pixels
    function assMarginV(rows) {
        const styles = {}, uses = {};
        for (const r of rows) {
            if (r.kind === 'style:' && +r.get('alignment') >= 1 && +r.get('alignment') <= 3) styles[r.style] = +r.get('marginv') || 0;
            else if (r.kind === 'dialogue:' && r.style in styles) uses[r.style] = (uses[r.style] || 0) + 1;
        }
        return styles[mostUsed(uses)] || 0;
    }
    // ASS is drawn by libass, which never sees the page's CSS: its dialogue styles get the same look written into
    // the script. Dialogue = styles of lines that are neither placed (\pos, \move) nor karaoke; signs and songs keep theirs.
    const assColour = (hex, pct) => '&H' + [Math.round(255 * (1 - pct / 100)), parseInt(hex.slice(5, 7), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(1, 3), 16)]
        .map(n => n.toString(16).padStart(2, '0')).join('').toUpperCase();
    // font: the first family of the picked one
    function styleAss(content, settings, font, rows = assRows(content)) {
        // Orijinal keeps the release's look; the Alt/Üst position still applies
        const keepLook = settings.subAss === 'original', top = settings.subPos === 'top';
        if (keepLook && !top) return content;
        const uses = {}, fontOf = {}, ssa = /^\s*\[V4 Styles\]/mi.test(content);
        for (const r of rows) {
            if (r.kind === 'style:') fontOf[r.style] = r.get('fontname');
            else if (r.kind === 'dialogue:' && !/\\(pos|move)\(|\\[kK][fo]?\d/.test(r.get('text'))) uses[r.style] = (uses[r.style] || 0) + 1;
        }
        // The release's dialogue font is the one of its most used style: Default, Internal, Flashback, Top... share it
        const main = mostUsed(uses);
        return rows.map(r => {
            if (r.kind !== 'style:' || main === undefined || fontOf[r.style] !== fontOf[main]) return r.line;
            // Üst: bottom-aligned dialogue (an1-3) moves to the same spot at the top (an7-9; 5-7 in SSA's own numbering)
            const al = +r.get('alignment'), place = top && al >= 1 && al <= 3 ? { alignment: al + (ssa ? 4 : 6) } : {};
            if (keepLook) return r.with(place);
            const fs = Math.round((+r.get('fontsize') || 20) * settings.subSize / 100);
            const px = (x) => Math.round(fs * x * 10) / 10;
            const colour = assColour(settings.subColor, settings.subOpacity), e = settings.subEdge, ec = settings.subEdgeColor;
            const [outline, shadow, alpha] = { none: [0, 0, 100], outline: [0.075, 0.03, 100], shadow: [0, 0.07, 90], raised: [0, 0.05, 100],
                depressed: [0.03, 0, 100], glow: [0.11, 0, 45] }[e] || [0, 0, 100];
            return r.with({
                ...place, fontname: font, fontsize: fs, bold: settings.subBold ? -1 : 0, primarycolour: colour, secondarycolour: colour,
                ...(settings.subBgOpacity   // an opaque box: libass paints it in the outline colour, padded by the outline width
                    ? { borderstyle: 3, outlinecolour: assColour(settings.subBgColor, settings.subBgOpacity), outline: px(0.12), shadow: 0 }
                    : { borderstyle: 1, outline: px(outline), shadow: px(shadow), outlinecolour: assColour(ec, alpha), backcolour: assColour(ec, e === 'outline' ? 60 : alpha) })
            });
        }).join('\n');
    }
    function parseAss(rows) {
        const ts = (s) => { const m = s.match(/(\d+):(\d+):(\d+)[.:](\d+)/); return m ? (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]) + (+m[4]) / 100 : NaN; };
        return rows.filter(r => r.kind === 'dialogue:').map(r => ({
            startTime: ts(r.get('start')), endTime: ts(r.get('end')),
            text: r.get('text').replace(/\{[^}]*\}/g, '').replace(/\\[Nn]/g, '\n').trim()
        })).filter(c => c.text && !isNaN(c.startTime)).sort((a, b) => a.startTime - b.startTime);
    }

    const api = { rows: assRows, marginV: assMarginV, style: styleAss, parse: parseAss };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    else root.AssText = api;
})(typeof window !== 'undefined' ? window : globalThis);
