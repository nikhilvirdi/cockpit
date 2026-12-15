import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { after, before, test } from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const require = createRequire(import.meta.url);
const app = require('../../server/src');
const requireServer = createRequire(require.resolve('../../server/package.json'));
const express = requireServer('express');
const fixture = fileURLToPath(new URL('../../core/test/fixtures/function-project/', import.meta.url));
const cycles = fileURLToPath(new URL('../../core/test/fixtures/analysis-project/', import.meta.url));
const mixed = fileURLToPath(new URL('../../core/test/fixtures/multilang/', import.meta.url));
const medium = JSON.parse(readFileSync(new URL('./large-graph.json', import.meta.url), 'utf8'));
const defaultRepo = 'https://github.com/jonschlinkert/is-number';
const extended = process.env.COCKPIT_EXTENDED_TESTS === '1';
const native = extended && !!process.env.COCKPIT_ANALYZER_IMAGE;
const analysisResponseTimeout = 30_000;
let server, browser, url;

before(async () => {
  app.use(express.static(fileURLToPath(new URL('../dist/', import.meta.url))));
  server = await new Promise(resolve => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  url = 'http://127.0.0.1:' + server.address().port;
  if (native) {
    const ready = await fetch(`${url}/api/health/native`);
    assert.equal(ready.status, 200, await ready.clone().text());
  }
  browser = await chromium.launch(process.env.COCKPIT_BROWSER_CHANNEL
    ? { channel: process.env.COCKPIT_BROWSER_CHANNEL } : {});
});

after(async () => {
  await browser?.close();
  if (server) await new Promise(resolve => server.close(resolve));
});

async function open(t, { viewport = { width: 1450, height: 940 }, workerFailure = false,
  colorScheme = 'dark', deviceScaleFactor = 1, measureLayout = false } = {}) {
  const page = await browser.newPage({ viewport, colorScheme, deviceScaleFactor });
  t.after(() => page.close());
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if ((message.type() === 'error' || message.type() === 'warning') &&
      !/network error|ERR_|Failed to load resource/.test(message.text())) errors.push(message.text());
  });
  await page.addInitScript(({ workerFailure, measureLayout }) => {
    window.explorerWorkers = { started: 0, active: 0, attempts: 0 };
    window.overviewTimings = [];
    const fetchResponse = window.fetch;
    window.fetch = async (...args) => {
      const response = await fetchResponse(...args);
      if (response.headers.get('content-type')?.includes('application/vnd.cockpit.analysis+ndjson')) {
        window.analysisWire = response.clone().text();
        window.analysisWire.catch(() => {});
      }
      return response;
    };
    const BaseWorker = window.Worker;
    window.Worker = class extends BaseWorker {
      constructor(...args) {
        window.explorerWorkers.attempts++;
        if (workerFailure) throw new Error('Worker rejected by test');
        super(...args);
        window.explorerWorkers.started++;
        window.explorerWorkers.active++;
      }
      terminate() {
        window.explorerWorkers.active--;
        super.terminate();
      }
      postMessage(message, ...args) {
        if (measureLayout && message.cmd === 'layout') {
          const started = performance.now();
          let frames = 0;
          let finished = false;
          requestAnimationFrame(function count() {
            if (!finished) { frames++; requestAnimationFrame(count); }
          });
          const finish = event => {
            if (event.data.id !== message.id) return;
            this.removeEventListener('message', finish);
            finished = true;
            const ready = performance.now();
            const cy = document.querySelector('.graph-surface')._cyreg.cy;
            cy.one('render', () => window.overviewTimings.push({
              layoutMs: ready - started, renderMs: performance.now() - ready, frames,
              nodes: cy.nodes().length, edges: cy.edges().length, compounds: cy.nodes(':parent').length,
            }));
          };
          this.addEventListener('message', finish);
        }
        super.postMessage(message, ...args);
      }
    };
    Object.defineProperty(window, 'showDirectoryPicker', { configurable: true, value: undefined });
  }, { workerFailure, measureLayout });
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ body: '', contentType: 'text/css' }));
  await page.goto(url);
  return { page, errors };
}

async function arranged(page) {
  await page.locator('.graph-surface canvas').first().waitFor({ state: 'visible' });
  await page.waitForFunction(() => window.explorerWorkers.started > 0 && window.explorerWorkers.active === 0);
  await page.locator('.layout-status').waitFor({ state: 'hidden' });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

async function canvasState(page) {
  return page.locator('.graph-surface').evaluate(element => {
    const cy = element._cyreg.cy;
    return {
      nodes: cy.nodes().map(node => ({ id: node.data('canonicalId'), label: node.data('label'), classes: node.classes(),
        bounds: node.boundingBox({ includeLabels: false }) })),
      edges: cy.edges().map(edge => ({ id: edge.data('canonicalId'), classes: edge.classes(), loop: edge.isLoop(),
        drawable: Number.isFinite(edge.renderedMidpoint()?.x) && Number.isFinite(edge.renderedMidpoint()?.y),
        source: edge.source().data('canonicalId'), target: edge.target().data('canonicalId') })),
    };
  });
}

async function tapEdge(page, id) {
  await arranged(page);
  const point = await page.locator('.graph-surface').evaluate((element, edgeId) => {
    const point = element._cyreg.cy.getElementById('edge:' + edgeId).renderedMidpoint();
    const bounds = element.getBoundingClientRect();
    return { x: bounds.x + point.x, y: bounds.y + point.y };
  }, id);
  await page.mouse.click(point.x, point.y);
}

async function chooseFolder(page, folder, overview = false) {
  await page.getByRole('button', { name: 'Local folder' }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Select folder', exact: true }).click();
  const response = page.waitForResponse(res => new URL(res.url()).pathname === '/api/analyze-upload', { timeout: analysisResponseTimeout });
  await (await chooser).setFiles(folder);
  const result = await response;
  assert.equal(result.status(), 200);
  const graph = await analysisResult(page, result);
  await page.locator('.analysis-loading').waitFor({ state: 'hidden' });
  if (!overview) await page.getByRole('button', { name: 'Files', exact: true }).click();
  return graph;
}

async function analysisResult(page, response) {
  if (!response.headers()['content-type']?.includes('application/vnd.cockpit.analysis+ndjson')) return response.json();
  await page.waitForFunction(() => !!window.analysisWire);
  const text = await page.evaluate(() => window.analysisWire);
  const message = JSON.parse(text.trimEnd().split('\n').at(-1));
  assert.ok(message.result, message.error);
  return message.result;
}

async function search(page, query, name) {
  await page.getByRole('searchbox').fill(query);
  const matches = page.getByLabel('Search results');
  await matches.getByRole('button', { name: name ?? new RegExp(query.replaceAll('.', '\\.')), exact: false }).first().click();
}

async function analyze(page, repo = defaultRepo, overview = false) {
  if (!await page.getByLabel('Repository URL').isVisible()) await page.getByRole('button', { name: 'GitHub', exact: true }).click();
  const response = page.waitForResponse(res => new URL(res.url()).pathname === '/api/analyze', { timeout: analysisResponseTimeout });
  await page.getByLabel('Repository URL').fill(repo);
  await page.getByRole('button', { name: 'Analyze repository' }).click();
  const result = await response;
  await page.locator('.analysis-loading').waitFor({ state: 'hidden' });
  if (result.ok() && !overview) await page.getByRole('button', { name: 'Files', exact: true }).click();
  return result;
}

async function tapFolder(page, path) {
  await page.locator('.graph-surface').evaluate((element, path) => {
    const folder = element._cyreg.cy.nodes('.folder').find(node => node.data('canonicalId') === '\0directory:' + path);
    if (!folder) throw new Error('Folder is missing: ' + path);
    folder.emit('tap');
  }, path);
}

test('folder overview compresses paths, lays out compounds, and opens aggregate evidence', async t => {
  const { page, errors } = await open(t);
  const root = await mkdtemp(join(tmpdir(), 'cockpit-overview-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const consumers = 'src/main/java/com/acme';
  await mkdir(join(root, consumers), { recursive: true });
  await mkdir(join(root, 'lib'));
  const source = "import { leaf } from '../../../../../lib/leaf'; export const result = leaf();";
  await writeFile(join(root, consumers, 'app.ts'), source);
  await writeFile(join(root, consumers, 'app.test.ts'), source);
  await writeFile(join(root, 'lib', 'leaf.ts'), 'export function leaf() { return 1; }');
  const graph = await chooseFolder(page, root, true);
  assert.equal(graph.edges.length, 2);
  await arranged(page);
  await page.getByRole('main', { name: 'Repository overview' }).waitFor();
  const start = await canvasState(page);
  assert.ok(start.nodes.some(node => node.label === consumers));
  assert.equal(start.edges.length, 1);
  assert.equal(await page.locator('.graph-surface').evaluate(element => element._cyreg.cy.edges().first().data('weight')), 2);
  await tapEdge(page, start.edges[0].id);
  const inspector = page.getByRole('complementary', { name: 'Folder dependency inspector' });
  await inspector.getByRole('heading', { name: 'Underlying file edges' }).waitFor();
  await inspector.locator('summary').filter({ hasText: '/app.ts' }).click();
  await inspector.getByRole('heading', { name: 'Import sites' }).waitFor();
  await inspector.locator('.source-location').getByText(/app\.ts:1:1/).waitFor();
  await page.getByRole('button', { name: 'Hide test files' }).click();
  await page.waitForFunction(() => document.querySelector('.graph-surface')?._cyreg?.cy?.edges().first().data('weight') === 1);
  await tapFolder(page, consumers);
  await arranged(page);
  assert.equal(await page.locator('.graph-surface').evaluate(element => {
    const file = element._cyreg.cy.nodes().find(node => node.data('canonicalId').endsWith('/app.ts'));
    return file.parent().data('canonicalId');
  }), '\0directory:' + consumers);
  assert.ok(await page.evaluate(() => window.explorerWorkers.started >= 3));
  await tapFolder(page, consumers);
  await arranged(page);
  assert.equal((await canvasState(page)).nodes.length, 2);
  assert.deepEqual(errors, []);
});

test('an expansion over the cap keeps the current map and offers a narrower view', async t => {
  const { page, errors } = await open(t);
  const nodes = Array.from({ length: 154 }, (_, i) => ({ id: `wide/file-${i}.ts` }));
  nodes.push({ id: 'other/leaf.ts' });
  await page.route('**/api/analyze', route => route.fulfill({ json: { nodes, edges: [] } }));
  await analyze(page, defaultRepo, true);
  await arranged(page);
  await tapFolder(page, 'wide');
  await page.getByText(/Expanding wide would show 156 nodes/).waitFor();
  assert.equal((await canvasState(page)).nodes.length, 2);
  await page.getByRole('button', { name: 'Focus this folder' }).click();
  await page.getByText(/Showing a coarser overview/).waitFor();
  await arranged(page);
  assert.deepEqual((await canvasState(page)).nodes.map(node => node.id), ['\0directory:wide']);
  await search(page, 'wide/file-153.ts');
  await arranged(page);
  assert.deepEqual((await canvasState(page)).nodes.map(node => node.id), ['\0directory:wide', 'wide/file-153.ts']);
  assert.deepEqual(errors, []);
});

test('a Prometheus-sized overview opens with a graph', async t => {
  const { page } = await open(t);
  const files = Array.from({ length: 21 }, (_, i) => ({ id: `folder-${i}/main.go` }));
  const packages = Array.from({ length: 113 }, (_, i) => ({
    id: `package:${i}`, path: `example.org/project/package-${i}`, kind: 'package', language: 'go',
  }));
  const edges = Array.from({ length: 328 }, (_, i) => ({
    from: files[Math.floor(i / 16)].id, to: packages[i % packages.length].id, kind: 'package', resolution: 'resolved',
  }));
  await page.route('**/api/analyze', route => route.fulfill({ json: { nodes: [...files, ...packages], edges } }));
  await analyze(page, defaultRepo, true);
  await arranged(page);
  const canvas = await canvasState(page);
  assert.equal(canvas.nodes.length, 134);
  assert.equal(canvas.edges.length, 328);
});

test('the overview groups root files and packages before using a ranked list', async t => {
  const { page } = await open(t);
  const packages = Array.from({ length: 151 }, (_, i) => ({ id: `package:${i}`, path: `example.org/pkg-${i}`, kind: 'package' }));
  const files = Array.from({ length: 151 }, (_, i) => ({ id: `dir-${i}/main.ts` }));
  let graph = { nodes: [...packages, { id: 'src/main.ts' }], edges: [{ from: 'src/main.ts', to: 'package:0' }] };
  await page.route('**/api/analyze', route => route.fulfill({ json: graph }));
  await analyze(page, defaultRepo, true);
  await page.getByText(/Showing a coarser overview/).waitFor();
  await arranged(page);
  assert.equal((await canvasState(page)).nodes.length, 2);
  graph = { nodes: files, edges: [{ from: files[150].id, to: files[149].id }, { from: files[150].id, to: files[148].id }] };
  await analyze(page, defaultRepo, true);
  const list = page.getByRole('region', { name: 'Ranked overview' });
  await list.waitFor();
  assert.match(await list.getByRole('button').first().innerText(), /dir-150.*2 relationships/s);
  await list.getByRole('button', { name: 'Show more' }).click();
  assert.equal(await list.locator('li').count(), 60);
  await list.getByRole('button', { name: /dir-150/ }).click();
  await arranged(page);
});

test('measure the pinned and synthetic directory layouts', {
  skip: !extended || !native || !process.env.COCKPIT_OVERVIEW_BENCHMARK,
  timeout: 240_000,
}, async t => {
  const corpus = require('../../server/test/corpus.json');
  const { checkout } = require('../../server/scripts/check-corpus');
  const AdmZip = requireServer('adm-zip');
  const largest = [...corpus].sort((a, b) => b.expected.files - a.expected.files)[0];
  const temp = await mkdtemp(join(tmpdir(), 'cockpit-overview-benchmark-'));
  t.after(() => rm(temp, { recursive: true, force: true, maxRetries: 3 }));
  const checkoutPath = await mkdtemp(join(temp, 'repo-'));
  const pinnedZip = join(temp, 'pinned.zip');
  const syntheticZip = join(temp, 'synthetic.zip');
  await checkout(largest, checkoutPath);
  await promisify(execFile)('git', ['archive', '--format=zip', '-o', pinnedZip, 'HEAD'], { cwd: checkoutPath });
  const sample = new AdmZip();
  sample.addFile('tsconfig.json', Buffer.from(JSON.stringify({ include: ['src/**/*.ts'] })));
  for (let group = 0; group < 100; group++) {
    for (let file = 0; file < 20; file++) {
      const code = file === 0 ? 'export function step() { return 1; }\n'
        : `import { step as previous } from './file-${file - 1}';\nexport function step(): number { return previous() + 1; }\n`;
      sample.addFile(`src/group-${group}/file-${file}.ts`, Buffer.from(code));
    }
  }
  sample.writeZip(syntheticZip);

  for (const [name, archive, expectedFiles] of [[largest.repo, pinnedZip, largest.expected.files], ['synthetic', syntheticZip, 2000]]) {
    const form = new FormData();
    form.set('bundle', new Blob([await readFile(archive)]), 'corpus.zip');
    const response = await fetch(url + '/api/analyze-upload', { method: 'POST', body: form });
    assert.equal(response.status, 200);
    const graph = await response.json();
    assert.equal(graph.nodes.filter(node => node.kind !== 'package').length, expectedFiles);
    const samples = [];
    for (let trial = 0; trial < 3; trial++) {
      const { page, errors } = await open(t, { measureLayout: true });
      try {
        await page.route('**/api/analyze', route => route.fulfill({ json: graph }));
        await analyze(page, defaultRepo, true);
        await arranged(page);
        await page.waitForFunction(() => window.overviewTimings.length === 1);
        if (name === 'synthetic') await search(page, 'src/group-0/file-0.ts');
        else await tapFolder(page, '_examples');
        await arranged(page);
        await page.waitForFunction(() => window.overviewTimings.length === 2);
        const stages = await page.evaluate(() => window.overviewTimings);
        assert.ok(stages[1].compounds > 0, 'The expanded layout must contain Cytoscape compound nodes.');
        assert.deepEqual(errors, []);
        samples.push(stages);
      } finally {
        await page.close();
      }
    }
    console.log(JSON.stringify({ name, expectedFiles, samples }));
  }
});

test('Start here uses full graph counts and focuses entry points and cycles in the overview', async t => {
  const { page, errors } = await open(t);
  const root = await mkdtemp(join(tmpdir(), 'cockpit-start-here-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'apps'));
  await mkdir(join(root, 'lib'));
  await writeFile(join(root, 'package.json'), JSON.stringify({ bin: './apps/run.ts' }));
  await writeFile(join(root, 'apps', 'run.ts'), "import '../lib/a'; export {};\n");
  await writeFile(join(root, 'lib', 'a.ts'), "import './b'; export {};\n");
  await writeFile(join(root, 'lib', 'b.ts'), "import './a'; export {};\n");
  const graph = await chooseFolder(page, root, true);
  assert.deepEqual(graph.entryPoints, { files: ['apps/run.ts'], unavailable: [] });
  const panel = page.getByRole('region', { name: 'Start here' });
  await panel.getByText('Files with the most dependents').click();
  await panel.getByRole('button', { name: /lib\/a\.ts.*2 dependents/ }).click();
  await page.getByRole('complementary', { name: 'File inspector' }).waitFor();
  await panel.getByText('Entry points (1)').click();
  await panel.getByRole('button', { name: 'apps/run.ts', exact: true }).click();
  await arranged(page);
  assert.equal(await page.locator('.graph-surface').evaluate(element => {
    return element._cyreg.cy.getElementById('node:apps/run.ts').parent().data('canonicalId');
  }), '\0directory:apps');
  await panel.getByText('Dependency cycles (1 group)').waitFor();
  await panel.getByRole('button', { name: 'Largest cycle (2 files)' }).click();
  await arranged(page);
  const cycle = await canvasState(page);
  assert.deepEqual(cycle.nodes.filter(node => !node.id.startsWith('\0')).map(node => node.id).sort(), ['lib/a.ts', 'lib/b.ts']);
  assert.equal(cycle.edges.length, 2);
  assert.deepEqual(errors, []);
});

test('path finder searches the full file graph and opens hop evidence', async t => {
  const { page, errors } = await open(t);
  const start = 'app/start.ts', bridge = 'bridge/middle.ts', end = 'lib/end.ts';
  const range = file => ({ file, startLine: 0, startColumn: 0, endLine: 0, endColumn: 17 });
  const link = (from, to, resolution = 'resolved') => ({ from, to, kind: 'import', resolution, evidence: [range(from)] });
  const nodes = [start, bridge, end, ...Array.from({ length: 100 }, (_, i) => `unrelated/file-${i}.ts`)];
  await page.route('**/api/analyze', route => route.fulfill({ json: {
    nodes: nodes.map(id => ({ id })), edges: [link(start, end, 'heuristic'), link(start, bridge), link(bridge, end, 'heuristic')],
    dependencyIssues: [start, end].map(file => ({ at: range(file), kind: 'import', reason: 'Unresolved.' })),
  } }));
  await analyze(page, defaultRepo, true);
  await page.getByRole('button', { name: 'Find path' }).click();
  await search(page, start);
  await search(page, end);
  const finder = page.getByRole('complementary', { name: 'Path finder' });
  await finder.getByText('Import · Heuristic').waitFor();
  await arranged(page);
  assert.ok(await page.locator('.graph-surface').evaluate(el => {
    const cy = el._cyreg.cy;
    return cy.getElementById('node:app/start.ts').parent().nonempty() && cy.getElementById('node:lib/end.ts').parent().nonempty()
      && cy.edges('.path-match.heuristic-edge').length === 1
      && cy.edges('.path-match.heuristic-edge').first().style('line-style') === 'dotted';
  }));
  await finder.getByLabel('Path', { exact: true }).selectOption('1');
  assert.equal(await finder.getByRole('button', { name: /^Inspect hop/ }).count(), 2);
  await finder.getByRole('button', { name: `Inspect hop from ${start} to ${bridge}` }).click();
  const inspector = page.getByRole('complementary', { name: 'Dependency inspector' });
  await inspector.getByRole('heading', { name: 'Import sites' }).waitFor();
  await inspector.getByRole('button', { name: 'Close inspector' }).click();
  await finder.getByRole('checkbox', { name: 'Include heuristic edges' }).uncheck();
  await finder.getByText('No path found in the analyzed graph.').waitFor();
  await finder.getByText('2 unresolved import or include sites at the endpoints.').waitFor();
  assert.deepEqual(errors, []);
});

test('inferred file, call, mixed folder and impact edges are dotted', async t => {
  const { page, errors } = await open(t);
  const inferred = 'app/inferred.ts', direct = 'app/direct.ts', target = 'lib/target.ts';
  const at = file => ({ file, startLine: 0, startColumn: 0, endLine: 0, endColumn: 8 });
  await page.route('**/api/analyze', route => route.fulfill({ json: {
    nodes: [inferred, direct, target].map(id => ({ id })),
    edges: [{ from: inferred, to: target, kind: 'import', resolution: 'heuristic' },
      { from: direct, to: target, kind: 'import', resolution: 'resolved' }],
    functionGraph: {
      coverage: 'complete', nodes: [{ id: 'caller', name: 'caller', file: inferred, declaration: at(inferred) },
        { id: 'callee', name: 'callee', file: target, declaration: at(target) }],
      edges: [{ id: 'call', caller: 'caller', callee: 'callee', kind: 'call', resolution: 'heuristic',
        sites: [{ at: at(inferred), target: at(target) }] }],
    },
  } }));
  const styles = () => page.locator('.graph-surface').evaluate(element => element._cyreg.cy.edges().map(edge => ({
    line: edge.style('line-style'), id: edge.data('canonicalId'), weight: edge.data('weight'),
  })));
  await analyze(page, defaultRepo, true);
  await arranged(page);
  const [aggregate] = await styles();
  assert.equal(aggregate.line, 'dotted');
  assert.equal(aggregate.weight, 2);
  await tapEdge(page, aggregate.id);
  const inspector = page.getByRole('complementary', { name: 'Folder dependency inspector' });
  await inspector.getByText(/1 resolved.*1 heuristic/i).waitFor();
  await page.getByRole('button', { name: 'Files', exact: true }).click();
  await arranged(page);
  assert.deepEqual((await styles()).map(edge => edge.line).sort(), ['dotted', 'solid']);
  await search(page, target);
  await page.getByRole('complementary', { name: 'File inspector' }).getByRole('button', { name: 'Impact', exact: true }).click();
  await page.getByRole('complementary', { name: 'Impact' }).getByText('2 dependents in the analyzed graph.').waitFor();
  await arranged(page);
  assert.deepEqual((await styles()).map(edge => edge.line).sort(), ['dotted', 'solid']);
  await page.getByRole('button', { name: 'Functions', exact: true }).click();
  await search(page, 'callee', /^callee\(/);
  await arranged(page);
  assert.deepEqual((await styles()).map(edge => edge.line), ['dotted']);
  assert.deepEqual(errors, []);
});

test('path finder follows calls in Functions view', async t => {
  const { page, errors } = await open(t);
  await chooseFolder(page, fixture);
  await page.getByRole('button', { name: 'Functions', exact: true }).click();
  await page.getByRole('button', { name: 'Find path' }).click();
  await search(page, 'step', /^step\(\).*lib\/service\.ts/);
  await search(page, 'leaf', /^leaf\(\).*lib\/service\.ts/);
  const finder = page.getByRole('complementary', { name: 'Path finder' });
  await finder.getByText('Call · Resolved').waitFor();
  await finder.getByRole('button', { name: /^Inspect hop/ }).click();
  await page.getByRole('complementary', { name: 'Call inspector' }).getByText('Target declaration').waitFor();
  assert.deepEqual(errors, []);
});

test('impact shows the full directory list when a deeper result exceeds the canvas cap', async t => {
  const { page, errors } = await open(t);
  const root = 'lib/base.ts', direct = 'middle/api.ts', far = 'bin/run.ts';
  const consumers = Array.from({ length: 95 }, (_, i) => `services/service-${i}.ts`);
  const link = (from, to) => ({ from, to, kind: 'import', resolution: 'resolved' });
  await page.route('**/api/analyze', route => route.fulfill({ json: {
    nodes: [root, direct, far, ...consumers].map(id => ({ id })),
    edges: [link(direct, root), link(root, direct), ...consumers.map(id => link(id, direct)), link(far, consumers[0])],
  } }));
  await analyze(page, defaultRepo, true);
  await search(page, root);
  await page.getByRole('complementary', { name: 'File inspector' }).getByRole('button', { name: 'Impact', exact: true }).click();
  const impact = page.getByRole('complementary', { name: 'Impact' });
  await impact.getByText('1 dependent in the analyzed graph.').waitFor();
  await impact.getByRole('heading', { name: 'middle' }).waitFor();
  await arranged(page);
  assert.deepEqual((await canvasState(page)).nodes.filter(node => !node.id.startsWith('\0')).map(node => node.id).sort(), [root, direct]);
  await impact.getByLabel('Depth', { exact: true }).selectOption('2');
  await impact.getByText('96 dependents in the analyzed graph.').waitFor();
  await impact.getByRole('heading', { name: 'services' }).waitFor();
  await impact.getByRole('button', { name: /service-94\.ts/ }).waitFor();
  await page.getByText(/The impact graph exceeds the canvas limits/).waitFor();
  assert.equal(await page.locator('.graph-surface canvas').count(), 0);
  await impact.getByLabel('Depth', { exact: true }).selectOption('all');
  await impact.getByText('97 dependents in the analyzed graph.').waitFor();
  await impact.getByRole('heading', { name: 'bin' }).waitFor();
  await impact.getByRole('button', { name: /service-94\.ts/ }).click();
  await page.getByRole('complementary', { name: 'File inspector' }).getByRole('button', { name: 'Close inspector' }).click();
  await impact.getByText('97 dependents in the analyzed graph.').waitFor();
  assert.deepEqual(errors, []);
});

test('impact follows incoming call edges in Functions view', async t => {
  const { page, errors } = await open(t);
  await chooseFolder(page, fixture);
  await page.getByRole('button', { name: 'Functions', exact: true }).click();
  await search(page, 'step', /^step\(\).*lib\/service\.ts/);
  await page.getByRole('complementary', { name: 'Function inspector' }).getByRole('button', { name: 'Impact', exact: true }).click();
  const impact = page.getByRole('complementary', { name: 'Impact' });
  await impact.getByText(/callers? in the analyzed graph/).waitFor();
  await impact.getByRole('button', { name: /^arrow\(/ }).waitFor();
  assert.equal(await impact.getByRole('button', { name: /^leaf\(/ }).count(), 0);
  assert.deepEqual(errors, []);
});

test('snapshot export restores the graph and view with the analysis API disconnected', async t => {
  const { page, errors } = await open(t);
  const golden = JSON.parse(readFileSync(new URL('./fixtures/snapshot-v1.0.json', import.meta.url), 'utf8'));
  const sample = '<img src=x onerror="alert(1)"><script>window.snapshotScriptRan = true</script>';
  golden.graph.sourceExcerpts['["app/main.ts",0,0,0,31]'] = sample;
  await page.route('**/api/analyze', route => route.fulfill({ json: { ...golden.graph, source: golden.source } }));
  await analyze(page, 'https://github.com/cockpit-test/example', true);
  await search(page, 'app/main.ts');
  await page.getByRole('complementary', { name: 'File inspector' }).waitFor();
  await page.getByRole('button', { name: 'Export…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Export graph' });
  await dialog.getByRole('button', { name: 'Snapshot JSON' }).click();
  const downloading = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Download snapshot' }).click();
  const download = await downloading;
  assert.equal(download.suggestedFilename(), 'example-01234567.cockpit.json');
  const bytes = await readFile(await download.path());
  const saved = JSON.parse(bytes.toString());
  assert.deepEqual(saved.viewState, { mode: 'overview', focusedNode: 'app/main.ts', expandedFolders: ['app'] });
  assert.equal(saved.theme, undefined);
  await page.unroute('**/api/analyze');
  let requests = 0;
  await page.route('**/api/**', route => { requests++; return route.abort(); });
  await page.getByRole('button', { name: 'Files', exact: true }).click();

  const importFile = async buffer => {
    const choosing = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Import snapshot' }).click();
    await (await choosing).setFiles({ name: 'snapshot.cockpit.json', mimeType: 'application/json', buffer });
  };
  await importFile(bytes);
  await page.getByText(/Loaded from a snapshot.*Commit 0123456789ab/).waitFor();
  await page.getByRole('button', { name: 'Overview', pressed: true }).waitFor();
  await page.getByRole('button', { name: 'Inspect dependency to lib/leaf.ts' }).click();
  const excerpt = page.locator('.source-excerpt');
  await excerpt.filter({ hasText: sample }).waitFor();
  assert.equal(await excerpt.locator('img, script').count(), 0);
  assert.equal(await page.evaluate(() => window.snapshotScriptRan), undefined);
  const permalink = await page.getByRole('link', { name: 'Open on GitHub' }).first().getAttribute('href');
  assert.match(permalink, new RegExp(golden.source.commit));
  await importFile(Buffer.from(JSON.stringify({ ...saved, schemaVersion: { major: 99, minor: 0 } })));
  await page.getByRole('alert').getByText(/major version 99 is unsupported/).waitFor();
  await page.getByText(/Loaded from a snapshot/).waitFor();
  const rejected = JSON.parse(bytes.toString());
  rejected.graph.edges.push(rejected.graph.edges[0]);
  await importFile(Buffer.from(JSON.stringify(rejected)));
  await page.getByRole('alert').getByText(/duplicate file edge/).waitFor();
  assert.ok(await excerpt.filter({ hasText: sample }).isVisible());
  assert.equal(requests, 0);
  assert.deepEqual(errors, []);
});

test('starts empty, blocks duplicate submissions and retains results through failure and retry', async t => {
  const { page, errors } = await open(t);
  const sources = page.getByRole('group', { name: 'Source type' });
  assert.deepEqual(await sources.getByRole('button').allTextContents(), ['GitHub', 'Local folder']);
  await page.getByRole('button', { name: 'Import snapshot' }).waitFor();
  const frame = page.locator('.canvas-frame');
  const loading = frame.locator('.analysis-loading');
  assert.equal(await frame.locator('canvas').count(), 0);
  assert.equal(await frame.textContent(), '');
  assert.equal(await page.evaluate(() => window.explorerWorkers.started), 0);

  let releaseGithub;
  const githubResponse = new Promise(resolve => { releaseGithub = resolve; });
  let githubRequests = 0;
  await page.route('**/api/analyze', async route => {
    githubRequests++;
    await githubResponse;
    await route.fulfill({ json: { nodes: [{ id: 'first.ts' }], edges: [] } });
  });
  await page.getByLabel('Repository URL').fill(defaultRepo);
  await page.getByRole('button', { name: 'Analyze repository' }).evaluate(button => {
    button.form.requestSubmit();
    button.form.requestSubmit();
  });
  await loading.waitFor();
  assert.equal(await loading.locator('.sr-only').textContent(), 'Cloning and analyzing repository…');
  assert.equal(await frame.locator('canvas').count(), 0);
  const animation = await loading.evaluate(element => {
    const text = element.querySelector('[aria-hidden]');
    const characters = [...text.children];
    const center = rect => [rect.x + rect.width / 2, rect.y + rect.height / 2];
    const actual = center(text.getBoundingClientRect());
    const expected = center(element.parentElement.getBoundingClientRect());
    const effects = characters.map(letter => letter.getAnimations()[0]);
    effects.forEach(effect => { effect.pause(); effect.currentTime = 0; });
    const colors = () => characters.map(letter => getComputedStyle(letter).color);
    const muted = colors();
    effects.forEach(effect => { effect.currentTime = 342; });
    const highlighted = colors();
    effects.forEach(effect => { effect.currentTime = 2242; });
    return {
      centered: actual.every((point, i) => Math.abs(point - expected[i]) < 1),
      text: text.textContent,
      muted: muted.every(color => color === 'rgb(163, 163, 172)'),
      staggered: highlighted[0] === 'rgb(255, 255, 255)' && highlighted.at(-1) === muted.at(-1),
      repeat: colors().every((color, i) => color === highlighted[i]),
    };
  });
  assert.deepEqual(animation, {
    centered: true, text: 'Cloning and analyzing repository…', muted: true, staggered: true, repeat: true,
  });
  await page.getByRole('button', { name: 'Local folder' }).click();
  assert.ok(await page.getByRole('button', { name: 'Select folder' }).isDisabled());
  releaseGithub();
  await arranged(page);
  assert.equal(githubRequests, 1);
  assert.equal(await loading.count(), 0);
  await search(page, 'first.ts');
  await page.getByRole('complementary', { name: 'File inspector' }).waitFor();

  await page.emulateMedia({ reducedMotion: 'reduce' });
  let releaseLocal;
  const localResponse = new Promise(resolve => { releaseLocal = resolve; });
  let uploads = 0;
  await page.route('**/api/analyze-upload', async route => {
    if (++uploads === 2) return route.fulfill({ json: { nodes: [{ id: 'retried.ts' }], edges: [] } });
    await localResponse;
    await route.fulfill({ status: 500, json: errorEnvelope('analyzer_failed') });
  });
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Select folder' }).click();
  await (await chooser).setFiles(fixture);
  await loading.waitFor();
  assert.equal(await loading.locator('.sr-only').textContent(), 'Analyzing local folder…');
  assert.equal(await loading.evaluate(element => element.getAnimations({ subtree: true }).length), 0);
  assert.deepEqual((await canvasState(page)).nodes.map(node => node.id), ['first.ts']);
  assert.equal(await page.getByRole('complementary', { name: 'File inspector' }).count(), 1);
  assert.equal(await page.getByRole('searchbox').inputValue(), 'first.ts');
  releaseLocal();
  await page.getByRole('alert').getByText('The analyzer could not complete this analysis. Retry or try a smaller folder.').waitFor();
  assert.equal(await loading.count(), 0);
  assert.deepEqual((await canvasState(page)).nodes.map(node => node.id), ['first.ts']);
  await page.getByRole('button', { name: 'Retry analysis' }).click();
  await page.waitForFunction(() => document.querySelector('.graph-surface')?._cyreg?.cy?.getElementById('node:retried.ts').length);
  await arranged(page);
  assert.equal(uploads, 2);
  assert.equal(await page.getByRole('alert').count(), 0);

  await page.unroute('**/api/analyze');
  await page.route('**/api/analyze', route => route.fulfill({ json: { nodes: [{ id: 'next.ts' }], edges: [] } }));
  assert.equal((await analyze(page)).status(), 200);
  await arranged(page);
  assert.deepEqual((await canvasState(page)).nodes.map(node => node.id), ['next.ts']);
  assert.equal(await page.getByRole('alert').count(), 0);
  assert.deepEqual(errors, []);
});

test('canceling the directory picker keeps the result until a folder is selected', async t => {
  const { page, errors } = await open(t);
  await page.route('**/api/analyze', route => route.fulfill({ json: { nodes: [{ id: 'previous.ts' }], edges: [] } }));
  assert.equal((await analyze(page)).status(), 200);
  await arranged(page);
  await page.evaluate(() => {
    Object.defineProperty(window, 'showDirectoryPicker', { value: async () => { throw new DOMException('', 'AbortError'); } });
  });
  await page.getByRole('button', { name: 'Local folder' }).click();
  const selectFolder = page.getByRole('button', { name: 'Select folder' });
  await selectFolder.click();
  assert.deepEqual((await canvasState(page)).nodes.map(node => node.id), ['previous.ts']);
  assert.equal(await page.locator('.analysis-loading').count(), 0);

  await page.evaluate(() => {
    Object.defineProperty(window, 'showDirectoryPicker', { value: async () => ({
      name: 'project',
      async *values() {
        await new Promise(resolve => { window.finishFolderScan = resolve; });
        yield { kind: 'file', name: 'selected.ts', getFile: async () => new File(['export {}'], 'selected.ts') };
      },
    }) });
  });
  await page.route('**/api/analyze-upload', route => route.fulfill({ json: { nodes: [{ id: 'selected.ts' }], edges: [] } }));
  await selectFolder.click();
  const loading = page.locator('.analysis-loading');
  await loading.waitFor();
  assert.equal(await loading.locator('.sr-only').textContent(), 'Analyzing local folder…');
  assert.deepEqual((await canvasState(page)).nodes.map(node => node.id), ['previous.ts']);
  await page.evaluate(() => window.finishFolderScan());
  await page.waitForFunction(() => document.querySelector('.graph-surface')?._cyreg?.cy.nodes()
    .some(node => node.data('canonicalId') === 'selected.ts'));
  await arranged(page);
  assert.deepEqual((await canvasState(page)).nodes.map(node => node.id), ['selected.ts']);
  assert.equal(await loading.count(), 0);
  assert.deepEqual(errors, []);
});

test('request progress shows stages and can be canceled while waiting for a graph', async t => {
  const { page } = await open(t);
  await page.evaluate(() => {
    const fetchResponse = window.fetch;
    window.fetch = (url, options) => {
      if (url !== '/api/analyze') return fetchResponse(url, options);
      const stream = new ReadableStream({
        start(controller) {
          const encoder = new TextEncoder();
          window.sendAnalysisEvent = value => controller.enqueue(encoder.encode(JSON.stringify(value) + '\n'));
          window.sendAnalysisEvent({ stage: 'acquire' });
          options.signal.addEventListener('abort', () => controller.error(options.signal.reason), { once: true });
        },
      });
      return Promise.resolve(new Response(stream, { headers: { 'Content-Type': 'application/vnd.cockpit.analysis+ndjson' } }));
    };
  });
  await page.getByLabel('Repository URL').fill(defaultRepo);
  await page.getByRole('button', { name: 'Analyze repository' }).click();
  const progress = page.locator('.analysis-loading .sr-only');
  await progress.getByText('Acquiring source…', { exact: true }).waitFor();
  for (const [stage, label] of [['discover', 'Discovering files…'], ['go', 'Analyzing Go…'],
    ['build', 'Building the graph…'], ['transfer', 'Receiving the graph…']]) {
    await page.evaluate(stage => window.sendAnalysisEvent({ stage }), stage);
    await progress.getByText(label, { exact: true }).waitFor();
  }
  await page.getByRole('button', { name: 'Cancel analysis' }).click();
  await page.getByText('Analysis canceled.', { exact: true }).waitFor();
});

test('cancel aborts the browser signal and a late response cannot replace its retry', async t => {
  const { page, errors } = await open(t);
  let first = true;
  let retriedUrl;
  await page.route('**/api/analyze', route => {
    const id = first ? 'previous.ts' : 'retried.ts';
    if (!first) retriedUrl = route.request().postDataJSON().repoUrl;
    first = false;
    return route.fulfill({ json: { nodes: [{ id }], edges: [] } });
  });
  await analyze(page);
  await arranged(page);
  await page.evaluate(() => {
    const fetch = window.fetch.bind(window);
    window.fetch = (url, options) => {
      if (url !== '/api/analyze') return fetch(url, options);
      window.fetch = fetch;
      window.canceledRunSignal = options.signal;
      return new Promise(resolve => {
        window.finishCanceledRun = () => resolve(Response.json({ nodes: [{ id: 'stale.ts' }], edges: [] }));
      });
    };
  });
  const repo = 'https://github.com/cockpit-test/retry';
  await page.getByLabel('Repository URL').fill(repo);
  await page.getByRole('button', { name: 'Analyze repository' }).click();
  await page.waitForFunction(() => !!window.canceledRunSignal);
  await page.getByRole('button', { name: 'Cancel analysis' }).click();
  assert.equal(await page.evaluate(() => window.canceledRunSignal.aborted), true);
  await page.getByText('Analysis canceled.', { exact: true }).waitFor();
  assert.deepEqual((await canvasState(page)).nodes.map(node => node.id), ['previous.ts']);
  await page.getByRole('button', { name: 'Retry analysis' }).click();
  await page.waitForFunction(() => document.querySelector('.graph-surface')?._cyreg?.cy?.getElementById('node:retried.ts').length);
  assert.equal(retriedUrl, repo);
  await page.evaluate(() => {
    window.finishCanceledRun();
    return new Promise(resolve => setTimeout(resolve, 100));
  });
  assert.deepEqual((await canvasState(page)).nodes.map(node => node.id), ['retried.ts']);
  assert.deepEqual(errors, []);
});

test('compiler-backed upload, call evidence, focus, expansion and file navigation', async t => {
  const { page, errors } = await open(t);
  const data = await chooseFolder(page, fixture);
  assert.ok(data.functionGraph.edges.some(edge => edge.caller === edge.callee));
  assert.ok(data.functionGraph.nodes.filter(node => node.name === 'same').length >= 2);
  await arranged(page);
  await search(page, 'app/consumer.ts');
  const file = page.getByRole('complementary', { name: 'File inspector' });
  await file.getByText('Direct dependencies', { exact: true }).waitFor();
  await file.getByText(/Unresolved dependencies/).click();
  await file.getByText('./missing', { exact: true }).waitFor();
  assert.match(await file.locator('.source-excerpt').first().textContent(), /from '\.\/missing'/);
  await file.getByRole('button', { name: 'Inspect dependency to lib/index.ts' }).click();
  const dependency = page.getByRole('complementary', { name: 'Dependency inspector' });
  await dependency.getByText('forwarded', { exact: false }).first().waitFor();
  await dependency.getByText('app/tsconfig.json', { exact: true }).waitFor();
  assert.match(await dependency.locator('.source-excerpt').first().textContent(), /^import /);
  const references = dependency.locator('.inspector-section').filter({ has: page.getByRole('heading', { name: 'Symbol references' }) });
  await references.getByText('Referenced declaration', { exact: true }).first().waitFor();
  assert.ok((await references.locator('.source-location').allTextContents()).some(text => text.startsWith('lib/service.ts:')));
  await dependency.getByRole('button', { name: /consumer\.ts/ }).click();
  await file.getByRole('button', { name: 'Inspect dependency to lib/service.ts' }).click();
  await dependency.getByRole('button', { name: /entry.*overloaded/ }).click();
  const call = page.getByRole('complementary', { name: 'Call inspector' });
  await call.getByText('Target declaration', { exact: true }).first().waitFor();
  const fn = page.getByRole('complementary', { name: 'Function inspector' });
  assert.equal(await call.getByText('Target declaration', { exact: true }).count(), 2);
  assert.equal(await call.getByText('Selected overload', { exact: true }).count(), 2);
  assert.equal(await call.locator('.evidence-list li').count(), 2);
  const sites = await call.locator('.evidence-list li .source-location:first-of-type').allTextContents();
  assert.ok(sites.every(site => site.startsWith('app/consumer.ts:')));
  assert.notEqual(sites[0], sites[1]);
  assert.ok((await call.locator('.source-excerpt').allTextContents()).some(text => text.includes('overloaded(')));
  await call.getByRole('button', { name: /overloaded.*lib\/service/ }).click();
  await fn.getByText('Direct callers', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Back to files' }).click();
  await dependency.getByText('Calls between files', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Functions', exact: true }).click();
  await fn.getByText('Direct callers', { exact: true }).waitFor();
  await fn.getByRole('button', { name: 'Open declaration file' }).click();
  await file.getByText('lib/service.ts', { exact: true }).waitFor();
  await file.getByRole('button', { name: 'Explore functions' }).click();
  await page.getByRole('heading', { name: 'Function calls' }).waitFor();
  await page.getByText('Partial function analysis', { exact: true }).waitFor();
  await search(page, 'arrow', /^arrow\(\).*app\/consumer/);
  await arranged(page);
  const arrow = data.functionGraph.nodes.find(node => node.qualifiedName === 'arrow').id;
  const step = data.functionGraph.nodes.find(node => node.qualifiedName === 'step').id;
  const arrowState = await canvasState(page);
  assert.ok(arrowState.edges.some(edge => edge.source === arrow && edge.target === step && edge.classes.includes('dependency')));
  assert.ok(arrowState.edges.some(edge => edge.target === arrow && edge.classes.includes('dependent')));
  await tapEdge(page, arrowState.edges.find(edge => edge.source === arrow && edge.target === step).id);
  await call.getByText('Call sites', { exact: true }).waitFor();
  await search(page, 'recurse');
  await arranged(page);
  assert.ok((await canvasState(page)).edges.some(edge => edge.loop && edge.drawable));
  await fn.getByRole('button', { name: /Inspect call to app\/consumer/ }).click();
  await call.getByText('Call sites', { exact: true }).waitFor();
  await search(page, 'dispatch');
  await fn.getByText('Unresolved and ambiguous calls', { exact: false }).click();
  await fn.getByText('Ambiguous', { exact: true }).waitFor();
  assert.equal(await fn.getByText('None recorded.', { exact: true }).count(), 2);
  await page.locator('.graph-surface').click({ position: { x: 10, y: 10 } });
  assert.equal(await fn.count(), 0);
  await page.getByRole('button', { name: 'Back to files' }).click();
  await file.getByText('lib/service.ts', { exact: true }).waitFor();
  await file.getByRole('button', { name: 'Close inspector' }).click();
  assert.equal(await file.count(), 0);
  await arranged(page);
  assert.deepEqual(errors, []);
});

test('file inspector names third-party packages alongside their import sites', async t => {
  const root = await mkdtemp(join(tmpdir(), 'cockpit-third-party-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'package.json'), JSON.stringify({ dependencies: {
    '@vendor/kit': '^1.0.0', 'local-link': 'file:./local', alias: 'npm:real-package@^1.0.0',
  } }));
  await writeFile(join(root, 'index.ts'), "import '@vendor/kit/http';\nimport 'alias';\nimport 'node:fs';\nimport './local';\nimport 'mystery';\nimport 'local-link';\n");
  await writeFile(join(root, 'local.ts'), 'export const local = true;');
  const { page, errors } = await open(t);
  const graph = await chooseFolder(page, root);
  assert.deepEqual(graph.nodes.map(node => node.id), ['index.ts', 'local.ts']);
  assert.deepEqual(graph.externalImports.map(imported => [imported.packageName, imported.specifier]), [
    ['@vendor/kit', '@vendor/kit/http'], ['real-package', 'alias'],
  ]);
  await arranged(page);
  await search(page, 'index.ts');
  const inspector = page.getByRole('complementary', { name: 'File inspector' });
  await inspector.getByText('Third-party imports (2)', { exact: true }).click();
  const imports = inspector.locator('details').filter({ has: page.getByText('Third-party imports (2)', { exact: true }) });
  await imports.getByText('@vendor/kit', { exact: true }).waitFor();
  await imports.getByText('@vendor/kit/http', { exact: true }).waitFor();
  await imports.getByText('real-package', { exact: true }).waitFor();
  const excerpt = imports.locator('.source-excerpt[data-highlighted="true"]').first();
  assert.equal(await excerpt.textContent(), "import '@vendor/kit/http';");
  const color = await excerpt.locator('span').filter({ hasText: /^import$/ }).evaluate(span => getComputedStyle(span).color);
  const stringColor = await excerpt.locator('span').filter({ hasText: /@vendor\/kit\/http/ }).evaluate(span => getComputedStyle(span).color);
  assert.notEqual(color, stringColor);
  const light = page.getByRole('button', { name: /Switch to light theme/ });
  await light.click();
  await page.waitForFunction(original => Array.from(document.querySelectorAll('.source-excerpt[data-highlighted="true"] span'))
    .some(span => span.textContent === 'import' && getComputedStyle(span).color !== original), color);
  assert.equal(await excerpt.textContent(), "import '@vendor/kit/http';");
  assert.deepEqual(errors, []);
});

test('source excerpts remain readable if highlighting cannot load', async t => {
  const { page, errors } = await open(t);
  await page.route('**/assets/sourceHighlighting-*.js', route => route.fulfill({ status: 503 }));
  await chooseFolder(page, fixture);
  await arranged(page);
  await search(page, 'app/consumer.ts');
  const file = page.getByRole('complementary', { name: 'File inspector' });
  const failedHighlight = page.waitForResponse(response => response.url().includes('/sourceHighlighting-') && response.status() === 503);
  await file.getByRole('button', { name: 'Inspect dependency to lib/index.ts' }).click();
  await failedHighlight;
  const dependency = page.getByRole('complementary', { name: 'Dependency inspector' });
  const excerpt = dependency.locator('.source-excerpt').first();
  assert.match(await excerpt.textContent(), /^import /);
  assert.equal(await excerpt.getAttribute('data-highlighted'), null);
  assert.deepEqual(errors, []);
});

test('folder upload reports skipped directories and unsupported files', async t => {
  const root = await mkdtemp(join(tmpdir(), 'cockpit-exclusions-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'dist'));
  await writeFile(join(root, 'dist', 'generated.ts'), 'export const generated = true;');
  await writeFile(join(root, 'dist', 'bundle.js'), 'exports.generated = true;');
  await writeFile(join(root, 'diagram.html'), '<p>Source diagram</p>');
  await writeFile(join(root, 'index.ts'), 'export const retained = true;');
  const { page, errors } = await open(t);
  const graph = await chooseFolder(page, root);
  assert.deepEqual(graph.nodes.map(node => node.id), ['index.ts']);
  await page.getByText('Excluded from analysis', { exact: true }).click();
  await page.getByText('Filtered directories (1)', { exact: true }).waitFor();
  await page.getByText('dist', { exact: true }).waitFor();
  await page.getByText('Unsupported files (1)', { exact: true }).waitFor();
  await page.getByText('diagram.html', { exact: true }).waitFor();
  assert.deepEqual(errors, []);
});

test('folder upload uses a nested compile database and shows its context', { skip: !native }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'cockpit-compile-context-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'build', 'debug'), { recursive: true });
  await mkdir(join(root, 'include'));
  await writeFile(join(root, 'main.c'), '#include <api.h>\nint main(void) { return leaf(); }\n');
  await writeFile(join(root, 'include', 'api.h'), 'static int leaf(void) { return 1; }\n');
  await writeFile(join(root, 'build', 'debug', 'ignored.c'), 'int ignored(void) { return 0; }\n');
  await writeFile(join(root, 'build', 'debug', 'compile_commands.json'), JSON.stringify([{
    directory: '/workspace/build/debug', file: '/workspace/main.c',
    arguments: ['clang', '-I/workspace/include', '-c', '/workspace/main.c'],
  }]));
  const { page, errors } = await open(t);
  const graph = await chooseFolder(page, root);
  assert.deepEqual(graph.nodes.map(node => node.id), ['include/api.h', 'main.c']);
  assert.ok(graph.edges.some(edge => edge.from === 'main.c' && edge.to === 'include/api.h'));
  await arranged(page);
  await search(page, 'main.c');
  await page.getByRole('button', { name: 'Inspect dependency to include/api.h' }).click();
  const inspector = page.getByRole('complementary', { name: 'Dependency inspector' });
  await inspector.getByText('build/debug/compile_commands.json', { exact: true }).waitFor();
  assert.equal(await inspector.locator('.source-excerpt[data-highlighted="true"]').first().textContent(), '#include <api.h>');
  assert.deepEqual(errors, []);
});

test('production C++ highlighting loads the compressed grammar on demand', { skip: !native }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'cockpit-cpp-highlighting-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'main.cpp'), '#include "metrics.hpp"\nint main() { return readValue(); }\n');
  await writeFile(join(root, 'metrics.hpp'), 'inline int readValue() noexcept { return 42; }\n');
  const { page, errors } = await open(t);
  const graph = await chooseFolder(page, root);
  assert.ok(graph.edges.some(edge => edge.from === 'main.cpp' && edge.to === 'metrics.hpp'));
  await page.getByText('Language coverage', { exact: true }).click();
  await page.getByText(/Missing compile commands/).first().waitFor();
  await page.getByText('Language coverage', { exact: true }).click();
  await arranged(page);
  const grammarLoaded = await page.evaluate(() => performance.getEntriesByType('resource')
    .some(entry => entry.name.includes('cockpit-cpp-grammar-')));
  assert.equal(grammarLoaded, false);

  await search(page, 'main.cpp');
  const grammarResponse = page.waitForResponse(response => response.url().includes('cockpit-cpp-grammar-'));
  await page.getByRole('button', { name: 'Inspect dependency to metrics.hpp' }).click();
  const grammar = await grammarResponse;
  assert.ok(grammar.ok());
  assert.ok((await grammar.body()).byteLength < 500_000);
  await page.getByRole('button', { name: /main.*readValue/ }).click();
  const call = page.getByRole('complementary', { name: 'Call inspector' });
  const declaration = call.locator('.source-excerpt[data-highlighted="true"]').filter({ hasText: 'noexcept' });
  assert.equal(await declaration.textContent(), 'inline int readValue() noexcept { return 42; }');
  const keyword = await declaration.locator('span').filter({ hasText: /\bnoexcept\b/ }).evaluate(span => getComputedStyle(span).color);
  const literal = await declaration.locator('span').filter({ hasText: '42' }).evaluate(span => getComputedStyle(span).color);
  assert.notEqual(keyword, literal);
  assert.deepEqual(errors, []);
});

test('cycle filter, medium cap and canceled layouts', async t => {
  const { page, errors } = await open(t);
  await chooseFolder(page, cycles);
  await arranged(page);
  const canvases = await page.locator('.graph-surface canvas').count();
  assert.ok(canvases > 0);
  await page.getByLabel('Circular dependencies').selectOption('0');
  await arranged(page);
  assert.ok((await canvasState(page)).edges.every(edge => edge.classes.includes('cycle')));
  await search(page, 'node1.ts');
  await page.getByRole('complementary', { name: 'File inspector' }).getByText('Circular dependency', { exact: true }).waitFor();
  await page.locator('.graph-surface').click({ position: { x: 10, y: 10 } });
  await page.route('**/api/analyze', route => route.fulfill({ json: medium }));
  assert.equal((await analyze(page)).status(), 200);
  await page.getByText('Showing 90 of 200 files.', { exact: false }).waitFor();
  await arranged(page);
  const positions = (await canvasState(page)).nodes;
  assert.equal(positions.length, 90);
  for (let i = 0; i < positions.length; i++) {
    for (const other of positions.slice(i + 1)) {
      const a = positions[i].bounds, b = other.bounds;
      assert.ok(a.x2 <= b.x1 || b.x2 <= a.x1 || a.y2 <= b.y1 || b.y2 <= a.y1, 'Nodes overlap');
    }
  }
  await search(page, medium.nodes.at(-1).id);
  await page.getByRole('complementary', { name: 'File inspector' }).getByText(medium.nodes.at(-1).id, { exact: true }).waitFor();
  for (let i = 0; i < 3; i++) {
    await page.getByRole('button', { name: 'Functions', exact: true }).click();
    await page.getByRole('button', { name: 'Back to files' }).click();
  }
  await arranged(page);
  assert.equal(await page.locator('.graph-surface canvas').count(), canvases);
  assert.equal(await page.evaluate(() => window.explorerWorkers.active), 0);
  assert.deepEqual(errors, []);
});

test('coverage shows failed and zero-edge languages before opening details', async t => {
  const { page } = await open(t);
  await page.route('**/api/analyze', route => route.fulfill({ json: {
    nodes: [{ id: 'main.py' }], edges: [], languageCoverage: [
      { language: 'python', root: '.', analyzer: 'jedi', status: 'failed', filesDiscovered: 21, filesAnalyzed: 0,
        filesVerified: 0, filesExcluded: 1, filesSkipped: 20, edgeCount: 0,
        skippedGroups: [{ reason: 'analyzer-failed', count: 20, examples: ['main.py'] }], diagnostics: ['The isolated analyzer timed out.'] },
      { language: 'go', root: '.', analyzer: 'go/packages', status: 'complete', filesDiscovered: 20, filesAnalyzed: 20,
        filesVerified: 20, filesExcluded: 0, filesSkipped: 0, edgeCount: 0, skippedGroups: [], diagnostics: [] },
    ],
  } }));
  await analyze(page, defaultRepo, true);
  await page.getByText('Python: 0 of 20 files verified', { exact: true }).waitFor();
  await page.getByText('Analyzer failed (20)', { exact: true }).filter({ visible: true }).waitFor();
  await page.getByRole('alert').filter({ hasText: 'Python analysis failed. The isolated analyzer timed out.' }).waitFor();
  await page.getByRole('alert').filter({ hasText: 'Go analysis returned no edges.' }).waitFor();
});

test('mixed-language local upload reports missing analyzer or shows native dependencies', async t => {
  const { page, errors } = await open(t);
  const data = await chooseFolder(page, mixed);
  assert.equal(data.languageCoverage.length, 7);
  await arranged(page);
  await page.getByText('Language coverage', { exact: false }).click();
  await page.getByText(/of \d+ files verified/).first().waitFor();
  await page.locator('.coverage .evidence-list li').filter({ hasText: 'Go ·' }).getByText('Stable', { exact: true }).waitFor();
  await page.locator('.coverage .evidence-list li').filter({ hasText: 'C++ ·' }).getByText('Experimental', { exact: true }).waitFor();
  if (native) {
    assert.ok(data.edges.some(edge => edge.from === 'go/main.go' && edge.kind === 'package' && edge.resolution === 'resolved'));
    assert.ok(data.edges.some(edge => edge.from === 'java/src/app/Runner.java' && edge.kind === 'import'));
    const { edges } = await canvasState(page);
    assert.ok(edges.some(edge => edge.source === 'go/main.go' && edge.target.startsWith('package:go:') && edge.drawable));
    assert.ok(edges.some(edge => edge.source === 'java/src/app/Runner.java' && edge.target === 'java/src/other/Base.java' && edge.drawable));
    await page.getByText('Heuristic edge', { exact: true }).waitFor();
    assert.ok(await page.locator('.graph-surface').evaluate(element =>
      element._cyreg.cy.edges('.heuristic-edge').some(edge => edge.style('line-style') === 'dotted')));
    await search(page, 'java/src/app/Runner.java');
    await page.getByRole('button', { name: 'Inspect dependency to java/src/other/Base.java' }).click();
    const inspector = page.getByRole('complementary', { name: 'Dependency inspector' });
    await inspector.getByRole('heading', { name: 'Import sites' }).waitFor();
    await inspector.getByRole('heading', { name: 'Reference sites' }).waitFor();
    await page.getByRole('button', { name: 'Functions', exact: true }).click();
    await search(page, 'Runner.text');
    await page.getByRole('button', { name: /Inspect call to java\/src\/app\/Runner.java/ }).click();
    const calls = page.getByRole('complementary', { name: 'Call inspector' });
    await calls.getByText('Target declaration').waitFor();
    await calls.getByText('Selected overload').waitFor();
    assert.deepEqual(errors, []);
    return;
  }
  await page.getByText(/Configure the Cockpit native analyzer image/).first().waitFor();
  assert.ok(!data.nodes.some(node => node.kind === 'package'));
  await search(page, 'python/pkg/main.py');
  const file = page.getByRole('complementary', { name: 'File inspector' });
  await file.getByText('Python', { exact: true }).waitFor();
  await file.getByText('Direct dependencies', { exact: true }).waitFor();
  assert.equal(await file.getByRole('button', { name: /Inspect dependency/ }).count(), 0);
  await page.getByRole('button', { name: 'Functions', exact: true }).click();
  assert.ok(data.functionGraph.nodes.every(node => ['javascript', 'typescript'].includes(node.language)));
  await page.getByRole('button', { name: 'Back to files' }).click();
  await file.waitFor();
  await arranged(page);
  assert.deepEqual(errors, []);
});

test('a Java file edge displays import and reference evidence together', async t => {
  const { page, errors } = await open(t);
  const from = 'java/Consumer.java';
  const to = 'java/Supplier.java';
  const site = { file: from, startColumn: 0, endColumn: 6 };
  await page.route('**/api/analyze', route => route.fulfill({ json: {
    nodes: [{ id: from, language: 'java' }, { id: to, language: 'java' }],
    edges: [{ from, to, kind: 'import', evidence: [{ ...site, startLine: 0, endLine: 0 }],
      additionalEvidence: { reference: [{ ...site, startLine: 2, endLine: 2 }] } }],
  } }));
  assert.equal((await analyze(page)).status(), 200);
  await search(page, from);
  await page.getByRole('button', { name: 'Inspect dependency to ' + to }).click();
  const inspector = page.getByRole('complementary', { name: 'Dependency inspector' });
  await inspector.getByRole('heading', { name: 'Import sites' }).waitFor();
  await inspector.getByRole('heading', { name: 'Reference sites' }).waitFor();
  assert.deepEqual(await inspector.locator('.source-location').allTextContents(), [
    from + ':1:1–1:7', from + ':3:1–3:7'
  ]);
  assert.deepEqual(errors, []);
});

test('handles incomplete and empty responses at a narrow viewport', async t => {
  const { page, errors } = await open(t, { viewport: { width: 420, height: 780 } });
  await page.route('**/api/analyze', route => route.fulfill({ json: { nodes: [], edges: [] } }));
  await analyze(page);
  await page.getByText('No supported source files were found.', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Functions', exact: true }).click();
  await page.getByText('Function analysis is unavailable for this result.', { exact: true }).waitFor();
  await page.unroute('**/api/analyze');
  await page.route('**/api/analyze', route => route.fulfill({ json: { nodes: false, edges: [] } }));
  await analyze(page);
  await page.getByRole('alert').getByText('The analysis server returned an unexpected response.').waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 420);
  assert.deepEqual(errors, []);
});

test('layout failure retries once and falls back to ranked results', async t => {
  const { page, errors } = await open(t, { workerFailure: true });
  await chooseFolder(page, cycles);
  await page.getByText('Graph layout is unavailable. Showing ranked results.').waitFor();
  assert.equal(await page.evaluate(() => window.explorerWorkers.attempts), 2);
  await page.getByRole('region', { name: 'Ranked overview' }).waitFor();
  await search(page, 'node1.ts');
  await page.getByRole('complementary', { name: 'File inspector' }).waitFor();
  assert.equal(errors.filter(error => error.includes('Cockpit graph layout failed')).length, 1);
});

function errorEnvelope(code, details = null) {
  return { requestId: 'test-request-id', error: { code, message: 'Private backend diagnostic', hint: null, details } };
}

test('common analysis failures expose retry and typed details', async t => {
  const { page } = await open(t);
  const cases = [
    [413, 'repository_too_large', /60 MiB.*50 MiB.*src\/main.ts/,
      { measuredBytes: 60 * 1048576, limitBytes: 50 * 1048576, largest: [{ path: 'src/main.ts', bytes: 30 * 1048576 }] }],
    [404, 'repository_not_found', /The repository could not be opened/],
    [503, 'server_busy', /The analysis server is busy/],
    [503, 'analyzer_unavailable', /The native analyzer is unavailable/]
  ];
  for (const [status, code, message, details] of cases) {
    await page.route('**/api/analyze', route => route.fulfill({
      status, headers: { 'X-Request-Id': 'test-request-id' }, json: errorEnvelope(code, details)
    }));
    await page.getByLabel('Repository URL').fill(defaultRepo);
    await page.getByRole('button', { name: 'Analyze repository' }).click();
    const alert = page.getByRole('alert');
    await alert.getByText(message).waitFor();
    await alert.getByRole('button', { name: 'Retry analysis' }).waitFor();
    assert.equal(await alert.locator('details').getAttribute('open'), null);
    await alert.getByText('Details', { exact: true }).click();
    await alert.getByText(code, { exact: true }).waitFor();
    await alert.getByText('test-request-id', { exact: true }).waitFor();
    await alert.getByRole('button', { name: 'Copy error details' }).waitFor();
    assert.doesNotMatch(await alert.textContent(), /Private backend diagnostic/);
    await page.unroute('**/api/analyze');
  }
});

test('an unreachable backend offers the startup command and retry', async t => {
  const { page } = await open(t);
  const backend = await new Promise(resolve => {
    const listener = express().listen(0, '127.0.0.1', () => resolve(listener));
  });
  const origin = 'http://127.0.0.1:' + backend.address().port;
  await new Promise(resolve => backend.close(resolve));
  await page.evaluate(origin => {
    const fetchRequest = window.fetch;
    window.fetch = (input, options) => fetchRequest(input === '/api/analyze' ? origin + input : input, options);
  }, origin);
  await page.getByLabel('Repository URL').fill(defaultRepo);
  await page.getByRole('button', { name: 'Analyze repository' }).click();
  const alert = page.getByRole('alert');
  await alert.getByText(/The analysis server cannot be reached. Run npm run start:server:production/).waitFor();
  await alert.getByRole('button', { name: 'Retry analysis' }).waitFor();
  await alert.getByText('Details', { exact: true }).click();
  await alert.getByText('network_error', { exact: true }).waitFor();
});

test('a render failure preserves the workspace and can reload the graph', async t => {
  const { page } = await open(t);
  await page.route('**/assets/GraphCanvas-*.js', route => route.fulfill({
    contentType: 'application/javascript',
    body: 'export default function Graph() { if (!window.graphRecovered) throw new Error("Private renderer error"); return "Graph recovered"; }'
  }));
  await chooseFolder(page, cycles, true);
  const alert = page.getByRole('alert').filter({ hasText: 'The graph could not render.' });
  await alert.getByText('The graph could not render.').waitFor();
  await page.getByRole('searchbox').waitFor();
  assert.doesNotMatch(await alert.textContent(), /Private renderer error/);
  await page.evaluate(() => { window.graphRecovered = true; });
  await alert.getByRole('button', { name: 'Reload view' }).click();
  await page.getByText('Graph recovered', { exact: true }).waitFor();
});

test('explicit expansion adds the next caller and callee level', async t => {
  const { page, errors } = await open(t);
  const range = { file: 'chain.ts', startLine: 0, startColumn: 0, endLine: 0, endColumn: 5 };
  const nodes = ['first', 'second', 'third', 'fourth'].map((name, i) => ({
    id: name, name, qualifiedName: name, file: 'chain.ts', kind: 'function',
    declaration: { ...range, startLine: i, endLine: i },
  }));
  const edges = nodes.slice(0, -1).map((node, i) => ({
    id: node.id + '-call', caller: node.id, callee: nodes[i + 1].id, kind: 'call',
    sites: [{ at: node.declaration, target: nodes[i + 1].declaration }],
  }));
  await page.route('**/api/analyze', route => route.fulfill({ json: {
    nodes: [{ id: 'chain.ts' }], edges: [], functionGraph: { nodes, edges, coverage: 'complete' },
  } }));
  await analyze(page);
  await page.getByRole('button', { name: 'Functions', exact: true }).click();
  await search(page, 'first');
  await arranged(page);
  assert.deepEqual((await canvasState(page)).nodes.map(node => node.id), ['first', 'second']);
  const started = await page.evaluate(() => window.explorerWorkers.started);
  await page.getByRole('button', { name: 'Expand neighborhood' }).click();
  await arranged(page);
  assert.ok((await canvasState(page)).nodes.some(node => node.id === 'third'));
  assert.equal(await page.evaluate(() => window.explorerWorkers.started), started + 1);
  await page.getByRole('button', { name: 'Expand neighborhood' }).click();
  await arranged(page);
  assert.ok((await canvasState(page)).nodes.some(node => node.id === 'fourth'));
  await page.locator('.graph-surface').click({ position: { x: 10, y: 10 } });
  await page.getByText('Search for a function or explore functions from a file.', { exact: true }).waitFor();
  assert.deepEqual(errors, []);
});

test('public GitHub ingestion returns both graphs', { skip: !extended || !process.env.COCKPIT_LIVE_GITHUB }, async t => {
  const { page, errors } = await open(t);
  const response = await analyze(page);
  assert.equal(response.status(), 200);
  const graph = await analysisResult(page, response);
  assert.ok(graph.nodes.length && graph.edges.length && graph.functionGraph.nodes.length);
  assert.equal(graph.source.kind, 'github');
  assert.match(graph.source.commit, /^[a-f0-9]{40}$/);
  await arranged(page);
  await search(page, 'index.js');
  await page.getByRole('complementary', { name: 'File inspector' }).waitFor();
  const first = graph.edges[0];
  await tapEdge(page, JSON.stringify([first.from, first.to]));
  const inspector = page.getByRole('complementary', { name: 'Dependency inspector' });
  const permalink = await inspector.getByRole('link', { name: 'Open on GitHub' }).first().getAttribute('href');
  assert.ok(permalink.startsWith(`${defaultRepo}/blob/${graph.source.commit}/`));
  assert.match(permalink, /#L\d+$/);
  assert.deepEqual(errors, []);
});

test('theme toggle, persistence and style application', async t => {
  const { page, errors } = await open(t);
  const logo = page.getByRole('img', { name: 'Cockpit', exact: true });
  await chooseFolder(page, cycles);
  await arranged(page);

  // Default is dark
  assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-theme')), 'dark');
  assert.equal(await logo.getAttribute('src'), '/cockpit.svg');
  const darkNodeBg = await page.evaluate(() => {
    const cy = document.querySelector('.graph-surface')._cyreg.cy;
    return cy.nodes()[0].pstyle('background-color').strValue;
  });
  assert.equal(darkNodeBg, 'rgb(22,22,22)');

  // Segmented theme toggle is visible below export
  const themeGroup = page.locator('.theme-toggle-segmented');
  await themeGroup.waitFor();
  const sunBtn = page.getByRole('button', { name: /Light mode/i });
  const moonBtn = page.getByRole('button', { name: /Dark mode/i });

  // Initially Dark mode is selected
  assert.equal(await moonBtn.getAttribute('aria-pressed'), 'true');
  assert.equal(await sunBtn.getAttribute('aria-pressed'), 'false');

  // Toggle to light mode
  await sunBtn.click();
  assert.equal(await sunBtn.getAttribute('aria-pressed'), 'true');
  assert.equal(await moonBtn.getAttribute('aria-pressed'), 'false');
  assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-theme')), 'light');
  assert.equal(await logo.getAttribute('src'), '/cockpit-light.svg');
  assert.equal(await page.evaluate(() => localStorage.getItem('cockpit-theme')), 'light');

  const lightNodeBg = await page.evaluate(() => {
    const cy = document.querySelector('.graph-surface')._cyreg.cy;
    return cy.nodes()[0].pstyle('background-color').strValue;
  });
  assert.equal(lightNodeBg, 'rgb(255,255,255)');

  // Toggle back to dark mode
  await moonBtn.click();
  assert.equal(await moonBtn.getAttribute('aria-pressed'), 'true');
  assert.equal(await sunBtn.getAttribute('aria-pressed'), 'false');
  assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-theme')), 'dark');
  assert.equal(await page.evaluate(() => localStorage.getItem('cockpit-theme')), 'dark');
  assert.deepEqual(errors, []);
});

test('hide test files toggle filters test nodes and restores them', async t => {
  const { page, errors } = await open(t);
  await chooseFolder(page, fixture);
  await arranged(page);

  const initialNodes = (await canvasState(page)).nodes;
  assert.ok(initialNodes.length > 0);

  // Toggle hide tests
  const toggleBtn = page.getByRole('button', { name: /Hide test files/i });
  await toggleBtn.click();
  await page.waitForFunction(() => {
    const cy = document.querySelector('.graph-surface')?._cyreg?.cy;
    return cy?.nodes().length > 0 && cy.nodes().every(node => !node.data('canonicalId').includes('test'));
  });

  const hiddenState = (await canvasState(page)).nodes;
  assert.equal(hiddenState.filter(n => n.id.includes('test')).length, 0);

  // Toggle back to show tests
  await page.getByRole('button', { name: /Show test files/i }).click();
  await page.waitForFunction(count => document.querySelector('.graph-surface')?._cyreg?.cy?.nodes().length === count,
    initialNodes.length);
  const restoredState = (await canvasState(page)).nodes;
  assert.equal(restoredState.length, initialNodes.length);
  assert.deepEqual(errors, []);
});

test('layout reset restores node positions after manual dragging', async t => {
  const { page, errors } = await open(t);
  await chooseFolder(page, cycles);
  await arranged(page);

  const initialPos = await page.evaluate(() => {
    const cy = document.querySelector('.graph-surface')._cyreg.cy;
    return cy.nodes()[0].position();
  });

  // Drag node manually
  await page.evaluate(pos => {
    const cy = document.querySelector('.graph-surface')._cyreg.cy;
    cy.nodes()[0].position({ x: pos.x + 200, y: pos.y + 150 });
  }, initialPos);

  const draggedPos = await page.evaluate(() => {
    const cy = document.querySelector('.graph-surface')._cyreg.cy;
    return cy.nodes()[0].position();
  });
  assert.notEqual(draggedPos.x, initialPos.x);

  // Click Reset layout
  const started = await page.evaluate(() => window.explorerWorkers.started);
  await page.getByRole('button', { name: 'Reset' }).click();
  await page.waitForFunction(prev => window.explorerWorkers.started > prev && window.explorerWorkers.active === 0, started);
  await arranged(page);

  const resetPos = await page.evaluate(() => {
    const cy = document.querySelector('.graph-surface')._cyreg.cy;
    return cy.nodes()[0].position();
  });
  assert.equal(Math.round(resetPos.x), Math.round(initialPos.x));
  assert.equal(Math.round(resetPos.y), Math.round(initialPos.y));
  assert.deepEqual(errors, []);
});

test('keyboard shortcuts: / for search, Esc to clear selection, F to fit', async t => {
  const { page, errors } = await open(t);
  await chooseFolder(page, cycles);
  await arranged(page);

  // Press / to focus search
  await page.keyboard.press('/');
  assert.ok(await page.locator('#node-search-input').evaluate(el => document.activeElement === el));

  // Type in search, select a node
  await page.keyboard.type('node1');
  await page.keyboard.press('Enter');
  await page.getByRole('complementary', { name: 'File inspector' }).waitFor();
  await page.locator('#node-search-input').evaluate(el => el.blur());

  // Press Esc to clear selection
  await page.keyboard.press('Escape');
  assert.equal(await page.getByRole('complementary', { name: 'File inspector' }).count(), 0);

  // Press F to fit
  const zoomBefore = await page.evaluate(() => document.querySelector('.graph-surface')._cyreg.cy.zoom());
  await page.evaluate(() => document.querySelector('.graph-surface')._cyreg.cy.zoom(2.5));
  await page.keyboard.press('f');
  await page.waitForFunction(zoom => Math.abs(document.querySelector('.graph-surface')?._cyreg?.cy?.zoom() - zoom) < 0.1,
    zoomBefore);
  const zoomAfter = await page.evaluate(() => document.querySelector('.graph-surface')._cyreg.cy.zoom());
  assert.ok(Math.abs(zoomAfter - zoomBefore) < 0.1);
  assert.deepEqual(errors, []);
});

test('node hover details tooltip displays filename and path', async t => {
  const { page, errors } = await open(t);
  await chooseFolder(page, cycles);
  await arranged(page);

  // Hover over the first node
  const nodeCenter = await page.evaluate(() => {
    const cy = document.querySelector('.graph-surface')._cyreg.cy;
    const bb = cy.nodes()[0].renderedBoundingBox();
    const rect = document.querySelector('.graph-surface').getBoundingClientRect();
    return { x: rect.left + bb.x1 + bb.w / 2, y: rect.top + bb.y1 + bb.h / 2 };
  });

  await page.mouse.move(nodeCenter.x, nodeCenter.y);
  await page.locator('.node-hover-tooltip').waitFor();
  const tooltipText = await page.locator('.node-hover-tooltip').textContent();
  assert.ok(tooltipText.includes('.ts'));

  // Move mouse away
  await page.mouse.move(nodeCenter.x + 300, nodeCenter.y);
  await page.locator('.node-hover-tooltip').waitFor({ state: 'detached' });
  assert.equal(await page.locator('.node-hover-tooltip').count(), 0);
  assert.deepEqual(errors, []);
});

test('graph export downloads real SVG and PNG with dialog options', async t => {
  const { page, errors } = await open(t, { deviceScaleFactor: 2 });
  await chooseFolder(page, cycles);
  await arranged(page);

  const popover = page.getByRole('dialog', { name: 'Export graph' });
  const openExport = async (...labels) => {
    await page.getByRole('button', { name: /Export…/ }).click();
    await popover.waitFor();
    for (const label of labels) await popover.getByRole('button', { name: label, exact: true }).click();
  };
  const download = async (format, ...labels) => {
    await openExport(...labels);
    const pending = page.waitForEvent('download');
    await popover.getByRole('button', { name: 'Download ' + format }).click();
    const result = await pending;
    assert.ok(result.suggestedFilename().endsWith('.' + format.toLowerCase()));
    const content = Buffer.concat(await (await result.createReadStream()).toArray());
    await popover.waitFor({ state: 'hidden' });
    return content;
  };
  const viewState = () => page.locator('.graph-surface').evaluate(element => {
    const cy = element._cyreg.cy;
    return { nodes: cy.nodes().map(n => [n.data('canonicalId'), n.position(), n.classes()]),
      zoom: cy.zoom(), pan: cy.pan(), theme: document.documentElement.dataset.theme };
  });
  const dimensions = () => page.locator('.graph-surface').evaluate(element => {
    const { w, h } = element._cyreg.cy.elements().boundingBox();
    return [Math.ceil(w), Math.ceil(h)];
  });
  const decodePng = content => page.evaluate(async bytes => {
    const picture = await createImageBitmap(new Blob([Uint8Array.from(bytes)], { type: 'image/png' }));
    const canvas = document.createElement('canvas');
    canvas.width = picture.width;
    canvas.height = picture.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(picture, 0, 0);
    const alpha = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let transparent = false, opaque = false;
    for (let i = 3; i < alpha.length && !(transparent && opaque); i += 4) {
      transparent ||= alpha[i] === 0;
      opaque ||= alpha[i] === 255;
    }
    picture.close();
    return { width: canvas.width, height: canvas.height, transparent, opaque };
  }, [...content]);

  const initial = await viewState();
  const svg = (await download('SVG')).toString('utf8');
  assert.ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"'));
  assert.match(svg, /<rect[^>]+fill="#0a0a0b"/);
  assert.match(svg, /<polygon points=/);
  assert.match(svg, /node1\.ts/);
  assert.doesNotMatch(svg, /<image\b/);
  assert.ok(svg.endsWith('</svg>'));

  const [width, height] = await dimensions();
  for (const scale of [1, 2, 4]) {
    const png = await download('PNG', 'PNG', String(scale) + '×');
    assert.deepEqual([...png.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
    assert.ok(png.length > 1000);
    assert.deepEqual(await decodePng(png), { width: width * scale, height: height * scale, transparent: false, opaque: true });
  }
  assert.deepEqual(await viewState(), initial);

  await search(page, 'node1.ts');
  await page.getByRole('complementary', { name: 'File inspector' }).waitFor();
  // Opening the inspector resizes the canvas and adjusts its pan on the next frame.
  await arranged(page);
  const focused = await viewState();
  const focusedSvg = (await download('SVG', 'Light', 'Transparent', 'Current focused')).toString('utf8');
  assert.match(focusedSvg, /node1\.ts/);
  assert.doesNotMatch(focusedSvg, /serviceA\.ts|<image\b/);
  assert.match(focusedSvg, /fill="#1f2328"/);
  const focusedPng = await decodePng(await download('PNG', 'PNG', 'Light', 'Transparent', 'Current focused', '2×'));
  assert.ok(focusedPng.transparent && focusedPng.opaque);
  assert.ok(focusedPng.width * focusedPng.height < width * height * 4);
  assert.deepEqual(await viewState(), focused);

  await page.locator('.graph-surface').evaluate(element => element._cyreg.cy.nodes().first().position({ x: 20000, y: 20000 }));
  await openExport('PNG', '4×');
  await popover.getByRole('button', { name: 'Download PNG' }).click();
  await popover.getByRole('alert').filter({ hasText: /lower resolution or SVG/ }).waitFor();
  await popover.getByRole('button', { name: 'Close export dialog' }).click();
  assert.deepEqual(errors, []);
});

test('entire graph export includes nodes outside the canvas', async t => {
  const { page, errors } = await open(t);
  await page.route('**/api/analyze', route => route.fulfill({ json: medium }));
  assert.equal((await analyze(page)).status(), 200);
  await arranged(page);
  assert.equal((await canvasState(page)).nodes.length, 90);

  await page.getByRole('button', { name: /Export…/ }).click();
  const pending = page.waitForEvent('download', { timeout: 20_000 });
  await page.getByRole('button', { name: 'Download SVG' }).click();
  const download = await pending;
  const svg = Buffer.concat(await (await download.createReadStream()).toArray()).toString('utf8');
  assert.equal((svg.match(/<text\b/g) ?? []).length, medium.nodes.length);
  assert.equal((await canvasState(page)).nodes.length, 90);
  assert.deepEqual(errors, []);
});

test('copy source locations to clipboard with feedback', async t => {
  const { page, errors } = await open(t);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await chooseFolder(page, cycles);
  await arranged(page);

  await search(page, 'node1.ts');
  const file = page.getByRole('complementary', { name: 'File inspector' });
  await file.waitFor();

  // Click Copy filename button
  const copyBtn = file.getByRole('button', { name: /Copy filename/i });
  await copyBtn.click();
  await file.getByRole('button', { name: 'Copied to clipboard' }).waitFor();

  const clipText = await page.evaluate(() => navigator.clipboard.readText());
  assert.ok(clipText.includes('node1.ts'));
  assert.deepEqual(errors, []);
});

test('language-aware dependency edge coloring, matching arrowheads, and hover/selection styling', async t => {
  const { page, errors } = await open(t);
  await chooseFolder(page, fixture);
  await arranged(page);

  // Inspect edge properties in Cytoscape
  const edgeData = await page.evaluate(() => {
    const cy = document.querySelector('.graph-surface')._cyreg.cy;
    const jsEdge = cy.edges().filter(e => e.hasClass('lang-javascript')).first();
    const tsEdge = cy.edges().filter(e => e.hasClass('lang-typescript')).first();

    // Test hover state
    jsEdge.addClass('hover');
    const hoverOpacity = Number(jsEdge.style('opacity'));
    jsEdge.removeClass('hover');

    // Test active/selected state
    jsEdge.addClass('active');
    const activeOpacity = Number(jsEdge.style('opacity'));
    const activeWidth = Number.parseFloat(jsEdge.style('width'));
    jsEdge.removeClass('active');

    return {
      jsEdge: {
        lineColor: jsEdge.style('line-color'),
        arrowColor: jsEdge.style('target-arrow-color'),
        opacity: Number(jsEdge.style('opacity')),
        width: Number.parseFloat(jsEdge.style('width')),
      },
      tsEdge: {
        lineColor: tsEdge.style('line-color'),
        arrowColor: tsEdge.style('target-arrow-color'),
        opacity: Number(tsEdge.style('opacity')),
      },
      hoverOpacity,
      activeOpacity,
      activeWidth,
    };
  });

  // JavaScript edge has yellow color #F7DF1E (rgb(247, 223, 30)) for both line and arrow
  assert.equal(edgeData.jsEdge.lineColor, 'rgb(247,223,30)');
  assert.equal(edgeData.jsEdge.arrowColor, 'rgb(247,223,30)');

  // TypeScript edge has blue color #3178C6 (rgb(49, 120, 198)) for both line and arrow
  assert.equal(edgeData.tsEdge.lineColor, 'rgb(49,120,198)');
  assert.equal(edgeData.tsEdge.arrowColor, 'rgb(49,120,198)');

  // Normal opacity is ~55-65%
  assert.ok(edgeData.jsEdge.opacity >= 0.55 && edgeData.jsEdge.opacity <= 0.65);
  assert.ok(edgeData.tsEdge.opacity >= 0.55 && edgeData.tsEdge.opacity <= 0.65);

  // Hover and active opacity are 100%
  assert.equal(edgeData.hoverOpacity, 1);
  assert.equal(edgeData.activeOpacity, 1);
  assert.ok(edgeData.activeWidth > edgeData.jsEdge.width);

  assert.deepEqual(errors, []);
});
