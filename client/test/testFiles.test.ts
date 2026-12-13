import assert from 'node:assert/strict';
import test from 'node:test';
import { isTestPath } from '../src/testFiles.ts';

test('isTestPath identifies test directories across languages', () => {
  assert.equal(isTestPath('test/helper.ts'), true);
  assert.equal(isTestPath('tests/unit/runner.py'), true);
  assert.equal(isTestPath('src/__tests__/app.test.tsx'), true);
  assert.equal(isTestPath('pkg/specs/service_spec.rb'), true);
  assert.equal(isTestPath('core/test/fixtures/sample-project/src/index.ts'), true);
});

test('isTestPath identifies language-specific test naming conventions', () => {
  // JS / TS
  assert.equal(isTestPath('src/components/Button.test.tsx'), true);
  assert.equal(isTestPath('src/utils.spec.js'), true);
  assert.equal(isTestPath('src/test-run.ts'), true);

  // Python
  assert.equal(isTestPath('app/test_models.py'), true);
  assert.equal(isTestPath('app/models_test.py'), true);
  assert.equal(isTestPath('app/tests.py'), true);

  // Go
  assert.equal(isTestPath('pkg/server/handler_test.go'), true);

  // Java
  assert.equal(isTestPath('src/main/UserTest.java'), true);
  assert.equal(isTestPath('src/main/OrderTests.java'), true);
  assert.equal(isTestPath('src/main/PaymentTestCase.java'), true);
  assert.equal(isTestPath('src/main/TestRunner.java'), true);

  // C / C++
  assert.equal(isTestPath('src/test_engine.cpp'), true);
  assert.equal(isTestPath('src/engine_test.cc'), true);
  assert.equal(isTestPath('src/MatrixTest.cpp'), true);
});

test('isTestPath does not falsely identify normal source files', () => {
  assert.equal(isTestPath('src/attest.ts'), false);
  assert.equal(isTestPath('src/contest.py'), false);
  assert.equal(isTestPath('src/latest.go'), false);
  assert.equal(isTestPath('src/testimony.java'), false);
  assert.equal(isTestPath('src/context.cpp'), false);
  assert.equal(isTestPath('src/testingUtils.ts'), false);
  assert.equal(isTestPath('src/components/FileInspector.tsx'), false);
  assert.equal(isTestPath('src/index.ts'), false);
});
