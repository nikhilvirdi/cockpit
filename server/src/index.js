const express = require('express');
const cors = require('cors');
const http = require('node:http');
const { once } = require('node:events');
const { isIP } = require('node:net');
const { createGzip } = require('node:zlib');
const { Readable, pipeline } = require('node:stream');
const { pipeline: pipelineAsync } = require('node:stream/promises');
const multer = require('multer');
const { analysisStream, analyzeWorkspace, compactGraphJson, exclusionReport } = require('@cockpit/core');
const { nativeProvider, removeExpiredAnalyzers, removeOwnedAnalyzers, validateAnalyzerConfig } = require('./native-runner');
const { analyzeJavaScript } = require('./javascript-analysis');
const { checkNativeReadiness } = require('./native-health');
const { createNativeReadiness, validateImage } = require('./docker-runtime');
const { cloneRepository } = require('./repository');
const { extractZip } = require('./archive');
const { measureSupported, sourceSizeError } = require('./input-size');
const { ingestionLimits, positiveLimit } = require('./ingestion');
const { retainSourceExcerpts } = require('./source-excerpts');
const { CockpitError, requestIdentity, handleError, asyncRoute, analyzerError } = require('./errors');
const { createWorkspace, removeWorkspace, reapWorkspaces } = require('./workspaces');

const app = express();
const shutdownController = new AbortController();
const nativeReadiness = createNativeReadiness(reference => checkNativeReadiness(reference, undefined, undefined, shutdownController.signal));
const analyses = new Map();

app.disable('x-powered-by');
app.use('/api', requestIdentity);
app.use((_req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer' });
  next();
});
const allowedOrigin = process.env.CORS_ORIGIN;
if (allowedOrigin) {
  const origin = URL.canParse(allowedOrigin) && new URL(allowedOrigin);
  if (!origin || !['http:', 'https:'].includes(origin.protocol) || origin.origin !== allowedOrigin) {
    throw new Error('CORS_ORIGIN must be a single HTTP or HTTPS origin.');
  }
  app.use((_req, res, next) => {
    res.vary('Origin');
    next();
  });
  app.use(cors({ origin: (origin, done) => done(null, origin === allowedOrigin),
    exposedHeaders: ['X-Request-Id', 'Retry-After'] }));
}

const limits = ingestionLimits();
const jsonBody = express.json({ limit: '100kb', inflate: false });
const githubRepository = /^https:\/\/github\.com\/([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+?)(\.git)?\/?$/;

function validateGitHubUrl(rawUrl) {
  const match = typeof rawUrl === 'string' && githubRepository.exec(rawUrl.trim());
  if (!match || /^[.-]/.test(match[1]) || /^[.-]/.test(match[2])) throw new CockpitError('invalid_repository_url');
  return `https://github.com/${match[1]}/${match[2]}.git`;
}

function reportTransport(res, error) {
  if (error && error.code !== 'ERR_STREAM_PREMATURE_CLOSE') {
    console.error(`Cockpit response ${res.locals.requestId} could not be sent.`, error);
  }
}

function analysisJson(req, res, graph) {
  const json = JSON.stringify(graph);
  res.type('json').vary('Accept').vary('Accept-Encoding');
  if (json.length < 1024 || !req.acceptsEncodings('gzip')) return res.send(json);
  res.set('Content-Encoding', 'gzip');
  pipeline(Readable.from([json]), createGzip({ level: 4 }), res, error => reportTransport(res, error));
}

function analysisEvents(req, res) {
  if (req.get('accept') !== analysisStream) return;
  res.type(analysisStream).vary('Accept').vary('Accept-Encoding');
  res.set({ 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' });
  const gzip = req.acceptsEncodings('gzip') && createGzip({ level: 4 });
  if (gzip) {
    res.set('Content-Encoding', 'gzip');
    pipeline(gzip, res, error => reportTransport(res, error));
  }
  res.flushHeaders();
  const stream = gzip || res;
  return {
    stage(stage) {
      if (res.destroyed) return;
      stream.write(JSON.stringify({ stage }) + '\n');
      if (gzip) gzip.flush();
    },
    end(json) { stream.end(json + '\n'); }
  };
}

function ingest(kind, acquire) {
  return asyncRoute(async (req, res) => {
    if (analyses.size >= 2 || shutdownController.signal.aborted) throw new CockpitError('server_busy');
    const timeoutMs = positiveLimit('ANALYSIS_TIMEOUT_MS', 300_000, 2 ** 31 - 1);
    const controller = new AbortController();
    const cancel = () => controller.abort();
    const timeout = new CockpitError('analyzer_timeout');
    let complete;
    analyses.set(controller, new Promise(resolve => { complete = resolve; }));
    res.once('close', cancel);
    let target, analysisDir, creatingAnalysisDir, graph, events, analyzerCause;
    const deadline = setTimeout(() => controller.abort(timeout), timeoutMs);
    try {
      const workspace = async () => (target = await createWorkspace(kind));
      const exclusions = exclusionReport();
      const source = await acquire(req, res, controller.signal, workspace, exclusions.add);
      controller.signal.throwIfAborted();
      await measureSupported(target, { ...limits, signal: controller.signal, onExcluded: exclusions.add, localFolder: kind === 'repo' });
      events = analysisEvents(req, res);
      res.locals.analysisEvents = events;
      let runNative;
      graph = await analyzeWorkspace(target, {
        analyzeJavaScript, signal: controller.signal, initialExclusions: exclusions.groups(), onStage: events?.stage,
        analyzeNative: async (...args) => {
          if (!runNative) {
            creatingAnalysisDir ??= createWorkspace('native');
            analysisDir = await creatingAnalysisDir;
            runNative ??= nativeProvider(analysisDir);
          }
          return runNative(...args);
        },
        onAnalyzerFailure(error) {
          analyzerCause ??= error;
          console.error(`Cockpit request ${res.locals.requestId} analyzer failure.`, error);
        }
      });
      const coverage = graph.languageCoverage ?? [];
      if (coverage.length && coverage.every(item => item.status === 'failed' && item.failureCode)) {
        throw analyzerError(coverage[0].failureCode, analyzerCause);
      }
      graph.source = source;
      graph.sourceExcerpts = await retainSourceExcerpts(target, graph, controller.signal);
    } catch (error) {
      if (res.destroyed) return;
      if (controller.signal.aborted) {
        if (controller.signal.reason !== timeout) return;
        throw timeout;
      }
      throw error;
    } finally {
      clearTimeout(deadline);
      const cleanup = await Promise.allSettled([removeWorkspace(target), removeWorkspace(analysisDir)]);
      for (const result of cleanup) if (result.status === 'rejected') {
        console.error(`Cockpit request ${res.locals.requestId} workspace cleanup failed.`, result.reason);
      }
      res.off('close', cancel);
      analyses.delete(controller);
      complete();
    }
    if (res.destroyed || shutdownController.signal.aborted) return;
    if (events) {
      const json = JSON.stringify(graph);
      const result = json.length > 1024 * 1024 ? compactGraphJson(graph) : json;
      events.stage('transfer');
      return events.end('{"result":' + result + '}');
    }
    return analysisJson(req, res, graph);
  });
}

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', message: 'Cockpit server is running' });
});

app.get('/api/health/native', asyncRoute(async (_req, res) => {
  const result = await nativeReadiness(process.env.COCKPIT_ANALYZER_IMAGE);
  res.set('Cache-Control', 'no-store');
  if (result.status === 'ready') return res.json({ status: result.status });
  throw analyzerError(result.code, result.cause);
}));

app.post('/api/analyze', jsonBody, ingest('repo', async (req, _res, signal, workspace, onExcluded) => {
  const url = validateGitHubUrl(req.body?.repoUrl);
  const commit = await cloneRepository(url, await workspace(), { ...limits, signal, onExcluded });
  return { kind: 'github', url: url.slice(0, -4), commit };
}));

app.post('/api/analyze-upload', ingest('upload', async (req, res, signal, workspace) => {
  const maxRequestBytes = limits.maxRawBytes + 64 * 1024;
  const contentLength = Number(req.get('content-length'));
  if (contentLength > maxRequestBytes) throw sourceSizeError('transport', contentLength, maxRequestBytes, []);

  const uploadDir = await createWorkspace('bundle');
  try {
    signal.throwIfAborted();
    const receiveBundle = multer({
      storage: multer.diskStorage({ destination: (_req, _file, callback) => callback(null, uploadDir) }),
      limits: { fileSize: limits.maxRawBytes, files: 1, fields: 0, parts: 1 },
      streamHandler(request, parser) {
        let bytes = 0;
        async function* count(input) {
          for await (const chunk of input.iterator({ destroyOnReturn: false })) {
            bytes += chunk.length;
            if (bytes > maxRequestBytes) throw sourceSizeError('transport', bytes, maxRequestBytes, []);
            yield chunk;
          }
        }
        void pipelineAsync(count(request), parser, { signal }).catch(error => {
          if (error instanceof CockpitError && !res.headersSent) res.set('Connection', 'close');
        });
      }
    }).single('bundle');
    const cancelUpload = () => req.destroy();
    await new Promise((resolve, reject) => {
      signal.addEventListener('abort', cancelUpload, { once: true });
      receiveBundle(req, res, error => {
        signal.removeEventListener('abort', cancelUpload);
        if (!error) resolve();
        else if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') {
          reject(new CockpitError('repository_too_large', {
            message: 'The ZIP upload exceeds the file size limit.',
            details: { resource: 'transport', measuredBytes: limits.maxRawBytes + 1, limitBytes: limits.maxRawBytes },
            cause: error
          }));
        } else if (error instanceof multer.MulterError || error instanceof CockpitError || error.code) reject(error);
        else reject(new CockpitError('invalid_request', { message: 'The ZIP upload could not be read.', cause: error }));
      });
    });
    signal.throwIfAborted();
    if (!req.file) throw new CockpitError('invalid_request', { message: 'Select a ZIP archive to analyze.' });
    await extractZip(req.file.path, await workspace(), { ...limits, signal });
    return { kind: 'upload' };
  } finally {
    await removeWorkspace(uploadDir).catch(error => console.error(`Cockpit request ${res.locals.requestId} upload cleanup failed.`, error));
  }
}));

app.use('/api', (_req, _res, next) => next(new CockpitError('route_not_found')));
app.use(handleError);

async function startBackend() {
  const portValue = process.env.PORT || '4000';
  const port = Number(portValue);
  if (!/^\d+$/.test(portValue) || !Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error('PORT must be an integer between 0 and 65535.');
  }
  const host = process.env.HOST || '127.0.0.1';
  if (!isIP(host) && !/^(?=.{1,253}$)[a-z0-9]+(?:[.-][a-z0-9]+)*$/i.test(host)) {
    throw new Error('HOST must be an IP address or hostname.');
  }
  const requestTimeout = positiveLimit('REQUEST_TIMEOUT_MS', 60_000, 2 ** 31 - 1);
  positiveLimit('ANALYSIS_TIMEOUT_MS', 300_000, 2 ** 31 - 1);
  validateAnalyzerConfig();
  if (process.env.COCKPIT_ANALYZER_IMAGE) validateImage(process.env.COCKPIT_ANALYZER_IMAGE);
  await reapWorkspaces().catch(error => console.error('Could not check for abandoned analysis workspaces.', error));
  const server = http.createServer({
    headersTimeout: Math.min(15_000, requestTimeout),
    requestTimeout,
    connectionsCheckingInterval: 1000
  }, app);
  try {
    server.listen(port, host);
    await once(server, 'listening');
  } catch (cause) {
    throw new Error(cause.code === 'EADDRINUSE' ? 'PORT is in use. Select a free port and restart Cockpit.'
      : 'Cockpit could not listen. Check HOST and PORT.', { cause });
  }
  const address = server.address();
  const displayHost = address.family === 'IPv6' ? `[${address.address}]` : address.address;
  console.log(`Cockpit backend listening on http://${displayHost}:${address.port}.`);
  let sweepTimer;
  async function sweepExpiredAnalyzers() {
    try {
      await removeExpiredAnalyzers();
    } catch (error) {
      if (process.env.COCKPIT_ANALYZER_IMAGE) console.error('Could not check for expired analyzer containers.', error);
    }
    if (server.listening && process.env.COCKPIT_ANALYZER_IMAGE) {
      sweepTimer = setTimeout(sweepExpiredAnalyzers, 60_000).unref();
    }
  }
  if (process.env.COCKPIT_ANALYZER_IMAGE) void sweepExpiredAnalyzers();

  let exitCode = 0;
  let stopping = false;
  function stop() {
    if (stopping) return;
    stopping = true;
    const forcedExit = setTimeout(() => {
      console.error('Cockpit shutdown exceeded the cleanup deadline.');
      process.exit(exitCode || 1);
    }, 15_000);
    shutdownController.abort();
    server.close();
    server.closeAllConnections();
    clearTimeout(sweepTimer);
    for (const controller of analyses.keys()) controller.abort();
    void Promise.allSettled(analyses.values()).then(async () => {
      if (process.env.COCKPIT_ANALYZER_IMAGE) await removeOwnedAnalyzers();
    }).catch(error => {
      exitCode = 1;
      console.error('Cockpit shutdown cleanup failed.', error);
    }).finally(() => {
      clearTimeout(forcedExit);
      process.exitCode = exitCode;
      if (exitCode) process.exit(exitCode);
    });
  }
  function fatal(event, cause) {
    exitCode = 1;
    console.error(`Cockpit fatal ${event}.`, cause);
    stop();
  }
  const rejection = cause => fatal('unhandled rejection', cause);
  const exception = cause => fatal('uncaught exception', cause);
  const serverError = cause => fatal('HTTP server error', cause);
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  process.on('unhandledRejection', rejection);
  process.on('uncaughtException', exception);
  server.on('error', serverError);
  server.once('close', () => {
    if (stopping) return;
    clearTimeout(sweepTimer);
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
    process.off('unhandledRejection', rejection);
    process.off('uncaughtException', exception);
    server.off('error', serverError);
  });
  return server;
}

if (require.main === module) startBackend().catch(error => {
  console.error(`Cockpit startup failed. ${error.message}`);
  process.exitCode = 1;
});

module.exports = app;
module.exports.startBackend = startBackend;
