import type { QueryEdge, QueryGraph } from './queryGraph';

export type ImpactDepth = 1 | 2 | 3 | 'all';

export function findDependencyImpact<Edge extends QueryEdge>(graph: QueryGraph<Edge>, target: string, depth: ImpactDepth) {
  const dependents: string[] = [];
  const edges: Edge[] = [];
  if (!graph.byId.has(target)) return { dependents, edges };

  const visited = new Set([target]);
  const queue = [{ id: target, distance: 0 }];
  for (let i = 0; i < queue.length; i++) {
    const { id, distance } = queue[i];
    if (distance === depth) continue;
    for (const edge of graph.incoming.get(id) ?? []) {
      if (edge.resolution === 'unresolved' || visited.has(edge.source)) continue;
      visited.add(edge.source);
      dependents.push(edge.source);
      queue.push({ id: edge.source, distance: distance + 1 });
    }
  }
  for (const id of visited) {
    for (const edge of graph.outgoing.get(id) ?? []) {
      if (edge.resolution !== 'unresolved' && visited.has(edge.target)) edges.push(edge);
    }
  }
  return { dependents, edges };
}
