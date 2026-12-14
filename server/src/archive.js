const { once } = require('node:events');
const { createWriteStream } = require('node:fs');
const { mkdir } = require('node:fs/promises');
const path = require('node:path');
const { Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { crc32 } = require('node:zlib');
const { openPromise } = require('yauzl');
const { IngestionError } = require('./ingestion');

const MAX_PATH_DEPTH = 64;

function suspiciousCompression(expanded, packed) {
  return expanded > 8 * 1024 * 1024 && expanded > 1000 * packed;
}

function outputPath(entry, target, directory) {
  const name = directory ? entry.fileName.slice(0, -1) : entry.fileName;
  const parts = name.split('/');
  const type = (entry.externalFileAttributes >>> 16) & 0o170000;
  if (parts.length > MAX_PATH_DEPTH) throw new IngestionError(413, 'Zip entry exceeds the maximum path depth.');
  if ((type !== 0 && type !== (directory ? 0o040000 : 0o100000))
    || parts.some(part => !part || /[. ]$|[<>:"|?*\x00-\x1f]/.test(part)
      || /^(con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])(?:[ .]|$)/i.test(part))) {
    throw new IngestionError(400, 'Unsafe path or file type in zip archive.');
  }
  return path.join(target, ...parts);
}

async function extractZip(archive, target, { maxBytes, maxFiles, signal }) {
  signal.throwIfAborted();
  try {
    const zip = await openPromise(archive, { autoClose: false, strictFileNames: true });
    try {
      if (zip.entryCount > maxFiles) throw new IngestionError(413, `Zip contains too many entries (${maxFiles} limit).`);
      let bytes = 0;
      let compressed = 0;
      for await (const entry of zip.eachEntry()) {
        signal.throwIfAborted();
        const directory = entry.fileName.endsWith('/');
        const file = outputPath(entry, target, directory);
        bytes += entry.uncompressedSize;
        compressed += entry.compressedSize;
        if (bytes > maxBytes) throw new IngestionError(413, 'Expanded zip exceeds the maximum size limit.');
        if (suspiciousCompression(entry.uncompressedSize, entry.compressedSize) || suspiciousCompression(bytes, compressed)) {
          throw new IngestionError(400, 'Suspicious compression ratio detected in zip archive.');
        }
        if (directory) {
          if (entry.uncompressedSize !== 0) throw new IngestionError(400, 'Invalid zip directory entry.');
          await mkdir(file, { recursive: true });
          continue;
        }

        await mkdir(path.dirname(file), { recursive: true });
        const input = await zip.openReadStreamPromise(entry);
        let checksum = 0;
        const verify = new Transform({
          transform(chunk, _encoding, callback) {
            checksum = crc32(chunk, checksum);
            callback(null, chunk);
          },
          flush(callback) {
            callback(checksum === entry.crc32 ? undefined : new IngestionError(400, 'Invalid zip entry checksum.'));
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
    if (signal.aborted || error instanceof IngestionError) throw error;
    if (error.code === 'ENOSPC') {
      throw new IngestionError(507, 'Insufficient disk space available on server to extract archive.');
    }
    throw new IngestionError(400, 'Invalid zip archive: failed to extract the bundle.');
  }
}

module.exports = { extractZip };
