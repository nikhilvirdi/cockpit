import * as path from 'path';
import { analyzeDependencyGraph, detectCycles } from './analysis';
import { buildDependencyGraph } from './engine';
import { isSourceFile, toPosixPath, walkDirectory } from './scanner';
import { exclusionReport } from './exclusions';
import type { AnalysisExclusion } from './exclusions';
import { languageOf } from './sourceKinds';
import { emptyNative, NativeAnalysisError, normalizeNative } from './native';
import type { NativeGraph, NativeLanguage, NativeProvider } from './native';
import type { AnalyzedGraph, FunctionGraph, GraphEdge, GraphNode, LanguageCoverage } from './types';
import { languageCoverage } from './coverage';
import { packageEntryPoints } from './entryPoints';
import type { AnalysisStage } from './analysisProgress';

function merge(base: AnalyzedGraph, results: NativeGraph[], failedJs: LanguageCoverage[], signal?: AbortSignal): AnalyzedGraph {
  if (!results.length && !failedJs.length) return base;
  signal?.throwIfAborted();
  const nodeById = new Map<string, GraphNode>(base.nodes.map(node => [node.id, node]));
  const edgeByPair = new Map<string, GraphEdge>(base.edges.map(edge => [JSON.stringify([edge.from, edge.to]), edge]));
  const functions: FunctionGraph = {
    ...base.functionGraph, nodes: [...base.functionGraph.nodes], edges: [...base.functionGraph.edges],
    moduleCalls: [...base.functionGraph.moduleCalls], unresolved: [...base.functionGraph.unresolved],
    diagnostics: [...base.functionGraph.diagnostics]
  };
  const coverage: LanguageCoverage[] = [...(base.languageCoverage ?? []), ...failedJs];
  const dependencyIssues = [...(base.dependencyIssues ?? [])];
  const externalImports = [...(base.externalImports ?? [])];
  for (const result of results) {
    coverage.push(...result.coverage);
    for (const issue of result.dependencyIssues) dependencyIssues.push(issue);
    for (const imported of result.externalImports) externalImports.push(imported);
    for (const node of result.nodes) {
      nodeById.set(node.id, { ...node, path: node.kind === 'package' ? node.path : node.id });
    }
    for (const edge of result.edges) {
      const key = JSON.stringify([edge.from, edge.to]);
      // Each adapter owns its consumer files and has already aggregated their evidence.
      edgeByPair.set(key, edge);
    }
    for (const node of result.functions.nodes) functions.nodes.push(node);
    for (const edge of result.functions.edges) functions.edges.push(edge);
    for (const call of result.functions.moduleCalls) functions.moduleCalls.push(call);
    for (const unresolved of result.functions.unresolved) functions.unresolved.push(unresolved);
  }
  const nodes = [...nodeById.values()].sort((a, b) => a.id.localeCompare(b.id));
  const edges = [...edgeByPair.values()].sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
  functions.nodes.sort((a, b) => a.file.localeCompare(b.file) || a.declaration.startLine - b.declaration.startLine
    || a.declaration.startColumn - b.declaration.startColumn || a.id.localeCompare(b.id));
  functions.edges.sort((a, b) => a.id.localeCompare(b.id));
  const functionCoverage = [base.functionGraph, ...results.map(result => result.functions)].filter(graph => graph.coverage !== 'unavailable');
  functions.coverage = !functionCoverage.length ? 'unavailable'
    : functionCoverage.every(graph => graph.coverage === 'complete') && !coverage.some(item => item.status === 'failed') ? 'complete' : 'partial';
  return { nodes, edges, symbolUsage: base.symbolUsage, analysis: { cycles: detectCycles(nodes, edges) },
    ...(base.fileDiagnostics && { fileDiagnostics: base.fileDiagnostics }),
    ...(externalImports.length && { externalImports: externalImports.sort((a, b) =>
      a.at.file.localeCompare(b.at.file) || a.at.startLine - b.at.startLine || a.at.startColumn - b.at.startColumn
      || a.packageName.localeCompare(b.packageName)) }),
    ...(dependencyIssues.length && { dependencyIssues: dependencyIssues.sort((a, b) =>
      a.at.file.localeCompare(b.at.file) || a.at.startLine - b.at.startLine || a.at.startColumn - b.at.startColumn) }),
    functionGraph: functions, languageCoverage: coverage.sort((a, b) =>
      a.language.localeCompare(b.language) || a.root.localeCompare(b.root)) };
}
export async function analyzeWorkspace(root: string, options: {
  analyzeNative?: NativeProvider; signal?: AbortSignal; initialExclusions?: AnalysisExclusion[];
  analyzeJavaScript?: (root: string, signal?: AbortSignal) => Promise<AnalyzedGraph>;
  onStage?: (stage: AnalysisStage) => void;
  onAnalyzerFailure?: (error: unknown) => void;
} = {}): Promise<AnalyzedGraph> {
  const workspace = path.resolve(root);
  options.signal?.throwIfAborted();
  options.onStage?.('discover');
  const exclusions = exclusionReport();
  exclusions.merge(options.initialExclusions ?? []);
  const paths = walkDirectory(workspace, name => name === 'package.json' || isSourceFile(name), exclusions.add).sort();
  const manifests: string[] = [];
  const groups = new Map<NativeLanguage, GraphNode[]>();
  const scriptNodes: GraphNode[] = [];
  for (const file of paths) {
    if (path.basename(file) === 'package.json') {
      manifests.push(file);
      continue;
    }
    const mode = languageOf(file);
    if (!mode) continue;
    const id = toPosixPath(path.relative(workspace, file));
    if (mode === 'typescript' || mode === 'javascript') {
      scriptNodes.push({ id, path: id, language: mode });
      continue;
    }
    const language = mode === 'cpp' ? 'c' : mode;
    const group = groups.get(language) ?? [];
    group.push({ id, path: id, language: /\.h$/i.test(id) ? undefined : mode });
    groups.set(language, group);
  }
  let base: AnalyzedGraph = { nodes: [], edges: [], analysis: { cycles: [] }, symbolUsage: [],
    functionGraph: { nodes: [], edges: [], moduleCalls: [], unresolved: [], diagnostics: [], coverage: 'unavailable' } };
  const failedJs: LanguageCoverage[] = [];
  if (scriptNodes.length) {
    options.onStage?.('javascript');
    try {
      base = options.analyzeJavaScript ? await options.analyzeJavaScript(workspace, options.signal)
        : analyzeDependencyGraph(buildDependencyGraph(workspace), { rootDir: workspace });
    } catch (error) {
      options.signal?.throwIfAborted();
      if (!groups.size) throw error;
      options.onAnalyzerFailure?.(error);
      base.nodes = scriptNodes;
      for (const language of ['javascript', 'typescript'] as const) {
        const discovered = scriptNodes.filter(node => node.language === language).map(node => node.id);
        if (discovered.length) failedJs.push({ ...languageCoverage(language, 'ts-morph', discovered, new Set(), new Map(),
          ['The TypeScript compiler could not analyze this workspace.'], true), failureCode: 'analyzer_failed' });
      }
    }
  }


  const settled = await Promise.allSettled([...groups].map(async ([language, files]): Promise<NativeGraph> => {
    options.signal?.throwIfAborted();
    options.onStage?.(language);
    let output;
    try {
      output = await options.analyzeNative?.(workspace, language, options.signal);
    } catch (error) {
      if (options.signal?.aborted) throw error;
      options.onAnalyzerFailure?.(error);
      const message = error instanceof NativeAnalysisError ? error.message : 'The isolated analyzer could not run.';
      return emptyNative(files, language, message, error instanceof NativeAnalysisError ? error.code : 'analyzer_failed');
    }
    if (!output) {
      return emptyNative(files, language,
        'Configure the Cockpit native analyzer image to analyze this language.', 'image_not_configured');
    }
    try {
      return normalizeNative(workspace, language, files, output);
    } catch (error) {
      options.onAnalyzerFailure?.(error);
      return emptyNative(files, language, error instanceof NativeAnalysisError ? error.message
        : 'The isolated analyzer returned an invalid result.', error instanceof NativeAnalysisError ? error.code : 'analyzer_output_invalid');
    }
  }));
  const results = settled.map(item => {
    if (item.status === 'rejected') throw item.reason;
    return item.value;
  });
  options.signal?.throwIfAborted();
  options.onStage?.('build');
  const graph = merge(base, results, failedJs, options.signal);
  const nodes = new Map(graph.nodes.map(node => [node.id, node.language ?? languageOf(node.id)]));
  const callers = new Map(graph.functionGraph.nodes.map(node => [node.id, node.language]));
  const edgeCounts = new Map<GraphNode['language'], number>();
  for (const edge of graph.edges) {
    const language = nodes.get(edge.from);
    edgeCounts.set(language, (edgeCounts.get(language) ?? 0) + 1);
  }
  for (const edge of graph.functionGraph.edges) {
    const language = callers.get(edge.caller);
    edgeCounts.set(language, (edgeCounts.get(language) ?? 0) + 1);
  }
  for (const item of graph.languageCoverage ?? []) item.edgeCount = edgeCounts.get(item.language) ?? 0;
  const reportedNative = new Set(results.flatMap(result => result.entryPoints
    ? result.coverage.map(item => item.language) : []));
  const scriptEntries = await packageEntryPoints(workspace, manifests, base.nodes, options.signal);
  options.signal?.throwIfAborted();
  graph.entryPoints = {
    files: [...new Set([...scriptEntries, ...results.flatMap(result => result.entryPoints ?? [])])].sort(),
    unavailable: (graph.languageCoverage ?? []).filter(({ language, status }) =>
      language === 'javascript' || language === 'typescript' ? status === 'failed' : !reportedNative.has(language))
      .map(item => item.language),
  };
  const skipped = exclusions.groups();
  return skipped.length ? { ...graph, exclusions: skipped } : graph;
}
