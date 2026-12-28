// Unit tests for MediaStreamAdapter.loadTransmux: timestampOffset, QuotaExceededError recovery, and seek/audio cancellation.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function makeHarness(fetchImpl) {
    const listeners = (target) => {
        const map = new Map();
        target.addEventListener = (ev, fn, opts) => {
            const list = map.get(ev) || [];
            list.push({ fn, once: !!(opts && opts.once) });
            map.set(ev, list);
        };
        target.removeEventListener = (ev, fn) => {
            const list = map.get(ev);
            if (list) map.set(ev, list.filter(x => x.fn !== fn));
        };
        target.emit = (ev, arg) => {
            const list = (map.get(ev) || []).slice();
            for (const entry of list) {
                if (entry.once) target.removeEventListener(ev, entry.fn);
                entry.fn(arg);
            }
        };
        return target;
    };

    let msInstance = null;
    class FakeMediaSource {
        constructor() {
            this.readyState = 'open';
            this.duration = NaN;
            this.ended = false;
            this.sb = null;
            listeners(this);
            msInstance = this;
        }
        addSourceBuffer(mime) {
            this.mime = mime;
            const ranges = [];
            const sb = listeners({
                updating: false,
                timestampOffset: 0,
                appended: [],
                removed: [],
                failNextQuota: false,
                buffered: {
                    get length() { return ranges.length; },
                    start: (i) => ranges[i][0],
                    end: (i) => ranges[i][1]
                },
                abort() {},
                appendBuffer(buf) {
                    if (this.failNextQuota) {
                        this.failNextQuota = false;
                        throw Object.assign(new Error('QuotaExceededError'), { name: 'QuotaExceededError' });
                    }
                    this.appended.push(Buffer.from(buf));
                    const start = ranges.length ? ranges[0][0] : this.timestampOffset;
                    const end = (ranges.length ? ranges[0][1] : this.timestampOffset) + 10;
                    ranges.splice(0, ranges.length, [start, end]);
                    if (this.onAppend) this.onAppend(this.appended.length);
                },
                remove(from, to) {
                    this.removed.push([from, to]);
                    if (!ranges.length) return;
                    if (to === Infinity || to >= ranges[0][1]) ranges.length = 0;
                    else if (to > ranges[0][0]) ranges[0][0] = to;
                }
            });
            this.sb = sb;
            return sb;
        }
        endOfStream() {
            this.readyState = 'ended';
            this.ended = true;
        }
    }

    const video = listeners({
        src: '',
        currentTime: 0,
        paused: false,
        seeking: false,
        ended: false,
        readyState: 3,
        error: null,
        play: () => Promise.resolve()
    });

    const ctx = {
        window: {},
        MediaSource: FakeMediaSource,
        URL: { createObjectURL: () => 'blob:fake', revokeObjectURL() {} },
        AbortController,
        Uint8Array,
        Date,
        setTimeout,
        clearTimeout,
        setInterval,
        clearInterval,
        console,
        fetch: fetchImpl
    };
    ctx.window = ctx;
    const src = fs.readFileSync(path.join(__dirname, '../../js/media-stream.js'), 'utf8');
    vm.runInNewContext(src, ctx);
    return { adapter: ctx.MediaStreamAdapter, video, getMs: () => msInstance };
}

function fakeResponse(chunks, mediaStart = 0) {
    let i = 0;
    return {
        ok: true,
        status: 200,
        headers: { get: (k) => (k.toLowerCase() === 'x-media-start' ? String(mediaStart) : null) },
        body: {
            getReader: () => ({
                read: async () => (i < chunks.length ? { done: false, value: chunks[i++] } : { done: true }),
                cancel: async () => {}
            })
        }
    };
}

test('loadTransmux sets timestampOffset from X-Media-Start and ends the stream near duration', async () => {
    const { adapter, video, getMs } = makeHarness(async () => fakeResponse([new Uint8Array([1, 2, 3, 4])], 10));
    try {
        adapter.loadTransmux(video, {
            duration: 25,
            start: 10,
            getUrl: async (start, audio) => `http://127.0.0.1/stream?start=${start}&audio=${audio}`
        });
        const ms = getMs();
        ms.emit('sourceopen');
        await new Promise(r => setTimeout(r, 40));
        assert.strictEqual(ms.sb.timestampOffset, 10);
        assert.strictEqual(ms.sb.appended.length, 1);
        assert.strictEqual(ms.ended, true);
    } finally {
        adapter.stopTransmux();
    }
});

test('loadTransmux recovers from QuotaExceededError by removing old buffered range and retrying', async () => {
    let releaseChunk1;
    const chunk0Appended = new Promise(r => { releaseChunk1 = r; });
    let msRef;
    const { adapter, video, getMs } = makeHarness(async () => {
        const chunks = [new Uint8Array([1, 2]), new Uint8Array([3, 4])];
        let i = 0;
        return {
            ok: true,
            status: 200,
            headers: { get: () => '0' },
            body: {
                getReader: () => ({
                    read: async () => {
                        if (i === 1) await chunk0Appended;
                        return i < chunks.length ? { done: false, value: chunks[i++] } : { done: true };
                    },
                    cancel: async () => {}
                })
            }
        };
    });
    try {
        adapter.loadTransmux(video, {
            duration: 120,
            start: 0,
            getUrl: async () => 'http://127.0.0.1/stream'
        });
        msRef = getMs();
        msRef.emit('sourceopen');
        msRef.sb.onAppend = (count) => {
            if (count === 1) {
                video.currentTime = 30;
                msRef.sb.failNextQuota = true;
                releaseChunk1();
            }
        };
        await new Promise(r => setTimeout(r, 80));
        assert.deepStrictEqual(msRef.sb.removed, [[0, 15]]);
        assert.strictEqual(msRef.sb.appended.length, 2);
    } finally {
        adapter.stopTransmux();
    }
});

test('setAudioIndex aborts the in-flight stream and starts a new request for the selected track', async () => {
    const requests = [];
    let releaseFirst;
    const { adapter, video, getMs } = makeHarness(async (url, opts) => {
        const rec = { url, aborted: false };
        opts.signal.addEventListener('abort', () => { rec.aborted = true; });
        requests.push(rec);
        if (requests.length === 1) {
            await new Promise(r => { releaseFirst = r; });
            throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
        }
        return fakeResponse([new Uint8Array([9, 8, 7])], 5);
    });
    try {
        const ctrl = adapter.loadTransmux(video, {
            duration: 60,
            audioIndex: 0,
            start: 0,
            getUrl: async (start, audio) => `http://127.0.0.1/stream?start=${start}&audio=${audio}`
        });
        const ms = getMs();
        ms.emit('sourceopen');
        await new Promise(r => setTimeout(r, 20));
        video.currentTime = 5;
        await ctrl.setAudioIndex(1);
        releaseFirst();
        await new Promise(r => setTimeout(r, 40));
        assert.strictEqual(requests.length, 2);
        assert.strictEqual(requests[0].aborted, true);
        assert.match(requests[1].url, /audio=1/);
        assert.strictEqual(ms.sb.appended.length, 1);
    } finally {
        adapter.stopTransmux();
    }
});
