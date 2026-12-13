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

  async function walk(directory: FolderHandle, prefix: string) {
    for await (const entry of directory.values()) {
      signal?.throwIfAborted();
      const relativePath = prefix + entry.name;
      if (entry.kind === 'directory') {
        const name = entry.name.toLowerCase();
        // CMake normally writes the compilation database under build/. Read only that metadata there.
        if (name === 'build') {
          if (await readBuildMetadata(entry, relativePath + '/')) exclusions.add('directory', relativePath);
        } else if (EXCLUDED_DIRECTORIES.has(name)) exclusions.add('directory', relativePath);
        else await walk(entry, relativePath + '/');
      } else if (isAnalysisInput(entry.name)) files.push({ relativePath, file: await entry.getFile() });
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

  for (let i = 0; i < fileList.length; i++) {
    const file = fileList[i];
    const rawPath = file.webkitRelativePath || file.name;
    const parts = rawPath.replace(/\\/g, '/').split('/');

    // Strip top-level selected folder name if present in webkitRelativePath
    const pathParts = parts.length > 1 ? parts.slice(1) : parts;

    const directories = pathParts.slice(0, -1).map(dir => dir.toLowerCase());
    const excluded = directories.findIndex(dir => EXCLUDED_DIRECTORIES.has(dir));
    const compilationDatabase = pathParts.at(-1) === 'compile_commands.json'
      && !directories.some(dir => dir !== 'build' && EXCLUDED_DIRECTORIES.has(dir));
    if (excluded !== -1 && !compilationDatabase) {
      skippedDirectories.add(pathParts.slice(0, excluded + 1).join('/'));
      continue;
    }

    const fileName = pathParts[pathParts.length - 1];
    if (isAnalysisInput(fileName)) {
      files.push({
        relativePath: pathParts.join('/'),
        file
      });
    } else exclusions.add('unsupported', pathParts.join('/'));
  }

  for (const directory of skippedDirectories) exclusions.add('directory', directory);
  return { files, exclusions: exclusions.groups() };
}
