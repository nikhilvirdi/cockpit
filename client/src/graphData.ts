import type { CallableNode, EdgeResolution, FunctionGraph, GraphData, Language, LanguageCoverage, PresentedFunctionGraph, SourceRange } from './types';
import { exclusionKinds, type AnalysisExclusion } from '../../core/src/exclusions';
import { skipReasons } from '../../core/src/coverage';
import { expandCompactGraph } from '../../core/src/compactGraph';
import { analysisStages, analysisStream, type AnalysisStage } from '../../core/src/analysisProgress';
import type { TierResult } from '../../core/src/types';

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

const string = (value: unknown): value is string => typeof value === 'string' && value.length > 0;
const number = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const array = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const readResolution = (value: unknown): EdgeResolution =>
  value === 'resolved' || value === 'unresolved' ? value : 'heuristic';
const isLanguage = (value: unknown): value is Language =>
  ['javascript', 'typescript', 'python', 'go', 'java', 'c', 'cpp'].some(language => language === value);

function readTier(value: unknown): TierResult | undefined {
  if (!object(value) || (value.status !== 'complete' && value.status !== 'partial' && value.status !== 'failed') ||
    !number(value.filesDone) || !number(value.filesEligible) || value.filesDone > value.filesEligible) return;
  const { status, filesDone, filesEligible, stopReason } = value;
  return { status, filesDone, filesEligible, ...(stopReason === 'deadline' || stopReason === 'memory' || stopReason === 'error'
    ? { stopReason } : {}) };
}

function range(value: unknown): value is SourceRange {
  return object(value) && string(value.file) && number(value.startLine) && number(value.startColumn)
    && number(value.endLine) && number(value.endColumn)
    && (value.endLine > value.startLine || value.endLine === value.startLine && value.endColumn >= value.startColumn);
}

function readFunctionGraph(value: unknown): PresentedFunctionGraph | undefined {
  if (!object(value) || !Array.isArray(value.nodes) || !Array.isArray(value.edges)
    || (value.coverage !== 'complete' && value.coverage !== 'partial' && value.coverage !== 'unavailable')) return;
  let incomplete = false;
  const nodes = new Map<string, CallableNode>();
  for (const node of value.nodes) {
    if (!object(node) || !string(node.id) || !string(node.name) || !string(node.file) || nodes.has(node.id)) continue;
    if (!range(node.declaration)) incomplete = true;
    nodes.set(node.id, {
      id: node.id, name: node.name, file: node.file, kind: string(node.kind) ? node.kind : '',
      language: isLanguage(node.language) ? node.language : undefined,
      qualifiedName: string(node.qualifiedName) ? node.qualifiedName : node.name,
      declaration: range(node.declaration) ? node.declaration : undefined,
    });
  }
  const edges = new Map<string, FunctionGraph['edges'][number]>();
  for (const edge of value.edges) {
    if (!object(edge) || !string(edge.id) || !string(edge.caller) || !nodes.has(edge.caller)
      || !string(edge.callee) || !nodes.has(edge.callee) || edges.has(edge.id)
      || (edge.kind !== 'call' && edge.kind !== 'construct')) continue;
    const sites = array(edge.sites).flatMap(site => object(site) && range(site.at) && range(site.target)
      ? [{ at: site.at, target: site.target, signature: range(site.signature) ? site.signature : undefined }] : []);
    if (!sites.length || sites.length !== array(edge.sites).length) incomplete = true;
    edges.set(edge.id, { id: edge.id, caller: edge.caller, callee: edge.callee, kind: 'call',
      invocation: edge.invocation === 'construct' || edge.kind === 'construct' ? 'construct' : 'call',
      resolution: readResolution(edge.resolution), evidence: Array.isArray(edge.evidence) ? edge.evidence.filter(range) : sites.map(site => site.at), sites });
  }
  const unresolved = array(value.unresolved).flatMap<FunctionGraph['unresolved'][number]>(item => object(item) && range(item.at) && string(item.reason)
    && (item.status === 'ambiguous' || item.status === 'unresolved')
    ? [{ at: item.at, kind: 'call', resolution: 'unresolved', evidence: [item.at],
      reason: item.reason, status: item.status, caller: string(item.caller) ? item.caller : undefined,
      candidates: array(item.candidates).filter(string) }] : []);
  const diagnostics = array(value.diagnostics).flatMap(item => object(item) && number(item.code) && string(item.reason)
    ? [{ code: item.code, reason: item.reason, at: range(item.at) ? item.at : undefined }] : []);
  const moduleCalls = array(value.moduleCalls).flatMap<FunctionGraph['moduleCalls'][number]>(item => object(item) && range(item.at) && range(item.target)
    && string(item.callee) && nodes.has(item.callee) && (item.kind === 'call' || item.kind === 'construct')
    ? [{ at: item.at, target: item.target, signature: range(item.signature) ? item.signature : undefined,
      callee: item.callee, kind: item.kind, resolution: readResolution(item.resolution) }] : []);
  incomplete ||= nodes.size !== value.nodes.length || edges.size !== value.edges.length
    || unresolved.length !== array(value.unresolved).length || diagnostics.length !== array(value.diagnostics).length
    || moduleCalls.length !== array(value.moduleCalls).length;
  return {
    nodes: [...nodes.values()], edges: [...edges.values()], unresolved, diagnostics, moduleCalls,
    coverage: value.coverage === 'unavailable' ? 'unavailable'
      : value.coverage === 'partial' || incomplete || unresolved.length || diagnostics.length ? 'partial' : 'complete',
  };
}

export function readGraph(value: unknown): GraphData {
  if (!object(value) || !Array.isArray(value.nodes) || !Array.isArray(value.edges)) {
    throw new Error('The server returned an invalid dependency graph.');
  }
  const nodes = new Map<string, GraphData['nodes'][number]>();
  for (const node of value.nodes) {
    if (!object(node) || !string(node.id)) throw new Error('The server returned an invalid file node.');
    nodes.set(node.id, {
      id: node.id, path: node.kind === 'package' && string(node.path) ? node.path : node.id,
      kind: node.kind === 'package' ? node.kind : undefined, name: string(node.name) ? node.name : undefined,
      language: isLanguage(node.language) ? node.language : undefined
    });
  }
  const edges = value.edges.flatMap<GraphData['edges'][number]>(edge => object(edge) && string(edge.from) && nodes.has(edge.from)
    && string(edge.to) && nodes.has(edge.to) ? [{
      from: edge.from, to: edge.to,
      kind: edge.kind === 'include' ? 'include' : edge.kind === 'package' || nodes.get(edge.to)?.kind === 'package' ? 'package' : 'import',
      evidenceKind: edge.evidenceKind === 'reference' || edge.kind === 'reference' ? 'reference' : undefined,
      resolution: readResolution(edge.resolution),
      evidence: array(edge.evidence).filter(range),
      configurations: array(edge.configurations).filter(string),
      additionalEvidence: object(edge.additionalEvidence) ? {
        import: array(edge.additionalEvidence.import).filter(range),
        include: array(edge.additionalEvidence.include).filter(range),
        reference: array(edge.additionalEvidence.reference).filter(range)
      } : undefined
    }] : []);
  const cycles = array(object(value.analysis) ? value.analysis.cycles : undefined)
    .filter((cycle): cycle is string[] => Array.isArray(cycle) && cycle.length > 0
      && cycle.every(id => string(id) && nodes.has(id)));
  const dependencyIssues = array(value.dependencyIssues).flatMap<NonNullable<GraphData['dependencyIssues']>[number]>(item =>
    object(item) && range(item.at) && nodes.has(item.at.file) && string(item.reason) && (item.kind === 'import' || item.kind === 'include')
      ? [{ at: item.at, reason: item.reason, kind: item.kind, resolution: 'unresolved', evidence: [item.at],
        specifier: string(item.specifier) ? item.specifier : undefined }] : []);
  const externalImports = array(value.externalImports).flatMap<NonNullable<GraphData['externalImports']>[number]>(item =>
    object(item) && range(item.at) && nodes.has(item.at.file) && string(item.specifier) && string(item.packageName)
      ? [{ at: item.at, specifier: item.specifier, packageName: item.packageName }] : []);
  const symbolUsage = array(value.symbolUsage).flatMap(item => object(item) && string(item.fromFile) && string(item.usedInFile)
    && string(item.importedSymbol) && string(item.usedInScope) && number(item.line) && item.line > 0
    ? [{ fromFile: item.fromFile, usedInFile: item.usedInFile, importedSymbol: item.importedSymbol,
      usedInScope: item.usedInScope, line: item.line, typeOnly: item.typeOnly === true,
      at: range(item.at) && item.at.file === item.usedInFile ? item.at : undefined,
      declaration: range(item.declaration) && nodes.has(item.declaration.file) ? item.declaration : undefined,
      note: string(item.note) ? item.note : undefined }] : []);
  const languageCoverage = array(value.languageCoverage).flatMap<LanguageCoverage>(item => object(item)
    && isLanguage(item.language) && string(item.root) && string(item.analyzer)
    && (item.status === 'complete' || item.status === 'partial' || item.status === 'failed' || item.status === 'unavailable')
    ? [{ language: item.language, root: item.root, analyzer: item.analyzer, status: item.status === 'unavailable' ? 'failed' : item.status,
      filesDiscovered: number(item.filesDiscovered) ? item.filesDiscovered : 0,
      filesAnalyzed: number(item.filesAnalyzed) ? item.filesAnalyzed : 0,
      ...(number(item.filesVerified) && { filesVerified: item.filesVerified }),
      ...(number(item.filesExcluded) && { filesExcluded: item.filesExcluded }),
      ...(number(item.filesSkipped) && { filesSkipped: item.filesSkipped }),
      ...(number(item.edgeCount) && { edgeCount: item.edgeCount }),
      structural: readTier(item.structural),
      semantic: readTier(item.semantic),
      ...(object(item.callSites) && number(item.callSites.resolved) && number(item.callSites.total) &&
        item.callSites.resolved <= item.callSites.total && { callSites: { resolved: item.callSites.resolved, total: item.callSites.total } }),
      ...(number(item.filesWithPartialTypes) && { filesWithPartialTypes: item.filesWithPartialTypes }),
      skippedGroups: array(item.skippedGroups).flatMap(group => {
        if (!object(group) || !number(group.count) || !group.count) return [];
        const reason = skipReasons.find(reason => reason === group.reason);
        return reason ? [{ reason, count: group.count, examples: array(group.examples).filter(string).slice(0, 5) }] : [];
      }), diagnostics: array(item.diagnostics).filter(string),
      ...(string(item.failureCode) && { failureCode: item.failureCode }) }] : []);
  const rawSource = value.source;
  const entryPoints = object(value.entryPoints) ? {
    files: [...new Set(array(value.entryPoints.files).filter((file): file is string =>
      string(file) && nodes.has(file) && nodes.get(file)?.kind !== 'package'))],
    unavailable: [...new Set(array(value.entryPoints.unavailable).filter(isLanguage))],
  } : undefined;
  const source: GraphData['source'] = object(rawSource) && rawSource.kind === 'github'
    && typeof rawSource.url === 'string' && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(rawSource.url)
    && typeof rawSource.commit === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(rawSource.commit)
    ? { kind: 'github', url: rawSource.url, commit: rawSource.commit }
    : object(rawSource) && rawSource.kind === 'upload' ? { kind: 'upload' } : undefined;
  const sourceExcerpts = object(value.sourceExcerpts)
    ? Object.fromEntries(Object.entries(value.sourceExcerpts).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
    : undefined;
  const exclusions = array(value.exclusions).flatMap<AnalysisExclusion>(item => {
    if (!object(item) || !number(item.count) || !item.count) return [];
    const kind = exclusionKinds.find(kind => kind === item.kind);
    return kind ? [{ kind, count: item.count, examples: array(item.examples).filter(string).slice(0, 5) }] : [];
  });
  return { nodes: [...nodes.values()], edges, analysis: { cycles }, symbolUsage, dependencyIssues, externalImports,
    functionGraph: readFunctionGraph(value.functionGraph), languageCoverage, entryPoints, source, sourceExcerpts, exclusions };
}

export async function analyze(response: Promise<Response>, onStage?: (stage: AnalysisStage) => void): Promise<GraphData> {
  const res = await response;
  if (res.ok && res.body && res.headers.get('content-type')?.split(';')[0] === analysisStream) {
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    const pieces: string[] = [];
    let result: unknown;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        const lines = value.split('\n');
        for (const line of lines.slice(0, -1)) {
          pieces.push(line);
          const event: unknown = JSON.parse(pieces.join(''));
          pieces.length = 0;
          if (!object(event)) throw new Error('The analysis stream returned an invalid event.');
          if (string(event.error)) throw new Error(event.error);
          if (Object.hasOwn(event, 'result')) result = event.result;
          const stage = analysisStages.find(stage => stage === event.stage);
          if (stage) onStage?.(stage);
        }
        if (lines.at(-1)) pieces.push(lines.at(-1)!);
      }
      if (result === undefined || pieces.length) throw new Error('The analysis stream ended without a complete result.');
      return readGraph(expandCompactGraph(result));
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }
  const data: unknown = await res.json().catch(() => undefined);
  if (!res.ok) {
    throw new Error(object(data) && string(data.error) ? data.error : 'Analysis failed (HTTP ' + res.status + ').');
  }
  return readGraph(expandCompactGraph(data));
}
