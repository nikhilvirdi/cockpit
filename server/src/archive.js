const { once } = require('node:events');
const { createWriteStream } = require('node:fs');
const { mkdir } = require('node:fs/promises');
const path = require('node:path');
const { Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { crc32 } = require('node:zlib');
const { openPromise, getFileNameLowLevel, validateFileName } = require('yauzl');
const { CockpitError } = require('./errors');
const { sourceSizeError } = require('./input-size');

const MAX_PATH_DEPTH = 64;

function suspiciousCompression(expanded, packed) {
  return expanded > 8 * 1024 * 1024 && expanded > 1000 * packed;
}

function outputPath(entry, target, directory) {
  const name = directory ? entry.fileName.slice(0, -1) : entry.fileName;
  const parts = name.split('/');
  const type = (entry.externalFileAttributes >>> 16) & 0o170000;
  if (parts.length > MAX_PATH_DEPTH) throw new CockpitError('unsafe_archive', {
    status: 413, message: 'A ZIP entry exceeds the maximum path depth.'
  });
  if ((type !== 0 && type !== (directory ? 0o040000 : 0o100000))
    // eslint-disable-next-line no-control-regex -- Reject control characters in archive names.
    || parts.some(part => !part || /[. ]$|[<>:"|?*\x00-\x1f]/.test(part)
      || /^(con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])(?:[ .]|$)/i.test(part))) {
    throw new CockpitError('unsafe_archive');
  }
  return path.join(target, ...parts);
}

async function extractZip(archive, target, { maxRawBytes, maxFiles, signal }) {
  signal.throwIfAborted();
  try {
    const zip = await openPromise(archive, { autoClose: false, decodeStrings: false });
    try {
      if (zip.entryCount > maxFiles) throw new CockpitError('too_many_files', { details: { count: zip.entryCount, limit: maxFiles } });
      let bytes = 0;
      let compressed = 0;
      let declared = 0;
      const extracted = [];
      for await (const entry of zip.eachEntry()) {
        signal.throwIfAborted();
        entry.fileName = getFileNameLowLevel(entry.generalPurposeBitFlag, entry.fileName, entry.extraFields, true);
        if (validateFileName(entry.fileName)) throw new CockpitError('unsafe_archive');
        const directory = entry.fileName.endsWith('/');
        const file = outputPath(entry, target, directory);
        declared += entry.uncompressedSize;
        compressed += entry.compressedSize;
        if (suspiciousCompression(entry.uncompressedSize, entry.compressedSize) || suspiciousCompression(declared, compressed)) {
          throw new CockpitError('unsafe_archive', { message: 'The ZIP archive exceeds the compression ratio limit.' });
        }
        if (directory) {
          if (entry.uncompressedSize !== 0) throw new CockpitError('invalid_archive', { message: 'A ZIP directory contains file data.' });
          await mkdir(file, { recursive: true });
          continue;
        }

        await mkdir(path.dirname(file), { recursive: true });
        const input = await zip.openReadStreamPromise(entry);
        const item = { path: entry.fileName, bytes: 0 };
        extracted.push(item);
        let checksum = 0;
        const verify = new Transform({
          transform(chunk, _encoding, callback) {
            item.bytes += chunk.length;
            bytes += chunk.length;
            if (bytes > maxRawBytes) return callback(sourceSizeError('archive', bytes, maxRawBytes, extracted));
            checksum = crc32(chunk, checksum);
            callback(null, chunk);
          },
          flush(callback) {
            callback(checksum === entry.crc32 ? undefined : new CockpitError('invalid_archive', { message: 'A ZIP entry failed its checksum.' }));
          }
        });
        await pipeline(input, verify, createWriteStream(file, { flags: 'wx' }), { signal });
      }
    } finally {
      const closed = once(zip, 'close');
      zip.close();
      await closed;
    }
  } catch (error) {
    if (signal.aborted || error instanceof CockpitError) throw error;
    if (error.code === 'ENOSPC') {
      throw new CockpitError('internal_error', { status: 507, cause: error });
    }
    throw new CockpitError('invalid_archive', { cause: error });
  }
}

module.exports = { extractZip };
