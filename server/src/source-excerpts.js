const fs = require('node:fs/promises');
const path = require('node:path');
const { sourceRangeKey } = require('@cockpit/core');

const CHARACTERS_PER_EXCERPT = 480;
const EXCERPT_BUDGET_BYTES = 512 * 1024;

function* sourceRanges(graph) {
  for (const edge of graph.edges) {
    yield* edge.evidence ?? [];
    for (const ranges of Object.values(edge.additionalEvidence ?? {})) yield* ranges;
  }
  for (const edge of graph.functionGraph.edges) {
    for (const site of edge.sites) {
      yield site.at;
      yield site.target;
      if (site.signature) yield site.signature;
    }
  }
  for (const site of graph.functionGraph.moduleCalls) {
    yield site.at;
    yield site.target;
    if (site.signature) yield site.signature;
  }
  for (const call of graph.functionGraph.unresolved) yield call.at;
  for (const node of graph.functionGraph.nodes) yield node.declaration;
  for (const issue of graph.dependencyIssues ?? []) yield issue.at;
  for (const imported of graph.externalImports ?? []) yield imported.at;
  for (const usage of graph.symbolUsage) {
    if (usage.at) yield usage.at;
    if (usage.declaration) yield usage.declaration;
  }
}

function excerpt(lines, { startLine, startColumn, endLine, endColumn }) {
  let text = '';
  const lastLine = endColumn === 0 && startLine < endLine ? endLine - 1 : endLine;
  for (let index = startLine; index <= lastLine; index++) {
    const line = lines[index];
    if (line === undefined) return '';
    const start = index === startLine ? startColumn : 0;
    const end = index === endLine ? endColumn : line.length;
    const remaining = CHARACTERS_PER_EXCERPT - text.length;
    text += line.slice(start, Math.min(end, start + remaining));
    if (end - start > remaining || (text.length === CHARACTERS_PER_EXCERPT && index < lastLine)) return `${text}…`;
    if (index < lastLine) text += '\n';
  }
  return text;
}

async function retainSourceExcerpts(workspace, graph, signal) {
  const files = new Map();
  for (const range of sourceRanges(graph)) {
    if (!files.has(range.file)) files.set(range.file, new Map());
    files.get(range.file).set(sourceRangeKey(range), range);
  }

  const excerpts = Object.create(null);
  let remaining = EXCERPT_BUDGET_BYTES - 2;
  for (const [file, ranges] of files) {
    const absolute = path.resolve(workspace, file);
    if (!absolute.startsWith(workspace + path.sep)) continue;
    const source = await fs.readFile(absolute, { encoding: 'utf8', signal }).catch(error => {
      if (signal.aborted || error.code !== 'ENOENT') throw error;
      return '';
    });
    const jsFile = /\.(?:[mc]?[jt]s|[jt]sx)$/i.test(file);
    const lines = jsFile ? source.replace(/^\uFEFF/, '').split(/\r\n|[\r\n\u2028\u2029]/) : source.split(/\r\n|[\r\n]/);
    for (const [key, range] of ranges) {
      const text = excerpt(lines, range);
      if (!text) continue;
      const bytes = Buffer.byteLength(JSON.stringify(key)) + Buffer.byteLength(JSON.stringify(text)) + 2;
      if (bytes > remaining) return excerpts;
      excerpts[key] = text;
      remaining -= bytes;
    }
  }
  return excerpts;
}

module.exports = { retainSourceExcerpts };
