// Packs the Chrome extension as a zip for the GitHub release, next to the Windows setup:
// dist/EchoPlay-Chrome-Extension-<version>.zip, one folder inside to "Load unpacked".
// --store: dist/EchoPlay-Chrome-Web-Store-<version>.zip for the Chrome Web Store: no YouTube part, manifest at the root.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const ext = path.join(root, '..', 'video-aggregator-extension');
execFileSync(process.execPath, [path.join(__dirname, 'vendor.js'), '--ext'], { stdio: 'inherit' });

const { version } = JSON.parse(fs.readFileSync(path.join(ext, 'manifest.json'), 'utf8'));
const store = process.argv.includes('--store');
const name = `EchoPlay-Chrome-${store ? 'Web-Store' : 'Extension'}-${version}`;
const out = path.join(root, 'dist', name + '.zip');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.rmSync(out, { force: true });

// Copy into a folder named for the release, leaving out npm files, Chrome's own metadata, tools' dot folders and
// the helper manifest install.ps1 writes for this machine
const SKIP = new Set(['package.json', 'package-lock.json', '_metadata', 'com.echoplay.youtube.json']);
if (store) SKIP.add('native-host');
const stage = path.join(root, 'dist', name);
fs.rmSync(stage, { recursive: true, force: true });
fs.cpSync(ext, stage, { recursive: true, filter: (src) => !SKIP.has(path.basename(src)) && !path.basename(src).startsWith('.') });
if (store) {
    fs.writeFileSync(path.join(stage, 'youtube.js'), '// Not part of this edition\n');
    // The store rejects YouTube downloaders: stop rather than upload one by mistake
    const left = fs.readdirSync(stage, { recursive: true }).filter(f => /\.(js|html|json|md)$/.test(f)
        && /yt-?dlp|youTubeStream\(url\)/i.test(fs.readFileSync(path.join(stage, f), 'utf8')));
    if (left.length) throw new Error('YouTube part still in the store package: ' + left.join(', '));
}

// Windows' own tar (bsdtar) writes zip files; GNU tar from Git Bash can't
const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot, 'System32', 'tar.exe') : 'bsdtar';
execFileSync(tar, ['-a', '-c', '-f', out, '-C', ...(store ? [stage, ...fs.readdirSync(stage)] : [path.dirname(stage), name])], { stdio: 'inherit' });
fs.rmSync(stage, { recursive: true, force: true });
console.log('packed', path.relative(root, out), Math.round(fs.statSync(out).size / 1024) + ' KB');
