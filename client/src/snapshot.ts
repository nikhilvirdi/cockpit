import { version } from '../../package.json';
import { compactGraphJson, expandCompactGraph } from '../../core/src/compactGraph';
import { readGraph } from './graphData';
import { githubRevision } from './githubEvidence';
import type { GraphData, View } from './types';

export const MAX_SNAPSHOT_BYTES = 32 * 1024 * 1024;
const EXCERPT_BYTES = 512 * 1024;
const MAX_ARRAY_LENGTH = 200_000;
const MAX_JSON_DEPTH = 24;
const MAX_JSON_VALUES = 6_000_000;
const reservedKeys = new Set(['__proto__', 'constructor', 'prototype']);
const schemaVersion = { major: 1, minor: 2 };
const utf8 = new TextEncoder();

export type SnapshotSource = { kind: 'github'; url: string; commit: string } | { kind: 'upload'; folder: string };
export interface SnapshotView {
  mode: View;
  focusedNode?: string;
  expandedFolders: string[];
}

export interface SnapshotMetadata {
  source: SnapshotSource;
  createdAt: string;
  credits?: SnapshotCredits;
}

export interface SnapshotCredits {
  attribution: string;
  license: string;
  notice: string;
}

export interface LoadedSnapshot extends SnapshotMetadata {
  graph: GraphData;
  viewState?: SnapshotView;
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

const integer = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
function hasControl(value: string): boolean {
  for (let i = 0; i < value.length; i++) if (value.charCodeAt(i) < 32) return true;
  return false;
}

const pathName = (value: unknown): value is string => typeof value === 'string' && value.length <= 4096
  && !hasControl(value) && !value.includes('\\') && !/^[a-z]:/i.test(value)
  && value.split('/').every(part => part && part !== '.' && part !== '..');
const folderName = (value: unknown): value is string => pathName(value) && !value.includes('/');

export class SnapshotValidationError extends Error {}

function invalid(detail: string): never {
  throw new SnapshotValidationError(`Invalid Cockpit snapshot. ${detail}`);
}

function checkJsonShape(value: unknown) {
  let remaining = MAX_JSON_VALUES;
  function visit(item: unknown, depth: number) {
    if (--remaining < 0) invalid('The graph exceeds the total value limit.');
    if (depth > MAX_JSON_DEPTH) invalid('The data is nested too deeply.');
    if (Array.isArray(item)) {
      if (item.length > MAX_ARRAY_LENGTH) invalid('An array exceeds the 200,000-entry limit.');
      for (const child of item) visit(child, depth + 1);
    } else if (record(item)) {
      for (const key of Object.keys(item)) {
        if (reservedKeys.has(key)) invalid(`The file contains the reserved object key ${key}.`);
        visit(item[key], depth + 1);
      }
    }
  }
  visit(value, 0);
}

function readSource(value: unknown): SnapshotSource {
  if (record(value)) {
    if (value.kind === 'upload' && folderName(value.folder)) return { kind: 'upload', folder: value.folder };
    if (value.kind === 'github') {
      const revision = githubRevision(value.url, value.commit);
      if (revision) return { kind: 'github', ...revision };
    }
  }
  return invalid('The source must name a GitHub revision or a local folder.');
}

function rangeCoordinates(parts: unknown[]): boolean {
  if (parts.length !== 5) return false;
  const [file, startLine, startColumn, endLine, endColumn] = parts;
  return pathName(file) && integer(startLine) && integer(startColumn) && integer(endLine) && integer(endColumn)
    && (endLine > startLine || endLine === startLine && endColumn >= startColumn);
}

// Live responses allow partial recovery. Snapshots must match the normalized graph without losing data.
function matchesGraph(value: unknown, normalized: unknown): boolean {
  if (Array.isArray(normalized)) return Array.isArray(value) && normalized.length === value.length
    && normalized.every((entry, i) => matchesGraph(value[i], entry));
  if (record(normalized)) {
    if (!record(value)) return false;
    if (Object.hasOwn(normalized, 'startLine')) {
      if (Object.keys(normalized).length !== 5 || !rangeCoordinates([normalized.file, normalized.startLine,
        normalized.startColumn, normalized.endLine, normalized.endColumn])) return false;
    }
    return Object.keys(value).every(key => Object.hasOwn(normalized, key) && matchesGraph(value[key], normalized[key]))
      && Object.keys(normalized).every(key => normalized[key] === undefined || Object.hasOwn(value, key));
  }
  return value === normalized;
}

function readSnapshotGraph(value: unknown): GraphData {
  if (!record(value) || Object.hasOwn(value, 'source')) return invalid('The graph is missing or malformed.');
  function checkIdentities(table: unknown, key: (row: Record<string, unknown>) => string | undefined, label: string) {
    if (!Array.isArray(table)) return;
    const seen = new Set<string>();
    for (const row of table) {
      const id = record(row) ? key(row) : undefined;
      if (id === undefined) continue;
      if (seen.has(id)) invalid(`The graph contains a duplicate ${label}.`);
      seen.add(id);
    }
  }
  const id = (row: Record<string, unknown>) => typeof row.id === 'string' ? row.id : undefined;
  checkIdentities(value.nodes, id, 'file node ID');
  checkIdentities(value.edges, row => typeof row.from === 'string' && typeof row.to === 'string'
    ? JSON.stringify([row.from, row.to, row.kind]) : undefined, 'file edge');
  if (record(value.functionGraph)) {
    checkIdentities(value.functionGraph.nodes, id, 'callable node ID');
    checkIdentities(value.functionGraph.edges, id, 'call edge ID');
  }
  let graph: GraphData;
  try { graph = readGraph(value); }
  catch { return invalid('The graph is missing or malformed.'); }
  if (!matchesGraph(value, graph) || graph.nodes.some(node => !pathName(node.path) || hasControl(node.id))
    || graph.edges.some(edge => edge.configurations?.some(file => !pathName(file)))
    || graph.functionGraph?.nodes.some(node => !pathName(node.file) || hasControl(node.id))
    || graph.symbolUsage.some(item => !pathName(item.fromFile) || !pathName(item.usedInFile))
    || graph.languageCoverage?.some(item => item.root !== '.' && !pathName(item.root))) {
    return invalid('The graph contains invalid nodes, edges, coverage, or evidence.');
  }
  if (graph.sourceExcerpts) {
    let bytes = 2;
    for (const [key, excerpt] of Object.entries(graph.sourceExcerpts)) {
      let coordinates: unknown;
      try { coordinates = JSON.parse(key); }
      catch { return invalid('An excerpt has an invalid source range.'); }
      if (!Array.isArray(coordinates) || !rangeCoordinates(coordinates) || excerpt.length > 481) {
        return invalid('An excerpt has an invalid source range or length.');
      }
      bytes += utf8.encode(JSON.stringify(key)).length + utf8.encode(JSON.stringify(excerpt)).length + 2;
      if (bytes > EXCERPT_BYTES) return invalid('The source excerpts exceed 512 KiB.');
    }
  }
  return graph;
}

function readView(value: unknown, graph: GraphData): SnapshotView | undefined {
  if (value === undefined) return;
  if (!record(value) || value.mode !== 'overview' && value.mode !== 'files' && value.mode !== 'functions'
    || !Array.isArray(value.expandedFolders) || value.expandedFolders.length > 5000 || !value.expandedFolders.every(pathName)
    || Object.keys(value).some(key => key !== 'mode' && key !== 'focusedNode' && key !== 'expandedFolders')) {
    return invalid('The saved view is malformed.');
  }
  const { mode, focusedNode, expandedFolders } = value;
  const nodes = mode === 'functions' ? graph.functionGraph?.nodes : graph.nodes;
  if (focusedNode !== undefined && (typeof focusedNode !== 'string' || !nodes?.some(node => node.id === focusedNode))) {
    return invalid('The saved focus is missing from the graph.');
  }
  return { mode, ...(focusedNode !== undefined && { focusedNode }), expandedFolders: [...new Set(expandedFolders)] };
}

function checkSize(bytes: number) {
  if (bytes > MAX_SNAPSHOT_BYTES) throw new SnapshotValidationError('Cockpit snapshots are limited to 32 MiB.');
}

function readCredits(value: unknown): SnapshotCredits | undefined {
  if (value === undefined) return;
  if (!record(value) || typeof value.attribution !== 'string' || !value.attribution || value.attribution.length > 512
    || typeof value.license !== 'string' || !/^[\w.-]{1,32}$/.test(value.license)
    || typeof value.notice !== 'string' || !value.notice || value.notice.length > 32 * 1024) {
    return invalid('The source credits are malformed.');
  }
  return { attribution: value.attribution, license: value.license, notice: value.notice };
}

export function parseSnapshot(text: string): LoadedSnapshot {
  checkSize(utf8.encode(text).length);
  let value: unknown;
  try { value = JSON.parse(text); }
  catch { return invalid('The file is not valid JSON.'); }
  if (!record(value) || !record(value.schemaVersion) || !integer(value.schemaVersion.major) || !integer(value.schemaVersion.minor)) {
    return invalid('The schema version is missing or malformed.');
  }
  if (value.schemaVersion.major !== schemaVersion.major) {
    throw new SnapshotValidationError(`Snapshot major version ${value.schemaVersion.major} is unsupported. This Cockpit reads major version ${schemaVersion.major}.`);
  }
  if (value.schemaVersion.minor > schemaVersion.minor) throw new SnapshotValidationError('This snapshot requires a newer version of Cockpit.');
  checkJsonShape(value);
  const { createdAt, cockpitVersion } = value;
  if (typeof cockpitVersion !== 'string' || !/^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/.test(cockpitVersion)
    || typeof createdAt !== 'string' || !Number.isFinite(Date.parse(createdAt)) || new Date(createdAt).toISOString() !== createdAt) {
    return invalid('The Cockpit version or creation time is malformed.');
  }
  const source = readSource(value.source);
  const graph = readSnapshotGraph(value.schemaVersion.minor === 2 ? expandCompactGraph(value.graph) : value.graph);
  const viewState = readView(value.viewState, graph);
  graph.source = source.kind === 'github' ? source : { kind: 'upload' };
  const credits = readCredits(value.credits);
  return { graph, source, createdAt, viewState, ...(credits && { credits }) };
}

export async function readSnapshotFile(file: Blob): Promise<LoadedSnapshot> {
  checkSize(file.size);
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()); }
  catch { return invalid('The file must use UTF-8.'); }
  return parseSnapshot(text);
}

export async function readSnapshotResponse(response: Response, gzip: boolean): Promise<LoadedSnapshot> {
  if (!response.ok || !response.body) throw new SnapshotValidationError('The example snapshot could not be downloaded.');
  checkSize(Number(response.headers.get('content-length')));
  let received = 0;
  const transfer = new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
    transform(bytes, controller) {
      received += bytes.length;
      checkSize(received);
      controller.enqueue(bytes);
    },
  });
  const transferred = response.body.pipeTo(transfer.writable).catch(() => {});
  // Fetch already decodes HTTP content encodings. The gallery normally serves gzip files as bytes.
  const needsDecompression = gzip && response.headers.get('content-encoding') !== 'gzip';
  const reader = (needsDecompression ? transfer.readable.pipeThrough(new DecompressionStream('gzip')) : transfer.readable).getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let text = '';
  let expanded = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      expanded += chunk.value.length;
      checkSize(expanded);
      text += decoder.decode(chunk.value, { stream: true });
    }
    text += decoder.decode();
  } finally {
    await reader.cancel().catch(() => {});
    await transferred;
    reader.releaseLock();
  }
  return parseSnapshot(text);
}

export function snapshotName(source: SnapshotSource) {
  return source.kind === 'github' ? source.url.split('/').at(-1)! : source.folder;
}

export function serializeSnapshot(result: GraphData, folder: string, viewState?: SnapshotView, now = new Date(), credits?: SnapshotCredits): string {
  const { source: liveSource, ...graph } = readGraph(result);
  const source = readSource(liveSource?.kind === 'github' ? liveSource : { kind: 'upload', folder });
  const envelope = { schemaVersion: { ...schemaVersion, minor: 1 }, cockpitVersion: version,
    createdAt: now.toISOString(), source, viewState, credits: readCredits(credits) };
  const ascii = (text: string) => text.replace(/[\u0080-\uffff]/g, unit => '\\u' + unit.charCodeAt(0).toString(16).padStart(4, '0'));
  let text = ascii(JSON.stringify({ ...envelope, graph }));
  if (text.length > 8 * 1024 * 1024) {
    envelope.schemaVersion.minor = schemaVersion.minor;
    text = ascii(JSON.stringify(envelope).slice(0, -1) + ',"graph":' + compactGraphJson(graph) + '}');
  }
  checkSize(utf8.encode(text).length);
  return text;
}
