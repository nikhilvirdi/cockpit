import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import cytoscape from 'cytoscape';
import type { Core, EventObject, Position } from 'cytoscape';
import type { RefObject } from 'react';
import type { Selection } from '../types';
import type { ViewEdge, ViewNode } from '../graphView';
import { location } from '../graphView';
import { layoutGraph } from '../graphLayout';
import { edgeId, graphElements, nodeId } from '../graphElements';
import { getGraphStyles, type Theme } from '../theme.ts';

const padding = 28;

interface Props {
  cyRef: RefObject<Core | null>;
  nodes: ViewNode[];
  edges: ViewEdge[];
  selection: Selection;
  viewKey: string;
  theme: Theme;
  resetTrigger?: number;
  layoutAnchor?: string;
  directories?: boolean;
  onSelect: (selection: Selection) => void;
}

type Viewport = { zoom: number; pan: Position; ids: Set<string> };

function sameElements(left: Set<string>, right: Set<string>) {
  return left.size === right.size && [...left].every(id => right.has(id));
}

function highlight(cy: Core, selection: Selection, center = true) {
  cy.batch(() => {
    const elements = cy.elements();
    elements.removeClass('active dependency dependent dimmed');
    if (!selection) return;
    if (selection.kind === 'edge') {
      const edge = cy.getElementById(edgeId(selection.id));
      if (edge.empty()) return;
      const endpoints = edge.connectedNodes();
      elements.not(edge.union(endpoints).union(endpoints.ancestors())).addClass('dimmed');
      edge.addClass('active');
      endpoints.addClass('active');
      if (center) cy.center(endpoints);
    } else {
      const node = cy.getElementById(nodeId(selection.id));
      if (node.empty()) return;
      const outgoing = node.outgoers('edge');
      const incoming = node.incomers('edge');
      const edges = outgoing.union(incoming);
      const related = node.union(edges.connectedNodes());
      elements.not(related.union(edges).union(related.ancestors())).addClass('dimmed');
      outgoing.union(outgoing.targets().not(node)).addClass('dependency');
      incoming.union(incoming.sources().not(node)).addClass('dependent');
      node.addClass('active');
      if (center) cy.center(node);
    }
  });
}

function fit(cy: Core) {
  cy.fit(undefined, padding);
  if (cy.zoom() > 1.15) cy.zoom({ level: 1.15, renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } });
}

export default function GraphCanvas({
  cyRef, nodes, edges, selection, viewKey, theme, resetTrigger, layoutAnchor, directories, onSelect,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const drawn = useRef({ viewKey: '', ids: new Set<string>(), pending: false });
  const viewports = useRef(new Map<string, Viewport>());
  const savedPositions = useRef(new Map<string, Map<string, Position>>());
  const manualPositions = useRef(new Map<string, Position>());
  const lastRevision = useRef('');
  const [status, setStatus] = useState('');
  const [relayoutCount, setRelayoutCount] = useState(0);
  const [tooltip, setTooltip] = useState<{ node: ViewNode; x: number; y: number } | null>(null);

  const nodeMap = useMemo(() => new Map(nodes.map(n => [n.id, n])), [nodes]);
  const nodeMapRef = useRef(nodeMap);
  useEffect(() => { nodeMapRef.current = nodeMap; }, [nodeMap]);

  const themeRef = useRef(theme);
  useEffect(() => { themeRef.current = theme; }, [theme]);

  const choose = useEffectEvent(onSelect);
  const highlightSelection = useEffectEvent((cy: Core, center: boolean) => highlight(cy, selection, center));

  // Reset layout trigger
  const lastResetRef = useRef(resetTrigger);
  useEffect(() => {
    if (resetTrigger !== undefined && lastResetRef.current !== resetTrigger) {
      lastResetRef.current = resetTrigger;
      manualPositions.current.clear();
      savedPositions.current.delete(viewKey);
      drawn.current = { viewKey: '', ids: new Set(), pending: false };
      setRelayoutCount(c => c + 1);
    }
  }, [resetTrigger, viewKey]);

  // Cy instance init
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const savedViewports = viewports.current;
    const savedPosMap = savedPositions.current;
    const manualPosMap = manualPositions.current;
    let cy: Core;
    try {
      cy = cytoscape({
        container,
        style: getGraphStyles(themeRef.current),
        layout: { name: 'preset' },
        minZoom: 0.035,
        maxZoom: 3,
        autoungrabify: false,
        autounselectify: true,
        boxSelectionEnabled: false,
      });
    } catch (error) {
      queueMicrotask(() => setStatus('The graph renderer could not start. Use search and the inspector to explore.'));
      console.error('Cockpit renderer initialization failed', error);
      return;
    }
    cyRef.current = cy;

    const tap = (event: EventObject) => {
      setTooltip(null);
      if (event.target === cy) choose(null);
      else choose({ kind: event.target.isNode() ? 'node' : 'edge', id: event.target.data('canonicalId') });
    };

    const mouseOver = (event: EventObject) => {
      event.target.addClass('hover');
      container.style.cursor = event.target.isNode() && !event.target.hasClass('folder') ? 'grab' : 'pointer';
      if (event.target.isNode()) {
        const id = event.target.data('canonicalId');
        const node = nodeMapRef.current.get(id);
        if (node) {
          const bb = event.target.renderedBoundingBox();
          setTooltip({
            node,
            x: bb.x1 + bb.w / 2,
            y: bb.y1,
          });
        }
      }
    };

    const mouseOut = (event: EventObject) => {
      event.target.removeClass('hover');
      container.style.cursor = '';
      if (event.target.isNode()) {
        setTooltip(null);
      }
    };

    const grab = (event: EventObject) => {
      setTooltip(null);
      container.style.cursor = 'grabbing';
      event.target.connectedEdges().removeStyle('curve-style edge-distances segment-weights segment-distances');
    };

    const drag = (event: EventObject) => {
      setTooltip(null);
      manualPositions.current.set(event.target.id(), { ...event.target.position() });
    };

    const dragFree = (event: EventObject) => {
      container.style.cursor = event.target.isNode() ? 'grab' : '';
      manualPositions.current.set(event.target.id(), { ...event.target.position() });
    };

    const free = (event: EventObject) => {
      container.style.cursor = event.target.isNode() ? 'grab' : '';
    };

    const dismissTooltip = () => setTooltip(null);

    cy.on('tap', tap);
    cy.on('mouseover', 'node, edge', mouseOver);
    cy.on('mouseout', 'node, edge', mouseOut);
    cy.on('grab', 'node', grab);
    cy.on('drag', 'node', drag);
    cy.on('dragfree', 'node', dragFree);
    cy.on('free', 'node', free);
    cy.on('pan zoom', dismissTooltip);
    container.addEventListener('mouseleave', dismissTooltip);

    const resize = new ResizeObserver(() => {
      const width = cy.width(), height = cy.height();
      cy.resize();
      if (width !== cy.width() || height !== cy.height()) {
        const pan = cy.pan();
        cy.pan({ x: pan.x + (cy.width() - width) / 2, y: pan.y + (cy.height() - height) / 2 });
      }
    });
    resize.observe(container);

    return () => {
      resize.disconnect();
      cy.off('tap', tap);
      cy.off('mouseover', 'node, edge', mouseOver);
      cy.off('mouseout', 'node, edge', mouseOut);
      cy.off('grab', 'node', grab);
      cy.off('drag', 'node', drag);
      cy.off('dragfree', 'node', dragFree);
      cy.off('free', 'node', free);
      cy.off('pan zoom', dismissTooltip);
      container.removeEventListener('mouseleave', dismissTooltip);
      cy.destroy();
      cyRef.current = null;
      drawn.current = { viewKey: '', ids: new Set(), pending: false };
      savedViewports.clear();
      savedPosMap.clear();
      manualPosMap.clear();
    };
  }, [cyRef]);

  // Update styles on theme change
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy || cy.destroyed()) return;
    cy.style(getGraphStyles(theme)).update();
  }, [cyRef, theme]);

  // Main layout effect
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    const revision = viewKey.split(':')[0];
    if (lastRevision.current !== revision) {
      savedPositions.current.clear();
      manualPositions.current.clear();
      lastRevision.current = revision;
    }
    const previous = drawn.current;
    const sameView = previous.viewKey === viewKey;
    if (!sameView) {
      if (previous.viewKey.startsWith(revision + ':') && !previous.pending && previous.ids.size) {
        viewports.current.set(previous.viewKey, { zoom: cy.zoom(), pan: { ...cy.pan() }, ids: previous.ids });
        const posMap = new Map<string, Position>();
        cy.nodes().forEach(node => { posMap.set(node.id(), { ...node.position() }); });
        savedPositions.current.set(previous.viewKey, posMap);
      } else if (!previous.viewKey.startsWith(revision + ':')) {
        viewports.current.clear();
        savedPositions.current.clear();
        manualPositions.current.clear();
      }
    }
    const definitions = graphElements(nodes, edges, nodeMapRef.current, themeRef.current);
    const ids = new Set(definitions.map(element => element.data.id!));
    if (!directories && !previous.pending && sameView && sameElements(ids, previous.ids)) return;

    const savedPos = !sameView ? savedPositions.current.get(viewKey) : undefined;
    const savedVp = !sameView ? viewports.current.get(viewKey) : undefined;
    if (!directories && !previous.pending && savedPos && savedVp && sameElements(ids, savedVp.ids)) {
      cy.batch(() => {
        cy.elements().remove();
        cy.add(definitions);
        cy.nodes().positions(node => {
          return manualPositions.current.get(node.id()) ?? savedPos.get(node.id()) ?? { x: 0, y: 0 };
        });
      });
      cy.viewport({ zoom: savedVp.zoom, pan: savedVp.pan });
      drawn.current = { viewKey, ids, pending: false };
      highlightSelection(cy, false);
      setStatus('');
      return;
    }

    const controller = new AbortController();
    const oldPositions = new Map(cy.nodes().map(node => [node.id(), node.position()]));
    const focus = cy.nodes('.active').first();
    const anchorId = layoutAnchor ? nodeId(layoutAnchor) : focus.id();
    const anchor = oldPositions.get(anchorId);
    cy.batch(() => {
      cy.elements().filter(element => directories || !sameView || !ids.has(element.id())).remove();
      cy.add(definitions.filter(element => cy.getElementById(element.data.id!).empty()));
      if (!sameView || !previous.ids.size) {
        cy.nodes(':childless').layout({ name: 'grid', fit: false, avoidOverlap: true, spacingFactor: 1.25 }).run();
        for (const [id, pos] of manualPositions.current) {
          const n = cy.getElementById(id);
          if (n.length) n.position(pos);
        }
      }
    });
    drawn.current = { viewKey, ids, pending: nodes.length > 0 };
    highlightSelection(cy, false);
    if (!nodes.length) {
      queueMicrotask(() => { if (!controller.signal.aborted) setStatus(''); });
      return () => controller.abort();
    }
    queueMicrotask(() => { if (!controller.signal.aborted) setStatus('Arranging graph…'); });

    void layoutGraph(cy, controller.signal).then(({ positions, routes }) => {
      if (controller.signal.aborted || cy.destroyed()) return;
      const newAnchor = positions.get(anchorId);
      const offset: Position = sameView && anchor && newAnchor
        ? { x: anchor.x - newAnchor.x, y: anchor.y - newAnchor.y } : { x: 0, y: 0 };
      cy.batch(() => {
        cy.nodes(':childless').positions(node => {
          const manual = manualPositions.current.get(node.id());
          if (manual) return manual;
          const point = positions.get(node.id())!;
          return { x: point.x + offset.x, y: point.y + offset.y };
        });
        cy.edges().removeStyle('curve-style edge-distances segment-weights segment-distances');
        for (const route of routes) {
          const edge = cy.getElementById(route.id);
          const sourceManual = manualPositions.current.has(route.sources[0]);
          const targetManual = manualPositions.current.has(route.targets[0]);
          if (sourceManual || targetManual) continue;
          const section = route.sections?.[0];
          const start = positions.get(route.sources[0]);
          const end = positions.get(route.targets[0]);
          if (edge.empty() || !section?.bendPoints?.length || !start || !end || edge.isLoop()) continue;
          const dx = end.x - start.x, dy = end.y - start.y;
          const length = Math.hypot(dx, dy);
          if (!length) continue;
          const weights = section.bendPoints.map(point => ((point.x - start.x) * dx + (point.y - start.y) * dy) / length ** 2);
          const distances = section.bendPoints.map(point => ((point.y - start.y) * dx - (point.x - start.x) * dy) / length);
          edge.style({ 'curve-style': 'segments', 'edge-distances': 'node-position',
            'segment-weights': weights.join(' '), 'segment-distances': distances.join(' ') });
        }
      });
      drawn.current.pending = false;
      const saved = !sameView && viewports.current.get(viewKey);
      const restored = saved && sameElements(ids, saved.ids);
      if (restored) cy.viewport({ zoom: saved.zoom, pan: saved.pan });
      else if (!sameView || !anchor || !cy.getElementById(anchorId).length || relayoutCount > 0) fit(cy);
      highlightSelection(cy, !restored);
      setStatus('');
    }).catch(error => {
      if (controller.signal.aborted || cy.destroyed()) return;
      console.error('Cockpit graph layout failed', error);
      cy.edges().removeStyle('curve-style edge-distances segment-weights segment-distances');
      cy.nodes(':childless').layout({ name: 'grid', fit: false, avoidOverlap: true, spacingFactor: 1.25 }).run();
      for (const [id, pos] of manualPositions.current) {
        const n = cy.getElementById(id);
        if (n.length) n.position(pos);
      }
      fit(cy);
      drawn.current.pending = false;
      highlightSelection(cy, true);
      setStatus('Layered layout unavailable. Showing a grid.');
    });

    return () => controller.abort();
  }, [cyRef, edges, nodes, viewKey, relayoutCount, layoutAnchor, directories]);

  useEffect(() => {
    const cy = cyRef.current;
    if (cy) highlight(cy, selection, !drawn.current.pending);
  }, [cyRef, selection]);

  return (
    <div className="graph-canvas-container">
      <div ref={containerRef} className="graph-surface" aria-hidden="true" />
      {status && <span className="layout-status" role="status">{status}</span>}
      {tooltip && (
        <div
          className="node-hover-tooltip"
          role="tooltip"
          style={{
            left: Math.max(140, tooltip.x),
            top: tooltip.y - 8,
          }}
        >
          <div className="tooltip-title">{tooltip.node.callable?.qualifiedName || tooltip.node.label}</div>
          <div className="tooltip-path">{tooltip.node.callable ? tooltip.node.file : tooltip.node.detail}</div>
          {tooltip.node.callable?.declaration && (
            <div className="tooltip-loc">{location(tooltip.node.callable.declaration)}</div>
          )}
        </div>
      )}
    </div>
  );
}
