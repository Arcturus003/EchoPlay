'use strict';
/**
 * Watch history: resume positions, the start screen's cards and folders, and a folder as a playlist.
 * Made once by features.js, which passes what it shares; the rest are the main script's globals.
 */
function createWatchHistory({ api, desktop, fb, store, settings, hideEndCard, onNewMedia, refreshPlaylist, onUserFile }) {
    const fileKey = f => api?.getPathForFile?.(f) || JSON.stringify([f.name, f.size, f.lastModified]);
    let lastFile = null;
    const mediaKey = () => currentLocalVideoPath || (lastFile ? fileKey(lastFile) : videoSrc || currentMeta?.displayTitle) || '';

    // ------------------------------------------------------------------ Resume + history
    // Desktop keeps this in userData/watch-state.json (survives crashes); web uses localStorage
    let state = { positions: store.get('echoplay:positions', {}), history: store.get('echoplay:history', []) };
    let stateLoaded = !(desktop && api.loadState);
    // The file can be locked for a moment (backup, virus scan)
    const readState = (tries) => api.loadState().catch(e => tries > 1 ? new Promise(r => setTimeout(r, 500)).then(() => readState(tries - 1)) : Promise.reject(e));
    const stateReady = desktop && api.loadState
        ? readState(6)
            .then(s => { state = { positions: s.positions || {}, history: s.history || [], subs: s.subs || {}, folders: (s.folders || []).map(f => ({ ...f, dir: driveRoot(f.dir) })) }; stateLoaded = true; restorePrefs(s.prefs); })
            // stateLoaded stays false: saving now would replace the history that couldn't be read
            .catch(() => fb('<i class="ph-bold ph-warning"></i> İzleme geçmişi okunamadı, bu oturumda kaydedilmeyecek'))
        : Promise.resolve();
    // Settings live in localStorage, which goes with the app; they ride along in the state file so a
    // reinstall (Android keeps a copy in Documents/) gets them back
    const PREF_KEYS = ['echoplay:settings'];
    function restorePrefs(prefs) {
        // Once per install, and only from a copy that has settings (a fresh install's state has none yet)
        if (!prefs || !Object.keys(prefs).length || localStorage.getItem('echoplay:prefsRestored')) return;
        localStorage.setItem('echoplay:prefsRestored', '1');
        // Settings already here are this install's own and newer than the copy: only a reinstall has none
        if (localStorage.getItem('echoplay:settings') !== null) return;
        let changed = false;
        for (const k of PREF_KEYS) {
            if (typeof prefs[k] === 'string' && localStorage.getItem(k) !== prefs[k]) { localStorage.setItem(k, prefs[k]); changed = true; }
        }
        if (changed) location.reload();   // settings are read once at start
    }
    let retrySave, saveFailed = false;
    async function persistState(sync, retry = true) {
        if (!stateLoaded) return;
        if (desktop && api.saveState) {
            const prefs = {};
            for (const k of PREF_KEYS) { const v = localStorage.getItem(k); if (v !== null) prefs[k] = v; }
            clearTimeout(retrySave);
            try {
                if (!await api.saveState({ ...state, prefs }, sync)) throw new Error('state-save');
                saveFailed = false;
            } catch (err) {
                if (!stateLoaded) return;
                if (!saveFailed) fb('<i class="ph-bold ph-warning"></i> İzleme geçmişi kaydedilemedi');
                saveFailed = true;
                if (retry && !sync) retrySave = setTimeout(() => persistState(false, false), 2000);
            }
        }
        else { store.set('echoplay:positions', state.positions); store.set('echoplay:history', state.history); }
    }

    // Splash "reset everything": history, positions, subtitles, settings and caches. Reload starts clean.
    document.getElementById('resetAllBtn').addEventListener('click', async (e) => {
        e.stopPropagation();
        const yes = await askConfirm({
            title: 'Tüm veriler silinsin mi?',
            text: 'Geçmiş, kaldığın yerler, altyazılar ve tüm ayarlar silinir. Videolarına dokunulmaz. Bu geri alınamaz.',
            ok: 'Hepsini sil'
        });
        if (!yes) return;
        await stateReady;
        const wasLoaded = stateLoaded;
        stateLoaded = false;   // the save on unload must not write the old state back
        clearTimeout(retrySave);
        let reset;
        try {
            if (api && api.resetAll) reset = await api.resetAll();
            else if (desktop && api.saveState) reset = await api.saveState({}, true);
            if (reset === false) throw new Error('reset-all');
        } catch (err) {
            stateLoaded = wasLoaded;
            fb('<i class="ph-bold ph-warning"></i> Tüm veriler silinemedi');
            return;
        }
        try { localStorage.clear(); } catch (err) {
            fb('<i class="ph-bold ph-warning"></i> Tüm veriler silinemedi');
            return;
        }
        if (reset === 'pending') alert(I18n.t('Yerel veriler silindi. Yedek, dosya erişimi sağlandığında silinecek.'));
        location.reload();
    });

    function resumeTime(key, duration) {
        const t = state.positions[key];
        return Number.isFinite(t) && t > 15 && Number.isFinite(duration) && t < duration - 30 ? t : 0;
    }
    window.echoHooks.initialPlayback = async (path, meta) => {
        await stateReady;
        const tracks = meta.audioTracks || [];
        const index = tracks.indexOf(MediaName.pickTrack(tracks, settings.audioTrack));
        return { start: resumeTime(path, meta.duration), index: Math.max(0, index) };
    };
    let resumedKey = null;
    // The file the video element holds now. Opening another file changes the path (and title) before the
    // old video stops playing; saving under those would give the old position to the new file.
    let loaded = null;   // { key, path, title, source }
    let lastSave = 0;
    function savePosition(force, sync) {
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
        // The folder remembers its last episode really watched itself: the history (100 entries) forgets it
        const folder = loaded.path && (finished || video.currentTime >= 60) && (state.folders || []).find(f => f.dir === dirOf(loaded.path));
        if (folder) folder.last = { key, done: finished, title: loaded.title, t: video.currentTime };
        state.history = state.history.filter(h => h.key !== key);
        state.history.unshift({ key, path: loaded.path, title: loaded.title, t: video.currentTime, dur: video.duration, done: finished, ts: Date.now() });
        state.history = state.history.slice(0, 100);   // the start screen shows the newest 5; deleting one pulls the next older in
        // The subtitle and its shift, so reopening the file doesn't undo the user's sync
        if (parsedDialogues.length || currentSubFile) {
            state.subs = state.subs || {};
            delete state.subs[key];   // re-insert: keys stay in last-saved order for the cap below
            // file: a subtitle loaded from disk, by its path (a browser upload has only a name: not kept)
            const file = /^([a-z]:)?[\\/]/i.test(currentSubFile) ? currentSubFile : undefined;
            state.subs[key] = { sig: subSignature(), offset: subtitleSyncOffset, scale: subtitleScale, file };
            const keys = Object.keys(state.subs);
            for (const k of keys.slice(0, Math.max(0, keys.length - 200))) delete state.subs[k];
        }
        persistState(sync);
    }
    video.addEventListener('timeupdate', () => savePosition(false));
    video.addEventListener('pause', () => savePosition(true));
    window.addEventListener('beforeunload', () => savePosition(true, true));

    // A file that fails to play directly is reloaded through the ffmpeg stream right after the resume
    // seek, starting at 0 again. Until playback reaches the resume point, seek there on such a reload
    // and don't let the early position overwrite the saved one.
    video.addEventListener('seeked', () => {
        if (resumePending && Math.abs(video.currentTime - resumePending.t) < 5) resumePending = null;
    });
    let resumePending = null;   // { key, t, until }
    const resumeWaiting = (key) => resumePending && resumePending.key === key && Date.now() < resumePending.until
        && video.currentTime < resumePending.t - 5;

    video.addEventListener('loadedmetadata', async () => {
        let key = mediaKey();
        const source = !currentLocalVideoPath && !lastFile ? videoSrc : '';
        if (source) {
            if (loaded?.source !== source) loaded = null;
            if (!globalThis.crypto?.subtle) return;
            // Stream URLs can carry access tokens. Keep only their digest in watch history.
            const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source));
            if (source !== videoSrc || currentLocalVideoPath || lastFile) return;
            key = 'stream:' + Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
        }
        if (key && loaded && key === resumedKey) {   // same file reloaded (fallback stream, audio switch, delay change)
            if (resumeWaiting(key)) video.currentTime = resumePending.t;
            return;
        }
        if (!key) return;
        resumedKey = key;
        loaded = { key, path: currentLocalVideoPath || '', title: currentMeta ? currentMeta.displayTitle : key, source };
        resumePending = null;
        hideEndCard();
        onNewMedia();
        refreshPlaylist();
        await stateReady;
        if (key !== resumedKey) return;
        const t = resumeTime(key, video.duration);
        if (t) {
            resumePending = { key, t, until: Date.now() + 30000 };
            const bar = document.getElementById('progressContainer');
            bar.classList.add('slide');
            setTimeout(() => bar.classList.remove('slide'), 900);
            video.currentTime = t;
            fb(`<i class="ph-bold ph-clock-counter-clockwise"></i> Kaldığın yerden: ${formatTime(t)}`);
        }
        // The audio language picked in an earlier file of the series. After the resume seek: the switch
        // reloads the video at the position it reads, and read before the seek that is the start.
        if (!desktop || !currentLocalVideoPath || key !== resumedKey) return;
        const audio = currentMediaTracks.audioTracks || [];
        const at = MediaName.pickTrack(audio, settings.audioTrack), ai = audio.indexOf(at);
        if (ai > 0 && ai !== activeAudioTrackIndex) switchAudioTrack(at, ai, true);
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
        folderItems.clear();   // folders may have changed since the last time the screen was drawn
        box.innerHTML = '';
        splash.classList.toggle('has-history', hist.length > 0 || folders.length > 0);
        box.classList.toggle('two', folders.length > 0 && hist.length > 0);
        // The 5 most recently played videos, switchable with the arrows or their names under the card
        const recent = hist.slice(0, 5);
        if (recent.length) box.appendChild(resumeDeck(recent, folders));
        const shelf = (title) => {
            const sec = document.createElement('section');
            sec.innerHTML = `<h2 class="history-title">${title}</h2><div class="shelf"></div>`;
            box.appendChild(sec);
            return sec.lastChild;
        };
        if (folders.length) {
            const row = shelf('Klasörler');
            folders.forEach(f => {
                // A button can't hold another: the card and its remove cross sit side by side in a slot
                const slot = document.createElement('div');
                slot.className = 'folder-slot';
                const x = document.createElement('button');
                x.className = 'folder-remove';
                x.title = x.ariaLabel = `${showName(f.dir)} klasörünü kaldır`;
                x.innerHTML = '<i class="ph-bold ph-x" aria-hidden="true"></i>';
                x.onclick = (e) => {
                    e.stopPropagation();
                    askConfirm({
                        title: `${showName(f.dir)} listeden kaldırılsın mı?`,
                        text: 'Klasördeki dosyalar silinmez, yalnızca bu listeden çıkar.',
                        ok: 'Kaldır'
                    }).then((yes) => {
                        if (!yes) return;
                        state.folders = state.folders.filter(o => o.dir !== f.dir);
                        persistState();
                        renderHistory();
                    });
                };
                const reset = document.createElement('button');
                reset.className = 'folder-remove folder-reset';
                reset.title = reset.ariaLabel = `${showName(f.dir)} izleme geçmişini sıfırla`;
                reset.innerHTML = '<i class="ph-bold ph-arrow-counter-clockwise" aria-hidden="true"></i>';
                reset.onclick = async (e) => {
                    e.stopPropagation();
                    if (!await askConfirm({
                        title: reset.title,
                        text: 'Bu klasördeki tüm bölümlerin ilerlemesi ve altyazı tercihleri silinir. Videolar korunur.',
                        ok: 'Sıfırla'
                    })) return;
                    state.history = state.history.filter(h => !h.path || dirOf(h.path) !== f.dir);
                    for (const map of [state.positions, state.subs || {}]) {
                        for (const key of Object.keys(map)) if (dirOf(key) === f.dir) delete map[key];
                    }
                    if (loaded?.path && dirOf(loaded.path) === f.dir) loaded = null;
                    delete f.last;
                    delete f.shownCount;
                    persistState();
                    renderHistory();
                };
                slot.append(folderCard(f), reset, x);
                row.appendChild(slot);
            });
        }
        // No "Son videolar" shelf: the recent videos are already the continue card's dots
    }
    // Resolves true only for the confirm button; Vazgeç, Esc, a tap outside and Android back all cancel
    function askConfirm({ title, text, ok }) {
        return new Promise((resolve) => {
            const d = document.createElement('dialog');
            d.className = 'echo-confirm';
            d.innerHTML = '<h3></h3><p></p><div class="confirm-row">'
                + '<button class="btn btn-secondary btn-sm" value="">Vazgeç</button>'
                + '<button class="btn btn-primary btn-sm" value="ok"></button></div>';
            d.querySelector('h3').textContent = title;
            d.querySelector('p').textContent = text;
            d.querySelector('[value="ok"]').textContent = ok;
            d.addEventListener('click', (e) => {
                const b = e.target.closest('button');
                if (b) d.close(b.value);
                else if (e.target === d) d.close('');   // the backdrop
            });
            d.addEventListener('close', () => { d.remove(); resolve(d.returnValue === 'ok'); });
            document.body.appendChild(d);
            d.showModal();
            d.querySelector('button').focus();
        });
    }
    const dirName = (dir) => dir.replace(/[\\/]$/, '').split(/[\\/]/).pop();
    // A folder as people name it: the series title, not the release name ("Rascal.Does.Not...1080p.BD")
    // A number at the end is part of a folder's name, not an episode ("Mob Psycho 100"): e: -1 keeps it
    const showName = (dir) => {
        const name = dirName(dir), m = MediaName.parse(name);
        return (m.episode ? MediaName.parse(name, { e: -1 }) : m).title || name;
    };
    let resumeIdx = 0;
    function resumeDeck(recent, folders) {
        const deck = document.createElement('section');
        deck.className = 'resume-deck';
        deck.setAttribute('aria-roledescription', 'carousel');
        deck.setAttribute('aria-label', 'Son izlenenler');
        // The card slot is announced when the arrows or names switch the show
        const slot = document.createElement('div');
        slot.className = 'resume-slot';
        slot.setAttribute('aria-live', 'polite');
        deck.appendChild(slot);
        const folderOf = (h) => folders.find(f => f.dir === dirOf(h.path));
        const show = (i) => {
            resumeIdx = (i + recent.length) % recent.length;
            const h = recent[resumeIdx];
            // Only the newest video of a show offers its next episode; an older one is shown as itself
            const newest = recent.findIndex(r => dirOf(r.path) === dirOf(h.path)) === resumeIdx;
            slot.replaceChildren(resumeCard(h, folderOf(h), undefined, !newest));
            deck.querySelectorAll('.resume-dot').forEach((d, j) => d.setAttribute('aria-current', j === resumeIdx));
        };
        if (recent.length > 1) {
            // One dot per video; its name is the dot's label
            // "B11 · Rascal…": the episode first, so two episodes of one show stay apart
            const label = (h) => {
                const m = MediaName.parse(h.path.split(/[\\/]/).pop()), f = folderOf(h);
                const name = f ? showName(f.dir) : m.title || h.title;
                return m.episode ? `B${String(m.episode).padStart(2, '0')} · ${name}` : name;
            };
            const nav = document.createElement('div');
            nav.className = 'resume-nav';
            nav.innerHTML = '<button class="resume-arrow" data-d="-1" aria-label="Önceki"><i class="ph-bold ph-caret-left"></i></button>'
                + recent.map((h, j) => `<button class="resume-dot" data-i="${j}" aria-label="${escapeHtml(label(h))}"></button>`).join('')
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
    // The folder's episodes, listed once per start screen (the carousel re-renders cards)
    const folderItems = new Map();
    const listOnce = (f) => folderItems.get(f.dir) || folderItems.set(f.dir, api.listFolder(f.dir).catch(() => null)).get(f.dir);
    function resumeCard(h, folder, items, older) {
        let m = MediaName.parse(h.path.split(/[\\/]/).pop());
        // Finished the last file of the folder: the season is over, there is no next episode to offer
        const seasonEnd = !!(h.done && items && items.length && items[items.length - 1] === (h.key || h.path));
        const next = h.done && folder && !seasonEnd && !older;   // finished: the folder goes on with the next episode
        // The file the button opens: it can start a new season, or be a 12.5. Until the list is there, the number after this one
        const nextFile = next && items && items[folderEpisode(items)];
        if (nextFile) m = MediaName.parse(nextFile.split(/[\\/]/).pop());
        const ep = m.episode && next && !nextFile ? Math.floor(m.episode) + 1 : m.episode;
        const left = Math.max(1, Math.round((h.dur - h.t) / 60));
        const card = document.createElement('div');
        card.className = 'resume-card';
        card.innerHTML = (ep ? `<div class="resume-code"><b>B${String(ep).padStart(2, '0')}</b><span>${m.season}. sezon</span></div>` : '<div class="resume-code"><b><i class="ph-bold ph-film-slate"></i></b></div>')
            + `<div class="resume-info"><h2>${escapeHtml(folder ? showName(folder.dir) : m.title)}</h2>`
            + `<p>${seasonEnd ? 'Sezon tamamlandı, hepsini izledin' : next ? 'Sıradaki bölüm seni bekliyor' : h.done ? 'İzledin' : `${formatTime(h.t)} izlendi · ${left} dakika kaldı`}</p>`
            + `<div class="splash-actions">`
            + (seasonEnd ? '<button class="btn btn-secondary" data-a="go"><i class="ph-bold ph-arrow-counter-clockwise"></i> Son bölümü yeniden izle</button>'
                : `<button class="btn btn-go" data-a="go"><i class="ph-fill ph-play"></i> ${next ? 'Sıradakini oynat' : h.done ? 'Yeniden izle' : 'Devam et'}</button>`)
            + (!h.done ? '<button class="btn btn-secondary" data-a="restart">Baştan başlat</button>' : '') + '</div></div>'
            + (!h.done ? `<div class="resume-bar"><i style="width:${(100 * h.t / h.dur).toFixed(1)}%"></i></div>` : '');
        // Cross, top right: forget this record; the deck then fills its 5 places with the next older ones
        const rm = document.createElement('button');
        rm.className = 'folder-remove resume-remove';
        rm.title = rm.ariaLabel = 'Bu izleme kaydını sil';
        rm.innerHTML = '<i class="ph-bold ph-x" aria-hidden="true"></i>';
        rm.onclick = (e) => {
            e.stopPropagation();
            delete state.positions[h.key];
            if (state.subs) delete state.subs[h.key];
            state.history = state.history.filter(x => x.key !== h.key);
            if (folder?.last?.key === h.key) delete folder.last;
            if (loaded?.key === h.key) loaded = null;
            persistState();
            renderHistory();
        };
        card.appendChild(rm);
        // A folder's card is drawn again once its episode list is known: was that the season's last episode?
        if (h.done && folder && !items && !older) listOnce(folder).then(list => { if (list && list.length && card.isConnected) card.replaceWith(resumeCard(h, folder, list)); });
        card.onclick = (e) => {
            const a = e.target.closest('[data-a]');
            e.stopPropagation();
            if (!a) return;
            if (a.dataset.a === 'restart') { delete state.positions[h.key]; persistState(); }
            if (a.dataset.a === 'go' && next && !seasonEnd) openFolder(folder);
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
        const where = !last ? 'Henüz başlanmadı' : last.done ? `${escapeHtml(last.title)} izlendi` : `${escapeHtml(last.title)} · ${formatTime(last.t)}`;
        b.innerHTML = `<span class="name">${escapeHtml(showName(f.dir))}</span><small>${where}</small>`;
        b.onclick = (e) => { e.stopPropagation(); openFolder(f); };
        listOnce(f).then(items => {
            if (!items || items.length < 2) return;
            const n = items.length, w = watchedCount(items);
            // Only the number that changed moves
            const roll = f.shownCount !== undefined && f.shownCount !== w ? ' class="roll"' : '';
            b.insertAdjacentHTML('beforeend', ticksHtml(items) + (w >= n ? '<span class="season-done">Sezon tamamlandı</span>'
                : `<span class="count"><b${roll}>${w}</b>/${n} izlendi</span>`));
            if (f.shownCount !== w) { f.shownCount = w; persistState(); }
        });
        return b;
    }
    // One tick per episode: watched in velvet, the next one in amber (a plain bar past 60)
    function ticksHtml(items) {
        const n = items.length, w = watchedCount(items);
        return n > 60
            ? `<div class="ticks bar" aria-hidden="true"><i style="width:${(100 * w / n).toFixed(1)}%"></i></div>`
            : `<div class="ticks" aria-hidden="true">${items.map((_, i) => `<i class="${i < w ? 'w' : i === w ? 'c' : ''}"></i>`).join('')}</div>`;
    }
    stateReady.then(renderHistory);
    window.addEventListener('echo:home', renderHistory);   // Android back button returned to the start screen

    // ------------------------------------------------------------------ Folder as a playlist
    // Desktop: the next file comes from the folder on disk (same name order as below).
    // Web: no paths, so the chosen folder's files are kept here.
    const { VIDEO_EXT, byName } = MediaName;
    let playlist = [];
    // A file the user opens is a new start even if it is the one already playing: resume from its saved place
    // (the same-file check in loadedmetadata is for reloads like the ffmpeg fallback or an audio switch)
    window.echoHooks.onLoadUserVideo = (file) => {
        onUserFile();
        if (!playlist.includes(file)) playlist = [];
        lastFile = file;
        resumedKey = null;
    };
    const folderInput = document.getElementById('folderInput');
    for (const id of ['openFolderBtn', 'splashFolderBtn']) {
        const b = document.getElementById(id);
        if (b) b.addEventListener('click', async (e) => {
            e.stopPropagation();
            if (!api || !api.pickFolder) { folderInput.click(); return; }
            // Android: a real folder path ('' = cancelled, null = no file access: the web picker)
            const dir = await api.pickFolder();
            if (dir) openFolder({ dir });
            else if (dir === null) folderInput.click();
        });
    }
    function playFolder(all) {
        const files = all.filter(f => VIDEO_EXT.test(f.name))
            .sort((a, b) => byName(a.name, b.name));
        if (!files.length) { fb('<i class="ph-bold ph-warning"></i> Klasörde video yok'); return; }
        playlist = files;
        const keys = files.map(fileKey);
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
    // "D:" alone means the folder D: was last in, not its root
    const driveRoot = (dir) => (/^[a-z]:$/i.test(dir) ? dir + '\\' : dir);
    const dirOf = (p) => driveRoot(p.replace(/[\\/][^\\/]*$/, ''));
    function rememberFolder(episodePath) {
        const dir = dirOf(episodePath);
        const old = (state.folders || []).find(f => f.dir === dir);
        state.folders = (state.folders || []).filter(f => f.dir !== dir);
        state.folders.unshift({ ...old, dir, ts: Date.now() });
        state.folders = state.folders.slice(0, 6);
        persistState();
    }
    async function openFolder(f) {
        const items = await api.listFolder(f.dir).catch(() => []);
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

    return {
        fileKey, mediaKey, persistState, savePosition, adjacentItem,
        // Replaced as videos and folders open: read them through here each time
        get state() { return state; },
        get loaded() { return loaded; },
        get playlist() { return playlist; },
        get lastFile() { return lastFile; }
    };
}
