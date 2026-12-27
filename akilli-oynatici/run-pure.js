// Runs a pure, self-contained function on a worker thread so heavy number crunching
// doesn't freeze Electron's main process. `src` must define `name` and everything it uses.
const { Worker } = require('node:worker_threads');

function runPure(src, name, args, signal) {
    return new Promise((resolve, reject) => {
        if (signal && signal.aborted) return reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
        const code = `const { parentPort, workerData } = require('node:worker_threads');\n${src}\nparentPort.postMessage(${name}(...workerData));`;
        const w = new Worker(code, { eval: true, workerData: args });
        const onAbort = () => { w.terminate(); reject(Object.assign(new Error('Aborted'), { name: 'AbortError' })); };
        if (signal) signal.addEventListener('abort', onAbort, { once: true });
        const clear = () => { if (signal) signal.removeEventListener('abort', onAbort); };
        w.once('message', (v) => { clear(); resolve(v); });
        w.once('error', (e) => { clear(); reject(e); });
        w.once('exit', (c) => { clear(); if (c !== 0) reject(new Error('worker exited with ' + c)); });
    });
}

module.exports = { runPure };
