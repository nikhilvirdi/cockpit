const { randomUUID } = require('node:crypto');
const { MulterError } = require('multer');

const definitions = {
  invalid_request: [400, 'The request could not be read.'],
  invalid_repository_url: [400, 'Enter a public GitHub repository URL.'],
  repository_not_found: [404, 'The repository could not be opened.'],
  route_not_found: [404, 'This API route does not exist.'],
  clone_timeout: [504, 'The repository took too long to download.'],
  repository_too_large: [413, 'The repository exceeds the size limit.'],
  too_many_files: [413, 'The repository contains too many entries.'],
  invalid_archive: [400, 'The ZIP archive could not be read.'],
  unsafe_archive: [400, 'The ZIP archive contains an unsafe entry.'],
  server_busy: [503, 'The analysis server is busy.', 'Retry in a few seconds.'],
  git_unavailable: [503, 'Git is unavailable on the analysis server.', 'Install Git on the server and retry.'],
  analyzer_unavailable: [503, 'The native analyzer is unavailable.', 'Start Docker and configure the Cockpit analyzer image.'],
  analyzer_timeout: [504, 'Analysis exceeded the time limit.', 'Try a smaller folder.'],
  analyzer_failed: [500, 'The analyzer could not complete this analysis.'],
  internal_error: [500, 'The server could not complete the request.']
};

class CockpitError extends Error {
  constructor(code, { status, message, hint, details, cause } = {}) {
    const defaults = definitions[code];
    super(message ?? defaults[1], { cause });
    this.code = code;
    this.status = status ?? defaults[0];
    this.hint = hint ?? defaults[2];
    this.details = details;
  }
}

function normalizeError(cause) {
  if (cause instanceof CockpitError) return cause;
  if (cause instanceof MulterError) {
    return new CockpitError(cause.code === 'LIMIT_FILE_SIZE' ? 'repository_too_large' : 'invalid_request', { cause });
  }
  switch (cause?.type) {
    case 'entity.parse.failed':
      return new CockpitError('invalid_request', { message: 'Invalid JSON request body.', cause });
    case 'entity.too.large':
      return new CockpitError('invalid_request', { status: 413, message: 'The request body is too large.', cause });
    case 'encoding.unsupported':
    case 'charset.unsupported':
      return new CockpitError('invalid_request', { status: 415, message: 'The request encoding is unsupported.', cause });
    default:
      return new CockpitError('internal_error', { cause });
  }
}

function requestIdentity(_req, res, next) {
  res.locals.requestId = randomUUID();
  res.set('X-Request-Id', res.locals.requestId);
  next();
}

function requestFailure(error, requestId) {
  console.error(`Cockpit request ${requestId} failed (${error.code}).`, error);
  return {
    error: { code: error.code, message: error.message, hint: error.hint ?? null, details: error.details ?? null },
    requestId
  };
}

function handleError(cause, _req, res, _next) {
  const error = normalizeError(cause);
  const body = requestFailure(error, res.locals.requestId);
  if (res.destroyed) return;
  if (res.headersSent) {
    if (res.locals.analysisEvents) return res.locals.analysisEvents.end(JSON.stringify(body));
    return res.destroy();
  }
  if (error.code === 'server_busy') res.set('Retry-After', '5');
  return res.status(error.status).json(body);
}

const asyncRoute = handler => (req, res, next) => Promise.resolve().then(() => handler(req, res, next)).catch(next);

const unavailable = new Set([
  'image_not_configured', 'image_not_pinned', 'docker_executable_missing', 'docker_daemon_unavailable',
  'docker_platform_unsupported', 'image_missing', 'image_platform_unsupported', 'image_start_failed', 'image_inspection_failed',
  'analyzer_version_mismatch', 'analyzer_self_test_failed', 'readiness_failed'
]);

function analyzerError(reason, cause) {
  const code = unavailable.has(reason) ? 'analyzer_unavailable'
    : reason === 'analyzer_timeout' ? 'analyzer_timeout'
      : reason === 'analyzer_busy' ? 'server_busy' : 'analyzer_failed';
  return new CockpitError(code, { ...(reason && { details: { reason } }), cause });
}

module.exports = { CockpitError, requestIdentity, handleError, asyncRoute, analyzerError };
