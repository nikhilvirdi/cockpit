const assert = require('assert');
const http = require('http');
const path = require('node:path');
const fs = require('node:fs/promises');
const AdmZip = require('adm-zip');
const { analysisStream, sourceRangeKey } = require('@cockpit/core');
const acquisition = require('../src/repository');
const fixture = path.resolve(__dirname, '../../core/test/fixtures/multilang');
const fixtureUrl = 'https://github.com/cockpit-test/native-fixture.git';
const fixtureCommit = '9876543210abcdef9876543210abcdef98765432';
const blockedUrl = 'https://github.com/cockpit-test/waiting.git';
const rejectedUrl = 'https://github.com/cockpit-test/rejected.git';
const largeBinaryUrl = 'https://github.com/cockpit-test/large-binary.git';
const largeSourceUrl = 'https://github.com/cockpit-test/large-source.git';
let reportBlocked;
const extended = process.env.COCKPIT_EXTENDED_TESTS === '1';
// Keep the mixed fixture deterministic while using the real Git path for public URL failures.
const repositoryStub = { ...acquisition, cloneRepository: async (url, target, options) => {
  if (url === fixtureUrl) {
    assert.equal(options.maxFiles, 5000);
    assert.equal(options.maxBytes, 50 * 1024 * 1024);
    assert.equal(options.timeoutMs, 60_000);
    await fs.cp(fixture, target, { recursive: true });
    return fixtureCommit;
  }
  if (url === blockedUrl) {
    reportBlocked?.(target, options.signal);
    await new Promise((_, reject) => {
      if (options.signal.aborted) reject(options.signal.reason);
      else options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true });
    });
    return;
  }
  if (url === rejectedUrl) throw new Error('Private /srv/cockpit/src and C:\\private\\src');
  if (url === largeBinaryUrl || url === largeSourceUrl) {
    await fs.writeFile(path.join(target, 'index.ts'), 'export const answer = 42;\n');
    if (url === largeBinaryUrl) {
      await fs.writeFile(path.join(target, 'texture.ts'), '');
      await fs.truncate(path.join(target, 'texture.ts'), 53 * 1024 * 1024);
    } else {
      for (const [file, size] of [['largest.ts', 2200], ['other.ts', 1400], ['third.ts', 1100], ['fourth.ts', 100]]) {
        await fs.writeFile(path.join(target, file), '// ' + 'a'.repeat(size - 3));
      }
    }
    return fixtureCommit;
  }
  return acquisition.cloneRepository(url, target, options);
} };
require.cache[require.resolve('../src/repository')].exports = repositoryStub;
const app = require('../src/index');
require.cache[require.resolve('../src/repository')].exports = acquisition;

async function expectFailure(response, status, code) {
  assert.equal(response.status, status);
  const body = await response.json();
  assert.match(body.requestId, /^[a-f\d-]{36}$/);
  assert.equal(body.requestId, response.headers.get('x-request-id'));
  assert.deepEqual(Object.keys(body.error).sort(), ['code', 'details', 'hint', 'message']);
  assert.equal(body.error.code, code);
  assert.doesNotMatch(JSON.stringify(body), /\/srv\/|[A-Z]:\\|Error:|\\n\s+at /);
  return body.error;
}

async function runTests() {
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  console.log(`Running server tests on ${baseUrl}...`);

  try {
    const rejectedUrls = [
      'http://github.com/owner/repo', 'https://example.invalid/owner/repo', 'https://github.com.example.invalid/owner/repo',
      'https://user@github.com/owner/repo', 'https://github.com@elsewhere.invalid/owner/repo', 'https://github.com:443/owner/repo',
      'git@github.com:owner/repo', 'file:///tmp/repo', './repo', 'https://github.com/-option/repo', 'https://github.com/owner/../repo',
      'https://github.com/owner/%2erepo', 'https://github.com/owner/repo?ref=main', 'https://github.com/owner/repo#main',
      'https://github.com/owner/repo/tree/main',
    ];
    for (const repoUrl of rejectedUrls) {
      const response = await fetch(`${baseUrl}/api/analyze`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ repoUrl }),
      });
      await expectFailure(response, 400, 'invalid_repository_url');
    }
    // 1. Health check
    const healthRes = await fetch(`${baseUrl}/api/health`, { headers: { Origin: 'https://example.test' } });
    assert.strictEqual(healthRes.status, 200, 'Health check should return 200');
    assert.equal(healthRes.headers.get('access-control-allow-origin'), null);
    assert.equal(healthRes.headers.get('x-powered-by'), null);
    assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');
    const healthJson = await healthRes.json();
    assert.strictEqual(healthJson.status, 'ok');
    const nativeHealth = await fetch(`${baseUrl}/api/health/native`);
    assert.equal((await expectFailure(nativeHealth, 503, 'analyzer_unavailable')).details.reason, 'image_not_configured');
    await expectFailure(await fetch(`${baseUrl}/api/unknown`), 404, 'route_not_found');
    await expectFailure(await fetch(`${baseUrl}/api/analyze`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ repoUrl: rejectedUrl })
    }), 500, 'internal_error');

    // 2. Reject missing body on /api/analyze
    const emptyRes = await fetch(`${baseUrl}/api/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    });
    assert.strictEqual(emptyRes.status, 400, 'Empty body should return 400');

    // 3. Reject malformed / command injection URL
    const malformedRes = await fetch(`${baseUrl}/api/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ repoUrl: 'https://evil.com/repo; rm -rf /' })
    });
    assert.strictEqual(malformedRes.status, 400, 'Malformed URL should return 400');
    const malformedJson = await fetch(`${baseUrl}/api/analyze`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{'
    });
    assert.equal((await expectFailure(malformedJson, 400, 'invalid_request')).message, 'Invalid JSON request body.');

    if (extended) {
      const notFoundRes = await fetch(`${baseUrl}/api/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repoUrl: 'https://github.com/nonexistent-owner-abc1234/nonexistent-repo-xyz987' })
      });
      await expectFailure(notFoundRes, 404, 'repository_not_found');
    }

    // 5. Upload endpoint: reject missing file
    const noFileRes = await fetch(`${baseUrl}/api/analyze-upload`, {
      method: 'POST',
      body: new FormData()
    });
    assert.strictEqual(noFileRes.status, 400, 'Upload without file should return 400');

    // 6. Upload endpoint: reject invalid zip buffer
    const badFormData = new FormData();
    badFormData.append('bundle', new Blob(['not a real zip'], { type: 'application/zip' }), 'test.zip');
    const badZipRes = await fetch(`${baseUrl}/api/analyze-upload`, {
      method: 'POST',
      body: badFormData
    });
    await expectFailure(badZipRes, 400, 'invalid_archive');
    const truncated = new AdmZip();
    truncated.addFile('entry.ts', Buffer.from('export const first = 1;'));
    for (const bytes of [Buffer.alloc(0), truncated.toBuffer().subarray(0, 40)]) {
      const form = new FormData();
      form.append('bundle', new Blob([bytes]), 'broken.zip');
      await expectFailure(await fetch(`${baseUrl}/api/analyze-upload`, { method: 'POST', body: form }), 400, 'invalid_archive');
    }

    // 7. Upload endpoint: reject zip-slip path traversal attempt
    const slipZip = new AdmZip();
    slipZip.addFile('dummy.js', Buffer.from('console.log("evil");'));
    slipZip.getEntries()[0].entryName = '../../evil.js';
    const slipBuffer = slipZip.toBuffer();
    const slipFormData = new FormData();
    slipFormData.append('bundle', new Blob([slipBuffer], { type: 'application/zip' }), 'slip.zip');
    const slipRes = await fetch(`${baseUrl}/api/analyze-upload`, {
      method: 'POST',
      body: slipFormData
    });
    await expectFailure(slipRes, 400, 'unsafe_archive');

    const linkZip = new AdmZip();
    linkZip.addFile('link.ts', Buffer.from('../outside.ts'));
    const symlink = linkZip.toBuffer();
    const centralLink = symlink.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    symlink.writeUInt32LE((0o120777 << 16) >>> 0, centralLink + 38);
    const storedZip = new AdmZip();
    storedZip.addFile('misreported.ts', Buffer.from('export function example() {}'));
    storedZip.getEntries()[0].header.method = 0;
    const forged = storedZip.toBuffer();
    const central = forged.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    assert.strictEqual(forged.readUInt16LE(central + 10), 0, 'The fixture must use the stored-entry path');
    forged.writeUInt32LE(0, central + 24);
    const wrongChecksum = Buffer.from(symlink);
    wrongChecksum.writeUInt32LE((0o100644 << 16) >>> 0, centralLink + 38);
    wrongChecksum.writeUInt32LE((wrongChecksum.readUInt32LE(centralLink + 16) ^ 1) >>> 0, centralLink + 16);
    for (const bytes of [symlink, forged, wrongChecksum]) {
      const form = new FormData();
      form.append('bundle', new Blob([bytes]), 'unsafe.zip');
      const response = await fetch(`${baseUrl}/api/analyze-upload`, { method: 'POST', body: form });
      assert.strictEqual(response.status, 400, await response.text());
    }

    const controllers = [new AbortController(), new AbortController()];
    const held = [];
    const entered = new Promise(resolve => { reportBlocked = (target, signal) => {
      held.push({ target, signal });
      if (held.length === 2) resolve();
    }; });
    const submit = signal => fetch(`${baseUrl}/api/analyze`, {
      method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ repoUrl: blockedUrl })
    });
    const inFlight = controllers.map(controller => submit(controller.signal).catch(error => error));
    let enteredTimeout;
    try {
      await Promise.race([entered, new Promise((_, reject) => {
        enteredTimeout = setTimeout(() => reject(new Error('Both clone requests must reach acquisition.')), 5000);
      })]);
      const rejected = await submit(AbortSignal.timeout(5000));
      await expectFailure(rejected, 503, 'server_busy');
      assert.ok(rejected.headers.has('retry-after'));
      assert.strictEqual((await fetch(`${baseUrl}/api/health`)).status, 200);
    } finally {
      clearTimeout(enteredTimeout);
      controllers.forEach(controller => controller.abort());
      await Promise.all(inFlight);
    }
    for (const item of held) {
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        const exists = await fs.stat(item.target).then(() => true, error => { if (error.code === 'ENOENT') return false; throw error; });
        if (item.signal.aborted && !exists) break;
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      assert.ok(item.signal.aborted);
      await assert.rejects(fs.stat(item.target), { code: 'ENOENT' });
    }

    const analysisTimeout = process.env.ANALYSIS_TIMEOUT_MS;
    process.env.ANALYSIS_TIMEOUT_MS = '100';
    try {
      const timedOut = await submit(AbortSignal.timeout(5000));
      assert.equal((await expectFailure(timedOut, 504, 'analyzer_timeout')).message, 'Analysis exceeded the time limit.');
    } finally {
      if (analysisTimeout === undefined) delete process.env.ANALYSIS_TIMEOUT_MS;
      else process.env.ANALYSIS_TIMEOUT_MS = analysisTimeout;
    }

    const streamController = new AbortController();
    const acquiring = new Promise(resolve => { reportBlocked = (target, signal) => resolve({ target, signal }); });
    try {
      const response = fetch(`${baseUrl}/api/analyze`, {
        method: 'POST', signal: streamController.signal,
        headers: { 'Content-Type': 'application/json', Accept: analysisStream },
        body: JSON.stringify({ repoUrl: blockedUrl }),
      });
      const canceled = assert.rejects(response, { name: 'AbortError' });
      const { target, signal } = await acquiring;
      streamController.abort();
      await canceled;
      for (let attempt = 0; attempt < 200; attempt++) {
        if (signal.aborted && !await fs.stat(target).catch(() => false)) break;
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      assert.ok(signal.aborted);
      await assert.rejects(fs.stat(target), { code: 'ENOENT' });
    } finally {
      streamController.abort();
      reportBlocked = undefined;
    }

    // 8. Upload endpoint: valid zip upload of a project
    const validZip = new AdmZip();
    validZip.addFile('tsconfig.json', Buffer.from(JSON.stringify({ compilerOptions: { paths: { '@util': ['./src/util'] } } })));
    validZip.addFile('src/index.ts', Buffer.from("\uFEFFimport { util } from '@util';\r\nexport const entry = () => util() + util();"));
    validZip.addFile('src/util.ts', Buffer.from("import { entry } from './index';\nexport function util(): number { return entry(); }"));
    validZip.addFile('dist/generated.ts', Buffer.from('export const skipped = true;'));
    validZip.addFile('notes.txt', Buffer.from('Excluded fixture input'));
    const validBuffer = validZip.toBuffer();

    const validFormData = new FormData();
    validFormData.append('bundle', new Blob([validBuffer], { type: 'application/zip' }), 'project.zip');

    const validUploadRes = await fetch(`${baseUrl}/api/analyze-upload`, {
      method: 'POST',
      body: validFormData
    });
    assert.strictEqual(validUploadRes.status, 200, `Valid zip upload should return 200, got ${validUploadRes.status}`);
    const validData = await validUploadRes.json();
    assert.equal(validUploadRes.headers.get('content-encoding'), 'gzip');
    const streamedUpload = await fetch(`${baseUrl}/api/analyze-upload`, {
      method: 'POST', headers: { Accept: analysisStream }, body: validFormData,
    });
    const records = (await streamedUpload.text()).trimEnd().split('\n').map(JSON.parse);
    assert.deepStrictEqual(records.slice(0, -1).map(event => event.stage), ['discover', 'javascript', 'build', 'transfer']);
    assert.deepStrictEqual(records.at(-1).result, validData);
    assert.deepStrictEqual(validData.source, { kind: 'upload' });
    assert.deepStrictEqual(validData.exclusions, [
      { kind: 'directory', count: 1, examples: ['dist'] },
      { kind: 'unsupported', count: 1, examples: ['notes.txt'] },
    ]);
    assert.deepStrictEqual(validData.nodes.map(node => node.id), ['src/index.ts', 'src/util.ts']);
    assert.ok(validData.nodes.every(node => node.path === node.id));
    assert.deepStrictEqual(validData.edges.map(({ from, to }) => ({ from, to })), [
      { from: 'src/index.ts', to: 'src/util.ts' },
      { from: 'src/util.ts', to: 'src/index.ts' }
    ]);
    assert.ok(validData.edges.every(edge => edge.kind === 'import' && edge.evidence.length === 1));
    assert.ok(validData.edges.every(edge => ['resolved', 'heuristic'].includes(edge.resolution)));
    assert.equal(validData.sourceExcerpts[sourceRangeKey(validData.edges[0].evidence[0])], "import { util } from '@util';");
    assert.deepStrictEqual(validData.analysis, { cycles: [['src/index.ts', 'src/util.ts']] });
    assert.ok(validData.symbolUsage.some(usage =>
      usage.importedSymbol === 'util' && usage.usedInFile === 'src/index.ts' &&
      usage.fromFile === 'src/util.ts' && usage.usedInScope === 'entry' && usage.line === 2
    ), 'Should include symbol-reference evidence for the importing file');
    const sameLine = validData.symbolUsage.filter(usage => usage.importedSymbol === 'util' && usage.usedInFile === 'src/index.ts');
    assert.deepStrictEqual(sameLine.map(usage => usage.at.startColumn), [27, 36]);
    assert.ok(sameLine.every(usage => usage.declaration.file === 'src/util.ts'));
    assert.ok(sameLine.every(usage => validData.sourceExcerpts[sourceRangeKey(usage.at)] === 'util'));
    const { functionGraph } = validData;
    assert.strictEqual(functionGraph.coverage, 'complete');
    assert.strictEqual(functionGraph.nodes.length, 2);
    assert.strictEqual(functionGraph.edges.length, 2);
    const entry = functionGraph.nodes.find(node => node.name === 'entry');
    const util = functionGraph.nodes.find(node => node.name === 'util');
    const invocation = functionGraph.edges.find(edge => edge.caller === entry.id && edge.callee === util.id);
    assert.deepStrictEqual(invocation.sites.map(site => site.at.startColumn), [27, 36]);
    assert.ok(invocation.sites.every(site => site.at.file === 'src/index.ts' && site.target.file === 'src/util.ts'));
    assert.ok(invocation.sites.every(site => validData.sourceExcerpts[sourceRangeKey(site.at)] === 'util()'));

    const shadowed = new AdmZip();
    shadowed.addFile('target.js', Buffer.from('exports.value = 1;'));
    shadowed.addFile('legitimate.cjs', Buffer.from("module.exports = require('./target.js');"));
    shadowed.addFile('local.js', Buffer.from("function require(x) { return x; }\nexports.call = () => require('./target.js');"));
    shadowed.addFile('local.ts', Buffer.from("export function run(require: (x: string) => string) { return require('./target.js'); }"));
    shadowed.addFile('esm.ts', Buffer.from("import './target.js';"));
    const shadowForm = new FormData();
    shadowForm.append('bundle', new Blob([shadowed.toBuffer()]), 'shadowed.zip');
    const shadowResponse = await fetch(`${baseUrl}/api/analyze-upload`, { method: 'POST', body: shadowForm });
    assert.strictEqual(shadowResponse.status, 200);
    const shadowGraph = await shadowResponse.json();
    assert.deepStrictEqual(shadowGraph.edges.map(({ from, to }) => ({ from, to })), [
      { from: 'esm.ts', to: 'target.js' }, { from: 'legitimate.cjs', to: 'target.js' }
    ]);
    const shadowedFunction = shadowGraph.functionGraph.nodes.find(node => node.name === 'require' && node.file === 'local.js');
    assert.ok(shadowedFunction && shadowGraph.functionGraph.edges.some(edge => edge.callee === shadowedFunction.id));

    const mixedZip = new AdmZip();
    mixedZip.addLocalFolder(fixture);
    const mixedForm = new FormData();
    mixedForm.append('bundle', new Blob([mixedZip.toBuffer()], { type: 'application/zip' }), 'mixed.zip');
    const mixedResponse = await fetch(`${baseUrl}/api/analyze-upload`, { method: 'POST', body: mixedForm });
    assert.strictEqual(mixedResponse.status, 200);
    const mixed = await mixedResponse.json();
    assert.strictEqual(mixed.languageCoverage.length, 7);
    assert.ok(mixed.languageCoverage.some(item => item.language === 'python' && item.status === 'failed'));
    function assertUnavailable(graph) {
      assert.ok(graph.languageCoverage.some(item => item.language === 'python'
        && item.status === 'failed' && item.filesAnalyzed === 0 && item.filesDiscovered > 0
        && item.diagnostics.some(message => message.includes('native analyzer image'))));
      assert.ok(!graph.nodes.some(node => node.kind === 'package'));
      assert.deepStrictEqual(graph.edges.map(({ from, to }) => ({ from, to })), [{ from: 'main.ts', to: 'helper.ts' }]);
      assert.ok(graph.functionGraph.nodes.length > 0);
      assert.ok(graph.functionGraph.nodes.every(node => ['typescript', 'javascript'].includes(node.language)));
    }
    assertUnavailable(mixed);
    assert.ok(mixed.nodes.filter(node => !node.kind).every(node => node.id === node.path && !path.isAbsolute(node.path)));
    const checkout = await fetch(`${baseUrl}/api/analyze`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ repoUrl: fixtureUrl })
    });
    assert.strictEqual(checkout.status, 200);
    const checkoutGraph = await checkout.json();
    assertUnavailable(checkoutGraph);
    assert.deepStrictEqual(checkoutGraph.source, {
      kind: 'github', url: 'https://github.com/cockpit-test/native-fixture', commit: fixtureCommit,
    });
    if (extended && process.env.COCKPIT_TEST_ANALYZER_IMAGE) {
      const previous = process.env.COCKPIT_ANALYZER_IMAGE;
      process.env.COCKPIT_ANALYZER_IMAGE = process.env.COCKPIT_TEST_ANALYZER_IMAGE;
      try {
        const ready = await fetch(`${baseUrl}/api/health/native`);
        assert.strictEqual(ready.status, 200, await ready.clone().text());
        assert.deepStrictEqual(await ready.json(), { status: 'ready' });
        const form = new FormData();
        form.append('bundle', new Blob([mixedZip.toBuffer()]), 'controlled.zip');
        const results = await Promise.all([
          fetch(`${baseUrl}/api/analyze-upload`, { method: 'POST', body: form }),
          fetch(`${baseUrl}/api/analyze`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ repoUrl: fixtureUrl })
          })
        ]);
        for (const result of results) {
          assert.strictEqual(result.status, 200);
          const graph = await result.json();
          for (const lang of ['c', 'cpp', 'go', 'java', 'python']) {
            const coverage = graph.languageCoverage.find(item => item.language === lang);
            assert.ok(coverage && coverage.status !== 'failed', JSON.stringify(graph.languageCoverage));
            assert.equal(coverage.filesDiscovered, coverage.filesAnalyzed + coverage.skippedGroups.reduce((sum, group) => sum + group.count, 0));
            assert.equal(coverage.status, coverage.skippedGroups.every(group => group.reason === 'excluded') ? 'complete' : 'partial');
          }
          assert.ok(graph.edges.some(edge => edge.from === 'go/main.go' && edge.kind === 'package' && edge.resolution === 'resolved'));
          const java = graph.edges.find(edge => edge.from === 'java/src/app/Runner.java' && edge.kind === 'import');
          assert.ok(java?.additionalEvidence?.reference?.length);
          assert.ok(graph.edges.some(edge => edge.from === 'python/pkg/main.py' && edge.kind === 'import' && edge.resolution === 'heuristic'));
          assert.ok(graph.edges.some(edge => edge.from === 'native/run.c' && edge.kind === 'include'));
          const byId = new Map(graph.functionGraph.nodes.map(node => [node.id, node]));
          const calls = (name, file) => graph.functionGraph.edges.filter(edge =>
            byId.get(edge.callee)?.name === name && edge.sites[0].at.file === file);
          assert.equal(calls('Leaf', 'go/main.go')[0].sites.length, 2);
          assert.deepEqual(calls('leaf', 'python/pkg/main.py').find(edge => edge.sites.length === 2)
            .sites.map(site => site.at.startColumn), [20, 31]);
          const overloads = calls('leaf', 'java/src/app/Runner.java');
          assert.equal(new Set(overloads.map(edge => edge.callee)).size, 2);
          assert.ok(overloads.every(edge => edge.sites[0].signature));
          assert.equal(calls('leaf', 'native/run.c')[0].sites.length, 2);
          assert.ok(calls('Constructed', 'native/main.cpp').some(edge => edge.kind === 'call' && edge.invocation === 'construct'
            && edge.resolution === 'resolved' && edge.evidence.length));
          assert.ok(calls('qualified', 'native/main.cpp').length);
          assert.ok(calls('fn', 'native/main.cpp').some(edge => edge.sites[0].signature));
          assert.ok(calls('static', 'python/pkg/main.py').some(edge => byId.get(edge.caller)?.name === 'member'));
          assert.ok(!graph.functionGraph.edges.some(edge =>
            ['Dynamic', 'dispatch', 'indirect', 'dynamic'].includes(byId.get(edge.caller)?.name)));
          assert.ok(graph.functionGraph.unresolved.some(call => call.at.file === 'go/main.go'));
          assert.ok(graph.functionGraph.unresolved.some(call => call.at.file === 'java/src/app/Runner.java'));
          assert.ok(graph.functionGraph.unresolved.some(call => call.at.file === 'native/leaf.c'));
          assert.ok(graph.functionGraph.unresolved.some(call => call.at.file === 'python/pkg/main.py'));
        }
      } finally {
        if (previous === undefined) delete process.env.COCKPIT_ANALYZER_IMAGE;
        else process.env.COCKPIT_ANALYZER_IMAGE = previous;
      }
    }

    // 9. Upload endpoint: enforce the default entry and expanded byte limits.
    const largeFilesZip = new AdmZip();
    largeFilesZip.addFile('vendor/modules.txt', Buffer.from('# example.test/dependency v1.0.0\n'));
    for (let i = 0; i < 5000; i++) {
      largeFilesZip.addFile(`vendor/example.test/dependency/file_${i}.go`, Buffer.from('package dependency\n'));
    }
    const largeFilesBuffer = largeFilesZip.toBuffer();
    const largeFilesFormData = new FormData();
    largeFilesFormData.append('bundle', new Blob([largeFilesBuffer], { type: 'application/zip' }), 'large-files.zip');
    const largeFilesRes = await fetch(`${baseUrl}/api/analyze-upload`, {
      method: 'POST',
      body: largeFilesFormData
    });
    assert.equal((await expectFailure(largeFilesRes, 413, 'too_many_files')).details.limit, 5000);

    const binaryResult = await fetch(`${baseUrl}/api/analyze`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ repoUrl: largeBinaryUrl })
    });
    assert.equal(binaryResult.status, 200);
    const binaryGraph = await binaryResult.json();
    assert.deepEqual(binaryGraph.nodes.map(node => node.id), ['index.ts']);
    assert.deepEqual(binaryGraph.exclusions, [{ kind: 'binary', count: 1, examples: ['texture.ts'] }]);

    const savedLimit = process.env.MAX_UPLOAD_SIZE;
    const savedRaw = process.env.MAX_RAW_SOURCE_BYTES;
    process.env.MAX_UPLOAD_SIZE = '1024';
    process.env.MAX_RAW_SOURCE_BYTES = '4096';
    delete require.cache[require.resolve('../src/index')];
    require.cache[require.resolve('../src/repository')].exports = repositoryStub;
    const lowCapApp = require('../src/index');
    require.cache[require.resolve('../src/repository')].exports = acquisition;
    const lowCapServer = http.createServer(lowCapApp);
    await new Promise(res => lowCapServer.listen(0, res));
    const lowCapUrl = `http://127.0.0.1:${lowCapServer.address().port}`;

    try {
      const largeSource = await fetch(`${lowCapUrl}/api/analyze`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ repoUrl: largeSourceUrl })
      });
      const gitError = await expectFailure(largeSource, 413, 'repository_too_large');
      assert.equal(gitError.details.resource, 'supported');
      assert.equal(gitError.details.limitBytes, 1024);
      assert.equal(gitError.details.localFolder, true);
      assert.equal(gitError.details.measuredBytes, 4800 + Buffer.byteLength('export const answer = 42;\n'));
      assert.deepEqual(gitError.details.largest.map(file => file.path), ['largest.ts', 'other.ts', 'third.ts']);
      const binaryZip = new AdmZip();
      binaryZip.addFile('keep.ts', Buffer.from('export const keep = 1;'));
      binaryZip.addFile('skip.ts', Buffer.alloc(2000));
      const binaryForm = new FormData();
      binaryForm.append('bundle', new Blob([binaryZip.toBuffer()]), 'binary.zip');
      const binaryUpload = await fetch(`${lowCapUrl}/api/analyze-upload`, { method: 'POST', body: binaryForm });
      assert.equal(binaryUpload.status, 200);
      assert.deepEqual((await binaryUpload.json()).nodes.map(node => node.id), ['keep.ts']);
      const oversizedForm = new FormData();
      oversizedForm.append('bundle', new Blob([Buffer.alloc(8192, 'x')], { type: 'application/zip' }), 'big.zip');
      const oversizedRes = await fetch(`${lowCapUrl}/api/analyze-upload`, {
        method: 'POST',
        body: oversizedForm
      });
      await expectFailure(oversizedRes, 413, 'repository_too_large');
      const expandedZip = new AdmZip();
      expandedZip.addFile('first.py', Buffer.alloc(700, 'x'));
      expandedZip.addFile('second.py', Buffer.alloc(700, 'x'));
      const expandedForm = new FormData();
      expandedForm.append('bundle', new Blob([expandedZip.toBuffer()], { type: 'application/zip' }), 'expanded.zip');
      const expandedRes = await fetch(`${lowCapUrl}/api/analyze-upload`, { method: 'POST', body: expandedForm });
      const expandedError = await expectFailure(expandedRes, 413, 'repository_too_large');
      assert.equal(expandedError.details.resource, 'supported');
      assert.equal(expandedError.details.measuredBytes, 1400);
      const rawZip = new AdmZip();
      rawZip.addFile('assets.txt', Buffer.alloc(6000, 'normal input\n'));
      const rawForm = new FormData();
      rawForm.append('bundle', new Blob([rawZip.toBuffer()]), 'raw.zip');
      const rawError = await expectFailure(await fetch(`${lowCapUrl}/api/analyze-upload`, {
        method: 'POST', body: rawForm
      }), 413, 'repository_too_large');
      assert.equal(rawError.details.resource, 'archive');
      assert.equal(rawError.details.limitBytes, 4096);
      assert.equal(rawError.details.measuredBytes, 6000);
      assert.deepEqual(rawError.details.largest, [{ path: 'assets.txt', bytes: 6000 }]);

      const multipart = Buffer.concat([
        Buffer.alloc(70 * 1024, 32),
        Buffer.from('\r\n--test-boundary\r\nContent-Disposition: form-data; name="bundle"; filename="small.zip"\r\n\r\n'),
        validZip.toBuffer(), Buffer.from('\r\n--test-boundary--\r\n')
      ]);
      const chunked = await fetch(`${lowCapUrl}/api/analyze-upload`, {
        method: 'POST', duplex: 'half', headers: { 'Content-Type': 'multipart/form-data; boundary=test-boundary' },
        body: new ReadableStream({ start(controller) {
          for (let offset = 0; offset < multipart.length; offset += 1024) controller.enqueue(multipart.subarray(offset, offset + 1024));
          controller.close();
        } })
      });
      await expectFailure(chunked, 413, 'repository_too_large');
    } finally {
      lowCapServer.close();
      if (savedLimit !== undefined) {
        process.env.MAX_UPLOAD_SIZE = savedLimit;
      } else {
        delete process.env.MAX_UPLOAD_SIZE;
      }
      if (savedRaw === undefined) delete process.env.MAX_RAW_SOURCE_BYTES;
      else process.env.MAX_RAW_SOURCE_BYTES = savedRaw;
      delete require.cache[require.resolve('../src/index')];
    }

  } finally {
    server.close();
  }
}

runTests().catch(err => {
  console.error('Test error:', err);
  process.exit(1);
});
