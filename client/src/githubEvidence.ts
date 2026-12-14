import type { SourceRange } from './types';

export function githubRevision(url: unknown, commit: unknown) {
  if (typeof url !== 'string' || typeof commit !== 'string') return;
  const repository = /^https:\/\/github\.com\/([a-z\d_][\w.-]*\/[a-z\d_][\w.-]*)(?![\s\S])/i.exec(url);
  if (!repository || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})(?![\s\S])/.test(commit)) return;
  return { url: `https://github.com/${repository[1]}`, commit };
}

export function githubEvidenceLink(url: unknown, commit: unknown, range: SourceRange) {
  const revision = githubRevision(url, commit);
  const parts = range.file.split('/');
  if (!revision || parts.some(part => !part || part === '.' || part === '..' || part.includes('\\'))) return;
  let file;
  try {
    file = parts.map(encodeURIComponent).join('/');
  } catch {
    return;
  }
  const start = range.startLine + 1;
  const end = Math.max(start, range.endLine + Number(range.endColumn > 0));
  const lines = start === end ? `L${start}` : `L${start}-L${end}`;
  return `${revision.url}/blob/${revision.commit}/${file}#${lines}`;
}
