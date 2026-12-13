import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { analyzeWorkspace } from '../src';

export async function testEntryPoints() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cockpit-entry-points-'));
  async function write(file: string, data: string) {
    const full = path.join(root, file);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, data);
  }
  try {
    await write('package.json', JSON.stringify({ main: './src/index.ts', exports: './src/exported.ts',
      bin: { first: './src/cli.js', duplicate: 'src/index.ts', generated: './dist/cli.js', missing: './src/absent' } }));
    await write('packages/tools/package.json', JSON.stringify({ bin: 'launcher.ts', main: '../../src/outside.ts' }));
    await write('packages/broken/package.json', '{ invalid');
    for (const file of ['src/index.ts', 'src/cli.js', 'src/exported.ts', 'src/outside.ts', 'dist/cli.js',
      'packages/tools/launcher.ts', 'packages/broken/main.ts']) await write(file, 'export {};\n');
    const graph = await analyzeWorkspace(root);
    assert.deepEqual(graph.entryPoints, { files: ['packages/tools/launcher.ts', 'src/cli.js', 'src/index.ts'], unavailable: [] });
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
}
