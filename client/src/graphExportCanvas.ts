import cytoscape from 'cytoscape';
import { graphElements } from './graphElements';
import { exportGraph, type ExportOptions } from './graphExport';
import { layoutGraph } from './graphLayout';
import type { GraphIndex } from './graphView';
import { getGraphStyles } from './theme';
import type { View } from './types';

export async function exportEntireGraph(
  graph: GraphIndex, sourceName: string, view: Exclude<View, 'overview'>, options: ExportOptions, signal: AbortSignal,
) {
  const container = document.createElement('div');
  Object.assign(container.style, {
    position: 'fixed', left: '-1200px', top: '0', width: '1024px', height: '768px',
    opacity: '0', pointerEvents: 'none',
  });
  container.setAttribute('aria-hidden', 'true');
  document.body.appendChild(container);
  let cy: cytoscape.Core | undefined;
  try {
    cy = cytoscape({
      container,
      elements: graphElements(graph.nodes, graph.edges, graph.byId, options.theme),
      style: getGraphStyles(options.theme),
      layout: { name: 'grid', fit: false, avoidOverlap: true, spacingFactor: 1.25 },
    });
    const arranged = await layoutGraph(cy, signal).catch(() => undefined);
    signal.throwIfAborted();
    if (arranged) cy.nodes().positions(node => arranged.positions.get(node.id())!);
    await exportGraph(cy, options.theme, sourceName, view, options, signal);
  } finally {
    cy?.destroy();
    container.remove();
  }
}
