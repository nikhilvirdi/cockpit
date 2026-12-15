import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyze, errorFromResponse, isCanceled } from '../src/analysisApi';
import { analysisStream } from '../../core/src/analysisProgress';

const requestId = 'test-request';
const headers = { 'X-Request-Id': requestId };
const failure = (code: string, details: unknown = null) => ({
  requestId, error: { code, message: 'Private /home/user and C:\\private', hint: null, details }
});

test('maps known errors without displaying backend messages', () => {
  for (const [code, expected] of [
    ['repository_not_found', /could not be opened/],
    ['analyzer_unavailable', /Start Docker/],
    ['server_busy', /Retry in a few seconds/],
    ['clone_timeout', /took too long to download/],
    ['internal_error', /use the request ID/]
  ] as const) {
    const error = errorFromResponse(failure(code), requestId);
    assert.equal(error.code, code);
    assert.equal(error.requestId, requestId);
    assert.match(error.message, expected);
    assert.doesNotMatch(error.message, /Private|\/home\/|C:\\/);
  }
  const detail = errorFromResponse(failure('repository_too_large', {
    measuredBytes: 2 * 1048576, limitBytes: 1048576, localFolder: true,
    largest: [{ path: 'src/entry.ts', bytes: 1048576 }, { path: 'C:\\private', bytes: 2 }, { path: '/tmp/private', bytes: 3 }]
  }), requestId);
  assert.match(detail.message, /2 MiB.*1 MiB.*src\/entry.ts.*local folder/);
  assert.doesNotMatch(detail.message, /private/);
});

test('preserves cancellation and distinguishes network and invalid responses', async () => {
  const cancellation = new DOMException('Canceled', 'AbortError');
  assert.ok(isCanceled(cancellation));
  await assert.rejects(analyze(Promise.reject(cancellation)), { name: 'AbortError' });
  await assert.rejects(analyze(Promise.reject(new TypeError('Library failure'))), { code: 'network_error' });
  await assert.rejects(analyze(Promise.resolve(new Response('<html>', { status: 502, headers }))), {
    code: 'invalid_response', requestId
  });
  assert.equal(errorFromResponse({ ...failure('server_busy'), requestId: 'other' }, requestId).code, 'invalid_response');
  assert.equal(errorFromResponse(failure('unknown'), requestId).code, 'invalid_response');
  assert.equal(errorFromResponse(failure('server_busy', true), requestId).code, 'invalid_response');
});

test('reads the same error envelope in a terminal analysis record', async () => {
  const response = new Response(JSON.stringify(failure('analyzer_timeout')) + '\n', {
    headers: { ...headers, 'Content-Type': analysisStream }
  });
  await assert.rejects(analyze(Promise.resolve(response)), { code: 'analyzer_timeout', requestId });
});
