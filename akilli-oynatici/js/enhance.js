/**
 * VideoEnhancer - When Anime4K is active, the entire chain runs on WebGPU (bilateral denoise ->
 * Anime4K ModeA -> unified WGSL final pass with deband, AMD FidelityFX CAS sharpen, colour look and dither)
 * with zero WebGL cross-API copy. Non-Anime4K filters use a double-buffered WebGL pipeline at screen resolution.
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
        const vw = video.videoWidth, vh = video.videoHeight, fit = state.fit;
        if (fit === 'fill' || !vw || !vh) return { x: 0, y: 0, w, h };
        const s = (fit === 'cover' ? Math.max : Math.min)(w / vw, h / vh);
        const rw = Math.round(vw * s), rh = Math.round(vh * s);
        return { x: Math.round((w - rw) / 2), y: Math.round((h - rh) / 2), w: rw, h: rh };
    }

    // ---------------------------------------------------------------- Anime4K + Unified WebGPU Final Pass
    const UPLOAD_WGSL = `
        @group(0) @binding(0) var src: texture_external;
        @group(0) @binding(1) var dst: texture_storage_2d<rgba16float, write>;
        @compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) p: vec3u) {
            if (all(p.xy < textureDimensions(dst))) { textureStore(dst, p.xy, textureLoad(src, p.xy)); }
        }`;

    const DENOISE_WGSL = `
        struct DenoiseParams { invTwoSigmaSq: f32, pad0: f32, pad1: f32, pad2: f32 };
        @group(0) @binding(0) var src: texture_external;
        @group(0) @binding(1) var dst: texture_storage_2d<rgba16float, write>;
        @group(0) @binding(2) var<uniform> u: DenoiseParams;
        @compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) p: vec3u) {
            let dims = vec2i(textureDimensions(dst));
            let coord = vec2i(p.xy);
            if (any(coord >= dims)) { return; }
            let maxC = dims - vec2i(1, 1);
            let c = textureLoad(src, coord).rgb;
            var sum = vec3f(0.0);
            var ws = 0.0;
            for (var y = -2; y <= 2; y++) {
                for (var x = -2; x <= 2; x++) {
                    let o = vec2f(f32(x), f32(y));
                    let sc = clamp(coord + vec2i(x, y), vec2i(0, 0), maxC);
                    let s = textureLoad(src, sc).rgb;
                    let d = s - c;
                    let w = exp(-dot(o, o) / 4.5 - dot(d, d) * u.invTwoSigmaSq);
                    sum += s * w;
                    ws += w;
                }
            }
            textureStore(dst, coord, vec4f(sum / ws, 1.0));
        }`;

    const FINAL_WGSL = `
        struct FinalParams {
            rect: vec4f,
            px: vec2f,
            sharp: f32,
            casOn: f32,
            deband: f32,
            seed: f32,
            dbScale: f32,
            sat: f32,
            con: f32,
            temp: f32,
            fade: f32,
            mono: f32,
            shTint: vec3f,
            pad0: f32,
            hiTint: vec3f,
            neutral: f32,
        };
        @group(0) @binding(0) var tex: texture_2d<f32>;
        @group(0) @binding(1) var samp: sampler;
        @group(0) @binding(2) var<uniform> u: FinalParams;

        @vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
            var p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
            return vec4f(p[i], 0.0, 1.0);
        }

        fn rnd(p: vec2f, seed: f32) -> f32 {
            return fract(sin(dot(p, vec2f(12.9898, 78.233)) + seed) * 43758.5453);
        }

        fn grade(cin: vec3f) -> vec3f {
            var c = cin + vec3f(u.temp * 0.06, 0.0, -u.temp * 0.06);
            let l = dot(c, vec3f(0.2126, 0.7152, 0.0722));
            c = mix(vec3f(l), c, u.sat);
            c = mix(c, vec3f(l), u.mono);
            c = (c - 0.5) * u.con + 0.5;
            let k = clamp(dot(c, vec3f(0.2126, 0.7152, 0.0722)), 0.0, 1.0);
            c += u.shTint * (1.0 - k) * (1.0 - k) + u.hiTint * k * k;
            return clamp(vec3f(u.fade) + c * (1.0 - u.fade), vec3f(0.0), vec3f(1.0));
        }

        @fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
            let uv = (pos.xy - u.rect.xy) / u.rect.zw;
            let c = textureSampleLevel(tex, samp, uv, 0.0).rgb;
            if (u.neutral > 0.5) {
                return vec4f(c, 1.0);
            }
            var o = c;
            if (u.deband > 0.5) {
                let ang = rnd(pos.xy, u.seed) * 6.2832;
                let r = mix(2.0, 20.0, rnd(pos.yx + vec2f(1.7), u.seed)) * u.dbScale;
                let d1 = vec2f(cos(ang), sin(ang)) * r * u.px;
                let d2 = vec2f(-d1.y, d1.x);
                let s1 = textureSampleLevel(tex, samp, uv + d1, 0.0).rgb;
                let s2 = textureSampleLevel(tex, samp, uv - d1, 0.0).rgb;
                let s3 = textureSampleLevel(tex, samp, uv + d2, 0.0).rgb;
                let s4 = textureSampleLevel(tex, samp, uv - d2, 0.0).rgb;
                let diff = max(max(abs(s1 - c), abs(s2 - c)), max(abs(s3 - c), abs(s4 - c)));
                if (max(max(diff.r, diff.g), diff.b) < 0.012) {
                    o = (s1 + s2 + s3 + s4) * 0.25;
                }
            }
            if (u.casOn > 0.5) {
                let a = textureSampleLevel(tex, samp, uv + vec2f(0.0, -u.px.y), 0.0).rgb;
                let b = textureSampleLevel(tex, samp, uv + vec2f(-u.px.x, 0.0), 0.0).rgb;
                let d = textureSampleLevel(tex, samp, uv + vec2f(u.px.x, 0.0), 0.0).rgb;
                let e = textureSampleLevel(tex, samp, uv + vec2f(0.0, u.px.y), 0.0).rgb;
                let mn = min(min(min(a, b), min(d, e)), c);
                let mx = max(max(max(a, b), max(d, e)), c);
                let amp = sqrt(clamp(min(mn, vec3f(1.0) - mx) / max(mx, vec3f(1e-4)), vec3f(0.0), vec3f(1.0)));
                let w = -amp / mix(8.0, 5.0, u.sharp);
                o += clamp((c + (a + b + d + e) * w) / (vec3f(1.0) + 4.0 * w), vec3f(0.0), vec3f(1.0)) - c;
            }
            o = grade(o);
            if (u.deband > 0.5) {
                o += (rnd(pos.xy + vec2f(3.1), u.seed) + rnd(pos.yx * 1.3 + vec2f(5.7), u.seed) - 1.0) / 255.0;
            }
            return vec4f(clamp(o, vec3f(0.0), vec3f(1.0)), 1.0);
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
    // The AV tab warms up one adapter. Each requestDevice consumes its adapter.
    let cachedAdapter = null;
    const getAdapter = () => cachedAdapter ??= navigator.gpu.requestAdapter({ powerPreference: 'high-performance' }).catch(() => null);
    function webgpuAvailable() {
        if (!navigator.gpu) return false;
        if (!state?.a4k && !state?.a4kPending && !suspended) getAdapter();
        return true;
    }

    let suspended = null;
    async function a4kInit(canvas) {
        if (suspended) {
            const a = suspended;
            suspended = null;
            clearTimeout(a.timer);
            a.canvas = canvas;
            a.ctx = canvas.getContext('webgpu');
            a.configured = false;
            return a;
        }
        const pending = getAdapter();
        cachedAdapter = null;
        const [lib, adapter] = await Promise.all([loadA4kLib(), pending]);
        if (!adapter) throw new Error('WebGPU adaptörü yok');
        const device = await adapter.requestDevice();
        const format = navigator.gpu.getPreferredCanvasFormat();
        const mod = device.createShaderModule({ code: FINAL_WGSL });
        const uploadMod = device.createShaderModule({ code: UPLOAD_WGSL });
        const denoiseMod = device.createShaderModule({ code: DENOISE_WGSL });
        const [blit, input, denoise] = await Promise.all([
            device.createRenderPipelineAsync({
                layout: 'auto',
                vertex: { module: mod, entryPoint: 'vs' },
                fragment: { module: mod, entryPoint: 'fs', targets: [{ format }] },
                primitive: { topology: 'triangle-list' }
            }),
            device.createComputePipelineAsync({ layout: 'auto', compute: { module: uploadMod, entryPoint: 'main' } }),
            device.createComputePipelineAsync({ layout: 'auto', compute: { module: denoiseMod, entryPoint: 'main' } })
        ]);
        const sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });
        const finBuf = device.createBuffer({ size: 96, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
        const denBuf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
        const a = {
            lib, device, format, blit, input, denoise, sampler, finBuf, denBuf,
            finData: new Float32Array(24), denData: new Float32Array(4),
            canvas, ctx: canvas.getContext('webgpu'), key: '', configured: false, inFlight: 0, drawn: 0
        };
        device.lost.then(() => {
            if (suspended === a) a4kDestroy(a, true);
            if (state?.a4k === a) a4kFailed(new Error('WebGPU aygıtı kayboldu'));
        });
        return a;
    }

    // Give presentation priority over cold GPU work. A pause or seek can cancel the next frame.
    async function afterVideoFrame(a) {
        if (state?.a4k !== a) return;
        if (pageHidden()) await new Promise(resolve => { a.nextFrame = resolve; });
        if (state?.a4k !== a || state.video.paused || state.video.readyState < 3) return;
        await new Promise(resolve => {
            const timer = setTimeout(resolve, 80);
            a.nextFrame = () => { clearTimeout(timer); resolve(); };
        });
        a.nextFrame = null;
    }

    function ensureWebGpuCanvas(a, w, h) {
        if (a.canvas.width !== w || a.canvas.height !== h) {
            a.canvas.width = w;
            a.canvas.height = h;
            a.configured = false;
        }
        if (!a.configured) {
            a.ctx.configure({
                device: a.device,
                format: a.format,
                alphaMode: 'opaque',
                usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC
            });
            a.configured = true;
        }
    }

    // Mode A picks its passes for the target size: built once for the full screen, and the final blit scales the output
    // to the window. Rebuilding on resize showed the bare video meanwhile.
    async function a4kBuild(a, vw, vh, tw, th) {
        // The library has no destroy(): note every texture it makes, so the old chain's are freed on rebuild
        (a.textures || []).forEach(t => t.destroy());
        const made = a.textures = [], dev = a.device;
        dev.createTexture = (d) => { const t = GPUDevice.prototype.createTexture.call(dev, d); made.push(t); return t; };
        // ModeA stores pipelines until pass(). Compile one layer at a time and skip cancelled work.
        a.compilation = Promise.resolve();
        function compile(build) {
            return a.compilation = a.compilation.then(async () => {
                await afterVideoFrame(a);
                if (a.paused) await a.paused;
                if (state?.a4k === a) return build();
            });
        }
        dev.createComputePipeline = d => compile(() => dev.createComputePipelineAsync(d));
        dev.createRenderPipeline = d => compile(() => dev.createRenderPipelineAsync(d));
        try {
            a.inTex = dev.createTexture({ size: [vw, vh, 1], format: 'rgba16float',
                usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING });
            a.chain = new a.lib.ModeA({ device: dev, inputTexture: a.inTex,
                nativeDimensions: { width: vw, height: vh }, targetDimensions: { width: tw, height: th } });
        } finally {
            delete dev.createTexture;
            delete dev.createComputePipeline;
            delete dev.createRenderPipeline;
        }
        const pending = [], visited = new Set();
        function resolvePipelines(node) {
            if (!node || typeof node !== 'object' || visited.has(node)) return;
            visited.add(node);
            for (const [key, value] of Object.entries(node)) {
                if (value instanceof Promise) pending.push(value.then(p => { node[key] = p; }));
                else resolvePipelines(value);
            }
        }
        resolvePipelines(a.chain);
        await Promise.all(pending);
        if (a.paused) await a.paused;
        a.compilation = null;
        if (state?.a4k !== a) return;
        const out = a.chain.getOutputTexture();
        a.bind = a.device.createBindGroup({
            layout: a.blit.getBindGroupLayout(0),
            entries: [
                { binding: 0, resource: out.createView() },
                { binding: 1, resource: a.sampler },
                { binding: 2, resource: { buffer: a.finBuf } }
            ]
        });
        // Submit the cold passes separately so the compositor can present frames between them.
        const passes = [];
        function encoder() {
            const enc = dev.createCommandEncoder();
            passes.push(enc);
            return enc;
        }
        a.chain.pass({
            beginComputePass: d => encoder().beginComputePass(d),
            beginRenderPass: d => encoder().beginRenderPass(d)
        });
        for (const enc of passes) {
            await afterVideoFrame(a);
            if (state?.a4k !== a) return;
            dev.queue.submit([enc.finish()]);
            await dev.queue.onSubmittedWorkDone();
        }
        // The first full dispatch can still run several frames behind the individual passes.
        // Keep showing the video while the queue catches up, with only one warm frame in flight.
        let timely = 0;
        for (let i = 0; i < 8 && timely < 2; i++) {
            await afterVideoFrame(a);
            if (state?.a4k !== a) return;
            const v = state.video;
            if (v.readyState < 2 || v.videoWidth !== vw || v.videoHeight !== vh) return;
            const start = performance.now();
            const { w: ww, h: wh } = state;
            if (!ww || !wh) return;
            a4kRender(a, v, ww, wh, contentRect(v, ww, wh), state.opts);
            await dev.queue.onSubmittedWorkDone();
            if (v.paused) return;
            timely = performance.now() - start < 1000 / 30 ? timely + 1 : 0;
        }
    }

    function watchBuild(a) {
        if (pageHidden()) return;
        a.timer = setTimeout(() => { if (state?.a4k === a) a4kFailed(new Error('slow')); }, 20000);
    }

    function a4kRun(a, video, w, h, r, opts) {
        const key = video.videoWidth + 'x' + video.videoHeight;
        if (a.building) return video;
        if (a.key !== key) {
            state.a4kWatch = null;
            watchBuild(a);
            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            const full = contentRect(video, Math.round(screen.width * dpr), Math.round(screen.height * dpr));
            a.building = a4kBuild(a, video.videoWidth, video.videoHeight, full.w, full.h).then(() => {
                if (state?.a4k !== a) return;
                clearTimeout(a.timer);
                a.key = key;
                a.building = null;
                if (video.paused) draw();
            }).catch(e => {
                if (suspended === a) a4kDestroy(a, true);
                if (state?.a4k === a) a4kFailed(e);
            });
            return video;
        }
        // A slow filter must leave GPU time for Chromium's decoder and compositor.
        if (a.inFlight >= 2) {
            a.redraw = true;
            return a.canvas;
        }
        a.redraw = false;
        const canvas = a4kRender(a, video, w, h, r, opts);
        a.inFlight++;
        a.device.queue.onSubmittedWorkDone().then(() => {
            a.inFlight--;
            a.drawn++;
            if (a.redraw && state?.a4k === a && video.paused) draw();
        }, () => { a.inFlight--; });
        return canvas;
    }

    function a4kRender(a, video, w, h, r, opts) {
        ensureWebGpuCanvas(a, w, h);
        const u = a.finData;
        const l = LOOKS[opts.look] || LOOKS.none;
        const sh = l.sh || [0, 0, 0], hi = l.hi || [0, 0, 0];
        const postNeutral = !(opts.sharp > 0) && !opts.deband && (!opts.look || opts.look === 'none');
        u[0] = r.x; u[1] = r.y; u[2] = Math.max(1, r.w); u[3] = Math.max(1, r.h);
        u[4] = 1 / Math.max(1, r.w); u[5] = 1 / Math.max(1, r.h);
        u[6] = opts.sharp || 0;
        u[7] = opts.sharp > 0 ? 1 : 0;
        u[8] = opts.deband ? 1 : 0;
        u[9] = (state.frame = (state.frame + 1) % 64) * 0.37;
        u[10] = r.w / Math.max(1, video.videoWidth);
        u[11] = l.sat ?? 1; u[12] = l.con ?? 1; u[13] = l.temp ?? 0; u[14] = l.fade ?? 0; u[15] = l.mono ?? 0;
        u[16] = sh[0]; u[17] = sh[1]; u[18] = sh[2]; u[19] = 0;
        u[20] = hi[0]; u[21] = hi[1]; u[22] = hi[2]; u[23] = postNeutral ? 1 : 0;
        a.device.queue.writeBuffer(a.finBuf, 0, u);

        // throws on a cross-origin video, like the WebGL upload
        const extTex = a.device.importExternalTexture({ source: video });
        const enc = a.device.createCommandEncoder();
        const inputPass = enc.beginComputePass();
        if (opts.denoise > 0) {
            const sigma = opts.denoise > 1 ? 0.12 : 0.06;
            a.denData[0] = 1 / (2 * sigma * sigma);
            a.device.queue.writeBuffer(a.denBuf, 0, a.denData);
            inputPass.setPipeline(a.denoise);
            inputPass.setBindGroup(0, a.device.createBindGroup({
                layout: a.denoise.getBindGroupLayout(0),
                entries: [
                    { binding: 0, resource: extTex },
                    { binding: 1, resource: a.inTex.createView() },
                    { binding: 2, resource: { buffer: a.denBuf } }
                ]
            }));
        } else {
            inputPass.setPipeline(a.input);
            inputPass.setBindGroup(0, a.device.createBindGroup({
                layout: a.input.getBindGroupLayout(0),
                entries: [
                    { binding: 0, resource: extTex },
                    { binding: 1, resource: a.inTex.createView() }
                ]
            }));
        }
        inputPass.dispatchWorkgroups(Math.ceil(video.videoWidth / 8), Math.ceil(video.videoHeight / 8));
        inputPass.end();
        a.chain.pass(enc);
        const pass = enc.beginRenderPass({
            colorAttachments: [{
                view: a.ctx.getCurrentTexture().createView(),
                loadOp: 'clear',
                clearValue: { r: 0, g: 0, b: 0, a: 1 },
                storeOp: 'store'
            }]
        });
        const vx0 = Math.max(0, r.x), vy0 = Math.max(0, r.y);
        const vw = Math.min(w, r.x + r.w) - vx0, vh = Math.min(h, r.y + r.h) - vy0;
        if (vw > 0 && vh > 0) {
            pass.setViewport(vx0, vy0, vw, vh, 0, 1);
            pass.setScissorRect(vx0, vy0, vw, vh);
            pass.setPipeline(a.blit);
            pass.setBindGroup(0, a.bind);
            pass.draw(3);
        }
        pass.end();
        a.device.queue.submit([enc.finish()]);
        return a.canvas;
    }

    function a4kDestroy(a, failed = false) {
        if (!a) return;
        clearTimeout(a.timer);
        // Reuse only unstarted or still compiling chains, before the first video upload.
        if (!failed && !a.key && (!a.building || a.compilation) && !suspended) {
            suspended = a;
            if (a.compilation) a.paused ??= new Promise(resolve => { a.resume = resolve; });
            a.timer = setTimeout(() => a4kDestroy(a, true), 15000);
            return;
        }
        if (suspended === a) suspended = null;
        a.nextFrame?.();
        a.resume?.();
        const destroy = () => {
            a.finBuf?.destroy();
            a.denBuf?.destroy();
            a.device.destroy();
        };
        if (a.compilation) a.compilation.then(destroy, destroy);
        else destroy();
    }

    // In the web mini window the video sits in another document, visible while this tab is not
    const pageHidden = () => (state ? state.video.ownerDocument : document).hidden;
    // Electron keeps a minimized window "visible" (backgroundThrottling: false) but draws it once a second; Windows parks it at -32000
    const minimized = () => window.screenX < -20000;

    // ---------------------------------------------------------------- Main pipeline
    function draw() {
        const { gl, video, canvas, opts } = state;
        if (pageHidden() || video.readyState < 2 || !video.videoWidth) return;
        const { w, h } = state;
        if (!w || !h) return;
        const r = contentRect(video, w, h);

        if (!r.w || !r.h) return;
        if (!gl) {
            let source = video;
            if (opts.anime4k && state.a4k) {
                try {
                    source = a4kRun(state.a4k, video, w, h, r, opts);
                } catch (e) {
                    if (e && e.name === 'SecurityError') throw e;   // this video's pixels are off limits: the whole pipeline stops, the setting stays
                    a4kFailed(e);
                    return;
                }
            }
            canvas.style.visibility = source === video ? 'hidden' : '';
            if (source === video) drawCover(w, h, r); else dropCover();
            return;
        }
        drawGl(state, w, h, r);
    }

    // Anime4K takes seconds to prepare: until then the other filters run on a WebGL canvas above its hidden one,
    // or the colours and sharpness would go away and come back
    function drawCover(w, h, r) {
        if (state.cover?.gl.isContextLost()) state.noCover = true;   // a lost canvas would cover the video in black
        if (state.noCover || neutral({ ...state.opts, anime4k: false })) return dropCover();
        if (!state.cover) {
            const canvas = newCanvas();
            const pipe = glPipe(canvas);
            if (!pipe) { state.noCover = true; return; }
            canvas.style.cssText = state.canvas.style.cssText;   // rotation and picture adjustments
            canvas.style.visibility = '';
            state.canvas.after(canvas);
            state.cover = { canvas, ...pipe };
        }
        drawGl(state.cover, w, h, r);
    }
    function dropCover() {
        if (!state.cover) return;
        const { canvas, gl } = state.cover;
        state.cover = null;
        canvas.remove();
        gl.getExtension('WEBGL_lose_context')?.loseContext();
    }

    function drawGl(pipe, w, h, r) {
        const { gl, canvas, prog, src, den, mid, fbo } = pipe, { video, opts } = state;
        if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
        const sw = video.videoWidth, sh = video.videoHeight;
        gl.bindTexture(gl.TEXTURE_2D, src);
        // Flip on upload: then the video and the intermediate textures share GL's bottom-up rows
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, video);   // throws SecurityError on a cross-origin video
        let input = src;

        // Pass 0: denoise at source size
        if (opts.denoise > 0) {
            gl.bindTexture(gl.TEXTURE_2D, den);
            if (pipe.denW !== sw || pipe.denH !== sh) {
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, sw, sh, 0, gl.RGB, gl.UNSIGNED_BYTE, null);
                pipe.denW = sw; pipe.denH = sh;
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
        if (sw !== r.w || sh !== r.h) {
            gl.bindTexture(gl.TEXTURE_2D, mid);
            if (pipe.midW !== r.w || pipe.midH !== r.h) {
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, r.w, r.h, 0, gl.RGB, gl.UNSIGNED_BYTE, null);
                pipe.midW = r.w; pipe.midH = r.h;
            }
            gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, mid, 0);
            gl.viewport(0, 0, r.w, r.h);
            gl.useProgram(prog.up.p);
            gl.bindTexture(gl.TEXTURE_2D, input);
            gl.uniform2f(prog.up.src, sw, sh);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
            input = mid;
        }

        // Pass 2: deband, sharpen, look and dither onto the canvas, letterboxed like object-fit
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, w, h);
        gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
        gl.viewport(r.x, h - r.y - r.h, r.w, r.h);
        const f = prog.fin;
        gl.useProgram(f.p);
        gl.bindTexture(gl.TEXTURE_2D, input);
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
        if (!state.a4k || state.a4k.building || v.paused || v.seeking || v.readyState < 3 || pageHidden() || minimized()) { state.a4kWatch = null; return false; }
        const now = performance.now(), drawn = state.a4k.drawn, w = state.a4kWatch || (state.a4kWatch = { t: now, n: drawn });
        if (now - w.t < 3000) return false;
        state.a4kWatch = null;
        return (drawn - w.n) * 1000 / (now - w.t) < 12;
    }

    function a4kFailed(e) {
        console.warn('[VideoEnhancer] Anime4K', e);
        const cb = state && state.onA4kFail;
        if (state) {
            const { video, onFail, onA4kFail } = state;
            const nextOpts = { ...state.opts, anime4k: false };
            a4kDestroy(state.a4k, true);
            state.a4k = null;
            stop();
            configure(video, nextOpts, onFail, onA4kFail);
        }
        cb && cb(e);
    }

    function loop() {
        if (!state || pageHidden()) return;
        const mine = state;
        state.a4k?.nextFrame?.();
        try { draw(); } catch (e) { const fail = state.onFail; stop(); fail && fail(e); return; }
        if (state !== mine) return;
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
        // A cue's text is VTT source: its &amp; and &lt; are HTML's too. Only <i> <b> <u> stay tags
        const text = lines.join('\n');
        if (st.cueText === text) return;
        st.cueText = text;
        const html = text.replace(/<(?!\/?[ibu]>)[^>]*>/gi, '').replace(/<(?!\/?[ibu]>)/gi, '&lt;');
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

    // Read back in the same task as the draw, before the compositor clears the back buffer.
    function currentFrame() {
        if (!state || pageHidden()) return null;
        draw();
        return state?.cover?.canvas || state?.canvas;
    }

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
        if (opts.anime4k && !webgpuAvailable()) {
            opts = { ...opts, anime4k: false };
            onA4kFail && onA4kFail(new Error('WebGPU yok'));
            if (neutral(opts)) { stop(); startCueOnly(video); return true; }
        }
        const direct = !!opts.anime4k;
        if (state && (!!state.gl === direct || state.video !== video)) stop();
        const start = !state;
        if (start && !create(video, direct)) return false;
        state.opts = opts;
        state.onFail = onFail; state.onA4kFail = onA4kFail;
        if (opts.anime4k && !state.a4k && !state.a4kPending) {
            const mine = state;
            state.a4kPending = a4kInit(state.canvas).then(a => {
                if (state !== mine || !state.opts.anime4k) { a4kDestroy(a); return; }
                state.a4k = a;
                if (a.paused) {
                    a.resume();
                    a.paused = a.resume = null;
                    watchBuild(a);
                }
                try { draw(); } catch {}
            }).catch(e => { if (state === mine) a4kFailed(e); }).finally(() => { if (state === mine) state.a4kPending = null; });
        }
        if (start) loop();
        else try { draw(); } catch {}
        return true;
    }

    function newCanvas() {
        const canvas = document.createElement('canvas');
        canvas.className = 'enhance-canvas';
        canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;';
        return canvas;
    }

    // The WebGL side of a canvas: context, programs, textures. null when WebGL isn't available
    function glPipe(canvas) {
        // Double-buffered swapchain (preserveDrawingBuffer: false, no depth/stencil) avoids a full-frame copy every tick
        const gl = canvas.getContext('webgl', {
            alpha: false, antialias: false, depth: false, stencil: false,
            preserveDrawingBuffer: false, powerPreference: 'high-performance'
        });
        if (!gl) return null;
        try {
            const prog = setup(gl, [['up', FS_UPSCALE, ['src']], ['den', FS_DENOISE, ['px', 'sigma']], ['fin', FS_FINAL, FINAL_UNIFORMS]]);
            return { gl, prog, src: texture(gl), den: texture(gl), mid: texture(gl), fbo: gl.createFramebuffer(), midW: 0, midH: 0, denW: 0, denH: 0 };
        } catch (e) {
            console.warn('[VideoEnhancer]', e);
            return null;
        }
    }

    function create(video, direct) {
        const canvas = newCanvas();
        const pipe = direct ? null : glPipe(canvas);
        if (!direct && !pipe) return false;
        const cueBox = document.createElement('div');
        cueBox.className = 'enhance-cues';
        state = { gl: null, video, canvas, cueBox, owned: new Set(), opts: {}, frame: 0, ...pipe };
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
        const mine = state;
        state.onResize = (redraw = true) => {
            if (state !== mine) return;
            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            state.w = Math.round(canvas.clientWidth * dpr);
            state.h = Math.round(canvas.clientHeight * dpr);
            state.fit = getComputedStyle(video).objectFit;
            if (!redraw) return;
            try { draw(); } catch {}
        };
        state.resizeObserver = new ResizeObserver(state.onResize);
        state.resizeObserver.observe(canvas);
        state.fitObserver = new MutationObserver(() => {
            if (state === mine && state.fit !== getComputedStyle(video).objectFit) state.onResize();
        });
        state.fitObserver.observe(video, { attributes: true, attributeFilter: ['style', 'class'] });
        state.onVisibility = () => {
            if (pageHidden()) {
                cancelFrame();
                state.a4kWatch = null;
                if (state.a4k?.building) clearTimeout(state.a4k.timer);
            } else {
                if (state.a4k?.building) watchBuild(state.a4k);
                cancelFrame();   // still running if the mini window kept it visible
                loop();
            }
        };
        document.addEventListener('visibilitychange', state.onVisibility);
        window.addEventListener('resize', state.onResize);
        // Frames stop while paused, but the subtitle can still change (turned off, another file loaded)
        state.cueTimer = setInterval(() => {
            if (state !== mine || pageHidden()) return;
            if (state.video.paused) renderCues();
            if (a4kTooSlow()) a4kFailed(new Error('slow'));
        }, 250);
        state.onResize(false);
        return true;
    }

    function cancelFrame() {
        const { video, handle } = state;
        if (video.cancelVideoFrameCallback) video.cancelVideoFrameCallback(handle);
        else cancelAnimationFrame(handle);
    }

    function stop() {
        if (!state) return;
        const { video, canvas, cueBox, owned, onResize, cueTimer, a4k } = state;
        clearInterval(cueTimer);
        if (state.onContextLost) canvas.removeEventListener('webglcontextlost', state.onContextLost);
        cancelFrame();
        state.resizeObserver.disconnect();
        state.fitObserver.disconnect();
        document.removeEventListener('visibilitychange', state.onVisibility);
        window.removeEventListener('resize', onResize);
        video.textTracks.removeEventListener('removetrack', state.onRemoveTrack);
        for (const t of owned) if (t.mode === 'hidden' && (subsOn())) t.mode = 'showing';
        dropCover();
        canvas.remove(); cueBox.remove();
        const ext = state.gl?.getExtension('WEBGL_lose_context');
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
        if (pv && pv.gl.isContextLost()) pv = null;
        if (!pv) {
            const canvas = document.createElement('canvas');
            const gl = canvas.getContext('webgl', { alpha: false, depth: false, stencil: false, preserveDrawingBuffer: false });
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

    window.VideoEnhancer = { configure, stop, currentFrame, previewLooks, LOOKS, webgpuAvailable, anime4kFroze,
        get active() { return !!state; },
        async ready() {
            const mine = state;
            await mine?.a4kPending;
            await mine?.a4k?.building;
        },
        get anime4kPreparing() { return !!(state?.a4kPending || state?.a4k?.building); },
        get anime4kActive() { return !!state?.a4k?.key && !state.a4k.building; } };
})(window);
