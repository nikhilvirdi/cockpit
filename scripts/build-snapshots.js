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
const { directoryTree, overviewProjection } = require('../client/src/directoryOverview.ts');
const { indexGraphs } = require('../client/src/graphView.ts');
const corpus = require('../server/test/corpus.json');

const gallery = [
  { repo: 'sindresorhus/p-limit', name: 'p-limit', attribution: 'Sindre Sorhus', license: 'MIT', notice: 'license',
    licenseText: /^MIT License/m },
  { repo: 'unjs/ufo', name: 'ufo', attribution: 'Pooya Parsa', license: 'MIT', notice: 'LICENSE',
    licenseText: /^MIT License/m },
  { repo: 'pallets/itsdangerous', name: 'itsdangerous', attribution: 'Pallets', license: 'BSD-3-Clause', notice: 'LICENSE.txt',
    licenseText: /(?:^|\n)3\.\s+Neither the name/ },
  { repo: 'toss/es-toolkit', name: 'es-toolkit source', commit: 'b8fdd549a063400a49eb9183340519513fa6586c',
    attribution: 'Viva Republica, Inc.', license: 'MIT', notice: 'LICENSE', licenseText: /^MIT License/m, sourceDir: 'src' },
];
const gzipThreshold = 32 * 1024;

async function librarySource(checkoutRoot, temporary, sourceDir) {
  const root = await fs.mkdtemp(path.join(temporary, 'library-'));
  await fs.cp(path.join(checkoutRoot, sourceDir), path.join(root, sourceDir), {
    recursive: true,
    filter: file => !/(?:^|[/\\])(?:__tests__|__fixtures__)(?:[/\\]|$)|\.(?:test|spec)(?:-d)?\.[cm]?[jt]sx?$/i.test(file),
  });
  for (const file of ['package.json', 'tsconfig.json']) {
    await fs.copyFile(path.join(checkoutRoot, file), path.join(root, file));
  }
  return root;
}

function openingView(graph, fileCount, sourceDir) {
  assert.ok(fileCount >= 300 && fileCount <= 800, 'The library example must have 300 to 800 source files.');
  const coverage = graph.languageCoverage.find(row => row.language === 'typescript');
  assert.ok(coverage && coverage.edgeCount > 0 && coverage.filesVerified >= 0.95 * fileCount,
    'The library example must verify at least 95 percent of its source files and report edges.');
  const tree = directoryTree(indexGraphs(graph).files, false);
  const expanded = new Set([...tree.folders].filter(([, directory]) => directory.path === sourceDir).map(([id]) => id));
  const view = overviewProjection(tree, { expanded });
  assert.ok(!view.limited && view.nodes.length > 1 && view.edges.length > 0, 'The library overview must open with dependencies.');
  return { mode: 'overview', expandedFolders: [sourceDir] };
}

async function main() {
  validateImage(process.env.COCKPIT_ANALYZER_IMAGE);
  const destination = path.resolve(__dirname, '../client/public/examples');
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'cockpit-examples-'));
  const now = new Date();
  const index = [];
  try {
    for (const example of gallery) {
      const pinned = example.commit ? example : corpus.find(entry => entry.repo === example.repo);
      assert.ok(pinned, `${example.repo} must have a pinned revision.`);
      const checkoutRoot = await fs.mkdtemp(path.join(temporary, 'repo-'));
      await checkout(pinned, checkoutRoot);
      const notice = await fs.readFile(path.join(checkoutRoot, example.notice), 'utf8');
      assert.match(notice, example.licenseText, example.repo);
      const root = example.sourceDir ? await librarySource(checkoutRoot, temporary, example.sourceDir) : checkoutRoot;
      const graph = await analyzeWorkspace(root, { analyzeNative: nativeProvider(temporary) });
      const fileCount = graph.nodes.filter(node => node.kind !== 'package').length;
      if (pinned.expected) {
        assert.deepEqual({ files: fileCount, dependencies: graph.edges.length, calls: graph.functionGraph.edges.length }, pinned.expected);
      }
      const view = example.sourceDir && openingView(graph, fileCount, example.sourceDir);
      graph.source = { kind: 'github', url: `https://github.com/${pinned.repo}`, commit: pinned.commit };
      graph.sourceExcerpts = await retainSourceExcerpts(root, graph, new AbortController().signal);
      const { attribution, license, name } = example;
      const snapshot = serializeSnapshot(graph, name, view, now, { attribution, license, notice });
      parseSnapshot(snapshot);
      const bytes = Buffer.from(snapshot);
      const id = pinned.repo.replace('/', '-');
      const gzip = bytes.length > gzipThreshold;
      const stored = gzip ? gzipSync(bytes, { level: 9 }) : bytes;
      if (example.sourceDir) assert.ok(stored.length < 3 * 1024 * 1024, 'The library snapshot must be smaller than 3 MiB stored.');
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
