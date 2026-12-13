class IngestionError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function positiveLimit(name, fallback, maximum = Number.MAX_SAFE_INTEGER) {
  const value = process.env[name];
  if (value === undefined || value === '') return fallback;
  const limit = Number(value);
  if (!Number.isSafeInteger(limit) || limit <= 0 || limit > maximum) {
    throw new Error(`${name} must be a positive integer no greater than ${maximum}.`);
  }
  return limit;
}

function ingestionLimits() {
  return {
    maxBytes: positiveLimit('MAX_UPLOAD_SIZE', 50 * 1024 * 1024, Number.MAX_SAFE_INTEGER - 1),
    maxFiles: positiveLimit('MAX_FILE_COUNT', 5000),
    timeoutMs: positiveLimit('GIT_CLONE_TIMEOUT_MS', 60_000, 2 ** 31 - 1)
  };
}

module.exports = { IngestionError, ingestionLimits, positiveLimit };
