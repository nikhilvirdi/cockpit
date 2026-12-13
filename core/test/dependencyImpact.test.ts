import assert from 'node:assert/strict';
import { findDependencyImpact } from '../src/dependencyImpact';
import type { ImpactDepth } from '../src/dependencyImpact';
import { queryFixture } from './queryFixture';

const graph = queryFixture(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'Z'], [
  ['B', 'A'], ['B', 'A', 'include'], ['A', 'A'], ['A', 'B'], ['C', 'B'], ['D', 'C', 'package', 'heuristic'],
  ['E', 'D'], ['F', 'A', 'import', 'unresolved'], ['A', 'G'],
]);
const depths: [ImpactDepth, string[]][] = [[1, ['B']], [2, ['B', 'C']], [3, ['B', 'C', 'D']], ['all', ['B', 'C', 'D', 'E']]];
for (const [depth, expected] of depths) assert.deepEqual(findDependencyImpact(graph, 'A', depth).dependents, expected);
const impact = findDependencyImpact(graph, 'A', 'all');
assert.deepEqual(impact.edges.filter(edge => edge.source === 'B' && edge.target === 'A').map(edge => edge.kind), ['import', 'include']);
assert.ok(impact.edges.some(edge => edge.source === 'A' && edge.target === 'A'));
assert.ok(impact.edges.every(edge => edge.resolution !== 'unresolved'));
assert.deepEqual(findDependencyImpact(graph, 'Z', 'all'), { dependents: [], edges: [] });
assert.deepEqual(findDependencyImpact(graph, 'missing', 'all'), { dependents: [], edges: [] });
const calls = queryFixture(['caller', 'callee'], [['caller', 'callee', 'call']]);
assert.deepEqual(findDependencyImpact(calls, 'callee', 1).dependents, ['caller']);
