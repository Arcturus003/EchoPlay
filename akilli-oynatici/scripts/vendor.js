// Copies pinned front-end deps into vendor/ (committed, so the app works offline)
// and optionally mirrors the renderer into web-build/ for the Netlify version.
// Usage: node scripts/vendor.js [--web [--android]] [--ext]
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const nm = (...p) => path.join(root, 'node_modules', ...p);
const vendor = path.join(root, 'vendor');
const copy = (from, to) => { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(from, to); };

copy(nm('hls.js', 'dist', 'hls.min.js'), path.join(vendor, 'hls.min.js'));
for (const weight of ['bold', 'fill', 'light', 'duotone']) {
    const src = nm('@phosphor-icons', 'web', 'src', weight);
    const font = fs.readdirSync(src).find(f => f.endsWith('.woff2'));
    copy(path.join(src, font), path.join(vendor, 'phosphor', weight, font));
    // Keep only the woff2 source; every Chromium/Electron version supports it
    const css = fs.readFileSync(path.join(src, 'style.css'), 'utf8')
        .replace(/src:[\s\S]*?;/, `src: url("./${font}") format("woff2");`);
    fs.writeFileSync(path.join(vendor, 'phosphor', weight, 'style.css'), css);
}
// ASS/SSA renderer (libass WASM). 1.x ships a UMD build, so no bundler is needed.
for (const f of ['jassub.umd.js', 'jassub-worker.js', 'jassub-worker.wasm', 'jassub-worker-modern.wasm', 'default.woff2']) {
    copy(nm('jassub', 'dist', f), path.join(vendor, 'jassub', f));
}
// Anime4K for WebGPU (MIT). UMD build, loaded only when the user picks it.
copy(nm('anime4k-webgpu', 'lib', 'index.js'), path.join(vendor, 'anime4k', 'anime4k-webgpu.js'));
copy(nm('anime4k-webgpu', 'LICENSE.md'), path.join(vendor, 'anime4k', 'LICENSE.md'));
console.log('vendor/ updated');

if (process.argv.includes('--web')) {
    const web = path.join(root, 'web-build');
    fs.rmSync(web, { recursive: true, force: true });
    for (const item of ['index.html', 'icon.png', 'js', 'vendor']) fs.cpSync(path.join(root, item), path.join(web, item), { recursive: true });
    console.log('web-build/ updated');
    // APK: the Capacitor Node plugin runs web-build/nodejs (Node side of the desktop main process)
    if (process.argv.includes('--android')) {
        const node = path.join(web, 'nodejs');
        fs.cpSync(path.join(root, 'android-node'), node, { recursive: true });
        // handlers.js and what it requires, in the same layout ('./js/metadata.js', 'models/sh.rnnn')
        for (const item of ['handlers.js', 'stream-server.js', 'subtitle-sources.js', 'media-tools.js', 'run-pure.js',
            'js/metadata.js', 'js/subtitle-engine.js', 'models']) {
            fs.cpSync(path.join(root, item), path.join(node, item), { recursive: true });
        }
        // API keys stay out of git; a build without them skips those subtitle sources
        const keys = path.join(root, 'subtitle-keys.json');
        if (fs.existsSync(keys)) fs.copyFileSync(keys, path.join(node, 'subtitle-keys.json'));
        console.log('web-build/nodejs/ updated');
    }
}

// The browser extension plays videos with the same player (player.html = index.html)
if (process.argv.includes('--ext')) {
    const ext = path.join(root, '..', 'video-aggregator-extension');
    for (const item of ['js', 'vendor']) {
        fs.rmSync(path.join(ext, item), { recursive: true, force: true });
        fs.cpSync(path.join(root, item), path.join(ext, item), { recursive: true });
    }
    fs.copyFileSync(path.join(root, 'index.html'), path.join(ext, 'player.html'));
    console.log('video-aggregator-extension/ player updated');
}
