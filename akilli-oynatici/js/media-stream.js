/**
 * MediaStreamAdapter - EchoPlay Birleşik Medya Akış Adaptörü
 * HLS (.m3u8) yayın çözücü, akıllı medya hata kurtarma (recoverMediaError)
 * ve yerel dosya M3U8 IPC okumasını şeffaf bir arayüz arkasında toplar.
 */
(function(window) {
    'use strict';

    function attachHlsErrorRecovery(hls, onFeedback) {
        let retrying = false, recoveries = 0, lastRecovery = 0, unreadable = 0, played = false;
        hls.on(Hls.Events.BUFFER_APPENDED, () => { played = true; });
        hls.on(Hls.Events.FRAG_LOADED, () => { retrying = false; });
        hls.on(Hls.Events.ERROR, function(event, data) {
            // A codec hls.js doesn't know (MPEG-2) is no fatal error to it: it skips piece after piece in silence
            if (!data.fatal && !played && data.details === Hls.ErrorDetails.FRAG_PARSING_ERROR && data.frag?.type === 'main') {
                const pieces = hls.levels[data.frag.level]?.details?.fragments.length || 3;
                if (++unreadable < Math.min(3, pieces) * hls.levels.length) return;
                if (onFeedback) onFeedback('<i class="ph-bold ph-warning-circle"></i> Video formatı/codec desteklenmiyor');
                hls.destroy();
                return;
            }
            if (data.fatal) {
                switch (data.type) {
                    case Hls.ErrorTypes.NETWORK_ERROR:
                        console.warn('[MediaStreamAdapter] HLS Ağ Hatası:', data);
                        // The connection dropped mid-film: go on from here when it is back. A refusal (4xx) or a
                        // playlist that never loaded won't get better by asking again.
                        if (hls.levels.length && !(data.response && data.response.code >= 400 && data.response.code < 500)) {
                            if (!retrying && onFeedback) onFeedback('<i class="ph-bold ph-warning-circle"></i> Bağlantı koptu, yeniden deneniyor');
                            retrying = true;
                            setTimeout(() => { if (window.hlsInstance === hls) hls.startLoad(); }, 3000);
                            break;
                        }
                        if (onFeedback) onFeedback('<i class="ph-bold ph-warning-circle"></i> M3U8 ağ hatası (Erişim reddedildi)');
                        hls.destroy();
                        break;
                    case Hls.ErrorTypes.MEDIA_ERROR:
                        if (Date.now() - lastRecovery > 30000) recoveries = 0;
                        // No rendition this device can decode, or the same error right after every recovery
                        if (data.details === Hls.ErrorDetails.MANIFEST_INCOMPATIBLE_CODECS_ERROR || recoveries >= 3) {
                            if (onFeedback) onFeedback('<i class="ph-bold ph-warning-circle"></i> Video formatı/codec desteklenmiyor');
                            hls.destroy();
                            break;
                        }
                        console.log('[MediaStreamAdapter] HLS Medya Hatası kurtarılıyor...', data);
                        recoveries++;
                        lastRecovery = Date.now();
                        hls.recoverMediaError();
                        break;
                    default:
                        if (onFeedback) onFeedback('<i class="ph-bold ph-warning-circle"></i> HLS Hatası');
                        hls.destroy();
                        break;
                }
            }
        });
    }

    let sourceId = 0;
    function resetSource() {
        sourceId++;
        stopTransmux();
        window.hlsInstance?.destroy();
        window.hlsInstance = null;
        return sourceId;
    }

    function load(videoElement, url, localFilePath = '', callbacks = {}) {
        const isM3u8 = callbacks.isHls || url.toLowerCase().includes('.m3u8');
        const onFeedback = callbacks.onFeedback || function() {};
        const onManifestParsed = callbacks.onManifestParsed || function() {};
        const onAudioTracks = callbacks.onAudioTracks || function() {};

        const id = resetSource();

        if (isM3u8) {
            if (typeof Hls !== 'undefined' && Hls.isSupported()) {
                if (url.startsWith('file://') && window.electronAPI && typeof window.electronAPI.readLocalM3u8 === 'function') {
                    const filePath = localFilePath || decodeURIComponent(url.replace(/^file:(?:\/\/\/)?/, ''));
                    window.electronAPI.readLocalM3u8(filePath).catch(() => null).then(dataUri => {
                        if (id === sourceId) setupHls(videoElement, dataUri || url, onManifestParsed, onFeedback, onAudioTracks);
                    });
                } else {
                    setupHls(videoElement, url, onManifestParsed, onFeedback, onAudioTracks);
                }
            } else if (videoElement.canPlayType('application/vnd.apple.mpegurl')) {
                videoElement.src = url;
                videoElement.play().catch(e => console.log('[MediaStreamAdapter] Native HLS hatası:', e));
            }
        } else if (/^https?:/i.test(url)) {
            // Ask for CORS so Web Audio (night mode, speech scan) may read the sound. Most video hosts
            // don't send CORS headers and then the load fails outright: retry once without it.
            videoElement.crossOrigin = 'anonymous';
            videoElement.addEventListener('error', () => {
                if (id !== sourceId || videoElement.getAttribute('src') !== url || videoElement.crossOrigin === null) return;
                videoElement.removeAttribute('crossorigin');
                videoElement.src = url;
                videoElement.play().catch(() => {});
            }, { once: true });
            videoElement.src = url;
            videoElement.play().catch(e => console.log('[MediaStreamAdapter] Oynatma hatası:', e));
        } else {
            videoElement.removeAttribute('crossorigin');
            videoElement.src = url;
            if (window.echoHooks?.deferLocalPlay?.()) return;
            videoElement.play().catch(e => console.log('[MediaStreamAdapter] Oynatma hatası:', e));
        }
    }

    function setupHls(videoElement, sourceUrl, onManifestParsed, onFeedback, onAudioTracks) {
        const hls = new Hls();
        window.hlsInstance = hls;
        hls.loadSource(sourceUrl);
        hls.attachMedia(videoElement);
        hls.on(Hls.Events.MANIFEST_PARSED, function(event, data) {
            // Always the best rendition (tallest, then highest bitrate), not ABR's cautious start; Kalite can change it
            const best = data.levels.reduce((b, l, i) => ((l.height || 0) - (data.levels[b].height || 0) || l.bitrate - data.levels[b].bitrate) > 0 ? i : b, 0);
            if (data.levels.length > 1) hls.currentLevel = best;
            onManifestParsed(data.levels, hls);
        });
        // Alternate audio renditions of the master (#EXT-X-MEDIA: dub / original), in playlist order
        hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, function(event, data) { if (onAudioTracks) onAudioTracks(data.audioTracks, hls); });
        attachHlsErrorRecovery(hls, onFeedback);
    }

    // Live ffmpeg transmux streams are not seekable as progressive video, so they are fed
    // through MSE: duration comes from ffprobe, seeks inside the buffer are native, and a
    // seek outside it restarts ffmpeg at the target (the server keeps the original timeline).
    const AHEAD_MAX = 120;   // seconds buffered ahead before reading pauses
    const BEHIND_KEEP = 60;  // seconds kept behind the playhead

    let transmux = null;

    function stopTransmux() {
        if (!transmux) return;
        transmux.generation++;
        clearInterval(transmux.watchdog);
        transmux.controller && transmux.controller.abort();
        if (transmux.wakeReader) { transmux.wakeReader(); transmux.wakeReader = null; }
        if (transmux.resume) { transmux.resume(); transmux.resume = null; }
        transmux.video.removeEventListener('seeking', transmux.onSeeking);
        transmux.video.removeEventListener('timeupdate', transmux.onTimeUpdate);
        if (transmux.objectUrl) { URL.revokeObjectURL(transmux.objectUrl); transmux.objectUrl = null; }
        transmux = null;
    }

    // Seconds buffered ahead of t in the range that holds t. Ranges left over from an earlier
    // position don't count: after a backward seek they would stall reading forever.
    function bufferedAhead(sb, t) {
        for (let i = 0; i < sb.buffered.length; i++) {
            if (sb.buffered.start(i) <= t + 0.5 && sb.buffered.end(i) > t) return sb.buffered.end(i) - t;
        }
        return 0;
    }

    function isBuffered(sb, t) {
        for (let i = 0; i < sb.buffered.length; i++) {
            if (t >= sb.buffered.start(i) && t < sb.buffered.end(i) - 0.5) return true;
        }
        return false;
    }

    function waitIdle(sb) {
        return sb.updating ? new Promise(r => sb.addEventListener('updateend', r, { once: true })) : Promise.resolve();
    }

    // getUrl(startSeconds, audioIndex) -> Promise<string>
    function loadTransmux(videoElement, { duration, videoEnd = 0, audioIndex = 0, audioOnly = false, start = 0, videoType = 'video/mp4; codecs="avc1.640028, mp4a.40.2"', getUrl, onError }) {
        resetSource();

        const ms = new MediaSource();
        const objectUrl = URL.createObjectURL(ms);
        // pending: the start of a request whose data hasn't arrived yet
        const state = { video: videoElement, audioIndex, controller: null, sb: null, resume: null, generation: 0, objectUrl, pending: null };
        transmux = state;
        videoElement.src = objectUrl;

        async function feed(start) {
            const gen = ++state.generation;
            state.pending = start;
            if (state.controller) state.controller.abort();
            if (state.wakeReader) { state.wakeReader(); state.wakeReader = null; }
            if (state.resume) { state.resume(); state.resume = null; }
            state.controller = new AbortController();
            const sb = state.sb;
            await waitIdle(sb);
            if (gen !== state.generation) return;
            try { sb.abort(); } catch (e) {}
            try {
                const url = await getUrl(start, state.audioIndex);
                if (gen !== state.generation) return;
                const res = await fetch(url, { signal: state.controller.signal });
                if (!res.ok) throw new Error('HTTP ' + res.status);
                // Fragments always start at 0; place them at the source time the server reports
                const mediaStart = parseFloat(res.headers.get('X-Media-Start'));
                await waitIdle(sb);
                if (gen !== state.generation) return;   // a newer seek owns the buffer now
                // Anything appended while this request was in flight may have left a half-parsed
                // segment or a broken GOP from rapid seeks: reset parser and drop stale ranges first
                try { sb.abort(); } catch (e) {}
                if (sb.buffered.length) {
                    try { sb.remove(0, Infinity); await waitIdle(sb); } catch (e) {}
                }
                if (gen !== state.generation) return;
                sb.timestampOffset = isFinite(mediaStart) ? mediaStart : start;
                const reader = res.body.getReader();
                const COALESCE_BYTES = 256 * 1024;
                const MAX_BATCH_BYTES = 1024 * 1024;
                const MAX_QUEUE_BYTES = 2 * 1024 * 1024;
                const chunks = [];
                let queuedBytes = 0, readerDone = false, readError = null;
                let consumerWake = null, drainWake = null;
                const wakeConsumer = () => { if (consumerWake) { const w = consumerWake; consumerWake = null; w(); } };
                const wakeDrain = () => { if (drainWake) { const w = drainWake; drainWake = null; w(); } };
                state.wakeReader = () => { wakeConsumer(); wakeDrain(); };

                (async () => {
                    try {
                        for (;;) {
                            const { done, value } = await reader.read();
                            if (done || gen !== state.generation) { readerDone = true; wakeConsumer(); break; }
                            for (let offset = 0; offset < value.byteLength;) {
                                while (queuedBytes >= MAX_QUEUE_BYTES && gen === state.generation && !readerDone) {
                                    await new Promise(r => { drainWake = r; });
                                }
                                if (gen !== state.generation || readerDone) return;
                                const chunk = value.subarray(offset, offset + MAX_QUEUE_BYTES - queuedBytes);
                                chunks.push(chunk);
                                queuedBytes += chunk.byteLength;
                                offset += chunk.byteLength;
                                wakeConsumer();
                            }
                        }
                    } catch (err) {
                        readError = err;
                        readerDone = true;
                        wakeConsumer();
                    }
                })();

                try {
                    for (;;) {
                        while (!chunks.length && !readerDone && gen === state.generation) {
                            await new Promise(r => { consumerWake = r; });
                        }
                        if (readError) throw readError;
                        if (!chunks.length || gen !== state.generation) break;

                        // Coalesce small localhost fMP4 chunks once steady buffer is established (zero delay on first frame/seek)
                        if (!readerDone && state.pending === null && queuedBytes < COALESCE_BYTES
                            && bufferedAhead(sb, videoElement.currentTime) >= 2) {
                            await new Promise(r => {
                                const timer = setTimeout(() => { if (consumerWake === check) consumerWake = null; r(); }, 25);
                                const check = () => {
                                    if (queuedBytes >= COALESCE_BYTES || readerDone || gen !== state.generation) {
                                        clearTimeout(timer);
                                        consumerWake = null;
                                        r();
                                    } else {
                                        consumerWake = check;
                                    }
                                };
                                consumerWake = check;
                            });
                            if (readError) throw readError;
                            if (!chunks.length || gen !== state.generation) break;
                        }

                        let value;
                        if (chunks.length === 1 && chunks[0].byteLength <= MAX_BATCH_BYTES) {
                            value = chunks.shift();
                        } else {
                            let take = 0, total = 0;
                            while (take < chunks.length && (take === 0 || total + chunks[take].byteLength <= MAX_BATCH_BYTES)) {
                                total += chunks[take].byteLength;
                                take++;
                            }
                            if (take === 1) {
                                const big = chunks.shift();
                                value = big.subarray(0, MAX_BATCH_BYTES);
                                if (big.byteLength > MAX_BATCH_BYTES) chunks.unshift(big.subarray(MAX_BATCH_BYTES));
                            } else {
                                value = new Uint8Array(total);
                                let offset = 0;
                                for (let i = 0; i < take; i++) {
                                    value.set(chunks[i], offset);
                                    offset += chunks[i].byteLength;
                                }
                                chunks.splice(0, take);
                            }
                        }
                        queuedBytes -= value.byteLength;
                        if (queuedBytes < MAX_QUEUE_BYTES) wakeDrain();

                        await waitIdle(sb);
                        // Throttle: don't decode the whole file into memory
                        while (gen === state.generation && bufferedAhead(sb, videoElement.currentTime) > AHEAD_MAX) {
                            await new Promise(r => { state.resume = r; });
                        }
                        if (gen !== state.generation) break;
                        const behind = videoElement.currentTime - BEHIND_KEEP;
                        if (sb.buffered.length && sb.buffered.start(0) < behind - 5) {
                            await waitIdle(sb);
                            if (gen !== state.generation) break;
                            sb.remove(0, behind);
                            await waitIdle(sb);
                        }
                        // AHEAD_MAX counts seconds, the browser's buffer limit (~150 MB in Chromium) counts bytes:
                        // on a high-bitrate file it fills first. Free what is behind, else wait for playback to move.
                        while (gen === state.generation) {
                            try { sb.appendBuffer(value); state.lastAppend = Date.now(); break; } catch (e) {
                                if (e.name !== 'QuotaExceededError') throw e;
                                // remove() also drops frames up to the next keyframe after its end: a 2 s margin
                                // cut into the playing GOP (4 s keyframes in a 1440p episode), froze the picture and
                                // set off a pipeline rebuild every ~9 s. Stay one long GOP (~10 s) behind.
                                const keep = videoElement.currentTime - 15;
                                if (sb.buffered.length && sb.buffered.start(0) < keep) { sb.remove(0, keep); await waitIdle(sb); }
                                else await new Promise(r => { state.resume = r; });
                            }
                        }
                        await waitIdle(sb);
                        if (gen === state.generation && state.pending !== null && sb.buffered.length && sb.buffered.end(sb.buffered.length - 1) > state.pending) {
                            state.pending = null;   // buffered past target, not only the init segment or earlier GOP
                        }
                    }
                } finally {
                    if (!readerDone) reader.cancel().catch(() => {});
                    readerDone = true;
                    wakeDrain();
                    if (gen === state.generation) state.wakeReader = null;
                }
                await waitIdle(sb);
                if (gen === state.generation) state.pending = null;
                // ffmpeg reached the file's end. The probed duration can run seconds past the last frame (an MKV's
                // length counts its subtitle/audio tail: 25:03 for a picture ending at 25:00); with a 1 s margin the
                // stream never ended and the player sat buffering at the end. A cut far before the end is a failure.
                // videoEnd: where the picture really stops (24:58 in a 25:11 file); the buffer ends with the shortest track.
                const end = await videoEnd || duration;
                if (gen === state.generation && ms.readyState === 'open' &&
                    sb.buffered.length && end - sb.buffered.end(sb.buffered.length - 1) < 10) {
                    ms.endOfStream();
                }
            } catch (e) {
                if (gen === state.generation) state.pending = null;
                if (e.name !== 'AbortError' && gen === state.generation) {
                    // As text: the log file (main.js) gets only the message string, not the error object
                    console.warn('[MediaStreamAdapter] Transmux akış hatası:', `${e && e.name}: ${e && e.message}`,
                        'at', videoElement.currentTime.toFixed(1), 'video error:', videoElement.error ? videoElement.error.message : 'none');
                    onError && onError(e);
                }
            }
        }

        state.onSeeking = () => {
            if (state.resume) { state.resume(); state.resume = null; }
            const t = videoElement.currentTime;
            // A request for about this spot is still coming: a second seek there (resume + audio switch both seek
            // on load) would only restart ffmpeg. Its first keyframe can land a little after its start.
            if (state.pending !== null && t > state.pending - 1 && t < state.pending + 3) return;
            if (!isBuffered(state.sb, t)) feed(t);
        };
        state.onTimeUpdate = () => {
            if (state.resume) { state.resume(); state.resume = null; }
        };
        // The waits above wake on timeupdate, which stops once playback runs out of data: a dialog skip near
        // the end of a 1440p episode left the reader waiting and the picture loading forever (32:47 of 33:23).
        // Wake them every second; if playback still starves with nothing appended, fetch again from here.
        state.lastAppend = Date.now();
        let starvedSince = 0;
        state.watchdog = setInterval(() => {
            if (state.resume) { state.resume(); state.resume = null; }
            const v = videoElement;
            if (!state.sb || v.paused || v.seeking || v.ended || v.readyState >= 3) { starvedSince = 0; return; }
            starvedSince = starvedSince || Date.now();
            // A request that is still starting (ffmpeg spin-up, a video transcode) gets longer
            const limit = state.pending !== null ? 20000 : 5000;
            if (Date.now() - starvedSince > limit && Date.now() - state.lastAppend > limit) {
                starvedSince = 0;
                console.warn('[MediaStreamAdapter] Akış takıldı, yeniden başlatılıyor:', v.currentTime);
                feed(v.currentTime);
            }
        }, 1000);

        ms.addEventListener('sourceopen', () => {
            if (transmux !== state) return;
            if (duration > 0) ms.duration = duration;
            try { state.sb = ms.addSourceBuffer(audioOnly ? 'audio/mp4; codecs="mp4a.40.2"' : videoType); }
            catch (e) { onError?.(e); return; }
            videoElement.addEventListener('seeking', state.onSeeking);
            videoElement.addEventListener('timeupdate', state.onTimeUpdate);
            feed(start);
            videoElement.play().catch(() => {});
        }, { once: true });

        return {
            // Switch audio track from the current position; already-buffered old audio ahead is dropped
            async setAudioIndex(idx) {
                state.audioIndex = idx;
                if (!state.sb) return;
                const gen = ++state.generation;
                const t = videoElement.currentTime;
                state.pending = t;
                if (state.controller) state.controller.abort();
                if (state.wakeReader) { state.wakeReader(); state.wakeReader = null; }
                if (state.resume) { state.resume(); state.resume = null; }
                await waitIdle(state.sb);
                if (gen !== state.generation) return;
                try { state.sb.abort(); } catch (e) {}
                if (state.sb.buffered.length) { state.sb.remove(0, Infinity); await waitIdle(state.sb); }
                if (gen !== state.generation) return;
                feed(t);
            },
            // The stream died (Node/ffmpeg gone while the app was in the background): fetch again from
            // the current position. false: the MediaSource itself is gone, the caller must reload.
            restart() {
                if (ms.readyState !== 'open' || !state.sb) return false;
                this.setAudioIndex(state.audioIndex);
                return true;
            }
        };
    }

    window.MediaStreamAdapter = {
        load,
        loadTransmux,
        stopTransmux
    };

})(typeof window !== 'undefined' ? window : globalThis);
