/**
 * EchoPlay player features layered on top of the main player script:
 * resume + history, next episode, OP/ED skip, screenshot, night mode, ASS/SSA
 * rendering, seek-bar thumbnails, audio delay, subtitle style, A-B loop,
 * frame stepping and sleep timer. Uses the main script's globals (video,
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
    const settings = Object.assign({ autoNext: true, subSize: 100, subColor: '#ffffff', subBg: 'none' }, store.get('echoplay:settings', {}));
    const saveSettings = () => store.set('echoplay:settings', settings);
    const mediaKey = () => currentLocalVideoPath || (currentMeta && currentMeta.displayTitle) || '';

    // ------------------------------------------------------------------ Tools tab
    const tabTools = document.createElement('div');
    tabTools.id = 'tabTools';
    tabTools.textContent = 'Araçlar';
    tabTools.style.cssText = 'flex:1;text-align:center;padding:12px 5px;cursor:pointer;color:#aaa;font-weight:bold;border-bottom:2px solid transparent;font-size:14px;transition:0.3s;';
    tabSpeed.parentNode.appendChild(tabTools);
    const toolsContent = document.createElement('div');
    toolsContent.id = 'toolsTabContent';
    toolsContent.style.cssText = 'display:none;max-height:320px;overflow-y:auto;';
    speedTabContent.parentNode.appendChild(toolsContent);
    settingsMenu.style.width = '260px';

    const setTab = (active) => {
        for (const [tab, content] of [[tabQuality, qualityTabContent], [tabSpeed, speedTabContent], [tabTools, toolsContent]]) {
            const on = tab === active;
            tab.style.color = on ? '#e91e63' : '#aaa';
            tab.style.borderBottom = on ? '2px solid #e91e63' : '2px solid transparent';
            content.style.display = on ? 'block' : 'none';
        }
    };
    tabTools.addEventListener('click', (e) => { e.stopPropagation(); setTab(tabTools); renderTools(); });
    tabQuality.addEventListener('click', () => setTab(tabQuality));
    tabSpeed.addEventListener('click', () => setTab(tabSpeed));

    const touchOnly = matchMedia('(hover: none) and (pointer: coarse)').matches;
    // Keyboard hints mean nothing on a phone
    const hint = (k) => (touchOnly ? '' : ` (${k})`);
    const row = (label, controls) => `<div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin:6px 0;font-size:12px;color:#ddd;"><span>${label}</span><span style="display:flex;gap:4px;">${controls}</span></div>`;
    const btn = (id, text, active) => `<button class="menu-btn${active ? ' active' : ''}" data-act="${id}" style="font-size:12px;padding:4px 8px;width:auto;">${text}</button>`;

    function renderTools() {
        toolsContent.innerHTML = [
            row('Ekran görüntüsü' + hint('S'), btn('shot', '<i class="ph-bold ph-camera"></i>')),
            row('Gece modu', btn('night', nightOn ? 'Açık' : 'Kapalı', nightOn)),
            // Next-episode and audio-delay need the desktop app (folder access, ffmpeg)
            desktop ? row('Otomatik sonraki bölüm', btn('autonext', settings.autoNext ? 'Açık' : 'Kapalı', settings.autoNext)) : '',
            desktop ? row(`Ses gecikmesi${hint('J/K')}: ${audioDelay.toFixed(1)}s`, btn('delay-', '−') + btn('delay0', '0') + btn('delay+', '+')) : '',
            row('A-B döngü' + hint('L'), btn('ab', abState())),
            row('Uyku zamanlayıcı', ['0', '15', '30', '60', 'end'].map(m => btn('sleep' + m, m === '0' ? 'Yok' : m === 'end' ? 'Bölüm' : m + 'dk', sleepMode === m)).join('')),
            row(`Altyazı boyutu %${settings.subSize}`, btn('size-', 'A−') + btn('size+', 'A+')),
            row('Altyazı rengi', [['#ffffff', 'Beyaz'], ['#ffeb3b', 'Sarı'], ['#80deea', 'Mavi']].map(([c, n]) => btn('color' + c, n, settings.subColor === c)).join('')),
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
        else if (a === 'delay-') setAudioDelay(audioDelay - 0.1);
        else if (a === 'delay+') setAudioDelay(audioDelay + 0.1);
        else if (a === 'delay0') setAudioDelay(0);
        else if (a === 'ab') cycleAB();
        else if (a.startsWith('sleep')) setSleep(a.slice(5));
        else if (a === 'size-' || a === 'size+') { settings.subSize = Math.max(60, Math.min(200, settings.subSize + (a === 'size+' ? 10 : -10))); applySubStyle(); }
        else if (a.startsWith('color')) { settings.subColor = a.slice(5); applySubStyle(); }
        else if (a.startsWith('bg')) { settings.subBg = a.slice(2); applySubStyle(); }
        renderTools();
    });

    // ------------------------------------------------------------------ Subtitle style
    // JASSUB inserts its canvas box next to the video; the wrapper is a flex row, so overlay it
    const assLayout = document.createElement('style');
    assLayout.textContent = '.video-wrapper > .JASSUB { position: absolute !important; inset: 0; pointer-events: none; }';
    document.head.appendChild(assLayout);
    const cueStyle = document.createElement('style');
    document.head.appendChild(cueStyle);
    function applySubStyle() {
        const bg = { none: 'transparent', half: 'rgba(0,0,0,0.5)', solid: 'rgba(0,0,0,0.9)' }[settings.subBg] || 'transparent';
        cueStyle.textContent = `::cue { font-size: ${Math.round(22 * settings.subSize / 100)}px; color: ${settings.subColor}; background: ${bg}; }`;
        saveSettings();
    }
    applySubStyle();

    // ------------------------------------------------------------------ Resume + history
    // Desktop keeps this in userData/watch-state.json (survives crashes); web uses localStorage
    let state = { positions: store.get('echoplay:positions', {}), history: store.get('echoplay:history', []) };
    const stateReady = desktop && api.loadState
        ? api.loadState().then(s => { state = { positions: s.positions || {}, history: s.history || [] }; }).catch(() => {})
        : Promise.resolve();
    function persistState() {
        if (desktop && api.saveState) api.saveState(state);
        else { store.set('echoplay:positions', state.positions); store.set('echoplay:history', state.history); }
    }

    let resumedKey = null;
    let lastSave = 0;
    function savePosition(force) {
        const key = mediaKey();
        if (!key || !isFinite(video.duration) || video.duration < 60) return;
        if (!force && Date.now() - lastSave < 5000) return;
        lastSave = Date.now();
        const finished = video.currentTime > video.duration - 30;
        if (finished) delete state.positions[key]; else state.positions[key] = video.currentTime;
        state.history = state.history.filter(h => h.key !== key);
        state.history.unshift({ key, path: currentLocalVideoPath || '', title: currentMeta ? currentMeta.displayTitle : key, t: video.currentTime, dur: video.duration, done: finished, ts: Date.now() });
        state.history = state.history.slice(0, 15);
        persistState();
    }
    video.addEventListener('timeupdate', () => savePosition(false));
    video.addEventListener('pause', () => savePosition(true));
    window.addEventListener('beforeunload', () => savePosition(true));

    video.addEventListener('loadedmetadata', async () => {
        const key = mediaKey();
        if (!key || key === resumedKey) return;   // same file reloaded (audio switch, delay change)
        resumedKey = key;
        onNewMedia();
        await stateReady;
        const t = state.positions[key];
        if (t > 15 && isFinite(video.duration) && t < video.duration - 30) {
            video.currentTime = t;
            fb(`<i class="ph-bold ph-clock-counter-clockwise"></i> Kaldığın yerden: ${fmt(t)}`);
        }
    });

    function renderHistory() {
        const splash = document.getElementById('splashScreen');
        if (!splash || !desktop) return;
        let box = document.getElementById('historyList');
        if (!box) {
            box = document.createElement('div');
            box.id = 'historyList';
            box.style.cssText = 'margin-top:28px;width:min(520px,90%);display:flex;flex-direction:column;gap:6px;font-family:Segoe UI,sans-serif;';
            splash.appendChild(box);
        }
        const hist = state.history.filter(h => h.path).slice(0, 6);
        box.innerHTML = hist.length ? '<div style="color:#aaa;font-size:13px;margin-bottom:4px;">Son izlenenler</div>' : '';
        hist.forEach(h => {
            const b = document.createElement('button');
            b.style.cssText = 'display:flex;justify-content:space-between;gap:12px;padding:10px 14px;background:#1c1c24;color:#eee;border:1px solid #2c2c38;border-radius:8px;cursor:pointer;font-size:14px;text-align:left;';
            b.innerHTML = `<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(h.title)}</span><span style="color:#aaa;flex-shrink:0;">${h.done ? 'İzlendi' : fmt(h.t) + ' / ' + fmt(h.dur)}</span>`;
            b.onclick = (e) => { e.stopPropagation(); api.openPath(h.path); };
            box.appendChild(b);
        });
    }
    stateReady.then(renderHistory);

    // ------------------------------------------------------------------ Next episode
    window.playAdjacentEpisode = async function (step) {
        if (!desktop || !currentLocalVideoPath) return;
        savePosition(true);
        const next = await api.adjacentEpisode(currentLocalVideoPath, step);
        if (!next) { fb(`<i class="ph-bold ph-info"></i> ${step > 0 ? 'Son bölümdesin' : 'İlk bölümdesin'}`); return; }
        api.openPath(next);
    };

    let autoNextTimer = null;
    const cancelAutoNext = () => { if (autoNextTimer) { clearTimeout(autoNextTimer); autoNextTimer = null; fb('<i class="ph-bold ph-x"></i> Otomatik geçiş iptal'); } };
    video.addEventListener('ended', async () => {
        savePosition(true);
        if (sleepMode === 'end') { setSleep('0'); fb('<i class="ph-bold ph-moon"></i> Uyku zamanlayıcı: bölüm bitti'); return; }
        if (!settings.autoNext || !desktop || !currentLocalVideoPath) return;
        const next = await api.adjacentEpisode(currentLocalVideoPath, 1);
        if (!next) return;
        fb(`<i class="ph-bold ph-skip-forward"></i> Sonraki bölüm 5 sn içinde (Esc: iptal)`);
        autoNextTimer = setTimeout(() => { autoNextTimer = null; api.openPath(next); }, 5000);
    });
    video.addEventListener('play', () => { if (autoNextTimer) cancelAutoNext(); });

    // ------------------------------------------------------------------ OP/ED skip
    let skipSegments = [];
    const skipBtn = document.createElement('button');
    skipBtn.id = 'skipSegmentBtn';
    skipBtn.style.cssText = 'display:none;position:absolute;right:24px;bottom:96px;z-index:40;padding:12px 20px;background:rgba(20,20,26,0.92);color:#fff;border:1px solid rgba(255,255,255,0.25);border-radius:8px;font-size:15px;font-weight:600;cursor:pointer;';
    videoWrapper.appendChild(skipBtn);
    const SKIP_LABEL = { op: 'Opening\'i Atla', ed: 'Ending\'i Atla', recap: 'Özeti Atla' };
    let activeSegment = null;
    skipBtn.addEventListener('click', (e) => { e.stopPropagation(); if (activeSegment) { video.currentTime = activeSegment.end; skipBtn.style.display = 'none'; } });
    video.addEventListener('timeupdate', () => {
        const t = video.currentTime;
        activeSegment = skipSegments.find(s => t >= s.start && t < s.end - 1) || null;
        skipBtn.style.display = activeSegment ? 'block' : 'none';
        if (activeSegment) skipBtn.innerHTML = `<i class="ph-bold ph-skip-forward"></i> ${SKIP_LABEL[activeSegment.type] || 'Atla'} <span style="opacity:.6;font-size:12px;">(${activeSegment.source})</span>`;
        // A-B loop
        if (abA !== null && abB !== null && t >= abB) video.currentTime = abA;
    });

    // ------------------------------------------------------------------ Thumbnails on the seek bar
    let thumbs = null;
    const preview = document.createElement('div');
    preview.style.cssText = 'display:none;position:absolute;bottom:22px;transform:translateX(-50%);background:#000;border:1px solid #444;border-radius:6px;overflow:hidden;pointer-events:none;z-index:60;';
    preview.innerHTML = '<img style="display:block;width:176px;"><div style="text-align:center;font-size:12px;color:#fff;padding:2px 0;"></div>';
    progressContainer.style.position = progressContainer.style.position || 'relative';
    progressContainer.appendChild(preview);
    progressContainer.addEventListener('mousemove', (e) => {
        if (!thumbs || !isFinite(video.duration)) return;
        const r = progressContainer.getBoundingClientRect();
        const pos = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
        const t = pos * video.duration;
        let lo = 0, hi = thumbs.times.length - 1;
        while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (thumbs.times[mid] <= t) lo = mid; else hi = mid - 1; }
        preview.firstChild.src = api.toFileUrl(thumbs.dir + '\\' + (lo + 1) + '.jpg');
        preview.lastChild.textContent = fmt(t);
        preview.style.left = (pos * r.width) + 'px';
        preview.style.display = 'block';
    });
    progressContainer.addEventListener('mouseleave', () => { preview.style.display = 'none'; });

    function onNewMedia() {
        skipSegments = []; thumbs = null; abA = abB = null;
        if (autoNextTimer) { clearTimeout(autoNextTimer); autoNextTimer = null; }
        if (!desktop || !currentLocalVideoPath) return;
        const path = currentLocalVideoPath;
        const meta = { title: currentMeta.title, season: currentMeta.season, episode: currentMeta.episode };
        api.skipTimes(path, meta, video.duration).then(s => { if (path === currentLocalVideoPath) skipSegments = s || []; }).catch(() => {});
        api.thumbnails(path).then(t => { if (path === currentLocalVideoPath) thumbs = t; }).catch(() => {});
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
    function toggleNight() {
        if (!SpeechSyncEngine.setNightMode(video, !nightOn)) { fb('<i class="ph-bold ph-warning"></i> Ses motoru başlatılamadı'); return; }
        nightOn = !nightOn;
        fb(`<i class="ph-bold ph-moon"></i> Gece modu ${nightOn ? 'açık' : 'kapalı'}`);
    }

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

    function destroyAss() {
        if (assRenderer) { try { assRenderer.destroy(); } catch (e) {} assRenderer = null; }
    }

    window.EchoAss = {
        async load(content, label, fonts = []) {
            destroyAss();
            for (const t of video.textTracks) t.mode = 'disabled';
            // Desktop page is file://, where the worker can't fetch(); serve wasm/font over the local server
            const asset = async (name) => (desktop && api.assetUrl ? await api.assetUrl(name) : null) || 'vendor/jassub/' + name;
            assRenderer = new JASSUB({
                video,
                subContent: content,
                workerUrl: 'vendor/jassub/jassub-worker.js',
                wasmUrl: await asset('jassub-worker.wasm'),
                modernWasmUrl: await asset('jassub-worker-modern.wasm'),
                availableFonts: { 'liberation sans': await asset('default.woff2') },
                fonts
            });
            parsedDialogues = parseAss(content);
            subtitleSyncOffset = 0;
            currentSubtitleMode = 'auto';
            fb(`<i class="ph-bold ph-subtitles"></i> ${escapeHtml(label)} (ASS, ${parsedDialogues.length} Diyalog)`);
        },
        get active() { return !!assRenderer; },
        parse: parseAss
    };

    // Keep ASS in step with the player's own subtitle actions
    const origApply = window.applySubtitle;
    window.applySubtitle = function (vttText, label, isSyncAdjustment) {
        if (assRenderer && isSyncAdjustment) { assRenderer.timeOffset = -subtitleSyncOffset; return; }
        destroyAss();
        return origApply.apply(this, arguments);
    };
    const origMode = window.setSubtitleMode;
    window.setSubtitleMode = function (mode) {
        if (mode === 'off') destroyAss();
        return origMode.apply(this, arguments);
    };
    const origEmbedded = window.selectEmbeddedSubtitle;
    window.selectEmbeddedSubtitle = async function (sub, btnElement) {
        if (desktop && currentLocalVideoPath && /^(ass|ssa)$/i.test(sub.codec || '')) {
            fb(`<i class="ph-bold ph-download-simple"></i> Altyazı ayıklanıyor: ${escapeHtml(sub.title)}`);
            const r = await api.extractAss(currentLocalVideoPath, sub.subtitleIndex);
            if (!r) { fb('<i class="ph-bold ph-warning"></i> Gömülü altyazı okunamadı'); return; }
            await EchoAss.load(r.ass, sub.title, r.fonts.map(f => new Uint8Array(f)));
            document.querySelectorAll('#subtitleTracksList .menu-btn').forEach(b => b.classList.remove('active'));
            if (btnElement) btnElement.classList.add('active');
            return;
        }
        return origEmbedded.apply(this, arguments);
    };

    // ------------------------------------------------------------------ Keyboard
    document.addEventListener('keydown', (e) => {
        if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.ctrlKey || e.altKey || e.metaKey) return;
        switch (e.code) {
            case 'KeyS': e.preventDefault(); takeScreenshot(); break;
            case 'KeyN': e.preventDefault(); playAdjacentEpisode(e.shiftKey ? -1 : 1); break;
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
            case 'Enter': if (activeSegment) { e.preventDefault(); skipBtn.click(); } break;
            case 'Escape': if (autoNextTimer) cancelAutoNext(); break;
        }
    });
})();
