const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const { createServer } = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const AdmZip = require('adm-zip');
const { nativeProvider, runAnalyzerContainer, removeExpiredAnalyzers } = require('../src/native-runner');
const { analyzeJavaScript } = require('../src/javascript-analysis');
const { validateImage } = require('../src/docker-runtime');
const extended = process.env.COCKPIT_EXTENDED_TESTS === '1';

test('container cleanup removes only labeled analyzers past their expiry', async () => {
  const calls = [];
  const now = 1800000000000;
  const command = async args => {
    calls.push(args);
    if (args[0] === 'ps') {
      return `aaaaaaaaaaaa ${now - 1}\nbbbbbbbbbbbb ${now + 1}\ncccccccccccc malformed\ndddddddddddd\n`;
    }
  };
  await removeExpiredAnalyzers(command, now);
  assert.equal(calls[0][3], 'label=io.cockpit.analyzer.expires-at');
  assert.deepEqual(calls.slice(1), [['rm', '-f', 'aaaaaaaaaaaa']]);
});

test('native coverage distinguishes unresolved symbols from verified source', {
  skip: !extended || !process.env.COCKPIT_TEST_ANALYZER_IMAGE
}, async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cockpit-coverage-test-'));
  const fixtures = {
    python: {
      'pyproject.toml': '[tool.setuptools.package-dir]\n"" = "lib"\n',
      'lib/demo/__init__.py': '',
      'lib/demo/value.py': 'def get():\n    return 7\n',
      'lib/demo/use.py': 'from demo.value import get\nfrom missing_dep import absent\n\ndef use():\n    return get()\n',
    },
    java: {
      'pom.xml': '<project><modules><module>lib</module><module>app</module></modules></project>',
      'lib/pom.xml': '<project/>', 'app/pom.xml': '<project/>',
      'lib/src/main/java/demo/Value.java': 'package demo; public class Value { public static int get() { return 7; } }',
      'app/src/main/java/demo/Use.java': 'package demo; import missing.Dependency; public class Use { int get() { return Value.get(); } }',
    },
    go: {
      'go.mod': 'module example.test/local\n\ngo 1.23\n\nrequire example.test/unavailable v1.0.0\n',
      'good/value.go': 'package good\nfunc Value() int { return 7 }\n',
      'bad/use.go': 'package bad\nimport "example.test/unavailable"\nimport "example.test/local/good"\nfunc Value() int { unavailable.Use(); return good.Value() }\n',
    },
  };
  const previous = process.env.COCKPIT_ANALYZER_IMAGE;
  t.after(async () => {
    if (previous === undefined) delete process.env.COCKPIT_ANALYZER_IMAGE;
    else process.env.COCKPIT_ANALYZER_IMAGE = previous;
    await fs.rm(root, { recursive: true, force: true });
  });
  process.env.COCKPIT_ANALYZER_IMAGE = process.env.COCKPIT_TEST_ANALYZER_IMAGE;
  const { analyzeWorkspace } = require('@cockpit/core');
  const output = path.join(root, 'native');
  await fs.mkdir(output);
  for (const [language, sources] of Object.entries(fixtures)) {
    const workspace = path.join(root, language);
    for (const [relative, source] of Object.entries(sources)) {
      const file = path.join(workspace, relative);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, source);
    }
    const graph = await analyzeWorkspace(workspace, { analyzeNative: nativeProvider(output) });
    const [coverage] = graph.languageCoverage;
    const count = language === 'python' ? 3 : 2;
    assert.equal(coverage.language, language);
    assert.equal(coverage.status, 'partial');
    assert.equal(coverage.filesDiscovered, count);
    assert.equal(coverage.filesVerified, count - 1);
    assert.equal(coverage.filesExcluded, 0);
    assert.equal(coverage.filesSkipped, 1);
    assert.equal(coverage.skippedGroups[0].reason, 'unresolved-symbols');
    assert.ok(coverage.edgeCount > 0);
  }
  const workspace = path.join(root, 'go');
  const vendor = path.join(workspace, 'vendor');
  const dependency = path.join(vendor, 'example.test', 'unavailable');
  await fs.mkdir(dependency, { recursive: true });
  await fs.writeFile(path.join(vendor, 'modules.txt'), '# example.test/unavailable v1.0.0\n## explicit; go 1.23\nexample.test/unavailable\n');
  await fs.writeFile(path.join(dependency, 'dep.go'), 'package unavailable\nimport _ "embed"\n//go:embed data.txt\nvar data string\nfunc Use() string { return data }\n');
  await fs.writeFile(path.join(dependency, 'data.txt'), 'This is vendored embed input.');
  const vendored = await analyzeWorkspace(workspace, { analyzeNative: nativeProvider(output) });
  const [coverage] = vendored.languageCoverage;
  assert.equal(coverage.filesDiscovered, 2);
  assert.equal(coverage.filesVerified, 2);
  assert.deepEqual(coverage.callSites, { resolved: 2, total: 2 });
  assert.equal(coverage.filesWithPartialTypes, 0);
  assert.ok(vendored.nodes.every(node => !node.id.startsWith('vendor/')));
  assert.ok(vendored.externalImports.some(entry => entry.packageName === 'example.test/unavailable'));
});

test('aborting JavaScript analysis terminates its worker', async () => {
  const controller = new AbortController();
  const root = path.resolve(__dirname, '../../core/test/fixtures/function-project');
  const analysis = analyzeJavaScript(root, controller.signal);
  controller.abort();
  await assert.rejects(analysis, { name: 'AbortError' });
});

test('isolated provider is opt-in and reports invalid configuration, missing Docker and cancellation', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cockpit-native-test-'));
  const previous = process.env.COCKPIT_ANALYZER_IMAGE;
  const pathKey = Object.keys(process.env).find(key => key.toLowerCase() === 'path') ?? 'PATH';
  const originalPath = process.env[pathKey];
  const run = nativeProvider(dir);
  try {
    delete process.env.COCKPIT_ANALYZER_IMAGE;
    await assert.rejects(run(dir, 'go'), { code: 'image_not_configured' });
    process.env.COCKPIT_ANALYZER_IMAGE = 'unpinned:latest';
    await assert.rejects(run(dir, 'go'), /SHA-256/);
    process.env.COCKPIT_ANALYZER_IMAGE = 'sha256:' + '0'.repeat(64);
    process.env[pathKey] = dir;
    await assert.rejects(run(dir, 'go'), /Docker executable is unavailable/);
    await assert.rejects(run(dir, 'go', AbortSignal.abort()), { name: 'AbortError' });
    assert.deepEqual(await fs.readdir(dir), []);
  } finally {
    if (originalPath !== undefined) process.env[pathKey] = originalPath;
    else delete process.env[pathKey];
    if (previous !== undefined) process.env.COCKPIT_ANALYZER_IMAGE = previous;
    else delete process.env.COCKPIT_ANALYZER_IMAGE;
    await fs.rm(dir, { recursive: true, force: true });
  }
});


test('analyzer failures, cancellations and timeouts terminate their container', {
  skip: !extended || !process.env.COCKPIT_TEST_TIMEOUT_IMAGE
}, async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cockpit-runner-test-'));
  const mode = path.join(root, 'mode');
  const mount = `type=bind,src=${root},dst=/workspace,readonly`;
  // The test image reads a control file that production snapshots intentionally exclude.
  const run = options => runAnalyzerContainer(process.env.COCKPIT_TEST_TIMEOUT_IMAGE, ['go', '/workspace'], { mount, ...options });
  const limits = { ANALYZER_MEMORY_MIB: '256', ANALYZER_CPUS: '0.5', ANALYZER_PIDS_LIMIT: '32', ANALYZER_TIMEOUT_MS: '8000' };
  const previous = Object.fromEntries(Object.keys(limits).map(name => [name, process.env[name]]));
  try {
    Object.assign(process.env, limits);
    await fs.chmod(root, 0o755);
    await fs.writeFile(mode, 'failure');
    await fs.chmod(mode, 0o644);
    await assert.rejects(run(), /exited unsuccessfully/);
    await fs.writeFile(mode, 'sleep');
    await assert.rejects(run({ signal: AbortSignal.timeout(1500) }), { name: 'TimeoutError' });
    const timedOut = assert.rejects(run(), { code: 'analyzer_timeout' });
    const deadline = Date.now() + 6000;
    const fixtureContainer = () => {
      const rows = execFileSync('docker', ['ps', '-a', '--no-trunc', '--filter', 'name=cockpit-native-',
        '--format', '{{.ID}} {{.Mounts}}'], { encoding: 'utf8' });
      return rows.split(/\r?\n/).find(row => row.includes(path.basename(root)))?.split(' ')[0];
    };
    let container;
    while (!container && Date.now() < deadline) {
      container = fixtureContainer();
      if (!container) await new Promise(resolve => setTimeout(resolve, 100));
    }
    let settings;
    if (container) {
      const [details] = JSON.parse(execFileSync('docker', ['inspect', container], { encoding: 'utf8' }));
      settings = details.HostConfig;
      assert.equal(details.Mounts.find(mount => mount.Destination === '/workspace')?.RW, false);
    }
    await timedOut;
    assert.ok(settings, 'The timeout fixture reached a running container.');
    assert.equal(settings.Memory, 256 * 1024 * 1024);
    assert.equal(settings.MemorySwap, settings.Memory);
    assert.equal(settings.NanoCpus, 500_000_000);
    assert.equal(settings.PidsLimit, 32);
    assert.equal(settings.NetworkMode, 'none');
    assert.equal(settings.ReadonlyRootfs, true);
    assert.equal(fixtureContainer(), undefined);

    const killed = assert.rejects(run(), { code: 'analyzer_killed' });
    const killDeadline = Date.now() + 6000;
    container = undefined;
    while (!container && Date.now() < killDeadline) {
      container = fixtureContainer();
      if (!container) await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.ok(container, 'The kill fixture reached a running container.');
    execFileSync('docker', ['kill', container], { timeout: 5000 });
    await killed;
  } finally {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('an HTTP disconnect removes the live analyzer container and both workspaces', {
  skip: !extended || !process.env.COCKPIT_TEST_DISCONNECT_IMAGE,
  timeout: 60_000,
}, async () => {
  const previous = process.env.COCKPIT_ANALYZER_IMAGE;
  const image = validateImage(process.env.COCKPIT_TEST_DISCONNECT_IMAGE);
  process.env.COCKPIT_ANALYZER_IMAGE = image;
  const server = createServer(require('../src/index')).listen(0, '127.0.0.1');
  const controller = new AbortController();
  let upload;
  const exists = file => fs.stat(file).then(() => true, error => {
    if (error.code === 'ENOENT') return false;
    throw error;
  });
  const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', timeout: 5000 });
  const containerRows = () => docker('ps', '-a', '--no-trunc', '--filter', 'ancestor=' + image,
    '--format', '{{.ID}} {{.State}} {{.Mounts}}');
  try {
    await once(server, 'listening');
    const marker = `source-${randomUUID()}.go`;
    const zip = new AdmZip();
    zip.addFile(marker, Buffer.from('package main\n'));
    const form = new FormData();
    form.set('bundle', new Blob([zip.toBuffer()]), 'fixture.zip');
    upload = fetch(`http://127.0.0.1:${server.address().port}/api/analyze-upload`, {
      method: 'POST', body: form, signal: controller.signal,
    }).catch(error => error);
    let workspace, analysisDir, container;
    const startedBy = Date.now() + 15_000;
    while (!container && Date.now() < startedBy) {
      const folders = await fs.readdir(os.tmpdir());
      for (const folder of folders) {
        const root = path.join(os.tmpdir(), folder);
        if (folder.startsWith('cockpit-upload-') && await exists(path.join(root, marker))) workspace = root;
        if (!folder.startsWith('cockpit-native-')) continue;
        const snapshots = await fs.readdir(root).catch(error => {
          if (error.code === 'ENOENT') return [];
          throw error;
        });
        for (const snapshot of snapshots) {
          if (!snapshot.startsWith('snapshot-') || !await exists(path.join(root, snapshot, marker))) continue;
          analysisDir = root;
          container = containerRows().split(/\r?\n/).find(row => row.includes(snapshot) && row.includes(' running '))?.split(' ')[0];
        }
      }
      if (!container) await delay(100);
    }
    assert.ok(container && workspace && analysisDir, 'The native container and both workspaces were active.');
    controller.abort();
    assert.equal((await upload).name, 'AbortError');
    const removedBy = Date.now() + 15_000;
    while ((await exists(workspace) || await exists(analysisDir)) && Date.now() < removedBy) await delay(50);
    assert.equal(await exists(workspace), false);
    assert.equal(await exists(analysisDir), false);
    assert.ok(!containerRows().includes(container));
  } finally {
    controller.abort();
    await upload;
    await new Promise(resolve => server.close(resolve));
    if (previous === undefined) delete process.env.COCKPIT_ANALYZER_IMAGE;
    else process.env.COCKPIT_ANALYZER_IMAGE = previous;
  }
});

test('native entry points require explicit program declarations', {
  skip: !extended || !process.env.COCKPIT_TEST_ANALYZER_IMAGE,
}, async t => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'cockpit-entry-test-'));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const root = path.join(temp, 'src');
  const output = path.join(temp, 'output');
  await fs.mkdir(output);
  const sources = {
    'go/go.mod': 'module example.com/entry\ngo 1.26\n',
    'go/main.go': 'package main\nfunc main() {}\n',
    'go/helper.go': 'package main\nfunc helper() {}\n',
    'go/library/lib.go': 'package library\nfunc main() {}\n',
    'python/run.py': 'if "__main__" == __name__:\n    pass\n',
    'python/library.py': 'def nested():\n    if __name__ == "__main__":\n        pass\n',
    'java/src/main/java/example/App.java': 'package example; public class App { public static void main(String[] args) {} }',
    'java/src/main/java/example/Varargs.java': 'package example; class Varargs { public static void main(String... args) {} }',
    'java/src/main/java/example/Library.java': 'package example; class Library { static void main(String[] args) {} public static void main(int[] args) {} }',
    'c/main.c': 'int main(void) { return 0; }\n',
    'cpp/main.cpp': 'int main() { return 0; }\n',
    'cpp/library.cpp': 'namespace library { int main() { return 0; } }\n',
  };
  for (const [file, code] of Object.entries(sources)) {
    const target = path.join(root, file);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, code);
  }
  const previous = process.env.COCKPIT_ANALYZER_IMAGE;
  try {
    process.env.COCKPIT_ANALYZER_IMAGE = process.env.COCKPIT_TEST_ANALYZER_IMAGE;
    const graph = await require('@cockpit/core').analyzeWorkspace(root, { analyzeNative: nativeProvider(output) });
    assert.deepEqual(graph.entryPoints, { files: [
      'c/main.c', 'cpp/main.cpp', 'go/main.go', 'java/src/main/java/example/App.java',
      'java/src/main/java/example/Varargs.java', 'python/run.py',
    ], unavailable: [] });
  } finally {
    if (previous === undefined) delete process.env.COCKPIT_ANALYZER_IMAGE;
    else process.env.COCKPIT_ANALYZER_IMAGE = previous;
  }
});

test('Go resolves a nested module using its actual local replacement', {
  skip: !extended || !process.env.COCKPIT_TEST_ANALYZER_IMAGE
}, async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'cockpit-go-test-'));
  const previous = process.env.COCKPIT_ANALYZER_IMAGE;
  try {
    process.env.COCKPIT_ANALYZER_IMAGE = process.env.COCKPIT_TEST_ANALYZER_IMAGE;
    const run = () => require('@cockpit/core').analyzeWorkspace(path.resolve(__dirname, '../../core/test/fixtures/nested-go'),
      { analyzeNative: nativeProvider(temp) });
    const graph = await run();
    assert.deepEqual(await run(), graph);
    assert.ok(graph.nodes.some(node => node.kind === 'package' && node.name === 'example.com/cockpit-fixture/lib'));
    assert.ok(graph.edges.some(edge => edge.from === 'main.go' && edge.to.startsWith('package:go:') && edge.configurations?.includes('go.mod')));
    assert.ok(!graph.edges.some(edge => edge.from === 'main.go' && edge.to === 'lib/lib.go'));
    assert.ok(graph.functionGraph.edges.some(edge => edge.sites[0].target.file === 'lib/lib.go'));
    const missing = await fs.mkdtemp(path.join(temp, 'missing-'));
    const source = path.join(missing, 'source');
    await fs.mkdir(source);
    await fs.writeFile(path.join(source, 'go.mod'), 'module example.com/missing\ngo 1.26\nrequire example.invalid/missing v1.0.0\n');
    await fs.writeFile(path.join(source, 'main.go'), 'package main\nimport "example.invalid/missing"\nfunc main(){missing.Run()}\n');
    const incomplete = await require('@cockpit/core').analyzeWorkspace(source, { analyzeNative: nativeProvider(temp) });
    assert.equal(incomplete.edges.length, 0);
    assert.equal(incomplete.functionGraph.edges.length, 0);
    assert.match(incomplete.languageCoverage[0].diagnostics.join(' '), /missing offline dependencies/);
    assert.ok(incomplete.dependencyIssues?.some(issue => issue.at.file === 'main.go' && issue.specifier === 'example.invalid/missing'));
    assert.ok(incomplete.externalImports?.some(imported => imported.at.file === 'main.go'
      && imported.specifier === 'example.invalid/missing' && imported.packageName === 'example.invalid/missing'));
    const workspace = path.join(missing, 'workspace');
    await fs.cp(path.resolve(__dirname, '../../core/test/fixtures/nested-go'), workspace, { recursive: true });
    await fs.writeFile(path.join(workspace, 'go.mod'), 'module example.com/cockpit-fixture\ngo 1.26\n');
    await fs.writeFile(path.join(workspace, 'go.work'), 'go 1.26\nuse (\n .\n ./lib\n)\n');
    await fs.appendFile(path.join(workspace, 'lib/lib.go'), '\ntype Worker struct{}\nfunc (Worker) Run() int { return Leaf() }\n');
    await fs.appendFile(path.join(workspace, 'main.go'), '\nfunc concrete(w alias.Worker) int { return w.Run() }\n' +
      'func dynamic(w interface{ Run() int }) int { return w.Run() }\n');
    const workGraph = await require('@cockpit/core').analyzeWorkspace(workspace, { analyzeNative: nativeProvider(temp) });
    assert.ok(workGraph.edges.some(edge => edge.from === 'main.go' && edge.to.startsWith('package:go:') && edge.configurations?.includes('go.work')));
    assert.ok(workGraph.functionGraph.edges.some(edge => edge.sites[0].target.file === 'lib/lib.go'));
    const ids = new Map(workGraph.functionGraph.nodes.map(node => [node.name, node.id]));
    assert.ok(workGraph.functionGraph.edges.some(edge => edge.caller === ids.get('concrete') && edge.callee === ids.get('Run')));
    assert.ok(!workGraph.functionGraph.edges.some(edge => edge.caller === ids.get('dynamic')));
  } finally {
    if (previous !== undefined) process.env.COCKPIT_ANALYZER_IMAGE = previous;
    else delete process.env.COCKPIT_ANALYZER_IMAGE;
    await fs.rm(temp, { recursive: true, force: true });
  }
});

test('native analyzers preserve evidence across source layouts and compile contexts', {
  skip: !extended || !process.env.COCKPIT_TEST_ANALYZER_IMAGE
}, async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'cockpit-analysis-test-'));
  const output = path.join(temp, 'output');
  const root = path.join(temp, 'source');
  const previous = process.env.COCKPIT_ANALYZER_IMAGE;
  const write = async (file, content) => {
    const target = path.join(root, file);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, content);
  };
  try {
    await fs.mkdir(output);
    process.env.COCKPIT_ANALYZER_IMAGE = process.env.COCKPIT_TEST_ANALYZER_IMAGE;
    await write('consumer/pom.xml', '<project/>');
    await write('supplier/build.gradle', 'throw new GradleException("This file must never be executed")');
    await write('supplier/src/main/java/p/Tool.java',
      'package p; public final class Tool extends Base { public Tool() {} public int size() { return 1; } }');
    await write('supplier/src/main/java/p/Base.java',
      'package p; public class Base { public final int inherited() { return 2; } }');
    await write('supplier/src/main/java/p/Service.java',
      'package p; public interface Service { int run(); }');
    await write('consumer/src/main/java/q/Use.java', 'package q;\nimport p.Tool;\nimport missing.library.Unknown;\n' +
      'class Use { int use() { return new Tool().size() + new Tool().inherited(); } ' +
      'int dispatch(p.Service service) { return service.run(); } void unavailable(Missing type) { type.run(); } }');
    await write('consumer/src/test/java/q/Invalid.java', 'package q; class Invalid { String');
    await write('maven/pom.xml', '<project><build><sourceDirectory>${project.basedir}/authored</sourceDirectory></build></project>');
    await write('maven/authored/maven/Configured.java', 'package maven; public class Configured {}');
    await write('maven/authored/use/Caller.java', 'package use; import maven.Configured; class Caller { Configured field; }');
    await write('maven/src/main/java/maven/Configured.java', 'package maven; public class Configured {}');
    await write('gradle/build.gradle', "sourceSets.main.java.srcDirs = ['authored']\n");
    await write('gradle/authored/gradle/Configured.java', 'package gradle; public class Configured {}');
    await write('gradle/authored/use/GradleCaller.java', 'package use; import gradle.Configured; class GradleCaller { Configured field; }');
    await write('gradle/src/main/java/gradle/Configured.java', 'package gradle; public class Configured {}');
    await write('c/src/example.c', '#include <api.h>\nint f(void){ return HELPER(); }\n');
    await write('c/include/api.h', '#ifndef CONFIGURED\n#error missing flag\n#endif\nstatic int leaf(void){return 1;}\n#define HELPER leaf\n');
    await write('c/src/unmapped.c', '#include <api.h>\nint unmapped(void){ return HELPER(); }\n');
    await write('c/build/debug/compile_commands.json', JSON.stringify([{
      directory: '/original/checkout/c/build/debug', file: '/original/checkout/c/src/example.c',
      arguments: ['clang', '-I/original/checkout/c/include', '-DCONFIGURED', '-c', '/original/checkout/c/src/example.c']
    }, {
      directory: '/elsewhere', file: '/workspace/c/src/unmapped.c',
      arguments: ['clang', '-Ic/include', '-DCONFIGURED', '-c', '/workspace/c/src/unmapped.c']
    }]));
    await write('c/build/debug/generated.c', 'int generated(void){return 0;}');
    await write('cpp/shared.h', 'inline int shared() { return WHICH(); }\n');
    await write('cpp/a.cpp', 'static int a(){return 1;}\n#define WHICH a\n#include "shared.h"\n' +
      'int zero(); struct Type { Type() { zero(); } }; int fallback(); int defaulted(int value=fallback());\n' +
      'int main(){ Type item; return sizeof(a()) + defaulted(0); }\n' +
      'int zero(){return 0;} int fallback(){return 0;} int defaulted(int value){return value;}\n');
    await write('cpp/b.cpp', 'static int b(){return 2;}\n#define WHICH b\n#include "shared.h"\n');
    await write('python/pyproject.toml', '[project]\nname="sample"\nversion="1"\ndependencies=["requests>=2", "project-package"]\n[tool.setuptools.package-dir]\n""="source_files"');
    await write('python/configured.py', 'from project_package import leaf\nfrom requests import Session\nimport os\n');
    await write('python/source_files/project_package.py', 'def leaf():\n    return 2\n');
    await write('python/pkg/__init__.py', '');
    await write('python/pkg/helper.py', 'async  def leaf():\n    return 1\n');
    await write('python/pkg/main.py', 'from .helper import leaf\nasync def run():\n    mask = "a\u2028b"\n    return await leaf()\nimport project_missing as absent\n');
    const graph = await require('@cockpit/core').analyzeWorkspace(root, { analyzeNative: nativeProvider(output) });
    assert.ok(graph.edges.some(edge => edge.from === 'c/src/example.c' && edge.to === 'c/include/api.h'
      && edge.configurations?.includes('c/build/debug/compile_commands.json')));
    assert.ok(!graph.nodes.some(node => node.id === 'c/build/debug/generated.c'));
    assert.ok(graph.edges.some(edge => edge.from === 'python/configured.py' && edge.to === 'python/source_files/project_package.py'
      && edge.configurations?.includes('python/pyproject.toml')));
    assert.deepEqual(graph.externalImports?.filter(imported => imported.at.file === 'python/configured.py')
      .map(imported => [imported.specifier, imported.packageName]), [['requests', 'requests']]);
    assert.ok(graph.edges.some(edge => edge.from === 'maven/authored/use/Caller.java' && edge.to === 'maven/authored/maven/Configured.java'
      && edge.configurations?.includes('maven/pom.xml')));
    assert.ok(graph.edges.some(edge => edge.from === 'gradle/authored/use/GradleCaller.java' && edge.to === 'gradle/authored/gradle/Configured.java'
      && edge.configurations?.includes('gradle/build.gradle')));
    assert.ok(!graph.edges.some(edge => edge.from === 'c/src/unmapped.c' && edge.to === 'c/include/api.h'));
    const issues = graph.dependencyIssues ?? [];
    assert.ok(issues.some(issue => issue.at.file === 'c/src/unmapped.c' && issue.specifier === 'api.h'));
    assert.ok(issues.some(issue => issue.at.file.endsWith('/Use.java') && issue.specifier === 'missing.library.Unknown'));
    assert.ok(issues.some(issue => issue.at.file === 'python/pkg/main.py' && issue.specifier === 'project_missing'));
    assert.ok(!issues.some(issue => issue.at.file === 'python/pkg/main.py' && issue.specifier?.includes('leaf')));
    assert.equal(graph.nodes.find(node => node.id === 'c/include/api.h').language, 'c');
    assert.equal(graph.nodes.find(node => node.id === 'cpp/shared.h').language, 'cpp');
    const byId = new Map(graph.functionGraph.nodes.map(node => [node.id, node]));
    const call = (from, to) => graph.functionGraph.edges.find(edge =>
      byId.get(edge.caller)?.name === from && byId.get(edge.callee)?.name === to);
    assert.ok(call('use', 'size'));
    assert.equal(call('use', 'Tool').invocation, 'construct');
    assert.equal(call('use', 'Tool').resolution, 'heuristic');
    assert.match(call('use', 'inherited').sites[0].target.file, /\/Base\.java$/);
    assert.equal(call('dispatch', 'run'), undefined);
    assert.ok(graph.functionGraph.unresolved.some(item => item.status === 'ambiguous' && item.reason.includes('virtual dispatch')));
    assert.match(graph.languageCoverage.find(item => item.language === 'java').diagnostics.join(' '), /could not be parsed/);
    assert.equal(call('run', 'leaf').sites[0].at.startLine, 3);
    assert.ok(call('main', 'Type'));
    assert.equal(call('main', 'a'), undefined, 'sizeof expressions must not create runtime calls');
    assert.ok(call('main', 'defaulted'));
    assert.ok(!graph.functionGraph.edges.some(edge => byId.get(edge.callee)?.name === 'fallback'));
    assert.ok(!graph.functionGraph.moduleCalls.some(site => byId.get(site.callee)?.name === 'fallback'));
    assert.ok(!graph.functionGraph.edges.some(edge => byId.get(edge.caller)?.name === 'shared'));
    assert.ok(graph.functionGraph.unresolved.some(item => item.status === 'ambiguous' && item.reason.includes('translation-unit configurations')));
  } finally {
    if (previous === undefined) delete process.env.COCKPIT_ANALYZER_IMAGE;
    else process.env.COCKPIT_ANALYZER_IMAGE = previous;
    await fs.rm(temp, { recursive: true, force: true });
  }
});
