import * as path from 'path';
import { fileFailure } from './fileDiagnostics';
import {
  DependencyGraph,
  AnalyzedGraph,
  AnalysisOptions
} from './types';
import { traceSymbolUsages } from './symbolUsage';
import { createAnalysisProject, getGraphProject } from './engine';
import { buildFunctionGraph } from './functionGraph';
import { languageCoverage, type SkipReason } from './coverage';
import { languageOf } from './sourceKinds';

/**
 * Finds cyclic strongly connected components with Tarjan's algorithm.
 */
export function detectCycles(
  nodes: { id: string }[],
  edges: { from: string; to: string }[]
): string[][] {
  const adjacency = new Map<string, string[]>(nodes.map(({ id }) => [id, []]));
  for (const { from, to } of edges) {
    if (adjacency.has(to)) adjacency.get(from)?.push(to);
  }

  const indices = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const frames: { id: string; low: number; next: number }[] = [];
  const cycles: string[][] = [];

  function visit(id: string) {
    const index = indices.size;
    indices.set(id, index);
    stack.push(id);
    onStack.add(id);
    frames.push({ id, low: index, next: 0 });
  }

  for (const root of adjacency.keys()) {
    if (indices.has(root)) continue;
    visit(root);
    while (frames.length) {
      const frame = frames[frames.length - 1];
      const neighbors = adjacency.get(frame.id)!;
      if (frame.next < neighbors.length) {
        const neighbor = neighbors[frame.next++];
        const index = indices.get(neighbor);
        if (index === undefined) visit(neighbor);
        else if (onStack.has(neighbor)) frame.low = Math.min(frame.low, index);
        continue;
      }

      frames.pop();
      const parent = frames.at(-1);
      if (parent) parent.low = Math.min(parent.low, frame.low);
      if (frame.low !== indices.get(frame.id)) continue;

      const component: string[] = [];
      do {
        const member = stack.pop()!;
        onStack.delete(member);
        component.push(member);
      } while (component.at(-1) !== frame.id);
      if (component.length > 1 || neighbors.includes(frame.id)) {
        cycles.push(component.sort((a, b) => a.localeCompare(b)));
      }
    }
  }

  return cycles.sort((a, b) => a.length - b.length || a[0].localeCompare(b[0]));
}

/**
 * Adds file cycles, symbol references, and callable dependencies to an import graph.
 *
 * @param graph Input dependency graph with { nodes, edges }
 * @param options Optional configuration including rootDir
 * @returns Serializable analyzed graph with repository-relative paths
 */
export function analyzeDependencyGraph(
  graph: DependencyGraph,
  options?: AnalysisOptions
): AnalyzedGraph {
  const context = getGraphProject(graph);
  const rootDir = path.resolve(options?.rootDir ?? context?.rootDir ?? process.cwd());
  const nodes = graph.nodes.map(node => ({ ...node, path: path.resolve(rootDir, node.path) }));
  const { edges } = graph;
  const { project, diagnostics, fileConfigs, usedFallback, fileDiagnostics } = context?.rootDir === rootDir
    ? context : createAnalysisProject(rootDir, nodes.map(node => node.path));
  const compiler = project.getProgram().compilerObject;
  const functionGraph = buildFunctionGraph(project, nodes, rootDir, diagnostics, usedFallback, fileDiagnostics);
  const symbolUsage = traceSymbolUsages(project, nodes, edges, rootDir, fileConfigs, fileDiagnostics);
  const unresolved = new Set(graph.dependencyIssues?.map(issue => issue.at.file));
  for (const diagnostic of functionGraph.diagnostics) if (diagnostic.at) unresolved.add(diagnostic.at.file);
  for (const { file } of fileDiagnostics) unresolved.add(file);
  const coverage = (['javascript', 'typescript'] as const).flatMap(language => {
    const files = nodes.filter(node => languageOf(node.id) === language);
    const excluded = (context?.excludedFiles ?? []).filter(file => languageOf(file) === language);
    if (!files.length && !excluded.length) return [];
    const analyzed = new Set<string>();
    const skipped = new Map<string, SkipReason>();
    for (const file of excluded) skipped.set(file, 'excluded');
    for (const file of files) {
      const source = project.getSourceFile(file.path)?.compilerNode;
      if (!source) skipped.set(file.id, 'unsupported');
      else {
        try {
          if (compiler.getSyntacticDiagnostics(source).length) skipped.set(file.id, 'parse-error');
          else if (unresolved.has(file.id)) skipped.set(file.id, 'unresolved-symbols');
          else analyzed.add(file.id);
        } catch {
          skipped.set(file.id, 'analyzer-failed');
          fileFailure(fileDiagnostics, file.id, 'semantic', 'The compiler could not read diagnostics for this file.');
        }
      }
    }
    return [languageCoverage(language, 'ts-morph', [...files.map(file => file.id), ...excluded], analyzed, skipped, [],
      !!files.length && functionGraph.coverage === 'unavailable')];
  });

  return {
    nodes: nodes.map(({ id }) => ({ id, path: id })),
    edges,
    ...(graph.dependencyIssues && { dependencyIssues: graph.dependencyIssues }),
    ...(graph.externalImports && { externalImports: graph.externalImports }),
    analysis: { cycles: detectCycles(nodes, edges) },
    symbolUsage,
    ...(fileDiagnostics.length && { fileDiagnostics }),
    functionGraph,
    ...(coverage.length && { languageCoverage: coverage })
  };
}
