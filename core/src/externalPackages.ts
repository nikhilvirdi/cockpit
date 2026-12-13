import { statSync } from 'node:fs';
import * as path from 'node:path';
import { workspaceSystem, type TsConfigInfo } from './tsconfig';

const packageNamePattern = /^(?:@[\w.-]+\/)?[\w.-]+$/;
const dependencyFields = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'];

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function externalPackages(root: string, files: Iterable<string>) {
  const system = workspaceSystem(root);
  const manifests = new Map<string, Record<string, unknown>>();
  const localNames = new Set<string>();

  function readManifest(directory: string) {
    const cached = manifests.get(directory);
    if (cached) return cached;
    const filename = path.join(directory, 'package.json');
    let manifest: Record<string, unknown> = {};
    try {
      if (system.fileExists(filename) && statSync(filename).size <= 1024 * 1024) {
        manifest = record(JSON.parse(system.readFile(filename) ?? '{}'));
      }
    } catch {
      // Malformed or inaccessible manifests cannot establish package identity.
    }
    manifests.set(directory, manifest);
    return manifest;
  }

  function* ancestors(file: string) {
    for (let directory = path.dirname(file);;) {
      const relative = path.relative(root, directory);
      if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) return;
      yield directory;
      if (!relative) return;
      directory = path.dirname(directory);
    }
  }

  for (const file of files) {
    for (const directory of ancestors(file)) {
      if (manifests.has(directory)) break;
      const { name } = readManifest(directory);
      if (typeof name === 'string') localNames.add(name);
    }
  }

  return (file: string, specifier: string, config?: TsConfigInfo, declarationFiles: string[] = []) => {
    const parts = specifier.split('/');
    const name = parts.slice(0, specifier.startsWith('@') ? 2 : 1).join('/');
    if (!name || name.length > 214 || name.startsWith('.') || !packageNamePattern.test(name) || localNames.has(name)) return;
    const installedPackage = declarationFiles.some(file => {
      const directories = file.split(/[\\/]/);
      const installed = directories.lastIndexOf('node_modules');
      if (installed < 0) return false;
      const count = directories[installed + 1]?.startsWith('@') ? 2 : 1;
      return directories.slice(installed + 1, installed + 1 + count).join('/') === name;
    });
    if (!installedPackage && Object.keys(config?.paths ?? {}).some(pattern => {
      if (pattern === '*') return false;
      const star = pattern.indexOf('*');
      return star < 0 ? pattern === specifier : specifier.length >= pattern.length - 1 &&
        specifier.startsWith(pattern.slice(0, star)) && specifier.endsWith(pattern.slice(star + 1));
    })) return;

    for (const directory of ancestors(file)) {
      const manifest = readManifest(directory);
      const declared = dependencyFields.map(field => record(manifest[field])[name]).find(value => typeof value === 'string');
      if (typeof declared !== 'string') continue;
      if (path.isAbsolute(declared) || /^(?:workspace:|file:|link:|portal:|\.{1,2}\/)/.test(declared)) return;
      const alias = /^npm:((?:@[\w.-]+\/)?[\w.-]+)(?:@.+)?$/.exec(declared)?.[1];
      return alias && alias.length <= 214 ? alias : name;
    }

    return installedPackage ? name : undefined;
  };
}
