import type { GraphIndex } from './graphView';

export function topFanIn(index: GraphIndex) {
  const dependents = new Map<string, Set<string>>();
  for (const { source, target } of index.edges) {
    if (source === target || index.byId.get(source)?.package || index.byId.get(target)?.package) continue;
    const files = dependents.get(target) ?? new Set<string>();
    files.add(source);
    dependents.set(target, files);
  }
  return index.nodes.filter(node => !node.package).map(node => ({ file: node.id, count: dependents.get(node.id)?.size ?? 0 }))
    .sort((a, b) => b.count - a.count || a.file.localeCompare(b.file)).slice(0, 10);
}
