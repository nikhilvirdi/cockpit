const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFile, spawn } = require('node:child_process');
const { once } = require('node:events');
const { promisify } = require('node:util');
const { test } = require('node:test');
const { nativeTools, nativeProtocolVersion } = require('@cockpit/core');
const { sourceLabel } = require('../src/docker-runtime');
const { prepareDevelopmentImage } = require('../src/dev-start');
const { checkNativeReadiness, createNativeReadiness } = require('../src/native-health');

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

const backend = path.resolve(__dirname, '../src/index.js');

test('the production entry point exits before listening when the image is not configured', async () => {
  await assert.rejects(promisify(execFile)(process.execPath, [backend], {
    env: { ...process.env, PORT: '0', COCKPIT_ANALYZER_IMAGE: '' }, timeout: 10000, windowsHide: true
  }), error => error.code === 1 && /COCKPIT_ANALYZER_IMAGE/.test(error.stderr) && !/listening/.test(error.stdout));
});

test('a configured production backend starts and restarts with a ready native image', {
  skip: !process.env.COCKPIT_TEST_ANALYZER_IMAGE
}, async () => {
  for (let start = 0; start < 2; start++) {
    const child = spawn(process.execPath, [backend], {
      env: { ...process.env, PORT: '0', NODE_ENV: 'production', COCKPIT_ANALYZER_IMAGE: process.env.COCKPIT_TEST_ANALYZER_IMAGE },
      windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']
    });
    const exited = once(child, 'exit');
    try {
      const port = await new Promise((resolve, reject) => {
        let output = '';
        let stderr = '';
        const timer = setTimeout(() => reject(new Error('The configured backend did not start.')), 40000);
        child.stdout.on('data', chunk => {
          output += chunk;
          const match = output.match(/listening on http:\/\/localhost:(\d+)/);
          if (match) { clearTimeout(timer); resolve(match[1]); }
        });
        child.stderr.on('data', chunk => { stderr += chunk; });
        exited.then(() => { clearTimeout(timer); reject(new Error(`The backend exited. ${stderr}`)); }, reject);
      });
      const origin = `http://127.0.0.1:${port}`;
      assert.equal((await (await fetch(`${origin}/api/health`)).json()).status, 'ok');
      assert.deepEqual(await (await fetch(`${origin}/api/health/native`)).json(), { status: 'ready' });
    } finally {
      child.kill();
      await exited;
    }
  }
});
