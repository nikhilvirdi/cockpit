const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { test } = require('node:test');
const AdmZip = require('adm-zip');
const { nativeTools, nativeProtocolVersion } = require('@cockpit/core');
const { sourceLabel, createNativeReadiness } = require('../src/docker-runtime');
const { prepareDevelopmentImage } = require('../src/dev-start');
const { checkNativeReadiness } = require('../src/native-health');

const imageId = 'sha256:' + 'a'.repeat(64);
const smoke = {
  python: [['smoke.py', 'python']], go: [['smoke.go', 'go']], java: [['Smoke.java', 'java']],
  c: [['smoke.c', 'c'], ['smoke.cpp', 'cpp']]
};

function smokeOutput(version = nativeProtocolVersion, filesByTool = smoke) {
  return Buffer.from(Object.entries(filesByTool).map(([language, files]) => JSON.stringify({
    version, tool: nativeTools[language], files, calls: files.map(([file]) => {
      const location = [file, 0, 0, 0, 1];
      return [location, location, location, 'call'];
    })
  })).join('\n'));
}

function dockerFailure(code, stderr) {
  return Object.assign(new Error('internal Docker error with a host path'), { code, stderr });
}

test('development checks Linux Docker, builds missing and stale sources, and reuses a current image on restart', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cockpit-dev-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const dockerfile = path.join(dir, 'Dockerfile');
  await fs.writeFile(dockerfile, 'FROM scratch\n');
  let image;
  let builds = 0;
  const command = async args => {
    if (args[0] === 'version') return 'linux\r\n';
    if (args[0] === 'image') {
      if (!image) throw dockerFailure(1, 'Error: No such image: cockpit-direct:dev');
      return JSON.stringify(image);
    }
    assert.equal(args[0], 'build');
    assert.equal(args.at(-1), dir);
    const fingerprint = args[args.indexOf('--label') + 1].split('=')[1];
    assert.match(fingerprint, /^[a-f0-9]{64}$/);
    image = { Id: 'sha256:' + String(++builds).repeat(64), Os: 'linux', Config: { Labels: { [sourceLabel]: fingerprint } } };
  };
  assert.equal(await prepareDevelopmentImage(command, dir), 'sha256:' + '1'.repeat(64));
  assert.equal(await prepareDevelopmentImage(command, dir), 'sha256:' + '1'.repeat(64));
  assert.equal(builds, 1);
  await fs.writeFile(dockerfile, 'FROM another\n');
  assert.equal(await prepareDevelopmentImage(command, dir), 'sha256:' + '2'.repeat(64));
  assert.equal(builds, 2);
});

test('readiness distinguishes configuration, Docker, missing images, and incompatible analyzer output', async () => {
  let dockerCalls = 0;
  const linux = async args => {
    dockerCalls++;
    return args[0] === 'version' ? 'linux' : JSON.stringify({ Id: imageId, Os: 'linux' });
  };
  const run = async (id, args, options) => {
    assert.equal(id, imageId);
    assert.deepEqual(args, ['self-test']);
    assert.ok(options.timeout <= 25000);
    assert.equal(options.mount, undefined);
    return smokeOutput();
  };
  await assert.rejects(checkNativeReadiness('', linux, run), { code: 'image_not_configured' });
  await assert.rejects(checkNativeReadiness('image:latest', linux, run), { code: 'image_not_pinned' });
  assert.equal(dockerCalls, 0);
  for (const [docker, code] of [
    [async () => { throw dockerFailure('ENOENT'); }, 'docker_executable_missing'],
    [async () => { throw dockerFailure(1); }, 'docker_daemon_unavailable'],
    [async () => 'windows', 'docker_platform_unsupported'],
    [async args => { if (args[0] === 'version') return 'linux'; throw dockerFailure(1, 'No such image'); }, 'image_missing']
  ]) await assert.rejects(checkNativeReadiness(imageId, docker, run), { code });
  await assert.rejects(checkNativeReadiness(imageId, linux, async () => smokeOutput(99)), { code: 'analyzer_version_mismatch' });
  await assert.rejects(checkNativeReadiness(imageId, linux, async () => Buffer.from('garbage')), { code: 'analyzer_output_invalid' });
  await assert.rejects(checkNativeReadiness(imageId, linux, async () => smokeOutput(nativeProtocolVersion, { ...smoke, go: [] })),
    { code: 'analyzer_self_test_failed' });
  const readiness = createNativeReadiness(ref => checkNativeReadiness(ref, linux, run));
  const digest = 'cockpit/analyzer@' + imageId;
  const first = readiness(digest);
  assert.equal(readiness(digest), first);
  assert.deepEqual(await first, { status: 'ready', image: imageId });
  assert.equal(readiness(imageId), first);
});

async function withBackend(entry, env, run) {
  const child = spawn(process.execPath, [path.resolve(__dirname, '../src', entry)], {
    env: { ...env, PORT: '0' }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']
  });
  const exited = once(child, 'exit');
  try {
    const port = await new Promise((resolve, reject) => {
      let output = '';
      let stderr = '';
      const timer = setTimeout(() => reject(new Error('The backend did not start.')), 10000);
      child.stdout.on('data', chunk => {
        output += chunk;
        const match = output.match(/listening on http:\/\/127\.0\.0\.1:(\d+)/);
        if (match) { clearTimeout(timer); resolve(match[1]); }
      });
      child.stderr.on('data', chunk => { stderr += chunk; });
      exited.then(() => { clearTimeout(timer); reject(new Error(`The backend exited. ${stderr}`)); }, reject);
    });
    const origin = `http://127.0.0.1:${port}`;
    assert.equal((await (await fetch(`${origin}/api/health`)).json()).status, 'ok');
    await run(origin);
  } finally {
    child.kill();
    await exited;
  }
}

async function upload(origin, extra = {}) {
  const zip = new AdmZip();
  const sources = { 'index.ts': 'import { leaf } from "./leaf"; export function run() { leaf(); }',
    'leaf.ts': 'export function leaf() {}', ...extra };
  for (const [name, content] of Object.entries(sources)) zip.addFile(name, Buffer.from(content));
  const form = new FormData();
  form.set('bundle', new Blob([zip.toBuffer()]), 'fixture.zip');
  const response = await fetch(`${origin}/api/analyze-upload`, { method: 'POST', body: form });
  assert.equal(response.status, 200);
  return response.json();
}

test('both entry points serve TypeScript without Docker and report native failures per language', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cockpit-no-docker-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toLowerCase() !== 'path'));
  env.PATH = dir;
  for (const [entry, mode, image, code] of [
    ['dev-start.js', 'development', '', 'image_not_configured'],
    ['index.js', 'production', imageId, 'docker_executable_missing'],
  ]) {
    await withBackend(entry, { ...env, NODE_ENV: mode, COCKPIT_ANALYZER_IMAGE: image }, async origin => {
      const js = await upload(origin);
      assert.equal(js.languageCoverage.length, 1);
      assert.equal(js.languageCoverage[0].status, 'complete');
      const mixed = await upload(origin, { 'native.go': 'package main', 'native.py': 'def main(): pass' });
      assert.deepEqual(mixed.edges, js.edges);
      assert.deepEqual(mixed.functionGraph.edges, js.functionGraph.edges);
      const native = mixed.languageCoverage.filter(item => item.language !== 'typescript');
      assert.deepEqual(native.map(item => [item.language, item.status, item.failureCode]),
        [['go', 'failed', code], ['python', 'failed', code]]);
      assert.ok(native.every(item => item.diagnostics.some(message => /Docker executable|Configure the Cockpit/.test(message))));
      const readiness = await fetch(`${origin}/api/health/native`);
      assert.equal(readiness.status, 503);
      const body = await readiness.json();
      assert.equal(body.requestId, readiness.headers.get('x-request-id'));
      assert.equal(body.error.code, 'analyzer_unavailable');
      assert.equal(body.error.details.reason, code);
    });
  }
});

test('an explicit native health check still verifies a configured production image', {
  skip: process.env.COCKPIT_EXTENDED_TESTS !== '1' || !process.env.COCKPIT_TEST_ANALYZER_IMAGE
}, async () => {
  await withBackend('index.js', { ...process.env, NODE_ENV: 'production', COCKPIT_ANALYZER_IMAGE: process.env.COCKPIT_TEST_ANALYZER_IMAGE },
    async origin => assert.deepEqual(await (await fetch(`${origin}/api/health/native`)).json(), { status: 'ready' }));
});

test('a fatal rejection stops intake and removes an active workspace', { timeout: 20_000 }, async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cockpit-fatal-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const backend = path.resolve(__dirname, '../src/index.js');
  const repository = path.resolve(__dirname, '../src/repository.js');
  const code = `
    const repository = require.resolve(${JSON.stringify(repository)});
    require(repository);
    require.cache[repository].exports.cloneRepository = async (_url, target, { signal }) => {
      process.send({ target });
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    };
    require(${JSON.stringify(backend)}).startBackend().then(server => process.send({ port: server.address().port }));
    process.on('message', () => { void Promise.reject(new Error('Fatal fixture')); });
  `;
  const child = spawn(process.execPath, ['-e', code], {
    env: { ...process.env, COCKPIT_ANALYZER_IMAGE: '', HOST: '127.0.0.1', PORT: '0', TMP: root, TEMP: root, TMPDIR: root },
    stdio: ['ignore', 'ignore', 'pipe', 'ipc']
  });
  let logs = '';
  child.stderr.on('data', chunk => { logs += chunk; });
  const exited = once(child, 'exit');
  try {
    const [{ port }] = await once(child, 'message');
    const entering = once(child, 'message');
    const request = fetch(`http://127.0.0.1:${port}/api/analyze`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ repoUrl: 'https://github.com/cockpit-fixtures/cleanup' })
    });
    const disconnected = assert.rejects(request);
    const [{ target }] = await entering;
    assert.equal(path.dirname(target).toLowerCase(), root.toLowerCase());
    child.send('reject');
    const [status] = await exited;
    await disconnected;
    assert.equal(status, 1);
    assert.match(logs, /Cockpit fatal unhandled rejection/);
    await assert.rejects(fs.stat(target), { code: 'ENOENT' });
    assert.deepEqual(await fs.readdir(root), []);
  } finally {
    child.kill();
    await exited;
  }
});
