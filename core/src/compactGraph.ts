const rangeTag = '~!';
const reference = /^~[0-9a-z]+$/;
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const rows = (value: unknown) => Array.isArray(value) ? value.filter(record) : [];
const fields = ['file', 'startLine', 'startColumn', 'endLine', 'endColumn'] as const;

function derivedEvidence(graph: Record<string, unknown>, visit: (row: Record<string, unknown>, expected: unknown[]) => void) {
  const functions = graph.functionGraph;
  for (const row of rows(graph.dependencyIssues)) visit(row, [row.at]);
  if (record(functions)) {
    for (const row of rows(functions.unresolved)) visit(row, [row.at]);
    for (const row of rows(functions.edges)) visit(row, rows(row.sites).map(site => site.at));
  }
}

export function compactGraphJson(graph: Record<string, unknown>): string {
  const derived = new WeakSet<object>();
  derivedEvidence(graph, (row, expected) => {
    if (Array.isArray(row.evidence) && row.evidence.length === expected.length &&
      row.evidence.every((range, i) => record(range) && Object.keys(range).length === fields.length &&
        record(expected[i]) && fields.every(field => range[field] === (expected[i] as Record<string, unknown>)[field]))) derived.add(row);
  });
  const hits = new Map<string, number>();
  function count(value: unknown) {
    if (typeof value === 'string' && value.length > 8) hits.set(value, (hits.get(value) ?? 0) + 1);
    else if (Array.isArray(value)) value.forEach(count);
    else if (record(value)) for (const [key, item] of Object.entries(value)) {
      if (key !== 'evidence' || !derived.has(value)) count(item);
    }
  }
  count(graph);
  const strings = [...hits].filter(([value, n]) => (value.length - 6) * (n - 1) > 12).sort((a, b) => b[1] - a[1]).map(([value]) => value);
  const indexes = new Map(strings.map((value, index) => [value, '~' + index.toString(36)]));
  const rangeTuples = new WeakSet<object>();
  const data = JSON.stringify(graph, function (key, value: unknown) {
    if (key === 'evidence' && derived.has(this)) return undefined;
    if (key === '0' && rangeTuples.has(this)) return value;
    if (typeof value === 'string') return indexes.get(value) ?? (value.startsWith('~') ? '~' + value : value);
    if (record(value) && Object.keys(value).length === fields.length && fields.every(field => Object.hasOwn(value, field))) {
      const tuple = [rangeTag, ...fields.map(field => value[field])];
      rangeTuples.add(tuple);
      return tuple;
    }
    return value;
  });
  return `{"encoding":1,"strings":${JSON.stringify(strings)},"data":${data}}`;
}

export function expandCompactGraph(value: unknown): unknown {
  if (!record(value) || !Object.hasOwn(value, 'encoding')) return value;
  const { encoding, strings, data } = value;
  const invalid = () => new Error('Invalid compact graph.');
  if (encoding !== 1 || !Array.isArray(strings) || strings.length > 250_000 ||
    strings.some(item => typeof item !== 'string') || !record(data)) throw invalid();
  const table = strings as string[];

  let budget = 128 * 1024 * 1024;
  function expand(item: unknown, depth: number): unknown {
    if (depth > 24 || (budget -= 8) < 0) throw invalid();
    if (typeof item === 'string') {
      if (!item.startsWith('~')) return item;
      if (item.startsWith('~~')) return item.slice(1);
      if (!reference.test(item) || item.length > 6) throw invalid();
      const text: string | undefined = table[parseInt(item.slice(1), 36)];
      if (text === undefined || (budget -= text.length) < 0) throw invalid();
      return text;
    }
    if (Array.isArray(item)) {
      if (item[0] === rangeTag) {
        const file = expand(item[1], depth + 1);
        if (item.length !== 6 || typeof file !== 'string' || !item.slice(2).every(Number.isSafeInteger) || (budget -= 40) < 0) throw invalid();
        const [, , startLine, startColumn, endLine, endColumn] = item;
        return { file, startLine, startColumn, endLine, endColumn };
      }
      for (let i = 0; i < item.length; i++) item[i] = expand(item[i], depth + 1);
    } else if (record(item)) {
      for (const key of Object.keys(item)) item[key] = expand(item[key], depth + 1);
    }
    return item;
  }
  expand(data, 0);
  derivedEvidence(data, (row, expected) => { if (!Object.hasOwn(row, 'evidence')) row.evidence = expected; });
  return data;
}
