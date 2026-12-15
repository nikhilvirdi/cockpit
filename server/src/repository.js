const { execFile, spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { CockpitError } = require('./errors');
const { listFiles, sourceSizeError } = require('./input-size');

function runGit(args, cwd, signal) {
  signal.throwIfAborted();
  const windows = process.platform === 'win32';
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  return new Promise((resolve, reject) => {
    const child = spawn('git', [
      '-c', 'protocol.allow=never', '-c', 'protocol.https.allow=always',
      '-c', 'http.followRedirects=false', '-c', 'http.lowSpeedLimit=1', '-c', 'http.lowSpeedTime=10',
      '-c', `core.hooksPath=${windows ? 'NUL' : os.devNull}`, '-c', 'core.fsmonitor=false',
      '-c', 'submodule.recurse=false', '-c', 'filter.lfs.process=', '-c', 'filter.lfs.smudge=', '-c', 'filter.lfs.required=false',
      '-c', 'core.symlinks=false', '-c', 'core.autocrlf=false', '-c', 'credential.helper=', '-c', 'credential.interactive=false', ...args
    ], {
      cwd, shell: false, windowsHide: true, detached: !windows, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: windows ? 'NUL' : os.devNull,
        GIT_TERMINAL_PROMPT: '0', GIT_TEMPLATE_DIR: '', GIT_LFS_SKIP_SMUDGE: '1' }
    });
    const chunks = [];
    const diagnostics = [];
    let diagnosticBytes = 0;
    let bytes = 0;
    let error;
    let stopping;
    function stop(reason) {
      if (stopping || error) return;
      error = reason;
      if (!child.pid) return;
      if (windows) {
        stopping = new Promise(done => {
          execFile('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 5000 },
            failure => { if (failure) child.kill(); done(); });
        });
      } else {
        try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill(); }
      }
    }
    const abort = () => stop(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    child.stdout.on('data', chunk => {
      if (error) return;
      bytes += chunk.length;
      if (bytes > 64 * 1024 * 1024) stop(new CockpitError('repository_too_large', {
        message: 'The repository metadata exceeds the size limit.'
      }));
      else chunks.push(chunk);
    });
    child.stderr.on('data', chunk => {
      const saved = chunk.subarray(0, Math.max(0, 64 * 1024 - diagnosticBytes));
      if (saved.length) diagnostics.push(saved);
      diagnosticBytes += saved.length;
    });
    child.on('error', failure => {
      error ??= failure.code === 'ENOENT'
        ? new CockpitError('git_unavailable', { cause: failure }) : failure;
    });
    child.on('close', async code => {
      signal.removeEventListener('abort', abort);
      await stopping;
      if (error) reject(error);
      else if (code !== 0) {
        const stderr = Buffer.concat(diagnostics).toString('utf8');
        const cause = Object.assign(new Error('The Git process exited unsuccessfully.'), { exitCode: code, stderr });
        reject(new CockpitError(args[0] === 'clone' ? 'repository_not_found' : 'internal_error', { cause }));
      }
      else resolve(Buffer.concat(chunks, bytes).toString('utf8'));
    });
  });
}

async function cloneRepository(url, target, { signal, maxFiles, maxRawBytes, timeoutMs, onExcluded }) {
  const controller = new AbortController();
  const deadline = new AbortController();
  const timeout = setTimeout(() => deadline.abort(new CockpitError('clone_timeout')), timeoutMs);
  const combined = AbortSignal.any([signal, controller.signal, deadline.signal]);
  try {
    return await acquireRepository(url, target, { combined, controller, maxFiles, maxRawBytes, onExcluded });
  } finally {
    clearTimeout(timeout);
  }
}

async function monitorDisk(check, work, controller, signal) {
  let inProgress;
  let watching = true;
  let timer = setTimeout(poll, 200);
  function poll() {
    inProgress = check().catch(error => {
      if (watching) controller.abort(error);
    });
    void inProgress.then(() => {
      if (watching && !signal.aborted) timer = setTimeout(poll, 200);
    });
  }
  try {
    await work();
    await inProgress;
    signal.throwIfAborted();
    await check();
  } finally {
    watching = false;
    clearTimeout(timer);
    await inProgress;
  }
}

async function acquireRepository(url, target, { combined, controller, maxFiles, maxRawBytes, onExcluded }) {
  function checkBytes(resource, files) {
    const bytes = files.reduce((total, file) => total + file.bytes, 0);
    if (!Number.isSafeInteger(bytes)) throw new CockpitError('repository_too_large', { hint: 'Try local folder analysis.' });
    if (bytes > maxRawBytes) throw sourceSizeError(resource, bytes, maxRawBytes, resource === 'pack' ? [] : files, true);
  }
  const packDirectory = path.join(target, '.git', 'objects', 'pack');
  await monitorDisk(async () => checkBytes('pack', await listFiles(packDirectory, combined)),
    () => runGit(['clone', '--depth', '1', '--no-tags', '--single-branch', '--no-checkout', '--no-recurse-submodules', '--', url, target],
      os.tmpdir(), combined), controller, combined);

  const tree = await runGit(['ls-tree', '-rlz', 'HEAD'], target, combined);
  const entries = tree.split('\0');
  entries.pop();
  if (entries.length > maxFiles) throw new CockpitError('too_many_files', { details: { count: entries.length, limit: maxFiles } });
  const blobs = [];
  const links = [];
  for (const entry of entries) {
    const separator = entry.indexOf('\t');
    const [mode, type, , size] = entry.slice(0, separator).split(/ +/);
    const name = entry.slice(separator + 1);
    if (type === 'blob') blobs.push({ path: name, bytes: Number(size) });
    if (mode === '120000') links.push(name);
  }
  checkBytes('checkout', blobs);
  await monitorDisk(async () => checkBytes('checkout', await listFiles(target, combined)),
    () => runGit(['checkout', '--detach', '--quiet', '--no-recurse-submodules', 'HEAD'], target, combined), controller, combined);
  for (const file of links) {
    combined.throwIfAborted();
    const name = path.resolve(target, file);
    if (!name.startsWith(target + path.sep)) throw new CockpitError('invalid_request', { message: 'The repository contains an unsafe path.' });
    await fs.unlink(name);
    onExcluded?.('symlink', file);
  }
  const commit = (await runGit(['rev-parse', '--verify', 'HEAD'], target, combined)).trim();
  // Free disk space immediately: remove .git directory and pack files after checkout
  await fs.rm(path.join(target, '.git'), { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  return commit;
}

module.exports = { cloneRepository, runGit };
