import { languageName } from './graphView';
import { readSnapshotResponse, SnapshotValidationError } from './snapshot';
import type { Language } from './types';

export interface Example {
  id: string;
  name: string;
  attribution: string;
  license: string;
  languages: Language[];
  fileCount: number;
  commit: string;
  gzip: boolean;
}

const directory = `${import.meta.env.BASE_URL}examples/`;

function isExample(value: unknown): value is Example {
  if (!value || typeof value !== 'object') return false;
  const item = value as Partial<Example>;
  return typeof item.id === 'string' && /^[a-z0-9][a-z0-9-]*$/.test(item.id)
    && typeof item.name === 'string' && !!item.name && typeof item.attribution === 'string' && !!item.attribution
    && typeof item.license === 'string' && /^[\w.-]{1,32}$/.test(item.license)
    && Array.isArray(item.languages) && item.languages.every(language => Object.hasOwn(languageName, language))
    && typeof item.fileCount === 'number' && Number.isSafeInteger(item.fileCount) && item.fileCount > 0
    && typeof item.commit === 'string' && /^[a-f0-9]{40}$/.test(item.commit) && typeof item.gzip === 'boolean';
}

export async function listExamples(signal: AbortSignal): Promise<Example[]> {
  const response = await fetch(directory + 'index.json', { signal });
  if (!response.ok) throw new Error('The example gallery could not be loaded.');
  const items: unknown = await response.json();
  if (!Array.isArray(items) || !items.every(isExample)) throw new Error('The example index is invalid.');
  return items;
}

export async function loadExample(example: Example, signal: AbortSignal) {
  const response = await fetch(`${directory}${example.id}.cockpit.json${example.gzip ? '.gz' : ''}`, { signal });
  let snapshot;
  try { snapshot = await readSnapshotResponse(response, example.gzip); }
  catch (error) {
    signal.throwIfAborted();
    if (error instanceof TypeError) throw new SnapshotValidationError('The example snapshot could not be decoded.');
    throw error;
  }
  if (snapshot.source.kind !== 'github' || snapshot.source.commit !== example.commit
    || snapshot.graph.nodes.filter(node => node.kind !== 'package').length !== example.fileCount
    || snapshot.credits?.license !== example.license || snapshot.credits?.attribution !== example.attribution) {
    throw new SnapshotValidationError('The example snapshot does not match the example index.');
  }
  return snapshot;
}
