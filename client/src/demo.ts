export const demo = import.meta.env.MODE === 'demo';

function quickStartLink(raw: unknown) {
  const url = typeof raw === 'string' && URL.canParse(raw) ? new URL(raw) : undefined;
  if (url?.protocol === 'https:' && !url.username && !url.password) return url.href;
  return './README.md#quick-start-for-javascript-and-typescript';
}

export const quickStart = demo ? quickStartLink(import.meta.env.VITE_QUICK_START_URL) : undefined;
