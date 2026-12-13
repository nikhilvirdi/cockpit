import * as fs from 'fs';
import * as path from 'path';
import { languageOf, EXCLUDED_DIRECTORIES, isAnalysisInput } from './sourceKinds';
import type { ExclusionKind } from './exclusions';
export { EXCLUDED_DIRECTORIES } from './sourceKinds';

export const SUPPORTED_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.mts',
  '.cts'
]);

export function toPosixPath(filePath: string): string {
  return filePath.replace(/\\/g, '/');
}

export function isSourceFile(fileName: string): boolean {
  return languageOf(fileName) !== undefined;
}

export function walkDirectory(dirPath: string, include = isSourceFile, onExcluded?: (kind: ExclusionKind, file: string) => void): string[] {
  const results: string[] = [];
  const normalizedDir = path.resolve(dirPath);

  if (!fs.existsSync(normalizedDir)) {
    return results;
  }

  function walk(currentDir: string): void {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      onExcluded?.('unreadable', toPosixPath(path.relative(normalizedDir, currentDir)) || '.');
      return;
    }

    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      const relativePath = () => toPosixPath(path.relative(normalizedDir, fullPath));

      if (entry.isDirectory()) {
        const name = entry.name.toLowerCase();
        const vendor = entry.name === 'vendor' && (fs.existsSync(path.join(currentDir, 'go.mod'))
          || fs.existsSync(path.join(fullPath, 'modules.txt')));
        if (EXCLUDED_DIRECTORIES.has(name) || vendor) {
          if (onExcluded && (name !== 'build' || hasNonMetadataBuildEntries(fullPath))) onExcluded('directory', relativePath());
        } else walk(fullPath);
      } else if (entry.isFile()) {
        if (include(entry.name)) results.push(fullPath);
        else if (onExcluded && !isAnalysisInput(entry.name)) onExcluded('unsupported', relativePath());
      } else if (entry.isSymbolicLink()) onExcluded?.('symlink', relativePath());
    }
  }

  walk(normalizedDir);
  return results;
}

function hasNonMetadataBuildEntries(directory: string): boolean {
  const pending = [directory];
  try {
    while (pending.length) {
      const current = pending.pop()!;
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        const name = entry.name.toLowerCase();
        if (entry.isDirectory() && (name === 'build' || !EXCLUDED_DIRECTORIES.has(name))) pending.push(path.join(current, entry.name));
        else if (!entry.isFile() || entry.name !== 'compile_commands.json') return true;
      }
    }
    return false;
  } catch {
    return true;
  }
}
