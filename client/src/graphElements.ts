import type { ElementDefinition } from 'cytoscape';
import { basename, type ViewEdge, type ViewNode } from './graphView';
import { getEdgeColor, resolveEdgeLanguage } from './languageColors.ts';
import type { Theme } from './theme.ts';

export const nodeId = (id: string) => 'node:' + id;
export const edgeId = (id: string) => 'edge:' + id;

function label(node: ViewNode) {
  if (node.folder) return node.label;
  if (!node.callable) {
    return node.label.length > 24 ? node.label.slice(0, 10) + '…' + node.label.slice(-12) : node.label;
  }
  const fnName = node.label.length > 13 ? node.label.slice(0, 6) + '…' + node.label.slice(-6) : node.label;
  const file = node.context ?? basename(node.file);
  const line = node.callable.declaration;
  const lineStr = line ? ':' + (line.startLine + 1) : '';
  let filePart = file + lineStr;
  if (filePart.length > 13) {
    filePart = file.slice(0, 5) + '…' + file.slice(-4) + lineStr;
    if (filePart.length > 13) filePart = filePart.slice(0, 5) + '…' + filePart.slice(-6);
  }
  return fnName + '\n' + filePart;
}

export function graphElements(nodes: ViewNode[], edges: ViewEdge[], nodeMap: Map<string, ViewNode>, theme: Theme): ElementDefinition[] {
  return [
    ...nodes.map(node => ({
      group: 'nodes' as const, data: { id: nodeId(node.id), canonicalId: node.id, label: label(node),
        ...(node.parent && { parent: nodeId(node.parent) }) },
      classes: [node.folder ? 'folder' : node.cycle ? 'cycle' : '', node.pathMatch ? 'path-match' : ''].filter(Boolean).join(' '),
      grabbable: !node.folder,
    })),
    ...edges.map(edge => {
      const lang = resolveEdgeLanguage(edge, nodeMap, edges);
      const color = getEdgeColor(lang, theme);
      const classNames = ['lang-' + lang];
      if (edge.cycle) classNames.push('cycle');
      if (edge.symbols?.some(item => !item.typeOnly)) classNames.push('symbol-edge');
      else if (edge.symbols?.length) classNames.push('type-edge');
      if (edge.resolution === 'heuristic') classNames.push('heuristic-edge');
      if (edge.members) classNames.push('folder-edge');
      if (edge.pathMatch) classNames.push('path-match');

      return {
        group: 'edges' as const,
        data: {
          id: edgeId(edge.id),
          canonicalId: edge.id,
          source: nodeId(edge.source),
          target: nodeId(edge.target),
          loop: edge.source === edge.target,
          language: lang,
          color,
          ...(edge.members && { weight: edge.members.length, weightLabel: String(edge.members.length) }),
        },
        classes: classNames.join(' '),
      };
    }),
  ];
}
