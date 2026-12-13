const assert = require('node:assert/strict');
const { execFile, fork } = require('node:child_process');
const { once } = require('node:events');
const { openAsBlob } = require('node:fs');
const fs = require('node:fs/promises');
const { createServer } = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');

const execute = promisify(execFile);
const MiB = 1024 * 1024;

async function serve() {
  const containerPeakMiB = {};
  // Strip the benchmark image's cgroup reading before the usual protocol validator.
  const runnerPath = require.resolve('../src/native-runner');
  const { nativeProvider } = require(runnerPath);
  require.cache[runnerPath].exports = { nativeProvider: outputDir => {
    const analyze = nativeProvider(outputDir);
    return async (root, language, signal) => {
      const result = await analyze(root, language, signal);
      const output = result.bytes.toString('utf8');
      const marker = /\ncockpit-memory-peak=(\d+)\n$/.exec(output);
      assert.ok(marker, 'Use the profiling image on a Docker engine with cgroup v2.');
      containerPeakMiB[language] = Number(marker[1]) / MiB;
      return { ...result, bytes: Buffer.from(output.slice(0, marker.index)) };
    };
  } };
  const server = createServer(require('../src/index'));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  process.once('message', () => {
    process.send({ serverPeakMiB: process.resourceUsage().maxRSS / 1024, containerPeakMiB });
    server.close(() => process.disconnect());
  });
  process.send(server.address().port);
}

async function measure(bundle) {
  const form = new FormData();
  form.set('bundle', await openAsBlob(bundle, { type: 'application/zip' }), 'repository.zip');
  const worker = fork(__filename, ['--worker']);
  try {
    const [port] = await once(worker, 'message', { signal: AbortSignal.timeout(15_000) });
    const start = performance.now();
    const response = await fetch(`http://127.0.0.1:${port}/api/analyze-upload`, {
      method: 'POST', body: form, signal: AbortSignal.timeout(180_000),
    });
    const body = await response.text();
    const wallMs = performance.now() - start;
    assert.equal(response.status, 200, body.slice(0, 500));
    const reading = once(worker, 'message', { signal: AbortSignal.timeout(15_000) });
    worker.send('report');
    const [memory] = await reading;
    const graph = JSON.parse(body);
    return { wallMs, ...memory, counts: {
      files: graph.nodes.filter(node => node.kind !== 'package').length,
      dependencies: graph.edges.length,
      calls: graph.functionGraph.edges.length,
    }, coverage: Object.fromEntries(graph.languageCoverage.map(result => [result.language, result.status])) };
  } finally {
    worker.kill();
  }
}

function syntheticBundle(bundle) {
  const AdmZip = require('adm-zip');
  const zip = new AdmZip();
  zip.addFile('tsconfig.json', Buffer.from(JSON.stringify({ include: ['src/**/*.ts'] })));
  for (let group = 0; group < 100; group++) {
    for (let file = 0; file < 20; file++) {
      const code = file === 0 ? 'export function step() { return 1; }\n'
        : `import { step as previous } from './file-${file - 1}';\nexport function step(): number { return previous() + 1; }\n`;
      zip.addFile(`src/group-${group}/file-${file}.ts`, Buffer.from(code));
    }
  }
  zip.writeZip(bundle);
}

async function main() {
  require('../src/docker-runtime').validateImage(process.env.COCKPIT_ANALYZER_IMAGE);
  const { checkout } = require('./check-corpus');
  const corpus = require('../test/corpus.json');
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'cockpit-benchmark-'));
  try {
    for (const entry of [...corpus, { repo: 'synthetic', language: 'typescript',
      expected: { files: 2000, dependencies: 1900, calls: 1900 } }]) {
      const bundle = path.join(temporary, 'repository.zip');
      let checkoutMs;
      if (entry.commit) {
        const root = await fs.mkdtemp(path.join(temporary, 'repo-'));
        const start = performance.now();
        await checkout(entry, root);
        checkoutMs = performance.now() - start;
        await execute('git', ['archive', '--format=zip', '-o', bundle, 'HEAD'], { cwd: root });
      } else {
        syntheticBundle(bundle);
      }
      const result = await measure(bundle);
      assert.deepEqual(result.counts, entry.expected, entry.repo);
      if (['go', 'python', 'java', 'c/cpp'].includes(entry.language)) {
        assert.ok(Object.keys(result.containerPeakMiB).length, `No container memory reading for ${entry.repo}`);
      }
      console.log(JSON.stringify({ repo: entry.repo, language: entry.language, checkoutMs, ...result }));
    }
  } finally {
    await fs.rm(temporary, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
}

if (require.main === module) {
  (process.argv[2] === '--worker' ? serve() : main()).catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = { syntheticBundle };
