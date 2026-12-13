import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { languageOf } from './sourceKinds';
import type { GraphNode } from './types';

export async function packageEntryPoints(root: string, manifests: string[], nodes: GraphNode[], signal?: AbortSignal): Promise<string[]> {
  const sources = new Map(nodes.filter(node => {
    const language = languageOf(node.id);
    return !node.kind && (language === 'javascript' || language === 'typescript');
  }).map(node => [path.resolve(root, node.id), node.id]));
  const files = new Set<string>();
  if (!sources.size) return [];

  for (const manifest of manifests) {
    signal?.throwIfAborted();
    try {
      const stat = await fs.stat(manifest);
      if (!stat.isFile() || stat.size > 1024 * 1024) continue;
      const pkg: unknown = JSON.parse(await fs.readFile(manifest, { encoding: 'utf8', signal }));
      if (!object(pkg)) continue;
      const bin = object(pkg.bin) ? Object.values(pkg.bin) : [pkg.bin];
      const directory = path.dirname(manifest);
      for (const target of [pkg.main, ...bin]) {
        if (typeof target !== 'string' || !target || /[:\\]/.test(target) || path.isAbsolute(target)) continue;
        const absolute = path.resolve(directory, target);
        const relative = path.relative(directory, absolute);
        if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) continue;
        const file = sources.get(absolute);
        if (file) files.add(file);
      }
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof SyntaxError || (error instanceof Error && 'code' in error)) continue;
      throw error;
    }
  }
  return [...files].sort();
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
