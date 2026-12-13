const express = require('express');
const cors = require('cors');
const os = require('os');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const path = require('path');
const { createGzip } = require('node:zlib');
const { Readable, pipeline } = require('node:stream');
const multer = require('multer');
const { analysisStream, analyzeWorkspace, compactGraphJson, exclusionReport } = require('@cockpit/core');
const { nativeProvider } = require('./native-runner');
const { analyzeJavaScript } = require('./javascript-analysis');
const { checkNativeReadiness } = require('./native-health');
const { createNativeReadiness } = require('./docker-runtime');
const { cloneRepository } = require('./repository');
const { extractZip } = require('./archive');
const { IngestionError, ingestionLimits } = require('./ingestion');
const { retainSourceExcerpts } = require('./source-excerpts');

const app = express();
const PORT = process.env.PORT || 4000;
const nativeReadiness = createNativeReadiness(checkNativeReadiness);

app.use(cors());
app.use(express.json());

const limits = ingestionLimits();

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, os.tmpdir()),
    filename: (_req, _file, cb) => cb(null, `cockpit-bundle-${Date.now()}-${Math.random().toString(36).slice(2)}.zip`)
  }),
  limits: {
    fileSize: limits.maxBytes + 1,
    files: 1,
    fields: 0
  }
});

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

const receiveBundle = upload.single('bundle');
let active = 0;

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
    if (active >= 2) return res.status(503).json({ error: 'Analysis capacity is busy. Retry after another analysis finishes.' });
    active++;
    const controller = new AbortController();
    const cancel = () => controller.abort();
    res.once('close', cancel);
    const events = analysisEvents(req, res);
    let target, analysisDir, graph, failure;
    try {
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
      if (controller.signal.aborted || res.destroyed) return;
      if (error instanceof IngestionError) failure = error;
      else if (error.name === 'TimeoutError') failure = new IngestionError(408, 'Clone timed out. The repository took too long to download.');
      else {
        console.error('Analysis pipeline failed.', error.code ?? error.name);
        failure = new IngestionError(500, 'Analysis pipeline failed on the provided codebase.');
      }
    } finally {
      await removeWorkspace(target);
      await removeWorkspace(analysisDir);
      res.off('close', cancel);
      active--;
    }
    if (controller.signal.aborted || res.destroyed) return;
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

app.post('/api/analyze', ingest('cockpit-repo-', async (req, _res, signal, workspace, onExcluded) => {
  const validation = validateGitHubUrl(req.body?.repoUrl);
  if (!validation.valid) throw new IngestionError(400, validation.error);
  const commit = await cloneRepository(validation.cleanUrl, await workspace(), { ...limits, signal, onExcluded });
  return { kind: 'github', url: validation.cleanUrl.slice(0, -4), commit };
}));

app.post('/api/analyze-upload', ingest('cockpit-upload-', async (req, res, signal, workspace) => {
  let uploadZipPath;
  try {
    await new Promise((resolve, reject) => {
      receiveBundle(req, res, error => {
        if (!error) resolve();
        else if (error.code === 'LIMIT_FILE_SIZE') reject(new IngestionError(413, 'Uploaded zip exceeds the maximum size limit.'));
        else reject(new IngestionError(400, 'Could not read the uploaded zip bundle.'));
      });
    });
    uploadZipPath = req.file?.path;
    signal.throwIfAborted();
    if (!uploadZipPath) throw new IngestionError(400, 'No zip file provided in request. Expected field "bundle".');

    await extractZip(uploadZipPath, await workspace(), { ...limits, signal });
    return { kind: 'upload' };
  } finally {
    if (uploadZipPath) {
      await fs.unlink(uploadZipPath).catch(() => {});
    }
  }
}));

app.use((error, _req, res, next) => {
  if (res.headersSent) return next(error);
  if (error.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON request body.' });
  if (error.type === 'entity.too.large') return res.status(413).json({ error: 'Request body exceeds the maximum size.' });
  return res.status(500).json({ error: 'Could not handle the request.' });
});

async function startBackend() {
  const server = app.listen(PORT);
  await once(server, 'listening');
  console.log(`Cockpit backend listening on http://localhost:${server.address().port}.`);
  return server;
}

if (require.main === module) startBackend().catch(error => {
  console.error(`Cockpit startup failed. ${error.message}`);
  process.exitCode = 1;
});

module.exports = app;
module.exports.startBackend = startBackend;
