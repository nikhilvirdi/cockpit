import type { Language, LanguageCoverage } from './types';

export const skipReasons = ['excluded', 'parse-error', 'no-compile-db', 'unsupported'] as const;
export type SkipReason = typeof skipReasons[number];

export function languageCoverage(language: Language, analyzer: string, discovered: string[], analyzed: ReadonlySet<string>,
  skipped: ReadonlyMap<string, SkipReason>, diagnostics: string[], failed = false): LanguageCoverage {
  const pathsByReason = new Map<SkipReason, string[]>();
  let filesAnalyzed = 0;
  for (const file of discovered.sort()) {
    const reason = skipped.get(file) ?? (analyzed.has(file) ? undefined : 'unsupported');
    if (!reason) {
      filesAnalyzed++;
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
  return {
    language, root: '.', analyzer, diagnostics,
    status: failed ? 'failed' : skippedGroups.every(group => group.reason === 'excluded') ? 'complete' : 'partial',
    filesDiscovered: discovered.length, filesAnalyzed, skippedGroups,
  };
}
