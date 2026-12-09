// Runs JS in the APK's WebView over the Chrome DevTools Protocol (adb forward first).
// usage: CDP_PORT=9334 node cdp.mjs eval "<expr>"
//        CDP_PORT=9334 node cdp.mjs file <script.js> [json-arg]   (script is an expression taking one arg)
import fs from 'node:fs';
const [cmd, a, b] = process.argv.slice(2);
const tabs = await (await fetch(`http://127.0.0.1:${process.env.CDP_PORT || 9334}/json`)).json();
const tab = tabs.find(t => t.type === 'page' && t.url.startsWith(process.env.CDP_URL || 'http://localhost/'));
if (!tab) { console.error('EchoPlay WebView not found'); process.exit(1); }
const ws = new WebSocket(tab.webSocketDebuggerUrl);
await new Promise(r => ws.onopen = r);
let id = 0; const pending = new Map();
ws.onmessage = e => { const m = JSON.parse(e.data); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
const send = (method, params = {}) => new Promise(r => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
const expression = cmd === 'file' ? `(${fs.readFileSync(a, 'utf8')})(${b || 'null'})` : a;
const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
console.log(JSON.stringify(r.result?.result?.value ?? r.result?.exceptionDetails ?? r, null, 1));
ws.close(); process.exit(0);
