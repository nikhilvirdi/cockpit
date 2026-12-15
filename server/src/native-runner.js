const { spawn, execFile } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { NativeRuntimeError, validateImage, requireLocalImage, createNativeReadiness, dockerCommand } = require('./docker-runtime');
const { positiveLimit } = require('./ingestion');
const { EXCLUDED_DIRECTORIES, isAnalysisInput, nativeResultByteLimit } = require('@cockpit/core');

const maxResultBytes = positiveLimit('MAX_RESULT_BYTES', 64 * 1024 * 1024);
const maxStderr = 128 * 1024;
const maxSnapshotBytes = positiveLimit('MAX_SNAPSHOT_BYTES', 500 * 1024 * 1024);
const maxSnapshotEntries = positiveLimit('MAX_SNAPSHOT_ENTRIES', 200000);
const expiryLabel = 'io.cockpit.analyzer.expires-at';
const ownerLabel = 'io.cockpit.analyzer.owner';
const owner = randomUUID();
const analyzerConcurrency = () => positiveLimit('ANALYZER_CONCURRENCY', 2, 2);
let running = 0;
const waiters = [];
const readyImage = createNativeReadiness(async reference => (await requireLocalImage(validateImage(reference))).Id);

function reserveAnalyzerSlot() {
  if (running >= analyzerConcurrency()) throw new NativeRuntimeError('analyzer_busy',
    'Native analysis capacity is busy. Retry when other analyses have finished.');
  running++;
  return releaseAnalyzerSlot;
}

function releaseAnalyzerSlot() {
  const next = waiters.shift();
  if (next) next();
  else running--;
}

function waitForAnalyzerSlot(signal) {
  signal?.throwIfAborted();
  if (running < analyzerConcurrency()) return Promise.resolve(reserveAnalyzerSlot());
  return new Promise((resolve, reject) => {
    const enter = () => {
      signal?.removeEventListener('abort', abort);
      resolve(releaseAnalyzerSlot);
    };
    const abort = () => {
      const index = waiters.indexOf(enter);
      if (index !== -1) waiters.splice(index, 1);
      reject(signal.reason);
    };
    waiters.push(enter);
    signal?.addEventListener('abort', abort, { once: true });
  });
}

function analyzerLimits() {
  const cpus = Number(process.env.ANALYZER_CPUS || 2);
  if (!Number.isFinite(cpus) || cpus < 0.01) throw new Error('ANALYZER_CPUS must be a finite number of at least 0.01.');
  return {
    memory: `${positiveLimit('ANALYZER_MEMORY_MIB', 1024)}m`,
    pids: String(positiveLimit('ANALYZER_PIDS_LIMIT', 128)),
    cpus: String(cpus),
    timeout: positiveLimit('ANALYZER_TIMEOUT_MS', 45_000, 2 ** 31 - 1),
  };
}

function budgetEnvironment(checkpoints) {
  const minimum = positiveLimit('COCKPIT_SEMANTIC_MIN_MS', 16_000, 34_000);
  const maximum = positiveLimit('COCKPIT_SEMANTIC_MAX_MS', checkpoints ? 30_000 : 34_000, 34_000);
  const file = positiveLimit('COCKPIT_SEMANTIC_FILE_MS', 4000, 5000);
  if (minimum > maximum) throw new Error('COCKPIT_SEMANTIC_MIN_MS cannot exceed COCKPIT_SEMANTIC_MAX_MS.');
  return [...(checkpoints ? ['--env', 'COCKPIT_NATIVE_STREAM=1'] : []), '--env', `COCKPIT_SEMANTIC_MIN_MS=${minimum}`,
    '--env', `COCKPIT_SEMANTIC_MAX_MS=${maximum}`, '--env', `COCKPIT_SEMANTIC_FILE_MS=${file}`];
}

function validateAnalyzerConfig() {
  analyzerLimits();
  analyzerConcurrency();
  budgetEnvironment(true);
  budgetEnvironment(false);
}

function containerOom(name, started) {
  return new Promise(resolve => {
    execFile('docker', ['events', '--since', String(started), '--until', String(Math.floor(Date.now() / 1000) + 1),
      '--filter', 'type=container', '--filter', `container=${name}`, '--filter', 'event=oom', '--format', '{{.Action}}'],
    { timeout: 3000, maxBuffer: 4096, windowsHide: true }, (error, stdout) => resolve(!error && stdout.trim() === 'oom'));
  });
}

async function removeExpiredAnalyzers(command = dockerCommand, now = Date.now()) {
  const rows = await command(['ps', '-a', '--filter', `label=${expiryLabel}`, '--format', `{{.ID}} {{.Label "${expiryLabel}"}}`]);
  const expired = rows.trim().split(/\r?\n/).flatMap(row => {
    const [id, expiry] = row.trim().split(/\s+/);
    return /^[a-f0-9]{12,64}$/.test(id) && /^\d{13}$/.test(expiry) && Number(expiry) < now ? [id] : [];
  });
  for (const id of expired) {
    await removeContainer(id, command);
  }
}

async function removeContainer(id, command = dockerCommand) {
  try {
    await command(['rm', '-f', id], { timeout: 6000 });
  } catch (error) {
    if (!/no such container/i.test(error.stderr ?? '')) throw error;
  }
}

async function removeOwnedAnalyzers(command = dockerCommand) {
  const ids = await command(['ps', '-aq', '--filter', `label=${ownerLabel}=${owner}`]);
  const removals = await Promise.allSettled(ids.split(/\r?\n/).filter(id => /^[a-f0-9]{12,64}$/.test(id))
    .map(id => removeContainer(id, command)));
  const errors = removals.filter(result => result.status === 'rejected').map(result => result.reason);
  if (errors.length) throw new AggregateError(errors, 'Could not remove all owned analyzer containers.');
}

function runAnalyzerContainer(image, args, { mount, signal, timeout, maxOutput = maxResultBytes, checkpoints } = {}) {
  validateImage(image);
  signal?.throwIfAborted();
  const limits = analyzerLimits();
  const environment = mount ? budgetEnvironment(checkpoints) : [];
  const name = 'cockpit-native-' + randomUUID();
  const started = Math.floor(Date.now() / 1000);
  const deadline = timeout ?? limits.timeout;
  const expiry = Date.now() + deadline + 30_000;
  // Workspace analysis reserves its slot before copying source. Readiness has no source to copy.
  const release = mount ? undefined : reserveAnalyzerSlot();
  return new Promise((resolve, reject) => {
    const child = spawn('docker', [
      'run', '--rm', '--pull=never', '--name', name, '--label', `${expiryLabel}=${expiry}`, '--label', `${ownerLabel}=${owner}`,
      '--network=none', '--read-only', '--cap-drop=ALL', '--security-opt=no-new-privileges',
      '--log-driver=none', '--memory', limits.memory, '--memory-swap', limits.memory,
      '--pids-limit', limits.pids, '--cpus', limits.cpus,
      '--user=65532:65532', '--tmpfs', '/tmp:rw,nosuid,nodev,size=256m',
      '--env', 'HOME=/tmp', '--env', 'TMPDIR=/tmp',
      ...environment,
      ...(mount ? ['--mount', mount, '--workdir', '/workspace'] : ['--workdir', '/tmp']), image, ...args
    ], { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks = [];
    let size = 0;
    const outputLimit = checkpoints ? Math.min(maxOutput, nativeResultByteLimit) : maxOutput;
    const diagnostics = [];
    let stderr = 0;
    let failure;
    let remove;
    let closed = false;
    function stop(error) {
      if (failure || closed) return;
      failure = error;
      remove = removeContainer(name).then(() => true, cause => {
        console.error('Could not stop an analyzer container.', cause);
        return false;
      }).finally(() => child.kill());
    }
    const abort = () => stop(signal.reason ?? new Error('Native analysis was canceled.'));
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    const timer = setTimeout(() => stop(new NativeRuntimeError('analyzer_timeout', 'The isolated analyzer timed out.')), deadline);
    child.stdout.on('data', chunk => {
      if (failure) return;
      const available = outputLimit - size;
      chunks.push(chunk.subarray(0, available));
      size += Math.min(available, chunk.length);
      if (chunk.length > available) stop(new NativeRuntimeError('analyzer_output_limit', 'The isolated analyzer exceeded the JSON output limit.'));
    });
    child.stderr.on('data', chunk => {
      if (stderr < maxStderr) diagnostics.push(chunk.subarray(0, maxStderr - stderr));
      stderr += chunk.length;
      if (stderr > maxStderr) stop(new NativeRuntimeError('analyzer_output_limit', 'The isolated analyzer exceeded the diagnostic output limit.'));
    });
    child.on('error', error => {
      failure ??= error.code === 'ENOENT'
        ? new NativeRuntimeError('docker_executable_missing', 'The Docker executable is unavailable. Check that docker is on PATH.', { cause: error })
        : new NativeRuntimeError('image_start_failed', 'Docker could not launch the isolated analyzer.', { cause: error });
    });
    let exit;
    child.once('exit', (code, signal) => { exit = { code, signal }; });
    async function finish(code, exitSignal) {
      closed = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      // The Docker client can be canceled while the daemon is still creating the container.
      if (remove) {
        await remove;
        await removeContainer(name).catch(cause => console.error('Analyzer container cleanup failed.', cause));
      }
      const bytes = Buffer.concat(chunks, size);
      const cause = Object.assign(new Error('The Docker analyzer process stopped.'), {
        ...(exit ?? { code, signal: exitSignal }), stderr: Buffer.concat(diagnostics).toString('utf8')
      });
      if (signal?.aborted) return reject(signal.reason ?? failure);
      if (!failure && code === 0 && size) return resolve(checkpoints ? { bytes } : bytes);
      if (code === 125 || code === 126 || code === 127) failure ??= new NativeRuntimeError('image_start_failed',
        'Docker could not start the configured local analyzer image. Check its entry point and Docker mount access.', { cause });
      const oom = !failure && code === 137 && await containerOom(name, started);
      if (checkpoints && bytes.subarray(0, 21).toString() === '{"frame":"structural"' && bytes.includes(10)) {
        const interruption = failure?.code === 'analyzer_timeout' ? 'deadline'
          : oom ? 'memory' : 'error';
        if (signal?.aborted) return reject(signal.reason);
        return resolve({ bytes, interruption });
      }
      if (failure) return reject(failure);
      if (code === 137 || exitSignal === 'SIGKILL') return reject(new NativeRuntimeError(oom ? 'analyzer_memory_limit' : 'analyzer_killed',
        oom ? 'The isolated analyzer exceeded its memory limit.' : 'The isolated analyzer was killed.', { cause }));
      if (code !== 0) return reject(new NativeRuntimeError('analyzer_execution_failed', 'The isolated analyzer exited unsuccessfully.', { cause }));
      reject(new NativeRuntimeError('analyzer_output_invalid', 'The isolated analyzer returned an empty JSON result.'));
    }
    child.once('close', (code, signal) => { void finish(code, signal).catch(reject); });
  }).finally(release);
}

async function snapshot(root, signal, copyTo, language) {
  const hashes = new Map();
  const pending = [{ directory: '', metadataOnly: false, vendor: false }];
  let entries = 0;
  let size = 0;

  async function makeDirectory(relative) {
    if (!copyTo || !relative) return;
    const destination = path.join(copyTo, relative);
    await fs.mkdir(destination);
    await fs.chmod(destination, 0o755);
  }

  async function capture(relative) {
    const file = await fs.open(path.join(root, relative), 'r');
    try {
      const stat = await file.stat();
      if (!stat.isFile() || size + stat.size > maxSnapshotBytes) {
        throw new Error('The analyzer snapshot exceeds the source byte limit.');
      }
      const bytes = Buffer.alloc(stat.size);
      const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
      if (bytesRead !== stat.size || (await file.stat()).size !== stat.size) {
        throw new Error('The source snapshot changed during analysis.');
      }
      size += bytes.length;
      hashes.set(relative, createHash('sha256').update(bytes).digest('hex'));
      if (copyTo) {
        const target = path.join(copyTo, relative);
        await fs.writeFile(target, bytes, { flag: 'wx' });
        await fs.chmod(target, 0o644);
      }
    } finally {
      await file.close();
    }
  }

  while (pending.length) {
    const { directory, metadataOnly, vendor } = pending.pop();
    const files = await fs.opendir(path.join(root, directory));
    await makeDirectory(directory);
    for await (const entry of files) {
      signal?.throwIfAborted();
      if (++entries > maxSnapshotEntries) throw new Error('The analyzer snapshot exceeds the entry limit.');
      const lower = entry.name.toLowerCase();
      // The analyzer sees only the captured tree, with no Git metadata, old SCIP artifacts, or symlinks.
      if (lower === '.git' || /\.scip$/i.test(lower)) continue;
      const relative = directory ? directory + '/' + entry.name : entry.name;
      if (entry.isDirectory()) {
        if (!vendor && !metadataOnly && entry.name === 'vendor' &&
          (await fs.lstat(path.join(root, relative, 'modules.txt')).catch(error => {
            if (error.code !== 'ENOENT') throw error;
          }))?.isFile()) {
          if (language === 'go') pending.push({ directory: relative, vendor: true, metadataOnly: false });
          continue;
        }
        // Preserve Clang metadata while leaving generated build artifacts outside the snapshot.
        if (vendor || lower === 'build' || !EXCLUDED_DIRECTORIES.has(lower)) {
          pending.push({ directory: relative, vendor, metadataOnly: !vendor && (metadataOnly || lower === 'build') });
        }
        continue;
      }
      if (!entry.isFile()) continue;
      if (vendor || (metadataOnly ? entry.name === 'compile_commands.json' : isAnalysisInput(entry.name))) await capture(relative);
    }
  }
  return hashes;
}

/** Images are provisioned by the operator. Older images return a single JSON result. */
function nativeProvider(outputDir) {
  let attempts = 0;
  return async (root, language, signal) => {
    signal?.throwIfAborted();
    const readiness = await readyImage(process.env.COCKPIT_ANALYZER_IMAGE);
    signal?.throwIfAborted();
    if (readiness.status !== 'ready') throw new NativeRuntimeError(readiness.code, readiness.message, { cause: readiness.cause });
    const { image } = readiness;
    if (++attempts > 4) throw new NativeRuntimeError('analyzer_limit', 'The workspace reached its native analyzer run limit.');
    if (!path.isAbsolute(root) || !path.isAbsolute(outputDir) || /[,"\r\n]/.test(outputDir)) {
      throw new Error('The workspace path is incompatible with the isolated analyzer mount.');
    }

    const release = await waitForAnalyzerSlot(signal);
    let captured;
    try {
      captured = await fs.mkdtemp(path.join(outputDir, 'snapshot-'));
      await fs.chmod(captured, 0o755);
      const sourceHashes = await snapshot(root, signal, captured, language);
      signal?.throwIfAborted();
      const mount = 'type=bind,src=' + captured + ',dst=/workspace,readonly';
      let output;
      try {
        const checkpoints = language === 'python' || language === 'java';
        output = await runAnalyzerContainer(image, [language, '/workspace'], { mount, signal, checkpoints });
      } catch (error) {
        if (error.code === 'image_start_failed' && !signal?.aborted) await requireLocalImage(image);
        throw error;
      }
      signal?.throwIfAborted();
      const current = await snapshot(root, signal, undefined, language);
      if (current.size !== sourceHashes.size || [...sourceHashes].some(([name, hash]) => current.get(name) !== hash)) {
        throw new Error('The source snapshot changed during analysis.');
      }
      return { ...(Buffer.isBuffer(output) ? { bytes: output } : output), sourceHashes };
    } finally {
      try {
        if (captured) await fs.rm(captured, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
      } finally { release(); }
    }
  };
}

module.exports = { nativeProvider, runAnalyzerContainer, removeExpiredAnalyzers, removeOwnedAnalyzers, validateAnalyzerConfig };

