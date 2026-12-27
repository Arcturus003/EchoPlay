/**
 * SpeechSyncEngine - EchoPlay Akıllı Ses Senkronizasyonu ve VAD Motoru
 * Web Audio API bandpass filtreleme (300Hz-3400Hz), hece tespiti,
 * donma korumalı seek taraması ve reaktif VAD gösterge döngüsünü kapsüller.
 */
(function(window) {
    'use strict';

    let audioCtx = null;
    let audioSourceNode = null;
    let speakerGainNode = null;
    let vocalFilter = null;
    let nightCompressor = null;
    let nightMode = false;
    let boost = 1;          // volume above 100%, applied on top of the night-mode makeup gain
    let limiter = null;
    const EQ_FREQS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
    let eqGains = EQ_FREQS.map(() => 0);
    let eqFilters = [];
    let audioAnalyser = null;
    let isAudioEngineInitialized = false;

    let vadBuffer = null;
    let isVadMonitoring = false;
    let isMuted = false;
    let isScanningSpeech = false;

    function safeDisconnect(node) {
        if (!node) return;
        try { node.disconnect(); } catch (e) {}
    }

    // Short-circuit inactive Web Audio DSP blocks: when EQ is flat, Night Mode is off, Boost is 1x and
    // VAD/speech scan isn't running, audioSourceNode routes straight to destination with 0 DSP overhead.
    function rewireGraph() {
        if (!isAudioEngineInitialized || !audioCtx || !audioSourceNode) return;
        safeDisconnect(audioSourceNode);
        for (const f of eqFilters) safeDisconnect(f);
        safeDisconnect(nightCompressor);
        safeDisconnect(speakerGainNode);
        safeDisconnect(limiter);
        safeDisconnect(vocalFilter);

        const eqActive = eqGains.some(g => g !== 0);
        const gainVal = isMuted ? 0 : (nightMode ? 2.2 : 1) * boost;
        const needGain = isMuted || Math.abs(gainVal - 1) > 0.001;
        const needLimiter = !isMuted && (nightMode || boost > 1 || eqGains.some(g => g > 0));
        const needAnalysis = isVadMonitoring || isScanningSpeech;

        let head = audioSourceNode;
        if (eqActive) {
            for (const f of eqFilters) {
                if (Math.abs(f.gain.value) > 0.005) {
                    head.connect(f);
                    head = f;
                }
            }
        }
        if (nightMode) {
            head.connect(nightCompressor);
            head = nightCompressor;
        }
        if (needGain) {
            speakerGainNode.gain.value = gainVal;
            head.connect(speakerGainNode);
            head = speakerGainNode;
        }
        if (needLimiter) {
            head.connect(limiter);
            head = limiter;
        }
        head.connect(audioCtx.destination);

        if (needAnalysis) {
            audioSourceNode.connect(vocalFilter);
            vocalFilter.connect(audioAnalyser);
        }
    }

    function init(videoElement) {
        if (isAudioEngineInitialized && audioCtx && audioCtx.state === 'running') return true;
        // A video from another site loaded without CORS plays fine, but routed through Web Audio
        // it turns silent. Refuse instead of muting the film; callers fall back or report it.
        const src = videoElement.currentSrc || '';
        if (!audioCtx && /^https?:/i.test(src) && videoElement.crossOrigin === null && new URL(src).origin !== location.origin) return false;
        try {
            const AudioContextClass = window.AudioContext || window.webkitAudioContext;
            if (!AudioContextClass) return false;

            if (!audioCtx) {
                audioCtx = new AudioContextClass();
                audioSourceNode = audioCtx.createMediaElementSource(videoElement);

                // İnsan sesi için bandpass filtreleme (300Hz - 3400Hz)
                vocalFilter = audioCtx.createBiquadFilter();
                vocalFilter.type = 'bandpass';
                vocalFilter.frequency.value = 1000;
                vocalFilter.Q.value = 1.0;

                // Spektrum Analizörü
                audioAnalyser = audioCtx.createAnalyser();
                audioAnalyser.fftSize = 512;
                audioAnalyser.smoothingTimeConstant = 0.2;

                // Hoparlör ses kontrolü (Tarama sırasında cızırtıyı engellemek için)
                speakerGainNode = audioCtx.createGain();
                speakerGainNode.gain.value = 1;

                // Gece modu: yüksek sesleri bastırıp kısıkları öne çıkaran kompresör (varsayılan devre dışı)
                nightCompressor = audioCtx.createDynamicsCompressor();
                nightCompressor.threshold.value = -40;
                nightCompressor.knee.value = 20;
                nightCompressor.ratio.value = 8;
                nightCompressor.attack.value = 0.005;
                nightCompressor.release.value = 0.25;

                // 10-band octave equalizer (31 Hz .. 16 kHz), all peaking: a shelf only reaches half its gain
                // at its own frequency, so the end sliders would read +12 and give +6
                eqFilters = EQ_FREQS.map((freq, i) => {
                    const f = audioCtx.createBiquadFilter();
                    f.type = 'peaking';
                    f.frequency.value = freq;
                    f.Q.value = 1.4;
                    f.gain.value = eqGains[i] || 0;
                    return f;
                });

                // Limiter after the gain: a boosted or night-mode signal stays below clipping
                limiter = audioCtx.createDynamicsCompressor();
                limiter.threshold.value = -1;
                limiter.knee.value = 0;
                limiter.ratio.value = 20;
                limiter.attack.value = 0.002;
                limiter.release.value = 0.1;

                isAudioEngineInitialized = true;
                if (eqGains.some(g => g !== 0)) applyEqGains();
                else rewireGraph();
            }

            if (audioCtx && audioCtx.state === 'suspended') {
                audioCtx.resume();
            }
            return true;
        } catch (e) {
            console.warn("[SpeechSyncEngine] Web Audio başlatılamadı:", e);
            return false;
        }
    }

    function getInstantAudioEnergy() {
        if (!audioAnalyser) return 0;
        if (!vadBuffer || vadBuffer.length !== audioAnalyser.frequencyBinCount) {
            vadBuffer = new Uint8Array(audioAnalyser.frequencyBinCount);
        }
        audioAnalyser.getByteFrequencyData(vadBuffer);
        let sum = 0;
        for (let i = 0; i < vadBuffer.length; i++) sum += vadBuffer[i];
        return sum / vadBuffer.length;
    }

    let vadRafId = 0;

    function monitorVAD(videoElement, indicatorElement, isDialogSkipMode) {
        vadRafId = 0;
        if (!isVadMonitoring || !isDialogSkipMode || !audioAnalyser || videoElement.paused) {
            if (isVadMonitoring) { isVadMonitoring = false; rewireGraph(); }
            if (indicatorElement) indicatorElement.style.display = (isVadMonitoring && isDialogSkipMode) ? 'block' : 'none';
            return;
        }
        const energy = getInstantAudioEnergy();
        if (indicatorElement) {
            indicatorElement.style.display = 'block';
            if (energy > 20) {
                indicatorElement.style.background = '#f4efe6';   // speech heard
            } else {
                indicatorElement.style.background = 'rgba(244, 239, 230, 0.25)';
            }
        }
        vadRafId = requestAnimationFrame(() => monitorVAD(videoElement, indicatorElement, isDialogSkipMode));
    }

    function startVAD(videoElement, indicatorElement, isDialogSkipMode) {
        if (isDialogSkipMode && audioAnalyser && !videoElement.paused && !isVadMonitoring) {
            isVadMonitoring = true;
            rewireGraph();
            vadRafId = requestAnimationFrame(() => monitorVAD(videoElement, indicatorElement, isDialogSkipMode));
        } else if (!isDialogSkipMode && indicatorElement) {
            stopVAD(indicatorElement);
        }
    }

    function stopVAD(indicatorElement) {
        const was = isVadMonitoring;
        isVadMonitoring = false;
        if (vadRafId) { cancelAnimationFrame(vadRafId); vadRafId = 0; }
        if (was) rewireGraph();
        if (indicatorElement) indicatorElement.style.display = 'none';
    }

    // Probes the audio every 1.5 s (played muted at 4x) until a speech-like burst is found.
    // Returns { time } for speech, { time, edge: true } at the start/end of the video, or { time: null }.
    // Leaves the playhead where the scan stopped; the caller decides where to go.
    // changed(): true once the element holds another video; the scan then stops without seeking it.
    async function findSpeech(videoElement, startTime, step, maxSeconds, changed = () => false) {
        if (!init(videoElement)) return { time: null };
        const wasRate = videoElement.playbackRate;
        isScanningSpeech = true;
        setMuted(true);
        videoElement.playbackRate = 4;
        try {
            await videoElement.play().catch(() => {});
            let probe = startTime;
            const maxIter = Math.min(100, Math.floor(maxSeconds / Math.abs(step)));
            for (let i = 0; i < maxIter; i++) {
                if (changed()) return { time: null };
                probe += step;
                if (probe <= 0) return { time: 0, edge: true };
                if (probe >= videoElement.duration) return { time: videoElement.duration, edge: true };

                videoElement.currentTime = probe;
                // Deadlock koruması: seeked event'ine 1.2s timeout
                await Promise.race([
                    new Promise(r => videoElement.addEventListener('seeked', r, { once: true })),
                    new Promise(r => setTimeout(r, 1200))
                ]);
                await new Promise(r => setTimeout(r, 40));

                if (getInstantAudioEnergy() > 18) {
                    // Hece düşüşü (Syllable Drop) analizi ile müzik ve gürültü filtreleme
                    const energies = [];
                    for (let j = 0; j < 25; j++) {
                        energies.push(getInstantAudioEnergy());
                        await new Promise(r => setTimeout(r, 20));
                    }
                    const avg = energies.reduce((a, b) => a + b, 0) / energies.length;
                    let drops = 0;
                    for (let k = 1; k < energies.length; k++) {
                        if (energies[k - 1] > avg && energies[k] < avg * 0.7) drops++;
                    }
                    if (drops >= 1) return { time: probe };
                }
            }
            return { time: null };
        } finally {
            videoElement.playbackRate = wasRate;
            isScanningSpeech = false;
            setMuted(false);   // keeps the night-mode gain, unlike a plain gain = 1
        }
    }

    async function findFirstDialogue(videoElement, startTime, maxSeconds = 180, changed = () => false) {
        const originalTime = videoElement.currentTime;
        const wasPlaying = !videoElement.paused;
        let found = { time: null };
        try {
            found = await findSpeech(videoElement, startTime, 1.5, maxSeconds, changed);
        } catch (err) {
            console.error("[SpeechSyncEngine] Diyalog arama hatası:", err);
        } finally {
            if (!changed()) {
                videoElement.currentTime = originalTime;
                if (wasPlaying) await videoElement.play().catch(() => {});
                else videoElement.pause();
            }
        }
        return found.edge ? null : found.time;
    }

    // Muted wins over night-mode makeup gain
    function setMuted(muted) {
        isMuted = !!muted;
        if (speakerGainNode) speakerGainNode.gain.value = isMuted ? 0 : (nightMode ? 2.2 : 1) * boost;
        rewireGraph();
    }

    // 1..2: louder than the element's own 100%. Needs the Web Audio chain (false when it can't start)
    function setBoost(videoElement, factor) {
        if (factor > 1 && !init(videoElement)) return false;
        boost = factor;
        setMuted(false);
        return true;
    }

    function setNightMode(videoElement, on) {
        if (!on && !isAudioEngineInitialized) { nightMode = false; return true; }
        if (!init(videoElement)) return false;
        nightMode = !!on;
        setMuted(false);
        return true;
    }

    function setEQ(videoElement, gains) {
        const next = EQ_FREQS.map((_, i) => Math.max(-12, Math.min(12, Number(gains && gains[i]) || 0)));
        const active = next.some(g => g !== 0);
        if (!active && !isAudioEngineInitialized) {
            eqGains = next;
            return true;
        }
        if (!init(videoElement)) return false;
        eqGains = next;
        applyEqGains();
        return true;
    }

    // Neighbouring octave bands overlap (a +12 dB band adds ~2.5 dB to the next one), so the filters get
    // corrected gains: a few Jacobi steps until the summed response at every band centre is what the
    // sliders say. Limited to ±18 dB per filter.
    function applyEqGains() {
        const set = eqGains.slice();
        for (let i = 0; i < eqFilters.length; i++) eqFilters[i].gain.value = set[i];
        if (!eqGains.some(g => g !== 0)) {
            rewireGraph();
            return;
        }
        for (let step = 0; step < 12; step++) {
            const got = eqResponse(EQ_FREQS);
            let worst = 0;
            for (let i = 0; i < set.length; i++) {
                const err = eqGains[i] - got[i];
                worst = Math.max(worst, Math.abs(err));
                set[i] = Math.max(-18, Math.min(18, set[i] + err));
                eqFilters[i].gain.value = set[i];
            }
            if (worst < 0.05) break;
        }
        rewireGraph();
    }

    // Combined EQ gain in dB at each frequency, from the live filters (null before the engine starts)
    function eqResponse(freqs) {
        if (!eqFilters.length) return null;
        const f = Float32Array.from(freqs), mag = new Float32Array(f.length), ph = new Float32Array(f.length);
        const db = new Float64Array(f.length);
        for (const flt of eqFilters) {
            flt.getFrequencyResponse(f, mag, ph);
            for (let i = 0; i < f.length; i++) db[i] += 20 * Math.log10(mag[i]);
        }
        return Array.from(db);
    }

    window.SpeechSyncEngine = {
        eqResponse,
        init,
        getInstantAudioEnergy,
        setMuted,
        setBoost,
        setNightMode,
        setEQ,
        EQ_FREQS,
        startVAD,
        stopVAD,
        findSpeech,
        findFirstDialogue
    };

})(typeof window !== 'undefined' ? window : globalThis);
