import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readGraph } from '../src/graphData.ts';
import { directoryTree, projectDirectories, repositoryScope } from '../src/directoryOverview.ts';
import { topFanIn } from '../src/orientation.ts';
import { filterFileList } from '../src/folderScanner.ts';
import { edgeKey, indexGraphs, location, NODE_LIMIT, projectGraph, resolutionCounts } from '../src/graphView.ts';

const selected = ['demo/build/debug/compile_commands.json', 'demo/build/generated.cpp', 'demo/node_modules/build/compile_commands.json', 'demo/src/main.cpp']
  .map(webkitRelativePath => ({ webkitRelativePath, name: webkitRelativePath.split('/').at(-1) })) as unknown as FileList;
const scanned = filterFileList(selected);
assert.deepEqual(scanned.files.map(file => file.relativePath), ['build/debug/compile_commands.json', 'src/main.cpp']);
assert.deepEqual(scanned.exclusions, [{ kind: 'directory', count: 2, examples: ['build', 'node_modules'] }]);

const vendorSelection = ['demo/go.mod', 'demo/vendor/modules.txt', 'demo/vendor/example.test/mod/mod.go',
  'demo/vendor/example.test/mod/data.txt', 'demo/vendor/example.test/mod/.git/config', 'demo/other/vendor/data.txt']
  .map(webkitRelativePath => ({ webkitRelativePath, name: webkitRelativePath.split('/').at(-1) })) as unknown as FileList;
assert.deepEqual(filterFileList(vendorSelection).files.map(file => file.relativePath),
  ['go.mod', 'vendor/modules.txt', 'vendor/example.test/mod/mod.go', 'vendor/example.test/mod/data.txt']);

const fixture = JSON.parse(readFileSync(new URL('./large-graph.json', import.meta.url), 'utf8'));
const large = indexGraphs(readGraph(fixture)).files;
const overview = projectGraph(large, undefined, 1);
assert.equal(overview.nodes.length, NODE_LIMIT);
assert.ok(overview.limited);
assert.deepEqual(projectGraph(large, undefined, 1), overview);
assert.ok(overview.edges.every(edge => overview.nodes.some(node => node.id === edge.source)
  && overview.nodes.some(node => node.id === edge.target)));
const last = large.nodes.at(-1)!.id;
assert.ok(projectGraph(large, [last], 1, [last]).nodes.some(node => node.id === last));

const range = { file: 'a.ts', startLine: 0, startColumn: 3, endLine: 0, endColumn: 15 };
const callable = (id: string, file: string) => ({ id, name: 'run', qualifiedName: 'run', kind: 'unknown', file,
  declaration: { ...range, file } });
const call = (id: string, caller: string, callee: string) => ({ id, caller, callee, kind: 'call',
  sites: [{ at: range, target: range }, { at: { ...range, startLine: 1, endLine: 1 }, target: range }] });
const graph = readGraph({
  nodes: [{ id: 'a.ts' }, { id: 'nested/b.ts' }, { id: 'c.ts' }, { id: 'd.ts' }],
  edges: [{ from: 'a.ts', to: 'nested/b.ts' }, { from: 'nested/b.ts', to: 'a.ts' }, { from: 'unavailable', to: 'a.ts' }],
  analysis: { cycles: [['a.ts', 'nested/b.ts']] },
  functionGraph: {
    nodes: [callable('A', 'a.ts'), callable('B', 'nested/b.ts'), callable('C', 'c.ts'), callable('D', 'd.ts')],
    edges: [call('loop', 'A', 'A'), call('ab', 'A', 'B'), call('bc', 'B', 'C'), call('da', 'D', 'A'), call('bad', 'A', 'missing')],
    coverage: 'complete',
    unresolved: [{ status: 'ambiguous', caller: 'A', at: range, reason: 'Dynamic dispatch', candidates: ['C'] }],
  },
});
const indexed = indexGraphs(graph);
assert.equal(graph.functionGraph?.coverage, 'partial');
assert.equal(graph.edges.length, 2);
assert.equal(indexed.callsByFilePair.get(edgeKey('a.ts', 'nested/b.ts'))?.[0].id, 'ab');
assert.ok(indexed.files.byEdge.get(edgeKey('a.ts', 'nested/b.ts'))?.cycle);
assert.equal(indexed.functions.byId.get('A')?.label, indexed.functions.byId.get('B')?.label);
const dualEvidence = indexGraphs(readGraph({
  nodes: [{ id: 'a.ts' }, { id: 'b.ts' }],
  edges: [{ from: 'a.ts', to: 'b.ts', kind: 'import', evidence: [range],
    additionalEvidence: { reference: [{ ...range, startLine: 1, endLine: 1 }, {}] } }]
})).files;
assert.equal(dualEvidence.edges.length, 1);
assert.deepEqual(dualEvidence.edges[0].evidence, [range]);
assert.deepEqual(dualEvidence.edges[0].additionalEvidence?.reference, [{ ...range, startLine: 1, endLine: 1 }]);
assert.notEqual(indexed.functions.byId.get('A')?.detail, indexed.functions.byId.get('B')?.detail);
const first = projectGraph(indexed.functions, ['A'], 1);
assert.deepEqual(first.nodes.map(node => node.id), ['A', 'B', 'D']);
assert.deepEqual(first.edges.map(edge => edge.id), ['loop', 'ab', 'da']);
assert.equal(first.edges[1].call?.sites.length, 2);
assert.ok(first.canExpand);
assert.ok(projectGraph(indexed.functions, ['A'], 2).nodes.some(node => node.id === 'C'));
assert.ok(!indexed.functions.byEdge.has('bad'));
assert.deepEqual(indexed.unresolvedByCaller.get('A')?.[0].candidates, ['C']);
assert.equal(indexed.unresolvedByCaller.get('A')?.[0].resolution, 'unresolved');
assert.equal(resolutionCounts([{ resolution: 'resolved' }, ...first.edges]), '1 resolved · 3 heuristic');
assert.equal(location(range), 'a.ts:1:4–1:16');
assert.equal(location(), 'Location unavailable');
assert.throws(() => readGraph({ nodes: false, edges: [] }), /invalid dependency graph/);
assert.deepEqual(readGraph({ nodes: [], edges: [] }).nodes, []);

const left = Array.from({ length: 21 }, (_, i) => ({ id: `src/main/consumer${i}.ts` }));
const right = Array.from({ length: 20 }, (_, i) => ({ id: `lib/supplier${i}.ts` }));
const dense = directoryTree(indexGraphs(readGraph({ nodes: [...left, ...right],
  edges: left.flatMap(from => right.map(to => ({ from: from.id, to: to.id }))),
})).files, false);
const collapsed = projectDirectories(dense, repositoryScope);
assert.ok(collapsed.nodes.some(node => node.label === 'src/main'));
assert.equal(collapsed.edges.length, 1);
assert.equal(collapsed.edges[0].members?.length, 420);
assert.equal(collapsed.limited, false);
const expanded = projectDirectories(dense, { expanded: new Set(dense.folders.keys()) });
assert.equal(expanded.nodes.length, 43);
assert.equal(expanded.edges.length, 420);
assert.equal(expanded.limited, true);

const suppliers = Array.from({ length: 11 }, (_, i) => ({ id: `supplier-${String(i).padStart(2, '0')}.ts` }));
const orientation = readGraph({ nodes: [...suppliers, { id: 'app.ts' }, { id: 'app.test.ts' }, { id: 'package:s', kind: 'package' }],
  edges: [...suppliers.map(target => ({ from: 'app.ts', to: target.id })), { from: 'app.test.ts', to: 'supplier-02.ts' },
    { from: 'app.test.ts', to: 'supplier-02.ts' }, { from: 'supplier-02.ts', to: 'supplier-02.ts' },
    { from: 'package:s', to: 'supplier-02.ts' }, { from: 'app.ts', to: 'package:s' }],
  entryPoints: { files: ['app.ts', 'app.ts', 'package:s', 'missing.ts'], unavailable: ['python', 'unknown'] },
});
assert.deepEqual(orientation.entryPoints, { files: ['app.ts'], unavailable: ['python'] });
const fanIn = topFanIn(indexGraphs(orientation).files);
assert.equal(fanIn.length, 10);
assert.deepEqual(fanIn.slice(0, 3), [{ file: 'supplier-02.ts', count: 2 }, { file: 'supplier-00.ts', count: 1 },
  { file: 'supplier-01.ts', count: 1 }]);
assert.ok(!fanIn.some(item => item.file === 'supplier-10.ts'));
assert.deepEqual(topFanIn(indexGraphs(readGraph({ nodes: [{ id: 'alone.ts' }], edges: [] })).files),
  [{ file: 'alone.ts', count: 0 }]);
console.log('Graph projection and response validation passed.');

