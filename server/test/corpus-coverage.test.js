const assert = require('node:assert/strict');
const { test } = require('node:test');
const { assertCoverage } = require('../scripts/check-corpus');

const go = { language: 'go', filesDiscovered: 5, filesExcluded: 1, filesVerified: 3, filesSkipped: 1, edgeCount: 3, skippedGroups: [] };
const expected = { go: { eligible: 4, minimumVerified: 3 } };

test('the corpus rejects silent verification and edge loss by language', () => {
  assert.doesNotThrow(() => assertCoverage([go], expected));
  assert.throws(() => assertCoverage([{ ...go, filesVerified: 0, filesSkipped: 4 }], expected), /verified 0\/4/);
  assert.throws(() => assertCoverage([{ ...go, edgeCount: 0 }], expected), /zero dependency and call edges/);
  assert.throws(() => assertCoverage([], expected), /Coverage languages changed/);
});

test('known coverage gaps still require edges and a skip reason for eligible files', () => {
  const c = { language: 'c', filesDiscovered: 1, filesExcluded: 0, filesVerified: 0, filesSkipped: 1, edgeCount: 1,
    skippedGroups: [{ reason: 'no-compile-db' }] };
  const coverage = { c: { eligible: 1, minimumVerified: 0, unverifiedReason: 'no-compile-db' } };
  assert.doesNotThrow(() => assertCoverage([c], coverage));
  assert.throws(() => assertCoverage([{ ...c, skippedGroups: [] }], coverage), /expected skip reason/);
  assert.throws(() => assertCoverage([{ ...c, edgeCount: 0 }], coverage), /zero dependency and call edges/);
  const excluded = { ...c, filesExcluded: 1, filesSkipped: 0, edgeCount: 0, skippedGroups: [{ reason: 'excluded' }] };
  assert.doesNotThrow(() => assertCoverage([excluded], { c: { eligible: 0, minimumVerified: 0 } }));
});
