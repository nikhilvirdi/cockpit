import type { ts } from 'ts-morph';
import type { SourceRange } from './types';

export function sourceRange(file: string, source: ts.SourceFile, start: number, end: number): SourceRange {
  const first = source.getLineAndCharacterOfPosition(start);
  const last = source.getLineAndCharacterOfPosition(end);
  return { file, startLine: first.line, startColumn: first.character, endLine: last.line, endColumn: last.character };
}
