import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { version } from '../../package.json';
import { compactGraphJson, expandCompactGraph } from '../../core/src/compactGraph';
import { readGraph } from '../src/graphData';
import { githubEvidenceLink } from '../src/githubEvidence';
import { MAX_SNAPSHOT_BYTES, parseSnapshot, readSnapshotFile, readSnapshotResponse, serializeSnapshot } from '../src/snapshot';
import type { SnapshotView } from '../src/snapshot';

const golden = readFileSync(new URL('./fixtures/snapshot-v1.0.json', import.meta.url), 'utf8');
const created = new Date('2026-12-13T00:00:00.000Z');
const site = { file: 'app/main.ts', startLine: 0, startColumn: 0, endLine: 0, endColumn: 31 };

test('GitHub evidence links require a GitHub revision and encode the source path', () => {
  const revision = 'a'.repeat(40);
  const source = 'https://github.com/example/project';
  assert.equal(githubEvidenceLink(source, revision, { ...site, file: 'app/main file.ts' }),
    `${source}/blob/${revision}/app/main%20file.ts#L1`);
  assert.equal(githubEvidenceLink('https://example.test/example/project', revision, site), undefined);
  assert.equal(githubEvidenceLink(source, 'main', site), undefined);
  assert.equal(githubEvidenceLink(source, revision, { ...site, file: '../main.ts' }), undefined);
});

test('reads the checked-in snapshot from an older minor version', async () => {
  const snapshot = await readSnapshotFile(new Blob([golden]));
  assert.equal(snapshot.createdAt, created.toISOString());
  assert.equal(snapshot.source.kind, 'github');
  assert.equal(snapshot.viewState, undefined);
  assert.deepEqual(snapshot.graph.edges[0].evidence, [site]);
  assert.equal(snapshot.graph.edges[0].resolution, 'heuristic');
  assert.equal(snapshot.graph.sourceExcerpts?.['["app/main.ts",0,0,0,31]'], '<img src=x onerror="alert(1)">');
});

test('round trips the graph, coverage, evidence, source and saved view', () => {
  const graph = readGraph({ ...parseSnapshot(golden).graph,
    functionGraph: {
      nodes: [{ id: 'main', name: 'main', kind: 'function', language: 'typescript', file: site.file, declaration: site },
        { id: 'leaf', name: 'leaf', kind: 'function', language: 'typescript', file: 'lib/leaf.ts', declaration: { ...site, file: 'lib/leaf.ts' } }],
      edges: [{ id: 'call', caller: 'main', callee: 'leaf', kind: 'call', resolution: 'resolved',
        sites: [{ at: site, target: { ...site, file: 'lib/leaf.ts' } }] }],
      unresolved: [{ at: site, caller: 'main', status: 'unresolved', reason: 'Dynamic call' }],
      diagnostics: [{ code: 42, at: site, reason: 'Compiler diagnostic' }], coverage: 'partial',
    },
    source: { kind: 'upload' },
  });
  const viewState: SnapshotView = { mode: 'functions', focusedNode: 'leaf', expandedFolders: ['app'] };
  const text = serializeSnapshot(graph, 'Sample folder', viewState, created);
  const restored = parseSnapshot(text);
  assert.deepEqual(restored.graph, graph);
  assert.deepEqual(restored.viewState, viewState);
  assert.deepEqual(restored.source, { kind: 'upload', folder: 'Sample folder' });
  assert.equal(text, serializeSnapshot(restored.graph, 'Sample folder', restored.viewState, created));
  assert.equal(JSON.parse(text).cockpitVersion, version);
});

test('rejects malformed, unsafe, incompatible, and oversized snapshots', async () => {
  const cases = [
    [value => { value.schemaVersion.major = 2; }, /major version 2 is unsupported/],
    [value => { value.schemaVersion.minor = 100; }, /newer version/],
    [value => { value.createdAt = 'yesterday'; }, /creation time/],
    [value => { value.source.url = 'https://github.com@elsewhere.invalid/x/y'; }, /source must/],
    [value => { value.source = { kind: 'upload', folder: 'C:\\private\\project' }; }, /source must/],
    [value => { value.graph.edges[0].to = 'unknown.ts'; }, /invalid nodes, edges/],
    [value => { value.graph.edges[0].resolution = 'guessed'; }, /invalid nodes, edges/],
    [value => { value.graph.edges[0].evidence[0].startLine = -1; }, /invalid nodes, edges/],
    [value => { value.graph.edges[0].evidence[0].extra = 'payload'; }, /invalid nodes, edges/],
    [value => { value.graph.nodes[0].path = 'C:/hidden/main.ts'; }, /invalid nodes, edges/],
    [value => { value.graph.sourceExcerpts = { 'not a range': 'text' }; }, /invalid source range/],
    [value => { value.graph.sourceExcerpts['["app/main.ts",0,0,0,31]'] = 'x'.repeat(482); }, /range or length/],
    [value => { value.viewState = { mode: 'files', focusedNode: 'unknown.ts', expandedFolders: [] }; }, /saved focus/],
  ] as const satisfies readonly [(value: ReturnType<typeof JSON.parse>) => void, RegExp][];
  for (const [mutate, message] of cases) {
    const value = JSON.parse(golden);
    mutate(value);
    assert.throws(() => parseSnapshot(JSON.stringify(value)), message);
  }
  assert.throws(() => parseSnapshot('{'), /valid JSON/);
  await assert.rejects(readSnapshotFile({ size: MAX_SNAPSHOT_BYTES + 1 } as Blob), /32 MiB/);
  await assert.rejects(readSnapshotFile(new Blob([new Uint8Array([0xff])])), /UTF-8/);
});

test('rejects reserved object keys at every envelope depth without changing the prototype', () => {
  const prototype = Object.getOwnPropertyDescriptors(Object.prototype);
  for (const key of ['__proto__', 'constructor', 'prototype']) {
    for (const location of ['envelope', 'source', 'edge', 'view', 'compact']) {
      const value = JSON.parse(golden);
      value.viewState = { expandedFolders: [], mode: 'files' };
      if (location === 'compact') {
        value.schemaVersion.minor = 2;
        value.graph = JSON.parse(compactGraphJson(value.graph));
      }
      const host = location === 'source' ? value.source : location === 'edge' ? value.graph.edges[0]
        : location === 'view' ? value.viewState : location === 'compact' ? value.graph.data.nodes[0] : value;
      Object.defineProperty(host, key, { enumerable: true, value: { cockpitPolluted: true } });
      assert.throws(() => parseSnapshot(JSON.stringify(value)), /reserved object key/);
    }
  }
  assert.deepEqual(Object.getOwnPropertyDescriptors(Object.prototype), prototype);
});

test('rejects repeated file and call identities and invalid function endpoints', () => {
  for (const table of ['nodes', 'edges']) {
    const value = JSON.parse(golden);
    value.graph[table].push(value.graph[table][0]);
    assert.throws(() => parseSnapshot(JSON.stringify(value)), /duplicate/i);
  }
  const graph = readGraph({ ...parseSnapshot(golden).graph, functionGraph: {
    coverage: 'complete', nodes: [{ id: 'function', name: 'function', file: site.file, declaration: site }],
    edges: [{ id: 'call', kind: 'call', caller: 'function', callee: 'function', resolution: 'resolved', sites: [{ at: site, target: site }] }],
  } });
  const source = serializeSnapshot(graph, 'sample');
  for (const table of ['nodes', 'edges']) {
    const value = JSON.parse(source);
    value.graph.functionGraph[table].push(value.graph.functionGraph[table][0]);
    assert.throws(() => parseSnapshot(JSON.stringify(value)), /duplicate/i);
  }
  const value = JSON.parse(source);
  value.graph.functionGraph.edges[0].callee = 'missing';
  assert.throws(() => parseSnapshot(JSON.stringify(value)), /missing node|invalid nodes, edges/);
});

test('rejects oversized tables and deeply nested view state before normalization', () => {
  const value = JSON.parse(golden);
  value.viewState = { mode: 'files', expandedFolders: [] };
  let child = value.viewState;
  for (let i = 0; i < 32; i++) child = child.nested = {};
  assert.throws(() => parseSnapshot(JSON.stringify(value)), /nested too deeply/);
  delete value.viewState;
  const contexts = [value.graph, { data: value.graph }];
  for (const context of contexts) {
    value.graph.nodes = Array.from({ length: 200_001 }, () => 0);
    const text = context === value.graph ? JSON.stringify(value) : JSON.stringify({ ...value,
      schemaVersion: { major: 1, minor: 2 }, graph: { encoding: 1, strings: [], ...context } });
    assert.ok(text.length < MAX_SNAPSHOT_BYTES);
    const start = performance.now();
    assert.throws(() => parseSnapshot(text), /array.*limit/i);
    assert.ok(performance.now() - start < 1000, 'Oversized table should be rejected before graph expansion');
  }
});

test('rejects the wrong type in each field of the snapshot fixture', () => {
  const original = JSON.parse(golden);
  original.viewState = { mode: 'files', focusedNode: 'app/main.ts', expandedFolders: ['app'] };
  original.credits = { attribution: 'Fixture author', license: 'MIT', notice: 'Fixture notice' };
  function check(value: object, path: string[]) {
    for (const [key, entry] of Object.entries(value)) {
      const location = [...path, key];
      const changed = structuredClone(original);
      const container = path.reduce((record, field) => record[field], changed);
      container[key] = null;
      assert.throws(() => parseSnapshot(JSON.stringify(changed)), /Invalid Cockpit snapshot/, location.join('.'));
      if (entry !== null && typeof entry === 'object') check(entry, location);
    }
  }
  check(original, []);
});

test('reads gzip snapshots and keeps source credits when sharing a copy', async () => {
  const original = parseSnapshot(golden);
  const credits = { attribution: 'Fixture author', license: 'MIT', notice: 'Fixture license notice ' + String.fromCodePoint(0x2014, 0x1f680) };
  const data = serializeSnapshot(original.graph, 'example', undefined, created, credits);
  assert.ok(data.includes('\\u2014\\ud83d\\ude80'));
  const restored = await readSnapshotResponse(new Response(gzipSync(data)), true);
  assert.deepEqual(restored.credits, credits);
  assert.equal(serializeSnapshot(restored.graph, 'example', restored.viewState, created, restored.credits), data);
  const oversized = gzipSync(Buffer.alloc(MAX_SNAPSHOT_BYTES + 1, 32));
  await assert.rejects(readSnapshotResponse(new Response(oversized), true), /32 MiB/);
  let canceled = false;
  const openStream = new ReadableStream<Uint8Array<ArrayBuffer>>({
    start(controller) { controller.enqueue(Uint8Array.from(oversized)); },
    cancel() { canceled = true; },
  });
  await assert.rejects(readSnapshotResponse(new Response(openStream), true), /32 MiB/);
  assert.ok(canceled);
});

test('compact snapshots preserve evidence and reject hostile references', () => {
  const snapshot = JSON.parse(golden);
  snapshot.schemaVersion.minor = 2;
  const graph = snapshot.graph;
  snapshot.graph = JSON.parse(compactGraphJson(graph));
  assert.deepEqual(parseSnapshot(JSON.stringify(snapshot)).graph, parseSnapshot(golden).graph);
  snapshot.graph.data.nodes[0].id = '~zzzzz';
  assert.throws(() => parseSnapshot(JSON.stringify(snapshot)), /Invalid compact graph/);

  const roundTrip = { functionGraph: { edges: [{ sites: [{ at: site }], evidence: [site] }],
    unresolved: [{ at: site, evidence: [site], reason: '~! sample ' }] } };
  assert.deepEqual(expandCompactGraph(JSON.parse(compactGraphJson(roundTrip))), roundTrip);
  const tooDeep = { encoding: 1, strings: [], data: { nodes: 'node' as unknown } };
  for (let i = 0; i < 32; i++) tooDeep.data.nodes = [tooDeep.data.nodes];
  assert.throws(() => expandCompactGraph(tooDeep), /Invalid compact graph/);
});

test('a large result exports in the compact format without raising the size limit', () => {
  const graph = parseSnapshot(golden).graph;
  const reason = 'Compiler diagnostic from a fixture with repeatable content. '.repeat(30);
  graph.functionGraph = { nodes: [], edges: [], moduleCalls: [], unresolved: [], coverage: 'partial',
    diagnostics: Array.from({ length: 20_000 }, (_, code) => ({ code, at: site, reason })) };
  assert.ok(JSON.stringify(graph).length > MAX_SNAPSHOT_BYTES);
  const compact = serializeSnapshot(graph, 'example', undefined, created);
  assert.ok(compact.length < 2 * 1024 * 1024);
  assert.deepEqual(parseSnapshot(compact).graph, graph);
});
