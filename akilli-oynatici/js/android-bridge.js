// window.electronAPI for the Android APK: the same methods as preload.js, answered by the Node side
// (android-node/main.js) over the Capacitor Node plugin. Request { id, method, args } on 'rpc',
// reply { id, ok, value | error }; Node pushes { name, data } on 'event'.
(function (root) {
    // Node sends bytes (fonts, subtitle files) as { __b64 }: the bridge carries JSON only
    function decode(v) {
        if (Array.isArray(v)) return v.map(decode);
        if (v && typeof v === 'object') {
            if (typeof v.__b64 === 'string') {
                const bin = atob(v.__b64), out = new Uint8Array(bin.length);
                for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
                return out;
            }
            const o = {};
            for (const k of Object.keys(v)) o[k] = decode(v[k]);
            return o;
        }
        return v;
    }

    // preload.js method -> handlers.js channel
    const CALLS = {
        readLocalM3u8: 'read-local-m3u8', probeMedia: 'probe-media', hasVideoFrames: 'has-video-frames',
        getTransmuxStreamUrl: 'get-transmux-url', adjacentEpisode: 'adjacent-episode', listFolder: 'list-folder',
        screenshot: 'screenshot', thumbnails: 'thumbnails', skipTimes: 'skip-times', extractAss: 'extract-ass',
        // No assetUrl: the page is http://localhost and loads vendor/ itself (Node's asset server has no CORS)
        systemFont: 'system-font', loadState: 'state-load',
        extractEmbeddedSubtitle: 'extract-embedded-subtitle', findSubtitles: 'find-subtitles',
        downloadSubtitleCandidate: 'download-subtitle-candidate', scoreSubtitle: 'score-subtitle',
        readSubtitleFile: 'read-subtitle-file'
    };

    /**
     * @param {{ send(name: string, payload: any): void, on(name: string, cb: (payload: any) => void): void }} channel
     * @param {{ timeoutMs?: number, restartNode?: () => void }} [opts]
     */
    function createAndroidApi(channel, { timeoutMs = 5000, restartNode = () => {} } = {}) {
        let nextId = 0, ready = false, boot, fileBase = '';
        const pending = new Map();   // id -> { req, resolve, reject, timer, sentTo }
        const listeners = {};

        const sendNow = (p) => {
            p.sent = true;
            p.sentTo = boot;
            channel.send('rpc', p.req);
            clearTimeout(p.timer);
            // No reply in time: Node may be stuck or gone. Ask (restartNode); a 'ready' from a new
            // Node process resends. A slow call to a live Node (subtitle search) is not sent twice.
            p.timer = setTimeout(() => { if (pending.has(p.req.id)) restartNode(); }, timeoutMs);
        };

        channel.on('rpc', (res) => {
            const p = res && pending.get(res.id);
            if (!p) return;
            pending.delete(res.id);
            clearTimeout(p.timer);
            if (res.ok) p.resolve(decode(res.value)); else p.reject(new Error(res.error));
        });
        channel.on('event', (ev) => {
            if (!ev) return;
            if (ev.name === 'ready') {
                const data = ev.data || {};
                if (data.fileBase) fileBase = data.fileBase;
                boot = data.boot;
                ready = true;
                // Never sent, or sent to a Node process that is gone
                for (const p of pending.values()) if (!p.sent || p.sentTo !== boot) sendNow(p);
            }
            for (const cb of listeners[ev.name] || []) cb(ev.data);
        });

        const call = (method, args) => new Promise((resolve, reject) => {
            const p = { req: { id: ++nextId, method, args }, resolve, reject, timer: null, sent: false, sentTo: undefined };
            pending.set(p.req.id, p);
            if (ready) sendNow(p);
        });
        const listen = (name) => (cb) => { (listeners[name] = listeners[name] || []).push(cb); };

        const api = {
            isElectron: true,
            platform: 'android',
            noAutoSubs: false,
            // Set by the native file picker (Task 2.2); a plain <input type=file> file has no path
            getPathForFile: (file) => (file && file.__androidPath) || '',
            // The page is http://localhost: it can't load file://, so Node serves the file (with Range)
            toFileUrl: (p) => fileBase + encodeURIComponent(p),
            // No setPiP/onPiPChanged: those switch the page to the desktop window frame (title bar, mini window)
            onOpenExternalFile: listen('open-external-file'),
            onOpenExternalUrl: listen('open-external-url'),
            openPath: (p) => { for (const cb of listeners['open-external-file'] || []) cb(p); },
            // No sync IPC here: the app saves again on pause, so a lost last write costs seconds of position
            saveState: (state) => {
                const req = { id: ++nextId, method: 'state-save', args: [state] };
                if (ready) channel.send('rpc', req);
                return true;
            }
        };
        for (const [name, method] of Object.entries(CALLS)) api[name] = (...args) => call(method, args);
        return api;
    }

    if (typeof module === 'object' && module.exports) {
        module.exports = { createAndroidApi, decode };
        return;
    }
    // Capacitor's injected native bridge (no @capacitor/core bundle here): the same calls core's
    // registerPlugin proxies make for the Node plugin's send() and addListener('message')
    const cap = root.Capacitor;
    if (!cap || !cap.getPlatform || cap.getPlatform() !== 'android' || !cap.nativeCallback) return;
    const send = (eventName, payload) => cap.nativePromise('Nodejs', 'send', { eventName, args: payload === undefined ? [] : [payload] })
        .catch(() => {});   // Node not started yet: the 'ready' event resends
    const handlers = {};
    cap.nativeCallback('Nodejs', 'addListener', { eventName: 'message' }, (e) => {
        const cb = e && handlers[e.eventName];
        if (cb) cb((e.args || [])[0]);
    });
    root.electronAPI = createAndroidApi({ send, on: (name, cb) => { handlers[name] = cb; } }, {
        // The plugin can't stop or restart Node: ask whether it is alive; its 'ready' reply resends
        restartNode: () => send('ping')
    });
    // Node may have started before this page: ask it to say 'ready' again
    send('ping');

    // The app's own native plugin (android/.../FilesPlugin.java)
    const files = (method, options) => cap.nativePromise('Files', method, options || {});
    const api = root.electronAPI;
    const pathOf = (info) => (info && (info.path || root.safToPath(info.docId))) || null;
    api.setImmersive = (on, portrait) => files('setImmersive', { on, portrait: !!portrait }).catch(() => {});
    api.hasAllFilesAccess = () => files('hasAllFilesAccess').then(r => !!r.value, () => false);
    // The backup in Documents/ is readable only with that access: Node must know whether "missing" is real
    const loadState = api.loadState;
    api.loadState = () => api.hasAllFilesAccess().then(loadState);
    api.requestAllFilesAccess = () => files('requestAllFilesAccess').catch(() => {});
    // Native pickers: a path for ffmpeg; '' when cancelled; null when the web <input type=file> must
    // be used instead (no all-files access, or a document that is not a plain file)
    const picked = async (method) => {
        if (!(await api.hasAllFilesAccess())) return null;
        return files(method).then(pathOf, (e) => {
            const msg = String(e && e.message);
            if (/nospace/i.test(msg)) throw new Error('nospace');   // a cloud file too big to copy to the phone
            return /cancel/i.test(msg) ? '' : null;
        });
    };
    api.pickFile = () => picked('pickFile');
    api.pickFolder = () => picked('pickFolder');
    // "Open with EchoPlay": the plugin keeps the event until this listener exists (cold start)
    cap.nativeCallback('Files', 'addListener', { eventName: 'openFile' }, (info) => {
        const p = pathOf(info);
        if (!p) return;
        // This script runs in <head>: on a cold start the player's listeners don't exist yet
        if (root.document.readyState === 'loading') root.document.addEventListener('DOMContentLoaded', () => api.openPath(p), { once: true });
        else api.openPath(p);
    });
    // The screen stays on while the main video plays
    const awake = (on) => (e) => { if (e.target && e.target.id === 'myPlayer') files('keepAwake', { on }); };
    root.document.addEventListener('playing', awake(true), true);
    for (const ev of ['pause', 'ended', 'emptied']) root.document.addEventListener(ev, awake(false), true);
})(this);
