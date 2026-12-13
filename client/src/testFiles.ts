/**
 * Determines whether a file path corresponds to a test file based on standard
 * conventions across JavaScript, TypeScript, Python, Go, Java, C, and C++.
 */
export function isTestPath(path: string): boolean {
  if (!path) return false;
  const normalized = path.replace(/\\/g, '/');
  const segments = normalized.split('/');
  const filename = segments[segments.length - 1];

  // Check directory segments
  for (let i = 0; i < segments.length - 1; i++) {
    const seg = segments[i].toLowerCase();
    if (
      seg === 'test' ||
      seg === 'tests' ||
      seg === '__tests__' ||
      seg === 'spec' ||
      seg === 'specs' ||
      seg === 'testing'
    ) {
      return true;
    }
  }

  // JavaScript & TypeScript
  if (/\.(test|spec)\.[a-zA-Z0-9]+$/i.test(filename)) return true;
  if (/^test-.*\.ts$/i.test(filename)) return true;

  // Python
  if (/^(test_.*|.*_test)\.py$/i.test(filename) || filename === 'tests.py') return true;

  // Go
  if (/_test\.go$/i.test(filename)) return true;

  // Java
  if (/(Test|Tests|TestCase)\.java$/i.test(filename) || /^Test[A-Z].*\.java$/.test(filename)) return true;

  // C & C++
  if (/^(test_.*|.*_test)\.(c|cc|cpp|cxx|h|hpp)$/i.test(filename)) return true;
  if (/(Test|Tests)\.(cc|cpp|cxx)$/i.test(filename)) return true;

  return false;
}
