export { buildDependencyGraph } from './engine';
export { analyzeDependencyGraph, detectCycles } from './analysis';
export { analyzeWorkspace } from './workspace';
export { compactGraphJson } from './compactGraph';
export { analysisStream } from './analysisProgress';
export { findDependencyPaths } from './dependencyPaths';
export { findDependencyImpact } from './dependencyImpact';
export type { ImpactDepth } from './dependencyImpact';
export { nativeProtocolVersion, nativeResultByteLimit, nativeTools, NativeAnalysisError, readNativeResult } from './native';
export type { NativeLanguage, NativeProvider, NativeOutput } from './native';
export { traceSymbolUsages, getEnclosingScopeName, isTypeOnlyReference } from './symbolUsage';
export { resolveImportTarget, tryCandidatePath } from './resolver';
export { loadTsConfig, loadTsConfigForFile, TsConfigInfo } from './tsconfig';
export { walkDirectory, isSourceFile, toPosixPath } from './scanner';
export { EXCLUDED_DIRECTORIES, isAnalysisInput } from './sourceKinds';
export { sourceRangeKey } from './types';
export { exclusionReport } from './exclusions';
export {
  DependencyGraph,
  GraphEdge,
  EdgeKind,
  EdgeResolution,
  GraphNode,
  GraphEngineOptions,
  AnalyzedGraph,
  AnalysisResult,
  AnalysisOptions,
  SymbolUsageItem,
  SourceRange,
  CallableNode,
  CallEvidence,
  FunctionCallEdge,
  UnresolvedCall,
  FunctionGraph,
  Language,
  LanguageCoverage
} from './types';
