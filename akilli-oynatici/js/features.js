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
    const settings = Object.assign({ autoNext: true, autoSubs: true, subHidden: false, subPos: 'bottom', skipSecs: 10, speed: 1, volume: 1, muted: false, night: false, dialogSkip: false, autoSkip: false, zoom: 'fit', enhance: 'off', subSize: 100, subColor: '#ffffff', subBg: 'none' }, store.get('echoplay:settings', {}));
    const saveSettings = () => store.set('echoplay:settings', settings);
    const mediaKey = () => currentLocalVideoPath || (currentMeta && currentMeta.displayTitle) || '';

    // ------------------------------------------------------------------ Tools tab
    const tabTools = document.createElement('button');
    tabTools.id = 'tabTools';
    tabTools.textContent = 'Araçlar';
    tabTools.className = 'menu-tab';
    tabSpeed.parentNode.appendChild(tabTools);
    const toolsContent = document.createElement('div');
    toolsContent.id = 'toolsTabContent';
    toolsContent.style.display = 'none';
    speedTabContent.parentNode.appendChild(toolsContent);

    const setTab = (active) => {
        for (const [tab, content] of [[tabQuality, qualityTabContent], [tabSpeed, speedTabContent], [tabTools, toolsContent]]) {
            const on = tab === active;
            tab.classList.toggle('active', on);
            content.style.display = on ? 'block' : 'none';
        }
    };
    tabTools.addEventListener('click', (e) => { e.stopPropagation(); setTab(tabTools); renderTools(); });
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
        else if (a === 'subshow' || a === 'subhide') setSubHidden(a === 'subhide', true);
        else if (/^skip\d+$/.test(a)) setSkipSecs(Number(a.slice(4)));
        else if (a === 'posbottom' || a === 'postop') setSubPos(a === 'postop' ? 'top' : 'bottom', true);
        if (/^(size|color|bg)/.test(a)) drawSub2();   // the second subtitle only redraws on timeupdate (not while paused)
        renderTools();
    });

    // ------------------------------------------------------------------ Picture: zoom and enhancement
    const ZOOM = [['fit', 'Sığdır'], ['fill', 'Doldur'], ['stretch', 'Uzat']];
    const ENHANCE = [['off', 'Kapalı'], ['low', 'Hafif'], ['high', 'Güçlü']];
    function setZoom(v, announce) {
        settings.zoom = ZOOM.some(z => z[0] === v) ? v : 'fit';
        video.style.objectFit = { fit: 'contain', fill: 'cover', stretch: 'fill' }[settings.zoom];
        saveSettings();
        if (announce) fb(`<i class="ph-bold ph-frame-corners"></i> Görüntü: ${ZOOM.find(z => z[0] === settings.zoom)[1]}`);
    }
    function setEnhance(v, announce) {
        settings.enhance = ENHANCE.some(e => e[0] === v) ? v : 'off';
        saveSettings();
        if (settings.enhance === 'off') VideoEnhancer.stop();
        else if (!VideoEnhancer.start(video, settings.enhance === 'high' ? 0.8 : 0.4, () => fb('<i class="ph-bold ph-warning"></i> Görüntü iyileştirme bu videoda kullanılamıyor'))) {
            fb('<i class="ph-bold ph-warning"></i> Ekran kartı WebGL desteklemiyor'); return;
        }
        if (announce) fb(`<i class="ph-bold ph-sparkle"></i> Görüntü iyileştirme: ${ENHANCE.find(e => e[0] === settings.enhance)[1]}`);
    }
    setZoom(settings.zoom);
    if (settings.enhance !== 'off') video.addEventListener('loadeddata', () => setEnhance(settings.enhance), { once: true });
    const cycle = (list, cur) => list[(list.findIndex(x => x[0] === cur) + 1) % list.length][0];

    // ------------------------------------------------------------------ Subtitle style
    // JASSUB inserts its canvas box next to the video; the wrapper is a flex row, so overlay it
    const assLayout = document.createElement('style');
    assLayout.textContent = '.video-wrapper > .JASSUB { position: absolute !important; inset: 0; pointer-events: none; }';
    document.head.appendChild(assLayout);
    const cueStyle = document.createElement('style');
    document.head.appendChild(cueStyle);
    function applySubStyle() {
        const bg = { none: 'transparent', half: 'rgba(0,0,0,0.5)', solid: 'rgba(0,0,0,0.9)' }[settings.subBg] || 'transparent';
        const look = `font-size: ${Math.round(22 * settings.subSize / 100)}px; color: ${settings.subColor}; background: ${bg};`;
        cueStyle.textContent = `::cue { ${look} } .enhance-cues span { ${look} }`;
        document.documentElement.style.setProperty('--sub-scale', settings.subSize / 100);   // the mini player's size scales with it
        videoWrapper.classList.toggle('subs-hidden', !!settings.subHidden);
        videoWrapper.classList.toggle('subs-top', settings.subPos === 'top');
        SubtitleEngine.setCuePosition(video, settings.subPos);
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
    const stateReady = desktop && api.loadState
        ? api.loadState().then(s => { state = { positions: s.positions || {}, history: s.history || [], subs: s.subs || {}, folders: s.folders || [] }; }).catch(() => {})
        : Promise.resolve();
    function persistState() {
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
        if (finished) delete state.positions[key]; else state.positions[key] = video.currentTime;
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
        onNewMedia();
        refreshPlaylist();
        await stateReady;
        const t = state.positions[key];
        if (t > 15 && isFinite(video.duration) && t < video.duration - 30) {
            resumePending = { key, t, until: Date.now() + 30000 };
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
                        splash.appendChild(box);
        }
        const hist = state.history.filter(h => h.path).slice(0, 6);
        const folders = (state.folders || []).slice(0, 6);
        box.innerHTML = '';
        // Folders in one column, videos in the other
        const column = (title, cls) => {
            const col = document.createElement('div');
            col.className = 'history-col ' + cls;
            col.innerHTML = `<div class="history-title">${title}</div>`;
            box.appendChild(col);
            return col;
        };
        if (folders.length) {
            const col = column('Son klasörler', 'folders');
            folders.forEach(f => {
                const inDir = state.history.filter(h => h.path && dirOf(h.path) === f.dir);
                const last = inDir.find(h => h.done || h.t >= 60) || inDir[0];
                const where = !last ? '' : last.done ? `${escapeHtml(last.title)} izlendi, sıradaki bölüm` : `${escapeHtml(last.title)} · ${fmt(last.t)}`;
                const b = document.createElement('button');
                b.className = 'history-item folder';
                b.title = f.dir;
                b.innerHTML = `<i class="ph-bold ph-folder-simple"></i><span class="history-text"><span>${escapeHtml(f.dir.split(/[\\/]/).pop())}</span><small>${where}</small></span>`;
                b.onclick = (e) => { e.stopPropagation(); openFolder(f); };
                col.appendChild(b);
            });
        }
        if (hist.length) {
            const col = column('Son izlenenler', 'videos');
            hist.forEach(h => {
                const b = document.createElement('button');
                b.className = 'history-item';
                b.innerHTML = `<span>${escapeHtml(h.title)}</span><span>${h.done ? 'İzlendi' : fmt(h.t) + ' / ' + fmt(h.dur)}</span>`;
                b.onclick = (e) => { e.stopPropagation(); api.openPath(h.path); };
                col.appendChild(b);
            });
        }
        box.classList.toggle('two', folders.length > 0 && hist.length > 0);
    }
    stateReady.then(renderHistory);

    // ------------------------------------------------------------------ Folder as a playlist
    // Desktop: the next file comes from the folder on disk (same name order as below).
    // Web: no paths, so the chosen folder's files are kept here.
    const VIDEO_EXT = /\.(mp4|mkv|webm|m4v|mov|avi|ts|m2ts)$/i;
    let playlist = [];
    let lastFile = null;
    const origLoadUserVideo = window.loadUserVideo;
    // A file the user opens is a new start even if it is the one already playing: resume from its saved place
    // (the same-file check in loadedmetadata is for reloads like the ffmpeg fallback or an audio switch)
    window.loadUserVideo = function (file) { lastFile = file; resumedKey = null; return origLoadUserVideo.apply(this, arguments); };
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
    function folderEpisode(keys) {
        const inFolder = state.history.filter(h => keys.includes(h.key));
        const last = inFolder.find(h => h.done || h.t >= 60) || inFolder[0];
        let i = last ? keys.indexOf(last.key) : 0;
        if (last && last.done && i < keys.length - 1) i++;
        return i;
    }
    // Recently chosen folders (desktop), shown next to the recent videos on the start screen
    const dirOf = (p) => p.replace(/[\\/][^\\/]*$/, '');
    function rememberFolder(episodePath) {
        const dir = dirOf(episodePath);
        state.folders = (state.folders || []).filter(f => f.dir !== dir);
        state.folders.unshift({ dir, sample: episodePath, ts: Date.now() });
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

    let autoNextTimer = null;
    const cancelAutoNext = () => { if (autoNextTimer) { clearTimeout(autoNextTimer); autoNextTimer = null; fb('<i class="ph-bold ph-x"></i> Otomatik geçiş iptal'); } };
    video.addEventListener('ended', async () => {
        savePosition(true);
        if (sleepMode === 'end') { setSleep('0'); fb('<i class="ph-bold ph-moon"></i> Uyku zamanlayıcı: bölüm bitti'); return; }
        if (!settings.autoNext || !hasAdjacent()) return;
        const next = await adjacentItem(1);
        if (!next) return;
        fb(`<i class="ph-bold ph-skip-forward"></i> Sonraki video 5 sn içinde (Esc: iptal)`);
        autoNextTimer = setTimeout(() => { autoNextTimer = null; openItem(next); }, 5000);
    });
    video.addEventListener('play', () => { if (autoNextTimer) cancelAutoNext(); });

    // ------------------------------------------------------------------ OP/ED skip
    let skipSegments = [];
    const skipBtn = document.createElement('button');
    skipBtn.id = 'skipSegmentBtn';
    skipBtn.style.display = 'none';
    skipBtn.innerHTML = '<i class="ph-bold ph-skip-forward"></i><span class="skip-label"></span>'
        + '<span class="skip-ring" title="Atlamak için → tuşuna basılı tut">'
        + '<svg viewBox="0 0 24 24"><circle class="skip-ring-bg" cx="12" cy="12" r="9.5"/>'
        + '<circle class="skip-ring-fg" cx="12" cy="12" r="9.5"/></svg>'
        + '<span class="skip-ring-key">→</span></span>';
    videoWrapper.appendChild(skipBtn);
    const skipLabelEl = skipBtn.querySelector('.skip-label');
    const skipRingFg = skipBtn.querySelector('.skip-ring-fg');
    const RING_CIRC = 2 * Math.PI * 9.5;
    const HOLD_DELAY = 140, HOLD_FILL_MS = 3000;
    let ringProgress = 0, ringRaf = 0, rightDownAt = 0, rightHolding = false, rightTriggered = false;
    function setRing(p) {
        ringProgress = Math.max(0, Math.min(1, p));
        skipRingFg.style.strokeDashoffset = (RING_CIRC * (1 - ringProgress)).toFixed(2);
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
    skipBtn.addEventListener('click', (e) => {
        e.stopPropagation();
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
        if (!desktop || !currentLocalVideoPath) return;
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
        // The audio language picked in an earlier file of the series
        const audio = currentMediaTracks.audioTracks || [];
        const at = MediaName.pickTrack(audio, settings.audioTrack), ai = audio.indexOf(at);
        if (ai > 0 && ai !== activeAudioTrackIndex) switchAudioTrack(at, ai);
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
    const origReset = window.resetSubtitles;
    window.resetSubtitles = function () { destroyAss(); return origReset.apply(this, arguments); };
    const origMode = window.setSubtitleMode;
    window.setSubtitleMode = function (mode) {
        if (mode === 'off') destroyAss();
        return origMode.apply(this, arguments);
    };
    const origEmbedded = window.selectEmbeddedSubtitle;
    window.selectEmbeddedSubtitle = async function (sub, btnElement) {
        if (desktop && currentLocalVideoPath && /^(ass|ssa)$/i.test(sub.codec || '')) {
            fb(`<i class="ph-bold ph-download-simple"></i> Altyazı ayıklanıyor: ${escapeHtml(sub.title)}`);
            const path = currentLocalVideoPath;
            const r = await api.extractAss(path, sub.subtitleIndex);
            if (path !== currentLocalVideoPath) return;   // another video was opened meanwhile
            if (!r) { fb('<i class="ph-bold ph-warning"></i> Gömülü altyazı okunamadı'); return; }
            await EchoAss.load(r.ass, sub.title, r.fonts.map(f => new Uint8Array(f)));
            document.querySelectorAll('#subtitleTracksList .menu-btn').forEach(b => b.classList.remove('active'));
            if (btnElement) btnElement.classList.add('active');
            return;
        }
        return origEmbedded.apply(this, arguments);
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
    let sub2 = [];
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
        if (sub2Box.innerHTML !== html) sub2Box.innerHTML = html;
        sub2Box.style.fontSize = Math.round(18 * settings.subSize / 100) + 'px';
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
        on('seekforward', (d) => { video.currentTime = Math.min(video.duration || Infinity, video.currentTime + (d.seekOffset || 10)); });
        on('seekto', (d) => { video.currentTime = d.seekTime; });
        // Next/previous: the chapter when the file has chapters, otherwise the episode
        const track = (step) => (chapters.length ? jumpChapter(step) : playAdjacentEpisode(step));
        on('previoustrack', () => track(-1));
        on('nexttrack', () => track(1));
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
