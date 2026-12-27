const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');

test('release preflight requires both FFmpeg files at the packaged paths', (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'echoplay-build-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const script = path.join(root, 'scripts', 'check-ffmpeg.js');
    fs.mkdirSync(path.dirname(script));
    fs.copyFileSync(path.join(__dirname, '../../scripts/check-ffmpeg.js'), script);
    const check = target => spawnSync(process.execPath, [script, target], { encoding: 'utf8' });

    for (const [target, directory, ffmpeg, ffprobe] of [
        ['windows', 'bin', 'ffmpeg.exe', 'ffprobe.exe'],
        ['android', 'android/app/src/main/jniLibs/arm64-v8a', 'libffmpeg.so', 'libffprobe.so']
    ]) {
        const bin = path.join(root, directory);
        fs.mkdirSync(bin, { recursive: true });
        fs.writeFileSync(path.join(bin, ffmpeg), 'fixture');
        const missing = check(target);
        assert.equal(missing.status, 1);
        assert.ok(missing.stderr.includes(`${directory}/${ffprobe}`));
        assert.ok(!missing.stderr.includes(`${directory}/${ffmpeg}`));

        const probe = path.join(bin, ffprobe);
        fs.writeFileSync(probe, '');
        assert.equal(check(target).status, 1);
        fs.writeFileSync(probe, 'fixture');
        assert.equal(check(target).status, 0);
    }
});
