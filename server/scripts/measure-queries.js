const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { analyzeWorkspace, findDependencyImpact, findDependencyPaths } = require('@cockpit/core');
const { indexGraphs } = require('../../client/src/graphView.ts');
const { checkout } = require('./check-corpus');
const { syntheticBundle } = require('./measure-performance');
const { extractZip } = require('../src/archive');
const { ingestionLimits } = require('../src/ingestion');
const { nativeProvider } = require('../src/native-runner');
const corpus = require('../test/corpus.json');

function medianMicroseconds(run) {
  for (let i = 0; i < 200; i++) run();
  const samples = [];
  for (let i = 0; i < 1000; i++) {
    const start = process.hrtime.bigint();
    run();
    samples.push(Number(process.hrtime.bigint() - start) / 1000);
  }
  samples.sort((a, b) => a - b);
  return (samples[499] + samples[500]) / 2;
}

function measure(index, synthetic) {
  let { source, target } = index.edges[0];
  if (synthetic) {
    source = index.nodes.find(node => node.file === 'src/group-0/file-19.ts').id;
    target = index.nodes.find(node => node.file === 'src/group-0/file-0.ts').id;
  }
  const pathSearch = () => findDependencyPaths(index, source, target);
  const impactSearch = () => findDependencyImpact(index, target, 'all');
  const paths = pathSearch();
  const { dependents } = impactSearch();
  assert.ok(paths.length && dependents.includes(source));
  if (synthetic) {
    assert.equal(paths[0].hops.length, 19);
    assert.equal(dependents.length, 19);
  }
  return { source: index.byId.get(source).detail, target: index.byId.get(target).detail,
    hops: paths[0].hops.length, dependents: dependents.length, nodes: index.nodes.length, edges: index.edges.length,
    pathUs: medianMicroseconds(pathSearch), impactUs: medianMicroseconds(impactSearch) };
}

async function main() {
  const largest = [...corpus].sort((a, b) => b.expected.files - a.expected.files)[0];
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'cockpit-query-benchmark-'));
  try {
    for (const entry of [largest, { repo: 'synthetic', expected: { files: 2000 } }]) {
      const root = await fs.mkdtemp(path.join(temporary, 'source-'));
      if (entry.commit) await checkout(entry, root);
      else {
        const archive = path.join(temporary, 'synthetic.zip');
        syntheticBundle(archive);
        await extractZip(archive, root, { ...ingestionLimits(), signal: AbortSignal.timeout(60_000) });
      }
      const graph = await analyzeWorkspace(root, { analyzeNative: nativeProvider(temporary) });
      assert.equal(graph.nodes.filter(node => node.kind !== 'package').length, entry.expected.files);
      const index = indexGraphs(graph);
      console.log(JSON.stringify({ repo: entry.repo, files: measure(index.files, !entry.commit),
        calls: measure(index.functions, !entry.commit) }));
    }
  } finally {
    await fs.rm(temporary, { recursive: true, force: true, maxRetries: 3 });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
