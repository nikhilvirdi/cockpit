const { execFile, spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { IngestionError } = require('./ingestion');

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
      '-c', 'core.symlinks=false', '-c', 'credential.helper=', '-c', 'credential.interactive=false', ...args
    ], {
      cwd, shell: false, windowsHide: true, detached: !windows, stdio: ['ignore', 'pipe', 'ignore'],
      env: { ...env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: windows ? 'NUL' : os.devNull,
        GIT_TERMINAL_PROMPT: '0', GIT_TEMPLATE_DIR: '', GIT_LFS_SKIP_SMUDGE: '1' }
    });
    const chunks = [];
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
      if (bytes > 64 * 1024 * 1024) stop(new IngestionError(413, 'Git repository metadata exceeds the maximum size.'));
      else chunks.push(chunk);
    });
    child.on('error', failure => {
      error ??= failure.code === 'ENOENT'
        ? new IngestionError(503, 'The Git executable is unavailable. Install Git and make sure it is on PATH.') : failure;
    });
    child.on('close', async code => {
      signal.removeEventListener('abort', abort);
      await stopping;
      if (error) reject(error);
      else if (code !== 0) reject(new IngestionError(422, 'Failed to clone repository. Ensure the repository exists and is public.'));
      else resolve(Buffer.concat(chunks, bytes).toString('utf8'));
    });
  });
}

async function cloneRepository(url, target, { signal, maxFiles, maxBytes, timeoutMs, onExcluded }) {
  const controller = new AbortController();
  const combined = AbortSignal.any([signal, controller.signal, AbortSignal.timeout(timeoutMs)]);
  // A shallow clone can still download a large pack before the tree can be inspected.
  const packDirectory = path.join(target, '.git', 'objects', 'pack');
  let timer;
  let watching = true;
  async function checkPack() {
    const names = await fs.readdir(packDirectory).catch(error => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    let bytes = 0;
    for (const name of names) {
      const stat = await fs.stat(path.join(packDirectory, name)).catch(error => {
        if (error.code !== 'ENOENT') throw error;
      });
      bytes += stat?.size ?? 0;
    }
    if (bytes > 2 * maxBytes) throw new IngestionError(413, 'Git repository pack exceeds the maximum size.');
  }
  async function watchPack() {
    try { await checkPack(); } catch (error) { controller.abort(error); }
    if (watching && !combined.aborted) timer = setTimeout(watchPack, 200);
  }
  timer = setTimeout(watchPack, 200);
  try {
    await runGit(['clone', '--depth', '1', '--no-tags', '--single-branch', '--no-checkout', '--no-recurse-submodules', '--', url, target], os.tmpdir(), combined);
    await checkPack();
  } catch (error) {
    if (error.message?.includes('No space left on device') || error.code === 'ENOSPC') {
      throw new IngestionError(507, 'Insufficient disk space available for cloning repository.');
    }
    throw error;
  } finally {
    watching = false;
    clearTimeout(timer);
  }

  const tree = await runGit(['ls-tree', '-rlz', 'HEAD'], target, combined);
  const entries = tree.split('\0');
  entries.pop();
  if (entries.length > maxFiles) throw new IngestionError(413, `Repository contains too many files (${maxFiles} limit).`);
  let bytes = 0;
  const links = [];
  for (const entry of entries) {
    const separator = entry.indexOf('\t');
    const [mode, type, , size] = entry.slice(0, separator).split(/ +/);
    const name = entry.slice(separator + 1);
    if (type === 'blob') bytes += Number(size);
    if (mode === '120000') links.push(name);
  }
  if (!Number.isFinite(bytes) || bytes > maxBytes) throw new IngestionError(413, 'Expanded repository exceeds the maximum size limit.');
  try {
    await runGit(['checkout', '--detach', '--quiet', '--no-recurse-submodules', 'HEAD'], target, combined);
  } catch (checkoutError) {
    if (checkoutError.message?.includes('No space left on device') || checkoutError.code === 'ENOSPC') {
      throw new IngestionError(507, 'Insufficient disk space available for checkout.');
    }
    throw checkoutError;
  }
  for (const file of links) {
    combined.throwIfAborted();
    const name = path.resolve(target, file);
    if (!name.startsWith(target + path.sep)) throw new IngestionError(422, 'The repository contains an unsafe path.');
    await fs.unlink(name).catch(() => {});
    onExcluded?.('symlink', file);
  }
  const commit = (await runGit(['rev-parse', '--verify', 'HEAD'], target, combined)).trim();
  // Free disk space immediately: remove .git directory and pack files after checkout
  await fs.rm(path.join(target, '.git'), { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch(() => {});
  return commit;
}

module.exports = { cloneRepository, runGit };
