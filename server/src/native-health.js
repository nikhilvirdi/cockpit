const { readNativeResult } = require('@cockpit/core');
const { NativeRuntimeError, validateImage, requireLocalImage } = require('./docker-runtime');
const { runAnalyzerContainer } = require('./native-runner');

const fixtures = [
  ['python', [['smoke.py', 'python']]], ['go', [['smoke.go', 'go']]],
  ['java', [['Smoke.java', 'java']]], ['c', [['smoke.c', 'c'], ['smoke.cpp', 'cpp']]]
];

async function checkNativeReadiness(reference, command, run = runAnalyzerContainer) {
  const image = await requireLocalImage(validateImage(reference), command);
  let output;
  try {
    output = await run(image.Id, ['self-test'], { timeout: 25000, maxOutput: 64 * 1024 });
  } catch (error) {
    if (error.code === 'analyzer_execution_failed') throw new NativeRuntimeError('analyzer_self_test_failed',
      'The image failed the native analyzer self-test. Check that the image was built for this Cockpit version and contains all required tools.');
    throw error;
  }
  let results;
  try {
    results = new TextDecoder('utf-8', { fatal: true }).decode(output).trim().split(/\r?\n/);
  } catch {
    throw new NativeRuntimeError('analyzer_output_invalid', 'The analyzer self-test returned invalid UTF-8.');
  }
  if (results.length !== fixtures.length) throw new NativeRuntimeError('analyzer_output_invalid',
    'The analyzer self-test returned incomplete results. Rebuild or provision an image for this Cockpit version.');
  for (const [index, [language, files]] of fixtures.entries()) {
    const result = readNativeResult(Buffer.from(results[index]), language);
    for (const [file, mode] of files) {
      const isLocation = location => Array.isArray(location) && location.length === 5 && location[0] === file &&
        location.slice(1).every(coordinate => Number.isSafeInteger(coordinate) && coordinate >= 0);
      if (!result.files.some(row => Array.isArray(row) && row[0] === file && row[1] === mode) ||
        !result.calls.some(row => Array.isArray(row) && row[3] === 'call' && row[4] == null &&
          row.slice(0, 3).every(isLocation))) {
        throw new NativeRuntimeError('analyzer_self_test_failed',
          `The ${mode} analyzer did not resolve its built-in test call. Provision a compatible Cockpit image.`);
      }
    }
  }
  return image.Id;
}

function createNativeReadiness(check = checkNativeReadiness) {
  let cached;
  return function readiness(reference) {
    if (cached && (cached.reference === reference || (cached.image !== undefined && cached.image === reference)) &&
        Date.now() < cached.expires) {
      return cached.promise;
    }
    const entry = { reference, expires: Infinity };
    cached = entry;
    entry.promise = Promise.resolve().then(() => check(reference)).then(image => {
      entry.image = image;
      entry.expires = Date.now() + 60000;
      return { status: 'ready', image };
    }, error => {
      entry.expires = Date.now() + 5000;
      return error instanceof NativeRuntimeError ? { status: 'unavailable', code: error.code, message: error.message }
        : { status: 'unavailable', code: 'readiness_failed', message: 'The native analyzer readiness check failed.' };
    });
    return entry.promise;
  };
}

module.exports = { checkNativeReadiness, createNativeReadiness };
