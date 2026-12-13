import type { QueryEdge, QueryGraph } from '../src/queryGraph';

export function queryFixture(nodes: string[], rows: [string, string, QueryEdge['kind']?, QueryEdge['resolution']?][]): QueryGraph<QueryEdge> {
  const byId = new Map(nodes.map(id => [id, id]));
  const outgoing = new Map<string, QueryEdge[]>();
  const incoming = new Map<string, QueryEdge[]>();
  rows.forEach(([source, target, kind = 'import', resolution = 'resolved'], id) => {
    const edge = { id: String(id), source, target, kind, resolution };
    if (!outgoing.has(source)) outgoing.set(source, []);
    if (!incoming.has(target)) incoming.set(target, []);
    outgoing.get(source)!.push(edge);
    incoming.get(target)!.push(edge);
  });
  return { byId, outgoing, incoming };
}
