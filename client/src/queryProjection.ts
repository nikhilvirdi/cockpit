import { directoryTree, projectDirectories } from './directoryOverview';
import { EDGE_LIMIT, NODE_LIMIT, type GraphIndex, type IndexedEdge } from './graphView';

export function queryProjection(index: GraphIndex, ids: readonly string[], edges: IndexedEdge[], withFolders: boolean, highlight = false) {
  if (ids.length > NODE_LIMIT || edges.length > EDGE_LIMIT) return { nodes: [], edges: [], limited: true };
  const nodes = ids.map(id => index.byId.get(id)!);
  const tree = withFolders && directoryTree({ ...index, nodes, edges }, false);
  const visible = tree ? projectDirectories(tree, { expanded: new Set(tree.folders.keys()) }) : { nodes, edges };
  if (visible.nodes.length > NODE_LIMIT) return { nodes: [], edges: [], limited: true };
  return { limited: false,
    nodes: highlight ? visible.nodes.map(node => ({ ...node, pathMatch: !node.folder })) : visible.nodes,
    edges: highlight ? visible.edges.map(edge => ({ ...edge, pathMatch: true })) : visible.edges,
  };
}
