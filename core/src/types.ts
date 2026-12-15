import type { AnalysisExclusion } from './exclusions';
import type { SkipReason } from './coverage';

export type Language = 'javascript' | 'typescript' | 'python' | 'go' | 'java' | 'c' | 'cpp';
export type IndexedLanguage = Exclude<Language, 'javascript' | 'typescript'>;

export interface GraphNode {
  id: string;
  path: string;
  kind?: 'package';
  name?: string;
  language?: Language;
}

export type DependencyKind = 'import' | 'include' | 'reference';
export type EdgeKind = 'import' | 'include' | 'package' | 'call';
export type EdgeResolution = 'resolved' | 'heuristic' | 'unresolved';

interface EdgeProvenance {
  kind: EdgeKind;
  resolution: EdgeResolution;
  evidence: SourceRange[];
}

export interface GraphEdge extends EdgeProvenance {
  from: string;
  to: string;
  kind: Exclude<EdgeKind, 'call'>;
  /** Java reference-only dependencies retain their source evidence category. */
  evidenceKind?: 'reference';
  /** Additional evidence categories for the same directed dependency. */
  additionalEvidence?: Partial<Record<DependencyKind, SourceRange[]>>;
  /** Repository-relative build configuration files that informed this dependency. */
  configurations?: string[];
}

export interface DependencyGraph {
  nodes: GraphNode[];
  fileDiagnostics?: FileDiagnostic[];
  edges: GraphEdge[];
  dependencyIssues?: DependencyIssue[];
  externalImports?: ExternalImport[];
}

export interface FileDiagnostic {
  file: string;
  stage: 'load' | 'dependencies' | 'semantic' | 'references';
  message: string;
}

export interface ExternalImport {
  at: SourceRange;
  specifier: string;
  packageName: string;
}

export interface DependencyIssue extends EdgeProvenance {
  at: SourceRange;
  kind: 'import' | 'include';
  resolution: 'unresolved';
  specifier?: string;
  reason: string;
}

export interface GraphEngineOptions {
  tsConfigPath?: string;
}

export interface AnalysisResult {
  /** Each entry contains all members of a cyclic strongly connected component. */
  cycles: string[][];
}

export interface SymbolUsageItem {
  importedSymbol: string;
  fromFile: string;
  usedInFile: string;
  usedInScope: string;
  line: number;
  typeOnly: boolean;
  note?: string;
  at?: SourceRange;
  declaration?: SourceRange;
}

/** Zero-based UTF-16 line/column pairs, with an exclusive end. */
export interface SourceRange {
  file: string;
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
}

export function sourceRangeKey(range: SourceRange): string {
  return JSON.stringify([range.file, range.startLine, range.startColumn, range.endLine, range.endColumn]);
}

export type AnalysisSource = { kind: 'github'; url: string; commit: string } | { kind: 'upload' };

export interface CallableNode {
  id: string;
  name: string;
  qualifiedName: string;
  kind: 'function' | 'arrow' | 'method' | 'static-method' | 'constructor' | 'getter' | 'setter';
  language: Language;
  file: string;
  declaration: SourceRange;
}

export interface CallEvidence {
  at: SourceRange;
  target: SourceRange;
  /** The selected overload, when it differs from the implementation. */
  signature?: SourceRange;
}

export type InvocationKind = 'call' | 'construct';

export interface FunctionCallEdge extends EdgeProvenance {
  id: string;
  caller: string;
  callee: string;
  kind: 'call';
  invocation: InvocationKind;
  sites: CallEvidence[];
}

export interface UnresolvedCall extends EdgeProvenance {
  at: SourceRange;
  kind: 'call';
  resolution: 'unresolved';
  caller?: string;
  status: 'unresolved' | 'ambiguous';
  reason: string;
  candidates?: string[];
}

export interface FunctionGraph {
  nodes: CallableNode[];
  edges: FunctionCallEdge[];
  moduleCalls: Array<CallEvidence & { callee: string; kind: InvocationKind; resolution: EdgeResolution }>;
  unresolved: UnresolvedCall[];
  coverage: 'complete' | 'partial' | 'unavailable';
  diagnostics: Array<{ code: number; reason: string; at?: SourceRange }>;
}

export interface AnalyzedGraph extends DependencyGraph {
  analysis: AnalysisResult;
  symbolUsage: SymbolUsageItem[];
  functionGraph: FunctionGraph;
  entryPoints?: { files: string[]; unavailable: Language[] };
  languageCoverage?: LanguageCoverage[];
  source?: AnalysisSource;
  sourceExcerpts?: Record<string, string>;
  exclusions?: AnalysisExclusion[];
}

export interface TierResult {
  status: 'complete' | 'partial' | 'failed';
  filesDone: number;
  filesEligible: number;
  stopReason?: 'deadline' | 'memory' | 'error';
}

export interface LanguageCoverage {
  language: Language;
  root: string;
  analyzer: string;
  status: 'complete' | 'partial' | 'failed';
  filesDiscovered: number;
  filesAnalyzed: number;
  /** Missing from snapshots created before verification was reported separately. */
  filesVerified?: number;
  filesExcluded?: number;
  filesSkipped?: number;
  edgeCount?: number;
  structural?: TierResult;
  semantic?: TierResult;
  callSites?: { resolved: number; total: number };
  filesWithPartialTypes?: number;
  skippedGroups: { reason: SkipReason; count: number; examples: string[] }[];
  diagnostics: string[];
  failureCode?: string;
}

export interface AnalysisOptions {
  rootDir?: string;
}

