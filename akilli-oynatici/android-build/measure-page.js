// Task 0.3 step 5, page side, through the app's own window.electronAPI (android-bridge.js).
// Arg: { url, subsDir, fonts, seconds, ass }. Plays the stream in the player's <video> for `seconds`
// and reports audio bytes and frame drops; with ass: true it first loads ASS track 0 and the fonts
// through EchoAss (JASSUB), as the app does.
async ({ url, subsDir, fonts, seconds, ass }) => {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const api = window.electronAPI;
    const v = document.querySelector('video');
    const out = { ass: !!ass };
    if (ass) {
        const get = async (name) => (await fetch(api.toFileUrl(subsDir + '/' + name))).arrayBuffer();
        const content = new TextDecoder().decode(await get('track0.ass'));
        const bytes = await Promise.all(fonts.map(async f => new Uint8Array(await get(f))));
        out.fonts = bytes.length;
        await window.EchoAss.load(content, 'spike', bytes);
    }
    // The opaque start screen covers the video: the compositor then draws no frame and counts all as dropped
    document.getElementById('splashScreen').style.display = 'none';
    v.src = url;
    await v.play();
    await wait(5000);   // skip start-up
    const q0 = v.getVideoPlaybackQuality(), a0 = v.webkitAudioDecodedByteCount, t0 = v.currentTime;
    await wait(seconds * 1000);
    const q1 = v.getVideoPlaybackQuality();
    out.audioBytes = v.webkitAudioDecodedByteCount - a0;
    out.frames = q1.totalVideoFrames - q0.totalVideoFrames;
    out.dropped = q1.droppedVideoFrames - q0.droppedVideoFrames;
    out.dropPct = out.frames ? +(100 * out.dropped / out.frames).toFixed(2) : null;
    out.played = +(v.currentTime - t0).toFixed(1);   // ~seconds if playback never stalled
    out.size = `${v.videoWidth}x${v.videoHeight}`;
    out.error = v.error && v.error.message;
    v.pause();
    return out;
}
