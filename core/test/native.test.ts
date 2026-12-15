import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { analyzeWorkspace, NativeAnalysisError } from '../src';

export async function testNative() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cockpit-json-'));
  try {
    const content = 'def leaf(): pass\r\ndef call(): return "🚀" and leaf()\r\n';
    fs.writeFileSync(path.join(root, 'source.py'), content);
    const leaf = ['source.py', 0, 0, 0, 16];
    const caller = ['source.py', 1, 0, 1, 33];
    const site = ['source.py', 1, 27, 1, 33];
    const output = { bytes: Buffer.from(JSON.stringify({ version: 1, tool: 'jedi 0.19.2',
      files: [['source.py', 'python']], entryPoints: ['source.py', '../escape.py'],
      callables: [[leaf, 'leaf', 'function'], [caller, 'call', 'function']],
      calls: [[site, caller, leaf, 'call'], [site, caller, leaf, 'call'],
        [['source.py', 1, 17, 1, 20], caller, null, 'call', 'Unknown target'],
        [['../escape.py', 0, 0, 0, 1], null, leaf, 'call'], [site, caller, ['source.py', 0, 0, 0, 1], 'call']] })),
    sourceHashes: new Map([['source.py', createHash('sha256').update(content).digest('hex')]]) };
    let scriptRuns = 0;
    const options = { analyzeNative: async () => output, analyzeJavaScript: async () => {
      scriptRuns++;
      throw new Error('Native-only analysis must not start JS/TS.');
    } };
    const graph = await analyzeWorkspace(root, options);
    assert.deepEqual(graph.entryPoints, { files: ['source.py'], unavailable: [] });
    assert.deepEqual(await analyzeWorkspace(root, options), graph);
    assert.equal(scriptRuns, 0);
    assert.equal(graph.functionGraph.edges.length, 1);
    assert.equal(graph.functionGraph.edges[0].sites.length, 1);
    assert.equal(graph.functionGraph.edges[0].sites[0].at.startColumn, 28);
    assert.equal(graph.functionGraph.edges[0].resolution, 'heuristic');
    assert.deepEqual(graph.functionGraph.edges[0].evidence, [graph.functionGraph.edges[0].sites[0].at]);
    assert.equal(graph.functionGraph.unresolved[0].resolution, 'unresolved');
    assert.deepEqual(graph.functionGraph.unresolved[0].evidence, [graph.functionGraph.unresolved[0].at]);
    assert.match(graph.languageCoverage![0].diagnostics.join(' '), /did not match/);
    fs.writeFileSync(path.join(root, 'source.py'), content.replace('and leaf()', 'and fake()'));
    const stale = await analyzeWorkspace(root, options);
    assert.equal(stale.functionGraph.edges.length, 0);
    assert.equal(stale.languageCoverage![0].status, 'failed');
    const missing = await analyzeWorkspace(root);
    assert.match(missing.languageCoverage![0].diagnostics.join(' '), /native analyzer image/);
    assert.deepEqual(missing.entryPoints, { files: [], unavailable: ['python'] });
    const invalid = await analyzeWorkspace(root, { analyzeNative: async () => ({ ...output, bytes: Buffer.from('{') }) });
    assert.match(invalid.languageCoverage![0].diagnostics.join(' '), /invalid JSON/);
    await assert.rejects(analyzeWorkspace(root, { signal: AbortSignal.abort() }), { name: 'AbortError' });
    fs.writeFileSync(path.join(root, 'source.py'), content);
    const withSignatures = JSON.parse(output.bytes.toString());
    const firstSignature = ['source.py', 0, 0, 0, 8];
    const secondSignature = ['source.py', 0, 0, 0, 10];
    withSignatures.calls = [
      [site, caller, leaf, 'call', null, null, secondSignature],
      [site, caller, leaf, 'call', null, null, firstSignature],
      [site, caller, leaf, 'call', null, null, secondSignature],
    ];
    const distinct = await analyzeWorkspace(root, { analyzeNative: async () => ({
      ...output, bytes: Buffer.from(JSON.stringify(withSignatures))
    }) });
    assert.equal(distinct.functionGraph.edges.length, 1);
    assert.deepEqual(distinct.functionGraph.edges[0].sites.map(item => item.signature?.endColumn), [8, 10]);

    const imported = 'value = 1\n';
    fs.writeFileSync(path.join(root, 'lib.py'), imported);
    const header = { frame: 'structural', version: 1, tool: 'jedi 0.19.2',
      files: [['source.py', 'python'], ['lib.py', 'python']],
      callables: [[leaf, 'leaf', 'function'], [caller, 'call', 'function']],
      dependencies: [[['source.py', 0, 0, 0, 3], 'lib.py', 'import']] };
    const frames = [header, { frame: 'semantic', done: 'source.py', calls: [[site, caller, leaf, 'call']] }];
    const checkpoint = { bytes: Buffer.from(frames.map(frame => JSON.stringify(frame)).join('\n') + '\n{"unflushed"'),
      sourceHashes: new Map([...output.sourceHashes, ['lib.py', createHash('sha256').update(imported).digest('hex')]]) };
    for (const interruption of ['deadline', 'memory'] as const) {
      const partial = await analyzeWorkspace(root, { analyzeNative: async () => ({ ...checkpoint, interruption }) });
      assert.ok(partial.edges.some(edge => edge.from === 'source.py' && edge.to === 'lib.py'));
      assert.equal(partial.functionGraph.edges[0].resolution, 'heuristic');
      assert.equal(partial.languageCoverage![0].status, 'partial');
      assert.deepEqual(partial.languageCoverage![0].structural, { status: 'complete', filesDone: 2, filesEligible: 2 });
      assert.deepEqual(partial.languageCoverage![0].semantic, { status: 'partial', filesDone: 1, filesEligible: 2, stopReason: interruption });
    }
    const corrupt = await analyzeWorkspace(root, { analyzeNative: async () => ({
      ...checkpoint,
      bytes: Buffer.from(JSON.stringify(header) + '\n{invalid}\n' + JSON.stringify(frames[1]) + '\n{"unflushed"')
    }) });
    assert.equal(corrupt.languageCoverage![0].status, 'partial');
    assert.equal(corrupt.languageCoverage![0].semantic?.filesDone, 1);
    assert.match(corrupt.languageCoverage![0].diagnostics.join(' '), /Ignored 2 malformed or incomplete analyzer records/);
    fs.unlinkSync(path.join(root, 'lib.py'));

    const empty = JSON.parse(output.bytes.toString());
    empty.calls = [];
    const analyzed = await analyzeWorkspace(root, { analyzeNative: async () => ({ ...output, bytes: Buffer.from(JSON.stringify(empty)) }) });
    assert.equal(analyzed.languageCoverage![0].status, 'complete');
    assert.equal(analyzed.languageCoverage![0].filesAnalyzed, 1);
    assert.equal(analyzed.languageCoverage![0].filesDiscovered, 1);
    assert.match(analyzed.languageCoverage![0].diagnostics.join(' '), /without finding confirmed relationships/);
    for (const reason of ['excluded', 'parse-error', 'no-compile-db', 'unsupported']) {
      const outcome = await analyzeWorkspace(root, { analyzeNative: async () => ({ ...output,
        bytes: Buffer.from(JSON.stringify({ ...empty, fileSkips: [['source.py', reason]] })) }) });
      const coverage = outcome.languageCoverage![0];
      assert.equal(coverage.status, reason === 'excluded' ? 'complete' : reason === 'parse-error' ? 'failed' : 'partial');
      assert.equal(coverage.filesDiscovered, 1);
      assert.equal(coverage.filesAnalyzed, 0);
      assert.equal(coverage.filesVerified, 0);
      assert.equal(coverage.filesExcluded, reason === 'excluded' ? 1 : 0);
      assert.equal(coverage.filesSkipped, reason === 'excluded' ? 0 : 1);
      assert.deepEqual(coverage.skippedGroups, [{ reason, count: 1, examples: ['source.py'] }]);
    }
    fs.writeFileSync(path.join(root, 'main.go'), 'package main\n');
    fs.writeFileSync(path.join(root, 'leaf.ts'), 'export function leaf() {}\n');
    fs.writeFileSync(path.join(root, 'main.ts'), 'import { leaf } from "./leaf"; export function run() { leaf(); }\n');
    const mixed = await analyzeWorkspace(root, { analyzeNative: async (_, language) => {
      if (language === 'go') throw new NativeAnalysisError('analyzer_timeout', 'The isolated Go analyzer timed out.');
      return output;
    } });
    assert.equal(mixed.languageCoverage!.find(row => row.language === 'go')?.status, 'failed');
    assert.equal(mixed.languageCoverage!.find(row => row.language === 'go')?.failureCode, 'analyzer_timeout');
    assert.match(mixed.languageCoverage!.find(row => row.language === 'go')!.diagnostics[0], /timed out/);
    assert.equal(mixed.functionGraph.edges.length, 2);
    assert.ok(mixed.edges.some(edge => edge.from === 'main.ts' && edge.to === 'leaf.ts'));
    assert.equal(mixed.edges.find(edge => edge.from === 'main.ts')?.resolution, 'resolved');
    assert.ok(mixed.functionGraph.edges.some(edge => edge.kind === 'call' && edge.resolution === 'resolved'));
    for (const oldResult of [{ ...empty, version: 99 }, { ...empty, tool: 'old' }]) {
      const versionMismatch = await analyzeWorkspace(root, { analyzeNative: async () => ({
        ...output, bytes: Buffer.from(JSON.stringify(oldResult))
      }) });
      assert.match(versionMismatch.languageCoverage!.find(row => row.language === 'python')!.diagnostics[0], /version is incompatible/);
    }

    const java = path.join(root, 'java-budget');
    fs.mkdirSync(java);
    const sourceHashes = new Map<string, string>();
    for (const name of ['Checked', 'Queued']) {
      const text = `class ${name} {}\n`;
      fs.writeFileSync(path.join(java, `${name}.java`), text);
      sourceHashes.set(`${name}.java`, createHash('sha256').update(text).digest('hex'));
    }
    const result = { version: 1, tool: 'javaparser 3.27.1', files: [['Checked.java', 'java'], ['Queued.java', 'java']],
      diagnostics: ['Java symbol resolution reached its analysis budget.'] };
    const coverage = async (fileSkips: string[][]) => (await analyzeWorkspace(java, { analyzeNative: async () => ({
      sourceHashes, bytes: Buffer.from(JSON.stringify({ ...result, fileSkips }))
    }) })).languageCoverage![0];
    const completed = await coverage([['Queued.java', 'analysis-budget']]);
    assert.equal(completed.status, 'partial');
    assert.equal(completed.filesVerified, 1);
    assert.equal(completed.filesSkipped, 1);
    const interrupted = await coverage([]);
    assert.equal(interrupted.status, 'partial');
    assert.equal(interrupted.structural?.filesDone, 2);
    assert.equal(interrupted.semantic?.filesDone, 0);
    assert.equal(interrupted.semantic?.stopReason, 'deadline');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
  console.log('Native analyzer protocol tests passed.');
}
