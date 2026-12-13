import type { Language, LanguageCoverage } from './types';

export const skipReasons = ['excluded', 'parse-error', 'no-compile-db', 'unresolved-symbols', 'analysis-budget',
  'analyzer-failed', 'unsupported'] as const;
export type SkipReason = typeof skipReasons[number];

export function languageCoverage(language: Language, analyzer: string, discovered: string[], verified: ReadonlySet<string>,
  skipped: ReadonlyMap<string, SkipReason>, diagnostics: string[], failed = false): LanguageCoverage {
  const pathsByReason = new Map<SkipReason, string[]>();
  let filesVerified = 0;
  for (const file of discovered.sort()) {
    const reason = skipped.get(file) ?? (failed ? 'analyzer-failed' : verified.has(file) ? undefined : 'unsupported');
    if (!reason) {
      filesVerified++;
      continue;
    }
    const paths = pathsByReason.get(reason) ?? [];
    paths.push(file);
    pathsByReason.set(reason, paths);
  }
  const skippedGroups = skipReasons.flatMap(reason => {
    const paths = pathsByReason.get(reason);
    return paths ? [{ reason, count: paths.length, examples: paths.slice(0, 5) }] : [];
  });
  const filesExcluded = pathsByReason.get('excluded')?.length ?? 0;
  const eligible = discovered.length - filesExcluded;
  const filesSkipped = eligible - filesVerified;
  return {
    language, root: '.', analyzer, diagnostics,
    status: failed || !filesVerified ? 'failed' : filesVerified / eligible < 0.95 || filesSkipped ? 'partial' : 'complete',
    filesDiscovered: discovered.length, filesAnalyzed: filesVerified, filesVerified, filesExcluded, filesSkipped, skippedGroups,
  };
}
