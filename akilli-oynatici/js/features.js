/**
 * EchoPlay player features layered on top of the main player script:
 * next episode, OP/ED skip, screenshot, night mode, ASS/SSA
 * rendering, seek-bar thumbnails, audio delay, subtitle style, A-B loop,
 * frame stepping, sleep timer, chapters, a second subtitle and media keys. Uses the main script's globals (video,
 * currentLocalVideoPath, currentMeta, showFeedback, ...).
 */
(function () {
    'use strict';
    const api = window.electronAPI || null;
    const desktop = !!(api && api.isElectron);
    const fb = (html) => showFeedback(html, window.innerWidth / 2);
    const store = {
        get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
        set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
    };
    const settings = Object.assign({
        autoNext: true, subHidden: false, subPos: 'bottom', skipSecs: 10,
        speed: 1, volume: 1, muted: false, night: false, dialogSkip: false, autoSkip: false,
        zoom: 'fit', enhance: 'off', subSize: 100, subColor: '#ffffff',
        brightness: 100, contrast: 100, saturate: 100, rotate: 0, flipH: false,
        eq: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], eqPreset: 'normal',
        denoise: 'off', deband: false, look: 'none', upscale: 'standard', subFont: 'default',
        subBold: true, subOpacity: 100, subEdge: 'outline', subEdgeColor: '#000000',
        subBgColor: '#000000', subBgOpacity: 0, subAss: 'mine',
        // Settings sections folded away: only the everyday ones start open
        closedSecs: ['tpic', 'fx', 'eq', 'subfont', 'subedge', 'subbg', 'subass', 'sub2']
    }, store.get('echoplay:settings', {}));
    // Before the Altyazı tab: background was none/half/solid, and Trebuchet was an option next to the default
    if (settings.subBg !== undefined) { settings.subBgOpacity = { half: 50, solid: 90 }[settings.subBg] || 0; delete settings.subBg; }
    if (settings.subFont === 'trebuchet') settings.subFont = 'default';
    if (!Object.hasOwn(VideoEnhancer.LOOKS, settings.look)) settings.look = 'none';
    delete settings.subWinColor; delete settings.subWinOpacity;
    let initializingSettings = true;
    const saveSettings = () => {
        // Startup draws defaults before watch history can restore a backup.
        if (!initializingSettings) store.set('echoplay:settings', settings);
    };

    // ------------------------------------------------------------------ Interface language (start screen)
    // Each language in its own name: someone who can't read the current one still finds theirs
    const langBtn = document.getElementById('langBtn'), langList = document.getElementById('langList');
    function renderLang() {
        const cur = I18n.lang;
        document.getElementById('langName').textContent = I18n.LANGS.find(l => l[0] === cur)[1];
        langList.innerHTML = I18n.LANGS.map(([c, n]) => `<button type="button" role="option" data-lang="${c}" lang="${c === 'pb' ? 'pt-BR' : c}" aria-selected="${c === cur}" tabindex="-1">`
            + `<span data-no-i18n>${n}</span>${c === cur ? '<i class="ph-bold ph-check" aria-hidden="true"></i>' : ''}</button>`).join('');
    }
    function toggleLang(open) {
        langList.hidden = !open;
        langBtn.setAttribute('aria-expanded', String(open));
        if (open) { renderLang(); langList.querySelector('[aria-selected="true"]').focus(); }
    }
    langBtn.addEventListener('click', (e) => { e.stopPropagation(); toggleLang(langList.hidden); });
    langList.addEventListener('click', (e) => {
        const b = e.target.closest('[data-lang]');
        if (!b) return;
        e.stopPropagation();
        settings.uiLang = b.dataset.lang;
        saveSettings(); persistState();
        I18n.setLang(settings.uiLang);
        toggleLang(false); renderLang(); langBtn.focus();
    });
    langList.addEventListener('keydown', (e) => {
        const items = [...langList.querySelectorAll('[data-lang]')], i = items.indexOf(document.activeElement);
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus(); }
        else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); items[e.key === 'Home' ? 0 : items.length - 1].focus(); }
        else if (e.key === 'Escape' || e.key === 'Tab') { e.stopPropagation(); toggleLang(false); if (e.key === 'Escape') langBtn.focus(); }
    });
    document.addEventListener('click', (e) => { if (!langList.hidden && !e.target.closest('.lang-pick')) toggleLang(false); });
    renderLang();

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

    const tabSub = document.createElement('button');
    tabSub.id = 'tabSub';
    tabSub.textContent = 'Altyazı';
    tabSub.className = 'menu-tab';
    tabSpeed.parentNode.appendChild(tabSub);
    const subContent = document.createElement('div');
    subContent.id = 'subTabContent';
    subContent.style.display = 'none';
    speedTabContent.parentNode.appendChild(subContent);

    const setTab = (active) => {
        for (const [tab, content] of [[tabQuality, qualityTabContent], [tabSpeed, speedTabContent], [tabTools, toolsContent], [tabAv, avContent], [tabSub, subContent]]) {
            const on = tab === active;
            tab.classList.toggle('active', on);
            content.style.display = on ? 'block' : 'none';
        }
    };
    tabTools.addEventListener('click', (e) => { e.stopPropagation(); setTab(tabTools); renderTools(); });
    tabAv.addEventListener('click', (e) => { e.stopPropagation(); setTab(tabAv); renderAvTab(); });
    tabSub.addEventListener('click', (e) => { e.stopPropagation(); setTab(tabSub); renderSubTab(); });
    tabQuality.addEventListener('click', () => setTab(tabQuality));
    tabSpeed.addEventListener('click', () => setTab(tabSpeed));

    const touchOnly = matchMedia('(hover: none) and (pointer: coarse)').matches;
    // Keyboard hints mean nothing on a phone
    const hint = (k) => (touchOnly ? '' : ` (${k})`);
    const row = (label, controls) => `<div class="tool-row"><span>${label}</span><span class="seg">${controls}</span></div>`;
    const btn = (id, text, active) => `<button class="menu-btn${active ? ' active' : ''}" data-act="${id}">${text}</button>`;
    // A settings section whose head folds it away; which ones are folded is remembered
    const sec = (id, title, body, reset = '') => {
        const open = !settings.closedSecs.includes(id);
        return `<section class="set-sec${open ? '' : ' closed'}"><div class="av-sec-head"><button type="button" class="sec-toggle" data-sec="${id}" aria-expanded="${open}" aria-controls="sec-${id}">`
            + `<i class="ph-bold ph-caret-down" aria-hidden="true"></i>${title}</button>${reset}</div><div class="sec-body" id="sec-${id}"${open ? '' : ' hidden'}>${[].concat(body).join('')}</div></section>`;
    };
    function toggleSec(e) {
        const t = e.target.closest('.sec-toggle');
        if (!t) return;
        e.stopPropagation();
        const id = t.dataset.sec, open = t.getAttribute('aria-expanded') !== 'true';
        t.setAttribute('aria-expanded', String(open));
        t.closest('.set-sec').classList.toggle('closed', !open);
        document.getElementById('sec-' + id).hidden = !open;
        settings.closedSecs = settings.closedSecs.filter(x => x !== id).concat(open ? [] : [id]);
        saveSettings();
    }

    function renderTools() {
        // Sharpening lives in Görüntü & Ses (Netleştirme); the E key still cycles it
        toolsContent.innerHTML = [
            sec('tplay', 'Oynatma', [
                // Next-episode and audio-delay need the desktop app (folder access, ffmpeg)
                desktop || watch.playlist.length ? row('Otomatik sonraki video', btn('autonext', settings.autoNext ? 'Açık' : 'Kapalı', settings.autoNext)) : '',
                desktop ? row('Opening/ending otomatik atla', btn('autoskip', settings.autoSkip ? 'Açık' : 'Kapalı', settings.autoSkip)) : '',
                row('Atlama süresi' + hint('← →'), SKIP_SECS.map(n => btn('skip' + n, n + ' sn', settings.skipSecs === n)).join('')),
                chapters.length ? row(`Bölüm${hint('PgUp/PgDn')}`, btn('chap-', '<i class="ph-bold ph-skip-back"></i>') + btn('chap+', '<i class="ph-bold ph-skip-forward"></i>')) : '',
                row('A-B döngü' + hint('L'), btn('ab', abState())),
                row('Uyku zamanlayıcı', ['0', '15', '30', '60', 'end'].map(m => btn('sleep' + m, m === '0' ? 'Yok' : m === 'end' ? 'Bölüm sonu' : m + 'dk', sleepMode === m)).join(''))
            ]),
            sec('tpic', 'Görüntü ve ses', [
                row('Ekran görüntüsü' + hint('S'), btn('shot', '<i class="ph-bold ph-camera"></i>')),
                row('Görüntü' + hint('Z'), ZOOM.map(([v, n]) => btn('zoom' + v, n, settings.zoom === v)).join('')),
                desktop ? row(`Ses gecikmesi${hint('J/K')}: ${audioDelay.toFixed(1)}s`, btn('delay-', '−') + btn('delay0', '0') + btn('delay+', '+')) : ''
            ])
        ].join('');
    }
    for (const c of [toolsContent, avContent, subContent]) c.addEventListener('click', toggleSec);
    toolsContent.addEventListener('click', (e) => {
        const b = e.target.closest('[data-act]');
        if (!b) return;
        e.stopPropagation();
        const a = b.dataset.act;
        if (a === 'shot') takeScreenshot();
        else if (a === 'autonext') { settings.autoNext = !settings.autoNext; saveSettings(); }
        else if (a.startsWith('zoom')) setZoom(a.slice(4));
        else if (a === 'autoskip') { settings.autoSkip = !settings.autoSkip; saveSettings(); }
        else if (a === 'delay-') setAudioDelay(audioDelay - 0.1);
        else if (a === 'delay+') setAudioDelay(audioDelay + 0.1);
        else if (a === 'delay0') setAudioDelay(0);
        else if (a === 'ab') cycleAB();
        else if (a === 'chap-' || a === 'chap+') jumpChapter(a === 'chap+' ? 1 : -1);
        else if (a.startsWith('sleep')) setSleep(a.slice(5));
        else if (/^skip\d+$/.test(a)) setSkipSecs(Number(a.slice(4)));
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
        if (announce) fb(`<i class="ph-bold ph-aperture"></i> Görüntü iyileştirme: ${ENHANCE.find(e => e[0] === settings.enhance)[1]}`);
    }
    // Sharpening, denoise, deep colours, colour look and Anime4K all run in the one WebGL pipeline
    const DENOISE = [['off', 'Kapalı'], ['low', 'Hafif'], ['high', 'Güçlü']];
    function applyFilters() {
        const ok = VideoEnhancer.configure(video, {
            sharp: { off: 0, low: 0.4, high: 0.8 }[settings.enhance] || 0,
            denoise: { off: 0, low: 1, high: 2 }[settings.denoise] || 0,
            deband: !!settings.deband,
            look: settings.look,
            anime4k: settings.upscale === 'anime4k' && !(api && api.platform === 'android')   // a saved choice from before stays off on the phone
        }, () => fb('<i class="ph-bold ph-warning"></i> Görüntü filtreleri bu videoda kullanılamıyor'), (e) => {
            settings.upscale = 'standard'; saveSettings();
            applyPictureStyle();   // the fallback runs on a new canvas
            fb(e && e.message === 'slow' ? '<i class="ph-bold ph-warning"></i> Anime4K bu cihazda çok yavaş, kapatıldı'
                : `<i class="ph-bold ph-warning"></i> Anime4K çalışmadı${/WebGPU/.test(e && e.message) ? ': ekran kartı WebGPU desteklemiyor' : ''}`);
            if (avContent.style.display !== 'none') renderAvTab();
        });
        if (!ok) fb('<i class="ph-bold ph-warning"></i> Ekran kartı WebGL desteklemiyor');
        applyPictureStyle();
        return ok;
    }
    setZoom(settings.zoom);
    // Every new video: one that refused the filters (cross-origin) stopped them, the next one gets them back
    video.addEventListener('loadeddata', () => applyFilters());
    // On cold local opens, let the first filtered frame finish before starting the audio clock.
    window.echoHooks.deferLocalPlay = () => {
        if (!desktop || settings.upscale !== 'anime4k') return false;
        const src = video.src;
        video.addEventListener('loadeddata', async () => {
            if (video.src !== src || !video.paused) return;
            let cancelled = false;
            const cancel = () => { cancelled = true; };
            video.addEventListener('play', cancel, { once: true });
            await Promise.race([VideoEnhancer.ready(), new Promise(resolve => setTimeout(resolve, 4000))]);
            video.removeEventListener('play', cancel);
            if (!cancelled && video.src === src && video.paused) video.play().catch(() => {});
        }, { once: true });
        return true;
    };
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
        for (const el of [video, ...videoWrapper.querySelectorAll('.enhance-canvas')]) {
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
        // Phone: Anime4K's WebGPU setup froze the page 10-20 s (Redmi Note 11 Pro), then it was too slow anyway
        const phone = !!(api && api.platform === 'android');
        const gpu = !phone && VideoEnhancer.webgpuAvailable();
        avContent.innerHTML = [
            sec('pic', 'Görüntü', [
            slider('brightness', 'Parlaklık', 50, 150, 5, settings.brightness, '%'),
            slider('contrast', 'Kontrast', 50, 150, 5, settings.contrast, '%'),
            slider('saturate', 'Doygunluk', 0, 200, 5, settings.saturate, '%'),
            row(`Döndür (${settings.rotate}°)`, btn('rot', '+90°') + btn('flip', 'Aynala', settings.flipH))
            ], '<button type="button" class="av-reset" data-av-act="resetPic">Sıfırla</button>'),
            sec('fx', 'Video filtreleri', [
            row('Büyütme', btn('up:standard', 'Standart', settings.upscale !== 'anime4k')
                + `<button class="menu-btn${settings.upscale === 'anime4k' ? ' active' : ''}" data-act="up:anime4k"${gpu ? '' : ` disabled title="${phone ? 'Telefonda çok yavaş' : 'Ekran kartı WebGPU desteklemiyor'}"`}>Anime4K</button>`),
            row('Netleştirme', ENHANCE.map(([v, n]) => btn('enh' + v, n, settings.enhance === v)).join('')),
            row('Gürültü azaltma', DENOISE.map(([v, n]) => btn('dn:' + v, n, settings.denoise === v)).join('')),
            row('Derin renkler', btn('deband', settings.deband ? 'Açık' : 'Kapalı', settings.deband)),
            `<div class="av-sub-head">Renkler</div>`,
            `<div class="look-grid">${Object.entries(VideoEnhancer.LOOKS).map(([k, l]) =>
                `<button type="button" class="look-tile${settings.look === k ? ' active' : ''}" data-act="look:${k}" aria-pressed="${settings.look === k}"><span class="look-thumb" data-look="${k}"></span><span class="look-name">${l.name}</span></button>`).join('')}</div>`
            ], '<button type="button" class="av-reset" data-av-act="resetFx">Sıfırla</button>'),
            sec('eq', 'Ses modları', [
            row('Gece modu (ses dengeleme)', btn('night', nightOn ? 'Açık' : 'Kapalı', nightOn)),
            `<div class="seg seg-wrap">${Object.entries(EQ_PRESETS).map(([k, [name]]) => btn('eqp:' + k, name, settings.eqPreset === k)).join('')}</div>`,
            `<div class="eq-grid">${EQ_BANDS.map((lbl, i) => `<label class="eq-band"><span class="av-val" data-av-val="eq${i}">${eqVal(settings.eq[i] || 0)}</span>`
                + `<input type="range" data-av="eq${i}" min="-12" max="12" step="1" value="${settings.eq[i] || 0}" aria-label="${lbl} Hz"><span class="eq-hz">${lbl}</span></label>`).join('')}</div>`
            ], '<button type="button" class="av-reset" data-av-act="resetEq">Sıfırla</button>')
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
        if (act === 'night') {
            toggleNight(); renderAvTab();
        } else if (avAct === 'resetPic') {
            settings.brightness = 100; settings.contrast = 100; settings.saturate = 100;
            settings.rotate = 0; settings.flipH = false;
            applyPictureStyle(); saveSettings(); renderAvTab();
        } else if (avAct === 'resetFx') {
            Object.assign(settings, { upscale: 'standard', enhance: 'off', denoise: 'off', deband: false, look: 'none' });
            saveSettings(); applyFilters(); renderAvTab();
        } else if (act?.startsWith('up:')) {
            settings.upscale = act.slice(3);
            saveSettings();
            for (const button of avContent.querySelectorAll('[data-act^="up:"]'))
                button.classList.toggle('active', button === actBtn);
            applyFilters();
        } else if (act && /^(dn|look):|^enh|^deband$/.test(act)) {
            if (act.startsWith('dn:')) settings.denoise = act.slice(3);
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
    // The cue box sits --sub-lift px higher while the controls show (0 when they hide); high-placed cues get it back
    // as a % of the video. ASS draws on the picture itself: its canvas moves up (--ass-lift, index.html) only by what
    // the release's own bottom margin and the black bar under the picture don't already clear. Signs move with it.
    var assBase = null;   // { content, playResY, marginV: the main dialogue style's bottom margin }
    function syncTopLift() {
        const h = video.clientHeight, w = video.clientWidth;
        if (!h) return;
        const css = getComputedStyle(videoWrapper);
        SubtitleEngine.setTopLift(video, (parseFloat(css.getPropertyValue('--sub-lift')) || 0) / h * 100);
        const shown = parseFloat(css.getPropertyValue('--sub-lift-shown')) || 0;
        const picH = settings.zoom === 'fit' && video.videoWidth ? Math.min(h, w * video.videoHeight / video.videoWidth) : h;
        const own = assBase ? assBase.marginV * picH / assBase.playResY : 0;
        videoWrapper.style.setProperty('--ass-lift', Math.max(0, Math.round(shown + 12 - (h - picH) / 2 - own)) + 'px');
    }
    // Show/hide of the controls moves the cue box: high-placed cues follow at once
    new MutationObserver(syncTopLift).observe(videoWrapper, { attributes: true, attributeFilter: ['class'] });
    const cueStyle = document.createElement('style');
    document.head.appendChild(cueStyle);
    // Text subtitles only: ASS carries its own fonts. Fonts every Windows install has.
    // The first is the player's own fansub look from before 1.0.9: bold Trebuchet with a black outline.
    const SUB_FONTS = [['default', 'Klasik', "'Trebuchet MS', Arial, sans-serif"], ['segoe', 'Segoe UI', "'Segoe UI Variable Text', 'Segoe UI', sans-serif"],
        ['arial', 'Arial', 'Arial, Helvetica, sans-serif'], ['verdana', 'Verdana', 'Verdana, Geneva, sans-serif'],
        ['georgia', 'Georgia', 'Georgia, serif'], ['cambria', 'Cambria', 'Cambria, Georgia, serif'],
        ['consolas', 'Consolas', 'Consolas, monospace'], ['courier', 'Courier', "'Courier New', Courier, monospace"],
        ['comic', 'Comic Sans', "'Comic Sans MS', cursive"], ['script', 'El yazısı', "'Segoe Script', cursive"],
        ['smallcaps', 'Küçük harf', "'Trebuchet MS', Arial, sans-serif", 'small-caps']];
    // A phone aliases most of these to one system font (Segoe UI, Arial, Verdana all draw as Roboto):
    // keep one tile per look that differs, and always the chosen one
    let fontLooks = null;
    function shownFonts() {
        if (!fontLooks) {
            const c = document.createElement('canvas').getContext('2d'), seen = new Set();
            fontLooks = SUB_FONTS.filter(([, , stack, variant]) => {
                c.font = `${variant || ''} 40px ${stack}`;
                const k = c.measureText('Aa Ğğ Şş WQ@ 0123 mlli').width.toFixed(2) + (variant || '');
                return !seen.has(k) && seen.add(k);
            });
        }
        return SUB_FONTS.filter(f => fontLooks.includes(f) || f[0] === settings.subFont);
    }
    const SUB_COLORS = [['#ffffff', 'Beyaz'], ['#ffeb3b', 'Sarı'], ['#80deea', 'Camgöbeği'], ['#69f0ae', 'Yeşil'],
        ['#448aff', 'Mavi'], ['#ff4081', 'Pembe'], ['#ff5252', 'Kırmızı'], ['#000000', 'Siyah']];
    const SUB_EDGES = [['none', 'Yok'], ['outline', 'Kontur'], ['shadow', 'Gölge'], ['raised', 'Kabarık'], ['depressed', 'Çökük'], ['glow', 'Işıma']];
    const SUB_DEFAULTS = { subFont: 'default', subBold: true, subSize: 100, subColor: '#ffffff', subOpacity: 100, subEdge: 'outline', subEdgeColor: '#000000',
        subBgColor: '#000000', subBgOpacity: 0, subPos: 'bottom' };
    const SUB_PRESETS = [
        ['klasik', 'Klasik', { subFont: 'default', subBold: true, subColor: '#ffffff', subOpacity: 100, subEdge: 'outline', subEdgeColor: '#000000', subBgOpacity: 0 }],
        ['sinema', 'Sinema', { subFont: 'segoe', subBold: false, subColor: '#ffffff', subOpacity: 100, subEdge: 'shadow', subEdgeColor: '#000000', subBgOpacity: 0 }],
        ['kutu', 'Kutulu', { subFont: 'arial', subBold: false, subColor: '#ffffff', subOpacity: 100, subEdge: 'none', subBgColor: '#000000', subBgOpacity: 75 }],
        ['sari', 'Sarı', { subFont: 'verdana', subBold: true, subColor: '#ffeb3b', subOpacity: 100, subEdge: 'outline', subEdgeColor: '#000000', subBgOpacity: 0 }]];
    const subFont = () => SUB_FONTS.find(f => f[0] === settings.subFont) || SUB_FONTS[0];
    const rgba = (hex, pct) => { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${pct / 100})`; };
    // In em, so the edge follows the text size (mini player included)
    function subShadow(s = settings) {
        const c = s.subEdgeColor;
        return {
            none: 'none',
            outline: `0.09em 0.09em 0 ${c}, -0.09em -0.09em 0 ${c}, 0.09em -0.09em 0 ${c}, -0.09em 0.09em 0 ${c}, 0 0.13em 0.22em ${rgba(c, 80)}`,
            shadow: `0.07em 0.07em 0.1em ${c}, 0.12em 0.12em 0.22em ${rgba(c, 85)}`,
            raised: `0.06em 0.06em 0 ${c}, -0.03em -0.03em 0 rgba(255, 255, 255, 0.45)`,
            depressed: `-0.06em -0.06em 0 ${c}, 0.03em 0.03em 0 rgba(255, 255, 255, 0.45)`,
            glow: `0 0 0.15em ${c}, 0 0 0.15em ${c}, 0 0 0.3em ${c}`
        }[s.subEdge] || 'none';
    }
    // One set of declarations for the cue text, wherever it is drawn
    function subLook(px, s = settings) {
        const [, , stack, variant] = SUB_FONTS.find(f => f[0] === s.subFont) || SUB_FONTS[0];
        return `font-size: ${Math.round(px * s.subSize / 100)}px; font-family: ${stack}; font-weight: ${s.subBold ? 'bold' : 'normal'};`
            + ` font-variant: ${variant || 'normal'}; color: ${rgba(s.subColor, s.subOpacity)};`
            + ` background: ${rgba(s.subBgColor, s.subBgOpacity)}; text-shadow: ${subShadow(s)};`;
    }
    const styleAss = (content, rows) => AssText.style(content, settings, subFont()[2].split(',')[0].replace(/'/g, '').trim(), rows);
    // Reload the script and draw it now: while paused libass would only redraw on the next seek
    // The picked font as bytes, once per renderer: libass in the worker cannot see installed fonts
    const sysFont = (id) => (settings.subAss !== 'original' && desktop && api.systemFont ? api.systemFont(id).catch(() => []) : Promise.resolve([]));
    var assFonts = new Set();
    async function reloadAss() {
        const id = settings.subFont;
        if (assRenderer && !assFonts.has(id)) {
            const r = assRenderer, bytes = await sysFont(id);
            if (r !== assRenderer) return;
            if (bytes.length) assFonts.add(id);
            for (const b of bytes) assRenderer.addFont(new Uint8Array(b));
        }
        if (!assRenderer || !assBase) return;
        assRenderer.setTrack(styleAss(assBase.content));
        assRenderer.resize();   // forces a draw while paused
    }
    var assStyleTimer = 0;   // var: applySubStyle can run before this line is reached
    function applySubStyle() {
        const look = subLook(22);
        cueStyle.textContent = `::cue { ${look} } .enhance-cues span { ${look} }`;
        styleSub2();
        if (subContent.style.display !== 'none') updateSubPreview();
        clearTimeout(assStyleTimer);   // a slider fires this many times; reload the track once it stops
        assStyleTimer = setTimeout(reloadAss, 120);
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

    // ------------------------------------------------------------------ Altyazı tab: every caption setting, like the browser's own
    const swatches = (key, list) => `<div class="sw-row" role="group">${list.map(([c, n]) =>
        `<button class="swatch${settings[key] === c ? ' active' : ''}" data-act="${key}:${c}" style="--sw:${c}" aria-label="${n}" aria-pressed="${settings[key] === c}" title="${n}"></button>`).join('')}</div>`;
    const slider = (label, key, min, max, step) => `<div class="av-slider-row"><span>${label}</span><input type="range" min="${min}" max="${max}" step="${step}" value="${settings[key]}" data-sub="${key}" aria-label="${label}"><span class="av-val">%${settings[key]}</span></div>`;
    const sample = document.querySelector('.sub-sample');
    function renderSubTab() {
        const scroll = subContent.scrollTop;
        const preset = (p) => Object.entries(p).every(([k, v]) => settings[k] === v);
        subContent.innerHTML = [
            row('Altyazı' + hint('V'), btn('subshow', 'Görünür', !settings.subHidden) + btn('subhide', 'Gizli', settings.subHidden)),
            row('Konum' + hint('U'), btn('posbottom', 'Alt', settings.subPos !== 'top') + btn('postop', 'Üst', settings.subPos === 'top')),
            sec('subpre', 'Hazır stiller', `<div class="sub-presets">${SUB_PRESETS.map(([id, name, p]) => `<button class="sub-preset${preset(p) ? ' active' : ''}" data-act="preset:${id}" aria-pressed="${preset(p)}">`
                + `<span class="sub-preset-pic"><span style="${subLook(15, { ...SUB_DEFAULTS, subSize: 100, subBgColor: '#000000', ...p }).replace(/"/g, '&quot;')}">Aa</span></span>${name}</button>`).join('')}</div>`, '<button class="av-reset" data-act="subReset">Sıfırla</button>'),
            sec('subfont', 'Yazı tipi', [
            `<div class="font-grid">${shownFonts().map(([v, n, stack, variant]) => `<button class="font-tile${settings.subFont === v ? ' active' : ''}" data-act="font:${v}" aria-pressed="${settings.subFont === v}">`
                + `<b style="font-family:${stack.replace(/"/g, '&quot;')};${variant ? 'font-variant:' + variant : ''}">Aa</b>${n}</button>`).join('')}</div>`,
            slider('Boyut', 'subSize', 50, 300, 10),
            row('Kalın', btn('bold:1', 'Açık', settings.subBold) + btn('bold:0', 'Kapalı', !settings.subBold)),
            '<div class="av-sub-head">Yazı rengi</div>', swatches('subColor', SUB_COLORS), slider('Opaklık', 'subOpacity', 0, 100, 5)
            ]),
            sec('subedge', 'Kenar', [
                `<div class="seg seg-wrap">${SUB_EDGES.map(([v, n]) => btn('edge:' + v, n, settings.subEdge === v)).join('')}</div>`,
                settings.subEdge !== 'none' ? swatches('subEdgeColor', SUB_COLORS) : ''
            ]),
            sec('subbg', 'Arka plan kutusu', [swatches('subBgColor', SUB_COLORS), slider('Opaklık', 'subBgOpacity', 0, 100, 5)]),
            sec('subass', 'ASS altyazılar', [
                row('Stil', btn('ass:mine', 'Ayarlarım', settings.subAss !== 'original') + btn('ass:original', 'Orijinal', settings.subAss === 'original')),
                '<p class="sub-note">Tabelalar ve şarkı sözleri her zaman orijinal kalır.</p>'
            ]),
            sec('sub2', 'İkinci altyazı', [
            // The loaded one is lit, and its own row has the Kapat button
            row('Dosyadan', btn('sub2file', 'Dosya', sub2From === 'file') + (sub2From === 'file' ? btn('sub2off', 'Kapat', true) : '')),
            sub2Embedded().length ? row('Gömülüden', sub2Embedded().map(s => btn('sub2emb' + s.subtitleIndex, escapeHtml(s.language && s.language !== 'und' ? s.language.toUpperCase() : s.title.slice(0, 10)), sub2From === s.subtitleIndex)).join('')
                + (typeof sub2From === 'number' ? btn('sub2off', 'Kapat', true) : '')) : ''
            ])
        ].join('');
        subContent.scrollTop = scroll;
        // The sample sits on the film's own current frame; with nothing loaded the stage stays flat grey
        const v = document.getElementById('myPlayer'), cv = document.querySelector('.sub-stage canvas');
        cv.width = 0;
        if (v && cv && v.readyState >= 2 && v.videoWidth) {
            cv.width = 360; cv.height = Math.round(360 * v.videoHeight / v.videoWidth);
            try { cv.getContext('2d').drawImage(v, 0, 0, cv.width, cv.height); } catch { cv.width = 0; }
        }
        updateSubPreview();
    }
    // The sample is drawn exactly like the real cue, at the menu's scale
    function updateSubPreview() {
        sample.style.cssText = subLook(22);
        sample.style.fontSize = `${5 * settings.subSize / 100}cqh`;
    }
    subContent.addEventListener('input', (e) => {
        const r = e.target.closest('[data-sub]');
        if (!r) return;
        const k = r.dataset.sub;
        settings[k] = Math.max(+r.min, Math.min(+r.max, Number(r.value)));
        r.nextElementSibling.textContent = '%' + settings[k];
        applySubStyle();
        drawSub2();   // the second subtitle only redraws on timeupdate (not while paused)
    });
    subContent.addEventListener('click', (e) => {
        const b = e.target.closest('[data-act]');
        if (!b) return;
        e.stopPropagation();
        const a = b.dataset.act, [k, v] = a.split(/:(.*)/);
        if (a === 'subshow' || a === 'subhide') setSubHidden(a === 'subhide', true);
        else if (a === 'posbottom' || a === 'postop') setSubPos(a === 'postop' ? 'top' : 'bottom', true);
        else if (a === 'sub2file') sub2Input.click();
        else if (a === 'sub2off') setSub2([], '');
        else if (a.startsWith('sub2emb')) loadSub2Embedded(Number(a.slice(7)));
        else if (a === 'subReset') { Object.assign(settings, SUB_DEFAULTS); applySubStyle(); }
        else if (k === 'font') settings.subFont = v;
        else if (k === 'bold') settings.subBold = v === '1';
        else if (k === 'edge') settings.subEdge = v;
        else if (/^sub(Color|EdgeColor|BgColor)$/.test(k)) settings[k] = v;
        else if (k === 'ass') settings.subAss = v;
        else if (k === 'preset') Object.assign(settings, SUB_PRESETS.find(p => p[0] === v)[2]);
        applySubStyle();
        drawSub2();
        renderSubTab();
    });
    applySubStyle();

    // Watch history, resume, start screen, folder playlist (history.js)
    const watch = createWatchHistory({
        api, desktop, fb, store, settings, hideEndCard, onNewMedia, refreshPlaylist,
        // A file the user opens stops the countdown to the next one, and starts without the last one's audio delay
        onUserFile() {
            if (autoNextTimer || !endCard.hidden) cancelAutoNext();
            if (delayTimer) { clearTimeout(delayTimer); delayTimer = null; }
            audioDelay = 0; window.echoAudioDelay = 0;   // before the new file's stream is asked for: it is built with this delay
        }
    });
    const { fileKey, mediaKey, persistState, savePosition, adjacentItem } = watch;
    const openItem = (item) => (typeof item === 'string' ? api.openPath(item) : loadUserVideo(item));

    // ------------------------------------------------------------------ Playlist panel
    // The list next/previous walk: the chosen folder (web, or a folder drop) or the open file's folder (desktop)
    const playlistContainer = document.getElementById('playlistContainer');
    const playlistMenu = document.getElementById('playlistMenu');
    const playlistItems = document.getElementById('playlistItems');
    let listItems = [];   // File objects or desktop paths
    const itemName = (it) => (typeof it === 'string' ? it.split(/[\\/]/).pop() : it.name).replace(/\.[^.]+$/, '');
    const isCurrent = (it) => (typeof it === 'string' ? it === currentLocalVideoPath : it === watch.lastFile);
    async function refreshPlaylist() {
        const path = currentLocalVideoPath;
        const items = watch.playlist.includes(watch.lastFile) ? watch.playlist
            : desktop && path ? await api.listFolder(path).catch(() => []) : [];
        if (path !== currentLocalVideoPath) return;
        listItems = items;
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
            const key = typeof it === 'string' ? it : fileKey(it);
            const h = key && watch.state.history.find(x => x.key === key);
            const pos = key && watch.state.positions[key];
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
        const source = videoSrc;
        const next = await adjacentItem(1);
        if (source !== videoSrc || document.getElementById('splashScreen').style.display !== 'none') return;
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
    for (const [el, ev] of [[video, 'play'], [window, 'echo:home']]) el.addEventListener(ev, () => { if (autoNextTimer || !endCard.hidden) cancelAutoNext(); });

    // ------------------------------------------------------------------ OP/ED skip
    let skipSegments = [];
    const skipBtn = document.createElement('button');
    skipBtn.id = 'skipSegmentBtn';
    skipBtn.style.display = 'none';
    skipBtn.innerHTML = '<span class="skip-close" role="button" tabindex="0" aria-label="Gizle" title="Bu bölüm için gizle"><i class="ph-bold ph-x"></i></span>'
        + '<i class="ph-bold ph-skip-forward"></i><span class="skip-label"></span>'
        + '<span class="skip-ring" title="Atlamak için → tuşuna basılı tut">'
        + '<svg viewBox="0 0 24 24"><circle class="skip-ring-bg" cx="12" cy="12" r="9.5"/>'
        + '<circle class="skip-ring-fg" cx="12" cy="12" r="9.5"/></svg>'
        + '<span class="skip-ring-key">→</span></span>';
    videoWrapper.appendChild(skipBtn);
    window.addEventListener('echo:home', () => { skipBtn.style.display = 'none'; });   // it sits above the start screen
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
        const scanning = isScanningAudio && isSeekingLock;   // a speech scan is moving the playhead, not the user
        activeSegment = skipSegments.find(s => t >= s.start && t < s.end - 1) || null;
        if (sameSeg(activeSegment, dismissedSeg)) activeSegment = null;
        if (document.getElementById('splashScreen').style.display !== 'none') activeSegment = null;   // back on the start screen
        if (activeSegment && !scanning && settings.autoSkip && !wasSkipped(activeSegment) && !video.paused) {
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
        if (!scanning && abA !== null && abB !== null && t >= abB) video.currentTime = abA;
    });
    window.addEventListener('blur', () => { if (rightHolding) { rightHolding = false; drainSkipRing(); } });

    // ------------------------------------------------------------------ Thumbnails on the seek bar
    let thumbs = null, lastThumbSrc = '';
    const preview = document.createElement('div');
    preview.style.cssText = 'display:none;position:absolute;bottom:22px;transform:translateX(-50%);background:#000;border:1px solid #444;border-radius:6px;overflow:hidden;pointer-events:none;z-index:60;';
    preview.innerHTML = '<img style="display:block;width:176px;"><video muted playsinline disablepictureinpicture preload="metadata" style="display:none;width:176px;"></video><div style="text-align:center;font-size:12px;color:#fff;padding:2px 0;"></div>';
    progressContainer.style.position = progressContainer.style.position || 'relative';
    progressContainer.appendChild(preview);
    const [thumbImg, liveVideo] = preview.children;
    // A hidden copy of the file seeks to the hovered time: the exact frame, without scanning the whole file.
    // Armed after the main player has opened (or on first seek-bar hover) with preload="metadata" so it never
    // fights cold video startup; codecs Chromium must transcode skip straight to keyframe thumbnails.
    let liveOk = false, liveWant = null, livePath = null, liveArmed = false, liveArmTimer = 0, onLiveFail = null, lastLiveSeekAt = 0;
    const liveFailed = () => {
        if (!livePath) return;   // the src was cleared on purpose
        liveOk = false; livePath = null; liveArmed = false;
        clearTimeout(liveArmTimer); liveArmTimer = 0;
        if (onLiveFail) onLiveFail();
    };
    function armLiveVideo() {
        clearTimeout(liveArmTimer); liveArmTimer = 0;
        if (!livePath || liveArmed) return;
        liveArmed = true;
        liveVideo.src = api.toFileUrl(livePath);
    }
    // No picture (an undecodable video track next to a playable audio one) counts as a failure too
    liveVideo.addEventListener('loadeddata', () => {
        if (liveVideo.videoWidth > 0) {
            liveOk = true;
            if (liveWant !== null && !liveVideo.seeking) liveVideo.currentTime = liveWant;
        } else {
            liveFailed();
        }
    });
    liveVideo.addEventListener('error', liveFailed);
    liveVideo.addEventListener('seeked', () => { if (liveWant !== null && Math.abs(liveVideo.currentTime - liveWant) > 0.5) liveVideo.currentTime = liveWant; });
    function setLivePreview(path, onFail, knownUndecodable = false) {
        clearTimeout(liveArmTimer); liveArmTimer = 0;
        liveOk = false; liveWant = null; livePath = null; liveArmed = false; onLiveFail = null; lastThumbSrc = '';
        if (liveVideo.hasAttribute('src')) { liveVideo.removeAttribute('src'); liveVideo.load(); }   // frees its decoder
        if (!path) return;
        if (knownUndecodable) { if (onFail) onFail(); return; }
        livePath = path; onLiveFail = onFail || null;
        liveArmTimer = setTimeout(armLiveVideo, 1500);
    }
    // Mouse hover / hybrid scrub on desktop; a finger held on the bar on the phone
    function showPreview(clientX) {
        if (livePath && !liveArmed) armLiveVideo();
        if ((!thumbs && !liveOk) || !isFinite(video.duration)) return;
        const r = progressContainer.getBoundingClientRect();
        const pos = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
        const t = pos * video.duration;
        if (liveOk) {
            liveWant = t;
            const now = performance.now();
            if (!liveVideo.seeking && now - lastLiveSeekAt >= 32) {
                lastLiveSeekAt = now;
                liveVideo.currentTime = t;   // a seek in progress picks the newest time when done
            }
        } else {
            let lo = 0, hi = thumbs.times.length - 1;
            while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (thumbs.times[mid] <= t) lo = mid; else hi = mid - 1; }
            if (lo + 1 < thumbs.times.length && thumbs.times[lo + 1] - t < t - thumbs.times[lo]) lo++;   // the nearest keyframe
            const nextSrc = api.toFileUrl(thumbs.dir + '/' + (lo + 1) + '.jpg');   // '/' works on Windows too; Android needs it
            if (lastThumbSrc !== nextSrc) thumbImg.src = lastThumbSrc = nextSrc;
        }
        thumbImg.style.display = liveOk ? 'none' : 'block';
        liveVideo.style.display = liveOk ? 'block' : 'none';
        const ch = chapterAt(t);
        preview.lastChild.textContent = formatTime(t) + (ch && ch.title ? ' · ' + ch.title : '');
        // Centered on the pointer, but kept inside the window at both ends of the bar
        const half = preview.offsetWidth / 2 || 89;
        const x = Math.min(window.innerWidth - half - 8, Math.max(half + 8, r.left + pos * r.width));
        preview.style.left = (x - r.left) + 'px';
        preview.style.display = 'block';
    }
    const hidePreview = () => { preview.style.display = 'none'; };
    window.echoShowPreview = showPreview;
    window.echoHidePreview = hidePreview;
    // Not mousemove: the browser sends one after a tap, and with no mouseleave to follow the preview stayed on the phone
    progressContainer.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') showPreview(e.clientX); });
    progressContainer.addEventListener('mouseleave', () => { if (!isDraggingProgress) hidePreview(); });
    progressContainer.addEventListener('touchstart', (e) => showPreview(e.touches[0].clientX), { passive: true });
    progressContainer.addEventListener('touchmove', (e) => showPreview(e.touches[0].clientX), { passive: true });
    for (const ev of ['touchend', 'touchcancel']) progressContainer.addEventListener(ev, hidePreview);

    // A stream from the extension or the web build: AniSkip by the page title's series and episode
    const fetchJson = (url, opts) => fetch(url, opts).then(r => (r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status))));
    function webSkipTimes() {
        const src = video.currentSrc, m = currentMeta;
        if (!m || !(m.episode > 0) || skipSegments.length) return;
        MediaName.aniSkip(fetchJson, m.title, m.season, m.episode, video.duration).then(s => {
            if (video.currentSrc === src && !skipSegments.length) skipSegments = s;
        }).catch(() => {});
    }
    function onNewMedia() {
        skipSegments = []; thumbs = null; lastThumbSrc = ''; abA = abB = null;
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
        const fromChapters = skipSegments;
        const hasChapterOp = fromChapters.some(c => c.type === 'op');
        const hasChapterEd = fromChapters.some(c => c.type === 'ed');
        if (!(hasChapterOp && hasChapterEd)) {
            const meta = { title: currentMeta.title, season: currentMeta.season, episode: currentMeta.episode, hasOp: hasChapterOp };
            api.skipTimes(path, meta, video.duration).then(s => {
                if (path !== currentLocalVideoPath) return;
                const free = (s || []).filter(g => !fromChapters.some(c => g.start < c.end && c.start < g.end));
                skipSegments = fromChapters.concat(free);
            }).catch(() => {});
        }
        // Seek bar preview from the file itself; only if Chromium can't play it, keyframe thumbnails. They read
        // the whole file: started after the stream and the subtitle check have had their turn.
        let thumbsStarted = false;
        const startThumbs = () => setTimeout(() => {
            if (thumbsStarted || path !== currentLocalVideoPath) return;
            thumbsStarted = true;
            api.thumbnails(path, video.duration).then(t => { if (path === currentLocalVideoPath) thumbs = t; }).catch(() => {});
        }, 5000);
        // needsVideoTranscode alone is also set for VP8, which plays directly
        setLivePreview(path, startThumbs, !!(currentMediaTracks.needsTransmux && currentMediaTracks.needsVideoTranscode));
        const pick = subtitlePick;
        if (!api.noAutoSubs) setTimeout(() => autoSubtitle(path, pick), 1500);
    }

    // Embedded audio/subtitle tracks the user picks by hand are remembered by language and name
    window.rememberTrack = (kind, t) => {
        settings[kind === 'audio' ? 'audioTrack' : 'subtitleTrack'] = { language: t.language || 'und', title: t.title || '' };
        saveSettings();
    };
    window.preferredAudioTrack = (tracks) => MediaName.pickTrack(tracks, settings.audioTrack);

    // How files name the interface languages
    const LANG_CODES = { tr: ['tr', 'tur'], en: ['en', 'eng'], pb: ['pt', 'por', 'pt-br'], de: ['de', 'ger', 'deu'], fr: ['fr', 'fre', 'fra'], nl: ['nl', 'dut', 'nld'], id: ['id', 'ind'] };

    // On open: the remembered embedded track, else one in the interface language, else English. Nothing if the
    // user already loaded a subtitle or opened another file meanwhile.
    // A file opened before gets back the subtitle picked for it and the shift set on it.
    async function autoSubtitle(path, pick) {
        if (path !== currentLocalVideoPath || pick !== subtitlePick || parsedDialogues.length) return;
        const saved = watch.state.subs && watch.state.subs[path];
        if (!(saved && saved.file && await window.loadSavedSubtitleFile(saved.file))) {
            if (path !== currentLocalVideoPath || pick !== subtitlePick || parsedDialogues.length) return;
            const text = (currentMediaTracks.subtitleTracks || []).filter(t => !/pgs|dvd|dvb|xsub/i.test(t.codec || ''));
            const signs = (t) => /sign|song|forced/i.test(t.title || '');   // these come after the dialogue
            const inLang = (l) => text.filter(t => LANG_CODES[l].includes((t.language || '').toLowerCase())).sort((a, b) => signs(a) - signs(b))[0];
            // First the embedded track picked in an earlier file of the series
            const sub = MediaName.pickTrack(text, settings.subtitleTrack) || inLang(I18n.lang) || inLang('en');
            if (sub) await window.selectEmbeddedSubtitle(sub, null);
        }
        if (saved && path === currentLocalVideoPath) applySavedShift(saved);
    }

    // ------------------------------------------------------------------ Screenshot
    async function takeScreenshot() {
        if (desktop && currentLocalVideoPath) {
            const out = await api.screenshot(currentLocalVideoPath, video.currentTime).catch(() => null);
            fb(out ? `<i class="ph-bold ph-camera"></i> Kaydedildi: ${escapeHtml(out.split(/[\\/]/).pop())}` : '<i class="ph-bold ph-warning"></i> Ekran görüntüsü alınamadı');
            return;
        }
        try {
            const c = document.createElement('canvas');
            c.width = video.videoWidth; c.height = video.videoHeight;
            c.getContext('2d').drawImage(video, 0, 0);
            const a = document.createElement('a');
            a.href = c.toDataURL('image/png');
            a.download = `echoplay_${formatTime(video.currentTime).replace(/:/g, '-')}.png`;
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
    settings.speed = Math.min(2, Math.max(0.25, Number(settings.speed) || 1));   // the speed panel's range
    video.defaultPlaybackRate = video.playbackRate = settings.speed;
    video.addEventListener('ratechange', () => {
        // Holding Space (2x) and the speech scan (4x) are temporary, not the user's speed
        if (isSpaceHolding || (isScanningAudio && isSeekingLock) || video.playbackRate === settings.speed) return;
        settings.speed = video.defaultPlaybackRate = video.playbackRate;
        saveSettings();
    });
    video.volume = settings.volume;
    video.muted = settings.muted;
    document.getElementById('volumeSlider').value = settings.muted ? 0 : settings.volume;
    updateMuteIcon();
    video.addEventListener('volumechange', () => {
        if (settings.volume === video.volume && settings.muted === video.muted) return;
        settings.volume = video.volume; settings.muted = video.muted; saveSettings();
    });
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
    var delayTimer = null;
    function setAudioDelay(v) {
        if (!desktop || !currentLocalVideoPath) { fb('<i class="ph-bold ph-warning"></i> Ses gecikmesi yalnızca yerel dosyalarda'); return; }
        audioDelay = Math.round(Math.max(-5, Math.min(5, v)) * 10) / 10;
        window.echoAudioDelay = audioDelay;
        fb(`<i class="ph-bold ph-speaker-high"></i> Ses gecikmesi: ${audioDelay > 0 ? '+' : ''}${audioDelay.toFixed(1)}s`);
        // Debounce: restarting ffmpeg on every key press is wasteful
        const path = currentLocalVideoPath;
        clearTimeout(delayTimer);
        delayTimer = setTimeout(() => {
            delayTimer = null;
            if (path !== currentLocalVideoPath) return;
            const track = (currentMediaTracks.audioTracks || [])[activeAudioTrackIndex];
            const idx = track ? track.audioIndex : 0;
            if (activeTransmux) { activeTransmux.setAudioIndex(idx); return; }
            const t = video.currentTime, paused = video.paused;
            restartAt(idx, t, paused);
        }, 400);
    }

    // ------------------------------------------------------------------ A-B loop
    let abA = null, abB = null;
    const abState = () => abA === null ? 'A koy' : abB === null ? 'B koy' : 'Kapat';
    function cycleAB() {
        if (abA === null) { abA = video.currentTime; fb(`<i class="ph-bold ph-repeat"></i> A: ${formatTime(abA)}`); }
        else if (abB === null) {
            if (video.currentTime <= abA) { fb('<i class="ph-bold ph-warning"></i> B, A\'dan sonra olmalı'); return; }
            abB = video.currentTime; video.currentTime = abA; fb(`<i class="ph-bold ph-repeat"></i> Döngü: ${formatTime(abA)} – ${formatTime(abB)}`);
        } else { abA = abB = null; fb('<i class="ph-bold ph-repeat"></i> Döngü kapalı'); }
    }

    // ------------------------------------------------------------------ Sleep timer
    let sleepMode = '0', sleepTimer = null;
    function setSleep(m) {
        clearTimeout(sleepTimer); sleepTimer = null; sleepMode = m;
        if (m === '0') { fb('<i class="ph-bold ph-moon"></i> Uyku zamanlayıcı kapalı'); return; }
        if (m === 'end') { fb('<i class="ph-bold ph-moon"></i> Bölüm bitince duracak'); return; }
        sleepTimer = setTimeout(() => { video.pause(); if (autoNextTimer) cancelAutoNext(); sleepMode = '0'; fb('<i class="ph-bold ph-moon"></i> Uyku zamanlayıcı: durduruldu'); }, Number(m) * 60000);
        fb(`<i class="ph-bold ph-moon"></i> ${m} dakika sonra duracak`);
    }

    // ------------------------------------------------------------------ ASS/SSA (libass via JASSUB)
    let assRenderer = null;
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
            // Absolute: the worker resolves a relative URL against its own (vendor/jassub/) address
            const asset = async (name) => (desktop && api.assetUrl ? await api.assetUrl(name) : null) || new URL('vendor/jassub/' + name, location.href).href;
            const [wasmUrl, modernWasmUrl, fontUrl, own] = await Promise.all([
                asset('jassub-worker.wasm'),
                asset('jassub-worker-modern.wasm'),
                asset('default.woff2'),
                sysFont(settings.subFont)
            ]);
            if (gen !== assLoadGen) return false;
            assFonts = new Set(own.length ? [settings.subFont] : []);
            const rows = AssText.rows(content);
            assRenderer = new JASSUB({
                video,
                subContent: styleAss(content, rows),
                workerUrl: 'vendor/jassub/jassub-worker.js',
                wasmUrl,
                modernWasmUrl,
                offscreenRender: true,
                asyncRender: true,
                prescaleHeightLimit: 1080,
                maxRenderHeight: 1080,
                availableFonts: { 'liberation sans': fontUrl },
                fonts: [...fonts, ...own.map(b => new Uint8Array(b))]
            });
            const drawn = assRenderer;
            drawn.addEventListener('ready', () => drawn.resize());   // forces a draw while paused
            const resY = /^PlayResY:\s*(\d+)/mi.exec(content);
            assBase = { content, playResY: resY ? +resY[1] : 288, marginV: AssText.marginV(rows) };
            syncTopLift();
            parsedDialogues = AssText.parse(rows);
            resetSubtitleShift();
            currentSubtitleMode = 'auto';
            fb(`<i class="ph-bold ph-subtitles"></i> ${escapeHtml(label)} (ASS, ${parsedDialogues.length} Diyalog)`);
            return true;
        },
        get active() { return !!assRenderer; }
    };

    // Keep ASS in step with the player's own subtitle actions via echoHooks
    window.echoHooks.onApplySubtitle = (isSyncAdjustment) => {
        if (assRenderer && isSyncAdjustment) { assRenderer.timeOffset = -subtitleSyncOffset; return true; }
        destroyAss();
        return false;
    };
    window.echoHooks.onResetSubtitles = () => { destroyAss(); };
    // Kaldır on an uploaded subtitle: reopening the video must not bring it back
    window.forgetSavedSubtitle = () => {
        if (!watch.loaded || !watch.state.subs || !watch.state.subs[watch.loaded.key]) return;
        delete watch.state.subs[watch.loaded.key];
        persistState();
    };
    window.echoHooks.onSubtitleMode = (mode) => { if (mode === 'off') destroyAss(); };
    window.echoHooks.onSelectEmbeddedSubtitle = async (sub, btnElement) => {
        if (desktop && currentLocalVideoPath && /^(ass|ssa)$/i.test(sub.codec || '')) {
            fb(`<i class="ph-bold ph-download-simple"></i> Altyazı ayıklanıyor: ${escapeHtml(sub.title)}`);
            const pick = subtitlePick;
            const r = await api.extractAss(currentLocalVideoPath, sub.subtitleIndex).catch(() => null);
            if (pick !== subtitlePick) return true;   // another subtitle or video was chosen meanwhile
            if (!r) { fb('<i class="ph-bold ph-warning"></i> Gömülü altyazı okunamadı'); return true; }
            // Android sends font paths (fetched by the subtitle worker), desktop the bytes
            await EchoAss.load(r.ass, sub.title, r.fonts.map(f => (typeof f === 'string' ? api.toFileUrl(f) : new Uint8Array(f))));
            window.markSubtitleButton(sub, btnElement);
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
    let sub2 = [], sub2Ends = [];
    var sub2Html = '';
    let sub2Pick = 0;      // like subtitlePick: a slow extraction for an older choice is dropped
    let sub2From = null;   // what the second subtitle came from: 'file', an embedded track's index, or null
    var SUB2_BASE = 'position:absolute;top:5%;left:50%;transform:translateX(-50%);max-width:90%;text-align:center;pointer-events:none;z-index:20;color:#e6e6e6;text-shadow:0 0 3px #000,0 0 3px #000;line-height:1.3;white-space:pre-line;';
    var sub2Box = document.createElement('div');
    sub2Box.id = 'secondSubtitle';
    function styleSub2() {
        if (!sub2Box) return;
        sub2Box.style.cssText = SUB2_BASE + subLook(18) + (sub2Html ? '' : ' background: transparent;');
    }
    styleSub2();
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
        const cues = /^\s*\[script info\]/i.test(text) || /^\[events\]/im.test(text) ? AssText.parse(AssText.rows(text))
            : SubtitleEngine.parseVttCues(/^WEBVTT/.test(text) ? text : SubtitleEngine.srtToVtt(text));
        setSub2(cues, f.name, 'file');
    });
    // Picture subtitles (PGS, DVD) can't become text
    const sub2Embedded = () => desktop && currentLocalVideoPath
        ? (currentMediaTracks.subtitleTracks || []).filter(s => !/pgs|dvd|dvb|xsub/i.test(s.codec || '')) : [];
    async function loadSub2Embedded(idx) {
        const s = sub2Embedded().find(x => x.subtitleIndex === idx);
        if (!s) return;
        const path = currentLocalVideoPath, pick = ++sub2Pick;
        fb(`<i class="ph-bold ph-download-simple"></i> Altyazı ayıklanıyor: ${escapeHtml(s.title)}`);
        const vtt = await api.extractEmbeddedSubtitle(path, idx).catch(() => null);
        if (path !== currentLocalVideoPath || pick !== sub2Pick) return;
        if (!vtt) { fb('<i class="ph-bold ph-warning"></i> Gömülü altyazı okunamadı'); return; }
        setSub2(SubtitleEngine.parseVttCues(vtt), s.title, idx);
    }
    function setSub2(cues, label, from) {
        sub2Pick++;
        sub2 = cues.map(({ startTime, endTime, text }) => ({
            startTime, endTime,
            html: escapeHtml(text).replace(/&lt;(\/?[ibu])&gt;/g, '<$1>')
        })).sort((a, b) => a.startTime - b.startTime);
        // Prefix maxima preserve overlapping cues with different end times.
        let end = -Infinity;
        sub2Ends = sub2.map(c => end = Math.max(end, c.endTime));
        sub2From = cues.length ? from : null;
        drawSub2();
        if (label) fb(cues.length ? `<i class="ph-bold ph-subtitles"></i> İkinci altyazı: ${escapeHtml(label)} (${cues.length} Diyalog)` : '<i class="ph-bold ph-warning"></i> Altyazı okunamadı');
        if (subContent.style.display === 'block') renderSubTab();
    }
    function drawSub2() {
        if (!sub2.length && !sub2Html) return;
        const t = video.currentTime;
        let lo = 0, hi = sub2.length;
        while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            if (sub2Ends[mid] <= t) lo = mid + 1;
            else hi = mid;
        }
        const active = [];
        for (let i = lo; i < sub2.length && sub2[i].startTime <= t; i++) {
            if (t < sub2[i].endTime) active.push(sub2[i].html);
        }
        const html = active.join('\n');
        // Compare with what was written, not innerHTML: the browser gives ' and " back unescaped
        if (sub2Html !== html) {
            sub2Box.innerHTML = sub2Html = html;
            sub2Box.style.background = html ? rgba(settings.subBgColor, settings.subBgOpacity) : 'transparent';
        }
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
    initializingSettings = false;
})();
