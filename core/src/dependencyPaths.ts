import type { QueryEdge, QueryGraph } from './queryGraph';

export interface DependencyPath<Edge extends QueryEdge> {
  nodes: string[];
  hops: Edge[];
}

function shortest<Edge extends QueryEdge>(graph: QueryGraph<Edge>, source: string, target: string,
  includeHeuristic: boolean, blocked?: ReadonlySet<string>, blockedFirstHops?: ReadonlySet<string>): DependencyPath<Edge> | undefined {
  const queue = [source];
  const previous = new Map<string, Edge | undefined>([[source, undefined]]);
  for (let next = 0; next < queue.length; next++) {
    const id = queue[next];
    if (id === target) {
      const nodes = [id];
      const hops: Edge[] = [];
      for (let edge = previous.get(id); edge; edge = previous.get(edge.source)) {
        hops.push(edge);
        nodes.push(edge.source);
      }
      return { nodes: nodes.reverse(), hops: hops.reverse() };
    }
    for (const edge of graph.outgoing.get(id) ?? []) {
      if (edge.resolution === 'unresolved' || !includeHeuristic && edge.resolution === 'heuristic'
        || previous.has(edge.target) || blocked?.has(edge.target)
        || id === source && blockedFirstHops?.has(edge.target)) continue;
      previous.set(edge.target, edge);
      queue.push(edge.target);
    }
  }
}

/** Return up to three shortest simple paths with different ordered node sequences. */
export function findDependencyPaths<Edge extends QueryEdge>(graph: QueryGraph<Edge>, source: string, target: string,
  includeHeuristic = true): DependencyPath<Edge>[] {
  if (!graph.byId.has(source) || !graph.byId.has(target)) return [];
  const first = shortest(graph, source, target, includeHeuristic);
  if (!first) return [];

  const paths = [first];
  const alternatives: { path: DependencyPath<Edge>; key: string }[] = [];
  while (paths.length < 3) {
    const last = paths.at(-1)!;
    const blocked = new Set<string>();
    let matchingPrefix = paths;
    // Keep the prefix, then find the shortest suffix that leaves it by a new hop.
    for (let i = 0; i < last.hops.length; i++) {
      const node = last.nodes[i];
      matchingPrefix = matchingPrefix.filter(path => path.nodes[i] === node);
      const blockedHops = new Set(matchingPrefix.map(path => path.nodes[i + 1]));
      const suffix = shortest(graph, node, target, includeHeuristic, blocked, blockedHops);
      blocked.add(node);
      if (!suffix) continue;
      const path = { nodes: [...last.nodes.slice(0, i), ...suffix.nodes], hops: [...last.hops.slice(0, i), ...suffix.hops] };
      const key = JSON.stringify(path.nodes);
      if (alternatives.some(candidate => candidate.key === key)) continue;
      alternatives.push({ path, key });
      alternatives.sort((a, b) => a.path.hops.length - b.path.hops.length || (a.key < b.key ? -1 : 1));
      // Only the next two paths can be returned, even if more suffixes exist.
      alternatives.length = Math.min(alternatives.length, 3 - paths.length);
    }
    const next = alternatives.shift();
    if (!next) break;
    paths.push(next.path);
  }
  return paths;
}
