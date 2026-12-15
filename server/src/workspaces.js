const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

function createWorkspace(kind) {
  return fs.mkdtemp(path.join(os.tmpdir(), `cockpit-${kind}-owned-${process.pid}-`));
}

async function removeWorkspace(directory) {
  if (directory) await fs.rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}

async function reapWorkspaces() {
  const root = os.tmpdir();
  for (const entry of await fs.readdir(root, { withFileTypes: true })) {
    const owner = /^cockpit-(?:repo|upload|native|bundle)-owned-(\d+)-[a-z0-9]{6}$/i.exec(entry.name);
    if (!entry.isDirectory() || !owner) continue;
    try {
      process.kill(Number(owner[1]), 0);
    } catch (error) {
      if (error.code !== 'ESRCH') continue;
      const directory = path.join(root, entry.name);
      const stat = await fs.lstat(directory).catch(error => {
        if (error.code !== 'ENOENT') throw error;
      });
      if (stat?.isDirectory() && (!process.getuid || stat.uid === process.getuid())) await removeWorkspace(directory);
    }
  }
}

module.exports = { createWorkspace, removeWorkspace, reapWorkspaces };
