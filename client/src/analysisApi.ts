import { expandCompactGraph } from '../../core/src/compactGraph';
import { analysisStages, analysisStream, type AnalysisStage } from '../../core/src/analysisProgress';
import { readGraph } from './graphData';

const messages = {
  invalid_request: 'The analysis request could not be read. Check the input and retry.',
  invalid_repository_url: 'Enter a public GitHub repository URL.',
  repository_not_found: 'The repository could not be opened. Check that its URL is correct and it is public.',
  route_not_found: 'This analysis endpoint is unavailable. Restart Cockpit with matching client and server versions.',
  clone_timeout: 'The repository took too long to download. Retry or select a local folder.',
  repository_too_large: 'The repository exceeds the size limit.',
  too_many_files: 'The repository contains too many entries. Try selecting a smaller folder.',
  invalid_archive: 'The ZIP archive could not be read. Select the folder again or create a new ZIP archive.',
  unsafe_archive: 'The ZIP archive contains an unsafe entry. Select the source folder again.',
  server_busy: 'The analysis server is busy. Retry in a few seconds.',
  git_unavailable: 'Git is unavailable on the analysis server. Install Git and retry.',
  analyzer_unavailable: 'The native analyzer is unavailable. Start Docker and configure the Cockpit analyzer image.',
  analyzer_timeout: 'Analysis exceeded the time limit. Try a smaller folder.',
  analyzer_failed: 'The analyzer could not complete this analysis. Retry or try a smaller folder.',
  internal_error: 'The server could not complete the request. Retry and use the request ID if the problem continues.',
  network_error: 'The analysis server cannot be reached. Run npm run start:server:production and retry.',
  invalid_response: 'The analysis server returned an unexpected response.',
  local_error: 'The analysis could not be completed.'
};

type ErrorCode = keyof typeof messages;
const localCodes = new Set<ErrorCode>(['network_error', 'invalid_response', 'local_error']);

export class AnalysisError extends Error {
  readonly code: ErrorCode;
  readonly requestId?: string;

  constructor(code: ErrorCode, requestId?: string, message = messages[code]) {
    super(message);
    this.code = code;
    this.requestId = requestId;
  }
}

export function isCanceled(error: unknown, signal?: AbortSignal) {
  return signal?.aborted || (error instanceof DOMException && error.name === 'AbortError');
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function id(value: unknown): string | undefined {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(value) ? value : undefined;
}

function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function relativePath(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 384 && !/[\\:]/.test(value) &&
    ![...value].some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127) &&
    value.split('/').every(part => part && part !== '.' && part !== '..');
}

function size(bytes: number) {
  return `${(bytes / 1048576).toLocaleString(undefined, { maximumFractionDigits: 2 })} MiB (${bytes.toLocaleString()} bytes)`;
}

function publicMessage(code: ErrorCode, details: unknown) {
  if (!record(details)) return messages[code];
  if (code === 'repository_too_large' && count(details.measuredBytes) && count(details.limitBytes)) {
    const largest = (Array.isArray(details.largest) ? details.largest.slice(0, 3) : [])
      .flatMap(item => record(item) && relativePath(item.path) && count(item.bytes) ? [`${item.path} (${size(item.bytes)})`] : []);
    const subject = details.resource === 'pack' ? 'The Git download'
      : details.resource === 'archive' ? 'The expanded ZIP archive'
        : details.resource === 'checkout' ? 'The checked-out repository'
          : details.resource === 'transport' ? 'The upload' : 'The repository';
    return `${subject} is ${size(details.measuredBytes)}. The limit is ${size(details.limitBytes)}.` +
      (largest.length ? ` Largest files are ${largest.join(', ')}.` : '') +
      (details.localFolder === true ? ' Try selecting a local folder.' : '');
  }
  if (code === 'too_many_files' && count(details.count) && count(details.limit)) {
    return `The repository contains ${details.count.toLocaleString()} entries. The limit is ${details.limit.toLocaleString()}. Try selecting a smaller folder.`;
  }
  return messages[code];
}

export function errorFromResponse(value: unknown, header?: string | null) {
  const requestId = id(header);
  if (!record(value) || !record(value.error)) return new AnalysisError('invalid_response', requestId);
  const { code, message, hint, details } = value.error;
  const envelopeId = id(value.requestId);
  if (!envelopeId || (requestId && requestId !== envelopeId) || typeof code !== 'string' ||
    !Object.hasOwn(messages, code) || localCodes.has(code as ErrorCode) || typeof message !== 'string' || !message.length ||
    (hint !== null && typeof hint !== 'string') || (details !== null && !record(details))) {
    return new AnalysisError('invalid_response', requestId ?? envelopeId);
  }
  return new AnalysisError(code as ErrorCode, envelopeId, publicMessage(code as ErrorCode, details));
}

async function decodeStream(body: ReadableStream<Uint8Array<ArrayBuffer>>, requestId: string | null, onStage?: (stage: AnalysisStage) => void) {
  const reader = body.pipeThrough(new TextDecoderStream('utf-8', { fatal: true })).getReader();
  const pieces: string[] = [];
  let result: unknown;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      const lines = value.split('\n');
      for (const line of lines.slice(0, -1)) {
        pieces.push(line);
        const event: unknown = JSON.parse(pieces.join(''));
        pieces.length = 0;
        if (!record(event)) throw new AnalysisError('invalid_response', id(requestId));
        if (Object.hasOwn(event, 'error')) throw errorFromResponse(event, requestId);
        if (Object.hasOwn(event, 'result')) result = event.result;
        const stage = analysisStages.find(stage => stage === event.stage);
        if (stage) onStage?.(stage);
      }
      if (lines.at(-1)) pieces.push(lines.at(-1)!);
    }
    if (result === undefined || pieces.length) throw new AnalysisError('invalid_response', id(requestId));
    return result;
  } finally {
    await reader.cancel().catch(() => {
      // An aborted or closed body does not need further cleanup.
    });
    reader.releaseLock();
  }
}

export async function analyze(response: Promise<Response>, onStage?: (stage: AnalysisStage) => void, signal?: AbortSignal) {
  let res: Response;
  try {
    res = await response;
  } catch (error) {
    if (isCanceled(error, signal)) throw error;
    throw new AnalysisError('network_error');
  }
  const requestId = res.headers.get('X-Request-Id');
  try {
    const data: unknown = res.ok && res.body && res.headers.get('content-type')?.split(';')[0] === analysisStream
      ? await decodeStream(res.body, requestId, onStage) : await res.json();
    if (!res.ok) throw errorFromResponse(data, requestId);
    return readGraph(expandCompactGraph(data));
  } catch (error) {
    if (isCanceled(error, signal) || error instanceof AnalysisError) throw error;
    throw new AnalysisError('invalid_response', id(requestId));
  }
}
