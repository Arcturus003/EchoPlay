const fs = require('node:fs');
const path = require('node:path');

const target = process.argv[2];
if (target !== 'windows' && target !== 'android') {
    console.error('Usage: node scripts/check-ffmpeg.js <windows|android>');
    process.exit(1);
}

const files = ['ffmpeg', 'ffprobe'].map(name => target === 'android'
    ? `android/app/src/main/jniLibs/arm64-v8a/lib${name}.so`
    : `bin/${name}.exe`);
const missing = files.filter(file => {
    const stat = fs.statSync(path.resolve(__dirname, '..', file), { throwIfNoEntry: false });
    return !stat?.isFile() || stat.size === 0;
});
if (missing.length) {
    console.error(`FFmpeg files required for the ${target} build are missing or invalid:\n${missing.join('\n')}\nSee README.md for setup.`);
    process.exitCode = 1;
}
