import type { StylesheetJson } from 'cytoscape';
import { FALLBACK_EDGE_COLOR, getEdgeColor, LANGUAGE_PALETTE, type SupportedLanguage } from './languageColors.ts';

export type Theme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'cockpit-theme';

export function getStoredTheme(): Theme {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // LocalStorage may be blocked or unavailable
  }
  if (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) {
    return 'light';
  }
  return 'dark';
}

export function applyTheme(theme: Theme): void {
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-theme', theme);
  }
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // LocalStorage may be blocked or unavailable
  }
}

export const nodeWidth = 174;
export const nodeHeight = 54;

export function getGraphStyles(theme: Theme): StylesheetJson {
  const isDark = theme === 'dark';
  return [
    {
      selector: 'node',
      style: {
        label: 'data(label)',
        shape: 'round-rectangle',
        width: nodeWidth,
        height: nodeHeight,
        'background-color': isDark ? '#161616' : '#ffffff',
        'border-width': 1,
        'border-color': isDark ? '#555555' : '#afb8c1',
        color: isDark ? '#f0f0f0' : '#1f2328',
        'font-family': 'Nunito, sans-serif',
        'font-size': 19.5,
        'text-valign': 'center',
        'text-halign': 'center',
        'text-wrap': 'wrap',
        'text-max-width': (nodeWidth - 16) + 'px',
        'text-overflow-wrap': 'anywhere',
      },
    },
    { selector: 'node.folder', style: { 'background-color': isDark ? '#222222' : '#f2f5f8', 'font-size': 15,
      'border-width': 1.5, 'border-color': isDark ? '#77818d' : '#8191a1' } },
    { selector: 'node.folder:parent', style: { 'background-opacity': 0.3, 'text-valign': 'top',
      'text-margin-y': 21, padding: '24px', 'z-compound-depth': 'auto' } },
    {
      selector: 'edge',
      style: {
        width: 1.5,
        'line-color': isDark ? FALLBACK_EDGE_COLOR.dark : FALLBACK_EDGE_COLOR.light,
        'target-arrow-color': isDark ? FALLBACK_EDGE_COLOR.dark : FALLBACK_EDGE_COLOR.light,
        'target-arrow-shape': 'triangle',
        'curve-style': 'bezier',
        'arrow-scale': 1.2,
        'loop-direction': '0deg',
        'loop-sweep': '64deg',
        opacity: isDark ? 0.62 : 1,
      },
    },
    { selector: 'edge[?loop]', style: { 'control-point-step-size': 70 } },
    { selector: 'edge.folder-edge', style: { label: 'data(weightLabel)', 'font-size': 13,
      color: isDark ? '#f0f0f0' : '#1f2328', 'text-background-color': isDark ? '#161616' : '#ffffff',
      'text-background-opacity': 1, 'text-background-padding': '3px' } },
    ...Object.keys(LANGUAGE_PALETTE).map(language => {
      const color = getEdgeColor(language as SupportedLanguage, theme);
      return { selector: 'edge.lang-' + language, style: { 'line-color': color, 'target-arrow-color': color } };
    }),
    { selector: 'edge.type-edge', style: { 'line-style': 'dashed' } },
    {
      selector: 'node.dependency',
      style: {
        'border-color': isDark ? '#58a6ff' : '#0969da',
        'border-width': 2,
      },
    },
    {
      selector: 'node.dependent',
      style: {
        'border-color': isDark ? '#e2ab60' : '#b06a00',
        'border-width': 2,
      },
    },
    {
      selector: 'node.dependent.dependency',
      style: {
        'border-color': isDark ? '#b39bfb' : '#8250df',
        'border-width': 2,
      },
    },
    {
      selector: 'edge.dependency, edge.dependent',
      style: {
        opacity: 1,
        width: 2.2,
      },
    },
    {
      selector: 'node.cycle',
      style: {
        'border-color': isDark ? '#f85149' : '#cf222e',
        'border-width': 2,
      },
    },
    {
      selector: 'edge.cycle',
      style: {
        'line-color': isDark ? '#f85149' : '#cf222e',
        'target-arrow-color': isDark ? '#f85149' : '#cf222e',
        'line-style': 'dashed',
        opacity: 1,
      },
    },
    { selector: 'edge.heuristic-edge', style: { 'line-style': 'dotted' } },
    { selector: 'node.path-match', style: { 'border-width': 2, 'border-color': isDark ? '#70b3ff' : '#0969da' } },
    { selector: 'edge.path-match', style: { width: 3, opacity: 1 } },
    {
      selector: 'node.active, node.hover',
      style: {
        'background-color': isDark ? '#272b31' : '#eaeef2',
        'border-width': 3,
      },
    },
    {
      selector: 'node.active',
      style: {
        'underlay-color': isDark ? '#eeeeee' : '#0969da',
        'underlay-opacity': isDark ? 0.75 : 0.2,
        'underlay-padding': 4,
        'underlay-shape': 'round-rectangle',
      },
    },
    { selector: 'edge.active', style: { width: 2.8, opacity: 1, 'z-index': 10 } },
    { selector: 'edge.hover', style: { opacity: 1, 'z-index': 10 } },
    { selector: '.dimmed', style: { opacity: 0.24 } },
  ];
}
