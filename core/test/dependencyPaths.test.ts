import assert from 'node:assert/strict';
import { findDependencyPaths } from '../src/dependencyPaths';
import { queryFixture } from './queryFixture';

const graph = queryFixture(['A', 'B', 'C', 'D', 'E', 'F', 'Z'], [
  ['A', 'A'], ['A', 'B', 'import', 'unresolved'], ['A', 'B', 'include', 'heuristic'], ['A', 'B', 'package'],
  ['A', 'C'], ['C', 'C'], ['C', 'B', 'package'], ['C', 'D'], ['D', 'C'], ['D', 'B'], ['C', 'E'], ['E', 'F'], ['F', 'B'],
]);
const paths = findDependencyPaths(graph, 'A', 'B');
assert.deepEqual(paths.map(path => path.nodes), [['A', 'B'], ['A', 'C', 'B'], ['A', 'C', 'D', 'B']]);
assert.equal(paths[0].hops[0].kind, 'include');
assert.equal(paths[0].hops[0].resolution, 'heuristic');
assert.equal(paths[1].hops[1].kind, 'package');
assert.equal(findDependencyPaths(graph, 'A', 'B', false)[0].hops[0].kind, 'package');
assert.deepEqual(findDependencyPaths(graph, 'B', 'A'), []);
assert.deepEqual(findDependencyPaths(graph, 'A', 'Z'), []);
assert.deepEqual(findDependencyPaths(graph, 'A', 'missing'), []);
assert.deepEqual(findDependencyPaths(graph, 'A', 'A'), [{ nodes: ['A'], hops: [] }]);

const calls = queryFixture(['one', 'two', 'three'], [['one', 'two', 'call'], ['two', 'three', 'call', 'heuristic'],
  ['one', 'three', 'call', 'unresolved']]);
assert.deepEqual(findDependencyPaths(calls, 'one', 'three')[0].hops.map(hop => hop.kind), ['call', 'call']);
assert.deepEqual(findDependencyPaths(calls, 'one', 'three', false), []);
