import type { Theme } from './theme.ts';
import type { ViewEdge, ViewNode } from './graphView.ts';

export type SupportedLanguage =
  | 'javascript'
  | 'typescript'
  | 'python'
  | 'go'
  | 'java'
  | 'c'
  | 'cpp';

export type EdgeLanguage = SupportedLanguage | 'unknown';

export const LANGUAGE_PALETTE: Record<SupportedLanguage, string> = {
  javascript: '#F7DF1E',
  typescript: '#3178C6',
  python: '#3776AB',
  go: '#00ADD8',
  java: '#F89820',
  c: '#7791C2',
  cpp: '#9B7AD6',
};

const lightPalette: Record<SupportedLanguage, string> = {
  javascript: '#8A6900',
  typescript: '#2563A6',
  python: '#286194',
  go: '#007C9C',
  java: '#A65600',
  c: '#4F6695',
  cpp: '#6F4DA9',
};

export const FALLBACK_EDGE_COLOR: Record<Theme, string> = {
  dark: '#94A3B8',
  light: '#64748B',
};

export function getEdgeColor(lang: EdgeLanguage | undefined | null, theme: Theme = 'dark'): string {
  if (lang && Object.prototype.hasOwnProperty.call(LANGUAGE_PALETTE, lang)) {
    return (theme === 'light' ? lightPalette : LANGUAGE_PALETTE)[lang as SupportedLanguage];
  }
  return FALLBACK_EDGE_COLOR[theme] ?? FALLBACK_EDGE_COLOR.dark;
}

const EXTENSION_MAP: Record<string, SupportedLanguage> = {
  // JavaScript
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  // TypeScript
  ts: 'typescript',
  tsx: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  // Python
  py: 'python',
  pyw: 'python',
  pyi: 'python',
  // Go
  go: 'go',
  // Java
  java: 'java',
  // C
  c: 'c',
  // C++ (headers with explicit C++ extensions)
  cc: 'cpp',
  cpp: 'cpp',
  cxx: 'cpp',
  'c++': 'cpp',
  cp: 'cpp',
  hpp: 'cpp',
  hh: 'cpp',
  hxx: 'cpp',
  'h++': 'cpp',
  inl: 'cpp',
  tpp: 'cpp',
};

/**
 * Derives language from file extension as a fallback.
 * Note: .h is deliberately omitted because it is ambiguous between C and C++.
 */
export function resolveLanguageFromExtension(pathOrName: string): SupportedLanguage | undefined {
  const lower = pathOrName.toLowerCase();
  // Exclude TypeScript declaration files
  if (/\.d\.(ts|mts|cts)$/.test(lower)) return undefined;
  const dot = lower.lastIndexOf('.');
  if (dot === -1) return undefined;
  const ext = lower.slice(dot + 1);
  return EXTENSION_MAP[ext];
}

/**
 * Resolves the language of a node using:
 * 1. Normalized graph metadata on the node (node.language, callable.language).
 * 2. Ambiguous .h header analysis: checks metadata, connected edges, or project context.
 * 3. File extension fallback (.jsx, .tsx, .py, .go, .java, .c, .cpp, etc.).
 * 4. Fallback to 'unknown' (slate gray) if language is missing, unsupported, or ambiguous without metadata.
 */
export function resolveNodeLanguage(
  nodeOrId: ViewNode | string,
  nodeMap?: Map<string, ViewNode>,
  edges?: ViewEdge[]
): EdgeLanguage {
  const node = typeof nodeOrId === 'string' ? nodeMap?.get(nodeOrId) : nodeOrId;
  const rawId = typeof nodeOrId === 'string' ? nodeOrId : nodeOrId.id;

  // 1. Direct normalized graph metadata on the node
  if (node?.language && Object.prototype.hasOwnProperty.call(LANGUAGE_PALETTE, node.language)) {
    return node.language as SupportedLanguage;
  }
  if (node?.callable?.language && Object.prototype.hasOwnProperty.call(LANGUAGE_PALETTE, node.callable.language)) {
    return node.callable.language as SupportedLanguage;
  }

  // If node points to a parent file (e.g. in function view), check parent file metadata
  if (node?.file && node.file !== rawId && nodeMap) {
    const parentFileNode = nodeMap.get(node.file);
    if (parentFileNode?.language && Object.prototype.hasOwnProperty.call(LANGUAGE_PALETTE, parentFileNode.language)) {
      return parentFileNode.language as SupportedLanguage;
    }
  }

  // Determine file path for extension / header checks
  const filePath = node?.file || node?.detail || rawId.split(':')[0] || rawId;

  // 2. Ambiguous .h header handling:
  // Rather than assuming every .h file is C, use available analysis metadata / graph context.
  if (/\.h$/i.test(filePath)) {
    // If the node itself had language metadata, it would have been returned above.
    // Check connected edges in the graph for C++ or C neighbors.
    if (edges && edges.length > 0) {
      let hasCppNeighbor = false;
      let hasCNeighbor = false;
      const targetId = node?.id || rawId;
      const targetFile = node?.file || filePath;

      for (const edge of edges) {
        if (
          edge.source === targetId ||
          edge.target === targetId ||
          (nodeMap && (nodeMap.get(edge.source)?.file === targetFile || nodeMap.get(edge.target)?.file === targetFile))
        ) {
          const otherId = edge.source === targetId ? edge.target : edge.source;
          const otherNode = nodeMap?.get(otherId);
          const otherLang =
            otherNode?.language ||
            otherNode?.callable?.language ||
            resolveLanguageFromExtension(otherNode?.file || otherId);

          if (otherLang === 'cpp') hasCppNeighbor = true;
          if (otherLang === 'c') hasCNeighbor = true;
        }
      }

      if (hasCppNeighbor && !hasCNeighbor) return 'cpp';
      if (hasCNeighbor && !hasCppNeighbor) return 'c';
    }

    // Check project-wide graph nodes if available
    if (nodeMap && nodeMap.size > 0) {
      let cppCount = 0;
      let cCount = 0;
      for (const n of nodeMap.values()) {
        const l = n.language || n.callable?.language || resolveLanguageFromExtension(n.file || n.id);
        if (l === 'cpp') cppCount++;
        if (l === 'c') cCount++;
      }
      if (cppCount > 0 && cCount === 0) return 'cpp';
      if (cCount > 0 && cppCount === 0) return 'c';
    }

    // Truly ambiguous header with no C/C++ analysis metadata or context: fallback to unknown
    return 'unknown';
  }

  // 3. Fallback to file extension
  const extLang = resolveLanguageFromExtension(filePath);
  if (extLang) return extLang;

  // 4. Default / unknown
  return 'unknown';
}

/**
 * Determines an edge's language color based on the programming language of its SOURCE node:
 * - File graph: Language of the dependent/importing file.
 * - Function graph: Language of the calling function's source file.
 * - Cross-language dependencies: Uses source node's language, never destination's.
 * - Unknown/unsupported: Returns 'unknown'.
 */
export function resolveEdgeLanguage(
  edge: ViewEdge,
  nodeMap?: Map<string, ViewNode>,
  allEdges?: ViewEdge[]
): EdgeLanguage {
  return resolveNodeLanguage(edge.source, nodeMap, allEdges);
}
