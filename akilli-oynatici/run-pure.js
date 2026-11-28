// Runs a pure, self-contained function on a worker thread so heavy number crunching
// doesn't freeze Electron's main process. `src` must define `name` and everything it uses.
const { Worker } = require('node:worker_threads');

function runPure(src, name, args) {
    return new Promise((resolve, reject) => {
        const code = `const { parentPort, workerData } = require('node:worker_threads');\n${src}\nparentPort.postMessage(${name}(...workerData));`;
        const w = new Worker(code, { eval: true, workerData: args });
        w.once('message', resolve);
        w.once('error', reject);
        w.once('exit', (c) => { if (c !== 0) reject(new Error('worker exited with ' + c)); });
    });
}

module.exports = { runPure };
