import ELK from 'elkjs/lib/elk-api.js';
import workerUrl from 'elkjs/lib/elk-worker.min.js?url';
import type { ElkExtendedEdge, ElkNode } from 'elkjs/lib/elk-api.js';
import type { Core, NodeSingular, Position } from 'cytoscape';

export async function layoutGraph(cy: Core, signal: AbortSignal) {
  signal.throwIfAborted();
  const worker = new Worker(workerUrl);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let abort: () => void = () => {};
  try {
    const elk = new ELK({ workerFactory: () => worker });
    const compound = cy.nodes(':parent').nonempty();
    function shape(node: NodeSingular): ElkNode {
      if (node.isParent()) return { id: node.id(), children: node.children().map(shape),
        layoutOptions: { 'elk.padding': '[top=36,left=24,bottom=24,right=24]' } };
      return { id: node.id(), width: node.outerWidth(), height: node.outerHeight() };
    }
    const nodes = cy.nodes().filter(node => node.parent().empty()).map(shape);
    const edges = cy.edges().map<ElkExtendedEdge>(edge => ({ id: edge.id(), sources: [edge.source().id()], targets: [edge.target().id()] }));
    const layout = elk.layout({
      id: 'graph',
      layoutOptions: {
        'elk.algorithm': 'layered',
        'elk.direction': 'RIGHT',
        ...(compound && { 'elk.hierarchyHandling': 'INCLUDE_CHILDREN' }),
        'elk.edgeRouting': 'POLYLINE',
        'elk.spacing.nodeNode': '32',
        'elk.layered.spacing.nodeNodeBetweenLayers': '76',
        'elk.spacing.componentComponent': '52',
        'elk.aspectRatio': String(Math.max(1, Math.min(2, cy.width() / Math.max(cy.height(), 1)))),
      },
      children: nodes,
      edges,
    });
    const result = await Promise.race([
      layout,
      new Promise<never>((_, reject) => {
        abort = () => reject(signal.reason);
        signal.addEventListener('abort', abort, { once: true });
        worker.onerror = () => reject(new Error('The layout worker failed.'));
        timer = setTimeout(() => reject(new Error('The layout worker timed out.')), 8000);
      }),
    ]);
    const positions = new Map<string, Position>();
    function position(nodes: ElkNode[], x = 0, y = 0) {
      for (const node of nodes) {
        if (typeof node.x !== 'number' || typeof node.y !== 'number' || !Number.isFinite(node.x) || !Number.isFinite(node.y)) {
          throw new Error('The layout returned invalid positions.');
        }
        positions.set(node.id, { x: x + node.x + (node.width ?? 0) / 2, y: y + node.y + (node.height ?? 0) / 2 });
        position(node.children ?? [], x + node.x, y + node.y);
      }
    }
    position(result.children ?? []);
    if (positions.size !== cy.nodes().length) throw new Error('The layout omitted nodes.');
    // Cytoscape routes compound edges around its live parent bounds.
    return { positions, routes: compound ? [] : result.edges ?? [] };
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
    worker.onerror = null;
    worker.terminate();
  }
}
