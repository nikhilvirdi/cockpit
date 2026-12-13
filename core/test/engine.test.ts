import * as path from 'path';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as assert from 'assert';
import { analyzeDependencyGraph, buildDependencyGraph } from '../src';

function runTests() {
  const fixturePath = path.resolve(__dirname, 'fixtures/sample-project');
  console.log(`Running engine tests against fixture: ${fixturePath}`);

  const graph = buildDependencyGraph(fixturePath);

  console.log('Discovered nodes:');
  graph.nodes.forEach(n => console.log(`  - ${n.id} (${n.path})`));

  console.log('\nDiscovered edges:');
  graph.edges.forEach(e => console.log(`  - ${e.from} -> ${e.to}`));

  // 1. Verify JSON shape
  assert.ok(Array.isArray(graph.nodes), 'graph.nodes must be an array');
  assert.ok(Array.isArray(graph.edges), 'graph.edges must be an array');

  // 2. Verify node structure and path normalization (forward slashes)
  for (const node of graph.nodes) {
    assert.ok(node.id, 'Node id must exist');
    assert.ok(node.path, 'Node path must exist');
    assert.ok(!node.id.includes('\\'), `Node id "${node.id}" must use forward slashes`);
    assert.ok(!node.path.includes('\\'), `Node path "${node.path}" must use forward slashes`);
    assert.ok(!node.id.startsWith('/'), `Node id "${node.id}" must be relative`);
  }

  // 3. Verify external packages (react) are not present in nodes or edges
  const hasReactNode = graph.nodes.some(n => n.id.includes('react'));
  const hasReactEdge = graph.edges.some(e => e.to.includes('react') || e.from.includes('react'));
  assert.strictEqual(hasReactNode, false, 'External package (react) should not be in nodes');
  assert.strictEqual(hasReactEdge, false, 'External package (react) should not be in edges');

  // 4. Verify path aliases resolution
  // '@/utils/a' -> 'src/utils/a.ts'
  const aliasEdge1 = graph.edges.find(e => e.from === 'src/index.ts' && e.to === 'src/utils/a.ts');
  assert.ok(aliasEdge1, 'Should resolve alias @/utils/a to src/utils/a.ts');

  // '@components/Button' -> 'src/components/Button.tsx'
  const aliasEdge2 = graph.edges.find(e => e.from === 'src/index.ts' && e.to === 'src/components/Button.tsx');
  assert.ok(aliasEdge2, 'Should resolve alias @components/Button to src/components/Button.tsx');

  // 5. Verify barrel file resolution
  // 'import { b } from "./barrel"' -> must resolve to 'src/barrel/index.ts', NOT chased deeper to deep.ts
  const barrelEdge = graph.edges.find(e => e.from === 'src/index.ts' && e.to === 'src/barrel/index.ts');
  assert.ok(barrelEdge, 'Barrel import from src/index.ts must resolve to src/barrel/index.ts');

  const chasedEdge = graph.edges.find(e => e.from === 'src/index.ts' && e.to === 'src/barrel/deep.ts');
  assert.strictEqual(chasedEdge, undefined, 'Must not chase through barrel to deep.ts from src/index.ts');

  // Barrel file's own re-export
  const barrelReExport = graph.edges.find(e => e.from === 'src/barrel/index.ts' && e.to === 'src/barrel/deep.ts');
  assert.ok(barrelReExport, 'Barrel file itself should have edge to src/barrel/deep.ts');

  // 6. Verify CommonJS require
  const cjsEdge = graph.edges.find(e => e.from === 'src/index.ts' && e.to === 'src/cjsModule.js');
  assert.ok(cjsEdge, 'Should resolve CommonJS require("./cjsModule") to src/cjsModule.js');

  const cjsSubEdge = graph.edges.find(e => e.from === 'src/cjsModule.js' && e.to === 'src/helpers/helper.ts');
  assert.ok(cjsSubEdge, 'Should resolve CommonJS require("./helpers/helper") in cjsModule to src/helpers/helper.ts');

  // 7. Verify relative import
  const relativeEdge = graph.edges.find(e => e.from === 'src/utils/a.ts' && e.to === 'src/helpers/helper.ts');
  assert.ok(relativeEdge, 'Should resolve relative import ../helpers/helper in src/utils/a.ts');

  // 8. A literal dynamic import supplies the exact dependency site.
  const dynEdge = graph.edges.find(e => e.from === 'src/index.ts' && e.to === 'src/dynamicTarget.ts');
  assert.equal(dynEdge?.kind, 'import');
  assert.equal(dynEdge.evidence?.length, 1);
  assert.equal(dynEdge.evidence[0].file, 'src/index.ts');

  console.log('\nAll assertions passed successfully! ✓');
}

runTests();

const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'cockpit-config-boundary-'));
try {
  const root = path.join(temporary, 'project');
  fs.mkdirSync(root);
  fs.writeFileSync(path.join(temporary, 'outside.json'), JSON.stringify({
    compilerOptions: { baseUrl: './project', paths: { alias: ['./leaf'] } }
  }));
  fs.writeFileSync(path.join(root, 'tsconfig.json'), JSON.stringify({ extends: '../outside.json' }));
  fs.writeFileSync(path.join(root, 'main.ts'), 'import { leaf } from "alias"; leaf();');
  fs.writeFileSync(path.join(root, 'leaf.ts'), 'export function leaf() {}');
  assert.deepEqual(buildDependencyGraph(root).edges, []);
} finally {
  fs.rmSync(temporary, { recursive: true, force: true });
}

const monorepo = fs.mkdtempSync(path.join(os.tmpdir(), 'cockpit-ts-selection-'));
try {
  function write(file: string, content: string) {
    const target = path.join(monorepo, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
  write('tsconfig.json', JSON.stringify({ files: [], references: [{ path: './app/tsconfig.build.json' }, { path: './lib' }] }));
  write('app/tsconfig.build.json', JSON.stringify({ extends: './base.json' }));
  write('app/base.json', JSON.stringify({ include: ['src/**/*.ts'], exclude: ['src/**/*.test.ts'] }));
  write('lib/tsconfig.json', JSON.stringify({ files: ['entry.ts'], exclude: ['entry.ts'] }));
  write('app/src/main.ts', 'import { entry } from "../../lib/entry"; export const run = () => entry();');
  write('app/src/main.test.ts', 'export const skip = () => 1;');
  write('app/tools.ts', 'export const skip = () => 1;');
  write('lib/entry.ts', 'export const entry = () => 1;');
  write('lib/other.ts', 'export const skip = () => 1;');
  write('root.ts', 'export const skip = () => 1;');
  const graph = analyzeDependencyGraph(buildDependencyGraph(monorepo));
  assert.deepEqual(graph.nodes.map(node => node.id), ['app/src/main.ts', 'lib/entry.ts']);
  assert.ok(graph.edges.some(edge => edge.from === 'app/src/main.ts' && edge.to === 'lib/entry.ts'));
  const coverage = graph.languageCoverage?.[0];
  assert.equal(coverage?.filesDiscovered, 6);
  assert.equal(coverage?.filesAnalyzed, 2);
  assert.equal(coverage?.status, 'complete');
  assert.equal(coverage?.skippedGroups[0].count, 4);

  write('tsconfig.json', JSON.stringify({ include: ['lib/**/*.ts', 'loose.ts'], compilerOptions: { baseUrl: '.', paths: {
    '@workspace/lib': ['./lib'], '@workspace/lib/*': ['./lib/*'], '@workspace/shadowed': ['./lib/entry'],
  } } }));
  write('app/tsconfig.json', JSON.stringify({ include: ['src/main.ts'], compilerOptions: { baseUrl: '.', paths: {
    '@workspace/shadowed': ['./missing'],
  } } }));
  write('lib/tsconfig.json', JSON.stringify({ include: ['*.ts'] }));
  write('app/src/main.ts', 'import "@workspace/lib"; export type { Entry } from "@workspace/lib/sub.js"; import "@workspace/shadowed"; import "loose";');
  write('lib/index.ts', 'export {}');
  write('lib/sub.ts', 'export type Entry = string;');
  write('loose.ts', 'export {}');
  const aliases = buildDependencyGraph(monorepo);
  const outgoing = aliases.edges.filter(edge => edge.from === 'app/src/main.ts');
  assert.deepEqual(outgoing.map(edge => [edge.to, edge.resolution, edge.configurations]), [
    ['lib/index.ts', 'heuristic', ['app/tsconfig.json', 'tsconfig.json']],
    ['lib/sub.ts', 'heuristic', ['app/tsconfig.json', 'tsconfig.json']],
  ]);
  assert.ok(aliases.dependencyIssues?.some(issue => issue.specifier === '@workspace/shadowed'));
  assert.equal(buildDependencyGraph(monorepo, { tsConfigPath: path.join(monorepo, 'app/tsconfig.json') }).edges.length, 0);
} finally {
  fs.rmSync(monorepo, { recursive: true, force: true });
}
