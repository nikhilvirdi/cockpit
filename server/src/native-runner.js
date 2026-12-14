const { spawn, execFile } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { NativeRuntimeError, validateImage, requireLocalImage, createNativeReadiness } = require('./docker-runtime');
const { positiveLimit } = require('./ingestion');
const { EXCLUDED_DIRECTORIES, isAnalysisInput } = require('@cockpit/core');

const maxResultBytes = Number(process.env.MAX_RESULT_BYTES) || (64 * 1024 * 1024);
const maxStderr = 128 * 1024;
const maxSnapshotBytes = Number(process.env.MAX_SNAPSHOT_BYTES) || (500 * 1024 * 1024);
const maxSnapshotEntries = Number(process.env.MAX_SNAPSHOT_ENTRIES) || 200000;
let running = 0;
const readyImage = createNativeReadiness(async reference => (await requireLocalImage(validateImage(reference))).Id);

function reserveAnalyzerSlot() {
  if (running >= 2) throw new NativeRuntimeError('analyzer_busy',
    'Native analysis capacity is busy. Retry when other analyses have finished.');
  running++;
  return () => { running--; };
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

function runAnalyzerContainer(image, args, { mount, signal, timeout, maxOutput = maxResultBytes } = {}) {
  validateImage(image);
  signal?.throwIfAborted();
  const limits = analyzerLimits();
  const name = 'cockpit-native-' + randomUUID();
  // Workspace analysis reserves its slot before copying source. Readiness has no source to copy.
  const release = mount ? undefined : reserveAnalyzerSlot();
  return new Promise((resolve, reject) => {
    const child = spawn('docker', [
      'run', '--rm', '--pull=never', '--name', name,
      '--network=none', '--read-only', '--cap-drop=ALL', '--security-opt=no-new-privileges',
      '--log-driver=none', '--memory', limits.memory, '--memory-swap', limits.memory,
      '--pids-limit', limits.pids, '--cpus', limits.cpus,
      '--user=65532:65532', '--tmpfs', '/tmp:rw,nosuid,nodev,size=256m',
      '--env', 'HOME=/tmp', '--env', 'TMPDIR=/tmp',
      ...(mount ? ['--mount', mount, '--workdir', '/workspace'] : ['--workdir', '/tmp']), image, ...args
    ], { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks = [];
    let size = 0;
    let stderr = 0;
    let failure;
    let remove;
    let closed = false;
    const removeContainer = () => new Promise(resolve => {
      execFile('docker', ['rm', '-f', name], { timeout: 6000, windowsHide: true }, error => resolve(!error));
    });
    function stop(error) {
      if (failure || closed) return;
      failure = error;
      remove = removeContainer().then(removed => {
        child.kill();
        return removed;
      });
    }
    const abort = () => stop(signal.reason ?? new Error('Native analysis was canceled.'));
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    const timer = setTimeout(() => stop(new NativeRuntimeError('analyzer_timeout', 'The isolated analyzer timed out.')), timeout ?? limits.timeout);
    child.stdout.on('data', chunk => {
      size += chunk.length;
      if (size > maxOutput) stop(new NativeRuntimeError('analyzer_output_limit', 'The isolated analyzer exceeded the JSON output limit.'));
      else if (!failure) chunks.push(chunk);
    });
    child.stderr.on('data', chunk => {
      stderr += chunk.length;
      if (stderr > maxStderr) stop(new NativeRuntimeError('analyzer_output_limit', 'The isolated analyzer exceeded the diagnostic output limit.'));
    });
    child.on('error', error => {
      failure ??= error.code === 'ENOENT'
        ? new NativeRuntimeError('docker_executable_missing', 'The Docker executable is unavailable. Check that docker is on PATH.')
        : new NativeRuntimeError('image_start_failed', 'Docker could not launch the isolated analyzer.');
    });
    child.on('close', async code => {
      closed = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      // The Docker client can be canceled while the daemon is still creating the container.
      if (remove && !await remove) await removeContainer();
      if (failure) reject(failure);
      else if (code === 125 || code === 126 || code === 127) reject(new NativeRuntimeError('image_start_failed',
        'Docker could not start the configured local analyzer image. Check its entry point and Docker mount access.'));
      else if (code === 137) reject(new NativeRuntimeError('analyzer_execution_failed',
        'The isolated analyzer was killed (exit 137). It may have reached its memory limit.'));
      else if (code !== 0) reject(new NativeRuntimeError('analyzer_execution_failed', 'The isolated analyzer exited unsuccessfully.'));
      else if (!size) reject(new NativeRuntimeError('analyzer_output_invalid', 'The isolated analyzer returned an empty JSON result.'));
      else resolve(Buffer.concat(chunks, size));
    });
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

/** Images are provisioned by the operator. They write one JSON result to stdout. */
function nativeProvider(outputDir) {
  let attempts = 0;
  return async (root, language, signal) => {
    signal?.throwIfAborted();
    const readiness = await readyImage(process.env.COCKPIT_ANALYZER_IMAGE);
    signal?.throwIfAborted();
    if (readiness.status !== 'ready') throw new NativeRuntimeError(readiness.code, readiness.message);
    const { image } = readiness;
    if (++attempts > 4) throw new NativeRuntimeError('analyzer_limit', 'The workspace reached its native analyzer run limit.');
    if (!path.isAbsolute(root) || !path.isAbsolute(outputDir) || /[,"\r\n]/.test(outputDir)) {
      throw new Error('The workspace path is incompatible with the isolated analyzer mount.');
    }

    const release = reserveAnalyzerSlot();
    let captured;
    try {
      captured = await fs.mkdtemp(path.join(outputDir, 'snapshot-'));
      await fs.chmod(captured, 0o755);
      const sourceHashes = await snapshot(root, signal, captured, language);
      signal?.throwIfAborted();
      const mount = 'type=bind,src=' + captured + ',dst=/workspace,readonly';
      let output;
      try {
        output = await runAnalyzerContainer(image, [language, '/workspace'], { mount, signal });
      } catch (error) {
        if (error.code === 'image_start_failed' && !signal?.aborted) await requireLocalImage(image);
        throw error;
      }
      signal?.throwIfAborted();
      const current = await snapshot(root, signal, undefined, language);
      if (current.size !== sourceHashes.size || [...sourceHashes].some(([name, hash]) => current.get(name) !== hash)) {
        throw new Error('The source snapshot changed during analysis.');
      }
      return { bytes: output, sourceHashes };
    } finally {
      release();
      if (captured) await fs.rm(captured, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    }
  };
}

module.exports = { nativeProvider, runAnalyzerContainer };

