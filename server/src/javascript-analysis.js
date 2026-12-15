const { isMainThread, parentPort, Worker, workerData } = require('node:worker_threads');
const { CockpitError } = require('./errors');

async function analyzeJavaScript(root, signal) {
  signal?.throwIfAborted();
  let worker;
  let abort;
  try {
    worker = new Worker(__filename, { workerData: root });
    const graph = await new Promise((resolve, reject) => {
      worker.once('message', resolve);
      worker.once('error', reject);
      worker.once('exit', code => reject(new Error(`The JavaScript analyzer worker exited with code ${code} without a result.`)));
      abort = () => reject(signal.reason);
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) abort();
    });
    signal?.throwIfAborted();
    return graph;
  } catch (cause) {
    signal?.throwIfAborted();
    throw new CockpitError('analyzer_failed', { cause });
  } finally {
    if (abort) signal?.removeEventListener('abort', abort);
    await worker?.terminate();
  }
}

if (isMainThread) module.exports = { analyzeJavaScript };
else {
  const { analyzeDependencyGraph, buildDependencyGraph } = require('@cockpit/core');
  parentPort.postMessage(analyzeDependencyGraph(buildDependencyGraph(workerData), { rootDir: workerData }));
}
