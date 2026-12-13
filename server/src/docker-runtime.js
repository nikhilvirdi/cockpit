const { execFile } = require('node:child_process');
const { NativeAnalysisError: NativeRuntimeError } = require('@cockpit/core');

const imageId = /^sha256:[a-f0-9]{64}$/;
const pinnedImage = /^(sha256:[a-f0-9]{64}|[a-zA-Z0-9][a-zA-Z0-9./:_-]*@sha256:[a-f0-9]{64})$/;
const sourceLabel = 'io.cockpit.analyzer.source-sha256';

function validateImage(reference) {
  if (!reference) throw new NativeRuntimeError('image_not_configured',
    'Configure the Cockpit native analyzer image through COCKPIT_ANALYZER_IMAGE, or run npm run start:server for development.');
  if (!pinnedImage.test(reference)) throw new NativeRuntimeError('image_not_pinned',
    'COCKPIT_ANALYZER_IMAGE must identify a trusted local image by its SHA-256 digest or image ID.');
  return reference;
}

function dockerCommand(args, { timeout = 10000, maxBuffer = 256 * 1024, stream = false } = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile('docker', args, { timeout, maxBuffer, windowsHide: true }, (error, stdout, stderr) => {
      if (error) {
        error.stderr = stderr;
        reject(error);
      } else resolve(stdout);
    });
    if (stream) {
      child.stdout.pipe(process.stdout, { end: false });
      child.stderr.pipe(process.stderr, { end: false });
    }
  });
}

async function checkDocker(command = dockerCommand) {
  let os;
  try {
    os = await command(['version', '--format', '{{.Server.Os}}']);
  } catch (error) {
    if (error.code === 'ENOENT') throw new NativeRuntimeError('docker_executable_missing',
      'The Docker executable is unavailable. Install Docker and make sure docker is on PATH.');
    throw new NativeRuntimeError('docker_daemon_unavailable',
      'The Docker daemon is unavailable or inaccessible. Start Docker and check access to the active Docker context.');
  }
  if (os.trim() !== 'linux') throw new NativeRuntimeError('docker_platform_unsupported',
    'Cockpit requires a Linux Docker engine. Switch Docker Desktop to Linux containers.');
}

async function inspectImage(reference, command = dockerCommand) {
  let output;
  try {
    output = await command(['image', 'inspect', '--format', '{{json .}}', reference]);
  } catch (error) {
    if (/no such (?:image|object)|image .* not found/i.test(error.stderr ?? '')) return undefined;
    // Distinguish a daemon that disappeared after the preceding check from an inspection error.
    await checkDocker(command);
    throw new NativeRuntimeError('image_inspection_failed', 'Docker could not inspect the analyzer image. Check the local image store.');
  }
  try {
    const data = JSON.parse(output);
    if (typeof data.Id === 'string' && imageId.test(data.Id) && typeof data.Os === 'string') return data;
  } catch { /* Docker returned unexpected image metadata. */ }
  throw new NativeRuntimeError('image_inspection_failed', 'Docker returned invalid analyzer image metadata.');
}

async function requireLocalImage(reference, command = dockerCommand) {
  await checkDocker(command);
  const image = await inspectImage(reference, command);
  if (!image) throw new NativeRuntimeError('image_missing',
    'The configured native analyzer image is missing locally. Provision the trusted image or rerun npm run start:server for development.');
  if (image.Os !== 'linux') throw new NativeRuntimeError('image_platform_unsupported',
    'The configured native analyzer image must be a Linux image built for Cockpit.');
  return image;
}

module.exports = { NativeRuntimeError, sourceLabel, validateImage, dockerCommand, checkDocker, inspectImage, requireLocalImage };
