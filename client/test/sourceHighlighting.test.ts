import assert from 'node:assert/strict';
import { test } from 'node:test';
import { highlightExcerpt, type ExcerptLanguage } from '../src/sourceHighlighting.ts';

const samples: Record<ExcerptLanguage, string> = {
  javascript: 'const module = "demo";\nconsole.log(module);',
  jsx: 'const view = <button disabled>Save</button>;',
  typescript: 'export function greet(name: string): string { return name; }',
  tsx: 'const view: JSX.Element = <button>Save</button>;',
  python: 'def greet(name):\n    return "Hello " + name',
  go: 'package main\nfunc greet() string { return "hello" }',
  java: 'class Demo { String greet() { return "hello"; } }',
  c: '#include <stdio.h>\nint main(void) { return 0; }',
  cpp: '#include <string>\nstd::string greet() { return "hello"; }',
};

for (const [language, source] of Object.entries(samples)) {
  test(`highlights ${language} excerpts and preserves their source text`, async () => {
    const tokens = await highlightExcerpt(source, language as ExcerptLanguage, 'dark');
    assert.equal(tokens.map(line => line.map(token => token.content).join('')).join('\n'), source);
    assert.ok(new Set(tokens.flatMap(line => line.map(token => token.color))).size > 1);
  });
}
