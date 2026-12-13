import { Fragment, useEffect, useState } from 'react';
import { languageOf } from '../../../core/src/sourceKinds';
import type { Language } from '../types';
import type { Theme } from '../theme';
import type { ExcerptLanguage, highlightExcerpt } from '../sourceHighlighting';

type Highlight = { key: string; tokens: Awaited<ReturnType<typeof highlightExcerpt>> };

function excerptLanguage(file: string, analyzedLanguage?: Language): ExcerptLanguage | undefined {
  const extension = file.slice(file.lastIndexOf('.') + 1).toLowerCase();
  if (extension === 'jsx' || extension === 'tsx') return extension;
  return analyzedLanguage ?? languageOf(file);
}

interface Props {
  code: string;
  file: string;
  analyzedLanguage?: Language;
  theme: Theme;
}

export default function SourceExcerpt({ code, file, analyzedLanguage, theme }: Props) {
  const language = excerptLanguage(file, analyzedLanguage);
  const key = JSON.stringify([language, theme, code]);
  const [highlight, setHighlight] = useState<Highlight>();

  useEffect(() => {
    if (!language) return;
    let current = true;
    void import('../sourceHighlighting').then(({ highlightExcerpt }) => highlightExcerpt(code, language, theme)).then(tokens => {
      if (current) setHighlight({ key, tokens });
    }).catch(() => {
      // The plain excerpt remains readable when a grammar or bundle is unavailable.
    });
    return () => { current = false; };
  }, [code, key, language, theme]);

  const tokens = highlight?.key === key ? highlight.tokens : undefined;
  return (
    <pre className="source-excerpt" data-highlighted={tokens ? 'true' : undefined}><code>
      {tokens ? tokens.map((line, row) => (
        <Fragment key={row}>
          {row > 0 && '\n'}
          {line.map((token, column) => <span key={column} style={{ color: token.color }}>{token.content}</span>)}
        </Fragment>
      )) : code}
    </code></pre>
  );
}
