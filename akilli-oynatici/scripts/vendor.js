// Copies pinned front-end deps into vendor/ (committed, so the app works offline)
// and optionally mirrors the renderer into web-build/ for the Netlify version.
// Usage: node scripts/vendor.js [--web]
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
console.log('vendor/ updated');

if (process.argv.includes('--web')) {
    const web = path.join(root, 'web-build');
    fs.rmSync(web, { recursive: true, force: true });
    for (const item of ['index.html', 'js', 'vendor']) fs.cpSync(path.join(root, item), path.join(web, item), { recursive: true });
    console.log('web-build/ updated');
}
