import { createHighlighterCore } from 'shiki/core';
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript';
import type { Theme } from './theme';

const grammars = {
  javascript: () => import('shiki/langs/javascript.mjs'),
  jsx: () => import('shiki/langs/jsx.mjs'),
  typescript: () => import('shiki/langs/typescript.mjs'),
  tsx: () => import('shiki/langs/tsx.mjs'),
  python: () => import('shiki/langs/python.mjs'),
  go: () => import('shiki/langs/go.mjs'),
  java: () => import('shiki/langs/java.mjs'),
  c: () => import('shiki/langs/c.mjs'),
  // The production build decodes the compressed C++ registrations asynchronously.
  cpp: async () => (await import('shiki/langs/cpp.mjs')).default,
};

export type ExcerptLanguage = keyof typeof grammars;

let highlighter: ReturnType<typeof createHighlighterCore> | undefined;
const loading = new Map<ExcerptLanguage, Promise<void>>();

export async function highlightExcerpt(code: string, language: ExcerptLanguage, theme: Theme) {
  highlighter ??= createHighlighterCore({
    themes: [import('shiki/themes/github-dark.mjs'), import('shiki/themes/github-light.mjs')],
    langs: [],
    engine: createJavaScriptRegexEngine(),
  });
  const instance = await highlighter;
  let grammar = loading.get(language);
  if (!grammar) {
    grammar = instance.loadLanguage(grammars[language]());
    loading.set(language, grammar);
  }
  await grammar;
  return instance.codeToTokens(code, { lang: language, theme: theme === 'light' ? 'github-light' : 'github-dark' }).tokens;
}
