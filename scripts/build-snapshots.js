const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { gzipSync } = require('node:zlib');
const { analyzeWorkspace } = require('@cockpit/core');
const { checkout } = require('../server/scripts/check-corpus');
const { validateImage } = require('../server/src/docker-runtime');
const { nativeProvider } = require('../server/src/native-runner');
const { retainSourceExcerpts } = require('../server/src/source-excerpts');
const { parseSnapshot, serializeSnapshot } = require('../client/src/snapshot.ts');
const corpus = require('../server/test/corpus.json');

const gallery = [
  { repo: 'sindresorhus/p-limit', name: 'p-limit', attribution: 'Sindre Sorhus', license: 'MIT', notice: 'license',
    licenseText: /^MIT License/m },
  { repo: 'unjs/ufo', name: 'ufo', attribution: 'Pooya Parsa', license: 'MIT', notice: 'LICENSE',
    licenseText: /^MIT License/m },
  { repo: 'pallets/itsdangerous', name: 'itsdangerous', attribution: 'Pallets', license: 'BSD-3-Clause', notice: 'LICENSE.txt',
    licenseText: /(?:^|\n)3\.\s+Neither the name/ },
];
const gzipThreshold = 32 * 1024;

async function main() {
  validateImage(process.env.COCKPIT_ANALYZER_IMAGE);
  const destination = path.resolve(__dirname, '../client/public/examples');
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'cockpit-examples-'));
  const now = new Date();
  const index = [];
  try {
    for (const example of gallery) {
      const pinned = corpus.find(entry => entry.repo === example.repo);
      assert.ok(pinned, `${example.repo} must belong to the public repository corpus.`);
      const root = await fs.mkdtemp(path.join(temporary, 'repo-'));
      await checkout(pinned, root);
      const notice = await fs.readFile(path.join(root, example.notice), 'utf8');
      assert.match(notice, example.licenseText, example.repo);
      const graph = await analyzeWorkspace(root, { analyzeNative: nativeProvider(temporary) });
      const fileCount = graph.nodes.filter(node => node.kind !== 'package').length;
      assert.deepEqual({ files: fileCount, dependencies: graph.edges.length, calls: graph.functionGraph.edges.length }, pinned.expected);
      graph.source = { kind: 'github', url: `https://github.com/${pinned.repo}`, commit: pinned.commit };
      graph.sourceExcerpts = await retainSourceExcerpts(root, graph, new AbortController().signal);
      const { attribution, license, name } = example;
      const snapshot = serializeSnapshot(graph, name, undefined, now, { attribution, license, notice });
      parseSnapshot(snapshot);
      const bytes = Buffer.from(snapshot);
      const id = pinned.repo.replace('/', '-');
      const gzip = bytes.length > gzipThreshold;
      const stored = gzip ? gzipSync(bytes, { level: 9 }) : bytes;
      const file = `${id}.cockpit.json${gzip ? '.gz' : ''}`;
      await fs.writeFile(path.join(temporary, file), stored);
      index.push({ id, name, attribution, license, languages: graph.languageCoverage.map(item => item.language), fileCount,
        commit: pinned.commit, gzip, jsonBytes: bytes.length, storedBytes: stored.length });
      console.log(`${pinned.repo} ${bytes.length} JSON bytes, ${stored.length} stored bytes`);
    }
    await fs.mkdir(destination, { recursive: true });
    for (const { id, gzip } of index) {
      const json = `${id}.cockpit.json`;
      const file = `${json}${gzip ? '.gz' : ''}`;
      await fs.copyFile(path.join(temporary, file), path.join(destination, file));
      await fs.rm(path.join(destination, gzip ? json : `${json}.gz`), { force: true });
    }
    await fs.writeFile(path.join(destination, 'index.json'), JSON.stringify(index, null, 2) + '\n');
  } finally {
    await fs.rm(temporary, { recursive: true, force: true, maxRetries: 3 });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
