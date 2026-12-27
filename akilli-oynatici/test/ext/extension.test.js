// The browser extension, loaded into a throwaway Chrome profile over DevTools (Chrome ignores
// --load-extension since 137): frame-blocking headers are removed only for the player page, and
// each player tab sends the Referer of the site its video came from.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { spawn, execSync } = require('node:child_process');
const { tmp } = require('../helpers');

const CHROME = ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(p => fs.existsSync(p));
const EXT = path.resolve(__dirname, '..', '..', '..', 'video-aggregator-extension');
const W = (ms) => new Promise(r => setTimeout(r, ms));

let dir, chrome, port, servers = [];
const listen = (handler) => new Promise(r => { const s = http.createServer(handler).listen(0, '127.0.0.1', () => { servers.push(s); r(`http://127.0.0.1:${s.address().port}`); }); });

async function connect(target) {
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
    let id = 0; const pending = new Map();
    ws.onmessage = (m) => { const d = JSON.parse(m.data); if (pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } };
    const send = (method, params) => new Promise(r => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
    const ev = async (expression) => {
        const d = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, replMode: true });
        if (d.result.exceptionDetails) throw new Error(d.result.exceptionDetails.exception?.description || 'evaluate failed');
        return d.result.result.value;
    };
    return { send, ev, close: () => ws.close() };
}
const targets = () => fetch(`http://127.0.0.1:${port}/json/list`).then(r => r.json());
// Text of every frame (frames from another origin are their own targets) whose URL starts with `url`
async function frameTexts(url) {
    const out = [];
    for (const t of (await targets()).filter(t => t.type === 'iframe' && t.url.startsWith(url))) {
        const c = await connect(t); out.push(await c.ev('document.body.innerText')); c.close();
    }
    return out;
}

let bg, extId;
before(async () => {
    assert.ok(CHROME, 'Chrome is needed for the extension tests');
    dir = tmp('ext');
    chrome = spawn(CHROME, ['--headless=new', `--user-data-dir=${dir}`, '--enable-unsafe-extension-debugging', '--remote-debugging-port=0', '--remote-allow-origins=*',
        '--no-first-run', '--lang=tr', '--no-default-browser-check', 'about:blank'], { stdio: 'ignore' });
    for (let i = 0; i < 80 && !port; i++) { await W(250); try { port = fs.readFileSync(path.join(dir, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch (e) {} }
    const browser = await connect(await fetch(`http://127.0.0.1:${port}/json/version`).then(r => r.json()));
    const r = await browser.send('Extensions.loadUnpacked', { path: EXT });
    assert.ok(r.result, 'loadUnpacked: ' + JSON.stringify(r.error));
    extId = r.result.id;
    browser.close();
    for (let i = 0; i < 40 && !bg; i++) {
        await W(250);
        const t = (await targets()).find(t => t.type === 'service_worker' && t.url.startsWith(`chrome-extension://${extId}/`));
        if (t) bg = await connect(t);
    }
    assert.ok(bg, 'extension service worker');
});
after(async () => {
    bg && bg.close();
    servers.forEach(s => s.close());
    if (chrome) { try { execSync(process.platform === 'win32' ? `taskkill /F /T /PID ${chrome.pid}` : `kill -9 ${chrome.pid}`, { stdio: 'ignore' }); } catch (e) {} }
    await W(1000);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('frame-blocking headers are removed only for frames the player opens', async () => {
    const rules = await bg.ev(`(await chrome.declarativeNetRequest.getSessionRules()).map(r => r.condition)`);
    assert.deepStrictEqual(rules, [{ initiatorDomains: [extId], resourceTypes: ['sub_frame'] }]);

    const deny = await listen((q, res) => { res.writeHead(200, { 'Content-Type': 'text/html', 'X-Frame-Options': 'DENY' }); res.end('DENY PAGE'); });
    const site = await listen((q, res) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(`<iframe src="${deny}/"></iframe>`); });
    const normal = await bg.ev(`(await chrome.tabs.create({ url: ${JSON.stringify(site + '/')} })).id`);
    await W(2500);
    const blocked = await frameTexts(deny);
    await bg.ev(`await chrome.tabs.remove(${normal})`);
    await bg.ev(`(await chrome.tabs.create({ url: chrome.runtime.getURL('player.html?src=' + encodeURIComponent(${JSON.stringify(deny + '/')}) + '&streamType=iframe') })).id`);
    await W(3500);
    const inPlayer = await frameTexts(deny);
    assert.ok(!blocked.includes('DENY PAGE'), 'a normal page could frame it: ' + JSON.stringify(blocked));
    assert.ok(inPlayer.includes('DENY PAGE'), 'the player could not frame it: ' + JSON.stringify(inPlayer));
});

test('a player tab sends its own site\'s Referer, also to a second host; the rule goes with the tab', async () => {
    const seen = [], cors = { 'Access-Control-Allow-Origin': '*' };
    const segments = (await listen((q, res) => { seen.push([q.url, q.headers.referer]); res.writeHead(200, cors); res.end(); })).replace('127.0.0.1', 'localhost');
    const list = await listen((q, res) => {
        seen.push([q.url, q.headers.referer]);
        res.writeHead(200, { ...cors, 'Content-Type': 'application/vnd.apple.mpegurl' });
        res.end(`#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\n${segments}/0.ts\n#EXT-X-ENDLIST\n`);
    });
    // Two sites sharing the same video host, both open at once
    const open = (n) => bg.ev(`(await openPlayer({ url: 'https://page.example/', title: 'T', index: 0 }, '${list}/${n}.m3u8', 'hls', null, 'https://site${n}.example')).id`);
    const one = await open(1), two = await open(2);
    const of = (what) => [...new Set(seen.filter(s => s[0] === what).map(s => s[1]))].sort();
    for (let i = 0; i < 60 && !(of('/1.m3u8').length && of('/2.m3u8').length); i++) await W(500);   // a busy machine takes its time
    // The segments' host, asked by each page itself: in this test window hls.js does not always get as far as a segment
    for (const n of [1, 2]) {
        const page = await connect((await targets()).find(t => t.type === 'page' && t.url.includes(`F${n}.m3u8`)));
        await page.ev(`(await fetch('${segments}/${n}.ts')).status`);
        page.close();
    }
    assert.deepStrictEqual(of('/1.m3u8'), ['https://site1.example/'], JSON.stringify(seen));
    assert.deepStrictEqual(of('/2.m3u8'), ['https://site2.example/'], JSON.stringify(seen));
    assert.deepStrictEqual([of('/1.ts'), of('/2.ts')], [['https://site1.example/'], ['https://site2.example/']], JSON.stringify(seen));
    await bg.ev(`await chrome.tabs.remove([${one}, ${two}])`);
    await W(500);
    const left = await bg.ev(`(await chrome.declarativeNetRequest.getSessionRules()).flatMap(r => r.condition.tabIds || [])`);
    assert.ok(!left.includes(one) && !left.includes(two), JSON.stringify(left));
});

async function clickOpenButton(page) {
    await page.send('Page.bringToFront');
    const box = await page.ev(`await (async () => {
        const find = () => [...document.querySelectorAll('div')].find(e => e.style.zIndex === '2147483647');
        for (let i = 0; !find() && i < 50; i++) await new Promise(r => setTimeout(r, 100));
        const host = find();
        if (!host) return null;
        await new Promise(r => setTimeout(r, 450)); // the button animates inside a closed shadow root
        const r = host.getBoundingClientRect(), x = r.left + 30, y = r.top + r.height / 2;
        return { x, y, hit: document.elementFromPoint(x, y) === host };
    })()`);
    assert.ok(box?.hit, 'open button not reachable: ' + JSON.stringify(box));
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
        const reply = await page.send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: 1 });
        assert.ifError(reply.error);
    }
}

test('a page that loads a stream gets an "EchoPlay\'de aç" button that opens the player', async () => {
    const site = await listen((q, res) => {
        if (q.url.startsWith('/v.m3u8')) { res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' }); return res.end('#EXTM3U\n'); }
        res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(`<title>Dizi 1. Bölüm</title><script>fetch('/v.m3u8')</script>`);
    });
    const tabId = await bg.ev(`(await chrome.tabs.create({ url: ${JSON.stringify(site + '/')} })).id`);
    await W(2500);
    const page = await connect((await targets()).find(t => t.type === 'page' && t.url.startsWith(site)));
    await clickOpenButton(page);
    page.close();
    await W(2000);
    const player = (await targets()).find(t => t.type === 'page' && t.url.startsWith(`chrome-extension://${extId}/player.html`) && t.url.includes('v.m3u8'));
    assert.ok(player, 'player opened with the stream');
    await bg.ev(`await chrome.tabs.remove(${tabId})`);
});

test('the page button shows why it could not open a video', async () => {
    const site = await listen((q, res) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<title>Boş</title><p>video yok</p>'); });
    const tabId = await bg.ev(`(await chrome.tabs.create({ url: ${JSON.stringify(site + '/')} })).id`);
    await W(1500);
    await bg.ev(`await chrome.scripting.executeScript({ target: { tabId: ${tabId} }, func: injectOpenButton }); true`);
    const page = await connect((await targets()).find(t => t.type === 'page' && t.url.startsWith(site)));
    await clickOpenButton(page);
    await W(1500);
    // The shadow root is closed: read the label through the accessibility tree
    const { result } = await page.send('Accessibility.getFullAXTree', {});
    const texts = result.nodes.map(n => n.name && n.name.value).filter(Boolean).join(' | ');
    page.close();
    await bg.ev(`await chrome.tabs.remove(${tabId})`);
    assert.match(texts, /Sayfada video bulunamadı/);
});

test('"Masaüstünde Aç" keeps the page and opens no helper tab; the stream remembers who loaded it', async () => {
    const player = await listen((q, res) => {
        if (q.url.startsWith('/v.m3u8')) { res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl', 'Access-Control-Allow-Origin': '*' }); return res.end('#EXTM3U\n'); }
        res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(`<script>fetch('/v.m3u8')</script>`);
    });
    const site = await listen((q, res) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(`<title>Bölüm</title><iframe src="${player}/"></iframe>`); });
    const tabId = await bg.ev(`(await chrome.tabs.create({ url: ${JSON.stringify(site + '/')} })).id`);
    await W(2500);
    // Top-level awaits (REPL mode): the last expression is the value
    const r = await bg.ev(`
        var dTab = await chrome.tabs.get(${tabId});
        var dBefore = (await chrome.tabs.query({})).length;
        var dS = pickStream(await capturedStreams(dTab.id));
        await openInDesktop(dTab, dS.url, dS.type, null, dS.referer);
        await new Promise(r => setTimeout(r, 1500));
        ({ referer: dS.referer, tabs: (await chrome.tabs.query({})).length - dBefore, url: (await chrome.tabs.get(dTab.id)).url })`);
    await bg.ev(`await chrome.tabs.remove(${tabId})`);
    assert.strictEqual(r.referer, player, JSON.stringify(r));
    assert.strictEqual(r.tabs, 0, JSON.stringify(r));
    assert.strictEqual(r.url, site + '/', JSON.stringify(r));
});
