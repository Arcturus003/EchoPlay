/**
 * VideoEnhancer - draws the video through WebGL at screen resolution: a bicubic (Catmull-Rom) upscale,
 * then contrast-adaptive sharpening (after AMD FidelityFX CAS, MIT). Keeps object-fit (zoom modes).
 * The canvas covers the <video>, so native subtitle cues would be hidden: they are drawn in a div instead.
 */
(function (window) {
    'use strict';

    const VS = `attribute vec2 p; varying vec2 uv;
        void main() { uv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;

    // Catmull-Rom with 9 bilinear taps (Jiménez's trick); src = texture size in pixels
    const FS_UPSCALE = `precision highp float; varying vec2 uv; uniform sampler2D t; uniform vec2 src;
        void main() {
            vec2 pos = uv * src, c = floor(pos - 0.5) + 0.5, f = pos - c;
            vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
            vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f)), w3 = f * f * (-0.5 + 0.5 * f);
            vec2 w12 = w1 + w2, o12 = w2 / w12;
            vec2 t0 = (c - 1.0) / src, t3 = (c + 2.0) / src, t12 = (c + o12) / src;
            vec4 r = texture2D(t, vec2(t0.x, t0.y)) * w0.x * w0.y + texture2D(t, vec2(t12.x, t0.y)) * w12.x * w0.y + texture2D(t, vec2(t3.x, t0.y)) * w3.x * w0.y
                   + texture2D(t, vec2(t0.x, t12.y)) * w0.x * w12.y + texture2D(t, vec2(t12.x, t12.y)) * w12.x * w12.y + texture2D(t, vec2(t3.x, t12.y)) * w3.x * w12.y
                   + texture2D(t, vec2(t0.x, t3.y)) * w0.x * w3.y + texture2D(t, vec2(t12.x, t3.y)) * w12.x * w3.y + texture2D(t, vec2(t3.x, t3.y)) * w3.x * w3.y;
            gl_FragColor = vec4(clamp(r.rgb, 0.0, 1.0), 1.0);
        }`;

    // CAS: sharpen less where local contrast is already high, so edges don't ring and noise isn't boosted
    const FS_CAS = `precision highp float; varying vec2 uv; uniform sampler2D t; uniform vec2 px; uniform float sharp;
        void main() {
            vec3 a = texture2D(t, uv + vec2(0.0, -px.y)).rgb, b = texture2D(t, uv + vec2(-px.x, 0.0)).rgb;
            vec3 c = texture2D(t, uv).rgb;
            vec3 d = texture2D(t, uv + vec2(px.x, 0.0)).rgb, e = texture2D(t, uv + vec2(0.0, px.y)).rgb;
            vec3 mn = min(min(min(a, b), min(d, e)), c), mx = max(max(max(a, b), max(d, e)), c);
            vec3 amp = sqrt(clamp(min(mn, 1.0 - mx) / max(mx, 1e-4), 0.0, 1.0));
            vec3 w = -amp / mix(8.0, 5.0, sharp);
            gl_FragColor = vec4(clamp((c + (a + b + d + e) * w) / (1.0 + 4.0 * w), 0.0, 1.0), 1.0);
        }`;

    let state = null;
    // currentSubtitleMode is the player script's global (a top-level let, not a window property)
    const subsOn = () => typeof currentSubtitleMode === 'undefined' || currentSubtitleMode !== 'off';

    function program(gl, fs) {
        const p = gl.createProgram();
        for (const [type, src] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, fs]]) {
            const s = gl.createShader(type);
            gl.shaderSource(s, src); gl.compileShader(s);
            if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
            gl.attachShader(p, s);
        }
        gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
        return p;
    }

    function texture(gl) {
        const t = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, t);
        for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
        return t;
    }

    // Where the picture sits inside the element for its object-fit, in canvas pixels
    function contentRect(video, w, h) {
        const vw = video.videoWidth, vh = video.videoHeight, fit = getComputedStyle(video).objectFit;
        if (fit === 'fill' || !vw || !vh) return { x: 0, y: 0, w, h };
        const s = (fit === 'cover' ? Math.max : Math.min)(w / vw, h / vh);
        const rw = Math.round(vw * s), rh = Math.round(vh * s);
        return { x: Math.round((w - rw) / 2), y: Math.round((h - rh) / 2), w: rw, h: rh };
    }

    function draw() {
        const { gl, video, canvas, up, cas, src, mid, fbo, sharp } = state;
        if (video.readyState < 2 || !video.videoWidth) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
        if (!w || !h) return;
        if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
        const r = contentRect(video, w, h);

        gl.bindTexture(gl.TEXTURE_2D, src);
        // Flip on upload: then the video and the intermediate texture share GL's bottom-up rows
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, video);   // throws SecurityError on a cross-origin video

        // Pass 1: upscale into a texture the size of the picture on screen
        gl.bindTexture(gl.TEXTURE_2D, mid);
        if (state.midW !== r.w || state.midH !== r.h) {
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, r.w, r.h, 0, gl.RGB, gl.UNSIGNED_BYTE, null);
            state.midW = r.w; state.midH = r.h;
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, mid, 0);
        gl.viewport(0, 0, r.w, r.h);
        gl.useProgram(up.p);
        gl.bindTexture(gl.TEXTURE_2D, src);
        gl.uniform2f(up.src, video.videoWidth, video.videoHeight);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

        // Pass 2: sharpen onto the canvas, letterboxed like object-fit
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, w, h);
        gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
        gl.viewport(r.x, h - r.y - r.h, r.w, r.h);
        gl.useProgram(cas.p);
        gl.bindTexture(gl.TEXTURE_2D, mid);
        gl.uniform2f(cas.px, 1 / r.w, 1 / r.h);
        gl.uniform1f(cas.sharp, sharp);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    function loop() {
        if (!state) return;
        try { draw(); } catch (e) { const fail = state.onFail; stop(); fail && fail(e); return; }
        renderCues();
        state.handle = state.video.requestVideoFrameCallback ? state.video.requestVideoFrameCallback(loop) : requestAnimationFrame(loop);
    }

    // Native cues render inside the <video>, under the canvas: hide them and draw the active ones here
    function renderCues() {
        const { video, cueBox, owned } = state;
        for (const t of video.textTracks) if (t.mode === 'showing') { t.mode = 'hidden'; owned.add(t); }
        const on = subsOn();
        const lines = [];
        if (on) for (const t of owned) if (t.mode === 'hidden') for (const c of (t.activeCues || [])) lines.push(c.text);
        const html = lines.join('\n').replace(/[&<>]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[ch]))
            .replace(/&lt;(\/?)(i|b|u)&gt;/g, '<$1$2>').replace(/&lt;[^&]*&gt;/g, '');
        const wrapped = html ? `<span>${html}</span>` : '';
        if (cueBox.innerHTML !== wrapped) cueBox.innerHTML = wrapped;
    }

    // level: 0..1 sharpening. onFail(error) runs when the browser refuses to read the video's pixels.
    function start(video, level, onFail) {
        if (state) { state.sharp = level; try { draw(); } catch {} return true; }
        const canvas = document.createElement('canvas');
        canvas.className = 'enhance-canvas';
        canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;';
        // preserveDrawingBuffer keeps the frame readable (screenshots, tests)
        const gl = canvas.getContext('webgl', { alpha: false, antialias: false, preserveDrawingBuffer: true });
        if (!gl) return false;
        const cueBox = document.createElement('div');
        cueBox.className = 'enhance-cues';
        try {
            const buf = gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, buf);
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
            const mk = (fs, names) => {
                const p = program(gl, fs), o = { p };
                gl.useProgram(p);
                const loc = gl.getAttribLocation(p, 'p');
                gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
                for (const n of names) o[n] = gl.getUniformLocation(p, n);
                return o;
            };
            state = { gl, video, canvas, cueBox, owned: new Set(), sharp: level, onFail,
                up: mk(FS_UPSCALE, ['src']), cas: mk(FS_CAS, ['px', 'sharp']),
                src: texture(gl), mid: texture(gl), fbo: gl.createFramebuffer(), midW: 0, midH: 0 };
        } catch (e) {
            console.warn('[VideoEnhancer]', e);
            state = null;
            return false;
        }
        // Right above the video: the ASS renderer, second subtitle and controls stay on top
        video.after(canvas, cueBox);
        state.onContextLost = (e) => {
            e.preventDefault();
            const fail = state && state.onFail;
            stop();
            fail && fail(new Error('WebGL context lost'));
        };
        canvas.addEventListener('webglcontextlost', state.onContextLost);
        state.onResize = () => { try { draw(); } catch (e) {} };
        window.addEventListener('resize', state.onResize);
        // Frames stop while paused, but the subtitle can still change (turned off, another file loaded)
        state.cueTimer = setInterval(() => { if (state && state.video.paused) renderCues(); }, 250);
        loop();
        return true;
    }

    function stop() {
        if (!state) return;
        const { video, canvas, cueBox, owned, handle, onResize, cueTimer } = state;
        clearInterval(cueTimer);
        if (state.onContextLost) canvas.removeEventListener('webglcontextlost', state.onContextLost);
        if (video.cancelVideoFrameCallback) video.cancelVideoFrameCallback(handle); else cancelAnimationFrame(handle);
        window.removeEventListener('resize', onResize);
        for (const t of owned) if (t.mode === 'hidden' && (subsOn())) t.mode = 'showing';
        canvas.remove(); cueBox.remove();
        const ext = state.gl.getExtension('WEBGL_lose_context');
        state = null;
        if (ext) ext.loseContext();
    }

    window.VideoEnhancer = { start, stop, get active() { return !!state; } };
})(window);
