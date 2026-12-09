// Drives the EchoPlay APK's WebView over the Chrome DevTools Protocol, phone on USB.
// Forwards the app's DevTools socket itself (the app must be running, debug build).
// usage: node scripts/android-cdp.mjs eval "<expr>"
//        node scripts/android-cdp.mjs file <script.js> [json-arg]   (script is an expression taking one arg)
//        node scripts/android-cdp.mjs tap <x> <y>                    (CSS pixels)
// CDP_PORT (default 9334) picks the local port.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const PORT = process.env.CDP_PORT || 9334;
const ADB = process.env.ADB || `${process.env.LOCALAPPDATA}/Android/Sdk/platform-tools/adb.exe`;
const adb = (...args) => execFileSync(ADB, args, { encoding: 'utf8' }).trim();

const pid = adb('shell', 'pidof', 'com.vega.echoplay');
if (!pid) { console.error('EchoPlay is not running on the phone'); process.exit(1); }
adb('forward', `tcp:${PORT}`, `localabstract:webview_devtools_remote_${pid}`);

const [cmd, a, b] = process.argv.slice(2);
const tabs = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
const tab = tabs.find(t => t.type === 'page' && t.url.startsWith('http://localhost/'));
if (!tab) { console.error('EchoPlay WebView not found'); process.exit(1); }
const ws = new WebSocket(tab.webSocketDebuggerUrl);
await new Promise(r => ws.onopen = r);
let id = 0; const pending = new Map();
ws.onmessage = e => { const m = JSON.parse(e.data); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
const send = (method, params = {}) => new Promise(r => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });

if (cmd === 'tap') {
    const touchPoints = [{ x: +a, y: +b }];
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints });
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    console.log('tapped');
} else {
    const expression = cmd === 'file' ? `(${fs.readFileSync(a, 'utf8')})(${b || 'null'})` : a;
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    console.log(JSON.stringify(r.result?.result?.value ?? r.result?.exceptionDetails ?? r, null, 1));
}
ws.close(); process.exit(0);
