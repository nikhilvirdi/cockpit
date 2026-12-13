import * as path from 'path';
import * as assert from 'assert';
import { buildDependencyGraph, analyzeDependencyGraph, detectCycles } from '../src';

function runAnalysisTests() {
  const fixturePath = path.resolve(__dirname, 'fixtures/analysis-project');
  console.log(`Running graph analysis tests against: ${fixturePath}`);

  const rawGraph = buildDependencyGraph(fixturePath);
  const graph = analyzeDependencyGraph(rawGraph, { rootDir: fixturePath });

  const { analysis } = graph;

  // Cycle detection assertions
  console.log(`Detected cycles:`, analysis.cycles);
  assert.deepStrictEqual(analysis.cycles, [
    ['src/cycle/node1.ts', 'src/cycle/node2.ts'],
    ['src/services/serviceA.ts', 'src/services/serviceB.ts', 'src/services/serviceC.ts']
  ], 'Should report every member of each cyclic component');

  const pairs = Array.from({ length: 501 }, (_, index) => [`${index}a`, `${index}b`]);
  const nodes = [...pairs.flat(), 'self', 'outside'].map(id => ({ id }));
  const edges = pairs.flatMap(([a, b]) => [{ from: a, to: b }, { from: b, to: a }]);
  edges.push({ from: 'self', to: 'self' }, { from: pairs[0][0], to: 'outside' });
  const components = detectCycles(nodes, edges);
  assert.equal(components.length, 502);
  assert.deepEqual(components[0], ['self']);
  assert.ok(!components.flat().includes('outside'));
  assert.deepEqual(detectCycles([{ id: 'a' }, { id: 'b' }, { id: 'c' }], [
    { from: 'a', to: 'b' }, { from: 'b', to: 'a' }, { from: 'b', to: 'c' }, { from: 'c', to: 'b' },
  ]), [['a', 'b', 'c']]);

  console.log('\nAll analysis assertions passed successfully! ✓');
}

runAnalysisTests();
