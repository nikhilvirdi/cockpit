import { EXCLUDED_DIRECTORIES, isAnalysisInput } from '../../core/src/sourceKinds.ts';
import { exclusionReport, type AnalysisExclusion } from '../../core/src/exclusions.ts';

export interface ScannedFile {
  relativePath: string;
  file: File;
}

export interface ScannedFolder {
  files: ScannedFile[];
  exclusions: AnalysisExclusion[];
}

export interface FolderHandle {
  kind: 'directory';
  name: string;
  values(): AsyncIterable<FolderHandle | { kind: 'file'; name: string; getFile(): Promise<File> }>;
}

export async function walkDirectoryHandle(dirHandle: FolderHandle, signal?: AbortSignal): Promise<ScannedFolder> {
  const files: ScannedFile[] = [];
  const exclusions = exclusionReport();

  async function readBuildMetadata(directory: FolderHandle, prefix: string): Promise<boolean> {
    let skipped = false;
    for await (const entry of directory.values()) {
      signal?.throwIfAborted();
      const relativePath = prefix + entry.name;
      if (entry.kind === 'file' && entry.name === 'compile_commands.json') {
        files.push({ relativePath, file: await entry.getFile() });
      } else if (entry.kind === 'directory' && (!EXCLUDED_DIRECTORIES.has(entry.name.toLowerCase()) || entry.name.toLowerCase() === 'build')) {
        if (await readBuildMetadata(entry, relativePath + '/')) skipped = true;
      } else skipped = true;
    }
    return skipped;
  }

  async function walk(directory: FolderHandle, prefix: string, vendor = false) {
    for await (const entry of directory.values()) {
      signal?.throwIfAborted();
      const relativePath = prefix + entry.name;
      if (entry.kind === 'directory') {
        const name = entry.name.toLowerCase();
        if (vendor && name !== '.git') await walk(entry, relativePath + '/', true);
        else if (entry.name === 'vendor') {
          let manifest = false;
          for await (const child of entry.values()) {
            signal?.throwIfAborted();
            if (child.kind === 'file' && child.name === 'modules.txt') {
              manifest = true;
              break;
            }
          }
          await walk(entry, relativePath + '/', manifest);
        // CMake normally writes the compilation database under build/. Read only that metadata there.
        } else if (name === 'build') {
          if (await readBuildMetadata(entry, relativePath + '/')) exclusions.add('directory', relativePath);
        } else if (EXCLUDED_DIRECTORIES.has(name)) exclusions.add('directory', relativePath);
        else await walk(entry, relativePath + '/');
      } else if (vendor && !/\.scip$/i.test(entry.name) || isAnalysisInput(entry.name)) files.push({ relativePath, file: await entry.getFile() });
      else exclusions.add('unsupported', relativePath);
    }
  }
  await walk(dirHandle, '');
  return { files, exclusions: exclusions.groups() };
}

export function filterFileList(fileList: FileList): ScannedFolder {
  const files: ScannedFile[] = [];
  const exclusions = exclusionReport();
  const skippedDirectories = new Set<string>();
  const vendorRoots = new Set<string>();
  const relativeParts = (file: File) => {
    const parts = (file.webkitRelativePath || file.name).replace(/\\/g, '/').split('/');
    // Strip top-level selected folder name if present in webkitRelativePath.
    return parts.length > 1 ? parts.slice(1) : parts;
  };
  for (let i = 0; i < fileList.length; i++) {
    const parts = relativeParts(fileList[i]);
    if (parts.at(-1) === 'modules.txt' && parts.at(-2) === 'vendor' &&
      !parts.slice(0, -2).some(dir => EXCLUDED_DIRECTORIES.has(dir.toLowerCase()))) {
      vendorRoots.add(parts.slice(0, -1).join('/'));
    }
  }

  for (let i = 0; i < fileList.length; i++) {
    const file = fileList[i];
    const pathParts = relativeParts(file);

    const directories = pathParts.slice(0, -1).map(dir => dir.toLowerCase());
    const excluded = directories.findIndex(dir => EXCLUDED_DIRECTORIES.has(dir));
    const compilationDatabase = pathParts.at(-1) === 'compile_commands.json'
      && !directories.some(dir => dir !== 'build' && EXCLUDED_DIRECTORIES.has(dir));
    const vendored = !directories.includes('.git') && !/\.scip$/i.test(file.name) &&
      directories.some((dir, index) => dir === 'vendor' && vendorRoots.has(pathParts.slice(0, index + 1).join('/')));
    if (excluded !== -1 && !compilationDatabase && !vendored) {
      skippedDirectories.add(pathParts.slice(0, excluded + 1).join('/'));
      continue;
    }

    const fileName = pathParts[pathParts.length - 1];
    if (vendored || isAnalysisInput(fileName)) {
      files.push({
        relativePath: pathParts.join('/'),
        file
      });
    } else exclusions.add('unsupported', pathParts.join('/'));
  }

  for (const directory of skippedDirectories) exclusions.add('directory', directory);
  return { files, exclusions: exclusions.groups() };
}
