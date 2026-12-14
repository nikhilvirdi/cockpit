const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');
const madge = require('madge');
const { analyzeWorkspace, toPosixPath } = require('@cockpit/core');
const { nativeProvider } = require('../src/native-runner');
const { validateImage } = require('../src/docker-runtime');
const { retainSourceExcerpts } = require('../src/source-excerpts');
const corpus = require('../test/corpus.json');

const execute = promisify(execFile);
const pair = (from, to) => JSON.stringify([from, to]);

async function checkout({ repo, commit }, target) {
  assert.match(repo, /^[a-zA-Z0-9][\w.-]*\/[a-zA-Z0-9][\w.-]*$/);
  assert.match(commit, /^[0-9a-f]{40}$/);
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_/i.test(name)));
  Object.assign(env, { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : os.devNull,
    GIT_TERMINAL_PROMPT: '0', GIT_LFS_SKIP_SMUDGE: '1' });
  const git = async (...args) => (await execute('git', [
    '-c', 'protocol.allow=never', '-c', 'protocol.https.allow=always', '-c', 'http.followRedirects=false',
    '-c', `core.hooksPath=${path.join(target, '.git', 'hooks-disabled')}`, '-c', 'init.templateDir=',
    '-c', 'core.autocrlf=false', '-c', 'credential.helper=', '-c', 'submodule.recurse=false', ...args,
  ], { cwd: target, env, timeout: 60_000 })).stdout.trim();
  await git('init', '--quiet');
  await git('fetch', '--quiet', '--no-tags', '--no-recurse-submodules', '--depth=1', `https://github.com/${repo}.git`, commit);
  await git('checkout', '--quiet', '--detach', '--no-recurse-submodules', 'FETCH_HEAD');
  assert.equal(await git('rev-parse', 'HEAD'), commit);
}

async function compareJavaScript(root, graph, nest = false) {
  const files = graph.nodes.filter(node => nest ? /^((packages|integration)\/).+\.tsx?$/.test(node.id) : /\.[cm]?[jt]sx?$/.test(node.id))
    .map(node => node.id);
  const projectFiles = new Set(files);
  const consumer = file => projectFiles.has(file) && (!nest || !file.endsWith('.spec.ts'));
  const config = await fs.stat(path.join(root, 'tsconfig.json')).catch(() => undefined);
  const reference = await madge(files.map(file => path.join(root, file)), {
    baseDir: root, fileExtensions: ['js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx', 'mts', 'cts'],
    ...(config?.isFile() && { tsConfig: path.join(root, 'tsconfig.json') }),
  });
  const peers = Object.entries(reference.obj()).flatMap(([from, targets]) => consumer(toPosixPath(from))
    ? targets.map(toPosixPath).filter(to => projectFiles.has(to)).map(to => pair(toPosixPath(from), to)) : []);
  const selected = graph.edges.filter(edge => consumer(edge.from) && projectFiles.has(edge.to));
  const cockpit = selected.map(edge => pair(edge.from, edge.to));
  if (nest) {
    const resolved = selected.filter(edge => edge.resolution === 'resolved').map(edge => pair(edge.from, edge.to));
    const heuristic = selected.filter(edge => edge.resolution === 'heuristic').map(edge => pair(edge.from, edge.to));
    const referencePairs = new Set(peers);
    return { tool: 'Madge', reference: referencePairs.size, resolved: compare(resolved, peers, 'Madge'),
      heuristic: { cockpit: new Set(heuristic).size, shared: new Set(heuristic.filter(edge => referencePairs.has(edge))).size,
        cockpitOnly: [...new Set(heuristic.filter(edge => !referencePairs.has(edge)))].sort().map(JSON.parse) },
      referenceOnly: compare(cockpit, peers, 'Madge').referenceOnly };
  }
  return compareByResolution(selected.map(edge => [pair(edge.from, edge.to), edge.resolution]), peers, 'Madge');
}

async function compareGo(root, graph, image) {
  const { stdout } = await execute('docker', [
    'run', '--rm', '--network=none', '--read-only', '--cap-drop=ALL', '--security-opt=no-new-privileges',
    '--memory=1g', '--cpus=2', '--pids-limit=128', '--user=65532:65532', '--tmpfs', '/tmp:rw,nosuid,nodev,size=256m',
    '--mount', `type=bind,src=${root},dst=/workspace,readonly`, '--workdir', '/workspace', '--env', 'GOFLAGS=-mod=readonly',
    '--entrypoint', '/usr/local/go/bin/go', image, 'list', '-e', '-deps', '-f', '{{.ImportPath}}\t{{.Dir}}\t{{join .GoFiles ","}}\t{{join .Imports ","}}', './...',
  ], { timeout: 60_000, maxBuffer: 4 * 1024 * 1024 });
  const packages = stdout.trim().split(/\r?\n/).map(row => row.split('\t'))
    .filter(([, directory]) => directory === '/workspace' || directory?.startsWith('/workspace/'));
  assert.ok(packages.length, 'Go list returned no workspace packages');
  const names = new Set(packages.map(([name]) => name));
  const files = new Map(packages.flatMap(([name, directory, goFiles]) =>
    goFiles.split(',').map(file => [path.posix.relative('/workspace', `${directory}/${file}`), name])));
  const nodes = new Map(graph.nodes.filter(node => node.kind === 'package').map(node => [node.id, node.name]));
  const peers = packages.flatMap(([from, , , imports]) => (imports ?? '').split(',').filter(to => names.has(to)).map(to => pair(from, to)));
  const cockpit = graph.edges.filter(edge => files.has(edge.from) && nodes.has(edge.to))
    .map(edge => [pair(files.get(edge.from), nodes.get(edge.to)), edge.resolution]);
  return compareByResolution(cockpit, peers, 'go list -deps');
}

function compareByResolution(edges, peers, tool) {
  const resolved = new Set(edges.filter(([, resolution]) => resolution === 'resolved').map(([key]) => key));
  const heuristic = edges.filter(([key, resolution]) => resolution === 'heuristic' && !resolved.has(key)).map(([key]) => key);
  return {
    all: compare(edges.map(([key]) => key), peers, tool),
    resolved: compare(resolved, peers, tool),
    heuristic: compare(heuristic, peers, tool),
  };
}

function edgeCounts(edges) {
  return {
    resolved: edges.filter(edge => edge.resolution === 'resolved').length,
    heuristic: edges.filter(edge => edge.resolution === 'heuristic').length,
  };
}

function compare(left, right, tool) {
  const cockpit = new Set(left);
  const reference = new Set(right);
  return {
    tool, cockpit: cockpit.size, reference: reference.size,
    agreement: [...cockpit].filter(edge => reference.has(edge)).length,
    cockpitOnly: [...cockpit].filter(edge => !reference.has(edge)).sort().map(JSON.parse),
    referenceOnly: [...reference].filter(edge => !cockpit.has(edge)).sort().map(JSON.parse),
  };
}

function assertCoverage(rows, expected) {
  assert.deepEqual(rows.map(row => row.language).sort(), Object.keys(expected).sort(), 'Coverage languages changed');
  for (const row of rows) {
    const { language, filesDiscovered, filesExcluded, filesVerified, filesSkipped, edgeCount, failureCode } = row;
    const baseline = expected[language];
    const eligible = filesDiscovered - filesExcluded;
    assert.equal(eligible, baseline.eligible, `${language} eligible file count changed`);
    assert.ok([filesDiscovered, filesExcluded, filesVerified, filesSkipped, edgeCount]
      .every(count => Number.isSafeInteger(count) && count >= 0), `${language} coverage counts are missing or invalid`);
    assert.equal(filesVerified + filesSkipped, eligible, `${language} verified and skipped files do not partition eligible files`);
    if (eligible === 0) continue;
    assert.ok(!failureCode, `${language} analyzer failed (${failureCode})`);
    assert.ok(edgeCount > 0, `${language} returned zero dependency and call edges`);
    assert.ok(filesVerified / eligible >= baseline.minimumVerified / baseline.eligible,
      `${language} verified ${filesVerified}/${eligible} files, below ${baseline.minimumVerified}/${baseline.eligible}`);
    if (filesVerified === 0) {
      assert.ok(baseline.unverifiedReason && row.skippedGroups.some(group => group.reason === baseline.unverifiedReason),
        `${language} verified no files without the expected skip reason`);
    }
  }
}

async function main() {
  if (process.argv[2] === '--nestjs') {
    const root = path.resolve(process.argv[3]);
    const { stdout } = await execute('git', ['rev-parse', 'HEAD'], { cwd: root });
    assert.equal(stdout.trim(), 'f4ec6fd9ff3881a2d8cc724b1c99de6be27048d3');
    process.chdir(root);
    const graph = await analyzeWorkspace(root);
    console.log(JSON.stringify(await compareJavaScript(root, graph, true)));
    return;
  }
  const image = validateImage(process.env.COCKPIT_ANALYZER_IMAGE);
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'cockpit-corpus-'));
  const inspect = process.argv.includes('--inspect');
  let failed = false;
  try {
    for (const entry of corpus) {
      const root = await fs.mkdtemp(path.join(temporary, 'repo-'));
      const output = await fs.mkdtemp(path.join(temporary, 'native-'));
      await checkout(entry, root);
      const graph = await analyzeWorkspace(root, { analyzeNative: nativeProvider(output) });
      graph.sourceExcerpts = await retainSourceExcerpts(root, graph, new AbortController().signal);
      const counts = { files: graph.nodes.filter(node => node.kind !== 'package').length, dependencies: graph.edges.length,
        calls: graph.functionGraph.edges.length };
      const comparison = ['javascript', 'typescript'].includes(entry.language) ? await compareJavaScript(root, graph)
        : entry.language === 'go' ? await compareGo(root, graph, image) : undefined;
      const reference = comparison?.all;
      console.log(JSON.stringify({ repo: entry.repo, counts, fileEdges: edgeCounts(graph.edges),
        callEdges: edgeCounts(graph.functionGraph.edges), reference,
        referenceByResolution: comparison && { resolved: comparison.resolved, heuristic: comparison.heuristic },
        coverage: graph.languageCoverage }));
      if (inspect) continue;
      try {
        assert.deepEqual(counts, entry.expected);
        assert.deepEqual(reference, entry.reference);
        assertCoverage(graph.languageCoverage ?? [], entry.coverage);
      } catch (error) {
        console.error(`${entry.repo}: ${error.message}`);
        failed = true;
      }
    }
  } finally {
    await fs.rm(temporary, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
  if (failed) process.exitCode = 1;
}

if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });

module.exports = { checkout, assertCoverage };
