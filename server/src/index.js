const express = require('express');
const cors = require('cors');
const os = require('os');
const http = require('node:http');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const path = require('path');
const { createGzip } = require('node:zlib');
const { Readable, pipeline } = require('node:stream');
const multer = require('multer');
const { analysisStream, analyzeWorkspace, compactGraphJson, exclusionReport } = require('@cockpit/core');
const { nativeProvider, removeExpiredAnalyzers } = require('./native-runner');
const { analyzeJavaScript } = require('./javascript-analysis');
const { checkNativeReadiness } = require('./native-health');
const { createNativeReadiness } = require('./docker-runtime');
const { cloneRepository } = require('./repository');
const { extractZip } = require('./archive');
const { IngestionError, ingestionLimits, positiveLimit } = require('./ingestion');
const { retainSourceExcerpts } = require('./source-excerpts');

const app = express();
const shutdownController = new AbortController();
const nativeReadiness = createNativeReadiness(reference => checkNativeReadiness(reference, undefined, undefined, shutdownController.signal));
const analyses = new Set();

app.disable('x-powered-by');
app.use((_req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer' });
  next();
});
const allowedOrigin = process.env.CORS_ORIGIN;
if (allowedOrigin) {
  const origin = new URL(allowedOrigin);
  if (!['http:', 'https:'].includes(origin.protocol) || origin.origin !== allowedOrigin) {
    throw new Error('CORS_ORIGIN must be a single HTTP or HTTPS origin.');
  }
  app.use((_req, res, next) => {
    res.vary('Origin');
    next();
  });
  app.use(cors({ origin: (requestOrigin, done) => done(null, requestOrigin === allowedOrigin) }));
}

const limits = ingestionLimits();
const jsonBody = express.json({ limit: '100kb', inflate: false });

// GitHub URL validation regex
// Accepts: https://github.com/owner/repo or https://github.com/owner/repo.git
const GITHUB_REPO_REGEX = /^https:\/\/github\.com\/([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+?)(\.git)?\/?$/;

function validateGitHubUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return { valid: false, error: 'repoUrl is required and must be a string' };
  }

  const trimmed = rawUrl.trim();
  const match = trimmed.match(GITHUB_REPO_REGEX);

  if (!match) {
    return {
      valid: false,
      error: 'Invalid GitHub URL. Must be in the format: https://github.com/owner/repo'
    };
  }

  const owner = match[1];
  const repo = match[2];

  // Prevent dotfiles or option-like names
  if (owner.startsWith('-') || owner.startsWith('.') || repo.startsWith('-') || repo.startsWith('.')) {
    return { valid: false, error: 'Invalid repository or owner name in GitHub URL' };
  }

  return { valid: true, cleanUrl: `https://github.com/${owner}/${repo}.git` };
}

function analysisJson(req, res, graph) {
  const json = JSON.stringify(graph);
  res.type('json').vary('Accept').vary('Accept-Encoding');
  if (json.length < 1024 || !req.acceptsEncodings('gzip')) return res.send(json);
  res.set('Content-Encoding', 'gzip');
  pipeline(Readable.from([json]), createGzip({ level: 4 }), res, () => {});
}

function analysisEvents(req, res) {
  if (req.get('accept') !== analysisStream) return;
  res.type(analysisStream).vary('Accept').vary('Accept-Encoding');
  res.set({ 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' });
  const gzip = req.acceptsEncodings('gzip') && createGzip({ level: 4 });
  if (gzip) {
    res.set('Content-Encoding', 'gzip');
    pipeline(gzip, res, () => {});
  }
  res.flushHeaders();
  const stream = gzip || res;
  return {
    stage(stage) {
      if (res.destroyed) return;
      stream.write(JSON.stringify({ stage }) + '\n');
      if (gzip) gzip.flush();
    },
    end(json) { stream.end(json + '\n'); },
  };
}

async function removeWorkspace(directory) {
  if (!directory) return;
  try {
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  } catch (error) {
    console.error('Failed to clean up an analysis workspace.', error.code ?? error.name);
  }
}

// Bound acquisition and analysis together, including cleanup after client cancellation.
function ingest(prefix, acquire) {
  return async (req, res) => {
    if (analyses.size >= 2 || shutdownController.signal.aborted) {
      return res.set('Retry-After', '5').status(503).json({ error: 'Analysis capacity is busy. Retry after another analysis finishes.' });
    }
    const controller = new AbortController();
    const cancel = () => controller.abort();
    const timeout = new IngestionError(504, 'Analysis exceeded the time limit.');
    analyses.add(controller);
    res.once('close', cancel);
    let deadline, events, target, analysisDir, graph, failure;
    try {
      deadline = setTimeout(() => controller.abort(timeout), positiveLimit('ANALYSIS_TIMEOUT_MS', 300_000, 2 ** 31 - 1));
      events = analysisEvents(req, res);
      events?.stage('acquire');
      const workspace = async () => (target = await fs.mkdtemp(path.join(os.tmpdir(), prefix)));
      const exclusions = exclusionReport();
      const source = await acquire(req, res, controller.signal, workspace, exclusions.add);
      controller.signal.throwIfAborted();
      let runNative;
      graph = await analyzeWorkspace(target, {
        analyzeJavaScript, signal: controller.signal, initialExclusions: exclusions.groups(), onStage: events?.stage,
        analyzeNative: async (...args) => {
          if (!runNative) {
            analysisDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cockpit-native-'));
            runNative = nativeProvider(analysisDir);
          }
          return runNative(...args);
        },
      });
      graph.source = source;
      graph.sourceExcerpts = await retainSourceExcerpts(target, graph, controller.signal);
    } catch (error) {
      if (res.destroyed) return;
      if (controller.signal.aborted) {
        if (controller.signal.reason !== timeout) return;
        failure = timeout;
      } else if (error instanceof IngestionError) failure = error;
      else if (error.name === 'TimeoutError') failure = new IngestionError(408, 'Clone timed out. The repository took too long to download.');
      else {
        console.error('Analysis pipeline failed.', error.code ?? error.name);
        failure = new IngestionError(500, 'Analysis pipeline failed on the provided codebase.');
      }
    } finally {
      clearTimeout(deadline);
      await removeWorkspace(target);
      await removeWorkspace(analysisDir);
      res.off('close', cancel);
      analyses.delete(controller);
    }
    if (res.destroyed || shutdownController.signal.aborted) return;
    if (events) {
      if (failure) return events.end(JSON.stringify({ error: failure.message, status: failure.status }));
      const json = JSON.stringify(graph);
      const result = json.length > 1024 * 1024 ? compactGraphJson(graph) : json;
      events.stage('transfer');
      return events.end('{"result":' + result + '}');
    }
    return failure ? res.status(failure.status).json({ error: failure.message }) : analysisJson(req, res, graph);
  };
}

// Health check endpoint
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', message: 'Cockpit server is running' });
});

app.get('/api/health/native', async (_req, res) => {
  const result = await nativeReadiness(process.env.COCKPIT_ANALYZER_IMAGE);
  res.set('Cache-Control', 'no-store');
  if (result.status === 'ready') return res.json({ status: result.status });
  return res.status(503).json(result);
});

app.post('/api/analyze', jsonBody, ingest('cockpit-repo-', async (req, _res, signal, workspace, onExcluded) => {
  const validation = validateGitHubUrl(req.body?.repoUrl);
  if (!validation.valid) throw new IngestionError(400, validation.error);
  const commit = await cloneRepository(validation.cleanUrl, await workspace(), { ...limits, signal, onExcluded });
  return { kind: 'github', url: validation.cleanUrl.slice(0, -4), commit };
}));

app.post('/api/analyze-upload', ingest('cockpit-upload-', async (req, res, signal, workspace) => {
  const maxRequestBytes = Math.min(Number.MAX_SAFE_INTEGER, limits.maxBytes + 64 * 1024);
  if (Number(req.get('content-length')) > maxRequestBytes) {
    throw new IngestionError(413, 'Uploaded request exceeds the maximum size limit.');
  }

  const uploadDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cockpit-bundle-'));
  try {
    signal.throwIfAborted();
    const receiveBundle = multer({
      storage: multer.diskStorage({ destination: (_req, _file, callback) => callback(null, uploadDir) }),
      limits: { fileSize: limits.maxBytes, files: 1, fields: 0, parts: 1 },
    }).single('bundle');
    const cancelUpload = () => req.destroy();
    await new Promise((resolve, reject) => {
      signal.addEventListener('abort', cancelUpload, { once: true });
      receiveBundle(req, res, error => {
        signal.removeEventListener('abort', cancelUpload);
        if (!error) resolve();
        else if (error.code === 'LIMIT_FILE_SIZE') reject(new IngestionError(413, 'Uploaded zip exceeds the maximum size limit.'));
        else reject(new IngestionError(400, 'Could not read the uploaded zip bundle.'));
      });
    });
    const uploadZipPath = req.file?.path;
    signal.throwIfAborted();
    if (!uploadZipPath) throw new IngestionError(400, 'No zip file provided in request. Expected field "bundle".');

    await extractZip(uploadZipPath, await workspace(), { ...limits, signal });
    return { kind: 'upload' };
  } finally {
    await removeWorkspace(uploadDir);
  }
}));

app.use((error, _req, res, _next) => {
  if (res.headersSent) return res.destroy();
  if (error.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON request body.' });
  if (error.type === 'entity.too.large') return res.status(413).json({ error: 'Request body exceeds the maximum size.' });
  if (error.type === 'encoding.unsupported') return res.status(415).json({ error: 'Compressed JSON requests are unsupported.' });
  return res.status(500).json({ error: 'Could not handle the request.' });
});

async function startBackend() {
  const port = Number(process.env.PORT || 4000);
  const host = process.env.HOST || '127.0.0.1';
  const requestTimeout = positiveLimit('REQUEST_TIMEOUT_MS', 60_000, 2 ** 31 - 1);
  positiveLimit('ANALYSIS_TIMEOUT_MS', 300_000, 2 ** 31 - 1);
  const server = http.createServer({
    headersTimeout: Math.min(15_000, requestTimeout),
    requestTimeout,
    connectionsCheckingInterval: 1000,
  }, app);
  server.listen(port, host);
  await once(server, 'listening');
  const address = server.address();
  const displayHost = address.family === 'IPv6' ? `[${address.address}]` : address.address;
  console.log(`Cockpit backend listening on http://${displayHost}:${address.port}.`);
  let sweepTimer;
  async function sweepExpiredAnalyzers() {
    try {
      await removeExpiredAnalyzers();
    } catch (error) {
      if (process.env.COCKPIT_ANALYZER_IMAGE) console.error('Could not check for expired analyzer containers.', error.code ?? error.name);
    }
    if (server.listening && process.env.COCKPIT_ANALYZER_IMAGE) {
      sweepTimer = setTimeout(sweepExpiredAnalyzers, 60_000).unref();
    }
  }
  void sweepExpiredAnalyzers();
  function stop() {
    shutdownController.abort();
    for (const controller of analyses) controller.abort();
    server.close();
    server.closeAllConnections();
  }
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  server.once('close', () => {
    clearTimeout(sweepTimer);
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  });
  return server;
}

if (require.main === module) startBackend().catch(error => {
  console.error(`Cockpit startup failed. ${error.message}`);
  process.exitCode = 1;
});

module.exports = app;
module.exports.startBackend = startBackend;
