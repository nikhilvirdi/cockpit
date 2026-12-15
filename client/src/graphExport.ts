import type { Core } from 'cytoscape';
import { getEdgeColor, type EdgeLanguage } from './languageColors.ts';
import { getGraphStyles, type Theme } from './theme.ts';

export interface ExportOptions {
  format: 'svg' | 'png';
  theme: 'light' | 'dark';
  background: 'solid' | 'transparent';
  scope: 'entire' | 'focused';
  scale: 1 | 2 | 4;
}

export function sanitizeFilename(name: string): string {
  // eslint-disable-next-line no-control-regex -- Strip control characters from download filenames.
  const clean = name.replace(/[<>:"/\\|?*\x00-\x1F]/g, '-').replace(/\s+/g, '-').replace(/-+/g, '-');
  return clean.replace(/^-|-$/g, '') || 'graph';
}

export function generateExportFilename(
  sourceName: string,
  view: 'files' | 'functions',
  options: ExportOptions
): string {
  const base = sanitizeFilename(sourceName || 'cockpit');
  const scopeSuffix = options.scope === 'focused' ? '-focused' : '';
  const scaleSuffix = options.format === 'png' ? `-${options.scale}x` : '';
  return `cockpit-${base}-${view}${scopeSuffix}-${options.theme}${scaleSuffix}.${options.format}`;
}

function escapeXml(unsafe: string): string {
  return unsafe
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function serializeSvg(cy: Core, options: Pick<ExportOptions, 'theme' | 'background' | 'scope'>): string {
  const isDark = options.theme === 'dark';
  const hasFocus = cy.nodes('.active').length > 0;
  const targetEles = options.scope === 'focused' && hasFocus ? cy.elements().not('.dimmed') : cy.elements();
  const nodes = targetEles.nodes();
  const edges = targetEles.edges();

  if (nodes.length === 0) {
    throw new Error('There are no graph elements available to export.');
  }

  const bb = targetEles.boundingBox();
  const pad = 36;
  const minX = Math.floor(bb.x1 - pad);
  const minY = Math.floor(bb.y1 - pad);
  const width = Math.ceil(bb.w + pad * 2);
  const height = Math.ceil(bb.h + pad * 2);

  // Palette
  const canvasBg = isDark ? '#0a0a0b' : '#ffffff';
  const nodeBg = isDark ? '#161616' : '#ffffff';
  const activeNodeBg = isDark ? '#272b31' : '#eaeef2';
  const nodeBorder = isDark ? '#555555' : '#afb8c1';
  const textFill = isDark ? '#f0f0f0' : '#1f2328';
  const blue = isDark ? '#58a6ff' : '#0969da';
  const amber = isDark ? '#e2ab60' : '#b06a00';
  const red = isDark ? '#f85149' : '#cf222e';

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${minX} ${minY} ${width} ${height}" width="${width}" height="${height}">`
  );

  // Optional background
  if (options.background === 'solid') {
    parts.push(`  <rect x="${minX}" y="${minY}" width="${width}" height="${height}" fill="${canvasBg}" />`);
  }

  // Draw edges
  parts.push('  <g class="edges">');
  edges.forEach(edge => {
    const isCycle = edge.hasClass('cycle');
    const isDep = edge.hasClass('dependency') || edge.hasClass('symbol-edge');
    const isDept = edge.hasClass('dependent');
    const isActive = edge.hasClass('active');
    const isType = edge.hasClass('type-edge');

    const lang = (edge.data('language') as EdgeLanguage) ||
      (['javascript', 'typescript', 'python', 'go', 'java', 'c', 'cpp'].find(l => edge.hasClass('lang-' + l)) as EdgeLanguage) ||
      'unknown';
    const langColor = getEdgeColor(lang, options.theme);
    const color = isCycle ? red : langColor;
    const opacity = (!isDark || isCycle || isActive || isDep || isDept) ? 1 : 0.62;
    const strokeWidth = isActive ? 2.8 : (isDep || isDept) ? 2.2 : 1.5;
    const strokeDash = edge.hasClass('heuristic-edge') ? 'stroke-dasharray="2,4"'
      : isCycle || isType ? 'stroke-dasharray="5,4"' : '';

    let src: { x: number; y: number } | undefined;
    let tgt: { x: number; y: number } | undefined;
    try {
      src = typeof edge.sourceEndpoint === 'function' ? edge.sourceEndpoint() : undefined;
      tgt = typeof edge.targetEndpoint === 'function' ? edge.targetEndpoint() : undefined;
    } catch {
      // Fallback for headless environments
    }
    if (!src && edge.source().length) src = edge.source().position();
    if (!tgt && edge.target().length) tgt = edge.target().position();
    if (!src || !tgt) return;

    const curveStyle = (edge.style('curve-style') as string) || ((edge as unknown as { pstyle?: (prop: string) => { value?: string } }).pstyle?.('curve-style')?.value);
    const isLoop = edge.isLoop();
    let segPoints: Array<{ x: number; y: number }> | undefined;
    try {
      if (typeof edge.segmentPoints === 'function') segPoints = edge.segmentPoints();
    } catch {
      // headless fallback
    }
    let midpoint: { x: number; y: number } | undefined;
    try {
      if (typeof edge.midpoint === 'function') midpoint = edge.midpoint();
    } catch {
      // headless fallback
    }

    // Arrowhead calculations
    const arrowLen = 9;
    const arrowHalfWidth = 5;

    let prevPoint = src;
    if (segPoints && segPoints.length > 0) {
      prevPoint = segPoints[segPoints.length - 1];
    } else if (curveStyle === 'bezier' && midpoint) {
      prevPoint = midpoint;
    }

    const angle = Math.atan2(tgt.y - prevPoint.y, tgt.x - prevPoint.x);
    const arrowBaseX = tgt.x - arrowLen * Math.cos(angle);
    const arrowBaseY = tgt.y - arrowLen * Math.sin(angle);

    const corner1X = arrowBaseX + arrowHalfWidth * -Math.sin(angle);
    const corner1Y = arrowBaseY + arrowHalfWidth * Math.cos(angle);
    const corner2X = arrowBaseX - arrowHalfWidth * -Math.sin(angle);
    const corner2Y = arrowBaseY - arrowHalfWidth * Math.cos(angle);

    // Draw edge line/curve
    if (isLoop && midpoint) {
      parts.push(
        `    <path d="M ${src.x} ${src.y} Q ${midpoint.x} ${midpoint.y} ${arrowBaseX} ${arrowBaseY}" fill="none" stroke="${color}" stroke-opacity="${opacity}" stroke-width="${strokeWidth}" ${strokeDash} />`
      );
    } else if (curveStyle === 'segments' && segPoints && segPoints.length > 0) {
      const pts = segPoints.map(p => `L ${p.x} ${p.y}`).join(' ');
      parts.push(
        `    <path d="M ${src.x} ${src.y} ${pts} L ${arrowBaseX} ${arrowBaseY}" fill="none" stroke="${color}" stroke-opacity="${opacity}" stroke-width="${strokeWidth}" ${strokeDash} />`
      );
    } else if (curveStyle === 'bezier' && midpoint) {
      const ctrlX = 2 * midpoint.x - 0.5 * (src.x + tgt.x);
      const ctrlY = 2 * midpoint.y - 0.5 * (src.y + tgt.y);
      parts.push(
        `    <path d="M ${src.x} ${src.y} Q ${ctrlX} ${ctrlY} ${arrowBaseX} ${arrowBaseY}" fill="none" stroke="${color}" stroke-opacity="${opacity}" stroke-width="${strokeWidth}" ${strokeDash} />`
      );
    } else {
      parts.push(
        `    <line x1="${src.x}" y1="${src.y}" x2="${arrowBaseX}" y2="${arrowBaseY}" stroke="${color}" stroke-opacity="${opacity}" stroke-width="${strokeWidth}" ${strokeDash} />`
      );
    }

    // Arrowhead triangle
    parts.push(
      `    <polygon points="${tgt.x},${tgt.y} ${corner1X},${corner1Y} ${corner2X},${corner2Y}" fill="${color}" fill-opacity="${opacity}" />`
    );
  });
  parts.push('  </g>');

  // Draw nodes
  parts.push('  <g class="nodes">');
  nodes.forEach(node => {
    const pos = node.position();
    const w = 174;
    const h = 54;
    const rx = 6;
    const x = pos.x - w / 2;
    const y = pos.y - h / 2;

    const isCycle = node.hasClass('cycle');
    const isDep = node.hasClass('dependency');
    const isDept = node.hasClass('dependent');
    const isActive = node.hasClass('active');

    const fill = isActive ? activeNodeBg : nodeBg;
    const borderColor = isCycle ? red : isDep ? blue : isDept ? amber : nodeBorder;
    const borderWidth = isActive ? 3 : isCycle || isDep || isDept ? 2 : 1;

    parts.push(
      `    <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" ry="${rx}" fill="${fill}" stroke="${borderColor}" stroke-width="${borderWidth}" />`
    );

    const rawLabel = node.data('label') || '';
    if (rawLabel.includes('\n')) {
      const [line1, line2] = rawLabel.split('\n');
      parts.push(
        `    <text x="${pos.x}" y="${pos.y}" text-anchor="middle" font-family="Nunito, sans-serif" font-size="14" font-weight="600" fill="${textFill}">` +
          `<tspan x="${pos.x}" dy="-0.45em">${escapeXml(line1 || '')}</tspan>` +
          `<tspan x="${pos.x}" dy="1.25em" font-size="12" font-weight="400" font-family="JetBrains Mono, monospace">${escapeXml(line2 || '')}</tspan>` +
          `</text>`
      );
    } else {
      parts.push(
        `    <text x="${pos.x}" y="${pos.y}" text-anchor="middle" dominant-baseline="central" font-family="Nunito, sans-serif" font-size="14" font-weight="600" fill="${textFill}">${escapeXml(rawLabel)}</text>`
      );
    }
  });
  parts.push('  </g>');

  parts.push('</svg>');
  return parts.join('\n');
}

export async function exportGraph(
  cy: Core,
  currentAppTheme: Theme,
  sourceName: string,
  view: 'files' | 'functions',
  options: ExportOptions,
  signal?: AbortSignal,
): Promise<void> {
  signal?.throwIfAborted();
  const filename = generateExportFilename(sourceName, view, options);

  if (options.format === 'svg') {
    const svgString = serializeSvg(cy, options);
    const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
    downloadBlob(blob, filename);
    return;
  }

  const focused = options.scope === 'focused' && cy.nodes('.active').length > 0;
  const hidden = focused ? cy.elements('.dimmed') : cy.collection();
  try {
    let image: Promise<Blob>;
    try {
      cy.batch(() => {
        hidden.style('display', 'none');
        cy.style(getGraphStyles(options.theme)).update();
      });

      const bounds = cy.elements().boundingBox();
      const width = Math.ceil(bounds.w) * options.scale;
      const height = Math.ceil(bounds.h) * options.scale;
      if (width <= 0 || height <= 0 || width > 16384 || height > 16384 || width * height > 80_000_000) {
        throw new Error(`The graph cannot be exported at ${options.scale}× resolution (${width}×${height}px).`);
      }

      // Explicit dimensions keep export scales independent of the screen's pixel ratio.
      image = cy.png({
        full: true,
        maxWidth: width,
        maxHeight: height,
        output: 'blob-promise',
        bg: options.background === 'solid' ? options.theme === 'dark' ? '#0a0a0b' : '#ffffff' : undefined,
      });
    } finally {
      cy.batch(() => {
        hidden.removeStyle('display');
        cy.style(getGraphStyles(currentAppTheme)).update();
      });
    }
    const blob = await image;
    signal?.throwIfAborted();
    downloadBlob(blob, filename);
  } catch (error) {
    throw new Error(`PNG export failed. ${error instanceof Error ? error.message : 'The browser could not encode the image.'} Try a lower resolution or SVG export.`);
  }
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
