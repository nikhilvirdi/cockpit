const { isMainThread, parentPort, Worker, workerData } = require('node:worker_threads');

async function analyzeJavaScript(root, signal) {
  signal?.throwIfAborted();
  const worker = new Worker(__filename, { workerData: root });
  const abort = () => { void worker.terminate(); };
  try {
    const graph = await new Promise((resolve, reject) => {
      worker.once('message', resolve);
      worker.once('error', reject);
      worker.once('exit', () => reject(signal?.reason ?? new Error('The JavaScript analyzer worker exited without a result.')));
      signal?.addEventListener('abort', abort, { once: true });
    });
    signal?.throwIfAborted();
    return graph;
  } finally {
    signal?.removeEventListener('abort', abort);
    await worker.terminate();
  }
}

if (isMainThread) module.exports = { analyzeJavaScript };
else {
  const { analyzeDependencyGraph, buildDependencyGraph } = require('@cockpit/core');
  parentPort.postMessage(analyzeDependencyGraph(buildDependencyGraph(workerData), { rootDir: workerData }));
}
