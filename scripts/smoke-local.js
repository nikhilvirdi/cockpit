const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const path = require('node:path');
const { startBackend } = require('../server/src');
const requireServer = createRequire(path.resolve(__dirname, '../server/package.json'));
const AdmZip = requireServer('adm-zip');

async function main() {
  process.env.PATH = '';
  delete process.env.COCKPIT_ANALYZER_IMAGE;
  process.env.HOST = '127.0.0.1';
  process.env.PORT = '0';
  const server = await startBackend();
  const origin = 'http://127.0.0.1:' + server.address().port;
  try {
    const health = await fetch(origin + '/api/health');
    assert.equal(health.status, 200);
    assert.equal((await health.json()).status, 'ok');

    const zip = new AdmZip();
    zip.addFile('main.ts', Buffer.from("import { value } from './value'; export const result = value;"));
    zip.addFile('value.ts', Buffer.from('export const value = 42;'));
    const form = new FormData();
    form.set('bundle', new Blob([zip.toBuffer()]), 'project.zip');
    const response = await fetch(origin + '/api/analyze-upload', { method: 'POST', body: form });
    assert.equal(response.status, 200, await response.clone().text());
    const graph = await response.json();
    assert.ok(graph.edges.some(edge => edge.from === 'main.ts' && edge.to === 'value.ts' && edge.resolution === 'resolved'));
    console.log('The local backend returned a resolved TypeScript dependency without Docker.');
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
