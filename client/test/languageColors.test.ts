import assert from 'node:assert/strict';
import test from 'node:test';
import cytoscape from 'cytoscape';
import {
  FALLBACK_EDGE_COLOR,
  getEdgeColor,
  LANGUAGE_PALETTE,
  resolveEdgeLanguage,
  resolveLanguageFromExtension,
  resolveNodeLanguage,
  type SupportedLanguage,
} from '../src/languageColors.ts';
import { getGraphStyles } from '../src/theme.ts';
import { serializeSvg } from '../src/graphExport.ts';
import type { ViewEdge, ViewNode } from '../src/graphView.ts';

test('LANGUAGE_PALETTE has correct colors for all seven languages', () => {
  assert.equal(LANGUAGE_PALETTE.javascript, '#F7DF1E');
  assert.equal(LANGUAGE_PALETTE.typescript, '#3178C6');
  assert.equal(LANGUAGE_PALETTE.python, '#3776AB');
  assert.equal(LANGUAGE_PALETTE.go, '#00ADD8');
  assert.equal(LANGUAGE_PALETTE.java, '#F89820');
  assert.equal(LANGUAGE_PALETTE.c, '#7791C2');
  assert.equal(LANGUAGE_PALETTE.cpp, '#9B7AD6');

  // Verify getEdgeColor returns the exact palette color
  const languages: SupportedLanguage[] = ['javascript', 'typescript', 'python', 'go', 'java', 'c', 'cpp'];
  for (const lang of languages) {
    assert.equal(getEdgeColor(lang, 'dark'), LANGUAGE_PALETTE[lang]);
  }
});

test('normal light-theme language edges remain visible on the canvas and export backgrounds', () => {
  function luminance(hex: string) {
    const channels = hex.slice(1).match(/../g)!.map(value => parseInt(value, 16) / 255);
    const [r, g, b] = channels.map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  const light = getGraphStyles('light');
  assert.equal(light.find(row => row.selector === 'edge')?.style?.opacity, 1);
  const languages = [...Object.keys(LANGUAGE_PALETTE), 'unknown'] as (SupportedLanguage | 'unknown')[];
  for (const language of languages) {
    const color = getEdgeColor(language, 'light');
    for (const background of ['#f8fafc', '#ffffff']) {
      const ratio = (luminance(background) + 0.05) / (luminance(color) + 0.05);
      assert.ok(ratio >= 3, `${language} contrast on ${background} is ${ratio.toFixed(2)}`);
    }
    if (language === 'unknown') continue;
    const style = light.find(row => row.selector === `edge.lang-${language}`)?.style;
    assert.equal(style?.['line-color'], color);
    assert.equal(style?.['target-arrow-color'], color);
  }
});

test('Fallback colors match specification for dark and light themes', () => {
  assert.equal(FALLBACK_EDGE_COLOR.dark, '#94A3B8');
  assert.equal(FALLBACK_EDGE_COLOR.light, '#64748B');

  // getEdgeColor with unknown or undefined language
  assert.equal(getEdgeColor('unknown', 'dark'), '#94A3B8');
  assert.equal(getEdgeColor('unknown', 'light'), '#64748B');
  assert.equal(getEdgeColor(undefined, 'dark'), '#94A3B8');
  assert.equal(getEdgeColor(undefined, 'light'), '#64748B');
  assert.equal(getEdgeColor(null, 'dark'), '#94A3B8');
  assert.equal(getEdgeColor(null, 'light'), '#64748B');
});

test('resolveLanguageFromExtension maps extensions correctly including JSX/TSX and C/C++', () => {
  // JavaScript variants
  assert.equal(resolveLanguageFromExtension('file.js'), 'javascript');
  assert.equal(resolveLanguageFromExtension('component.jsx'), 'javascript');
  assert.equal(resolveLanguageFromExtension('module.mjs'), 'javascript');
  assert.equal(resolveLanguageFromExtension('bundle.cjs'), 'javascript');

  // TypeScript variants
  assert.equal(resolveLanguageFromExtension('file.ts'), 'typescript');
  assert.equal(resolveLanguageFromExtension('component.tsx'), 'typescript');
  assert.equal(resolveLanguageFromExtension('module.mts'), 'typescript');
  assert.equal(resolveLanguageFromExtension('bundle.cts'), 'typescript');

  // Exclude declaration files
  assert.equal(resolveLanguageFromExtension('types.d.ts'), undefined);
  assert.equal(resolveLanguageFromExtension('types.d.mts'), undefined);
  assert.equal(resolveLanguageFromExtension('types.d.cts'), undefined);

  // Python variants
  assert.equal(resolveLanguageFromExtension('script.py'), 'python');
  assert.equal(resolveLanguageFromExtension('gui.pyw'), 'python');
  assert.equal(resolveLanguageFromExtension('stub.pyi'), 'python');

  // Go
  assert.equal(resolveLanguageFromExtension('main.go'), 'go');

  // Java
  assert.equal(resolveLanguageFromExtension('Application.java'), 'java');

  // C
  assert.equal(resolveLanguageFromExtension('driver.c'), 'c');

  // C++ variants
  assert.equal(resolveLanguageFromExtension('main.cpp'), 'cpp');
  assert.equal(resolveLanguageFromExtension('engine.cc'), 'cpp');
  assert.equal(resolveLanguageFromExtension('lib.cxx'), 'cpp');
  assert.equal(resolveLanguageFromExtension('legacy.c++'), 'cpp');
  assert.equal(resolveLanguageFromExtension('source.cp'), 'cpp');
  assert.equal(resolveLanguageFromExtension('header.hpp'), 'cpp');
  assert.equal(resolveLanguageFromExtension('header.hh'), 'cpp');
  assert.equal(resolveLanguageFromExtension('header.hxx'), 'cpp');

  // .h is intentionally undefined at extension level to prevent blindly assuming C
  assert.equal(resolveLanguageFromExtension('header.h'), undefined);

  // Unknown / unsupported extensions
  assert.equal(resolveLanguageFromExtension('README.md'), undefined);
  assert.equal(resolveLanguageFromExtension('Cargo.toml'), undefined);
  assert.equal(resolveLanguageFromExtension('style.css'), undefined);
  assert.equal(resolveLanguageFromExtension('Makefile'), undefined);
});

test('resolveNodeLanguage prioritizes normalized metadata over file extension', () => {
  const nodeWithMetadata: ViewNode = {
    id: 'wrapper.ts',
    label: 'wrapper.ts',
    detail: 'wrapper.ts',
    file: 'wrapper.ts',
    language: 'python', // e.g. Python code despite .ts name
  };
  assert.equal(resolveNodeLanguage(nodeWithMetadata), 'python');

  const nodeWithoutMetadata: ViewNode = {
    id: 'server.ts',
    label: 'server.ts',
    detail: 'server.ts',
    file: 'server.ts',
  };
  assert.equal(resolveNodeLanguage(nodeWithoutMetadata), 'typescript');
});

test('Ambiguous C/C++ header handling uses metadata and graph context rather than assuming C', () => {
  // Case A: Normalized metadata specifies C++
  const cppHeaderNode: ViewNode = {
    id: 'include/vector_math.h',
    label: 'vector_math.h',
    detail: 'include/vector_math.h',
    file: 'include/vector_math.h',
    language: 'cpp',
  };
  assert.equal(resolveNodeLanguage(cppHeaderNode), 'cpp');

  // Case B: Normalized metadata specifies C
  const cHeaderNode: ViewNode = {
    id: 'include/posix_compat.h',
    label: 'posix_compat.h',
    detail: 'include/posix_compat.h',
    file: 'include/posix_compat.h',
    language: 'c',
  };
  assert.equal(resolveNodeLanguage(cHeaderNode), 'c');

  // Case C: No metadata, but connected to C++ file via edges
  const ambigHeader: ViewNode = {
    id: 'include/shared.h',
    label: 'shared.h',
    detail: 'include/shared.h',
    file: 'include/shared.h',
  };
  const cppCaller: ViewNode = {
    id: 'src/main.cpp',
    label: 'main.cpp',
    detail: 'src/main.cpp',
    file: 'src/main.cpp',
  };
  const nodeMap = new Map<string, ViewNode>([
    [ambigHeader.id, ambigHeader],
    [cppCaller.id, cppCaller],
  ]);
  const edges: ViewEdge[] = [
    { id: 'e1', source: 'src/main.cpp', target: 'include/shared.h' },
  ];
  assert.equal(resolveNodeLanguage(ambigHeader, nodeMap, edges), 'cpp');

  // Case D: No metadata, but connected to C file via edges
  const cCaller: ViewNode = {
    id: 'src/legacy.c',
    label: 'legacy.c',
    detail: 'src/legacy.c',
    file: 'src/legacy.c',
  };
  const cNodeMap = new Map<string, ViewNode>([
    [ambigHeader.id, ambigHeader],
    [cCaller.id, cCaller],
  ]);
  const cEdges: ViewEdge[] = [
    { id: 'e2', source: 'src/legacy.c', target: 'include/shared.h' },
  ];
  assert.equal(resolveNodeLanguage(ambigHeader, cNodeMap, cEdges), 'c');

  // Case E: No metadata, no connected edges, project contains only C++ files
  const cppOnlyMap = new Map<string, ViewNode>([
    [ambigHeader.id, ambigHeader],
    ['src/a.cpp', { id: 'src/a.cpp', label: 'a.cpp', detail: 'src/a.cpp', file: 'src/a.cpp' }],
    ['src/b.cpp', { id: 'src/b.cpp', label: 'b.cpp', detail: 'src/b.cpp', file: 'src/b.cpp' }],
  ]);
  assert.equal(resolveNodeLanguage(ambigHeader, cppOnlyMap, []), 'cpp');

  // Case F: Truly ambiguous header with no C/C++ metadata or context -> falls back to unknown (slate gray), NOT C
  const isolatedHeader: ViewNode = {
    id: 'header.h',
    label: 'header.h',
    detail: 'header.h',
    file: 'header.h',
  };
  assert.equal(resolveNodeLanguage(isolatedHeader), 'unknown');
  assert.equal(getEdgeColor(resolveNodeLanguage(isolatedHeader), 'dark'), '#94A3B8');
  assert.equal(getEdgeColor(resolveNodeLanguage(isolatedHeader), 'light'), '#64748B');
});

test('Cross-language edges strictly use the SOURCE node language, not destination', () => {
  const pyNode: ViewNode = {
    id: 'app/main.py',
    label: 'main.py',
    detail: 'app/main.py',
    file: 'app/main.py',
  };
  const cNode: ViewNode = {
    id: 'native/leaf.c',
    label: 'leaf.c',
    detail: 'native/leaf.c',
    file: 'native/leaf.c',
  };
  const tsNode: ViewNode = {
    id: 'client/index.ts',
    label: 'index.ts',
    detail: 'client/index.ts',
    file: 'client/index.ts',
  };
  const cppNode: ViewNode = {
    id: 'server/engine.cpp',
    label: 'engine.cpp',
    detail: 'server/engine.cpp',
    file: 'server/engine.cpp',
  };

  const nodeMap = new Map<string, ViewNode>([
    [pyNode.id, pyNode],
    [cNode.id, cNode],
    [tsNode.id, tsNode],
    [cppNode.id, cppNode],
  ]);

  // Edge 1: Python imports C native module -> color must be Python Blue (#3776AB)
  const pyToCEdge: ViewEdge = { id: 'e1', source: 'app/main.py', target: 'native/leaf.c' };
  const lang1 = resolveEdgeLanguage(pyToCEdge, nodeMap);
  assert.equal(lang1, 'python');
  assert.equal(getEdgeColor(lang1, 'dark'), '#3776AB');

  // Edge 2: TypeScript calls C++ addon -> color must be TypeScript Blue (#3178C6)
  const tsToCppEdge: ViewEdge = { id: 'e2', source: 'client/index.ts', target: 'server/engine.cpp' };
  const lang2 = resolveEdgeLanguage(tsToCppEdge, nodeMap);
  assert.equal(lang2, 'typescript');
  assert.equal(getEdgeColor(lang2, 'dark'), '#3178C6');

  // Edge 3: C calls Python embedded script -> color must be C Slate Blue (#7791C2)
  const cToPyEdge: ViewEdge = { id: 'e3', source: 'native/leaf.c', target: 'app/main.py' };
  const lang3 = resolveEdgeLanguage(cToPyEdge, nodeMap);
  assert.equal(lang3, 'c');
  assert.equal(getEdgeColor(lang3, 'dark'), '#7791C2');
});

test('Function-call edges resolve language from the calling function source file', () => {
  const callerFn: ViewNode = {
    id: 'pkg/runner.py:execute:12:4',
    label: 'execute()',
    detail: 'pkg/runner.py:12',
    file: 'pkg/runner.py',
    callable: {
      id: 'pkg/runner.py:execute:12:4',
      name: 'execute',
      qualifiedName: 'execute',
      kind: 'function',
      language: 'python',
      file: 'pkg/runner.py',
    },
  };
  const calleeFn: ViewNode = {
    id: 'pkg/util.py:calc:3:0',
    label: 'calc()',
    detail: 'pkg/util.py:3',
    file: 'pkg/util.py',
    callable: {
      id: 'pkg/util.py:calc:3:0',
      name: 'calc',
      qualifiedName: 'calc',
      kind: 'function',
      language: 'python',
      file: 'pkg/util.py',
    },
  };

  const nodeMap = new Map<string, ViewNode>([
    [callerFn.id, callerFn],
    [calleeFn.id, calleeFn],
  ]);

  const callEdge: ViewEdge = {
    id: 'c1',
    source: 'pkg/runner.py:execute:12:4',
    target: 'pkg/util.py:calc:3:0',
  };

  const lang = resolveEdgeLanguage(callEdge, nodeMap);
  assert.equal(lang, 'python');
  assert.equal(getEdgeColor(lang, 'dark'), '#3776AB');
});

test('Cytoscape stylesheet getGraphStyles sets correct edge styling, opacity, and matching arrowheads', () => {
  const darkStyles = getGraphStyles('dark');
  const lightStyles = getGraphStyles('light');

  // Helper to find a selector
  const findStyle = (styles: typeof darkStyles, selector: string) => {
    return styles.find(item => item.selector === selector)?.style;
  };

  // Base edge: 55-65% opacity
  const darkEdge = findStyle(darkStyles, 'edge');
  assert.ok(darkEdge);
  assert.equal(darkEdge['opacity'], 0.62);
  assert.equal(darkEdge['target-arrow-shape'], 'triangle');
  assert.equal(darkEdge['line-color'], '#94A3B8');
  assert.equal(darkEdge['target-arrow-color'], '#94A3B8');

  const lightEdge = findStyle(lightStyles, 'edge');
  assert.ok(lightEdge);
  assert.equal(lightEdge['opacity'], 1);
  assert.equal(lightEdge['line-color'], '#64748B');
  assert.equal(lightEdge['target-arrow-color'], '#64748B');

  // Verify all language classes have matching line-color and target-arrow-color
  const languages: SupportedLanguage[] = ['javascript', 'typescript', 'python', 'go', 'java', 'c', 'cpp'];
  for (const lang of languages) {
    const langStyle = findStyle(darkStyles, `edge.lang-${lang}`);
    assert.ok(langStyle, `edge.lang-${lang} missing`);
    assert.equal(langStyle['line-color'], LANGUAGE_PALETTE[lang]);
    assert.equal(langStyle['target-arrow-color'], LANGUAGE_PALETTE[lang]);
  }

  // Active / Selected edge: 100% opacity, increased width
  const activeEdge = findStyle(darkStyles, 'edge.active');
  assert.ok(activeEdge);
  assert.equal(activeEdge['opacity'], 1);
  assert.equal(activeEdge['width'], 2.8);

  // Hover edge: 100% opacity
  const hoverEdge = findStyle(darkStyles, 'edge.hover');
  assert.ok(hoverEdge);
  assert.equal(hoverEdge['opacity'], 1);

  // Focused edges (incoming and outgoing): 100% opacity, width 2.2, NO color override
  const focusedEdges = findStyle(darkStyles, 'edge.dependency, edge.dependent');
  assert.ok(focusedEdges);
  assert.equal(focusedEdges['opacity'], 1);
  assert.equal(focusedEdges['width'], 2.2);
  // Must NOT override line-color or target-arrow-color so language colors remain
  assert.equal(focusedEdges['line-color'], undefined);
  assert.equal(focusedEdges['target-arrow-color'], undefined);

  // Cycle edges: red dashed, 100% opacity
  const cycleEdge = findStyle(darkStyles, 'edge.cycle');
  assert.ok(cycleEdge);
  assert.equal(cycleEdge['line-color'], '#f85149');
  assert.equal(cycleEdge['target-arrow-color'], '#f85149');
  assert.equal(cycleEdge['line-style'], 'dashed');
  assert.equal(cycleEdge['opacity'], 1);
});

test('serializeSvg exports language colors with matching line and arrowhead colors', () => {
  const cy = cytoscape({
    headless: true,
    elements: [
      { data: { id: 'node:py', label: 'main.py' }, position: { x: 50, y: 50 } },
      { data: { id: 'node:c', label: 'native.c' }, position: { x: 250, y: 50 } },
      {
        data: {
          id: 'edge:e1',
          source: 'node:py',
          target: 'node:c',
          language: 'python',
        },
        classes: 'lang-python',
      },
      { data: { id: 'node:go', label: 'server.go' }, position: { x: 50, y: 150 } },
      { data: { id: 'node:ts', label: 'types.ts' }, position: { x: 250, y: 150 } },
      {
        data: {
          id: 'edge:e2',
          source: 'node:go',
          target: 'node:ts',
          language: 'go',
        },
        classes: 'lang-go',
      },
    ],
  });

  const svg = serializeSvg(cy, { theme: 'dark', background: 'solid', scope: 'entire' });

  // Python edge: line stroke and polygon arrowhead must be #3776AB
  assert.ok(svg.includes('stroke="#3776AB"'));
  assert.ok(svg.includes('fill="#3776AB"'));

  // Go edge: line stroke and polygon arrowhead must be #00ADD8
  assert.ok(svg.includes('stroke="#00ADD8"'));
  assert.ok(svg.includes('fill="#00ADD8"'));

  // Normal opacity is ~0.62 in SVG output
  assert.ok(svg.includes('stroke-opacity="0.62"'));
  assert.ok(svg.includes('fill-opacity="0.62"'));
});
