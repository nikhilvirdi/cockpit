import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { version } from '../../package.json';
import { readGraph } from '../src/graphData';
import { MAX_SNAPSHOT_BYTES, parseSnapshot, readSnapshotFile, readSnapshotResponse, serializeSnapshot } from '../src/snapshot';
import type { SnapshotView } from '../src/snapshot';

const golden = readFileSync(new URL('./fixtures/snapshot-v1.0.json', import.meta.url), 'utf8');
const created = new Date('2026-12-13T00:00:00.000Z');
const site = { file: 'app/main.ts', startLine: 0, startColumn: 0, endLine: 0, endColumn: 31 };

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
});
