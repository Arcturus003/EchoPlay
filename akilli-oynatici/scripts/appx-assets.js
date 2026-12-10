// Store (MSIX) tile and logo images from icon.png, into build/appx/ where electron-builder's appx target looks.
// Uses the bundled ffmpeg so no image library is needed. Run: node scripts/appx-assets.js
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const out = path.join(root, 'build', 'appx');
const ffmpeg = path.join(root, 'bin', 'ffmpeg.exe');

// [name, width, height, background]: square logos stay transparent, wide ones sit on the window colour
const ASSETS = [
    ['StoreLogo', 50, 50, '0x00000000'],
    ['Square44x44Logo', 44, 44, '0x00000000'],
    ['Square150x150Logo', 150, 150, '0x00000000'],
    ['SmallTile', 71, 71, '0x00000000'],
    ['LargeTile', 310, 310, '0x00000000'],
    ['Wide310x150Logo', 310, 150, '0x0e0b0aff'],
    ['SplashScreen', 620, 300, '0x0e0b0aff']
];

fs.mkdirSync(out, { recursive: true });
for (const [name, w, h, bg] of ASSETS) {
    // The icon fills the height of a wide image (with a margin), centred
    const size = w === h ? w : Math.round(h * 0.8);
    const vf = `format=rgba,scale=${size}:${size}:flags=lanczos,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=${bg}`;
    execFileSync(ffmpeg, ['-v', 'error', '-y', '-i', path.join(root, 'icon.png'), '-vf', vf, path.join(out, name + '.png')]);
    console.log(`${name}.png ${w}x${h}`);
}
