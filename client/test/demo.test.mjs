import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { chromium } from 'playwright';

const require = createRequire(new URL('../../server/package.json', import.meta.url));
const express = require('express');

test('the demo works under a project subpath without an analysis backend', async t => {
  const dist = fileURLToPath(new URL('../dist-demo/', import.meta.url));
  const subpath = '/project/site';
  const server = express().use(subpath, express.static(dist)).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(`${origin}/api/health`)).status, 404);

  const browser = await chromium.launch(process.env.COCKPIT_BROWSER_CHANNEL ? { channel: process.env.COCKPIT_BROWSER_CHANNEL } : {});
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  const exceptions = [];
  const apiRequests = [];
  const externalRequests = [];
  const workers = [];
  const isApi = url => /(?:^|\/)api(?:\/|$)/.test(url.pathname);
  page.on('pageerror', error => exceptions.push(error.message));
  page.on('worker', worker => workers.push(worker.url()));
  page.on('request', request => {
    const url = new URL(request.url());
    if (isApi(url)) apiRequests.push(url.href);
    if (url.origin !== origin) externalRequests.push(url.href);
  });
  await page.route(url => isApi(url) || url.origin !== origin, route => route.abort());
  await page.addInitScript(() => {
    window.policyViolations = [];
    document.addEventListener('securitypolicyviolation', event => window.policyViolations.push(event.violatedDirective));
  });
  const url = origin + subpath + '/';
  await page.goto(url);
  await page.getByRole('note').getByText('Run Cockpit locally to analyze your own repository.').waitFor();
  assert.match(await page.getByRole('link', { name: 'Quick start' }).getAttribute('href'), /README\.md#quick-start-for-javascript-and-typescript$/);
  assert.equal(await page.getByLabel('Repository URL').count(), 0);
  assert.equal(await page.getByLabel('Select a local project folder').count(), 0);
  assert.ok(await page.getByRole('img', { name: 'Cockpit' }).evaluate(img => img.decode().then(() => img.naturalWidth)));
  assert.match(await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content'), /default-src 'none'/);
  const index = await (await fetch(url + 'examples/index.json')).json();
  const library = index.find(entry => entry.name === 'es-toolkit source');
  assert.ok(library && library.fileCount >= 300 && library.fileCount <= 800);
  assert.ok(index.some(example => example.gzip));

  const gallery = page.getByRole('list', { name: 'Precomputed examples' });
  for (const entry of index) {
    const response = page.waitForResponse(item => item.url().includes(`/${entry.id}.cockpit.json`));
    await gallery.getByRole('button', { name: new RegExp(`^${entry.name} `) }).click();
    const snapshot = await response;
    assert.equal(snapshot.status(), 200);
    assert.equal((await snapshot.body()).byteLength, entry.storedBytes);
    await page.locator('.snapshot-banner').getByText(entry.commit.slice(0, 12)).waitFor();
    await page.getByText('Start here', { exact: true }).waitFor();
    await page.locator('.graph-surface canvas').first().waitFor();
    assert.match(await gallery.getByRole('button', { name: new RegExp(`^${entry.name} `) }).innerText(), new RegExp(entry.license));
    if (entry === library) {
      await page.getByRole('list', { name: 'Language coverage summary' })
        .getByText(`TypeScript: ${entry.fileCount} of ${entry.fileCount} files verified`).waitFor();
      const firstScreen = page.locator('.graph-surface');
      await page.waitForFunction(() => {
        const graph = document.querySelector('.graph-surface')?._cyreg?.cy;
        return graph?.nodes().length > 1 && graph.edges().length > 0;
      });
      await firstScreen.locator('canvas').first().waitFor({ state: 'visible' });
    }
  }
  await gallery.getByRole('button', { name: /^p-limit / }).click();
  await page.locator('.snapshot-banner').getByText(index[0].commit.slice(0, 12)).waitFor();
  await page.getByRole('searchbox').fill('index.test-d.ts');
  await page.getByLabel('Search results').getByRole('button', { name: /index\.test-d\.ts/ }).click();
  await page.getByRole('button', { name: 'Inspect dependency to index.js' }).click();
  await page.locator('.source-excerpt[data-highlighted="true"]').first().waitFor();
  const search = async file => {
    await page.getByRole('searchbox').fill(file);
    await page.getByLabel('Search results').getByRole('button', { name: file + ' ' + file, exact: true }).click();
  };
  await page.getByRole('button', { name: 'Find path' }).click();
  await search('index.test-d.ts');
  await search('index.js');
  await page.getByRole('button', { name: 'Inspect hop from index.test-d.ts to index.js' }).waitFor();
  await page.getByRole('button', { name: 'Close path finder' }).click();
  await search('index.js');
  await page.getByRole('button', { name: 'Impact', exact: true }).click();
  await page.getByRole('complementary', { name: 'Impact' }).getByText(/[1-9]\d* dependents? in the analyzed graph/).waitFor();
  await page.getByRole('button', { name: 'Close impact' }).click();
  await page.getByRole('button', { name: 'Functions', exact: true }).click();
  await page.getByRole('main', { name: 'Function calls' }).waitFor();
  await page.getByRole('button', { name: 'Export…' }).click();
  await page.getByRole('button', { name: 'Snapshot JSON' }).click();
  const event = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download snapshot' }).click();
  const exportedPath = await (await event).path();
  const exported = JSON.parse(await readFile(exportedPath, 'utf8'));
  assert.equal(exported.credits.attribution, 'Sindre Sorhus');
  assert.equal(exported.credits.license, 'MIT');
  assert.match(exported.credits.notice, /MIT License/);
  assert.ok(exported.graph.functionGraph.edges.length);
  await page.getByLabel('Select a Cockpit snapshot').setInputFiles({ name: 'cockpit.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(exported)) });
  await page.locator('.snapshot-banner').getByText(index[0].commit.slice(0, 12)).waitFor();
  assert.ok(workers.some(worker => worker.includes('elk')));
  assert.deepEqual(apiRequests, []);
  assert.deepEqual(externalRequests, []);
  assert.deepEqual(exceptions, []);
  assert.deepEqual(await page.evaluate(() => window.policyViolations), []);
});
