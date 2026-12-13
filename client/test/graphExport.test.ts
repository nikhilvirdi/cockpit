import assert from 'node:assert/strict';
import test from 'node:test';
import cytoscape from 'cytoscape';
import {
  generateExportFilename,
  sanitizeFilename,
  serializeSvg,
} from '../src/graphExport.ts';

test('sanitizeFilename removes illegal characters and normalizes', () => {
  assert.equal(sanitizeFilename('my/repo:name*test?'), 'my-repo-name-test');
  assert.equal(sanitizeFilename('  owner / repo  '), 'owner-repo');
  assert.equal(sanitizeFilename('clean-repo_name.1'), 'clean-repo_name.1');
  assert.equal(sanitizeFilename(''), 'graph');
});

test('generateExportFilename formats sensible, sanitized filenames', () => {
  const svgName = generateExportFilename('my/repo', 'files', {
    format: 'svg',
    theme: 'dark',
    background: 'solid',
    scope: 'entire',
    scale: 1,
  });
  assert.equal(svgName, 'cockpit-my-repo-files-dark.svg');

  const pngFocusedName = generateExportFilename('owner/project', 'functions', {
    format: 'png',
    theme: 'light',
    background: 'transparent',
    scope: 'focused',
    scale: 2,
  });
  assert.equal(pngFocusedName, 'cockpit-owner-project-functions-focused-light-2x.png');
});

test('serializeSvg throws on empty graph', () => {
  const cy = cytoscape({ headless: true });
  assert.throws(() => {
    serializeSvg(cy, { theme: 'dark', background: 'solid', scope: 'entire' });
  }, /no graph elements/i);
});

test('serializeSvg serializes nodes, labels, and vector edges with light and dark themes', () => {
  const cy = cytoscape({
    headless: true,
    elements: [
      { data: { id: 'node:a', label: 'index.ts' }, position: { x: 100, y: 100 } },
      { data: { id: 'node:b', label: 'helper.ts\nsrc/helper.ts:12' }, position: { x: 300, y: 100 } },
      { data: { id: 'edge:e1', source: 'node:a', target: 'node:b' } },
    ],
  });

  // Dark + Solid
  const darkSvg = serializeSvg(cy, { theme: 'dark', background: 'solid', scope: 'entire' });
  assert.ok(darkSvg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"'));
  assert.ok(darkSvg.includes('fill="#0a0a0b"')); // solid dark bg rect
  assert.ok(darkSvg.includes('index.ts'));
  assert.ok(darkSvg.includes('helper.ts'));
  assert.ok(darkSvg.includes('<tspan')); // multiline
  assert.ok(darkSvg.includes('<polygon')); // arrowhead
  assert.ok(darkSvg.endsWith('</svg>'));

  // Light + Transparent
  const lightSvg = serializeSvg(cy, { theme: 'light', background: 'transparent', scope: 'entire' });
  assert.ok(!lightSvg.includes('fill="#ffffff" />')); // no solid background rect
  assert.ok(lightSvg.includes('fill="#1f2328"')); // dark text fill
  assert.ok(lightSvg.includes('stroke="#afb8c1"')); // light node border
});
