    const video = document.getElementById('myPlayer');
    const playPauseBtn = document.getElementById('playPauseBtn');
    const bigPlayBtn = document.getElementById('bigPlayBtn');
    const progressBar = document.getElementById('progressBar');
    const progressContainer = document.getElementById('progressContainer');
    const timeDisplay = document.getElementById('timeDisplay');
    const muteBtn = document.getElementById('muteBtn');
    const fullScreenBtn = document.getElementById('fullScreenBtn');
    const videoWrapper = document.getElementById('videoWrapper');
    const controlsContainer = document.getElementById('controlsContainer');
    const rewindBtn = document.getElementById('rewindBtn');
    const forwardBtn = document.getElementById('forwardBtn');
    
    const volumeContainer = document.getElementById('volumeContainer');
    const volumeSlider = document.getElementById('volumeSlider');
    const volumeText = document.getElementById('volumeText');

    // =========================================================================
    // 1. Title and episode parsing from the file name
    // =========================================================================
    // Desteklenen formatlar (+25 test):
    // [TempestFansub]Dr.Stone 7. Bölüm 1080p.mp4   -> Dr Stone S01B07
    // [SubsPlease] Dr. Stone - 07 (1080p).mkv       -> Dr Stone S01B07
    // Naruto Shippuden S02E05.mp4                   -> Naruto Shippuden S02B05
    // One.Piece.E1089.1080p.WEB-DL.mkv              -> One Piece S01B1089
    // Attack on Titan - S04E28 - The Dawn of...     -> Attack on Titan S04B28
    // Code_Geass_R2_-_05.mp4                        -> Code Geass S02B05
    // Jujutsu Kaisen 2. Sezon 5. Bölüm.mp4         -> Jujutsu Kaisen S02B05
    // Vinland Saga Season 2 Episode 13.mp4          -> Vinland Saga S02B13
    // Dr. Stone 3rd Season - 07.mp4                 -> Dr Stone S03B07
    // One_Punch_Man_2.Sezon_12.Bölüm_720p.mp4      -> One Punch Man S02B12
    // bleach_366.mp4                                -> bleach S01B366
    // Parsing lives in js/metadata.js (tested in test/metadata.test.js)
    // Names the user corrected with the manual search ("Doktor Taş" -> "Dr Stone"), keyed by the
    // name guessed from the file, so subtitles and skip times find the right show next time too
    const titleAliases = {
        key: (t) => String(t || '').toLocaleLowerCase('tr').replace(/\s+/g, ' ').trim(),
        all() { try { return JSON.parse(localStorage.getItem('echoplay:titleAliases')) || {}; } catch (e) { return {}; } },
        set(from, to) {
            const a = this.all();
            if (this.key(from) === this.key(to)) delete a[this.key(from)]; else a[this.key(from)] = to;
            try { localStorage.setItem('echoplay:titleAliases', JSON.stringify(a)); } catch (e) {}
        }
    };
    function detectVideoMetadata(src) {
        const m = MediaName.parse(src, Object.fromEntries(new URLSearchParams(window.location.search)), window.location.href);
        m.fileTitle = m.title;
        m.title = titleAliases.all()[titleAliases.key(m.title)] || m.title;
        return m;
    }

    // =========================================================================
    // 2. Video source and quality
    // =========================================================================
    const urlParams = new URLSearchParams(window.location.search);
    let videoSrc = urlParams.get('video') || urlParams.get('src') || ''; 
    // The browser extension passes the page title, which names the show better than a CDN URL
    const pageTitle = urlParams.get('tabTitle') || '';
    let currentMeta = videoSrc ? detectVideoMetadata(pageTitle || videoSrc) : { displayTitle: "Video Bekleniyor...", title: "", season: null, episode: null, imdb: null };

    if (videoSrc) {
        document.getElementById('splashScreen').style.display = 'none';
        document.getElementById('bigPlayBtn').style.display = 'flex';
    }

    // Embed-only hosts can't be played as a raw stream: YouTube opens on its own site, others in an iframe
    // The extension sends streamType=iframe for pages whose video is a blob (MSE) stream
    let parsedVideoUrl = null;
    try { if (videoSrc) parsedVideoUrl = new URL(videoSrc); } catch {}
    const isHttpUrl = !!(parsedVideoUrl && (parsedVideoUrl.protocol === 'http:' || parsedVideoUrl.protocol === 'https:'));
    const embedHost = isHttpUrl ? parsedVideoUrl.hostname : '';
    const isYouTubeHost = /(^|\.)(youtube\.com|youtu\.be)$/i.test(embedHost);
    const isEmbedHost = isYouTubeHost || /(^|\.)(dood[^.]*|filemoon\.[^.]*|vimeo\.com)$/i.test(embedHost);
    const isIframeEmbed = urlParams.get('type') === 'iframe' || urlParams.get('streamType') === 'iframe' || isEmbedHost;
    if (isIframeEmbed) {
        if (isHttpUrl && isYouTubeHost) {
            const watchUrl = videoSrc.includes('/embed/') ? videoSrc.split('?')[0].replace('/embed/', '/watch?v=') : videoSrc;
            window.location.replace(watchUrl);
        } else if (isHttpUrl) {
            const iframe = document.createElement('iframe');
            iframe.src = videoSrc;
            iframe.style.cssText = 'width:100%;height:100%;border:none;';
            iframe.setAttribute('allowfullscreen', 'true');
            iframe.setAttribute('allow', 'autoplay; encrypted-media; picture-in-picture; fullscreen');
            video.parentNode.replaceChild(iframe, video);
            document.getElementById('controlsContainer').style.display = 'none';
            document.getElementById('bigPlayBtn').style.display = 'none';
        }
        videoSrc = '';
    }

    // Üst Bar Başlığını Güncelle
    document.getElementById('videoTitle').textContent = currentMeta.displayTitle;

    // Kesintisiz Kalite Değiştirme
    function updateQualityMenu(btnElement) {
        const btns = document.getElementById('qualityList').querySelectorAll('.menu-btn');
        btns.forEach(b => b.classList.remove('active'));
        if (btnElement) btnElement.classList.add('active');
        closeAllMenus();
    }

    // Video Yükleme (MP4 / HLS): same loader as local files and the extension
    if (videoSrc) {
        let isHls = urlParams.get('streamType') === 'hls';
        try { isHls = isHls || new URL(videoSrc).pathname.toLowerCase().endsWith('.m3u8'); }
        catch (e) { isHls = isHls || videoSrc.toLowerCase().includes('.m3u8'); }
        MediaStreamAdapter.load(video, videoSrc, '', {
            isHls,
            onFeedback: (html) => showFeedback(html, window.innerWidth / 2),
            onManifestParsed: (levels) => onHlsManifest(null, { levels }),
            onAudioTracks: onHlsAudioTracks
        });
    }

    // A master with separate audio (dub / original): offer the choice, and start on the language picked before
    function onHlsAudioTracks(tracks, hls) {
        if (window.hlsInstance !== hls) return;
        const audio = tracks.map((t, i) => ({ title: t.name || '', language: t.lang || '', isSupported: true, audioIndex: i, hls: true }));
        updateTrackMenus({ audioTracks: audio, subtitleTracks: [] }, currentLocalVideoPath);
        // hls.js starts on the playlist's DEFAULT rendition (often the dub)
        activeAudioTrackIndex = Math.max(0, hls.audioTrack);
        document.querySelectorAll('#audioTracksList .menu-btn').forEach((b, i) => b.classList.toggle('active', i === activeAudioTrackIndex));
        const pref = window.preferredAudioTrack && preferredAudioTrack(audio);
        if (pref) switchAudioTrack(pref, audio.indexOf(pref), true);
    }

    // =========================================================================
    // 3. Subtitles: search, download and parsing
    // =========================================================================
    let parsedDialogues = [];
    let currentSubUrl = '';   // the search candidate the user picked, '' for any other subtitle
    let currentSubFile = '';  // a subtitle file the user loaded from disk (its path on desktop), '' for any other
    const syncRemoveBtn = () => { document.getElementById('removeSubBtn').hidden = !currentSubFile; };

    // Which subtitle is loaded, independent of its shift: to tell whether a saved shift applies to it
    function subSignature() { return parsedDialogues.length ? parsedDialogues.length + '|' + parsedDialogues[0].text : ''; }

    // Reopening a file: the search candidate picked for it last time (true if it loaded)...
    async function loadSavedCandidate(url) {
        const src = videoSrc;
        const r = await window.electronAPI.downloadSubtitleCandidate(url, currentLocalVideoPath, syncAudio()).catch(() => null);
        if (!r || src !== videoSrc) return false;
        applySubtitle(r.vtt, 'Kayıtlı altyazı');
        currentSubtitleMode = 'auto';
        currentSubUrl = url;
        return true;
    }
    // ...and the shift set on it (G/H, smart sync), if the same subtitle is loaded again
    function applySavedShift(saved) {
        if (subSignature() !== saved.sig) return;
        const d = saved.offset - subtitleSyncOffset;
        if (Math.abs(d) >= 0.05) adjustSubtitleSync(d);
    }
    let currentSubtitleMode = 'off'; // Başlangıçta kapalı (kullanıcı isterse açar)

    let subtitleSyncOffset = 0;

    function adjustSubtitleSync(deltaSeconds) {
        if (!parsedDialogues || parsedDialogues.length === 0) return;
        subtitleSyncOffset += deltaSeconds;
        SubtitleEngine.adjustSync(parsedDialogues, deltaSeconds);
        applySubtitle(null, 'Senkronlu Altyazı', true);
        const sign = subtitleSyncOffset > 0 ? '+' : '';
        showFeedback(`<i class="ph-bold ph-clock"></i> Senkron: ${sign}${subtitleSyncOffset.toFixed(1)}s`, window.innerWidth / 2);
    }

    // Lifecycle hooks registered by features.js (replaces global function monkey-patching)
    window.echoHooks = {};

    // A new video starts without the last one's subtitle (features.js also stops the ASS renderer here)
    function resetSubtitles() {
        window.echoHooks.onResetSubtitles && window.echoHooks.onResetSubtitles();
        parsedDialogues = [];
        subtitleSyncOffset = 0;
        currentSubUrl = '';
        currentSubFile = '';
        syncRemoveBtn();
        for (const t of video.textTracks) t.mode = 'disabled';
        // Remove, not just hide: a <track default> is switched back on when the next video loads
        const track = document.getElementById('subtitleTrack');
        if (track) track.remove();
        renderSubtitleCandidates([]);
    }

    function applySubtitle(vttText, label = "Türkçe", isSyncAdjustment = false) {
        if (window.echoHooks.onApplySubtitle && window.echoHooks.onApplySubtitle(isSyncAdjustment)) return;
        if (!isSyncAdjustment) {
            parsedDialogues = SubtitleEngine.parseVttCues(vttText);
            subtitleSyncOffset = 0;
            currentSubUrl = '';
            currentSubFile = '';
            syncRemoveBtn();
        }
        // A shift (G/H, smart sync) re-applies the cues: a subtitle turned off ("Kapalı") stays off
        SubtitleEngine.applyToVideo(parsedDialogues, video, label, !(isSyncAdjustment && currentSubtitleMode === 'off'));
    }

    // Oynatıcı Başladığında Otomatik Altyazı Sorgula (Arka Planda Otonom Çeker)
    // A manual search that found a fitting subtitle names the show right: use that name for this file's series from now on
    function rememberTitle(customMeta) {
        if (!customMeta || !currentMeta.fileTitle) return;
        titleAliases.set(currentMeta.fileTitle, customMeta.title);
        currentMeta.title = customMeta.title;
    }

    // opts.auto: started on open, not by the user; then a subtitle the user loaded meanwhile wins
    async function autoFetchSubtitles(customMeta = null, opts = {}) {
        try {
            // customMeta varsa (manuel aramadan geliyorsa) onu kullan, yoksa otomatik çıkarılanı (currentMeta) kullan.
            const meta = customMeta || currentMeta;
            const src = videoSrc;
            const lang = window.ensureSubLang ? await window.ensureSubLang() : 'tr';
            if (src !== videoSrc) return;

            showFeedback(`<i class="ph-bold ph-spinner-gap"></i> Altyazı aranıyor...`, window.innerWidth / 2);
            
            // Desktop: multi-source search in the main process (OpenSubtitles V3 + TürkçeAltyazı + Addic7ed, plus Wyzie/SubSource/SubDL when their key ships; ranked by hash/release/audio)
            if (window.electronAPI && typeof window.electronAPI.findSubtitles === 'function') {
                const plainMeta = { title: meta.title, season: meta.season, episode: meta.episode, imdb: meta.imdb, lang };
                const args = [currentLocalVideoPath || '', plainMeta, !!customMeta];
                const label = (b) => `${b.source} (${b.lang.toUpperCase()})`;
                // The speech analysis takes a while (a phone: half a minute): the top-ranked subtitle shows at
                // once, unshifted; when the audio check is done it is shifted, swapped for a better fit or taken off
                let result = null, quick = null;
                if (args[0]) {
                    const q = await window.electronAPI.findSubtitles(...args, true);
                    if (src !== videoSrc) return;   // another video was opened meanwhile
                    if (opts.auto && parsedDialogues.length) return;
                    if (q.best && !q.cached) {
                        applySubtitle(q.best.vtt, label(q.best));
                        quick = { cues: parsedDialogues, url: q.best.url };
                        renderSubtitleCandidates(q.candidates || []);
                        showFeedback(`<i class="ph-bold ph-subtitles"></i> ${escapeHtml(q.best.source)} ${q.best.lang.toUpperCase()} (${parsedDialogues.length} diyalog) · sese göre senkronlanıyor…`, window.innerWidth / 2);
                    } else result = q;   // from the cache (already checked) or nothing found
                }
                if (!result) result = await window.electronAPI.findSubtitles(...args);
                if (src !== videoSrc) return;
                // A subtitle loaded meanwhile (by hand, or the shown one replaced) stays
                if (quick ? parsedDialogues !== quick.cues : (opts.auto && parsedDialogues.length)) return;
                const takeOff = () => { if (quick) applySubtitle('WEBVTT\n\n', ''); };
                renderSubtitleCandidates(result.candidates || []);
                if (!result.best) {
                    takeOff();
                    showFeedback(`<div style="font-size:16px; line-height:1.4;"><i class="ph-bold ph-warning" style="color:#c9bcab;"></i><br>${escapeHtml(result.reason || 'Altyazı bulunamadı')}<br><span style="font-size:12px; opacity:0.8;">(Menüden orijinal adıyla aramayı deneyin)</span></div>`, window.innerWidth / 2);
                    if (result.errors && result.errors.length) console.warn('[AutoSub]', result.errors);
                    return;
                }
                // A title can resolve to another show ("Doktor Taş" -> Doctor Who). A subtitle of another
                // video fits no shift of the audio (margin < 0.02; right ones measured >= 0.04): don't apply it.
                const a = result.best.audio;
                if (a && a.margin < 0.02 && !result.best.hashMatch) {
                    takeOff();
                    showFeedback(`<div style="font-size:16px; line-height:1.4;"><i class="ph-bold ph-warning" style="color:#c9bcab;"></i><br>Bulunan altyazı bu videonun sesine uymuyor<br><span style="font-size:12px; opacity:0.8;">${escapeHtml(result.best.release || '')}<br>(Menüden orijinal adıyla aramayı deneyin)</span></div>`, window.innerWidth / 2);
                    return;
                }
                if (!quick || quick.url !== result.best.url) applySubtitle(result.best.vtt, label(result.best));   // the shown one stays: no flicker
                rememberTitle(customMeta);
                const shift = applyMeasuredShift(a);
                const fit = a ? ` · Sese uyum %${Math.round((shift ? a.score : a.atZero) * 100)}` : '';
                showFeedback(`<i class="ph-bold ph-subtitles"></i> ${escapeHtml(result.best.source)} ${result.best.lang.toUpperCase()} (${parsedDialogues.length} diyalog)${fit}${shift ? ` · ${shift > 0 ? '+' : ''}${shift.toFixed(1)}s senkronlandı` : ''}${result.cached ? ' · önbellek' : ''}`, window.innerWidth / 2);
                return true;   // applied: the caller's fallback (an embedded English track) is not needed
            }

            // YouTube (extension): the video's own captions. A search by the page title finds some film instead.
            const ytSub = urlParams.get('ytSub');
            if (ytSub && !customMeta) {
                const json = await (await fetch(ytSub)).json();
                if (src !== videoSrc) return;
                if (opts.auto && parsedDialogues.length) return;
                applySubtitle(SubtitleEngine.youtubeJson3ToVtt(json), urlParams.get('ytSubLabel') || 'YouTube');
                showFeedback(`<i class="ph-bold ph-subtitles"></i> YouTube altyazısı: ${escapeHtml(urlParams.get('ytSubLabel') || '')} (${parsedDialogues.length} diyalog)`, window.innerWidth / 2);
                return;
            }

            // Web: browser-side search. Cinemeta and OpenSubtitles V3 both allow CORS.
            // shortcut: single source, no hash/audio ranking; desktop path above does the full job.
            const isEpisode = meta.episode > 0;
            let imdb = meta.imdb;
            let type = isEpisode ? 'series' : 'movie';
            if (!imdb) {
                for (const t of (isEpisode ? ['series', 'movie'] : ['movie', 'series'])) {
                    const res = await fetch(`https://v3-cinemeta.strem.io/catalog/${t}/top/search=${encodeURIComponent(meta.title)}.json`);
                    const hit = res.ok ? ((await res.json()).metas || [])[0] : null;
                    if (hit) { imdb = hit.imdb_id || hit.id; type = t; break; }
                }
            }
            const subs = imdb ? await fetch(`https://opensubtitles-v3.strem.io/subtitles/${type}/${type === 'series' ? `${imdb}:${meta.season || 1}:${meta.episode || 1}` : imdb}.json`)
                .then(r => r.ok ? r.json() : { subtitles: [] }).then(d => d.subtitles || []) : [];
            const want = SubtitleEngine.SUB_LANGS.find(l => l[0] === lang) || SubtitleEngine.SUB_LANGS[0];
            const pick = subs.find(s => want[3].includes(s.lang)) || subs.find(s => s.lang === 'eng');
            if (!pick) {
                const reason = imdb ? 'Bu bölüm için altyazı yok' : `"${meta.title}" bulunamadı`;
                showFeedback(`<div style="font-size:16px; line-height:1.4;"><i class="ph-bold ph-warning" style="color:#c9bcab;"></i><br>${escapeHtml(reason)}<br><span style="font-size:12px; opacity:0.8;">(Menüden orijinal adıyla aramayı deneyin)</span></div>`, window.innerWidth / 2);
                return;
            }
            const text = await (await fetch(pick.url)).text();
            if (src !== videoSrc) return;
            applySubtitle(text.startsWith('WEBVTT') ? text : SubtitleEngine.srtToVtt(text), pick.lang === 'eng' ? 'İngilizce' : want[1]);
            rememberTitle(customMeta);
            showFeedback(`<i class="ph-bold ph-subtitles"></i> Altyazı İndirildi (${parsedDialogues.length} diyalog)`, window.innerWidth / 2);
        } catch (e) {
            console.log("Otonom altyazı çekme bilgisi:", e);
            showFeedback(`<i class="ph-bold ph-warning"></i> Altyazı indirilemedi. İnternet bağlantını kontrol edip menüden yeniden ara.`, window.innerWidth / 2);
        }
    }
    // autoFetchSubtitles() artık sayfa yüklendiğinde değil, menüden seçilince tetiklenecek.
    // Except a YouTube video's own captions: they are known to fit, so load them on open
    if (urlParams.get('ytSub')) autoFetchSubtitles(null, { auto: true });

    function escapeHtml(s) {
        return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    // How a downloaded subtitle fits the audio (measured by the search): sure, unsure, or not this video
    const sureFit = (a) => !!a && (a.margin >= 0.05 || a.agree === true);
    const noFit = (a) => !!a && a.margin < 0.02;

    // The search already measured the shift against the audio: apply it when it is certain
    function applyMeasuredShift(a) {
        const shift = sureFit(a) && Math.abs(a.offset) >= 0.5 && a.scale === 1 ? a.offset + (window.echoAudioDelay || 0) : 0;
        if (shift) {
            SubtitleEngine.adjustSync(parsedDialogues, shift);
            subtitleSyncOffset = shift;
            applySubtitle(null, 'Senkronlu Altyazı', true);
        }
        return shift;
    }

    function renderSubtitleCandidates(cands) {
        const list = document.getElementById('subtitleCandidatesList');
        if (!list) return;
        list.innerHTML = '';
        // Ones that don't fit this video's audio (another season or episode, mislabelled) go last
        [...cands].sort((x, y) => noFit(x.audio) - noFit(y.audio)).forEach((c) => {
            const btn = document.createElement('button');
            btn.className = 'menu-btn';
            btn.title = c.release + (noFit(c.audio) ? ': bu bölümün sesine uymuyor' : sureFit(c.audio) ? ': sese uyuyor' : '');
            const tag = (c.hashMatch ? ' ✓dosya' : '') + (sureFit(c.audio) ? ' ✓ses' : noFit(c.audio) ? ' ✗ses' : '');
            btn.innerHTML = `<i class="ph-bold ph-download-simple"></i> ${escapeHtml(c.source)} ${c.lang.toUpperCase()}${tag} · ${escapeHtml((c.release || '').slice(0, 28))}`;
            btn.onclick = async (e) => {
                e.stopPropagation();
                // The one on screen: clicking it again turns it off
                if (btn.classList.contains('active')) { setSubtitleMode('off', document.getElementById('subOffBtn')); return; }
                showFeedback('<i class="ph-bold ph-spinner-gap"></i> Altyazı indiriliyor...', window.innerWidth / 2);
                try {
                    const src = videoSrc;
                    const r = await window.electronAPI.downloadSubtitleCandidate(c.url, syncSource(), syncAudio());
                    if (src !== videoSrc) return;
                    applySubtitle(r.vtt, `${c.source} (${c.lang.toUpperCase()})`);
                    currentSubUrl = c.url;
                    currentSubtitleMode = 'auto';
                    list.querySelectorAll('.menu-btn').forEach(b => b.classList.remove('active'));
                    // "Kapalı" and the file's own tracks are not what is on screen any more
                    document.querySelectorAll('#subtitleTracksList .menu-btn').forEach(b => b.classList.remove('active'));
                    btn.classList.add('active');
                    if (noFit(r.audio)) {
                        showFeedback('<i class="ph-bold ph-warning"></i> Bu altyazı bu bölümün sesine uymuyor (başka sezon ya da bölüm olabilir)', window.innerWidth / 2);
                        return;
                    }
                    const shift = applyMeasuredShift(r.audio);
                    const fit = r.audio ? ` · Sese uyum %${Math.round((shift ? r.audio.score : r.audio.atZero) * 100)}` : '';
                    showFeedback(`<i class="ph-bold ph-subtitles"></i> ${escapeHtml(c.source)} (${parsedDialogues.length} diyalog)${fit}${shift ? ` · ${shift > 0 ? '+' : ''}${shift.toFixed(1)}s senkronlandı` : ''}`, window.innerWidth / 2);
                } catch (err) {
                    showFeedback(`<i class="ph-bold ph-warning"></i> Altyazı indirilemedi. Bağlantını kontrol edip yeniden dene.`, window.innerWidth / 2);
                }
            };
            list.appendChild(btn);
        });
    }

    function setSubtitleMode(mode, btnElement) {
        window.echoHooks.onSubtitleMode && window.echoHooks.onSubtitleMode(mode);
        currentSubtitleMode = mode;
        document.getElementById('subtitleTracksList').querySelectorAll('.menu-btn').forEach(b => b.classList.remove('active'));
        if (mode === 'off') document.querySelectorAll('#subtitleCandidatesList .menu-btn').forEach(b => b.classList.remove('active'));
        if (btnElement) btnElement.classList.add('active');
        closeAllMenus();

        if (mode === 'off') {
            if (video.textTracks && video.textTracks.length > 0) {
                for (let i = 0; i < video.textTracks.length; i++) video.textTracks[i].mode = 'hidden';
            }
            showFeedback('<i class="ph-bold ph-eye-slash"></i> Altyazı gizlendi', window.innerWidth / 2);
        } else if (mode === 'auto') {
            if (video.textTracks && video.textTracks.length > 0) {
                // Diğer tüm dahili (.mkv) altyazıları gizle
                for (let i = 0; i < video.textTracks.length; i++) {
                    video.textTracks[i].mode = 'hidden';
                }
                // Sadece bizim eklediğimizi göster
                const customTrack = document.getElementById('subtitleTrack');
                if (customTrack && customTrack.track) customTrack.track.mode = 'showing';
            }
            // Always search: a loaded embedded track (e.g. a foreign-language one) must not stop it.
            // Repeats are cheap: desktop results are cached per file.
            autoFetchSubtitles();
        }
    }

    // Manuel Orijinal İsimle Arama
    const manualSubSearchBtn = document.getElementById('manualSubSearchBtn');
    const manualSubSearchInput = document.getElementById('manualSubSearchInput');
    
    manualSubSearchInput.addEventListener('keypress', (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            manualSubSearchBtn.click();
        }
    });

    manualSubSearchBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const query = manualSubSearchInput.value.trim();
        if (!query) {
            showFeedback('<i class="ph-bold ph-warning"></i> Lütfen anime adını yazın', window.innerWidth / 2);
            return;
        }
        
        // Mevcut meta üzerinden sadece başlığı eziyoruz, böylece sezon ve bölüm numaraları korunur.
        const customMeta = {...currentMeta, title: query};
        autoFetchSubtitles(customMeta);
        closeAllMenus();
    });

    // Kullanıcının Kendi Dosyasını Yüklemesi
    const uploadSubBtn = document.getElementById('uploadSubBtn');
    const subFileInput = document.getElementById('subFileInput');
    uploadSubBtn.addEventListener('click', (e) => { e.stopPropagation(); subFileInput.click(); });
    // A subtitle file from disk. source: its path on desktop (remembered for the video), else its name
    function loadSubtitleFile(buffer, name, source, quiet) {
        // Same decoder for every subtitle: UTF-16 BOM, UTF-8, else Windows-1254
        let content = SubtitleEngine.decodeBuffer(buffer);
        if (/\.(ass|ssa)$/i.test(name) && window.EchoAss) {
            EchoAss.load(content, name);
        } else {
            if (name.toLowerCase().endsWith('.srt')) {
                content = content.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
                content = "WEBVTT\n\n" + content;
            }
            currentSubtitleMode = 'auto';
            applySubtitle(content, 'Özel Altyazı');
        }
        currentSubFile = source || name;
        syncRemoveBtn();
        document.getElementById('subtitleTracksList').querySelectorAll('.menu-btn').forEach(b => b.classList.remove('active'));
        uploadSubBtn.classList.add('active');
        if (quiet) return;
        closeAllMenus();
        showFeedback(`<i class="ph-bold ph-upload-simple"></i> Altyazı yüklendi${parsedDialogues.length ? ` (${parsedDialogues.length} diyalog)` : ''}`, window.innerWidth / 2);
    }
    subFileInput.addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (!file) return;
        const path = window.electronAPI && typeof window.electronAPI.getPathForFile === 'function' ? window.electronAPI.getPathForFile(file) : '';
        const reader = new FileReader();
        reader.onload = (evt) => loadSubtitleFile(evt.target.result, file.name, path);
        reader.readAsArrayBuffer(file);
        subFileInput.value = '';   // the same file again must fire change
    });
    // Reopening a video: the subtitle file loaded for it last time, read again from disk (true if it loaded)
    async function loadSavedSubtitleFile(filePath) {
        const src = videoSrc;
        const buf = await window.electronAPI.readSubtitleFile(filePath).catch(() => null);
        if (!buf || src !== videoSrc) return false;
        loadSubtitleFile(buf, filePath.split(/[\\/]/).pop(), filePath, true);
        return true;
    }
    window.loadSavedSubtitleFile = loadSavedSubtitleFile;
    // Kaldır: the uploaded subtitle goes away, and the video forgets it
    document.getElementById('removeSubBtn').addEventListener('click', (e) => {
        e.stopPropagation();
        window.echoHooks.onResetSubtitles && window.echoHooks.onResetSubtitles();
        parsedDialogues = [];
        subtitleSyncOffset = 0;
        currentSubFile = '';
        for (const t of video.textTracks) t.mode = 'disabled';
        const track = document.getElementById('subtitleTrack');
        if (track) track.remove();
        currentSubtitleMode = 'off';
        document.querySelectorAll('#subtitleTracksList .menu-btn').forEach(b => b.classList.toggle('active', b.dataset.subMode === 'off'));
        uploadSubBtn.classList.remove('active');
        if (window.forgetSavedSubtitle) forgetSavedSubtitle();
        syncRemoveBtn();
        showFeedback('<i class="ph-bold ph-x"></i> Altyazı kaldırıldı', window.innerWidth / 2);
    });

    // =========================================================================
    // Audio tracks and embedded subtitles
    // =========================================================================
    let currentLocalVideoPath = '';
    // A stream from the browser extension: the main process lets ffmpeg read it for subtitle sync
    let externalStream = '';
    const syncSource = () => currentLocalVideoPath || (externalStream && videoSrc === externalStream ? externalStream : '');
    // The audio track the user hears (a:N of the file or stream): sync analyses that one, not always the first
    const syncAudio = () => { const t = (currentMediaTracks.audioTracks || [])[activeAudioTrackIndex]; return t ? t.audioIndex : 0; };
    let currentMediaTracks = { audioTracks: [], subtitleTracks: [] };
    let activeAudioTrackIndex = 0;

    const quickSyncTrackBtn = document.getElementById('quickSyncTrackBtn');
    if (quickSyncTrackBtn) {
        quickSyncTrackBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (!parsedDialogues || parsedDialogues.length === 0) {
                showFeedback('<i class="ph-bold ph-warning"></i> Önce bir altyazı seçin', window.innerWidth / 2);
                return;
            }
            fastForwardSync();
        });
    }

    function updateTrackMenus(meta, filePath) {
        currentLocalVideoPath = filePath || '';
        currentMediaTracks = meta || { audioTracks: [], subtitleTracks: [] };
        activeAudioTrackIndex = 0;

        const audioList = document.getElementById('audioTracksList');
        const subList = document.getElementById('subtitleTracksList');

        if (!audioList || !subList) return;

        setAudioBadge(meta && meta.audioTracks && meta.audioTracks[0]);

        // Ses Parçalarını Doldur: with one track there is nothing to pick, so the column is hidden
        const audioTracks = (meta && meta.audioTracks) || [];
        audioList.innerHTML = '';
        audioList.closest('.panel-col').hidden = audioTracks.length < 2;
        audioTracks.forEach((track, idx) => {
            const btn = document.createElement('button');
            btn.className = `menu-btn ${idx === activeAudioTrackIndex ? 'active' : ''}`;
            const title = track.title || ('Ses ' + (idx + 1));
            const lang = track.language && track.language !== 'und' ? track.language.toUpperCase() : '';
            const label = lang && !title.toUpperCase().includes(lang) ? `${title} (${lang})` : title;
            const tag = track.isSupported ? '' : ' <span style="font-size:11px; color:var(--text-3);">(canlı)</span>';
            btn.innerHTML = `<i class="ph-bold ph-speaker-high"></i> ${escapeHtml(label)}${tag}`;
            btn.onclick = (e) => {
                e.stopPropagation();
                switchAudioTrack(track, idx);
                if (window.rememberTrack) rememberTrack('audio', track);
            };
            audioList.appendChild(btn);
        });

        // Gömülü Altyazı Parçalarını Doldur
        subList.innerHTML = `
            <button class="menu-btn ${currentSubtitleMode === 'off' ? 'active' : ''}" id="subOffBtn" data-sub-mode="off">
                <i class="ph-bold ph-eye-slash"></i> Kapalı
            </button>
            <button class="menu-btn ${currentSubtitleMode === 'auto' ? 'active' : ''}" id="subAutoBtn" data-sub-mode="auto">
                <i class="ph-bold ph-magnifying-glass"></i> Otomatik ara
            </button>
        `;

        if (meta && meta.subtitleTracks && meta.subtitleTracks.length > 0) {
            meta.subtitleTracks.forEach((sub) => {
                const subBtn = document.createElement('button');
                subBtn.className = 'menu-btn';
                subBtn.dataset.subIndex = sub.subtitleIndex;
                subBtn.innerHTML = `<i class="ph-bold ph-subtitles"></i> ${escapeHtml(sub.title || 'Gömülü Altyazı')}`;
                subBtn.onclick = (e) => {
                    e.stopPropagation();
                    selectEmbeddedSubtitle(sub, subBtn);
                    if (window.rememberTrack) rememberTrack('subtitle', sub);
                };
                subList.appendChild(subBtn);
            });
        }
    }

    // quiet: the language the user picked before, applied on open; only a switch they make now is announced
    function setAudioBadge(track) {
        const badge = document.getElementById('activeAudioCodecBadge');
        if (badge) badge.textContent = track ? `${(track.codec || 'SES').toUpperCase()} ${track.channels || 2}ch` : 'Varsayılan';
    }

    async function switchAudioTrack(track, trackIndex, quiet = false) {
        if (trackIndex === activeAudioTrackIndex) return;
        activeAudioTrackIndex = trackIndex;
        setAudioBadge(track);

        document.querySelectorAll('#audioTracksList .menu-btn').forEach((b, i) => {
            b.classList.toggle('active', i === trackIndex);
        });

        const curTime = video.currentTime;
        const wasPaused = video.paused;

        if (window.electronAPI && typeof window.electronAPI.getTransmuxStreamUrl === 'function' && currentLocalVideoPath) {
            if (!quiet) showFeedback(`<i class="ph-bold ph-waveform"></i> ${escapeHtml(track.title || 'Ses')} akışına geçiliyor...`, window.innerWidth / 2);
            if (activeTransmux) {
                await activeTransmux.setAudioIndex(track.audioIndex);
            } else {
                // Natively playing file: switch to the transmux stream at the same position
                startTransmux(currentLocalVideoPath, currentMediaTracks, track.audioIndex, curTime);
                video.addEventListener('loadedmetadata', () => {
                    video.currentTime = curTime;
                    if (wasPaused) video.pause();
                }, { once: true });
            }
        } else if (track.hls && window.hlsInstance) {
            window.hlsInstance.audioTrack = track.audioIndex;
        } else if (video.audioTracks) {
            // Web: the browser switches tracks itself where it supports it (tracks are only listed then)
            for (let i = 0; i < video.audioTracks.length; i++) video.audioTracks[i].enabled = i === track.audioIndex;
        }
    }

    // The picked track lit in the subtitle menu; a track chosen on open (remembered, Turkish) has no clicked button
    function markSubtitleButton(sub, btnElement) {
        document.querySelectorAll('#subtitleTracksList .menu-btn').forEach(b => b.classList.remove('active'));
        const b = btnElement || document.querySelector(`#subtitleTracksList [data-sub-index="${sub.subtitleIndex}"]`);
        if (b) b.classList.add('active');
    }
    window.markSubtitleButton = markSubtitleButton;

    async function selectEmbeddedSubtitle(sub, btnElement) {
        currentSubFile = '';
        syncRemoveBtn();
        if (window.echoHooks.onSelectEmbeddedSubtitle && await window.echoHooks.onSelectEmbeddedSubtitle(sub, btnElement)) return;
        if (window.electronAPI && typeof window.electronAPI.extractEmbeddedSubtitle === 'function' && currentLocalVideoPath) {
            showFeedback(`<i class="ph-bold ph-download-simple"></i> Altyazı ayıklanıyor: ${escapeHtml(sub.title)}`, window.innerWidth / 2);
            const path = currentLocalVideoPath;
            const vttText = await window.electronAPI.extractEmbeddedSubtitle(path, sub.subtitleIndex);
            if (path !== currentLocalVideoPath) return;   // another video was opened meanwhile
            if (vttText) {
                currentSubUrl = '';
                subtitleSyncOffset = 0;
                // Still 'off' from startup otherwise: the video-filter overlay (enhance.js) would draw nothing
                currentSubtitleMode = 'auto';
                window.applySubtitle(vttText, sub.title, false);

                markSubtitleButton(sub, btnElement);

                showFeedback(`<i class="ph-bold ph-subtitles"></i> ${escapeHtml(sub.title)} Aktif (${parsedDialogues.length} diyalog)`, window.innerWidth / 2);
            } else {
                showFeedback('<i class="ph-bold ph-warning"></i> Gömülü altyazı okunamadı', window.innerWidth / 2);
            }
        }
    }

    // =========================================================================
    // 4. Voice detection (Web Audio, only on request)
    // =========================================================================
    const vadIndicator = document.getElementById('vadIndicator');
    function checkStartVAD() {
        if (isDialogSkipMode) {
            SpeechSyncEngine.init(video);
            SpeechSyncEngine.startVAD(video, vadIndicator, isDialogSkipMode);
        } else {
            SpeechSyncEngine.stopVAD(vadIndicator);
        }
    }

    // =========================================================================
    // Subtitle-to-audio sync
    // =========================================================================
    const smartAudioSyncBtn = document.getElementById('smartAudioSyncBtn');

    smartAudioSyncBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        
        if (isScanningAudio) {
            showFeedback('<i class="ph-bold ph-waveform"></i> Sistem meşgul', window.innerWidth / 2);
            return;
        }

        if (!parsedDialogues || parsedDialogues.length === 0) {
            showFeedback('<i class="ph-bold ph-warning"></i> Önce altyazı yükle', window.innerWidth / 2);
            return;
        }

        fastForwardSync();
    });

    async function fastForwardSync() {
        if (!parsedDialogues || parsedDialogues.length === 0 || isScanningAudio || isSeekingLock) return;
        
        isScanningAudio = true;
        isSeekingLock = true;
        
        const originalTime = video.currentTime;
        showFeedback('<i class="ph-bold ph-magnifying-glass"></i> İlk diyalog aranıyor...', window.innerWidth / 2);
        
        try {
            // Desktop: whole-file audio correlation instead of the first-burst guess
            if (window.electronAPI && typeof window.electronAPI.scoreSubtitle === 'function' && syncSource()) {
                const syncPath = syncSource();
                if (!currentLocalVideoPath) showFeedback('<i class="ph-bold ph-waveform"></i> Akışın sesi analiz ediliyor (ilk 20 dk)...', window.innerWidth / 2);
                const vtt = SubtitleEngine.generateVtt(parsedDialogues);
                let fit = await window.electronAPI.scoreSubtitle(syncPath, vtt, syncAudio());
                if (syncPath !== syncSource()) return;
                // Every audio track follows the same picture. A weak answer on this one (measured: original English
                // margin 0.003 where the Turkish dub gave 0.076 for the same subtitle): the other tracks may speak clearer
                for (const t of currentMediaTracks.audioTracks || []) {
                    if ((fit && fit.margin >= 0.05) || t.audioIndex === syncAudio()) continue;
                    showFeedback(`<i class="ph-bold ph-waveform"></i> ${escapeHtml(t.title || 'Diğer ses')} parçasıyla deneniyor...`, window.innerWidth / 2);
                    const f = await window.electronAPI.scoreSubtitle(syncPath, vtt, t.audioIndex);
                    if (syncPath !== syncSource()) return;
                    if (f && (!fit || f.margin > fit.margin)) fit = f;
                }
                // The file is analysed as stored; the user's audio delay moves what is heard by that much
                if (fit) fit.offset += window.echoAudioDelay || 0;
                // Thresholds measured on Tears of Steel / Sintel with their official subtitles:
                // right answers had margin >= 0.086, wrong ones <= 0.033; good subtitles often lead speech by ~0.4 s
                const sign = (x) => (x > 0 ? '+' : '') + x.toFixed(1);
                if (!fit) {
                    showFeedback(`<i class="ph-bold ph-warning"></i> Ses analiz edilemedi`, window.innerWidth / 2);
                } else if (fit.margin < 0.05 && !fit.agree) {
                    // agree === false: each half fits a different shift, i.e. a subtitle made for another cut
                    showFeedback(fit.agree === false
                        ? `<i class="ph-bold ph-question"></i> Altyazı bu sürümle kısım kısım kayıyor, tek kaydırma yetmez. Menüden başka bir altyazı deneyin.`
                        : `<i class="ph-bold ph-question"></i> Emin değilim, değiştirmedim (G/H ile elle ayarlayın)`, window.innerWidth / 2);
                } else if (fit.scale !== 1 && !(window.EchoAss && EchoAss.active)) {
                    // Frame-rate mismatch (e.g. 25 fps subtitle on a 23.976 fps video): stretch, then shift
                    for (const c of parsedDialogues) { c.startTime *= fit.scale; c.endTime *= fit.scale; }
                    adjustSubtitleSync(fit.offset);
                    showFeedback(`<i class="ph-bold ph-check-circle"></i> FPS farkı düzeltildi (x${fit.scale.toFixed(4)}, ${sign(fit.offset)}s)`, window.innerWidth / 2);
                } else if (Math.abs(fit.offset) >= 0.5) {
                    adjustSubtitleSync(fit.offset);
                    showFeedback(`<i class="ph-bold ph-check-circle"></i> Sese kilitlendi (${sign(fit.offset)}s)`, window.innerWidth / 2);
                } else {
                    showFeedback(`<i class="ph-bold ph-check"></i> Zaten sese uygun`, window.innerWidth / 2);
                }
                return;
            }

            const foundSpeechTime = await SpeechSyncEngine.findFirstDialogue(video, originalTime, 60);

            if (foundSpeechTime !== null) {
                let targetSub = parsedDialogues.find(sub => sub.startTime >= originalTime);
                if (!targetSub) targetSub = parsedDialogues[0];
                
                const firstSubTime = targetSub ? targetSub.startTime : parsedDialogues[0].startTime;
                const offset = foundSpeechTime - firstSubTime;
                if (Math.abs(offset) > 0.4) {
                    adjustSubtitleSync(offset);
                    showFeedback(`<i class="ph-bold ph-check-circle"></i> Sese kilitlendi (${offset > 0 ? '+' : ''}${offset.toFixed(1)}s)`, window.innerWidth / 2);
                } else {
                    showFeedback(`<i class="ph-bold ph-check"></i> Zaten sese uygun`, window.innerWidth / 2);
                }
            } else {
                showFeedback(`<i class="ph-bold ph-warning"></i> Diyalog bulunamadı`, window.innerWidth / 2);
            }
        } catch (err) {
            console.error("FastForward Sync Hatası:", err);
        } finally {
            setTimeout(() => {
                isScanningAudio = false;
                isSeekingLock = false;
            }, 100);
        }
    }


    let isDialogSkipMode = false;
    const dialogSkipToggle = document.getElementById('dialogSkipToggle');
    dialogSkipToggle.addEventListener('click', (e) => {
        e.stopPropagation();
        isDialogSkipMode = !isDialogSkipMode;
        if (isDialogSkipMode) {
            dialogSkipToggle.style.color = '#f2b544';
            dialogSkipToggle.title = 'Konuşmasız yerleri atla (açık)';
            dialogSkipToggle.setAttribute('aria-pressed', 'true');
            showFeedback('<i class="ph-bold ph-chat-text"></i> Konuşmasız yerler atlanıyor', window.innerWidth / 2);
            checkStartVAD();
        } else {
            dialogSkipToggle.style.color = '';
            dialogSkipToggle.title = 'Konuşmasız yerleri atla (kapalı)';
            dialogSkipToggle.setAttribute('aria-pressed', 'false');
            showFeedback('<i class="ph-bold ph-chat-text"></i> Konuşmasız yerleri atlama kapalı', window.innerWidth / 2);
            checkStartVAD();
        }
        resetIdleTimer();
    });

    // =========================================================================
    // 5. Skipping to the next or previous line of dialogue
    // =========================================================================
    let isSeekingLock = false;

    function safeSeekTo(targetTime) {
        if (isSeekingLock) return;
        isSeekingLock = true;

        video.currentTime = targetTime;

        const onSeeked = () => {
            video.removeEventListener('seeked', onSeeked);
            setTimeout(() => { isSeekingLock = false; }, 50);
        };
        video.addEventListener('seeked', onSeeked);
        setTimeout(() => { isSeekingLock = false; }, 350);
    }

    // Seconds the ←/→ keys and the skip buttons jump (Araçlar → Atlama süresi; features.js keeps the setting)
    const skipSeconds = () => window.echoSkipSeconds || 10;

    function jumpTime(seconds) {
        if (isSeekingLock) return;
        const target = seconds > 0 
            ? Math.min(video.duration, video.currentTime + seconds)
            : Math.max(0, video.currentTime + seconds);
        safeSeekTo(target);
        if (seconds > 0) {
            showFeedback(`${seconds}s <i class="ph-bold ph-arrow-clockwise"></i>`, window.innerWidth / 2 + 50);
        } else {
            showFeedback(`<i class="ph-bold ph-arrow-counter-clockwise"></i> ${Math.abs(seconds)}s`, window.innerWidth / 2 - 50);
        }
        resetIdleTimer();
    }

    // Gerçek Zamanlı Ses Arayıcı (Altyazısız / Gömülü Videolarda Konuşmayı Canlı Taran)
    let isScanningAudio = false;

    async function scanAndSkipAudio(direction) {
        if (isSeekingLock || isScanningAudio) return;
        if (!SpeechSyncEngine.init(video)) return jumpTime(direction === 'forward' ? skipSeconds() : -skipSeconds());

        isScanningAudio = true;
        isSeekingLock = true;

        const wasPlaying = !video.paused;
        const initialTime = video.currentTime;
        try {
            const found = await SpeechSyncEngine.findSpeech(video, initialTime, direction === 'forward' ? 1.5 : -1.5, 25);
            if (found.time !== null) {
                video.currentTime = found.time;
                const diff = Math.round(found.time - initialTime);
                showFeedback(`<i class="ph-bold ph-speaker-high"></i> Konuşma bulundu (${diff > 0 ? '+' : ''}${diff}s)`, window.innerWidth / 2);
            } else {
                video.currentTime = direction === 'forward' ? Math.min(video.duration, initialTime + skipSeconds()) : Math.max(0, initialTime - skipSeconds());
                showFeedback(`<i class="ph-bold ph-waveform"></i> Konuşma yok (${skipSeconds()}s geçildi)`, window.innerWidth / 2);
            }
        } catch (err) {
            console.error("Ses tarama hatası:", err);
        } finally {
            if (wasPlaying) video.play().catch(() => {});
            else video.pause();
            setTimeout(() => {
                isScanningAudio = false;
                isSeekingLock = false;
            }, 100);
            resetIdleTimer();
        }
    }

    function skipDialog(direction) {
        if (isSeekingLock) return;

        let cues = parsedDialogues;
        if (!cues || cues.length === 0) {
            if (video.textTracks && video.textTracks.length > 0 && video.textTracks[0].cues) {
                cues = Array.from(video.textTracks[0].cues).map(c => ({ startTime: c.startTime, endTime: c.endTime, text: c.text }));
            }
        }

        // 1. Durum: Altyazı Cueları Varsa (Hassas ve Hızlı Diyalog Zıplaması)
        if (cues && cues.length > 0) {
            const currentTime = video.currentTime;
            if (direction === 'forward') {
                for (let i = 0; i < cues.length; i++) {
                    if (cues[i].startTime > currentTime + 0.25) {
                        safeSeekTo(cues[i].startTime);
                        if (currentSubtitleMode === 'auto') {
                            const plain = cues[i].text.replace(/<[^>]*>/g, '').replace(/\n/g, ' ');
                            const preview = escapeHtml(plain.length > 25 ? plain.substring(0, 25) + '...' : plain);
                            showFeedback(`<i class="ph-bold ph-lightning"></i> "${preview}"`, window.innerWidth / 2);
                        } else {
                            const diff = Math.round(cues[i].startTime - currentTime);
                            showFeedback(`<i class="ph-bold ph-lightning"></i> Konuşma bulundu (+${diff}s)`, window.innerWidth / 2);
                        }
                        resetIdleTimer();
                        return;
                    }
                }
                showFeedback('<i class="ph-bold ph-skip-forward"></i> Son diyalog', window.innerWidth / 2);
                return;
            } else {
                for (let i = cues.length - 1; i >= 0; i--) {
                    if (cues[i].startTime < currentTime - 1.2) {
                        safeSeekTo(cues[i].startTime);
                        if (currentSubtitleMode === 'auto') {
                            const plain = cues[i].text.replace(/<[^>]*>/g, '').replace(/\n/g, ' ');
                            const preview = escapeHtml(plain.length > 25 ? plain.substring(0, 25) + '...' : plain);
                            showFeedback(`<i class="ph-bold ph-lightning"></i> "${preview}"`, window.innerWidth / 2);
                        } else {
                            const diff = Math.round(currentTime - cues[i].startTime);
                            showFeedback(`<i class="ph-bold ph-lightning"></i> Konuşma bulundu (-${diff}s)`, window.innerWidth / 2);
                        }
                        resetIdleTimer();
                        return;
                    }
                }
                safeSeekTo(0);
                showFeedback('<i class="ph-bold ph-skip-back"></i> Başa dönüldü', window.innerWidth / 2);
                return;
            }
        }

        // 2. Durum: Altyazı Hiç Yoksa (Fallback) Canlı Ses Taraması (VAD)
        scanAndSkipAudio(direction);
    }

    function handleSkipAction(direction) {
        if (isDialogSkipMode) {
            skipDialog(direction);
        } else {
            jumpTime(direction === 'forward' ? skipSeconds() : -skipSeconds());
        }
    }

    rewindBtn.addEventListener('click', (e) => { e.stopPropagation(); handleSkipAction('backward'); });
    forwardBtn.addEventListener('click', (e) => { e.stopPropagation(); handleSkipAction('forward'); });

    // =========================================================================
    // 6. Player controls
    // =========================================================================
    function togglePlay() {
        if (video.paused) {
            video.play().catch(err => {
                console.error("Video oynatma hatası:", err);
                if (err && err.name !== 'AbortError') {
                    showFeedback(`<i class="ph-bold ph-warning"></i> Video oynatılamadı. Dosyayı yeniden açmayı dene.`, window.innerWidth / 2);
                }
            });
        } else {
            video.pause();
        }
    }
    
    playPauseBtn.addEventListener('click', (e) => { e.stopPropagation(); togglePlay(); resetIdleTimer(); });
    bigPlayBtn.addEventListener('click', (e) => { e.stopPropagation(); togglePlay(); resetIdleTimer(); });
    
    function anyMenuOpen() {
        const pl = document.getElementById('playlistMenu');
        return settingsMenu.classList.contains('show') || fansubMenu.classList.contains('show') || !!(pl && pl.classList.contains('show'));
    }

    video.addEventListener('click', (e) => {
        if(!anyMenuOpen()) {
            togglePlay();
        }
        resetIdleTimer();
    }); 

    // The centre reel: play mark while paused, spins while the video loads or stalls, coasts to a stop as it fades out
    const reelDisc = bigPlayBtn.querySelector('.reel-disc');
    const reelStill = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const reelTurn = reelStill ? 2400 : 900;   // ms per turn
    let reelSpin = null, reelWaitTimer = 0;
    const reelCoast = (turn) => reelStill || reelDisc.animate([{ transform: `rotate(${turn}turn)` }, { transform: 'rotate(1turn)' }],
        { duration: 700 * (1 - turn) + 300, easing: 'cubic-bezier(.2,.7,.3,1)' });
    function setReelBuffering(on) {
        clearTimeout(reelWaitTimer);
        bigPlayBtn.classList.toggle('buffering', on);
        if (on && !reelSpin) {
            bigPlayBtn.style.display = 'flex';
            reelSpin = reelDisc.animate([{ transform: 'rotate(0turn)' }, { transform: 'rotate(1turn)' }], { duration: reelTurn, iterations: Infinity });
        } else if (!on && reelSpin) {
            const s = reelSpin;
            reelSpin = null;
            const turn = (s.currentTime % reelTurn) / reelTurn;
            s.cancel();
            reelCoast(turn);
        }
        bigPlayBtn.classList.toggle('gone', !on && !video.paused);
    }
    // Short waits (a seek into buffered data) don't flash the reel
    video.addEventListener('waiting', () => { clearTimeout(reelWaitTimer); reelWaitTimer = setTimeout(() => setReelBuffering(true), 250); });
    video.addEventListener('playing', () => setReelBuffering(false));

    video.addEventListener('play', () => {
        playPauseBtn.innerHTML = '<i class="ph-fill ph-pause"></i>';
        if (bigPlayBtn.style.display !== 'none' && !bigPlayBtn.classList.contains('gone') && !reelSpin) reelCoast(0);
        bigPlayBtn.classList.add('gone');
        if (phone) bigPlayBtn.style.display = 'flex';   // the phone's centre play/pause
        checkStartVAD();
        resetIdleTimer();
    });
    
    video.addEventListener('pause', () => {
        playPauseBtn.innerHTML = '<i class="ph-fill ph-play"></i>';
        bigPlayBtn.style.display = 'flex';
        setReelBuffering(false);
        videoWrapper.classList.remove('idle');
        clearTimeout(idleTimer);
        checkStartVAD();
    });

    let lastErrorToast = 0;   // a failed open can load twice (two errors): one toast is enough
    video.addEventListener('error', () => {
        if (video.error) {
            console.warn('Video oynatma hatası:', video.error);
            if (Date.now() - lastErrorToast < 2000) return;
            lastErrorToast = Date.now();
            // Android without all-files access: the file can't be read at all, so it isn't a codec problem
            const noAccess = document.getElementById('splashAccessBtn').style.display !== 'none';
            showFeedback(noAccess ? '<i class="ph-bold ph-lock-key"></i> Dosyaya erişilemedi: dosya erişimine izin ver'
                : '<i class="ph-bold ph-warning-circle"></i> Video formatı/codec desteklenmiyor', window.innerWidth / 2);
        }
    });

    // Video freeze watchdog. After many rapid seeks/pauses the GPU video decoder can get stuck: sound and
    // subtitles go on, the picture stays. Seeking only flushes that same decoder, so the freeze comes back at
    // the same scene; only a new media pipeline (what closing and reopening the file does) clears it.
    // Counted are frames actually shown (requestVideoFrameCallback), not decoded ones: a stuck decoder can
    // keep "decoding" frames that are all dropped or never reach the screen.
    let freezeSnap = null, lastFreezeRecoverAt = 0, shownFrames = 0, frameCbHandle = 0;
    const resetFreezeWatch = () => { freezeSnap = null; };
    function watchShownFrames() {
        if (!video.requestVideoFrameCallback) return;
        if (frameCbHandle) video.cancelVideoFrameCallback(frameCbHandle);
        const onFrame = () => { shownFrames++; frameCbHandle = video.requestVideoFrameCallback(onFrame); };
        frameCbHandle = video.requestVideoFrameCallback(onFrame);
    }
    watchShownFrames();
    for (const ev of ['pause', 'seeking', 'seeked', 'emptied', 'loadedmetadata']) video.addEventListener(ev, resetFreezeWatch);
    video.addEventListener('loadeddata', watchShownFrames);   // a new source must not leave the counter unarmed

    function rebuildPipeline(t) {
        if (window.hlsInstance) { window.hlsInstance.recoverMediaError(); return; }
        if (activeTransmux) {
            const track = (currentMediaTracks.audioTracks || [])[activeAudioTrackIndex];
            startTransmux(currentLocalVideoPath, currentMediaTracks, track ? track.audioIndex : 0);
        } else {
            video.load();
        }
        video.addEventListener('loadedmetadata', () => { video.currentTime = t; video.play().catch(() => {}); }, { once: true });
    }

    // The file's duration can run seconds past its last frame (stream-server videoEnd): end the video there
    // instead of showing a frozen frame to the end. Same for the ffmpeg stream, once it ended (endOfStream).
    video.addEventListener('timeupdate', () => {
        // Measured against where the picture stops, not the probed length: once the stream ended, the element's
        // duration is already the picture's, and "duration - tail" went negative (a 90 s cut with its subtitle
        // track running to 629 s jumped to the end two seconds in)
        const m = currentMediaTracks;
        if (!(m.videoEnd > 0) || video.ended || video.seeking || !isFinite(video.duration) || video.duration - m.videoEnd <= 1) return;
        if (video.currentTime >= m.videoEnd) video.currentTime = video.duration;
    });

    let freezeCheckBusy = false;
    setInterval(async () => {
        // Hidden/minimized windows present no frames at all: not a freeze
        if (freezeCheckBusy || video.paused || video.ended || video.readyState < 2 || !video.videoWidth || isDraggingProgress
            || isScanningAudio || document.visibilityState !== 'visible') {
            if (!freezeCheckBusy) freezeSnap = null;
            return;
        }
        const q = video.getVideoPlaybackQuality && video.getVideoPlaybackQuality();
        const decoded = q ? q.totalVideoFrames : 0;
        const frames = video.requestVideoFrameCallback ? shownFrames : (q ? q.totalVideoFrames - q.droppedVideoFrames : 0);
        const t = video.currentTime;
        if (!freezeSnap || frames !== freezeSnap.frames || t < freezeSnap.t) {
            freezeSnap = { t, frames, decoded };
            return;
        }
        if (t - freezeSnap.t < 2 || Date.now() - lastFreezeRecoverAt < 4000) return;
        // Frames decoded but none shown: certainly stuck. Nothing decoded either: maybe a still scene in a
        // variable-frame-rate file, which has no frames there; ask the file whether it has any.
        const snap = freezeSnap, path = currentLocalVideoPath;
        if (decoded === snap.decoded && path && window.electronAPI && window.electronAPI.hasVideoFrames) {
            freezeCheckBusy = true;
            const stuck = await window.electronAPI.hasVideoFrames(path, snap.t, t).catch(() => true);
            freezeCheckBusy = false;
            // moved on meanwhile: seeked, paused, another file, or the picture came back
            if (freezeSnap !== snap || path !== currentLocalVideoPath || video.paused
                || (video.requestVideoFrameCallback && shownFrames !== snap.frames)) return;
            if (!stuck) { freezeSnap = { t: video.currentTime, frames: shownFrames, decoded }; return; }
        }
        lastFreezeRecoverAt = Date.now();
        freezeSnap = null;
        console.warn('[EchoPlay] Görüntü donması algılandı, oynatma hattı yeniden kuruluyor:', t.toFixed(2));
        if (window.VideoEnhancer && VideoEnhancer.anime4kActive) VideoEnhancer.anime4kFroze();
        rebuildPipeline(t);
    }, 700);

    let codecCheckTimer = null;
    video.addEventListener('loadedmetadata', () => {
        if (codecCheckTimer) clearTimeout(codecCheckTimer);
        const checkedSrc = video.currentSrc;
        codecCheckTimer = setTimeout(() => {
            // Another source was loaded meanwhile (e.g. the ffmpeg stream for a remembered audio track): not loaded yet, not broken
            if (video.currentSrc !== checkedSrc || video.readyState === 0) return;
            // Desktop knows from the probe; otherwise judge by the file name (a local file's src is a blob URL)
            const isAudioOnly = (!!currentLocalVideoPath && currentMediaTracks.duration > 0 && !currentMediaTracks.videoCodec)
                || /\.(mp3|wav|ogg|oga|m4a|aac|flac|opus|mka|ac3|dts)$/i.test(currentLocalVideoPath || videoSrc || '');
            // A local file played directly falls back to the ffmpeg stream on its own: no warning for that
            const fallbackPending = currentLocalVideoPath && !activeTransmux;
            if (video.videoWidth === 0 && video.videoHeight === 0 && videoSrc && !isAudioOnly && !fallbackPending) {
                showFeedback('<i class="ph-bold ph-warning-circle"></i> Görüntü akışı çözülemedi (desteklenmeyen codec)', window.innerWidth / 2);
            }
        }, 800);
    });

    function formatTime(seconds) {
        if (isNaN(seconds)) return "0:00";
        const m = Math.floor(seconds / 60);
        const s = Math.floor(seconds % 60);
        return `${m}:${s < 10 ? '0' : ''}${s}`;
    }

    // İlerleme Çubuğu Sürükleme
    let isDraggingProgress = false;
    let wasPlayingBeforeDrag = false;
    let lastSeekTime = 0;
    let finalDragPos = 0;

    function updateProgressFromEvent(e) {
        const rect = progressContainer.getBoundingClientRect();
        const clientX = e.touches ? e.touches[0].clientX : e.clientX;
        let pos = (clientX - rect.left) / rect.width;
        pos = Math.max(0, Math.min(1, pos)); 
        progressBar.style.width = (pos * 100) + '%';
        timeDisplay.textContent = `${formatTime(pos * video.duration)} / ${formatTime(video.duration)}`;
        finalDragPos = pos;
        return pos;
    }

    function startDrag(e) {
        e.stopPropagation();
        // Only the main button seeks (a right click opened a menu and jumped too), and only once there is a length
        if (e.button > 0 || !isFinite(video.duration)) return;
        isDraggingProgress = true;
        wasPlayingBeforeDrag = !video.paused;
        video.pause(); 
        const pos = updateProgressFromEvent(e);
        if (e.type !== 'touchstart') video.currentTime = pos * video.duration;
    }
    progressContainer.addEventListener('mousedown', startDrag);
    progressContainer.addEventListener('touchstart', startDrag, {passive: false});

    function handleDragMove(e) {
        if (isDraggingProgress) {
            e.preventDefault(); 
            const pos = updateProgressFromEvent(e);
            const now = Date.now();
            if (e.type === 'mousemove' && now - lastSeekTime > 250) {
                video.currentTime = pos * video.duration;
                lastSeekTime = now;
            }
        }
    }
    document.addEventListener('mousemove', handleDragMove);
    document.addEventListener('touchmove', handleDragMove, {passive: false});

    function stopDrag(e) {
        if (isDraggingProgress) {
            isDraggingProgress = false;
            if (e && e.type === 'mouseup') updateProgressFromEvent(e);   // where the button was let go, not the last move
            video.currentTime = finalDragPos * video.duration;
            if (wasPlayingBeforeDrag) video.play(); 
            resetIdleTimer();
        }
    }
    document.addEventListener('mouseup', stopDrag);
    document.addEventListener('touchend', stopDrag);

    video.addEventListener('timeupdate', () => {
        if (!isDraggingProgress) {
            const percent = (video.currentTime / video.duration) * 100;
            progressBar.style.width = percent + '%';
            timeDisplay.textContent = `${formatTime(video.currentTime)} / ${formatTime(video.duration)}`;
        }
    });

    // Ses Kontrolleri
    function updateMuteIcon() {
        let currentVol = video.muted ? 0 : video.volume;
        if(currentVol === 0) {
            muteBtn.innerHTML = '<i class="ph-fill ph-speaker-slash"></i>';
            muteBtn.style.color = '#888';
        } else if (currentVol < 0.5) {
            muteBtn.innerHTML = '<i class="ph-fill ph-speaker-low"></i>'; 
            muteBtn.style.color = '#fff';
        } else {
            muteBtn.innerHTML = '<i class="ph-fill ph-speaker-high"></i>';
            muteBtn.style.color = '#fff';
        }
        const percentage = currentVol * 100;
        volumeSlider.style.background = `linear-gradient(to right, var(--bar) ${percentage}%, rgba(255, 255, 255, 0.3) ${percentage}%)`;
        volumeText.textContent = Math.round(percentage);
    }

    volumeSlider.addEventListener('input', (e) => {
        video.volume = e.target.value;
        video.muted = video.volume === 0;
        updateMuteIcon();
        resetIdleTimer();
    });

    muteBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (video.muted || video.volume === 0) {
            video.muted = false;
            if(video.volume === 0) video.volume = 1;
            volumeSlider.value = video.volume;
        } else {
            video.muted = true;
            volumeSlider.value = 0;
        }
        updateMuteIcon();
    });

    volumeContainer.addEventListener('wheel', (e) => {
        e.preventDefault(); 
        let currentVol = video.muted ? 0 : video.volume;
        if (e.deltaY < 0) currentVol = Math.min(1, currentVol + 0.05);
        else currentVol = Math.max(0, currentVol - 0.05);
        video.volume = currentVol;
        video.muted = currentVol === 0;
        volumeSlider.value = currentVol;
        updateMuteIcon();
    });
    updateMuteIcon();

    // Menüler
    const settingsBtn = document.getElementById('settingsBtn');
    const settingsMenu = document.getElementById('settingsMenu');
    const fansubBtn = document.getElementById('fansubBtn');
    const fansubMenu = document.getElementById('fansubMenu');

    function closeAllMenus() {
        settingsMenu.classList.remove('show');
        fansubMenu.classList.remove('show');
        const pl = document.getElementById('playlistMenu');
        if (pl) pl.classList.remove('show');
    }
    // Android back button (MainActivity): close a menu, leave full screen, then back to the start
    // screen. false = nothing left to do here, Android leaves the app.
    window.echoBack = () => {
        const dlg = document.querySelector('dialog[open]');
        if (dlg) { dlg.close(''); return true; }
        const pl = document.getElementById('playlistMenu');
        if (settingsMenu.classList.contains('show') || fansubMenu.classList.contains('show') || (pl && pl.classList.contains('show'))) {
            closeAllMenus();
            return true;
        }
        if (document.fullscreenElement) { document.exitFullscreen().catch(() => {}); return true; }
        if (immersive) { setImmersive(false); return true; }
        const splash = document.getElementById('splashScreen');
        if (splash.style.display === 'none') {
            // Hide the reel as at first launch (buffering shows it again); the pause handler would re-show it
            const hideReel = () => { bigPlayBtn.style.display = 'none'; };
            if (video.paused) hideReel(); else video.addEventListener('pause', hideReel, { once: true });
            video.pause();
            splash.style.display = '';
            window.dispatchEvent(new Event('echo:home'));   // features.js redraws the recent list
            return true;
        }
        return false;
    };
    
    settingsBtn.addEventListener('click', (e) => {
        e.stopPropagation(); 
        const isShowing = settingsMenu.classList.contains('show');
        closeAllMenus();
        if (!isShowing) settingsMenu.classList.add('show');
        resetIdleTimer();
    });

    fansubBtn.addEventListener('click', (e) => {
        e.stopPropagation(); 
        const isShowing = fansubMenu.classList.contains('show');
        closeAllMenus();
        if (!isShowing) fansubMenu.classList.add('show');
        resetIdleTimer();
    });
    
    document.addEventListener('click', closeAllMenus);
    settingsMenu.addEventListener('click', (e) => e.stopPropagation());
    fansubMenu.addEventListener('click', (e) => e.stopPropagation());

    // Sekmeler (Kalite & Hız)
    const tabQuality = document.getElementById('tabQuality');
    const tabSpeed = document.getElementById('tabSpeed');
    const qualityTabContent = document.getElementById('qualityTabContent');
    const speedTabContent = document.getElementById('speedTabContent');

    tabQuality.addEventListener('click', (e) => {
        e.stopPropagation();
        tabQuality.classList.add('active');
        tabSpeed.classList.remove('active');
        qualityTabContent.style.display = 'block';
        speedTabContent.style.display = 'none';
    });

    tabSpeed.addEventListener('click', (e) => {
        e.stopPropagation();
        tabSpeed.classList.add('active');
        tabQuality.classList.remove('active');
        speedTabContent.style.display = 'block';
        qualityTabContent.style.display = 'none';
    });

    function changeSpeed(speed, clickedBtn) {
        video.playbackRate = speed;
        document.getElementById('speedTabContent').querySelectorAll('.menu-btn').forEach(b => b.classList.remove('active'));
        clickedBtn.classList.add('active');
        closeAllMenus();
    }

    // Auto-Hide Kontrolleri
    let isHoveringControls = false;
    controlsContainer.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') { isHoveringControls = true; resetIdleTimer(); } });
    controlsContainer.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') { isHoveringControls = false; resetIdleTimer(); } });

    let idleTimer;
    // Phone: the centre reel spins down as it fades with the controls, as it does when a film starts
    function hideControls() {
        if (phone && !videoWrapper.classList.contains('idle') && !video.paused && !reelSpin) reelCoast(0);
        videoWrapper.classList.add('idle');
    }
    function resetIdleTimer() {
        videoWrapper.classList.remove('idle');
        clearTimeout(idleTimer);
        if (!video.paused) {
            idleTimer = setTimeout(() => {
                if(!anyMenuOpen() && !isHoveringControls && !isDraggingProgress) {
                    hideControls();
                }
            }, 3000);
        }
    }

    videoWrapper.addEventListener('mousemove', resetIdleTimer);
    // Capture phase: remember whether controls were hidden before this touch reveals them
    let wasIdleOnTouch = false;
    videoWrapper.addEventListener('touchstart', () => { wasIdleOnTouch = videoWrapper.classList.contains('idle'); }, true);
    videoWrapper.addEventListener('touchstart', resetIdleTimer);
    videoWrapper.addEventListener('click', resetIdleTimer);

    // Çift Tıklama / Dokunma
    video.addEventListener('dblclick', (e) => {
        if (pipOn) { togglePip(); return; }   // mini player: back to the normal window
        const clickX = e.clientX;
        const screenWidth = window.innerWidth;
        if (clickX < screenWidth / 3) {
            handleSkipAction('backward');
        } else if (clickX > (screenWidth * 2) / 3) {
            handleSkipAction('forward');
        } else {
            fullScreenBtn.click();
        }
    });

    // Mobil Çift Dokunma (dblclick mobilde güvenilmez)
    let lastTapTime = 0;
    let tapTimeout = null;
    video.addEventListener('touchend', (e) => {
        e.preventDefault();
        
        // Eğer menüler açıksa, sadece onları kapat ve işlemi anında bitir
        if (anyMenuOpen()) {
            closeAllMenus();
            lastTapTime = 0;
            return;
        }
        
        const now = Date.now();
        if (now - lastTapTime < 300) {
            clearTimeout(tapTimeout);
            const touch = e.changedTouches[0];
            const screenWidth = window.innerWidth;
            if (touch.clientX < screenWidth / 3) {
                handleSkipAction('backward');
            } else if (touch.clientX > (screenWidth * 2) / 3) {
                handleSkipAction('forward');
            } else {
                fullScreenBtn.click();
            }
            lastTapTime = 0;
        } else {
            lastTapTime = now;
            tapTimeout = setTimeout(() => {
                // A tap shows or hides the controls; play/pause is the button (as on phone video apps)
                if (wasIdleOnTouch) resetIdleTimer();
                else { clearTimeout(idleTimer); hideControls(); }
            }, 300);
        }
    });

    // Splash Ekranı Dosya Seç Butonu
    const splashOpenBtn = document.getElementById('splashOpenBtn');
    if (splashOpenBtn) {
        splashOpenBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            chooseVideo();
        });
    }
    // Android: ffmpeg needs real paths, which need "all files access"; without it files open the web way
    const filesApi = window.electronAPI;
    if (filesApi && filesApi.hasAllFilesAccess) {
        const accessBtn = document.getElementById('splashAccessBtn');
        let hadAccess = null;
        const check = async () => {
            const has = await filesApi.hasAllFilesAccess();
            accessBtn.style.display = has ? 'none' : '';
            // Just granted: reload, so the saved history in Documents/ (unreadable until now) is merged in
            if (hadAccess === false && has) location.reload();
            hadAccess = has;
        };
        accessBtn.addEventListener('click', (e) => { e.stopPropagation(); filesApi.requestAllFilesAccess(); });
        document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });   // back from Settings
        check();
    }
    const nextEpBtn = document.getElementById('nextEpBtn');
    nextEpBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (window.hasAdjacent && hasAdjacent()) {
            playAdjacentEpisode(1);
            return;
        }
        if (videoSrc && (videoSrc.startsWith('file://') || videoSrc.startsWith('blob:'))) {
            showFeedback('<i class="ph-bold ph-warning"></i> Yerel dosyalarda sonraki bölüm desteklenmiyor', window.innerWidth / 2);
            return;
        }
        if (currentMeta && currentMeta.episode) {
            const currentEp = currentMeta.episode;
            const nextEp = currentEp + 1;
            
            let newSrc = videoSrc;
            
            // Zyapbot/OpenAni URL deseni için basit değiştirme (/1/1-... -> /1/2-...)
            const aniMatch = newSrc.match(/\/(\d+)\/(\d+)-/);
            if (aniMatch) {
                newSrc = newSrc.replace(`/${aniMatch[1]}/${aniMatch[2]}-`, `/${aniMatch[1]}/${nextEp}-`);
            } else {
                // Klasik isim değiştirme
                newSrc = newSrc.replace(new RegExp(`([eE_\\.-])(0*)${currentEp}\\b`), `$1$2${nextEp}`);
            }
            
            // URL'deki query parametrelerini güncelle (s=1&e=1 -> s=1&e=2 vb.)
            const url = new URL(window.location.href);
            if (url.searchParams.has('e')) url.searchParams.set('e', nextEp);
            if (url.searchParams.has('episode')) url.searchParams.set('episode', nextEp);
            if (url.searchParams.has('b')) url.searchParams.set('b', nextEp);
            if (url.searchParams.has('bolum')) url.searchParams.set('bolum', nextEp);
            if (url.searchParams.has('src') || url.searchParams.has('video')) {
                url.searchParams.set(url.searchParams.has('video') ? 'video' : 'src', newSrc);
            }
            
            showFeedback('<i class="ph-bold ph-skip-forward"></i> Sonraki bölüm...', window.innerWidth / 2);
            setTimeout(() => {
                window.location.href = url.href;
            }, 500);
        } else {
            showFeedback('<i class="ph-bold ph-warning"></i> Sonraki bölüm bulunamadı', window.innerWidth / 2);
        }
    });

    function showFeedback(htmlContent, x) {
        const fb = document.createElement('div');
        fb.className = 'tap-feedback';
        fb.innerHTML = htmlContent;
        fb.style.left = x + 'px';
        // A newer message in the same spot replaces the one still fading there: stacked, neither could be read
        videoWrapper.querySelectorAll('.tap-feedback').forEach(o => { if (o.style.left === fb.style.left) o.remove(); });
        videoWrapper.appendChild(fb);
        setTimeout(() => { fb.style.opacity = '0'; }, 500);
        setTimeout(() => { fb.remove(); }, 1000);
    }

    // Tam Ekran & PiP
    // Mini player (Resim İçinde Resim). Desktop: the window shrinks to a screen corner. Web: Document
    // Picture-in-Picture moves the whole player (subtitles, controls) into a small window; browsers
    // without it get the native video-only PiP.
    const pipBtn = document.getElementById('pipBtn');
    let pipOn = false;
    function showPipState(on) {
        pipOn = on;
        document.body.classList.toggle('mini', on);
        pipBtn.title = on ? 'Normal boyuta dön (P / Esc)' : 'Küçük pencere (P)';
        pipBtn.setAttribute('aria-label', on ? 'Normal boyuta dön' : 'Küçük pencere');
        pipBtn.innerHTML = `<i class="ph-bold ph-${on ? 'arrows-out' : 'picture-in-picture'}"></i>`;
    }
    if (window.electronAPI && window.electronAPI.onPiPChanged) {
        document.body.classList.add('framed');   // desktop: the page draws the title bar
        window.electronAPI.onPiPChanged(showPipState);
    }
    async function togglePip() {
        const aspect = video.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : 16 / 9;
        if (window.electronAPI && window.electronAPI.setPiP) { await window.electronAPI.setPiP(!pipOn, aspect); return; }
        if (window.documentPictureInPicture) {
            if (documentPictureInPicture.window) { documentPictureInPicture.window.close(); return; }
            const pw = await documentPictureInPicture.requestWindow({ width: 480, height: Math.round(480 / aspect) });
            for (const s of document.querySelectorAll('link[rel="stylesheet"], style')) pw.document.head.appendChild(s.cloneNode(true));
            const home = videoWrapper.parentNode, next = videoWrapper.nextSibling;
            pw.document.body.appendChild(videoWrapper);
            pw.document.body.classList.add('mini');
            showPipState(true);
            pw.addEventListener('pagehide', () => { home.insertBefore(videoWrapper, next); showPipState(false); });
            return;
        }
        try {
            if (document.pictureInPictureElement) await document.exitPictureInPicture();
            else await video.requestPictureInPicture();
        } catch (e) { showFeedback('<i class="ph-bold ph-warning"></i> Bu tarayıcı resim içinde resmi desteklemiyor', window.innerWidth / 2); }
    }
    pipBtn.addEventListener('click', (e) => { e.stopPropagation(); togglePip(); });

    // Phone: the WebView can't go fullscreen (Capacitor drops it); the page already fills the app, so hide the system bars
    const phone = !!(window.electronAPI && window.electronAPI.platform === 'android');
    let immersive = false;
    function setImmersive(on) {
        immersive = on;
        document.documentElement.classList.toggle('immersive', on);
        window.electronAPI.setImmersive(on, video.videoHeight > video.videoWidth);
        fullScreenBtn.innerHTML = on ? '<i class="ph-bold ph-corners-in"></i>' : '<i class="ph-bold ph-corners-out"></i>';
    }
    if (phone) document.documentElement.classList.add('phone');
    // The size is known only once the file loads: turn the screen again if this video is the other way round
    video.addEventListener('loadedmetadata', () => { if (immersive) setImmersive(true); });
    fullScreenBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (phone) { setImmersive(!immersive); return; }
        if (pipOn) { togglePip(); return; }   // a fullscreen mini window makes no sense: back to normal first
        if (!document.fullscreenElement) {
            videoWrapper.requestFullscreen()
                // Phones: a wide video turns the screen sideways (desktop browsers refuse the lock; that's fine)
                .then(() => { if (video.videoWidth >= video.videoHeight && screen.orientation && screen.orientation.lock) return screen.orientation.lock('landscape').catch(() => {}); })
                .catch(err => console.log(err.message));
        } else {
            document.exitFullscreen();
        }
    });

    document.addEventListener('fullscreenchange', () => {
        fullScreenBtn.innerHTML = document.fullscreenElement 
            ? '<i class="ph-bold ph-corners-in"></i>' 
            : '<i class="ph-bold ph-corners-out"></i>';
    });

    // İndir & Sorun Bildir
    document.getElementById('downloadBtn').addEventListener('click', (e) => {
        e.stopPropagation();
        const a = document.createElement('a');
        a.href = videoSrc; 
        a.target = "_blank"; 
        a.download = "video.mp4"; 
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        showFeedback('<i class="ph-bold ph-download-simple"></i> İndirme başladı', window.innerWidth / 2);
    });
    // Android: the file is already on the phone (the link only opened Chrome on a blob it can't load),
    // and the WebView has no picture-in-picture
    if (window.electronAPI && window.electronAPI.platform === 'android') {
        document.getElementById('downloadBtn').style.display = 'none';
        pipBtn.style.display = 'none';
    }


    // Klavye Kısayolları
    let isSpaceHolding = false;
    let spaceHoldTimer = null;
    let originalPlaybackRate = 1.0;
    let pausedBeforeHold = false;
    const holdBadge = document.createElement('div');
    holdBadge.className = 'hold-badge';
    holdBadge.hidden = true;
    holdBadge.innerHTML = '2x <i class="ph-fill ph-fast-forward"></i>';
    videoWrapper.appendChild(holdBadge);
    // Back to the speed before the hold (1x unless the user picked another)
    function endSpaceHold() {
        if (!isSpaceHolding) return;
        video.playbackRate = originalPlaybackRate;
        isSpaceHolding = false;
        holdBadge.hidden = true;
        if (pausedBeforeHold) video.pause();
    }
    // The keyup never comes when the window loses focus mid-hold
    window.addEventListener('blur', () => { clearTimeout(spaceHoldTimer); spaceHoldTimer = null; endSpaceHold(); });
    let volumeBoost = 1;   // ↑ past 100%

    // Start screen up: Space or Enter takes the continue card's way forward (a focused button keeps its own key)
    const splashUp = () => { const s = document.getElementById('splashScreen'); return s && s.style.display !== 'none'; };
    document.addEventListener('keydown', (e) => {
        if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
        if (splashUp() && (e.code === 'Space' || e.code === 'Enter') && !e.target.closest('button, a')) {
            const go = document.querySelector('#splashScreen [data-a="go"]');
            if (go) { e.preventDefault(); if (!e.repeat) go.click(); return; }
        }
        switch (e.code) {
            case 'ArrowRight':
                if (e.ctrlKey || e.altKey || e.metaKey) return;
                if (window.hasActiveSkipSegment && window.hasActiveSkipSegment()) return;
                e.preventDefault(); 
                handleSkipAction('forward');
                break;
            case 'ArrowLeft':
                if (e.ctrlKey || e.altKey || e.metaKey) return;
                e.preventDefault(); 
                handleSkipAction('backward');
                break;
            case 'ArrowUp':
                e.preventDefault(); 
                // Past 100%: amplify through Web Audio, up to 200%
                if (!video.muted && video.volume >= 1) {
                    const next = Math.min(2, Math.round((volumeBoost + 0.1) * 10) / 10);
                    if (!SpeechSyncEngine.setBoost(video, next)) {
                        showFeedback('<i class="ph-bold ph-warning"></i> Bu videoda %100 üstü kullanılamıyor', window.innerWidth / 2);
                        break;
                    }
                    volumeBoost = next;
                    showFeedback(`<i class="ph-fill ph-speaker-high"></i> %${Math.round(volumeBoost * 100)}`, window.innerWidth / 2);
                    resetIdleTimer();
                    break;
                }
                let volUp = video.muted ? 0 : video.volume;
                volUp = Math.min(1, volUp + 0.05);
                video.volume = volUp;
                video.muted = volUp === 0;
                volumeSlider.value = volUp;
                updateMuteIcon();
                showFeedback(`<i class="ph-fill ph-speaker-high"></i> %${Math.round(volUp*100)}`, window.innerWidth / 2);
                resetIdleTimer();
                break;
            case 'ArrowDown':
                e.preventDefault(); 
                if (volumeBoost > 1) {
                    volumeBoost = Math.max(1, Math.round((volumeBoost - 0.1) * 10) / 10);
                    SpeechSyncEngine.setBoost(video, volumeBoost);
                    showFeedback(`<i class="ph-fill ph-speaker-high"></i> %${Math.round(volumeBoost * 100)}`, window.innerWidth / 2);
                    resetIdleTimer();
                    break;
                }
                let volDown = video.muted ? 0 : video.volume;
                volDown = Math.max(0, volDown - 0.05);
                video.volume = volDown;
                video.muted = volDown === 0;
                volumeSlider.value = volDown;
                updateMuteIcon();
                showFeedback(`<i class="ph-fill ph-speaker-low"></i> %${Math.round(volDown*100)}`, window.innerWidth / 2);
                resetIdleTimer();
                break;
            case 'Space':
                e.preventDefault(); 
                // Held past 300 ms: 2x while held (a paused video plays and pauses again on release)
                if (!e.repeat && !isSpaceHolding && !spaceHoldTimer) {
                    spaceHoldTimer = setTimeout(() => {
                        spaceHoldTimer = null;
                        isSpaceHolding = true;
                        pausedBeforeHold = video.paused;
                        originalPlaybackRate = video.playbackRate;
                        video.playbackRate = 2.0;
                        if (pausedBeforeHold) video.play().catch(() => {});
                        holdBadge.hidden = false;
                    }, 300);
                }
                break;
            case 'KeyG':
                e.preventDefault();
                adjustSubtitleSync(-0.5); // Altyazıyı 0.5s erkene al
                resetIdleTimer();
                break;
            case 'KeyH':
                e.preventDefault();
                adjustSubtitleSync(0.5); // Altyazıyı 0.5s ileri (gecikmeli) al
                resetIdleTimer();
                break;
            case 'KeyF':
                e.preventDefault(); 
                fullScreenBtn.click();
                break;
            case 'KeyO':
                e.preventDefault();
                const videoInput = document.getElementById('localVideoInput');
                if (videoInput) videoInput.click();
                break;
            case 'KeyP':
                e.preventDefault();
                togglePip();
                break;
            case 'Escape':
                if (pipOn) togglePip();
                break;
        }
    });

    document.addEventListener('keyup', (e) => {
        if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
        if (e.code === 'Space' && splashUp() && !spaceHoldTimer && !isSpaceHolding) return;   // the keydown above resumed instead
        if (e.code === 'Space') {
            e.preventDefault();
            clearTimeout(spaceHoldTimer);
            spaceHoldTimer = null;
            if (isSpaceHolding) {
                endSpaceHold();
            } else {
                // Hızlı basıp çekilmiş (togglePlay)
                togglePlay();
                resetIdleTimer();
            }
        }
    });

    // =========================================================================
    // 9. Opening videos: drag and drop, file buttons
    // =========================================================================
    const localVideoInput = document.getElementById('localVideoInput');
    const openLocalVideoBtn = document.getElementById('openLocalVideoBtn');
    // Android's native picker gives a path (ffmpeg, next episode); '' = cancelled, null = use the web input
    function chooseVideo() {
        const api = window.electronAPI;
        if (!api || !api.pickFile) { localVideoInput.click(); return; }
        // A cloud file (Drive) is copied to the phone first: say so if that takes a while
        const slow = setTimeout(() => showFeedback('<i class="ph-bold ph-cloud-arrow-down"></i> Dosya indiriliyor…', window.innerWidth / 2), 1500);
        api.pickFile().then(p => { clearTimeout(slow); if (p) api.openPath(p); else if (p === null) localVideoInput.click(); }, () => {
            clearTimeout(slow);
            showFeedback('<i class="ph-bold ph-hard-drives"></i> Telefonda bu dosya için yeterli boş yer yok', window.innerWidth / 2);
        });
    }

    if (openLocalVideoBtn && localVideoInput) {
        openLocalVideoBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            chooseVideo();
        });

        localVideoInput.addEventListener('change', (e) => {
            const file = e.target.files[0];
            if (!file) return;
            loadUserVideo(file);
        });
    }

    // Drag & Drop (Pencere geneli ve kapsayıcı)
    ['dragenter', 'dragover'].forEach(eventType => {
        window.addEventListener(eventType, (e) => {
            e.preventDefault();
            e.stopPropagation();
            videoWrapper.classList.add('drag-over');
        });
    });

    window.addEventListener('dragleave', (e) => {
        e.preventDefault();
        e.stopPropagation();
        videoWrapper.classList.remove('drag-over');
    });

    window.addEventListener("drop", (e) => {
        e.preventDefault();
        e.stopPropagation();
        videoWrapper.classList.remove('drag-over');
        const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
        if (!file) return;

        const name = (file.name || '').toLowerCase();
        const isVideo = (file.type && file.type.startsWith("video/")) || 
            MediaName.VIDEO_EXT.test(name) || name.endsWith('.m3u8');
        const isSub = ['.srt', '.vtt', '.ass', '.ssa'].some(ext => name.endsWith(ext));

        if (isVideo) {
            loadUserVideo(file);
        } else if (isSub) {
            const dt = new DataTransfer();
            dt.items.add(file);
            document.getElementById("subFileInput").files = dt.files;
            document.getElementById("subFileInput").dispatchEvent(new Event("change"));
        } else if (!e.dataTransfer.items[0]?.webkitGetAsEntry?.()?.isDirectory) {   // folders: features.js plays them
            showFeedback(`<i class="ph-bold ph-warning"></i> ${escapeHtml(file.name)} açılamıyor. Video, klasör ya da altyazı bırak`, window.innerWidth / 2);
        }
    });

    // The start screen leaves like house lights before a film: the set lights go out, then the room goes dark
    function lightsDown() {
        const splash = document.getElementById('splashScreen');
        if (splash.style.display === 'none' || splash.classList.contains('dim')) return;
        if (phone) setImmersive(true);
        if (matchMedia('(prefers-reduced-motion: reduce)').matches) { splash.style.display = 'none'; return; }
        splash.classList.add('dim');
        setTimeout(() => { splash.style.display = 'none'; splash.classList.remove('dim'); }, 760);
    }

    // Web has no ffmpeg: a file whose audio the browser can't decode (AC3, DTS in MKV) plays silent with no error.
    // Chrome counts decoded audio bytes; none after 3 s of playback means the sound can't be played here.
    function warnIfSilent(url) {
        if (!('webkitAudioDecodedByteCount' in video)) return;
        const played = () => { let s = 0; for (let i = 0; i < video.played.length; i++) s += video.played.end(i) - video.played.start(i); return s; };
        const check = () => {
            if (videoSrc !== url) return video.removeEventListener('timeupdate', check);
            if (played() < 3) return;
            video.removeEventListener('timeupdate', check);
            if (video.webkitAudioDecodedByteCount === 0)
                showFeedback(`<div style="font-size:16px; line-height:1.4; white-space:normal;"><i class="ph-bold ph-speaker-slash" style="color:#c9bcab;"></i><br>Bu dosyanın sesi tarayıcıda çalınamıyor<br><span style="font-size:12px; opacity:0.8;">(AC3/DTS ses: masaüstü uygulamasında açın)</span></div>`, window.innerWidth / 2);
        };
        video.addEventListener('timeupdate', check);
    }

    let activeUserVideoUrl = null;
    function loadUserVideo(file) {
        window.echoHooks.onLoadUserVideo && window.echoHooks.onLoadUserVideo(file);
        lightsDown();
        document.getElementById("bigPlayBtn").style.display = "none";
        
        const rawPath = (window.electronAPI && typeof window.electronAPI.getPathForFile === 'function')
            ? window.electronAPI.getPathForFile(file)
            : (file.path || '');

        if (activeUserVideoUrl) { URL.revokeObjectURL(activeUserVideoUrl); activeUserVideoUrl = null; }
        const fileUrl = URL.createObjectURL(file);
        activeUserVideoUrl = fileUrl;
        videoSrc = fileUrl;
        
        const nameLower = (file.name || '').toLowerCase();
        const sourceUrl = nameLower.endsWith(".m3u8") && window.electronAPI && rawPath ? window.electronAPI.toFileUrl(rawPath) : fileUrl;
        videoSrc = sourceUrl;
        const useProbe = !!(window.electronAPI && typeof window.electronAPI.probeMedia === 'function' && rawPath);
        if (useProbe) openLocalFile(sourceUrl, rawPath);
        else { loadMediaSource(sourceUrl, rawPath); warnIfSilent(sourceUrl); }
        
        currentMeta = detectVideoMetadata(file.name);
        document.getElementById("videoTitle").textContent = currentMeta.displayTitle;
        
        resetSubtitles();

        showFeedback('<i class="ph-bold ph-folder-open"></i> Yüklendi: ' + escapeHtml(currentMeta.displayTitle), window.innerWidth / 2);
        
        if (!useProbe && file.name.toLowerCase().endsWith('.mkv') && typeof SubtitleEngine.parseMatroskaTracks === 'function') {
            const slice = file.slice(0, 2 * 1024 * 1024);
            slice.arrayBuffer().then(buf => {
                const parsed = SubtitleEngine.parseMatroskaTracks(buf);
                if (parsed && (parsed.audio.length || parsed.subtitle.length)) {
                    updateTrackMenus({
                        // Without electron or video.audioTracks (off in Chrome) a track can't be switched: don't offer it
                        audioTracks: !video.audioTracks ? [] : parsed.audio.map((a, i) => ({ title: a.name, codec: a.codec, isSupported: true, audioIndex: i })),
                        subtitleTracks: parsed.subtitle.map((s, i) => ({ title: s.name, codec: s.codec, subtitleIndex: i })),
                        hasUnsupportedAudio: false,
                        needsTransmux: false
                    }, '');
                }
            }).catch(() => {});
        }

    }

    if (window.electronAPI && typeof window.electronAPI.onOpenExternalFile === 'function') {
        window.electronAPI.onOpenExternalFile((filePath) => {
            lightsDown();
            document.getElementById('bigPlayBtn').style.display = 'none';
            
            const fileUrl = window.electronAPI.toFileUrl ? window.electronAPI.toFileUrl(filePath) : ('file:///' + filePath.replace(/\\/g, '/'));
            videoSrc = fileUrl;
            
            const fileName = filePath.split('\\').pop().split('/').pop();
            currentMeta = detectVideoMetadata(fileName);
            document.getElementById('videoTitle').textContent = currentMeta.displayTitle;
            
            openLocalFile(fileUrl, filePath);
            resetSubtitles();
        });
    }

    // Remote stream handed off from the Chrome extension via echoplay://open?url=...
    if (window.electronAPI && typeof window.electronAPI.onOpenExternalUrl === 'function') {
        window.electronAPI.onOpenExternalUrl(async (data) => {
            if (!data || !data.url) return;
            lightsDown();
            document.getElementById('bigPlayBtn').style.display = 'none';
            currentLocalVideoPath = '';
            resetFreezeWatch();
            videoSrc = externalStream = data.url;
            currentMeta = detectVideoMetadata(data.title || data.url);
            document.getElementById('videoTitle').textContent = currentMeta.displayTitle;
            updateTrackMenus(null, '');
            resetSubtitles();
            // The extension knows HLS by its Content-Type too: many stream URLs don't end in .m3u8
            loadMediaSource(data.url, '', data.type === 'hls');
            showFeedback('<i class="ph-bold ph-globe"></i> Tarayıcıdan açıldı: ' + escapeHtml(currentMeta.displayTitle), window.innerWidth / 2);
            if (data.ytSub) {
                try {
                    const vtt = SubtitleEngine.youtubeJson3ToVtt(await (await fetch(data.ytSub)).json());
                    if (videoSrc === data.url && vtt) {
                        applySubtitle(vtt, data.ytSubLabel || 'Türkçe');
                        currentSubtitleMode = 'auto';
                    }
                } catch {}
            }
        });
    }

    // Desktop: probe first, then either play the file directly or through the ffmpeg transmux stream
    let activeTransmux = null;
    let transmuxDead = false;   // the stream's fetch failed (see visibilitychange below)
    let lastTransmuxRetry = 0;
    const AV1_STREAM = 'video/mp4; codecs="av01.0.08M.10, mp4a.40.2"';
    // hev1: the sample entry ffmpeg's mp4 muxer writes for a copied HEVC stream
    const HEVC_STREAM = 'video/mp4; codecs="hev1.1.6.L150.90, mp4a.40.2"';
    function startTransmux(filePath, meta, audioIndex, start = 0) {
        setQualityLevels([]);
        // AV1 is copied into the stream; where MSE can't take it, it is re-encoded like other codecs
        const av1 = meta.videoCodec === 'av1' && !meta.needsVideoTranscode;
        if (av1 && !(window.MediaSource && MediaSource.isTypeSupported(AV1_STREAM))) meta.needsVideoTranscode = true;
        // HEVC is copied only on Android (stream-server videoNeedsTranscode), the same way as AV1
        const hevc = meta.videoCodec === 'hevc' && !meta.needsVideoTranscode;
        if (hevc && !(window.MediaSource && MediaSource.isTypeSupported(HEVC_STREAM))) meta.needsVideoTranscode = true;
        if (meta.videoUnsupported && meta.needsVideoTranscode) showFeedback('<i class="ph-bold ph-warning"></i> Bu videonun görüntüsü bu cihazda çözülemiyor', window.innerWidth / 2);
        activeTransmux = MediaStreamAdapter.loadTransmux(video, {
            duration: meta.duration,
            videoEnd: meta.videoEnd,
            audioIndex,
            audioOnly: !meta.videoCodec,
            start,
            videoType: meta.needsVideoTranscode ? undefined : av1 ? AV1_STREAM : hevc ? HEVC_STREAM : undefined,
            getUrl: (start, audio) => window.electronAPI.getTransmuxStreamUrl(filePath, audio, start, meta.needsVideoTranscode, window.echoAudioDelay || 0),
            onError: () => {
                // Desktop: start the stream again from here once; only a second failure soon after is shown
                if (!document.hidden && Date.now() - lastTransmuxRetry > 30000) {
                    lastTransmuxRetry = Date.now();
                    console.warn('[EchoPlay] Akış hatası, oynatma hattı yeniden kuruluyor:', video.currentTime.toFixed(1));
                    rebuildPipeline(video.currentTime);
                    return;
                }
                transmuxDead = true;
                showFeedback('<i class="ph-bold ph-warning"></i> Canlı çözümleme durdu', window.innerWidth / 2);
            }
        });
        transmuxDead = false;
        return activeTransmux;
    }
    // Back from the background (Android may stop Node's ffmpeg meanwhile): a dead stream is fetched
    // again from where the video stands
    document.addEventListener('visibilitychange', () => {
        if (document.hidden || !transmuxDead || !activeTransmux) return;
        transmuxDead = false;
        if (!activeTransmux.restart()) rebuildPipeline(video.currentTime);
    });

    async function openLocalFile(url, filePath) {
        activeTransmux = null;
        resetFreezeWatch();
        // Now, not after the probe: a file ffprobe can't read must not keep the previous file's path
        currentLocalVideoPath = filePath;
        const meta = await window.electronAPI.probeMedia(filePath).catch(e => { console.warn('[EchoPlay] Probe hatası:', e); return null; });
        if (currentLocalVideoPath !== filePath) return;
        updateTrackMenus(meta, filePath);   // null meta: no tracks, rather than the previous file's
        if (meta && meta.needsTransmux) {
            startTransmux(filePath, meta, 0);
            // Only the picture's re-encoding is worth a word (it costs CPU and a slower start); a converted
            // sound track plays like any other
            if (meta.needsVideoTranscode) showFeedback('<i class="ph-bold ph-lightning"></i> Video canlı dönüştürülüyor...', window.innerWidth / 2);
            return;
        }
        loadMediaSource(url, filePath);
        // Codecs the probe calls playable can still fail in Chromium's own demuxer (e.g. AAC in some
        // MKVs: "Failed to send audio packet for decoding"). ffmpeg reads anything: fall back to its stream.
        if (meta && meta.duration > 0) {
            video.addEventListener('error', () => {
                if (currentLocalVideoPath !== filePath || activeTransmux || !video.error || video.error.code < 3) return;
                console.warn('[EchoPlay] Doğrudan oynatılamadı, ffmpeg akışına geçiliyor:', video.error.message);
                // Re-encode the picture too unless only the audio failed (ffmpeg always re-encodes audio)
                meta.needsVideoTranscode = meta.needsVideoTranscode || !/audio/i.test(video.error.message || '');
                startTransmux(filePath, meta, 0);
                showFeedback('<i class="ph-bold ph-lightning"></i> Video canlı çözümleniyor...', window.innerWidth / 2);
            }, { once: true });
        }
    }

    // YARDIMCI FONKSİYON: HLS ve Normal Video Ayrımı
    function loadMediaSource(url, localFilePath = '', isHls = false) {
        activeTransmux = null;
        setQualityLevels([]);
        MediaStreamAdapter.load(video, url, localFilePath, {
            isHls,
            onFeedback: (html) => showFeedback(html, window.innerWidth / 2),
            onManifestParsed: (levels) => onHlsManifest(null, { levels }),
            onAudioTracks: onHlsAudioTracks
        });
    }

    // A master with separate audio (dub / original): offer the choice, and start on the language picked before
    function onHlsAudioTracks(tracks, hls) {
        if (window.hlsInstance !== hls) return;
        const audio = tracks.map((t, i) => ({ title: t.name || '', language: t.lang || '', isSupported: true, audioIndex: i, hls: true }));
        updateTrackMenus({ audioTracks: audio, subtitleTracks: [] }, currentLocalVideoPath);
        // hls.js starts on the playlist's DEFAULT rendition (often the dub)
        activeAudioTrackIndex = Math.max(0, hls.audioTrack);
        document.querySelectorAll('#audioTracksList .menu-btn').forEach((b, i) => b.classList.toggle('active', i === activeAudioTrackIndex));
        const pref = window.preferredAudioTrack && preferredAudioTrack(audio);
        if (pref) switchAudioTrack(pref, audio.indexOf(pref), true);
    }
    
    // Kalite only picks between the renditions an HLS source offers; it can't add detail.
    // Every other source has one rendition, so the tab is hidden and the list emptied on each load.
    function setQualityLevels(levels) {
        const list = document.getElementById('qualityList');
        list.innerHTML = '';
        tabQuality.hidden = levels.length < 2;
        if (tabQuality.hidden) {
            if (tabQuality.classList.contains('active')) tabSpeed.click();
            return;
        }
        const hls = window.hlsInstance;
        const label = (l) => {
            const kbps = Math.round(l.bitrate / 1000) + ' kbps';
            if (!l.height) return kbps;
            return levels.filter(x => x.height === l.height).length > 1 ? `${l.height}p · ${kbps}` : `${l.height}p`;
        };
        const add = (text, level, active) => {
            const b = document.createElement('button');
            b.className = 'menu-btn' + (active ? ' active' : '');
            b.textContent = text;
            b.onclick = () => { hls.currentLevel = level; updateQualityMenu(b); };
            list.appendChild(b);
            return b;
        };
        const auto = add('Otomatik', -1, hls.manualLevel < 0);
        levels.map((l, i) => i)
            .sort((a, b) => (levels[b].height || 0) - (levels[a].height || 0) || levels[b].bitrate - levels[a].bitrate)
            .forEach(i => add(label(levels[i]), i, hls.manualLevel === i));
        // Show what Otomatik is playing right now
        hls.on(Hls.Events.LEVEL_SWITCHED, (e, d) => { auto.textContent = hls.manualLevel < 0 ? `Otomatik · ${label(levels[d.level])}` : 'Otomatik'; });
    }

    function onHlsManifest(event, data) {
        setQualityLevels(data.levels);
        video.play().catch(e => console.log('HLS Oynatma hatası:', e));
    }

    resetIdleTimer();

    // Delegated handlers for the data-* buttons (no inline handlers: extension CSP).
    // Capture phase, because the menus stop click propagation.
    document.addEventListener('click', (e) => {
        const sub = e.target.closest('[data-sub-mode]');
        if (sub) { setSubtitleMode(sub.dataset.subMode, sub); return; }
        const speed = e.target.closest('[data-speed]');
        if (speed) { changeSpeed(parseFloat(speed.dataset.speed), speed); return; }
    }, true);
