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
        probeMedia: 'probe-media', hasVideoFrames: 'has-video-frames',
        getTransmuxStreamUrl: 'get-transmux-url', adjacentEpisode: 'adjacent-episode', listFolder: 'list-folder',
        screenshot: 'screenshot', thumbnails: 'thumbnails', skipTimes: 'skip-times', extractAss: 'extract-ass',
        // No assetUrl: the page is http://localhost and loads vendor/ itself (Node's asset server has no CORS)
        systemFont: 'system-font', loadState: 'state-load',
        extractEmbeddedSubtitle: 'extract-embedded-subtitle', scoreSubtitle: 'score-subtitle', resetAll: 'reset-all-data',
        readSubtitleFile: 'read-subtitle-file'
    };

    /**
     * @param {{ send(name: string, payload: any): void, on(name: string, cb: (payload: any) => void): void }} channel
     * @param {{ timeoutMs?: number, deadlineMs?: number, restartNode?: () => void }} [opts]
     */
    function createAndroidApi(channel, { timeoutMs, deadlineMs, restartNode = () => {} } = {}) {
        let nextId = 0, ready = false, boot, fileBase = '';
        const pending = new Map();   // id -> { req, resolve, reject, timer, sentTo }
        const streamUrls = new Map(); // virtualPath (content://...#/name) -> local zero-copy HTTP Range URL
        let copiedFile;
        const listeners = {};
        const waitingFiles = [], paths = [];
        const mediaPath = (key) => copiedFile && copiedFile.key === key ? copiedFile.path : streamUrls.get(key) || key;
        const openPath = (p) => {
            if (!fileBase || !listeners['open-external-file']?.length) {
                waitingFiles.push(p);
                return;
            }
            for (const cb of listeners['open-external-file']) cb(p);
        };

        const sendNow = (p) => {
            p.sent = true;
            p.sentTo = boot;
            channel.send('rpc', p.req);
            clearTimeout(p.timer);
            // No RPC reply in time: Node may be stuck or gone. Ask (restartNode); a 'ready' from a new
            // Node process resends. A slow call to a live Node (subtitle search) is not sent twice.
            const slow = ['probe-media', 'thumbnails', 'score-subtitle'].includes(p.req.method);
            p.timer = setTimeout(() => { if (pending.has(p.req.id)) restartNode(); }, timeoutMs ?? (slow ? 30000 : 5000));
        };

        channel.on('rpc', (res) => {
            const p = res && pending.get(res.id);
            if (!p) return;
            pending.delete(res.id);
            clearTimeout(p.timer);
            clearTimeout(p.deadline);
            if (!res.ok) { p.reject(new Error(res.error)); return; }
            const binary = ['extract-ass', 'system-font', 'read-subtitle-file'].includes(p.req.method);
            p.resolve(binary ? decode(res.value) : res.value);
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
                if (fileBase) for (const file of waitingFiles.splice(0)) openPath(file);
            }
            for (const cb of listeners[ev.name] || []) cb(ev.data);
        });

        const call = (method, args) => new Promise((resolve, reject) => {
            if (typeof args[0] === 'string') {
                args = [mediaPath(args[0]), ...args.slice(1)];
            }
            const p = { req: { id: ++nextId, method, args }, resolve, reject, timer: null, sent: false, sentTo: undefined };
            // Include startup and retries. A thumbnail job alone may take five minutes.
            const limit = /^(state-|reset-all-data)/.test(method) ? 15000 : method === 'probe-media' ? 50000
                : /^extract-/.test(method) ? 7200000 : 330000;   // reads the whole file; Node has its own limit by size (readTimeout)
            p.deadline = setTimeout(() => {
                pending.delete(p.req.id);
                clearTimeout(p.timer);
                reject(new Error(method + ' timed out'));
            }, deadlineMs ?? limit);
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
            registerStreamUrl: (virtualPath, url) => {
                if (copiedFile?.key === virtualPath) copiedFile = undefined;
                // Mirror PickedStream's four grants, including repeated picks of the same file.
                paths.push([virtualPath, url]);
                streamUrls.set(virtualPath, url);
                if (paths.length > 4) {
                    const [old, previous] = paths.shift();
                    if (streamUrls.get(old) === previous) streamUrls.delete(old);
                }
            },
            registerCopyPath: (key, path) => {
                // The native cache keeps one completed copy, independent of the stream grants.
                copiedFile = { key, path };
                streamUrls.delete(key);
            },
            hasStreamUrl: (virtualPath) => streamUrls.has(virtualPath),
            clearPickedMedia: () => {
                copiedFile = undefined;
                streamUrls.clear();
                paths.length = 0;
                waitingFiles.length = 0;
            },
            // The page is http://localhost: it can't load file://, so Node serves the file (with Range)
            // Keep directories in the URL so HLS can resolve relative segments and child playlists.
            toFileUrl: (key) => {
                const p = mediaPath(key);
                return /^https?:/i.test(p) ? p
                    : fileBase + p.replace(/^\//, '').split('/').map(encodeURIComponent).join('/');
            },
            // No setPiP/onPiPChanged: those switch the page to the desktop window frame (title bar, mini window)
            onOpenExternalFile: (cb) => {
                listen('open-external-file')(cb);
                if (fileBase && waitingFiles.length) for (const file of waitingFiles.splice(0)) openPath(file);
            },
            onOpenExternalUrl: listen('open-external-url'),
            onCopyProgress: listen('copy-progress'),
            openPath,
            saveState: (state, flush) => call('state-save', [state, !!flush])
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
    const pathOf = (info, key = info?.virtualPath) => {
        if (!info) return null;
        if (key && info.streamUrl) {
            api.registerStreamUrl(key, info.streamUrl);
            return key;
        }
        if (key && (info.copyPath || info.path)) {
            api.registerCopyPath(key, info.copyPath || info.path);
            return key;
        }
        return info.path || root.safToPath(info.docId) || null;
    };
    api.setImmersive = (on, portrait) => files('setImmersive', { on, portrait: !!portrait }).catch(() => {});
    api.hasAllFilesAccess = () => files('hasAllFilesAccess').then(r => !!r.value, () => false);
    // The backup in Documents/ is readable only with access to all files (not just videos, the Google Play
    // edition's): Node must know whether "missing" is real
    const loadState = api.loadState;
    api.loadState = async () => {
        const access = await files('hasAllFilesAccess').catch(() => null);
        const state = await (access ? loadState(!!access.allFiles, access.documentsBackup !== false) : loadState(false));
        const history = state.history || [];
        const keys = [...Object.keys(state.positions || {}), ...Object.keys(state.subs || {}), ...history.map(h => h?.path)];
        if (!keys.some(p => typeof p === 'string' && /\/picked\/[\da-f-]{36}\//i.test(p))) return state;
        const grants = await files('pickedGrants').catch(() => ({}));
        const resolve = (key) => {
            if (typeof key !== 'string') return key;
            const slash = key.lastIndexOf('/');
            const uri = grants[key.slice(0, slash)];
            return uri ? uri + '#/' + key.slice(slash + 1) : key;
        };
        for (const entries of [state.positions, state.subs]) {
            for (const key of Object.keys(entries || {})) {
                const path = resolve(key);
                if (path === key) continue;
                if (!Object.hasOwn(entries, path)) entries[path] = entries[key];
                delete entries[key];
            }
        }
        const seen = new Set();
        state.history = history.map(h => h && { ...h, key: resolve(h.key), path: resolve(h.path) }).filter(h => {
            if (!h || seen.has(h.key)) return false;
            seen.add(h.key);
            return true;
        });
        for (const folder of state.folders || []) if (folder?.last) folder.last.key = resolve(folder.last.key);
        return state;
    };
    api.requestAllFilesAccess = () => files('requestAllFilesAccess').catch(() => {});
    const resetAll = api.resetAll;
    let freshlyPickedCopy;
    api.resetAll = async () => {
        freshlyPickedCopy = undefined;
        try { await files('clearPickedCache'); }
        finally { api.clearPickedMedia(); }
        return resetAll();
    };
    // Reopening a persisted content:// record from watch history after an app restart
    const baseOpenPath = api.openPath;
    api.openPath = (p) => {
        const isFreshCopy = p === freshlyPickedCopy;
        freshlyPickedCopy = undefined;
        if (typeof p === 'string' && p.startsWith('content://') && !isFreshCopy && !api.hasStreamUrl(p)) {
            const [uri, cachedName] = p.split('#/');
            return files('openContentUri', { uri, cachedName }).then((info) => {
                const resolved = pathOf(info, p);
                if (resolved) baseOpenPath(resolved);
                else root.showFeedback?.('<i class="ph-bold ph-warning"></i> Dosya açılamadı', root.innerWidth / 2);
            }, (e) => {
                const message = String(e && e.message);
                if (/cancel/i.test(message)) return;
                const noSpace = /nospace/i.test(message);
                root.showFeedback?.('<i class="ph-bold ph-warning"></i> '
                    + (noSpace ? 'Telefonda bu dosya için yeterli boş yer yok' : 'Dosya açılamadı'), root.innerWidth / 2);
            });
        }
        baseOpenPath(p);
    };
    // Native pickers: a path or stable content:// key; '' when cancelled; null when the web
    // <input type=file> must be used instead (folder listing still requires file access)
    const picked = async (method) => {
        if (method === 'pickFolder' && !(await api.hasAllFilesAccess())) return null;
        return files(method).then((info) => {
            const p = pathOf(info);
            if (info?.copyPath) freshlyPickedCopy = p;
            return p;
        }, (e) => {
            const msg = String(e && e.message);
            if (/nospace/i.test(msg)) throw new Error('nospace');   // a non-seekable cloud file too big to copy
            return /cancel/i.test(msg) ? '' : null;
        });
    };
    api.cancelCopy = () => files('cancelCopy');
    api.pickFile = () => picked('pickFile');
    api.pickFolder = () => picked('pickFolder');
    cap.nativeCallback('Files', 'addListener', { eventName: 'copyProgress' }, (p) => {
        handlers['event'] && handlers['event']({ name: 'copy-progress', data: p });
    });
    // "Open with EchoPlay": the plugin keeps the event until this listener exists (cold start)
    cap.nativeCallback('Files', 'addListener', { eventName: 'openFile' }, (info) => {
        const p = pathOf(info);
        const open = () => (p ? baseOpenPath(p) : root.showFeedback?.('<i class="ph-bold ph-warning"></i> '
            + (info && info.noSpace ? 'Telefonda bu dosya için yeterli boş yer yok' : 'Dosya açılamadı'), root.innerWidth / 2));
        // This script runs in <head>: on a cold start the player's listeners don't exist yet
        if (root.document.readyState === 'loading') root.document.addEventListener('DOMContentLoaded', open, { once: true });
        else open();
    });
    // The screen stays on while the main video plays
    const awake = (on) => (e) => { if (e.target && e.target.id === 'myPlayer') files('keepAwake', { on }); };
    root.document.addEventListener('playing', awake(true), true);
    for (const ev of ['pause', 'ended', 'emptied']) root.document.addEventListener(ev, awake(false), true);
})(this);
