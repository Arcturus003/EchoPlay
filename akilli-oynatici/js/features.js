/**
 * EchoPlay player features layered on top of the main player script:
 * resume + history, next episode, OP/ED skip, screenshot, night mode, ASS/SSA
 * rendering, seek-bar thumbnails, audio delay, subtitle style, A-B loop,
 * frame stepping, sleep timer, chapters, a second subtitle and media keys. Uses the main script's globals (video,
 * currentLocalVideoPath, currentMeta, showFeedback, ...).
 */
(function () {
    'use strict';
    const api = window.electronAPI || null;
    const desktop = !!(api && api.isElectron);
    const fb = (html) => showFeedback(html, window.innerWidth / 2);
    const fmt = (s) => { s = Math.max(0, Math.floor(s)); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0'); };
    const store = {
        get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
        set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
    };
    const settings = Object.assign({
        autoNext: true, autoSubs: true, subHidden: false, subPos: 'bottom', skipSecs: 10,
        speed: 1, volume: 1, muted: false, night: false, dialogSkip: false, autoSkip: false,
        zoom: 'fit', enhance: 'off', subSize: 100, subColor: '#ffffff', subBg: 'none',
        brightness: 100, contrast: 100, saturate: 100, rotate: 0, flipH: false,
        eq: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], eqPreset: 'normal',
        denoise: 'off', deband: false, look: 'none', upscale: 'standard', subFont: 'default'
    }, store.get('echoplay:settings', {}));
    const saveSettings = () => store.set('echoplay:settings', settings);
    const mediaKey = () => currentLocalVideoPath || (currentMeta && currentMeta.displayTitle) || '';

    // ------------------------------------------------------------------ Tools & Picture/Audio tabs
    const tabTools = document.createElement('button');
    tabTools.id = 'tabTools';
    tabTools.textContent = 'Araçlar';
    tabTools.className = 'menu-tab';
    tabSpeed.parentNode.appendChild(tabTools);
    const toolsContent = document.createElement('div');
    toolsContent.id = 'toolsTabContent';
    toolsContent.style.display = 'none';
    speedTabContent.parentNode.appendChild(toolsContent);

    const tabAv = document.createElement('button');
    tabAv.id = 'tabAv';
    tabAv.textContent = 'Görüntü & Ses';
    tabAv.className = 'menu-tab';
    tabSpeed.parentNode.appendChild(tabAv);
    const avContent = document.createElement('div');
    avContent.id = 'avTabContent';
    avContent.style.display = 'none';
    speedTabContent.parentNode.appendChild(avContent);

    const setTab = (active) => {
        for (const [tab, content] of [[tabQuality, qualityTabContent], [tabSpeed, speedTabContent], [tabTools, toolsContent], [tabAv, avContent]]) {
            const on = tab === active;
            tab.classList.toggle('active', on);
            content.style.display = on ? 'block' : 'none';
        }
    };
    tabTools.addEventListener('click', (e) => { e.stopPropagation(); setTab(tabTools); renderTools(); });
    tabAv.addEventListener('click', (e) => { e.stopPropagation(); setTab(tabAv); renderAvTab(); });
    tabQuality.addEventListener('click', () => setTab(tabQuality));
    tabSpeed.addEventListener('click', () => setTab(tabSpeed));

    const touchOnly = matchMedia('(hover: none) and (pointer: coarse)').matches;
    // Keyboard hints mean nothing on a phone
    const hint = (k) => (touchOnly ? '' : ` (${k})`);
    const row = (label, controls) => `<div class="tool-row"><span>${label}</span><span class="seg">${controls}</span></div>`;
    const btn = (id, text, active) => `<button class="menu-btn${active ? ' active' : ''}" data-act="${id}">${text}</button>`;

    function renderTools() {
        toolsContent.innerHTML = [
            row('Ekran görüntüsü' + hint('S'), btn('shot', '<i class="ph-bold ph-camera"></i>')),
            row('Görüntü iyileştirme' + hint('E'), ENHANCE.map(([v, n]) => btn('enh' + v, n, settings.enhance === v)).join('')),
            row('Görüntü' + hint('Z'), ZOOM.map(([v, n]) => btn('zoom' + v, n, settings.zoom === v)).join('')),
            row('Gece modu (ses dengeleme)', btn('night', nightOn ? 'Açık' : 'Kapalı', nightOn)),
            // Next-episode and audio-delay need the desktop app (folder access, ffmpeg)
            desktop || playlist.length ? row('Otomatik sonraki video',btn('autonext', settings.autoNext ? 'Açık' : 'Kapalı', settings.autoNext)) : '',
            desktop ? row('Açılışta Türkçe altyazı', btn('autosubs', settings.autoSubs ? 'Açık' : 'Kapalı', settings.autoSubs)) : '',
            desktop ? row('Opening/ending otomatik atla', btn('autoskip', settings.autoSkip ? 'Açık' : 'Kapalı', settings.autoSkip)) : '',
            desktop ? row(`Ses gecikmesi${hint('J/K')}: ${audioDelay.toFixed(1)}s`, btn('delay-', '−') + btn('delay0', '0') + btn('delay+', '+')) : '',
            chapters.length ? row(`Bölüm${hint('PgUp/PgDn')}`, btn('chap-', '<i class="ph-bold ph-skip-back"></i>') + btn('chap+', '<i class="ph-bold ph-skip-forward"></i>')) : '',
            row('İkinci altyazı', btn('sub2file', 'Dosya') + (sub2.length ? btn('sub2off', 'Kapat', true) : '')),
            sub2Embedded().length ? row('Gömülüden', sub2Embedded().map(s => btn('sub2emb' + s.subtitleIndex, escapeHtml(s.language && s.language !== 'und' ? s.language.toUpperCase() : s.title.slice(0, 10)))).join('')) : '',
            row('A-B döngü' + hint('L'), btn('ab', abState())),
            row('Uyku zamanlayıcı', ['0', '15', '30', '60', 'end'].map(m => btn('sleep' + m, m === '0' ? 'Yok' : m === 'end' ? 'Bölüm' : m + 'dk', sleepMode === m)).join('')),
            row('Altyazı' + hint('V'), btn('subshow', 'Görünür', !settings.subHidden) + btn('subhide', 'Gizli', settings.subHidden)),
            row('Atlama süresi' + hint('← →'), SKIP_SECS.map(n => btn('skip' + n, n + ' sn', settings.skipSecs === n)).join('')),
            row('Altyazı konumu' + hint('U'), btn('posbottom', 'Alt', settings.subPos !== 'top') + btn('postop', 'Üst', settings.subPos === 'top')),
            row(`Altyazı boyutu %${settings.subSize}`, btn('size-', 'A−') + btn('size+', 'A+')),
            row('Altyazı rengi', [['#ffffff', 'Beyaz'], ['#ffeb3b', 'Sarı'], ['#80deea', 'Mavi']].map(([c, n]) => btn('color' + c, n, settings.subColor === c)).join('')),
            row('Yazı tipi', SUB_FONTS.map(([v, n, stack]) => btn('font:' + v, `<span style="font-family:${stack || 'inherit'}">${n}</span>`, settings.subFont === v)).join('')),
            row('Altyazı arka planı', [['none', 'Yok'], ['half', 'Yarı'], ['solid', 'Dolu']].map(([v, n]) => btn('bg' + v, n, settings.subBg === v)).join(''))
        ].join('');
    }
    toolsContent.addEventListener('click', (e) => {
        const b = e.target.closest('[data-act]');
        if (!b) return;
        e.stopPropagation();
        const a = b.dataset.act;
        if (a === 'shot') takeScreenshot();
        else if (a === 'night') toggleNight();
        else if (a === 'autonext') { settings.autoNext = !settings.autoNext; saveSettings(); }
        else if (a.startsWith('enh')) setEnhance(a.slice(3));
        else if (a.startsWith('zoom')) setZoom(a.slice(4));
        else if (a === 'autosubs') { settings.autoSubs = !settings.autoSubs; saveSettings(); }
        else if (a === 'autoskip') { settings.autoSkip = !settings.autoSkip; saveSettings(); }
        else if (a === 'delay-') setAudioDelay(audioDelay - 0.1);
        else if (a === 'delay+') setAudioDelay(audioDelay + 0.1);
        else if (a === 'delay0') setAudioDelay(0);
        else if (a === 'ab') cycleAB();
        else if (a === 'chap-' || a === 'chap+') jumpChapter(a === 'chap+' ? 1 : -1);
        else if (a === 'sub2file') sub2Input.click();
        else if (a === 'sub2off') setSub2([], '');
        else if (a.startsWith('sub2emb')) loadSub2Embedded(Number(a.slice(7)));
        else if (a.startsWith('sleep')) setSleep(a.slice(5));
        else if (a === 'size-' || a === 'size+') { settings.subSize = Math.max(60, Math.min(200, settings.subSize + (a === 'size+' ? 10 : -10))); applySubStyle(); }
        else if (a.startsWith('color')) { settings.subColor = a.slice(5); applySubStyle(); }
        else if (a.startsWith('bg')) { settings.subBg = a.slice(2); applySubStyle(); }
        else if (a.startsWith('font:')) { settings.subFont = a.slice(5); applySubStyle(); }
        else if (a === 'subshow' || a === 'subhide') setSubHidden(a === 'subhide', true);
        else if (/^skip\d+$/.test(a)) setSkipSecs(Number(a.slice(4)));
        else if (a === 'posbottom' || a === 'postop') setSubPos(a === 'postop' ? 'top' : 'bottom', true);
        if (/^(size|color|bg|font:)/.test(a)) drawSub2();   // the second subtitle only redraws on timeupdate (not while paused)
        renderTools();
    });

    // ------------------------------------------------------------------ Picture: zoom and enhancement
    const ZOOM = [['fit', 'Sığdır'], ['fill', 'Doldur'], ['stretch', 'Uzat']];
    const ENHANCE = [['off', 'Kapalı'], ['low', 'Hafif'], ['high', 'Güçlü']];
    function setZoom(v, announce) {
        settings.zoom = ZOOM.some(z => z[0] === v) ? v : 'fit';
        video.style.objectFit = { fit: 'contain', fill: 'cover', stretch: 'fill' }[settings.zoom];
        syncTopLift();
        saveSettings();
        if (announce) fb(`<i class="ph-bold ph-frame-corners"></i> Görüntü: ${ZOOM.find(z => z[0] === settings.zoom)[1]}`);
    }
    function setEnhance(v, announce) {
        settings.enhance = ENHANCE.some(e => e[0] === v) ? v : 'off';
        saveSettings();
        applyFilters();
        if (announce) fb(`<i class="ph-bold ph-sparkle"></i> Görüntü iyileştirme: ${ENHANCE.find(e => e[0] === settings.enhance)[1]}`);
    }
    // Sharpening, denoise, deep colours, colour look and Anime4K all run in the one WebGL pipeline
    const DENOISE = [['off', 'Kapalı'], ['low', 'Hafif'], ['high', 'Güçlü']];
    function applyFilters() {
        const ok = VideoEnhancer.configure(video, {
            sharp: { off: 0, low: 0.4, high: 0.8 }[settings.enhance] || 0,
            denoise: { off: 0, low: 1, high: 2 }[settings.denoise] || 0,
            deband: !!settings.deband,
            look: VideoEnhancer.LOOKS[settings.look] ? settings.look : 'none',
            anime4k: settings.upscale === 'anime4k'
        }, () => fb('<i class="ph-bold ph-warning"></i> Görüntü filtreleri bu videoda kullanılamıyor'), (e) => {
            settings.upscale = 'standard'; saveSettings();
            fb(`<i class="ph-bold ph-warning"></i> Anime4K çalışmadı${/WebGPU/.test(e && e.message) ? ': ekran kartı WebGPU desteklemiyor' : ''}`);
            if (avContent.style.display !== 'none') renderAvTab();
        });
        if (!ok) fb('<i class="ph-bold ph-warning"></i> Ekran kartı WebGL desteklemiyor');
        applyPictureStyle();
        return ok;
    }
    setZoom(settings.zoom);
    // Every new video: one that refused the filters (cross-origin) stopped them, the next one gets them back
    video.addEventListener('loadeddata', () => applyFilters());
    const cycle = (list, cur) => list[(list.findIndex(x => x[0] === cur) + 1) % list.length][0];

    // ------------------------------------------------------------------ Picture adjustments & 10-band Audio EQ
    const EQ_BANDS = ['31', '62', '125', '250', '500', '1k', '2k', '4k', '8k', '16k'];
    // Sound modes: a ready EQ curve each; moving a slider makes it "custom"
    const EQ_PRESETS = {
        normal: ['Varsayılan', [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]],
        action: ['Aksiyon & Vurgu', [5, 4, 2, 0, -1, 0, 2, 3, 3, 2]],
        music: ['Müzik', [3, 2, 1, 0, -1, 0, 1, 2, 3, 3]],
        cinema: ['Sinematik', [4, 3, 1, 0, 0, 1, 2, 2, 3, 3]],
        dialog: ['Diyalog', [-3, -2, -1, 0, 2, 4, 4, 3, 1, 0]],
        bass: ['Bas', [6, 5, 3, 1, 0, 0, 0, 0, 0, 0]]
    };
    // Settings from the 5-band EQ: a named mode keeps its name, hand-set gains start flat
    if (!Array.isArray(settings.eq) || settings.eq.length !== 10) {
        if (!EQ_PRESETS[settings.eqPreset]) settings.eqPreset = 'normal';
        settings.eq = [...EQ_PRESETS[settings.eqPreset][1]];
    }

    function applyPictureStyle() {
        const b = settings.brightness, c = settings.contrast, s = settings.saturate;
        const filter = (b !== 100 || c !== 100 || s !== 100) ? `brightness(${b}%) contrast(${c}%) saturate(${s}%)` : '';
        const rot = ((Number(settings.rotate) || 0) % 360 + 360) % 360;
        const parts = [];
        if (rot) {
            parts.push(`rotate(${rot}deg)`);
            if (rot === 90 || rot === 270) {
                const w = video.clientWidth || 16, h = video.clientHeight || 9;
                parts.push(`scale(${Math.min(w / h, h / w).toFixed(4)})`);
            }
        }
        if (settings.flipH) parts.push('scaleX(-1)');
        const transform = parts.join(' ');
        for (const el of [video, videoWrapper.querySelector('.enhance-canvas')]) {
            if (!el) continue;
            el.style.filter = filter;
            el.style.transform = transform;
        }
    }
    window.addEventListener('resize', applyPictureStyle);
    applyPictureStyle();

    function applyEQ(quiet) {
        const ok = SpeechSyncEngine.setEQ(video, settings.eq);
        if (!ok && !quiet) fb('<i class="ph-bold ph-warning"></i> Ses ekolayzırı bu videoda kullanılamıyor');
        return ok;
    }

    function renderAvTab() {
        const slider = (id, label, min, max, step, val, unit) =>
            `<div class="av-slider-row"><span>${label}</span><input type="range" data-av="${id}" min="${min}" max="${max}" step="${step}" value="${val}"><span class="av-val" data-av-val="${id}">${val}${unit}</span></div>`;
        const eqVal = (g) => (g > 0 ? '+' : '') + g;
        const gpu = VideoEnhancer.webgpuAvailable();
        avContent.innerHTML = [
            `<div class="av-sec-head"><span>Görüntü</span><button type="button" class="av-reset" data-av-act="resetPic">Sıfırla</button></div>`,
            slider('brightness', 'Parlaklık', 50, 150, 5, settings.brightness, '%'),
            slider('contrast', 'Kontrast', 50, 150, 5, settings.contrast, '%'),
            slider('saturate', 'Doygunluk', 0, 200, 5, settings.saturate, '%'),
            row(`Döndür (${settings.rotate}°)`, btn('rot', '+90°') + btn('flip', 'Aynala', settings.flipH)),
            `<div class="av-divider"></div>`,
            `<div class="av-sec-head"><span>Video Filtreleri</span><button type="button" class="av-reset" data-av-act="resetFx">Sıfırla</button></div>`,
            row('Büyütme', btn('up:standard', 'Standart', settings.upscale !== 'anime4k')
                + `<button class="menu-btn${settings.upscale === 'anime4k' ? ' active' : ''}" data-act="up:anime4k"${gpu ? '' : ' disabled title="Ekran kartı WebGPU desteklemiyor"'}>Anime4K</button>`),
            row('Netleştirme', ENHANCE.map(([v, n]) => btn('enh' + v, n, settings.enhance === v)).join('')),
            row('Gürültü azaltma', DENOISE.map(([v, n]) => btn('dn:' + v, n, settings.denoise === v)).join('')),
            row('Derin renkler', btn('deband', settings.deband ? 'Açık' : 'Kapalı', settings.deband)),
            `<div class="av-sub-head">Renkler</div>`,
            `<div class="look-grid">${Object.entries(VideoEnhancer.LOOKS).map(([k, l]) =>
                `<button type="button" class="look-tile${settings.look === k ? ' active' : ''}" data-act="look:${k}" aria-pressed="${settings.look === k}"><span class="look-thumb" data-look="${k}"></span><span class="look-name">${l.name}</span></button>`).join('')}</div>`,
            `<div class="av-divider"></div>`,
            `<div class="av-sec-head"><span>Ses Modları</span><button type="button" class="av-reset" data-av-act="resetEq">Sıfırla</button></div>`,
            `<div class="seg seg-wrap">${Object.entries(EQ_PRESETS).map(([k, [name]]) => btn('eqp:' + k, name, settings.eqPreset === k)).join('')}</div>`,
            `<div class="eq-grid">${EQ_BANDS.map((lbl, i) => `<label class="eq-band"><span class="av-val" data-av-val="eq${i}">${eqVal(settings.eq[i] || 0)}</span>`
                + `<input type="range" data-av="eq${i}" min="-12" max="12" step="1" value="${settings.eq[i] || 0}" aria-label="${lbl} Hz"><span class="eq-hz">${lbl}</span></label>`).join('')}</div>`
        ].join('');
        drawLookThumbs();
    }
    // Each tile shows the paused/current frame through its look
    function drawLookThumbs() {
        const keys = Object.keys(VideoEnhancer.LOOKS);
        const shots = VideoEnhancer.previewLooks(video, keys, 128, 72);
        if (!shots) return;
        keys.forEach((k, i) => {
            const slot = avContent.querySelector(`.look-thumb[data-look="${k}"]`);
            if (slot) slot.replaceChildren(shots[i]);
        });
    }

    avContent.addEventListener('input', (e) => {
        const inp = e.target.closest('input[data-av]');
        if (!inp) return;
        e.stopPropagation();
        const k = inp.dataset.av, val = Number(inp.value);
        const valEl = avContent.querySelector(`[data-av-val="${k}"]`);
        if (k.startsWith('eq')) {
            const idx = Number(k.slice(2));
            settings.eq[idx] = val;
            settings.eqPreset = 'custom';
            if (valEl) valEl.textContent = (val > 0 ? '+' : '') + val;
            avContent.querySelectorAll('[data-act^="eqp:"]').forEach(b => b.classList.remove('active'));
            applyEQ();
        } else {
            settings[k] = val;
            if (valEl) valEl.textContent = val + '%';
            applyPictureStyle();
        }
        saveSettings();
    });

    avContent.addEventListener('click', (e) => {
        const actBtn = e.target.closest('[data-av-act], [data-act]');
        if (!actBtn) return;
        e.stopPropagation();
        const avAct = actBtn.dataset.avAct;
        const act = actBtn.dataset.act;
        if (avAct === 'resetPic') {
            settings.brightness = 100; settings.contrast = 100; settings.saturate = 100;
            settings.rotate = 0; settings.flipH = false;
            applyPictureStyle(); saveSettings(); renderAvTab();
        } else if (avAct === 'resetFx') {
            Object.assign(settings, { upscale: 'standard', enhance: 'off', denoise: 'off', deband: false, look: 'none' });
            saveSettings(); applyFilters(); renderAvTab();
        } else if (act && /^(up|dn|look):|^enh|^deband$/.test(act)) {
            if (act.startsWith('up:')) settings.upscale = act.slice(3);
            else if (act.startsWith('dn:')) settings.denoise = act.slice(3);
            else if (act.startsWith('look:')) settings.look = act.slice(5);
            else if (act.startsWith('enh')) settings.enhance = act.slice(3);
            else settings.deband = !settings.deband;
            saveSettings(); applyFilters(); renderAvTab();
        } else if (avAct === 'resetEq') {
            settings.eq = [...EQ_PRESETS.normal[1]]; settings.eqPreset = 'normal';
            applyEQ(); saveSettings(); renderAvTab();
        } else if (act === 'rot') {
            settings.rotate = (settings.rotate + 90) % 360;
            applyPictureStyle(); saveSettings(); renderAvTab();
        } else if (act === 'flip') {
            settings.flipH = !settings.flipH;
            applyPictureStyle(); saveSettings(); renderAvTab();
        } else if (act && act.startsWith('eqp:')) {
            const p = act.slice(4);
            if (EQ_PRESETS[p]) {
                settings.eqPreset = p;
                settings.eq = [...EQ_PRESETS[p][1]];
                applyEQ(); saveSettings(); renderAvTab();
            }
        }
    });

    // ------------------------------------------------------------------ Subtitle style
    // JASSUB inserts its canvas box next to the video; the wrapper is a flex row, so overlay it
    const assLayout = document.createElement('style');
    assLayout.textContent = '.video-wrapper > .JASSUB { position: absolute !important; inset: 0; pointer-events: none; }';
    document.head.appendChild(assLayout);
    // The cue box sits --sub-lift px higher to clear the controls; high-placed cues get it back as a % of the video.
    // ASS draws on the picture itself: its bottom-aligned styles get a larger margin, only as much as the black bar
    // under the picture doesn't already give. Signs (top, \pos) stay where the release put them.
    var assLift = { px: 0, picH: 0 };   // var: setZoom runs this before the declarations below are reached
    function syncTopLift() {
        const h = video.clientHeight, w = video.clientWidth;
        if (!h) return;
        const lift = parseFloat(getComputedStyle(videoWrapper).getPropertyValue('--sub-lift')) || 0;
        SubtitleEngine.setTopLift(video, lift / h * 100);
        const picH = settings.zoom === 'fit' && video.videoWidth ? Math.min(h, w * video.videoHeight / video.videoWidth) : h;
        assLift = { px: Math.max(0, lift - (h - picH) / 2), picH };
        applyAssLift();
    }
    var assBase = null;   // { content, playResY, applied }
    var assLiftTimer = 0;
    function applyAssLift() {
        if (!assBase || !assRenderer || !assLift.picH) return;
        const extra = Math.ceil(assLift.px * assBase.playResY / assLift.picH);
        if (extra === assBase.applied) return;
        assBase.applied = extra;
        clearTimeout(assLiftTimer);   // resizing fires this many times; reload the track once it settles
        assLiftTimer = setTimeout(() => { if (assRenderer) assRenderer.setTrack(liftAss(assBase.content, extra)); }, 250);
    }
    // Dialogue drawn at the bottom by its style, with no override that places it elsewhere, gets `extra` more
    // bottom margin (script pixels). Exported for tests through EchoAss.lift.
    function liftAss(content, extra) {
        if (!extra) return content;
        const lines = content.split(/\r?\n/);
        const styles = {};
        let sec = '', sFmt = null, eFmt = null;
        const cols = (line) => line.slice(line.indexOf(':') + 1).split(',').map(x => x.trim().toLowerCase());
        return lines.map(line => {
            const t = line.trim();
            if (/^\[.*\]$/.test(t)) { sec = t.toLowerCase(); return line; }
            if (/^format:/i.test(t)) { if (sec.includes('styles')) sFmt = cols(t); else if (sec === '[events]') eFmt = cols(t); return line; }
            if (/^style:/i.test(t) && sFmt) {
                const v = t.slice(6).split(',').map(x => x.trim());
                styles[v[sFmt.indexOf('name')]] = { align: +v[sFmt.indexOf('alignment')], mv: +v[sFmt.indexOf('marginv')] || 0 };
                return line;
            }
            if (!/^dialogue:/i.test(t) || !eFmt) return line;
            const head = line.slice(0, line.indexOf(':') + 1), body = line.slice(head.length);
            const parts = body.split(','), n = eFmt.length;
            const fields = parts.slice(0, n - 1), text = parts.slice(n - 1).join(',');
            const st = styles[fields[eFmt.indexOf('style')].trim()] || styles[fields[eFmt.indexOf('style')].trim().replace(/^\*/, '')];
            const mi = eFmt.indexOf('marginv');
            if (!st || st.align < 1 || st.align > 3 || mi < 0 || /\\(an[4-9]|a(5|6|7|9|10|11)\b|pos\(|move\()/.test(text)) return line;
            fields[mi] = String((+fields[mi] || st.mv) + extra);
            return head + fields.join(',') + ',' + text;
        }).join('\n');
    }
    const cueStyle = document.createElement('style');
    document.head.appendChild(cueStyle);
    // Text subtitles only: ASS carries its own fonts. Fonts every Windows install has.
    const SUB_FONTS = [['default', 'Varsayılan', ''], ['arial', 'Arial', 'Arial, Helvetica, sans-serif'], ['verdana', 'Verdana', 'Verdana, Geneva, sans-serif'],
        ['trebuchet', 'Trebuchet', "'Trebuchet MS', sans-serif"], ['cambria', 'Cambria', 'Cambria, Georgia, serif']];
    const subFontStack = () => (SUB_FONTS.find(f => f[0] === settings.subFont) || SUB_FONTS[0])[2];
    function applySubStyle() {
        const bg = { none: 'transparent', half: 'rgba(0,0,0,0.5)', solid: 'rgba(0,0,0,0.9)' }[settings.subBg] || 'transparent';
        const font = subFontStack();
        const look = `font-size: ${Math.round(22 * settings.subSize / 100)}px; color: ${settings.subColor}; background: ${bg};${font ? ` font-family: ${font};` : ''}`;
        cueStyle.textContent = `::cue { ${look} } .enhance-cues span { ${look} }`;
        document.documentElement.style.setProperty('--sub-scale', settings.subSize / 100);   // the mini player's size scales with it
        videoWrapper.classList.toggle('subs-hidden', !!settings.subHidden);
        videoWrapper.classList.toggle('subs-top', settings.subPos === 'top');
        SubtitleEngine.setCuePosition(video, settings.subPos);
        syncTopLift();
        const hb = document.getElementById('subHideBtn');
        if (hb) {
            hb.setAttribute('aria-pressed', String(!!settings.subHidden));
            hb.innerHTML = settings.subHidden ? '<i class="ph-bold ph-eye-closed"></i> Ekranda gizli' : '<i class="ph-bold ph-eye"></i> Ekranda görünür';
        }
        saveSettings();
    }
    // How far ←/→ and the skip buttons jump; the number drawn in the buttons follows it
    const SKIP_SECS = [5, 10, 15, 30];
    function setSkipSecs(n) {
        settings.skipSecs = SKIP_SECS.includes(n) ? n : 10;
        window.echoSkipSeconds = settings.skipSecs;
        document.querySelectorAll('.skip-btn .skip-text').forEach(el => { el.textContent = settings.skipSecs; });
        document.getElementById('rewindBtn').title = settings.skipSecs + ' Saniye Geri';
        document.getElementById('forwardBtn').title = settings.skipSecs + ' Saniye İleri';
        saveSettings();
    }
    setSkipSecs(settings.skipSecs);

    // Top: clear of subtitles burned into the picture (most fansub releases)
    function setSubPos(pos, announce) {
        settings.subPos = pos;
        applySubStyle();
        if (announce) fb(`<i class="ph-bold ph-arrows-vertical"></i> Altyazı ${pos === 'top' ? 'üstte' : 'altta'}`);
    }
    function setSubHidden(on, announce) {
        settings.subHidden = on;
        applySubStyle();
        if (announce) fb(on ? '<i class="ph-bold ph-eye-closed"></i> Altyazı gizlendi (V ile geri aç)' : '<i class="ph-bold ph-eye"></i> Altyazı görünür');
    }
    document.getElementById('subHideBtn').addEventListener('click', (e) => { e.stopPropagation(); setSubHidden(!settings.subHidden, true); });
    applySubStyle();

    // ------------------------------------------------------------------ Resume + history
    // Desktop keeps this in userData/watch-state.json (survives crashes); web uses localStorage
    let state = { positions: store.get('echoplay:positions', {}), history: store.get('echoplay:history', []) };
    let stateLoaded = !(desktop && api.loadState);
    const stateReady = desktop && api.loadState
        ? api.loadState()
            .then(s => { state = { positions: s.positions || {}, history: s.history || [], subs: s.subs || {}, folders: s.folders || [] }; stateLoaded = true; })
            .catch(() => { stateLoaded = true; })
        : Promise.resolve();
    function persistState() {
        if (!stateLoaded) return;
        if (desktop && api.saveState) api.saveState(state);
        else { store.set('echoplay:positions', state.positions); store.set('echoplay:history', state.history); }
    }

    let resumedKey = null;
    // The file the video element holds now. Opening another file changes the path (and title) before the
    // old video stops playing; saving under those would give the old position to the new file.
    let loaded = null;   // { key, path, title }
    let lastSave = 0;
    function savePosition(force) {
        const key = loaded && loaded.key;
        if (!key || !isFinite(video.duration) || video.duration < 60 || resumeWaiting(key)) return;
        if (!force && Date.now() - lastSave < 5000) return;
        lastSave = Date.now();
        const finished = video.currentTime > video.duration - 30;
        // Re-insert so keys stay in last-saved order: episodes left during the ending are never deleted, so cap them
        delete state.positions[key];
        if (!finished) state.positions[key] = video.currentTime;
        const posKeys = Object.keys(state.positions);
        for (const k of posKeys.slice(0, Math.max(0, posKeys.length - 500))) delete state.positions[k];
        // The folder remembers its last episode really watched itself: the 15-entry history forgets it
        const folder = loaded.path && (finished || video.currentTime >= 60) && (state.folders || []).find(f => f.dir === dirOf(loaded.path));
        if (folder) folder.last = { key, done: finished, title: loaded.title, t: video.currentTime };
        state.history = state.history.filter(h => h.key !== key);
        state.history.unshift({ key, path: loaded.path, title: loaded.title, t: video.currentTime, dur: video.duration, done: finished, ts: Date.now() });
        state.history = state.history.slice(0, 15);
        // The subtitle and its shift, so reopening the file doesn't undo the user's sync
        if (parsedDialogues.length) {
            state.subs = state.subs || {};
            delete state.subs[key];   // re-insert: keys stay in last-saved order for the cap below
            state.subs[key] = { sig: subSignature(), offset: subtitleSyncOffset, url: currentSubUrl };
            const keys = Object.keys(state.subs);
            for (const k of keys.slice(0, Math.max(0, keys.length - 200))) delete state.subs[k];
        }
        persistState();
    }
    video.addEventListener('timeupdate', () => savePosition(false));
    video.addEventListener('pause', () => savePosition(true));
    window.addEventListener('beforeunload', () => savePosition(true));

    // A file that fails to play directly is reloaded through the ffmpeg stream right after the resume
    // seek, starting at 0 again. Until playback reaches the resume point, seek there on such a reload
    // and don't let the early position overwrite the saved one.
    let resumePending = null;   // { key, t, until }
    const resumeWaiting = (key) => resumePending && resumePending.key === key && Date.now() < resumePending.until
        && video.currentTime < resumePending.t - 5;

    video.addEventListener('loadedmetadata', async () => {
        const key = mediaKey();
        if (key && key === resumedKey) {   // same file reloaded (fallback stream, audio switch, delay change)
            if (resumeWaiting(key)) video.currentTime = resumePending.t;
            return;
        }
        if (!key) return;
        resumedKey = key;
        loaded = { key, path: currentLocalVideoPath || '', title: currentMeta ? currentMeta.displayTitle : key };
        resumePending = null;
        hideEndCard();
        onNewMedia();
        refreshPlaylist();
        await stateReady;
        const t = state.positions[key];
        if (t > 15 && isFinite(video.duration) && t < video.duration - 30) {
            resumePending = { key, t, until: Date.now() + 30000 };
            const bar = document.getElementById('progressContainer');
            bar.classList.add('slide');
            setTimeout(() => bar.classList.remove('slide'), 900);
            video.currentTime = t;
            fb(`<i class="ph-bold ph-clock-counter-clockwise"></i> Kaldığın yerden: ${fmt(t)}`);
        }
        // The audio language picked in an earlier file of the series. After the resume seek: the switch
        // reloads the video at the position it reads, and read before the seek that is the start.
        if (!desktop || !currentLocalVideoPath || key !== resumedKey) return;
        const audio = currentMediaTracks.audioTracks || [];
        const at = MediaName.pickTrack(audio, settings.audioTrack), ai = audio.indexOf(at);
        if (ai > 0 && ai !== activeAudioTrackIndex) switchAudioTrack(at, ai);
    });

    function renderHistory() {
        const splash = document.getElementById('splashScreen');
        if (!splash || !desktop) return;
        let box = document.getElementById('historyList');
        if (!box) {
            box = document.createElement('div');
            box.id = 'historyList';
            splash.appendChild(box);
        }
        const hist = state.history.filter(h => h.path);
        const folders = (state.folders || []).slice(0, 6);
        box.innerHTML = '';
        splash.classList.toggle('has-history', hist.length > 0 || folders.length > 0);
        box.classList.toggle('two', folders.length > 0 && hist.length > 0);
        // Up to 5 recent shows, one per folder, switchable with the arrows/dots under the card
        const seen = new Set(), recent = hist.filter(h => { const d = dirOf(h.path); return !seen.has(d) && seen.add(d); }).slice(0, 5);
        if (recent.length) box.appendChild(resumeDeck(recent, folders));
        const shelf = (title) => {
            const sec = document.createElement('section');
            sec.innerHTML = `<h2 class="history-title">${title}</h2><div class="shelf"></div>`;
            box.appendChild(sec);
            return sec.lastChild;
        };
        if (folders.length) {
            const row = shelf('Klasörler');
            folders.forEach(f => row.appendChild(folderCard(f)));
        }
        const loose = hist.filter(h => !recent.some(r => dirOf(r.path) === dirOf(h.path)) && !folders.some(f => f.dir === dirOf(h.path))).slice(0, 3);
        if (loose.length) {
            const row = shelf('Son videolar');
            loose.forEach(h => {
                const b = document.createElement('button');
                b.className = 'history-item';
                b.innerHTML = `<span class="name">${escapeHtml(h.title)}</span><small>${h.done ? 'İzlendi' : fmt(h.t) + ' / ' + fmt(h.dur)}</small>`;
                b.onclick = (e) => { e.stopPropagation(); api.openPath(h.path); };
                row.appendChild(b);
            });
        }
    }
    const dirName = (dir) => dir.split(/[\\/]/).pop();
    let resumeIdx = 0;
    function resumeDeck(recent, folders) {
        const deck = document.createElement('section');
        deck.className = 'resume-deck';
        deck.setAttribute('aria-roledescription', 'carousel');
        deck.setAttribute('aria-label', 'Son izlenenler');
        const show = (i) => {
            resumeIdx = (i + recent.length) % recent.length;
            const h = recent[resumeIdx];
            const card = resumeCard(h, folders.find(f => f.dir === dirOf(h.path)));
            const old = deck.querySelector('.resume-card');
            old ? old.replaceWith(card) : deck.prepend(card);
            deck.querySelectorAll('.resume-dot').forEach((d, j) => d.setAttribute('aria-current', j === resumeIdx));
        };
        if (recent.length > 1) {
            const nav = document.createElement('div');
            nav.className = 'resume-nav';
            nav.innerHTML = '<button class="resume-arrow" data-d="-1" aria-label="Önceki"><i class="ph-bold ph-caret-left"></i></button>'
                + recent.map((h, j) => `<button class="resume-dot" data-i="${j}" aria-label="${escapeHtml(h.title)}"></button>`).join('')
                + '<button class="resume-arrow" data-d="1" aria-label="Sonraki"><i class="ph-bold ph-caret-right"></i></button>';
            nav.onclick = (e) => {
                e.stopPropagation();
                const b = e.target.closest('button');
                if (b) show(b.dataset.i !== undefined ? +b.dataset.i : resumeIdx + +b.dataset.d);
            };
            deck.appendChild(nav);
            deck.addEventListener('keydown', (e) => {
                if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
                e.preventDefault(); e.stopPropagation();
                show(resumeIdx + (e.key === 'ArrowRight' ? 1 : -1));
                deck.querySelector('.resume-dot[aria-current="true"]').focus();
            });
        }
        show(Math.min(resumeIdx, recent.length - 1));
        return deck;
    }
    // The last video watched: its episode code large, time left, and one amber way forward
    function resumeCard(h, folder) {
        const m = MediaName.parse(h.path.split(/[\\/]/).pop());
        const next = h.done && folder;   // finished: the folder goes on with the next episode
        const ep = m.episode ? m.episode + (next ? 1 : 0) : 0;
        const left = Math.max(1, Math.round((h.dur - h.t) / 60));
        const card = document.createElement('div');
        card.className = 'resume-card';
        card.innerHTML = (ep ? `<div class="resume-code"><b>B${String(ep).padStart(2, '0')}</b><span>${m.season || 1}. sezon</span></div>` : '<div class="resume-code"><b><i class="ph-bold ph-film-slate"></i></b></div>')
            + `<div class="resume-info"><h3>${escapeHtml(folder ? dirName(folder.dir) : m.title)}</h3>`
            + `<p>${next ? 'Sıradaki bölüm seni bekliyor' : h.done ? 'İzledin' : `${fmt(h.t)} izlendi · ${left} dakika kaldı`}</p>`
            + `<div class="splash-actions"><button class="btn btn-go" data-a="go"><i class="ph-fill ph-play"></i> ${next ? 'Sıradakini oynat' : h.done ? 'Yeniden izle' : 'Devam et'}</button>`
            + (!h.done ? '<button class="btn btn-secondary" data-a="restart">Baştan başlat</button>' : '') + '</div></div>'
            + (!h.done ? `<div class="resume-bar"><i style="width:${(100 * h.t / h.dur).toFixed(1)}%"></i></div>` : '');
        card.onclick = (e) => {
            const a = e.target.closest('[data-a]');
            e.stopPropagation();
            if (!a) return;
            if (a.dataset.a === 'restart') { delete state.positions[h.key]; persistState(); }
            if (a.dataset.a === 'go' && next) openFolder(folder);
            else api.openPath(h.path);
        };
        return card;
    }
    // A folder card: where it was left, one tick per episode, "6/13 izlendi" or "Sezon tamamlandı"
    function folderCard(f) {
        const b = document.createElement('button');
        b.className = 'history-item folder';
        b.title = f.dir;
        const inDir = state.history.filter(h => h.path && dirOf(h.path) === f.dir);
        const last = f.last || inDir.find(h => h.done || h.t >= 60) || inDir[0];
        const where = !last ? 'Henüz başlanmadı' : last.done ? `${escapeHtml(last.title)} izlendi` : `${escapeHtml(last.title)} · ${fmt(last.t)}`;
        b.innerHTML = `<span class="name">${escapeHtml(f.dir.split(/[\\/]/).pop())}</span><small>${where}</small>`;
        b.onclick = (e) => { e.stopPropagation(); openFolder(f); };
        api.listFolder(f.sample).then(items => {
            if (!items || items.length < 2) return;
            const n = items.length, w = watchedCount(items);
            const ticks = n > 60
                ? `<div class="ticks bar"><i style="width:${(100 * w / n).toFixed(1)}%"></i></div>`
                : `<div class="ticks">${items.map((_, i) => `<i class="${i < w ? 'w' : i === w ? 'c' : ''}"></i>`).join('')}</div>`;
            // Only the number that changed moves
            const roll = f.shownCount !== undefined && f.shownCount !== w ? ' class="roll"' : '';
            b.insertAdjacentHTML('beforeend', ticks + (w >= n ? '<span class="season-done">Sezon tamamlandı</span>'
                : `<span class="count"><b${roll}>${w}</b>/${n} izlendi</span>`));
            if (f.shownCount !== w) { f.shownCount = w; persistState(); }
        }).catch(() => {});
        return b;
    }
    stateReady.then(renderHistory);

    // ------------------------------------------------------------------ Folder as a playlist
    // Desktop: the next file comes from the folder on disk (same name order as below).
    // Web: no paths, so the chosen folder's files are kept here.
    const { VIDEO_EXT } = MediaName;
    let playlist = [];
    let lastFile = null;
    // A file the user opens is a new start even if it is the one already playing: resume from its saved place
    // (the same-file check in loadedmetadata is for reloads like the ffmpeg fallback or an audio switch)
    window.echoHooks.onLoadUserVideo = (file) => { lastFile = file; resumedKey = null; };
    if (desktop && api.onOpenExternalFile) api.onOpenExternalFile(() => { resumedKey = null; });
    const folderInput = document.getElementById('folderInput');
    for (const id of ['openFolderBtn', 'splashFolderBtn']) {
        const b = document.getElementById(id);
        if (b) b.addEventListener('click', (e) => { e.stopPropagation(); folderInput.click(); });
    }
    function playFolder(all) {
        const files = all.filter(f => VIDEO_EXT.test(f.name))
            .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
        if (!files.length) { fb('<i class="ph-bold ph-warning"></i> Klasörde video yok'); return; }
        playlist = files;
        const keyOf = (f) => (desktop && api.getPathForFile ? api.getPathForFile(f) : '') || detectVideoMetadata(f.name).displayTitle;
        const keys = files.map(keyOf);
        const i = folderEpisode(keys);
        if (desktop && /^([a-z]:)?[\\/]/i.test(keys[i])) rememberFolder(keys[i]);   // a real path (web keys are titles)
        loadUserVideo(files[i]);
        fb(`<i class="ph-bold ph-playlist"></i> ${escapeHtml(files[i].name)} · ${i + 1}/${files.length}`);
    }
    // Where to continue a folder (keys: its videos in order): the episode watched last in it (its saved
    // position resumes on load), or the one after it if that was finished; a folder never watched starts
    // at the first. An episode opened by mistake for a few seconds must not move the folder on: the last
    // one really watched (a minute in, or finished) wins.
    function lastWatched(keys) {
        const inFolder = state.history.filter(h => keys.includes(h.key));
        const f = keys.length && (state.folders || []).find(x => x.dir === dirOf(keys[0]));
        const mark = f && f.last && keys.includes(f.last.key) ? f.last : null;
        return mark || inFolder.find(h => h.done || h.t >= 60) || inFolder[0];
    }
    // Episodes up to the last one really watched (the one left halfway is not done yet)
    function watchedCount(keys) {
        const last = lastWatched(keys);
        return last && (last.done || last.t >= 60) ? keys.indexOf(last.key) + (last.done ? 1 : 0) : 0;
    }
    function folderEpisode(keys) {
        const last = lastWatched(keys);
        let i = last ? keys.indexOf(last.key) : 0;
        if (last && last.done && i < keys.length - 1) i++;
        return i;
    }
    // Recently chosen folders (desktop), shown next to the recent videos on the start screen
    const dirOf = (p) => p.replace(/[\\/][^\\/]*$/, '');
    function rememberFolder(episodePath) {
        const dir = dirOf(episodePath);
        const old = (state.folders || []).find(f => f.dir === dir);
        state.folders = (state.folders || []).filter(f => f.dir !== dir);
        state.folders.unshift({ ...old, dir, sample: episodePath, ts: Date.now() });
        state.folders = state.folders.slice(0, 6);
        persistState();
    }
    async function openFolder(f) {
        // Any file still in the folder lets the main process list it
        const tries = [f.sample, ...state.history.filter(h => h.path && dirOf(h.path) === f.dir).map(h => h.path)];
        let items = [];
        for (const p of tries) { items = await api.listFolder(p).catch(() => []); if (items.length) break; }
        if (!items.length) { fb('<i class="ph-bold ph-warning"></i> Klasör bulunamadı ya da içinde video yok'); return; }
        const i = folderEpisode(items);
        rememberFolder(items[i]);
        api.openPath(items[i]);
        fb(`<i class="ph-bold ph-playlist"></i> ${escapeHtml(items[i].split(/[\\/]/).pop())} · ${i + 1}/${items.length}`);
    }
    folderInput.addEventListener('change', () => {
        // Only the folder itself, not its subfolders (desktop's next file doesn't look there either)
        const files = [...folderInput.files].filter(f => (f.webkitRelativePath || f.name).split('/').length <= 2);
        folderInput.value = '';
        playFolder(files);
    });
    // A dropped folder: player-main's drop handler ignores it (its files[0] is not a video)
    window.addEventListener('drop', (e) => {
        const dir = [...(e.dataTransfer?.items || [])].map(i => i.webkitGetAsEntry?.()).find(en => en?.isDirectory);
        if (!dir) return;
        const reader = dir.createReader(), entries = [];
        const next = () => reader.readEntries(batch => { // readEntries gives at most ~100 per call
            if (batch.length) { entries.push(...batch); next(); return; }
            Promise.all(entries.filter(en => en.isFile).map(en => new Promise(res => en.file(res, () => res(null)))))
                .then(files => playFolder(files.filter(Boolean)));
        }, () => fb('<i class="ph-bold ph-warning"></i> Klasör okunamadı'));
        next();
    });
    // Is there a list to step through for the current video?
    window.hasAdjacent = () => !!(desktop && currentLocalVideoPath) || playlist.includes(lastFile);
    async function adjacentItem(step) {
        if (desktop && currentLocalVideoPath) return api.adjacentEpisode(currentLocalVideoPath, step);
        const i = playlist.indexOf(lastFile);
        return i >= 0 ? playlist[i + step] || null : null;
    }
    const openItem = (item) => (typeof item === 'string' ? api.openPath(item) : loadUserVideo(item));

    // ------------------------------------------------------------------ Playlist panel
    // The list next/previous walk: the chosen folder (web, or a folder drop) or the open file's folder (desktop)
    const playlistContainer = document.getElementById('playlistContainer');
    const playlistMenu = document.getElementById('playlistMenu');
    const playlistItems = document.getElementById('playlistItems');
    let listItems = [];   // File objects or desktop paths
    const itemName = (it) => (typeof it === 'string' ? it.split(/[\\/]/).pop() : it.name).replace(/\.[^.]+$/, '');
    const isCurrent = (it) => (typeof it === 'string' ? it === currentLocalVideoPath : it === lastFile);
    async function refreshPlaylist() {
        listItems = playlist.includes(lastFile) ? playlist
            : desktop && currentLocalVideoPath ? await api.listFolder(currentLocalVideoPath).catch(() => []) : [];
        playlistContainer.hidden = listItems.length < 2;
        renderPlaylist();
    }
    function renderPlaylist() {
        const cur = listItems.findIndex(isCurrent);
        document.getElementById('playlistCount').textContent = cur >= 0 ? `${cur + 1} / ${listItems.length}` : String(listItems.length);
        playlistItems.innerHTML = '';
        listItems.forEach((it, i) => {
            const b = document.createElement('button');
            b.className = 'playlist-item' + (i === cur ? ' current' : '');
            const key = typeof it === 'string' ? it : '';
            const h = key && state.history.find(x => x.key === key);
            const pos = key && state.positions[key];
            b.innerHTML = '<span class="num"></span><span class="name"></span><span class="state"></span>';
            b.querySelector('.num').textContent = i === cur ? '▶' : String(i + 1);
            b.querySelector('.name').textContent = itemName(it);
            b.querySelector('.state').textContent = h && h.done ? '✓' : pos && h && h.dur ? `%${Math.round(pos / h.dur * 100)}` : '';
            b.title = itemName(it);
            b.addEventListener('click', (e) => { e.stopPropagation(); playlistMenu.classList.remove('show'); if (i !== cur) { savePosition(true); openItem(it); } });
            playlistItems.appendChild(b);
        });
    }
    document.getElementById('playlistBtn').addEventListener('click', (e) => {
        e.stopPropagation();
        const open = playlistMenu.classList.contains('show');
        closeAllMenus();
        if (open) return;
        renderPlaylist();   // watched marks may have changed
        playlistMenu.classList.add('show');
        const cur = playlistItems.querySelector('.current');
        if (cur) cur.scrollIntoView({ block: 'center' });
    });
    playlistMenu.addEventListener('click', (e) => e.stopPropagation());

    window.playAdjacentEpisode = async function (step) {
        if (!hasAdjacent()) return;
        savePosition(true);
        const next = await adjacentItem(step);
        if (!next) { fb(`<i class="ph-bold ph-info"></i> ${step > 0 ? 'Son videodasın' : 'İlk videodasın'}`); return; }
        openItem(next);
    };

    let autoNextTimer = null, autoNextItem = null;
    const endCard = document.createElement('div');
    endCard.id = 'endCard';
    endCard.hidden = true;
    videoWrapper.appendChild(endCard);
    function hideEndCard() { endCard.hidden = true; endCard.className = ''; endCard.innerHTML = ''; }
    const cancelAutoNext = () => { hideEndCard(); if (autoNextTimer) { clearTimeout(autoNextTimer); autoNextTimer = null; fb('<i class="ph-bold ph-x"></i> Otomatik geçiş iptal'); } };
    endCard.addEventListener('click', (e) => {
        e.stopPropagation();
        const a = e.target.closest('[data-a]');
        if (!a) return;
        if (a.dataset.a === 'now' && autoNextItem) { clearTimeout(autoNextTimer); autoNextTimer = null; hideEndCard(); openItem(autoNextItem); }
        else cancelAutoNext();
    });
    video.addEventListener('ended', async () => {
        savePosition(true);
        if (sleepMode === 'end') { setSleep('0'); fb('<i class="ph-bold ph-moon"></i> Uyku zamanlayıcı: bölüm bitti'); return; }
        if (!hasAdjacent()) return;
        const next = await adjacentItem(1);
        if (!next) {
            // The last episode of the folder
            const n = listItems.length;
            if (n < 2) return;
            endCard.className = 'season';
            // Which episodes were really watched isn't kept: say what is known, the last one is done
            endCard.innerHTML = `<h3>Sezon tamamlandı</h3><p>${escapeHtml((currentMeta && currentMeta.title) || '')} · ${n} bölümün sonuncusunu bitirdin</p>`
                + `<div class="ticks">${'<i class="w"></i>'.repeat(Math.min(n, 60))}</div>`
                + '<div class="end-row"><button class="btn btn-secondary btn-sm" data-a="close">Kapat</button></div>';
            endCard.hidden = false;
            return;
        }
        if (!settings.autoNext) return;
        autoNextItem = next;
        endCard.className = '';
        const nm = MediaName.parse(itemName(next));
        endCard.innerHTML = (nm.episode ? `<h3>Sıradaki bölüm · B${String(nm.episode).padStart(2, '0')}</h3><p>${escapeHtml(nm.title)}</p>` : `<h3>Sıradaki bölüm</h3><p>${escapeHtml(itemName(next))}</p>`)
            + '<div class="end-fill"><i></i></div>'
            + '<div class="end-row"><button class="btn btn-go btn-sm" data-a="now"><i class="ph-fill ph-play"></i> Şimdi oynat</button>'
            + '<button class="btn btn-secondary btn-sm" data-a="cancel">İptal</button></div>';
        endCard.hidden = false;
        autoNextTimer = setTimeout(() => { autoNextTimer = null; hideEndCard(); openItem(next); }, 5000);
    });
    video.addEventListener('play', () => { if (autoNextTimer || !endCard.hidden) cancelAutoNext(); });

    // ------------------------------------------------------------------ OP/ED skip
    let skipSegments = [];
    const skipBtn = document.createElement('button');
    skipBtn.id = 'skipSegmentBtn';
    skipBtn.style.display = 'none';
    skipBtn.innerHTML = '<i class="ph-bold ph-skip-forward"></i><span class="skip-label"></span>'
        + '<span class="skip-ring" title="Atlamak için → tuşuna basılı tut">'
        + '<svg viewBox="0 0 24 24"><circle class="skip-ring-bg" cx="12" cy="12" r="9.5"/>'
        + '<circle class="skip-ring-fg" cx="12" cy="12" r="9.5"/></svg>'
        + '<span class="skip-ring-key">→</span></span>'
        + '<span class="skip-close" role="button" tabindex="0" aria-label="Kapat" title="Bu bölüm için gizle"><i class="ph-bold ph-x"></i></span>';
    videoWrapper.appendChild(skipBtn);
    const skipLabelEl = skipBtn.querySelector('.skip-label');
    const skipRingFg = skipBtn.querySelector('.skip-ring-fg');
    const RING_CIRC = 2 * Math.PI * 9.5;
    const HOLD_DELAY = 140, HOLD_FILL_MS = 1250;
    let ringProgress = 0, ringRaf = 0, rightDownAt = 0, rightHolding = false, rightTriggered = false;
    function setRing(p) {
        ringProgress = Math.max(0, Math.min(1, p));
        skipRingFg.style.strokeDashoffset = (RING_CIRC * (1 - ringProgress)).toFixed(2);
        skipBtn.classList.toggle('holding', ringProgress > 0);
    }
    function stopRingAnim() { if (ringRaf) { cancelAnimationFrame(ringRaf); ringRaf = 0; } }
    function resetSkipHold(keepTriggered = false) {
        stopRingAnim();
        rightHolding = false;
        if (!keepTriggered) rightTriggered = false;
        setRing(0);
    }
    function drainSkipRing() {
        stopRingAnim();
        if (ringProgress <= 0) return;
        let last = performance.now();
        const step = (now) => {
            const dt = now - last; last = now;
            setRing(ringProgress - dt / 240);
            if (ringProgress > 0) ringRaf = requestAnimationFrame(step);
            else ringRaf = 0;
        };
        ringRaf = requestAnimationFrame(step);
    }
    const SKIP_LABEL = { op: 'Opening\'i Atla', ed: 'Ending\'i Atla', recap: 'Özeti Atla', preview: 'Fragmanı Atla' };
    let activeSegment = null, lastSkipSeg = null;
    window.hasActiveSkipSegment = () => !!(activeSegment || rightHolding || rightTriggered);
    // Auto skip jumps each segment once: seeking back into it afterwards plays it. Remembered as file +
    // time range, because the list is fetched again for the same file and its times can shift a little.
    const autoSkipped = [];
    const wasSkipped = (s) => autoSkipped.some(k => k.file === mediaKey() && s.start < k.end && k.start < s.end);
    // The X hides the button for this segment only; the next segment (or file) shows it again
    let dismissedSeg = null;
    const sameSeg = (a, b) => !!(a && b && b.file === mediaKey() && a.start === b.start && a.end === b.end && a.type === b.type);
    function dismissSkip() {
        dismissedSeg = activeSegment && { ...activeSegment, file: mediaKey() };
        activeSegment = null;
        skipBtn.style.display = 'none';
        resetSkipHold();
    }
    skipBtn.querySelector('.skip-close').addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); dismissSkip(); }
    });
    skipBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (e.target.closest('.skip-close')) { dismissSkip(); return; }
        if (activeSegment) {
            video.currentTime = activeSegment.end;
            activeSegment = null;
            lastSkipSeg = null;
            skipBtn.style.display = 'none';
            resetSkipHold(rightTriggered);
        }
    });
    video.addEventListener('timeupdate', () => {
        const t = video.currentTime;
        activeSegment = skipSegments.find(s => t >= s.start && t < s.end - 1) || null;
        if (sameSeg(activeSegment, dismissedSeg)) activeSegment = null;
        if (activeSegment && settings.autoSkip && !wasSkipped(activeSegment) && !video.paused) {
            autoSkipped.push({ file: mediaKey(), start: activeSegment.start, end: activeSegment.end });
            video.currentTime = activeSegment.end;
            fb(`<i class="ph-bold ph-skip-forward"></i> ${{ op: 'Opening', ed: 'Ending', recap: 'Özet', preview: 'Fragman' }[activeSegment.type] || 'Bölüm'} atlandı`);
            activeSegment = null;
        }
        skipBtn.style.display = activeSegment ? 'inline-flex' : 'none';
        if (!activeSegment) {
            if (lastSkipSeg) { lastSkipSeg = null; resetSkipHold(); }
        } else if (activeSegment !== lastSkipSeg) {
            lastSkipSeg = activeSegment;
            skipLabelEl.innerHTML = `${SKIP_LABEL[activeSegment.type] || 'Atla'} <span style="opacity:.6;font-size:12px;">(${activeSegment.source})</span>`;
        }
        // A-B loop
        if (abA !== null && abB !== null && t >= abB) video.currentTime = abA;
    });
    window.addEventListener('blur', () => { if (rightHolding) { rightHolding = false; drainSkipRing(); } });

    // ------------------------------------------------------------------ Thumbnails on the seek bar
    let thumbs = null;
    const preview = document.createElement('div');
    preview.style.cssText = 'display:none;position:absolute;bottom:22px;transform:translateX(-50%);background:#000;border:1px solid #444;border-radius:6px;overflow:hidden;pointer-events:none;z-index:60;';
    preview.innerHTML = '<img style="display:block;width:176px;"><video muted preload="auto" style="display:none;width:176px;"></video><div style="text-align:center;font-size:12px;color:#fff;padding:2px 0;"></div>';
    progressContainer.style.position = progressContainer.style.position || 'relative';
    progressContainer.appendChild(preview);
    const [thumbImg, liveVideo] = preview.children;
    // A hidden copy of the file seeks to the hovered time: the exact frame, ready as soon as the file opens.
    // Files Chromium can't play directly (HEVC, the ffmpeg stream) fall back to keyframe thumbnails, which
    // read the whole file first (half a minute for a long episode) and can be a few seconds off.
    let liveOk = false, liveWant = null, livePath = null, onLiveFail = null;
    const liveFailed = () => {
        if (!livePath) return;   // the src was cleared on purpose
        liveOk = false; livePath = null;
        if (onLiveFail) onLiveFail();
    };
    // No picture (an undecodable video track next to a playable audio one) counts as a failure too
    liveVideo.addEventListener('loadeddata', () => { if (liveVideo.videoWidth > 0) liveOk = true; else liveFailed(); });
    liveVideo.addEventListener('error', liveFailed);
    liveVideo.addEventListener('seeked', () => { if (liveWant !== null && Math.abs(liveVideo.currentTime - liveWant) > 0.5) liveVideo.currentTime = liveWant; });
    function setLivePreview(path, onFail) {
        liveOk = false; liveWant = null; livePath = path || null; onLiveFail = onFail || null;
        if (path) liveVideo.src = api.toFileUrl(path);
        else if (liveVideo.hasAttribute('src')) { liveVideo.removeAttribute('src'); liveVideo.load(); }   // frees its decoder
    }
    progressContainer.addEventListener('mousemove', (e) => {
        if ((!thumbs && !liveOk) || !isFinite(video.duration)) return;
        const r = progressContainer.getBoundingClientRect();
        const pos = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
        const t = pos * video.duration;
        if (liveOk) {
            liveWant = t;
            if (!liveVideo.seeking) liveVideo.currentTime = t;   // a seek in progress picks the newest time when done
        } else {
            let lo = 0, hi = thumbs.times.length - 1;
            while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (thumbs.times[mid] <= t) lo = mid; else hi = mid - 1; }
            if (lo + 1 < thumbs.times.length && thumbs.times[lo + 1] - t < t - thumbs.times[lo]) lo++;   // the nearest keyframe
            thumbImg.src = api.toFileUrl(thumbs.dir + '\\' + (lo + 1) + '.jpg');
        }
        thumbImg.style.display = liveOk ? 'none' : 'block';
        liveVideo.style.display = liveOk ? 'block' : 'none';
        const ch = chapterAt(t);
        preview.lastChild.textContent = fmt(t) + (ch && ch.title ? ' · ' + ch.title : '');
        // Centered on the pointer, but kept inside the window at both ends of the bar
        const half = preview.offsetWidth / 2 || 89;
        const x = Math.min(window.innerWidth - half - 8, Math.max(half + 8, r.left + pos * r.width));
        preview.style.left = (x - r.left) + 'px';
        preview.style.display = 'block';
    });
    progressContainer.addEventListener('mouseleave', () => { preview.style.display = 'none'; });

    // A stream from the extension or the web build: AniSkip by the page title's series and episode
    const fetchJson = (url, opts) => fetch(url, opts).then(r => (r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status))));
    function webSkipTimes() {
        const src = video.currentSrc, m = currentMeta;
        if (!m || !(m.episode > 0) || skipSegments.length) return;
        MediaName.aniSkip(fetchJson, m.title, m.episode, video.duration).then(s => {
            if (video.currentSrc === src && !skipSegments.length) skipSegments = s;
        }).catch(() => {});
    }
    function onNewMedia() {
        skipSegments = []; thumbs = null; abA = abB = null;
        audioDelay = 0; window.echoAudioDelay = 0;
        if (delayTimer) { clearTimeout(delayTimer); delayTimer = null; }
        setLivePreview(null);
        if (autoNextTimer) { clearTimeout(autoNextTimer); autoNextTimer = null; }
        setSub2([], '');
        chapters = (desktop && currentLocalVideoPath && currentMediaTracks.chapters) || [];
        // Chapters the file names "Intro", "Ending"... are exact: they come first, guesses only fill gaps
        skipSegments = MediaName.chapterSkips(chapters, video.duration);
        renderChapterMarks();
        updateMediaSession();
        if (!desktop || !currentLocalVideoPath) { webSkipTimes(); return; }
        const path = currentLocalVideoPath;
        const meta = { title: currentMeta.title, season: currentMeta.season, episode: currentMeta.episode };
        const fromChapters = skipSegments;
        api.skipTimes(path, meta, video.duration).then(s => {
            if (path !== currentLocalVideoPath) return;
            const free = (s || []).filter(g => !fromChapters.some(c => g.start < c.end && c.start < g.end));
            skipSegments = fromChapters.concat(free);
        }).catch(() => {});
        // Seek bar preview from the file itself; only if Chromium can't play it, keyframe thumbnails. They read
        // the whole file: started after the stream and the subtitle check have had their turn.
        let thumbsStarted = false;
        const startThumbs = () => setTimeout(() => {
            if (thumbsStarted || path !== currentLocalVideoPath) return;
            thumbsStarted = true;
            api.thumbnails(path).then(t => { if (path === currentLocalVideoPath) thumbs = t; }).catch(() => {});
        }, 5000);
        setLivePreview(path, startThumbs);
        if (settings.autoSubs && !api.noAutoSubs) setTimeout(() => autoSubtitle(path), 1500);
    }

    // Embedded audio/subtitle tracks the user picks by hand are remembered by language and name
    window.rememberTrack = (kind, t) => {
        settings[kind === 'audio' ? 'audioTrack' : 'subtitleTrack'] = { language: t.language || 'und', title: t.title || '' };
        saveSettings();
    };

    // On open: an embedded Turkish track if the file has one, else the online search. Nothing if the
    // user already loaded a subtitle or opened another file meanwhile.
    // A file opened before gets back the subtitle picked for it and the shift set on it.
    async function autoSubtitle(path) {
        if (path !== currentLocalVideoPath || parsedDialogues.length) return;
        const saved = state.subs && state.subs[path];
        // A fansub release with no subtitle stream has them burned into the picture: another one would cover them
        if (!saved && MediaName.burnedInSubs(path, (currentMediaTracks.subtitleTracks || []).length)) {
            fb('<i class="ph-bold ph-info"></i> Videoda yakılmış altyazı var gibi, otomatik arama yapılmadı');
            return;
        }
        if (!(saved && saved.url && await loadSavedCandidate(saved.url))) {
            const text = (currentMediaTracks.subtitleTracks || []).filter(t => !/pgs|dvd|dvb|xsub/i.test(t.codec || ''));
            // The embedded track picked in an earlier file of the series, else a Turkish one
            const tr = MediaName.pickTrack(text, settings.subtitleTrack) || text.find(t => /^(tur|tr)$/i.test(t.language || ''));
            if (tr) await window.selectEmbeddedSubtitle(tr, null);
            else await autoFetchSubtitles(null, { auto: true });
        }
        if (saved && path === currentLocalVideoPath) applySavedShift(saved);
    }

    // ------------------------------------------------------------------ Screenshot
    async function takeScreenshot() {
        if (desktop && currentLocalVideoPath) {
            const out = await api.screenshot(currentLocalVideoPath, video.currentTime);
            fb(out ? `<i class="ph-bold ph-camera"></i> Kaydedildi: ${escapeHtml(out.split(/[\\/]/).pop())}` : '<i class="ph-bold ph-warning"></i> Ekran görüntüsü alınamadı');
            return;
        }
        try {
            const c = document.createElement('canvas');
            c.width = video.videoWidth; c.height = video.videoHeight;
            c.getContext('2d').drawImage(video, 0, 0);
            const a = document.createElement('a');
            a.href = c.toDataURL('image/png');
            a.download = `echoplay_${fmt(video.currentTime).replace(/:/g, '-')}.png`;
            a.click();
        } catch (e) { fb('<i class="ph-bold ph-warning"></i> Bu videoda ekran görüntüsü alınamıyor'); }
    }

    // ------------------------------------------------------------------ Night mode
    let nightOn = false;
    function toggleNight(quiet) {
        if (!SpeechSyncEngine.setNightMode(video, !nightOn)) { if (!quiet) fb('<i class="ph-bold ph-warning"></i> Ses motoru başlatılamadı'); return; }
        nightOn = !nightOn;
        settings.night = nightOn; saveSettings();
        if (!quiet) fb(`<i class="ph-bold ph-moon"></i> Gece modu ${nightOn ? 'açık' : 'kapalı'}`);
    }

    // ------------------------------------------------------------------ Playback settings kept between videos and runs
    // Speed: defaultPlaybackRate is what every newly loaded video starts at (a load resets playbackRate to it)
    video.defaultPlaybackRate = video.playbackRate = settings.speed;
    document.querySelectorAll('#speedTabContent [data-speed]').forEach(b => b.classList.toggle('active', Number(b.dataset.speed) === settings.speed));
    video.addEventListener('ratechange', () => {
        // Holding Space (2x) and the speech scan (4x) are temporary, not the user's speed
        if (isSpaceHolding || isScanningAudio || video.playbackRate === settings.speed) return;
        settings.speed = video.defaultPlaybackRate = video.playbackRate;
        saveSettings();
    });
    video.volume = settings.volume;
    video.muted = settings.muted;
    document.getElementById('volumeSlider').value = settings.muted ? 0 : settings.volume;
    updateMuteIcon();
    video.addEventListener('volumechange', () => { settings.volume = video.volume; settings.muted = video.muted; saveSettings(); });
    // Night mode and dialog skip need the audio engine, which wants a loaded video: turn them on at the first one
    video.addEventListener('loadedmetadata', () => {
        if (settings.night && !nightOn) toggleNight(true);
        if (settings.eq.some(g => g !== 0)) applyEQ(true);
        if (settings.dialogSkip && !isDialogSkipMode) document.getElementById('dialogSkipToggle').click();
    }, { once: true });
    document.getElementById('dialogSkipToggle').addEventListener('click', () => { settings.dialogSkip = isDialogSkipMode; saveSettings(); });

    // ------------------------------------------------------------------ Audio delay (desktop, via transmux)
    let audioDelay = 0;
    window.echoAudioDelay = 0;
    let delayTimer = null;
    function setAudioDelay(v) {
        if (!desktop || !currentLocalVideoPath) { fb('<i class="ph-bold ph-warning"></i> Ses gecikmesi yalnızca yerel dosyalarda'); return; }
        audioDelay = Math.round(Math.max(-5, Math.min(5, v)) * 10) / 10;
        window.echoAudioDelay = audioDelay;
        fb(`<i class="ph-bold ph-speaker-high"></i> Ses gecikmesi: ${audioDelay > 0 ? '+' : ''}${audioDelay.toFixed(1)}s`);
        // Debounce: restarting ffmpeg on every key press is wasteful
        clearTimeout(delayTimer);
        delayTimer = setTimeout(() => {
            const track = (currentMediaTracks.audioTracks || [])[activeAudioTrackIndex];
            const idx = track ? track.audioIndex : 0;
            if (activeTransmux) { activeTransmux.setAudioIndex(idx); return; }
            const t = video.currentTime, paused = video.paused;
            startTransmux(currentLocalVideoPath, currentMediaTracks, idx);
            video.addEventListener('loadedmetadata', () => { video.currentTime = t; if (paused) video.pause(); }, { once: true });
        }, 400);
    }

    // ------------------------------------------------------------------ A-B loop
    let abA = null, abB = null;
    const abState = () => abA === null ? 'A koy' : abB === null ? 'B koy' : 'Kapat';
    function cycleAB() {
        if (abA === null) { abA = video.currentTime; fb(`<i class="ph-bold ph-repeat"></i> A: ${fmt(abA)}`); }
        else if (abB === null) {
            if (video.currentTime <= abA) { fb('<i class="ph-bold ph-warning"></i> B, A\'dan sonra olmalı'); return; }
            abB = video.currentTime; video.currentTime = abA; fb(`<i class="ph-bold ph-repeat"></i> Döngü: ${fmt(abA)} – ${fmt(abB)}`);
        } else { abA = abB = null; fb('<i class="ph-bold ph-repeat"></i> Döngü kapalı'); }
    }

    // ------------------------------------------------------------------ Sleep timer
    let sleepMode = '0', sleepTimer = null;
    function setSleep(m) {
        clearTimeout(sleepTimer); sleepTimer = null; sleepMode = m;
        if (m === '0') { fb('<i class="ph-bold ph-moon"></i> Uyku zamanlayıcı kapalı'); return; }
        if (m === 'end') { fb('<i class="ph-bold ph-moon"></i> Bölüm bitince duracak'); return; }
        sleepTimer = setTimeout(() => { video.pause(); sleepMode = '0'; fb('<i class="ph-bold ph-moon"></i> Uyku zamanlayıcı: durduruldu'); }, Number(m) * 60000);
        fb(`<i class="ph-bold ph-moon"></i> ${m} dakika sonra duracak`);
    }

    // ------------------------------------------------------------------ ASS/SSA (libass via JASSUB)
    let assRenderer = null;
    function parseAss(text) {
        const cues = [];
        let fmtCols = null, inEvents = false;
        for (const line of text.split(/\r?\n/)) {
            if (/^\[events\]/i.test(line)) { inEvents = true; continue; }
            if (/^\[/.test(line)) { inEvents = false; continue; }
            if (!inEvents) continue;
            if (/^format:/i.test(line)) { fmtCols = line.slice(7).split(',').map(s => s.trim().toLowerCase()); continue; }
            if (!/^dialogue:/i.test(line) || !fmtCols) continue;
            const parts = line.slice(9).split(',');
            const textIdx = fmtCols.indexOf('text');
            const get = (n) => (parts[fmtCols.indexOf(n)] || '').trim();
            const ts = (s) => { const m = s.match(/(\d+):(\d+):(\d+)[.:](\d+)/); return m ? (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]) + (+m[4]) / 100 : NaN; };
            const body = parts.slice(textIdx).join(',').replace(/\{[^}]*\}/g, '').replace(/\\[Nn]/g, '\n').trim();
            const startTime = ts(get('start')), endTime = ts(get('end'));
            if (body && !isNaN(startTime)) cues.push({ startTime, endTime, text: body });
        }
        return cues.sort((a, b) => a.startTime - b.startTime);
    }

    let assLoadGen = 0;
    function destroyAss() {
        assLoadGen++;
        if (assRenderer) { try { assRenderer.destroy(); } catch (e) {} assRenderer = null; }
    }

    window.EchoAss = {
        async load(content, label, fonts = []) {
            destroyAss();
            const gen = assLoadGen;
            for (const t of video.textTracks) t.mode = 'disabled';
            // Desktop page is file://, where the worker can't fetch(); serve wasm/font over the local server
            const asset = async (name) => (desktop && api.assetUrl ? await api.assetUrl(name) : null) || 'vendor/jassub/' + name;
            const [wasmUrl, modernWasmUrl, fontUrl] = await Promise.all([
                asset('jassub-worker.wasm'),
                asset('jassub-worker-modern.wasm'),
                asset('default.woff2')
            ]);
            if (gen !== assLoadGen) return;
            assRenderer = new JASSUB({
                video,
                subContent: content,
                workerUrl: 'vendor/jassub/jassub-worker.js',
                wasmUrl,
                modernWasmUrl,
                availableFonts: { 'liberation sans': fontUrl },
                fonts
            });
            const resY = /^PlayResY:\s*(\d+)/mi.exec(content);
            assBase = { content, playResY: resY ? +resY[1] : 288, applied: 0 };
            applyAssLift();
            parsedDialogues = parseAss(content);
            subtitleSyncOffset = 0;
            currentSubtitleMode = 'auto';
            fb(`<i class="ph-bold ph-subtitles"></i> ${escapeHtml(label)} (ASS, ${parsedDialogues.length} Diyalog)`);
        },
        get active() { return !!assRenderer; },
        lift: liftAss,
        parse: parseAss
    };

    // Keep ASS in step with the player's own subtitle actions via echoHooks
    window.echoHooks.onApplySubtitle = (isSyncAdjustment) => {
        if (assRenderer && isSyncAdjustment) { assRenderer.timeOffset = -subtitleSyncOffset; return true; }
        destroyAss();
        return false;
    };
    window.echoHooks.onResetSubtitles = () => { destroyAss(); };
    window.echoHooks.onSubtitleMode = (mode) => { if (mode === 'off') destroyAss(); };
    window.echoHooks.onSelectEmbeddedSubtitle = async (sub, btnElement) => {
        if (desktop && currentLocalVideoPath && /^(ass|ssa)$/i.test(sub.codec || '')) {
            fb(`<i class="ph-bold ph-download-simple"></i> Altyazı ayıklanıyor: ${escapeHtml(sub.title)}`);
            const path = currentLocalVideoPath;
            const r = await api.extractAss(path, sub.subtitleIndex);
            if (path !== currentLocalVideoPath) return true;   // another video was opened meanwhile
            if (!r) { fb('<i class="ph-bold ph-warning"></i> Gömülü altyazı okunamadı'); return true; }
            await EchoAss.load(r.ass, sub.title, r.fonts.map(f => new Uint8Array(f)));
            document.querySelectorAll('#subtitleTracksList .menu-btn').forEach(b => b.classList.remove('active'));
            if (btnElement) btnElement.classList.add('active');
            return true;
        }
        return false;
    };

    // ------------------------------------------------------------------ Chapters (desktop: from ffprobe)
    let chapters = [];
    const chapterAt = (t) => { for (let i = chapters.length - 1; i >= 0; i--) if (chapters[i].start <= t) return chapters[i]; return null; };
    const marks = document.createElement('div');
    marks.style.cssText = 'position:absolute;inset:0;pointer-events:none;';
    progressContainer.appendChild(marks);
    function renderChapterMarks() {
        const dur = isFinite(video.duration) && video.duration > 0 ? video.duration : currentMediaTracks.duration;
        marks.innerHTML = dur ? chapters.filter(c => c.start > 0 && c.start < dur)
            .map(c => `<div style="position:absolute;top:0;bottom:0;left:${(c.start / dur * 100).toFixed(3)}%;width:3px;background:rgba(0,0,0,0.7);"></div>`).join('') : '';
    }
    function jumpChapter(step) {
        if (!chapters.length) return;
        const t = video.currentTime;
        const i = chapters.indexOf(chapterAt(t + 0.5));
        // Back first restarts the current chapter, like a CD player
        if (step < 0 && i >= 0 && t - chapters[i].start > 3) step = 0;
        const k = i + step;
        if (k >= chapters.length) { fb('<i class="ph-bold ph-info"></i> Son bölümdesin'); return; }
        const c = chapters[Math.max(0, k)];
        video.currentTime = c.start;
        fb(`<i class="ph-bold ph-list-numbers"></i> ${escapeHtml(c.title || 'Bölüm ' + (chapters.indexOf(c) + 1))}`);
    }

    // ------------------------------------------------------------------ Second subtitle (shown at the top)
    // Drawn as its own overlay: the player hides every text track whenever the main subtitle changes
    let sub2 = [], sub2Html = '';
    const sub2Box = document.createElement('div');
    sub2Box.id = 'secondSubtitle';
    sub2Box.style.cssText = 'position:absolute;top:5%;left:50%;transform:translateX(-50%);max-width:90%;text-align:center;pointer-events:none;z-index:20;color:#e6e6e6;text-shadow:0 0 3px #000,0 0 3px #000;line-height:1.3;white-space:pre-line;';
    videoWrapper.appendChild(sub2Box);
    const sub2Input = document.createElement('input');
    sub2Input.id = 'sub2FileInput';
    sub2Input.type = 'file';
    sub2Input.accept = '.srt,.vtt,.ass,.ssa,.txt';
    sub2Input.style.display = 'none';
    document.body.appendChild(sub2Input);
    sub2Input.addEventListener('change', async () => {
        const f = sub2Input.files[0];
        sub2Input.value = '';
        if (!f) return;
        const text = SubtitleEngine.decodeBuffer(await f.arrayBuffer()).replace(/^﻿/, '');
        const cues = /^\s*\[script info\]/i.test(text) || /^\[events\]/im.test(text) ? EchoAss.parse(text)
            : SubtitleEngine.parseVttCues(/^WEBVTT/.test(text) ? text : SubtitleEngine.srtToVtt(text));
        setSub2(cues, f.name);
    });
    // Picture subtitles (PGS, DVD) can't become text
    const sub2Embedded = () => desktop && currentLocalVideoPath
        ? (currentMediaTracks.subtitleTracks || []).filter(s => !/pgs|dvd|dvb|xsub/i.test(s.codec || '')) : [];
    async function loadSub2Embedded(idx) {
        const s = sub2Embedded().find(x => x.subtitleIndex === idx);
        if (!s) return;
        const path = currentLocalVideoPath;
        fb(`<i class="ph-bold ph-download-simple"></i> Altyazı ayıklanıyor: ${escapeHtml(s.title)}`);
        const vtt = await api.extractEmbeddedSubtitle(path, idx).catch(() => null);
        if (path !== currentLocalVideoPath) return;
        if (!vtt) { fb('<i class="ph-bold ph-warning"></i> Gömülü altyazı okunamadı'); return; }
        setSub2(SubtitleEngine.parseVttCues(vtt), s.title);
    }
    function setSub2(cues, label) {
        sub2 = cues;
        drawSub2();
        if (label) fb(cues.length ? `<i class="ph-bold ph-subtitles"></i> İkinci altyazı: ${escapeHtml(label)} (${cues.length} Diyalog)` : '<i class="ph-bold ph-warning"></i> Altyazı okunamadı');
        if (toolsContent.style.display === 'block') renderTools();
    }
    function drawSub2() {
        const t = video.currentTime;
        const html = sub2.filter(c => t >= c.startTime && t < c.endTime)
            .map(c => escapeHtml(c.text).replace(/&lt;(\/?[ibu])&gt;/g, '<$1>')).join('\n');
        // Compare with what was written, not innerHTML: the browser gives ' and " back unescaped
        if (sub2Html !== html) sub2Box.innerHTML = sub2Html = html;
        sub2Box.style.fontSize = Math.round(18 * settings.subSize / 100) + 'px';
        sub2Box.style.fontFamily = subFontStack();
        sub2Box.style.background = html ? ({ none: 'transparent', half: 'rgba(0,0,0,0.5)', solid: 'rgba(0,0,0,0.9)' }[settings.subBg] || 'transparent') : 'transparent';
    }
    video.addEventListener('timeupdate', drawSub2);
    video.addEventListener('seeked', drawSub2);

    // ------------------------------------------------------------------ Media keys and the Windows media overlay
    const ms = navigator.mediaSession;
    function updateMediaSession() {
        if (!ms) return;
        ms.metadata = new MediaMetadata({ title: (currentMeta && currentMeta.displayTitle) || document.title, artist: 'EchoPlay' });
        updatePosition();
    }
    function updatePosition() {
        if (!ms || !ms.setPositionState || !isFinite(video.duration) || video.duration <= 0) return;
        try { ms.setPositionState({ duration: video.duration, position: Math.min(video.currentTime, video.duration), playbackRate: video.playbackRate || 1 }); } catch (e) {}
    }
    if (ms) {
        const on = (action, fn) => { try { ms.setActionHandler(action, fn); } catch (e) {} };
        on('play', () => video.play());
        on('pause', () => video.pause());
        on('seekbackward', (d) => { video.currentTime = Math.max(0, video.currentTime - (d.seekOffset || 10)); });
        // While the opening/ending skip button shows, a headphone or media-key skip presses it at once
        // (the keyboard keeps its hold-to-fill ring)
        const skipShown = () => { if (!activeSegment) return false; skipBtn.click(); return true; };
        on('seekforward', (d) => { if (!skipShown()) video.currentTime = Math.min(video.duration || Infinity, video.currentTime + (d.seekOffset || 10)); });
        on('seekto', (d) => { video.currentTime = d.seekTime; });
        // Next/previous: the chapter when the file has chapters, otherwise the episode
        const track = (step) => (chapters.length ? jumpChapter(step) : playAdjacentEpisode(step));
        on('previoustrack', () => track(-1));
        on('nexttrack', () => { if (!skipShown()) track(1); });
        for (const ev of ['seeked', 'ratechange', 'play', 'pause', 'durationchange']) video.addEventListener(ev, updatePosition);
    }

    // ------------------------------------------------------------------ Keyboard
    document.addEventListener('keydown', (e) => {
        if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
        if (e.ctrlKey && !e.altKey && !e.metaKey && (e.code === 'ArrowRight' || e.code === 'ArrowLeft')) {
            if (chapters.length) { e.preventDefault(); jumpChapter(e.code === 'ArrowRight' ? 1 : -1); }
            return;
        }
        if (e.ctrlKey || e.altKey || e.metaKey) return;
        if (e.code === 'ArrowRight' && (activeSegment || rightHolding || rightTriggered)) {
            e.preventDefault();
            if (e.repeat || rightHolding || rightTriggered || !activeSegment) return;
            rightHolding = true;
            rightTriggered = false;
            rightDownAt = performance.now();
            const startP = ringProgress;
            stopRingAnim();
            const fill = (now) => {
                if (!rightHolding || !activeSegment) return;
                const elapsed = now - rightDownAt;
                const p = elapsed <= HOLD_DELAY ? startP : startP + (elapsed - HOLD_DELAY) / HOLD_FILL_MS;
                setRing(p);
                if (ringProgress >= 1) {
                    rightTriggered = true;
                    rightHolding = false;
                    skipBtn.click();
                    return;
                }
                ringRaf = requestAnimationFrame(fill);
            };
            ringRaf = requestAnimationFrame(fill);
            return;
        }
        switch (e.code) {
            case 'KeyS': e.preventDefault(); takeScreenshot(); break;
            case 'KeyN': e.preventDefault(); playAdjacentEpisode(e.shiftKey ? -1 : 1); break;
            case 'KeyV': e.preventDefault(); setSubHidden(!settings.subHidden, true); break;
            case 'KeyU': e.preventDefault(); setSubPos(settings.subPos === 'top' ? 'bottom' : 'top', true); break;
            case 'KeyZ': e.preventDefault(); setZoom(cycle(ZOOM, settings.zoom), true); break;
            case 'KeyE': e.preventDefault(); setEnhance(cycle(ENHANCE, settings.enhance), true); break;
            case 'KeyL': e.preventDefault(); cycleAB(); break;
            case 'KeyJ': e.preventDefault(); setAudioDelay(audioDelay - 0.1); break;
            case 'KeyK': e.preventDefault(); setAudioDelay(audioDelay + 0.1); break;
            case 'Comma': case 'Period': {
                e.preventDefault();
                video.pause();
                const step = 1 / ((currentMediaTracks && currentMediaTracks.fps) || 24);
                video.currentTime = Math.max(0, video.currentTime + (e.code === 'Period' ? step : -step));
                break;
            }
            case 'PageUp': case 'PageDown': if (chapters.length) { e.preventDefault(); jumpChapter(e.code === 'PageDown' ? 1 : -1); } break;
            case 'Enter': if (activeSegment) { e.preventDefault(); skipBtn.click(); } break;
            case 'Escape': if (autoNextTimer) cancelAutoNext(); break;
        }
    });
    document.addEventListener('keyup', (e) => {
        if (e.code !== 'ArrowRight') return;
        if (rightTriggered) { rightTriggered = false; return; }
        if (!rightHolding) return;
        rightHolding = false;
        const heldMs = performance.now() - rightDownAt;
        drainSkipRing();
        if (heldMs < 220) handleSkipAction('forward');
    });
})();
