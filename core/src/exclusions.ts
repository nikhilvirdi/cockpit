export const exclusionKinds = ['directory', 'unsupported', 'symlink', 'unreadable', 'binary'] as const;
export type ExclusionKind = typeof exclusionKinds[number];

export interface AnalysisExclusion {
  kind: ExclusionKind;
  count: number;
  examples: string[];
}

const exampleLimit = 5;

export function exclusionReport() {
  const entries = new Map<ExclusionKind, AnalysisExclusion>();
  function merge(groups: readonly AnalysisExclusion[]) {
    for (const { kind, count, examples } of groups) {
      const group = entries.get(kind) ?? { kind, count: 0, examples: [] };
      group.count += count;
      for (const example of examples) {
        if (group.examples.length === exampleLimit) break;
        if (!group.examples.includes(example)) group.examples.push(example);
      }
      entries.set(kind, group);
    }
  }
  return {
    add(kind: ExclusionKind, path: string) {
      merge([{ kind, count: 1, examples: [path.length > 256 ? `${path.slice(0, 255)}…` : path] }]);
    },
    merge,
    groups: () => exclusionKinds.flatMap(kind => entries.get(kind) ?? []),
  };
}
