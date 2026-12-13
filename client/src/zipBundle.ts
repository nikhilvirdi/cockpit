import JSZip from 'jszip';
import type { ScannedFile } from './folderScanner';

export function createZipBundle(files: ScannedFile[], signal: AbortSignal): Promise<Blob> {
  signal.throwIfAborted();
  const zip = new JSZip();
  for (const { relativePath, file } of files) zip.file(relativePath, file);
  const stream = zip.generateInternalStream({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 1 } });
  return new Promise((resolve, reject) => {
    const abort = () => {
      stream.pause();
      reject(signal.reason);
    };
    signal.addEventListener('abort', abort, { once: true });
    stream.accumulate().then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}
