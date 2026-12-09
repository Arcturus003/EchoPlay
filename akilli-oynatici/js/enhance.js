/**
 * VideoEnhancer - draws the video through WebGL at screen resolution. Passes, each only when asked for:
 *   Anime4K (WebGPU, MIT, anime4k-webgpu)  ->  bilateral denoise at source size  ->
 *   bicubic (Catmull-Rom) upscale to the picture on screen  ->
 *   one final pass: deband ("deep colours"), contrast-adaptive sharpening (after AMD FidelityFX CAS, MIT),
 *   a colour look, then dither so the 8-bit output shows no new bands.
 * Keeps object-fit (zoom modes). The canvas covers the <video>, so native subtitle cues would be hidden:
 * they are drawn in a div instead.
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

    // Bilateral 5x5: averages neighbours that look alike, so grain goes and line art stays
    const FS_DENOISE = `precision highp float; varying vec2 uv; uniform sampler2D t; uniform vec2 px; uniform float sigma;
        void main() {
            vec3 c = texture2D(t, uv).rgb, sum = vec3(0.0); float ws = 0.0;
            for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
                vec2 o = vec2(float(x), float(y));
                vec3 s = texture2D(t, uv + o * px).rgb, d = s - c;
                float w = exp(-dot(o, o) / 4.5 - dot(d, d) / (2.0 * sigma * sigma));
                sum += s * w; ws += w;
            }
            gl_FragColor = vec4(sum / ws, 1.0);
        }`;

    // Colour look: temperature, saturation, mono, contrast, split toning (shadows/highlights), faded blacks
    const GRADE = `uniform float sat, con, temp, fade, mono; uniform vec3 shTint, hiTint;
        vec3 grade(vec3 c) {
            c += vec3(temp * 0.06, 0.0, -temp * 0.06);
            float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
            c = mix(vec3(l), c, sat);
            c = mix(c, vec3(l), mono);
            c = (c - 0.5) * con + 0.5;
            float k = clamp(dot(c, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.0);
            c += shTint * (1.0 - k) * (1.0 - k) + hiTint * k * k;
            return clamp(fade + c * (1.0 - fade), 0.0, 1.0);
        }`;

    const FS_FINAL = `precision highp float; varying vec2 uv; uniform sampler2D t; uniform vec2 px;
        uniform float sharp, casOn, deband, seed, dbScale;
        ${GRADE}
        float rnd(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233)) + seed) * 43758.5453); }
        void main() {
            vec3 c = texture2D(t, uv).rgb, o = c;
            if (deband > 0.5) {
                // Four taps on a random cross 2-20 source px away (f3kdb's idea): on a smooth gradient they all
                // sit within ~3 8-bit steps of the centre, and their mean replaces the banded value. Larger
                // steps are real edges or texture and stay.
                float ang = rnd(gl_FragCoord.xy) * 6.2832, r = mix(2.0, 20.0, rnd(gl_FragCoord.yx + 1.7)) * dbScale;
                vec2 d1 = vec2(cos(ang), sin(ang)) * r * px, d2 = vec2(-d1.y, d1.x);
                vec3 s1 = texture2D(t, uv + d1).rgb, s2 = texture2D(t, uv - d1).rgb, s3 = texture2D(t, uv + d2).rgb, s4 = texture2D(t, uv - d2).rgb;
                vec3 diff = max(max(abs(s1 - c), abs(s2 - c)), max(abs(s3 - c), abs(s4 - c)));
                if (max(max(diff.r, diff.g), diff.b) < 0.012) o = (s1 + s2 + s3 + s4) * 0.25;
            }
            if (casOn > 0.5) {
                // CAS: sharpen less where local contrast is already high, so edges don't ring and noise isn't boosted
                vec3 a = texture2D(t, uv + vec2(0.0, -px.y)).rgb, b = texture2D(t, uv + vec2(-px.x, 0.0)).rgb;
                vec3 d = texture2D(t, uv + vec2(px.x, 0.0)).rgb, e = texture2D(t, uv + vec2(0.0, px.y)).rgb;
                vec3 mn = min(min(min(a, b), min(d, e)), c), mx = max(max(max(a, b), max(d, e)), c);
                vec3 amp = sqrt(clamp(min(mn, 1.0 - mx) / max(mx, 1e-4), 0.0, 1.0));
                vec3 w = -amp / mix(8.0, 5.0, sharp);
                o += clamp((c + (a + b + d + e) * w) / (1.0 + 4.0 * w), 0.0, 1.0) - c;
            }
            o = grade(o);
            // Triangular dither: the gradient smoothed above would otherwise band again at 8 bits
            if (deband > 0.5) o += (rnd(gl_FragCoord.xy + 3.1) + rnd(gl_FragCoord.yx * 1.3 + 5.7) - 1.0) / 255.0;
            gl_FragColor = vec4(clamp(o, 0.0, 1.0), 1.0);
        }`;

    // Colour looks; anything left out is neutral
    const LOOKS = {
        none: { name: 'Doğal' },
        vivid: { name: 'Canlı', sat: 1.45, con: 1.12 },
        cinema: { name: 'Sinematik', sat: 0.85, con: 1.15, sh: [-0.05, 0.03, 0.07], hi: [0.07, 0.03, -0.04] },
        warm: { name: 'Sıcak', temp: 1.3, sat: 1.08 },
        cool: { name: 'Soğuk', temp: -1.3, sat: 0.95 },
        pastel: { name: 'Pastel', sat: 0.7, con: 0.82, fade: 0.1 },
        retro: { name: 'Retro', sat: 0.6, con: 0.92, fade: 0.12, sh: [0.04, 0.02, -0.03], hi: [0.06, 0.03, -0.05] },
        noir: { name: 'Siyah-Beyaz', mono: 1, con: 1.15 }
    };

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

    // A full-screen quad and the given programs on one GL context
    function setup(gl, programs) {
        const buf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        const out = {};
        for (const [key, fs, names] of programs) {
            const p = program(gl, fs), o = { p };
            gl.useProgram(p);
            const loc = gl.getAttribLocation(p, 'p');
            gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
            for (const n of names) o[n] = gl.getUniformLocation(p, n);
            out[key] = o;
        }
        return out;
    }
    const FINAL_UNIFORMS = ['px', 'sharp', 'casOn', 'deband', 'seed', 'dbScale', 'sat', 'con', 'temp', 'fade', 'mono', 'shTint', 'hiTint'];

    function setLook(gl, prog, key) {
        const l = LOOKS[key] || LOOKS.none;
        gl.uniform1f(prog.sat, l.sat ?? 1); gl.uniform1f(prog.con, l.con ?? 1); gl.uniform1f(prog.temp, l.temp ?? 0);
        gl.uniform1f(prog.fade, l.fade ?? 0); gl.uniform1f(prog.mono, l.mono ?? 0);
        gl.uniform3fv(prog.shTint, l.sh || [0, 0, 0]); gl.uniform3fv(prog.hiTint, l.hi || [0, 0, 0]);
    }

    // Where the picture sits inside the element for its object-fit, in canvas pixels
    function contentRect(video, w, h) {
        const vw = video.videoWidth, vh = video.videoHeight, fit = getComputedStyle(video).objectFit;
        if (fit === 'fill' || !vw || !vh) return { x: 0, y: 0, w, h };
        const s = (fit === 'cover' ? Math.max : Math.min)(w / vw, h / vh);
        const rw = Math.round(vw * s), rh = Math.round(vh * s);
        return { x: Math.round((w - rw) / 2), y: Math.round((h - rh) / 2), w: rw, h: rh };
    }

    // ---------------------------------------------------------------- Anime4K (WebGPU)
    const BLIT_WGSL = `@group(0) @binding(0) var tex: texture_2d<f32>;
        @vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
            var p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
            return vec4f(p[i], 0.0, 1.0);
        }
        @fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
            return vec4f(textureLoad(tex, vec2i(pos.xy), 0).rgb, 1.0);
        }`;
    let a4kLib = null;
    function loadA4kLib() {
        if (window['anime4k-webgpu']) return Promise.resolve(window['anime4k-webgpu']);
        if (a4kLib) return a4kLib;
        a4kLib = new Promise((resolve, reject) => {
            const s = document.createElement('script');
            s.src = 'vendor/anime4k/anime4k-webgpu.js';
            s.onload = () => window['anime4k-webgpu'] ? resolve(window['anime4k-webgpu']) : reject(new Error('Anime4K yüklenemedi'));
            s.onerror = () => { a4kLib = null; reject(new Error('Anime4K yüklenemedi')); };
            document.head.appendChild(s);
        });
        return a4kLib;
    }
    const webgpuAvailable = () => !!navigator.gpu;

    async function a4kInit() {
        const lib = await loadA4kLib();
        const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
        if (!adapter) throw new Error('WebGPU adaptörü yok');
        const device = await adapter.requestDevice();
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('webgpu');
        const format = navigator.gpu.getPreferredCanvasFormat();
        const mod = device.createShaderModule({ code: BLIT_WGSL });
        const blit = device.createRenderPipeline({ layout: 'auto', vertex: { module: mod, entryPoint: 'vs' },
            fragment: { module: mod, entryPoint: 'fs', targets: [{ format }] }, primitive: { topology: 'triangle-list' } });
        return { lib, device, canvas, ctx, format, blit, key: '', lost: device.lost };
    }

    // Rebuilds the Anime4K chain when the video or the size on screen changes. Mode A: restore + x2 upscale
    // (twice when the screen is more than twice the video), Anime4K's recommended preset for 1080p and below.
    function a4kBuild(a, vw, vh, tw, th) {
        const key = vw + 'x' + vh + '>' + tw + 'x' + th;
        if (a.key === key) return;
        // The library has no destroy(): note every texture it makes, so the old chain's are freed on rebuild
        (a.textures || []).forEach(t => t.destroy());
        const made = a.textures = [], dev = a.device;
        dev.createTexture = (d) => { const t = GPUDevice.prototype.createTexture.call(dev, d); made.push(t); return t; };
        try {
            a.inTex = dev.createTexture({ size: [vw, vh, 1], format: 'rgba16float',
                usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
            a.chain = new a.lib.ModeA({ device: dev, inputTexture: a.inTex,
                nativeDimensions: { width: vw, height: vh }, targetDimensions: { width: tw, height: th } });
        } finally { delete dev.createTexture; }
        const out = a.chain.getOutputTexture();
        a.canvas.width = out.width; a.canvas.height = out.height;
        a.ctx.configure({ device: a.device, format: a.format, alphaMode: 'opaque' });
        a.bind = a.device.createBindGroup({ layout: a.blit.getBindGroupLayout(0), entries: [{ binding: 0, resource: out.createView() }] });
        a.key = key;
    }

    function a4kRun(a, video, tw, th) {
        a4kBuild(a, video.videoWidth, video.videoHeight, tw, th);
        // throws on a cross-origin video, like the WebGL upload
        a.device.queue.copyExternalImageToTexture({ source: video }, { texture: a.inTex }, [video.videoWidth, video.videoHeight]);
        const enc = a.device.createCommandEncoder();
        a.chain.pass(enc);
        const pass = enc.beginRenderPass({ colorAttachments: [{ view: a.ctx.getCurrentTexture().createView(), loadOp: 'clear', clearValue: { r: 0, g: 0, b: 0, a: 1 }, storeOp: 'store' }] });
        pass.setPipeline(a.blit); pass.setBindGroup(0, a.bind); pass.draw(3); pass.end();
        a.device.queue.submit([enc.finish()]);
        return a.canvas;
    }

    function a4kDestroy(a) {
        if (!a) return;
        try { a.device.destroy(); } catch {}
    }

    // ---------------------------------------------------------------- Main pipeline
    function draw() {
        const { gl, video, canvas, prog, src, den, mid, fbo, opts } = state;
        if (video.readyState < 2 || !video.videoWidth) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
        if (!w || !h) return;
        if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
        const r = contentRect(video, w, h);

        let source = video, sw = video.videoWidth, sh = video.videoHeight;
        if (opts.anime4k && state.a4k) {
            try {
                source = a4kRun(state.a4k, video, r.w, r.h);
                sw = source.width; sh = source.height;
            } catch (e) {
                if (e && e.name === 'SecurityError') throw e;   // this video's pixels are off limits: the whole pipeline stops, the setting stays
                a4kFailed(e); source = video; sw = video.videoWidth; sh = video.videoHeight; }
        }

        gl.bindTexture(gl.TEXTURE_2D, src);
        // Flip on upload: then the video and the intermediate textures share GL's bottom-up rows
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, source);   // throws SecurityError on a cross-origin video
        let input = src;

        // Pass 0: denoise at source size
        if (opts.denoise > 0) {
            gl.bindTexture(gl.TEXTURE_2D, den);
            if (state.denW !== sw || state.denH !== sh) {
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, sw, sh, 0, gl.RGB, gl.UNSIGNED_BYTE, null);
                state.denW = sw; state.denH = sh;
            }
            gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, den, 0);
            gl.viewport(0, 0, sw, sh);
            gl.useProgram(prog.den.p);
            gl.bindTexture(gl.TEXTURE_2D, src);
            gl.uniform2f(prog.den.px, 1 / sw, 1 / sh);
            gl.uniform1f(prog.den.sigma, opts.denoise > 1 ? 0.12 : 0.06);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
            input = den;
        }

        // Pass 1: upscale into a texture the size of the picture on screen
        gl.bindTexture(gl.TEXTURE_2D, mid);
        if (state.midW !== r.w || state.midH !== r.h) {
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, r.w, r.h, 0, gl.RGB, gl.UNSIGNED_BYTE, null);
            state.midW = r.w; state.midH = r.h;
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, mid, 0);
        gl.viewport(0, 0, r.w, r.h);
        gl.useProgram(prog.up.p);
        gl.bindTexture(gl.TEXTURE_2D, input);
        gl.uniform2f(prog.up.src, sw, sh);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

        // Pass 2: deband, sharpen, look and dither onto the canvas, letterboxed like object-fit
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, w, h);
        gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
        gl.viewport(r.x, h - r.y - r.h, r.w, r.h);
        const f = prog.fin;
        gl.useProgram(f.p);
        gl.bindTexture(gl.TEXTURE_2D, mid);
        gl.uniform2f(f.px, 1 / r.w, 1 / r.h);
        gl.uniform1f(f.sharp, opts.sharp);
        gl.uniform1f(f.casOn, opts.sharp > 0 ? 1 : 0);
        gl.uniform1f(f.deband, opts.deband ? 1 : 0);
        gl.uniform1f(f.dbScale, r.w / video.videoWidth);   // output pixels per source pixel
        gl.uniform1f(f.seed, (state.frame = (state.frame + 1) % 64) * 0.37);   // the dither moves, so it reads as grain-free
        setLook(gl, f, opts.look);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    // A phone GPU runs Anime4K at ~1 fps or stops drawing at all, which freezes the page. Checked from a timer,
    // since a stalled GPU stops the frame callbacks too: under 12 drawn frames a second while playing drops it.
    function a4kTooSlow() {
        const v = state.video;   // paused, buffering or seeking draws nothing either: not the GPU's fault
        if (!state.a4k || v.paused || v.seeking || v.readyState < 3 || document.hidden) { state.a4kWatch = null; return false; }
        const now = performance.now(), drawn = state.drawn || 0, w = state.a4kWatch || (state.a4kWatch = { t: now, n: drawn });
        if (now - w.t < 3000) return false;
        state.a4kWatch = null;
        return (drawn - w.n) * 1000 / (now - w.t) < 12;
    }

    function a4kFailed(e) {
        console.warn('[VideoEnhancer] Anime4K', e);
        const cb = state && state.onA4kFail;
        if (state) { a4kDestroy(state.a4k); state.a4k = null; state.opts.anime4k = false; }
        cb && cb(e);
    }

    function loop() {
        if (!state) return;
        try { draw(); } catch (e) { const fail = state.onFail; stop(); fail && fail(e); return; }
        state.drawn = (state.drawn || 0) + 1;
        renderCues();
        state.handle = state.video.requestVideoFrameCallback ? state.video.requestVideoFrameCallback(loop) : requestAnimationFrame(loop);
    }

    // Native cues render inside the <video>, under the canvas: hide them and draw the active ones here
    function renderCues(st = state) {
        const { video, cueBox, owned } = st;
        for (const t of video.textTracks) if (t.mode === 'showing') { t.mode = 'hidden'; owned.add(t); }
        const on = subsOn();
        const lines = [];
        if (on) for (const t of owned) if (t.mode === 'hidden') for (const c of (t.activeCues || [])) lines.push(c.text);
        const html = lines.join('\n').replace(/[&<>]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[ch]))
            .replace(/&lt;(\/?)(i|b|u)&gt;/g, '<$1$2>').replace(/&lt;[^&]*&gt;/g, '');
        const wrapped = html ? `<span>${html}</span>` : '';
        // Compare with what was written: reading innerHTML serializes the box on every frame
        if (st.cueHtml !== wrapped) cueBox.innerHTML = st.cueHtml = wrapped;
    }

    // Android Chrome draws <track> cues in the system caption style (Accessibility > Caption preferences) and ignores
    // ::cue, so the subtitle settings did nothing there. Draw them ourselves, as over the canvas; the canvas takes over when it runs.
    const ownCues = /Android/i.test(navigator.userAgent);
    let cueOnly = null;
    function startCueOnly(video) {
        if (!ownCues || cueOnly || state) return;
        const cueBox = document.createElement('div');
        cueBox.className = 'enhance-cues';
        video.after(cueBox);
        const st = cueOnly = { video, cueBox, owned: new Set(), onRemoveTrack: (e) => st.owned.delete(e.track) };
        video.textTracks.addEventListener('removetrack', st.onRemoveTrack);
        st.timer = setInterval(() => renderCues(st), 100);
        renderCues(st);
    }
    function stopCueOnly() {
        if (!cueOnly) return;
        const { video, cueBox, owned, timer, onRemoveTrack } = cueOnly;
        clearInterval(timer);
        video.textTracks.removeEventListener('removetrack', onRemoveTrack);
        for (const t of owned) if (t.mode === 'hidden' && subsOn()) t.mode = 'showing';   // the canvas loop adopts them at once
        cueBox.remove();
        cueOnly = null;
    }

    const neutral = (o) => !(o.sharp > 0) && !(o.denoise > 0) && !o.deband && (!o.look || o.look === 'none') && !o.anime4k;

    /**
     * opts: { sharp 0..1, denoise 0|1|2, deband bool, look key of LOOKS, anime4k bool }.
     * Neutral opts stop the pipeline. onFail(error): the browser refused the video's pixels (cross-origin)
     * or lost the GPU. onA4kFail(error): Anime4K couldn't run; the rest keeps going.
     * Returns false when WebGL isn't available.
     */
    function configure(video, opts, onFail, onA4kFail) {
        opts = Object.assign({ sharp: 0, denoise: 0, deband: false, look: 'none', anime4k: false }, opts);
        if (neutral(opts)) { stop(); startCueOnly(video); return true; }
        stopCueOnly();
        if (!state && !create(video)) return false;
        state.opts = opts;
        state.onFail = onFail; state.onA4kFail = onA4kFail;
        if (opts.anime4k && !state.a4k && !state.a4kPending) {
            if (!webgpuAvailable()) { a4kFailed(new Error('WebGPU yok')); }
            else {
                const mine = state;
                state.a4kPending = a4kInit().then(a => {
                    if (state !== mine || !state.opts.anime4k) { a4kDestroy(a); return; }
                    state.a4k = a;
                    a.lost.then(() => { if (state && state.a4k === a) a4kFailed(new Error('WebGPU aygıtı kayboldu')); });
                    try { draw(); } catch {}
                }).catch(e => { if (state === mine) a4kFailed(e); }).finally(() => { if (state === mine) state.a4kPending = null; });
            }
        } else if (!opts.anime4k && state.a4k) { a4kDestroy(state.a4k); state.a4k = null; }
        try { draw(); } catch {}
        return true;
    }

    function create(video) {
        const canvas = document.createElement('canvas');
        canvas.className = 'enhance-canvas';
        canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;';
        // preserveDrawingBuffer keeps the frame readable (screenshots, tests)
        const gl = canvas.getContext('webgl', { alpha: false, antialias: false, preserveDrawingBuffer: true });
        if (!gl) return false;
        const cueBox = document.createElement('div');
        cueBox.className = 'enhance-cues';
        try {
            const prog = setup(gl, [['up', FS_UPSCALE, ['src']], ['den', FS_DENOISE, ['px', 'sigma']], ['fin', FS_FINAL, FINAL_UNIFORMS]]);
            state = { gl, video, canvas, cueBox, owned: new Set(), prog, opts: {}, frame: 0,
                src: texture(gl), den: texture(gl), mid: texture(gl), fbo: gl.createFramebuffer(), midW: 0, midH: 0, denW: 0, denH: 0 };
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
        // A replaced subtitle (new file, G/H shift) leaves its old track behind: forget it, or every frame scans it
        state.onRemoveTrack = (e) => state && state.owned.delete(e.track);
        video.textTracks.addEventListener('removetrack', state.onRemoveTrack);
        state.onResize = () => { try { draw(); } catch (e) {} };
        window.addEventListener('resize', state.onResize);
        // Frames stop while paused, but the subtitle can still change (turned off, another file loaded)
        state.cueTimer = setInterval(() => {
            if (!state) return;
            if (state.video.paused) renderCues();
            if (a4kTooSlow()) a4kFailed(new Error('slow'));
        }, 250);
        loop();
        return true;
    }

    function stop() {
        if (!state) return;
        const { video, canvas, cueBox, owned, handle, onResize, cueTimer, a4k } = state;
        clearInterval(cueTimer);
        if (state.onContextLost) canvas.removeEventListener('webglcontextlost', state.onContextLost);
        if (video.cancelVideoFrameCallback) video.cancelVideoFrameCallback(handle); else cancelAnimationFrame(handle);
        window.removeEventListener('resize', onResize);
        video.textTracks.removeEventListener('removetrack', state.onRemoveTrack);
        for (const t of owned) if (t.mode === 'hidden' && (subsOn())) t.mode = 'showing';
        canvas.remove(); cueBox.remove();
        const ext = state.gl.getExtension('WEBGL_lose_context');
        state = null;
        a4kDestroy(a4k);
        if (ext) ext.loseContext();
    }

    // ---------------------------------------------------------------- Look previews
    // The current frame through each look, as small canvases. A video whose pixels can't be read
    // (cross-origin, not loaded yet) gets a colour chart instead, so the looks still compare.
    let pv = null;
    function sampleImage(w, h) {
        const c = document.createElement('canvas'); c.width = w; c.height = h;
        const x = c.getContext('2d');
        const hue = x.createLinearGradient(0, 0, w, 0);
        ['#e53935', '#fdd835', '#43a047', '#1e88e5', '#8e24aa', '#e53935'].forEach((col, i, a) => hue.addColorStop(i / (a.length - 1), col));
        x.fillStyle = hue; x.fillRect(0, 0, w, h);
        const shade = x.createLinearGradient(0, 0, 0, h);
        shade.addColorStop(0, 'rgba(255,255,255,0.55)'); shade.addColorStop(0.5, 'rgba(0,0,0,0)'); shade.addColorStop(1, 'rgba(0,0,0,0.85)');
        x.fillStyle = shade; x.fillRect(0, 0, w, h);
        x.fillStyle = '#e0ac8a'; x.beginPath(); x.arc(w * 0.5, h * 0.45, h * 0.22, 0, 7); x.fill();   // a skin tone
        return c;
    }
    function previewLooks(video, keys, w, h) {
        if (!pv) {
            const canvas = document.createElement('canvas');
            const gl = canvas.getContext('webgl', { alpha: false, preserveDrawingBuffer: true });
            if (!gl) return null;
            try { pv = { canvas, gl, prog: setup(gl, [['fin', FS_FINAL, FINAL_UNIFORMS]]), tex: texture(gl) }; } catch (e) { return null; }
        }
        const { canvas, gl, prog, tex } = pv;
        canvas.width = w; canvas.height = h;
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        let live = false;
        try {
            if (video && video.readyState >= 2 && video.videoWidth) { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, video); live = true; }
        } catch (e) {}
        if (!live) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, sampleImage(w, h));
        gl.viewport(0, 0, w, h);
        const f = prog.fin;
        gl.useProgram(f.p);
        gl.uniform2f(f.px, 1 / w, 1 / h);
        gl.uniform1f(f.sharp, 0); gl.uniform1f(f.casOn, 0); gl.uniform1f(f.deband, 0); gl.uniform1f(f.seed, 0); gl.uniform1f(f.dbScale, 1);
        return keys.map(k => {
            setLook(gl, f, k);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
            const out = document.createElement('canvas'); out.width = w; out.height = h;
            out.getContext('2d').drawImage(canvas, 0, 0);
            return out;
        });
    }

    // The player saw the picture freeze with Anime4K on: too heavy for this GPU. a4kTooSlow can't see it,
    // a stalled video isn't "playing" (readyState < 3), and the stall comes back after every rebuild.
    function anime4kFroze() { if (state && state.a4k) a4kFailed(new Error('slow')); }

    window.VideoEnhancer = { configure, stop, previewLooks, LOOKS, webgpuAvailable, anime4kFroze,
        get active() { return !!state; }, get anime4kActive() { return !!(state && state.a4k); } };
})(window);
