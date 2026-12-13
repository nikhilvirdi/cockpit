const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { nativeProtocolVersion, nativeTools } = require('@cockpit/core');
const { NativeRuntimeError, sourceLabel, dockerCommand, checkDocker, inspectImage } = require('./docker-runtime');

const context = path.resolve(__dirname, '../analyzers');
const tag = 'cockpit-direct:dev';

async function sourceFingerprint(directory) {
  const hash = createHash('sha256').update(JSON.stringify([nativeProtocolVersion, nativeTools]));
  async function visit(relative) {
    const entries = (await fs.readdir(path.join(directory, relative), { withFileTypes: true }))
      .sort((a, b) => a.name.localeCompare(b.name, 'en'));
    for (const entry of entries) {
      const file = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        hash.update(JSON.stringify([file]));
        await visit(file);
      } else if (entry.isFile()) {
        const bytes = await fs.readFile(path.join(directory, file));
        hash.update(JSON.stringify([file, createHash('sha256').update(bytes).digest('hex')]));
      } else {
        throw new Error('The trusted analyzer build context must contain only regular files and directories.');
      }
    }
  }
  await visit('');
  return hash.digest('hex');
}

async function prepareDevelopmentImage(command = dockerCommand, directory = context) {
  await checkDocker(command);
  const fingerprint = await sourceFingerprint(directory);
  let image = await inspectImage(tag, command);
  const current = data => data?.Os === 'linux' && data.Config?.Labels?.[sourceLabel] === fingerprint;
  if (!current(image)) {
    console.log('Building the Cockpit development analyzer image…');
    try {
      await command(['build', '--tag', tag, '--label', `${sourceLabel}=${fingerprint}`, directory],
        { stream: true, timeout: 15 * 60 * 1000, maxBuffer: 8 * 1024 * 1024 });
    } catch {
      throw new NativeRuntimeError('image_build_failed',
        'Could not build the Cockpit development analyzer image. Check the Docker build output above and rerun npm run start:server.');
    }
    image = await inspectImage(tag, command);
    if (!current(image) || await sourceFingerprint(directory) !== fingerprint) {
      throw new Error('The analyzer image or build inputs changed during setup. Rerun npm run start:server.');
    }
  }
  return image.Id;
}

async function main() {
  if (process.argv.includes('--prepare-native')) {
    console.log(await prepareDevelopmentImage());
    return;
  }
  if (process.env.NODE_ENV === 'production') throw new Error('Use npm run start:server:production.');
  await require('./index').startBackend();
}

if (require.main === module) main().catch(error => {
  console.error(`Cockpit startup failed. ${error.message}`);
  process.exitCode = 1;
});

module.exports = { prepareDevelopmentImage };
