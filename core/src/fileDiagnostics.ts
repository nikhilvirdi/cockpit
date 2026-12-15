import type { FileDiagnostic } from './types';

export function fileFailure(diagnostics: FileDiagnostic[], file: string, stage: FileDiagnostic['stage'], message: string) {
  if (diagnostics.length < 100 && !diagnostics.some(item => item.file === file && item.stage === stage)) {
    diagnostics.push({ file, stage, message });
  }
}
