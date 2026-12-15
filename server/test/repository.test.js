const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { runGit } = require('../src/repository');

test('checkout uses explicit Git acquisition safeguards', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cockpit-git-config-'));
  try {
    const signal = AbortSignal.timeout(8000);
    const read = async key => (await runGit(['config', '--get', key], root, signal)).trim();
    const expected = {
      'protocol.allow': 'never', 'protocol.https.allow': 'always', 'http.followRedirects': 'false',
      'core.hooksPath': process.platform === 'win32' ? 'NUL' : '/dev/null', 'core.fsmonitor': 'false',
      'submodule.recurse': 'false', 'filter.lfs.process': '', 'filter.lfs.smudge': '', 'filter.lfs.required': 'false',
    };
    for (const [key, value] of Object.entries(expected)) assert.equal(await read(key), value, key);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('canceling Git terminates its subprocess tree before acquisition returns', { timeout: 20000 }, async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cockpit-git-test-'));
  const controller = new AbortController();
  await fs.writeFile(path.join(root, 'hold.cjs'), `
    const fs = require('node:fs');
    const { spawn } = require('node:child_process');
    if (!process.argv[2]) spawn(process.execPath, [__filename, 'descendant'], { stdio: 'inherit' });
    fs.writeFileSync(require('node:path').join(__dirname, process.argv[2] || 'parent'), String(process.pid));
    setInterval(() => {}, 1000);
  `);
  const script = path.join(root, 'hold.cjs').split(path.sep).join('/').replace(/'/g, "'\\''");
  const stopped = runGit(['-c', `alias.cockpit-hold=!node '${script}'`, 'cockpit-hold'], root, controller.signal)
    .then(() => undefined, error => error);
  try {
    const pids = [];
    for (const file of ['parent', 'descendant']) {
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        const text = await fs.readFile(path.join(root, file), 'utf8').catch(error => {
          if (error.code !== 'ENOENT') throw error;
        });
        if (text) { pids.push(Number(text)); break; }
        await new Promise(resolve => setTimeout(resolve, 25));
      }
    }
    assert.equal(pids.length, 2);
    controller.abort();
    assert.equal((await stopped)?.name, 'AbortError');
    for (const pid of pids) {
      if (process.platform === 'linux') {
        const state = await fs.readFile(`/proc/${pid}/stat`, 'utf8').catch(error => {
          // Linux may report ESRCH when the process exits after the file is opened.
          if (error.code !== 'ENOENT' && error.code !== 'ESRCH') throw error;
        });
        // A terminated orphan can still be visible until init reaps it.
        if (state?.split(') ')[1]?.startsWith('Z ')) continue;
      }
      assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
    }
  } finally {
    controller.abort();
    await stopped;
    await fs.rm(root, { recursive: true, force: true });
  }
});
