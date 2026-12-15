const fs = require('node:fs/promises');
const path = require('node:path');
const { EXCLUDED_DIRECTORIES, isAnalysisInput } = require('@cockpit/core');
const { CockpitError } = require('./errors');

function safeRelative(file) {
  // eslint-disable-next-line no-control-regex -- Keep control characters out of public error details.
  return file.length <= 384 && !/[\\:\x00-\x1f\x7f]/.test(file) &&
    file.split('/').every(part => part && part !== '.' && part !== '..');
}

function sourceSizeError(resource, measuredBytes, limitBytes, contributors, localFolder = false) {
  const message = {
    pack: 'The Git download exceeds the pack limit.',
    checkout: 'The checked-out repository exceeds the size limit.',
    archive: 'The expanded ZIP archive exceeds the size limit.',
    supported: 'The supported source and configuration files exceed the size limit.',
    transport: 'The upload exceeds the transport limit.'
  }[resource];
  return new CockpitError('repository_too_large', {
    message,
    ...(localFolder && { hint: 'Try local folder analysis.' }),
    details: {
      resource, measuredBytes, limitBytes, localFolder,
      largest: contributors.filter(({ path }) => safeRelative(path))
        .sort((a, b) => b.bytes - a.bytes || a.path.localeCompare(b.path)).slice(0, 3)
    }
  });
}

async function listFiles(root, signal, includeDirectory = (_prefix, entry) => entry !== '.git') {
  const files = [];
  async function visit(relative) {
    const children = await fs.readdir(path.join(root, relative), { withFileTypes: true }).catch(error => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    for (const entry of children) {
      signal.throwIfAborted();
      const filename = relative ? relative + '/' + entry.name : entry.name;
      if (entry.isDirectory() && includeDirectory(relative, entry.name)) await visit(filename);
      else if (entry.isFile()) {
        const stat = await fs.lstat(path.join(root, filename)).catch(error => {
          if (error.code !== 'ENOENT') throw error;
        });
        if (stat?.isFile()) files.push({ path: filename, bytes: stat.size });
      }
    }
  }
  await visit('');
  return files;
}

async function binary(pathname) {
  const file = await fs.open(pathname, 'r');
  try {
    const sample = Buffer.alloc(8192);
    const { bytesRead } = await file.read(sample, 0, sample.length, 0);
    const bytes = sample.subarray(0, bytesRead);
    if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)) {
      const encoding = bytes[0] === 0xff ? 'utf-16le' : 'utf-16be';
      return new TextDecoder(encoding).decode(bytes).includes('\0');
    }
    return bytes.includes(0);
  } finally {
    await file.close();
  }
}

async function measureSupported(root, { maxBytes, signal, onExcluded, localFolder }) {
  const candidates = await listFiles(root, signal, (_prefix, directory) =>
    directory.toLowerCase() === 'build' || !EXCLUDED_DIRECTORIES.has(directory.toLowerCase()));
  const supported = [];
  for (const item of candidates) {
    signal.throwIfAborted();
    const parts = item.path.split('/');
    const name = parts.pop();
    if (parts.some(part => part.toLowerCase() === 'build') && name !== 'compile_commands.json') continue;
    if (!isAnalysisInput(name) && !(name === 'modules.txt' && parts.at(-1) === 'vendor')) continue;
    const absolute = path.join(root, ...item.path.split('/'));
    if (await binary(absolute)) {
      await fs.unlink(absolute);
      onExcluded?.('binary', item.path);
    } else supported.push(item);
  }
  const bytes = supported.reduce((total, file) => total + file.bytes, 0);
  if (bytes > maxBytes) throw sourceSizeError('supported', bytes, maxBytes, supported, localFolder);
  return { bytes, files: supported.length };
}

module.exports = { measureSupported, listFiles, sourceSizeError };
