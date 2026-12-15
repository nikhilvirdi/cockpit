import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { languageCoverage, skipReasons, type SkipReason } from './coverage';
import type { CallableNode, DependencyIssue, DependencyKind, ExternalImport, FunctionGraph, GraphEdge, GraphNode, IndexedLanguage, LanguageCoverage, SourceRange, TierResult } from './types';

export type NativeLanguage = Exclude<IndexedLanguage, 'cpp'>;
export type NativeOutput = { bytes: Uint8Array; sourceHashes: ReadonlyMap<string, string>; interruption?: TierResult['stopReason'] };
export type NativeProvider = (root: string, language: NativeLanguage, signal?: AbortSignal) => Promise<NativeOutput | undefined>;
export const nativeProtocolVersion = 1;
export const nativeTools: Record<NativeLanguage, string> = {
  python: 'jedi 0.19.2', go: 'go/packages v0.52.0', java: 'javaparser 3.27.1', c: 'clang 19.1.7'
};

/** An analyzer failure with an operator-facing message safe to include in coverage. */
export class NativeAnalysisError extends Error {
  constructor(readonly code: string, message: string, options?: ErrorOptions) { super(message, options); }
}

export interface NativeGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
  dependencyIssues: DependencyIssue[];
  externalImports: ExternalImport[];
  functions: FunctionGraph;
  coverage: LanguageCoverage[];
  entryPoints?: string[];
}

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const tuple = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const fileKinds = new Set<DependencyKind>(['import', 'include', 'reference']);
const callableKinds = new Set<CallableNode['kind']>(['function', 'method', 'static-method', 'constructor']);

function rows(value: unknown): unknown[] {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > 200_000) throw new NativeAnalysisError('analyzer_output_invalid',
    'The isolated analyzer returned invalid or oversized result tables.');
  return value;
}

export function emptyNative(files: GraphNode[], language: NativeLanguage, message?: string, failureCode?: string): NativeGraph {
  const languages = new Set(files.map(node => node.language ?? language));
  if (!languages.size) languages.add(language);
  return { nodes: files, edges: [], dependencyIssues: [], externalImports: [], functions: { nodes: [], edges: [], moduleCalls: [], unresolved: [], diagnostics: [],
    coverage: 'unavailable' }, coverage: [...languages].sort().map(name => {
    const discovered = files.filter(node => (node.language ?? language) === name).map(node => node.id);
    const tier = tierResult(0, discovered.length, failureCode === 'analyzer_timeout' ? 'deadline' : 'error');
    return { ...languageCoverage(name, nativeTools[language], discovered, new Set(), new Map(), message ? [message] : [], true),
      structural: tier, semantic: tier, ...(failureCode && { failureCode }) };
  }) };
}

export const nativeResultByteLimit = 12 * 1024 * 1024;
const streamedTables = ['fileSkips', 'dependencies', 'dependencyIssues', 'externalImports', 'callables', 'calls', 'diagnostics', 'entryPoints'] as const;
const invalidStream = () => new NativeAnalysisError('analyzer_output_invalid', 'The isolated analyzer returned invalid checkpoints.');

function tierResult(filesDone: number, filesEligible: number, stopReason?: TierResult['stopReason']): TierResult {
  return { status: (filesDone === filesEligible && !stopReason) ? 'complete' : filesDone ? 'partial' : 'failed',
    filesDone, filesEligible, ...(stopReason && { stopReason }) };
}

export function readNativeResult(bytes: Uint8Array, language: NativeLanguage, interruption?: TierResult['stopReason']) {
  if (bytes.byteLength > nativeResultByteLimit) throw new NativeAnalysisError('analyzer_output_invalid',
    'The isolated analyzer result exceeds the byte limit.');
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let raw: unknown;
  let semanticDone: unknown[] | undefined;
  let stopReason = interruption;
  let malformed = 0;
  const prefix = '{"frame":"structural"';
  if (String.fromCharCode(...bytes.subarray(0, prefix.length)) === prefix) {
    const newline = bytes.indexOf(10);
    if (newline < 0) throw invalidStream();
    let header: unknown;
    try {
      header = JSON.parse(decoder.decode(bytes.subarray(0, newline)));
    } catch {
      throw invalidStream();
    }
    if (!isObject(header) || header.frame !== 'structural') throw invalidStream();
    raw = header;
    semanticDone = [];
    const tables = streamedTables.map(key => rows(header[key]));
    let ended = false;
    for (let offset = newline + 1; offset < bytes.length;) {
      const end = bytes.indexOf(10, offset);
      if (end < 0) {
        malformed++;
        break;
      }
      const line = bytes.subarray(offset, end);
      offset = end + 1;
      if (!line.length) continue;
      try {
        const item: unknown = JSON.parse(decoder.decode(line));
        if (!isObject(item) || ended) throw invalidStream();
        if (item.frame === 'end') {
          if (item.stopReason != null && item.stopReason !== 'deadline' && item.stopReason !== 'memory' && item.stopReason !== 'error') throw invalidStream();
          ended = true;
          stopReason ??= item.stopReason as TierResult['stopReason'];
        } else if (item.frame === 'semantic' && typeof item.done === 'string' && semanticDone.length < 200_000) {
          const additions = streamedTables.map(key => rows(item[key]));
          if (additions.some((values, index) => tables[index].length + values.length > 200_000)) throw invalidStream();
          semanticDone.push(item.done);
          additions.forEach((values, index) => { for (const value of values) tables[index].push(value); });
        } else throw invalidStream();
      } catch {
        malformed++;
      }
    }
    streamedTables.forEach((key, index) => { header[key] = tables[index]; });
    if (!ended) stopReason ??= 'error';
    if (malformed) stopReason ??= 'error';
  } else {
    if (interruption) throw invalidStream();
    try { raw = JSON.parse(decoder.decode(bytes)); }
    catch { throw new NativeAnalysisError('analyzer_output_invalid', 'The isolated analyzer returned invalid JSON.'); }
  }
  if (!isObject(raw) || typeof raw.version !== 'number' || typeof raw.tool !== 'string' || !Object.hasOwn(raw, 'files')) {
    throw new NativeAnalysisError('analyzer_output_invalid', 'The isolated analyzer returned an invalid result envelope.');
  }
  if (raw.version !== nativeProtocolVersion || raw.tool !== nativeTools[language]) {
    throw new NativeAnalysisError('analyzer_version_mismatch',
      'The analyzer protocol or tool version is incompatible. Rebuild or provision an image for this Cockpit version.');
  }
  if (raw.stopReason === 'deadline' || raw.stopReason === 'memory' || raw.stopReason === 'error') stopReason ??= raw.stopReason;
  return { files: rows(raw.files), fileSkips: rows(raw.fileSkips), packages: rows(raw.packages), callables: rows(raw.callables),
    dependencies: rows(raw.dependencies), dependencyIssues: rows(raw.dependencyIssues), externalImports: rows(raw.externalImports),
    calls: rows(raw.calls), diagnostics: rows(raw.diagnostics), semanticDone: semanticDone && rows(semanticDone), stopReason, malformed,
    partialTypeFiles: Object.hasOwn(raw, 'partialTypeFiles') ? rows(raw.partialTypeFiles) : undefined,
    callSites: isObject(raw.callSites) && typeof raw.callSites.resolved === 'number' && typeof raw.callSites.total === 'number' &&
      Number.isSafeInteger(raw.callSites.resolved) && Number.isSafeInteger(raw.callSites.total) &&
      raw.callSites.resolved >= 0 && raw.callSites.resolved <= raw.callSites.total
      ? { resolved: raw.callSites.resolved, total: raw.callSites.total } : undefined,
    entryPoints: Object.hasOwn(raw, 'entryPoints') ? rows(raw.entryPoints) : undefined };
}

export function normalizeNative(root: string, language: NativeLanguage, files: GraphNode[], output: NativeOutput): NativeGraph {
  const input = readNativeResult(output.bytes, language, output.interruption);
  const result = emptyNative(files, language);
  const nodes = new Map(files.map(node => [node.id, node]));
  const relationshipModes = new Set<LanguageCoverage['language'] | undefined>();
  const source = new Map<string, string[] | undefined>();
  let rejected = false;
  function lines(file: unknown) {
    if (typeof file !== 'string' || !nodes.has(file) || !output.sourceHashes.has(file)) return;
    if (!source.has(file)) {
      try {
        const target = path.join(root, file);
        const stat = fs.lstatSync(target);
        if (!stat.isFile() || stat.size > 50 * 1024 * 1024) throw new Error();
        const bytes = fs.readFileSync(target);
        if (output.sourceHashes.get(file) === createHash('sha256').update(bytes).digest('hex')) {
          source.set(file, new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes).split(/\r\n|\n|\r/));
        }
      } catch {
        // A deleted or invalid source document cannot support graph evidence.
      }
      if (!source.has(file)) source.set(file, undefined);
    }
    return source.get(file);
  }
  const verified = new Set<string>();
  for (const row of input.files) {
    const [file, mode] = tuple(row);
    if (typeof file !== 'string' || !lines(file) || !(mode === language || language === 'c' && mode === 'cpp')) {
      rejected = true;
      continue;
    }
    verified.add(file);
    nodes.set(file, { ...nodes.get(file)!, language: mode === 'cpp' ? 'cpp' : language });
  }
  function range(value: unknown): SourceRange | undefined {
    if (!Array.isArray(value) || value.length !== 5) return;
    const [file, startLine, start, endLine, end] = value;
    if (typeof file !== 'string' || !lines(file)) return;
    const coordinate = (value: unknown): value is number =>
      typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
    if (!coordinate(startLine) || !coordinate(start) || !coordinate(endLine) || !coordinate(end)) return;
    const text = lines(file)!;
    if (endLine >= text.length || startLine > endLine) return;
    function column(row: string, position: number): number | undefined {
      if (language === 'java') {
        if (position <= row.length && !/[\uDC00-\uDFFF]/.test(row[position] ?? '')) return position;
      } else {
        // eslint-disable-next-line no-control-regex -- ASCII uses one code unit per code point.
        if (/^[\x00-\x7f]*$/.test(row)) return position <= row.length ? position : undefined;
        let codeUnits = 0, points = 0;
        for (const point of row) {
          if (points === position) break;
          points++;
          codeUnits += point.length;
        }
        if (points === position) return codeUnits;
      }
    }
    const startColumn = column(text[startLine], start), endColumn = column(text[endLine], end);
    if (startColumn === undefined || endColumn === undefined || startLine === endLine && endColumn <= startColumn) return;
    return { file, startLine, startColumn, endLine, endColumn };
  }
  const declarationKey = (at: SourceRange) => JSON.stringify([at.file, at.startLine, at.startColumn, at.endLine, at.endColumn]);
  const declarations = new Map<string, CallableNode>();
  const packages = new Map<string, string>();
  for (const row of input.packages) {
    const [key, name, sources] = tuple(row);
    if (language === 'go' && typeof key === 'string' && key.length <= 1024 && typeof name === 'string' &&
      /^[\w][\w./~+-]*$/.test(name) && !name.split('/').some(part => !part || part === '.' || part === '..') &&
      Array.isArray(sources) && sources.length && sources.every(file =>
        typeof file === 'string' && verified.has(file))) {
      packages.set(key, name);
    } else rejected = true;
  }
  for (const row of input.callables) {
    const [location, name, kind] = tuple(row);
    const at = range(location);
    const mode = at && nodes.get(at.file)?.language;
    if (!at || !verified.has(at.file) || !mode || typeof name !== 'string' || !name || name.length > 1024 ||
      !callableKinds.has(kind as CallableNode['kind'])) { rejected = true; continue; }
    const key = declarationKey(at);
    declarations.set(key, { id: JSON.stringify([mode, key, kind]), name: name.split(/[.:]+/).at(-1) || name,
      qualifiedName: name, kind: kind as CallableNode['kind'], language: mode, file: at.file, declaration: at });
  }
  const edges = new Map<string, GraphEdge>();
  const edgeSites = new Map<string, Set<string>>();
  for (const row of input.dependencies) {
    const [location, supplier, relation, configuration] = tuple(row);
    const at = range(location);
    const kind = relation === 'package' ? 'import' : relation as DependencyKind;
    if (!at || typeof supplier !== 'string' || !fileKinds.has(kind) || !verified.has(at.file) && kind !== 'include') {
      rejected = true;
      continue;
    }
    let target = supplier;
    if (relation === 'package') {
      const name = packages.get(supplier);
      if (!name) { rejected = true; continue; }
      target = 'package:go:' + supplier;
      nodes.set(target, { id: target, path: name, name, language: 'go', kind: 'package' });
    } else if (!lines(supplier)) { rejected = true; continue; }
    if (target === at.file) continue;
    relationshipModes.add(nodes.get(at.file)?.language);
    const key = JSON.stringify([at.file, target]);
    const resolution = language === 'python' || language === 'java' && kind === 'reference' ? 'heuristic' : 'resolved';
    let edge = edges.get(key);
    if (!edge) {
      edge = { from: at.file, to: target, kind: relation === 'package' ? 'package' : kind === 'reference' ? 'import' : kind,
        ...(kind === 'reference' && { evidenceKind: kind }), resolution, evidence: [] };
      edges.set(key, edge);
    }
    for (const context of (Array.isArray(configuration) ? configuration.slice(0, 16) : [configuration])) {
      if (typeof context === 'string' && output.sourceHashes.has(context) &&
        !edge.configurations?.includes(context)) (edge.configurations ??= []).push(context);
    }
    const unique = JSON.stringify([kind, declarationKey(at)]);
    const sites = edgeSites.get(key) ?? new Set<string>();
    if (sites.has(unique)) continue;
    sites.add(unique);
    edgeSites.set(key, sites);
    if (resolution === 'resolved') edge.resolution = resolution;
    if ((edge.evidenceKind ?? (edge.kind === 'package' ? 'import' : edge.kind)) === kind) edge.evidence.push(at);
    else ((edge.additionalEvidence ??= {})[kind] ??= []).push(at);
  }
  const callEdges = new Map<string, FunctionGraph['edges'][number]>();
  const importsSeen = new Set<string>();
  for (const row of input.externalImports) {
    const [location, specifier, packageName] = tuple(row);
    const at = range(location);
    if (!at || !verified.has(at.file) || typeof specifier !== 'string' || !specifier || specifier.length > 1024 ||
      typeof packageName !== 'string' || !packageName || packageName.length > 1024) { rejected = true; continue; }
    const key = JSON.stringify([declarationKey(at), specifier, packageName]);
    if (importsSeen.has(key)) continue;
    importsSeen.add(key);
    result.externalImports.push({ at, specifier, packageName });
  }
  const issueSites = new Set<string>();
  for (const row of input.dependencyIssues) {
    const [location, specifier, kind, reason] = tuple(row);
    const at = range(location);
    if (!at || !verified.has(at.file) || kind !== 'import' && kind !== 'include' ||
      typeof specifier !== 'string' || !specifier || specifier.length > 1024 || typeof reason !== 'string' || !reason) {
      rejected = true;
      continue;
    }
    const key = JSON.stringify([declarationKey(at), kind, specifier]);
    if (issueSites.has(key)) continue;
    issueSites.add(key);
    result.dependencyIssues.push({ at, kind, resolution: 'unresolved', evidence: [at], specifier, reason: cleanDiagnostic(reason) });
  }
  const seenSites = new Set<string>();
  for (const row of input.calls) {
    const [location, enclosing, destination, kind, reason, candidate, selected, classification] = tuple(row);
    const at = range(location);
    const lookup = (value: unknown) => {
      const location = range(value);
      return location && declarations.get(declarationKey(location));
    };
    const caller = lookup(enclosing), target = lookup(destination), possible = lookup(candidate);
    const after = (line: number, column: number, otherLine: number, otherColumn: number) =>
      line > otherLine || line === otherLine && column > otherColumn;
    if (!at || !verified.has(at.file) || kind !== 'call' && kind !== 'construct' ||
      enclosing != null && (!caller || caller.file !== at.file) || destination != null && (!target || reason != null)) {
      rejected = true;
      continue;
    }
    if (caller && (after(caller.declaration.startLine, caller.declaration.startColumn, at.startLine, at.startColumn)
      || after(at.endLine, at.endColumn, caller.declaration.endLine, caller.declaration.endColumn))) {
      rejected = true;
      continue;
    }
    const key = JSON.stringify([caller?.id, target?.id, kind]);
    const signature = target && range(selected);
    const siteKey = JSON.stringify([key, declarationKey(at), possible?.id, signature && declarationKey(signature)]);
    if (seenSites.has(siteKey)) continue;
    seenSites.add(siteKey);
    if (target) {
      relationshipModes.add(nodes.get(at.file)?.language);
      const resolution = language === 'python' || language === 'java' ? 'heuristic' : 'resolved';
      const site = { at, target: target.declaration, ...(signature && { signature }) };
      if (!caller) result.functions.moduleCalls.push({ ...site, callee: target.id, kind, resolution });
      else {
        const edge: FunctionGraph['edges'][number] = callEdges.get(key) ?? { id: key, caller: caller.id, callee: target.id,
          kind: 'call', invocation: kind, resolution, evidence: [], sites: [] };
        edge.sites.push(site);
        callEdges.set(key, edge);
      }
    } else if (typeof reason === 'string') {
      result.functions.unresolved.push({ at, kind: 'call', resolution: 'unresolved', evidence: [at], caller: caller?.id,
        status: possible || classification === 'ambiguous' ? 'ambiguous' : 'unresolved',
        reason: cleanDiagnostic(reason), ...(possible && { candidates: [possible.id] }) });
    }
  }
  const compare = (a: SourceRange, b: SourceRange) => a.file.localeCompare(b.file) || a.startLine - b.startLine ||
    a.startColumn - b.startColumn || a.endLine - b.endLine || a.endColumn - b.endColumn;
  for (const edge of edges.values()) {
    edge.evidence?.sort(compare);
    edge.configurations?.sort();
    for (const sites of Object.values(edge.additionalEvidence ?? {})) sites.sort(compare);
  }
  for (const edge of callEdges.values()) {
    edge.sites.sort((a, b) => compare(a.at, b.at)
      || (a.signature && b.signature ? compare(a.signature, b.signature) : Number(!!a.signature) - Number(!!b.signature)));
    edge.evidence = edge.sites.map(site => site.at);
  }
  result.nodes = [...nodes.values()];
  if (input.entryPoints) result.entryPoints = [...new Set(input.entryPoints.filter((file): file is string =>
    typeof file === 'string' && verified.has(file)))].sort();
  result.edges = [...edges.values()];
  result.functions.nodes = [...declarations.values()];
  result.functions.edges = [...callEdges.values()];
  result.functions.moduleCalls.sort((a, b) => compare(a.at, b.at) || a.callee.localeCompare(b.callee));
  result.functions.unresolved.sort((a, b) => compare(a.at, b.at) || a.reason.localeCompare(b.reason));
  const diagnostics = new Set(input.diagnostics.filter((item): item is string => typeof item === 'string').slice(0, 100).map(cleanDiagnostic));
  if (input.malformed) diagnostics.add(`Ignored ${input.malformed} malformed or incomplete analyzer records.`);
  if (rejected) diagnostics.add('Some analyzer evidence did not match the verified workspace or result contract.');
  if (files.length > verified.size) diagnostics.add('Some discovered source files were outside the analyzer coverage.');
  const skipped = new Map<string, SkipReason>();
  for (const row of input.fileSkips) {
    const [file, reason] = tuple(row);
    if (typeof file === 'string' && lines(file) && skipReasons.includes(reason as SkipReason)) {
      const prior = skipped.get(file);
      if (!prior || prior === 'unsupported' && reason !== 'unsupported') skipped.set(file, reason as SkipReason);
    }
  }
  for (const { at } of result.dependencyIssues) {
    if (!skipped.has(at.file) || skipped.get(at.file) === 'unsupported') skipped.set(at.file, 'unresolved-symbols');
  }
  if (language === 'java' && diagnostics.has('Java symbol resolution reached its analysis budget.') &&
    ![...skipped.values()].includes('analysis-budget')) {
    // Older images list parsed units without identifying the units checked before their deadline.
    for (const file of verified) if (!skipped.has(file)) skipped.set(file, 'analysis-budget');
  }
  if (rejected) for (const file of verified) if (!skipped.has(file)) skipped.set(file, 'unsupported');
  const modes = new Set(result.nodes.map(node => node.language ?? language));
  const semanticDone = input.semanticDone && new Set(input.semanticDone.filter((file): file is string =>
    typeof file === 'string' && verified.has(file)));
  if (semanticDone) for (const file of verified) if (!semanticDone.has(file) && !skipped.has(file)) {
    skipped.set(file, input.stopReason === 'deadline' ? 'analysis-budget' : 'unsupported');
  }
  result.coverage = [...modes].sort().map(mode => {
    const files = result.nodes.filter(node => (node.language ?? language) === mode && node.kind !== 'package').map(node => node.id);
    const hasResults = files.some(file => verified.has(file) || skipped.has(file));
    const messages = [...diagnostics].sort();
    if (!hasResults) messages.push('The analyzer returned no verified source files or skip reasons for this language.');
    else if (!relationshipModes.has(mode)) messages.push('The analyzer completed without finding confirmed relationships in the verified files.');
    const coverage = languageCoverage(mode, nativeTools[language], files, verified, skipped, messages);
    const eligible = files.filter(file => skipped.get(file) !== 'excluded');
    const structural = tierResult(eligible.filter(file => verified.has(file) && skipped.get(file) !== 'parse-error').length,
      eligible.length);
    const stopReason = input.stopReason ?? (eligible.some(file => skipped.get(file) === 'analysis-budget') ? 'deadline' : undefined);
    const semantic = tierResult(semanticDone ? eligible.filter(file => semanticDone.has(file)).length : coverage.filesVerified ?? 0,
      eligible.length, stopReason);
    const filesWithPartialTypes = input.partialTypeFiles && new Set(input.partialTypeFiles.filter((file): file is string =>
      typeof file === 'string' && verified.has(file) && skipped.has(file) && skipped.get(file) !== 'excluded')).size;
    return { ...coverage, structural, semantic, ...(input.callSites && { callSites: input.callSites }),
      ...(filesWithPartialTypes !== undefined && { filesWithPartialTypes }),
      status: structural.status === 'failed' ? 'failed' : structural.status === 'complete' && semantic.status === 'complete' &&
        (!eligible.length || coverage.status === 'complete')
        ? 'complete' : 'partial' };
  });
  result.functions.coverage = !result.functions.nodes.length && result.coverage.every(item => item.status === 'failed') ? 'unavailable'
    : result.coverage.some(item => item.status === 'partial' || item.status === 'failed') || result.functions.unresolved.length
      ? 'partial' : 'complete';
  return result;
}

function cleanDiagnostic(message: string): string {
  // eslint-disable-next-line no-control-regex -- Remove control characters before displaying diagnostics.
  return message.slice(0, 300).replace(/[\x00-\x1f]/g, ' ')
    .replace(/(^|[\s("'=])(?:[a-z]:[\\/]|\/)[^\s]+/gi, '$1[path]');
}
