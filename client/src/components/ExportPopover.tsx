import { useEffect, useRef, useState } from 'react';
import type { Core } from 'cytoscape';
import { downloadBlob, exportGraph, sanitizeFilename, type ExportOptions } from '../graphExport.ts';
import type { GraphIndex } from '../graphView';
import { serializeSnapshot, type SnapshotCredits, type SnapshotView } from '../snapshot';
import type { Theme } from '../theme.ts';
import type { GraphData } from '../types';

interface Props {
  cy: Core | null;
  graph: GraphIndex;
  appTheme: Theme;
  sourceName: string;
  view: 'files' | 'functions';
  result: GraphData;
  credits?: SnapshotCredits;
  viewState: SnapshotView;
  onClose: () => void;
}

export default function ExportPopover({ cy, graph, appTheme, sourceName, view, result, credits, viewState, onClose }: Props) {
  const [format, setFormat] = useState<'svg' | 'png' | 'snapshot'>('svg');
  const [theme, setTheme] = useState<Theme>(appTheme);
  const [background, setBackground] = useState<'solid' | 'transparent'>('solid');
  const [scope, setScope] = useState<'entire' | 'focused'>('entire');
  const [scale, setScale] = useState<1 | 2 | 4>(2);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const popoverRef = useRef<HTMLDivElement>(null);
  const exportController = useRef<AbortController | null>(null);

  useEffect(() => () => exportController.current?.abort(), []);

  useEffect(() => {
    function onPointerDown(event: MouseEvent) {
      if (popoverRef.current && !popoverRef.current.contains(event.target as Node)) {
        onClose();
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    }
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  async function handleDownload() {
    if (busy || format !== 'snapshot' && (!graph.nodes.length || scope === 'focused' && !cy)) return;
    const controller = new AbortController();
    exportController.current = controller;
    setBusy(true);
    setError('');
    try {
      if (format === 'snapshot') {
        const commit = result.source?.kind === 'github' ? '-' + result.source.commit.slice(0, 8) : '';
        const text = serializeSnapshot(result, sourceName, viewState, undefined, credits);
        downloadBlob(new Blob([text], { type: 'application/json;charset=utf-8' }), `${sanitizeFilename(sourceName)}${commit}.cockpit.json`);
        onClose();
        return;
      }
      const options: ExportOptions = { format, theme, background, scope, scale };
      const allOnCanvas = cy && cy.nodes().length === graph.nodes.length && cy.edges().length === graph.edges.length
        && cy.nodes().every(node => graph.byId.has(node.data('canonicalId')))
        && cy.edges().every(edge => graph.byEdge.has(edge.data('canonicalId')));
      if (cy && (scope === 'focused' || allOnCanvas)) {
        await exportGraph(cy, appTheme, sourceName, view, options, controller.signal);
      } else {
        const { exportEntireGraph } = await import('../graphExportCanvas');
        controller.signal.throwIfAborted();
        await exportEntireGraph(graph, sourceName, view, options, controller.signal);
      }
      onClose();
    } catch {
      if (!controller.signal.aborted) {
        setError(format === 'png' ? 'PNG export failed. Try a lower resolution or SVG export.'
          : 'The graph could not be exported.');
      }
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return (
    <div className="export-popover-overlay" role="dialog" aria-modal="true" aria-label="Export graph">
      <div ref={popoverRef} className="export-popover">
        <header className="export-header">
          <h3>Export graph</h3>
          <button type="button" className="quiet-button export-close" onClick={onClose} aria-label="Close export dialog">×</button>
        </header>

        {error && <div className="export-error" role="alert">{error}</div>}

        <div className="export-body">
          <div className="export-field">
            <span className="field-label">Format</span>
            <div className="segmented">
              <button type="button" aria-pressed={format === 'svg'} onClick={() => setFormat('svg')}>SVG</button>
              <button type="button" aria-pressed={format === 'png'} onClick={() => setFormat('png')}>PNG</button>
              <button type="button" aria-pressed={format === 'snapshot'} onClick={() => setFormat('snapshot')}>Snapshot JSON</button>
            </div>
          </div>

          {format !== 'snapshot' && <>
          <div className="export-field">
            <span className="field-label">Theme</span>
            <div className="segmented">
              <button type="button" aria-pressed={theme === 'dark'} onClick={() => setTheme('dark')}>Dark</button>
              <button type="button" aria-pressed={theme === 'light'} onClick={() => setTheme('light')}>Light</button>
            </div>
          </div>

          <div className="export-field">
            <span className="field-label">Background</span>
            <div className="segmented">
              <button type="button" aria-pressed={background === 'solid'} onClick={() => setBackground('solid')}>Solid</button>
              <button type="button" aria-pressed={background === 'transparent'} onClick={() => setBackground('transparent')}>Transparent</button>
            </div>
          </div>

          <div className="export-field">
            <span className="field-label">Export scope</span>
            <div className="segmented">
              <button type="button" aria-pressed={scope === 'entire'} onClick={() => setScope('entire')}>Entire graph</button>
              <button type="button" aria-pressed={scope === 'focused'} onClick={() => setScope('focused')}>Current focused</button>
            </div>
          </div>

          {format === 'png' && (
            <div className="export-field">
              <span className="field-label">PNG resolution</span>
              <div className="segmented">
                <button type="button" aria-pressed={scale === 1} onClick={() => setScale(1)}>1×</button>
                <button type="button" aria-pressed={scale === 2} onClick={() => setScale(2)}>2×</button>
                <button type="button" aria-pressed={scale === 4} onClick={() => setScale(4)}>4×</button>
              </div>
            </div>
          )}
          </>}

          <button
            type="button"
            className="primary-button export-download-button"
            disabled={busy || format !== 'snapshot' && (!graph.nodes.length || scope === 'focused' && !cy)}
            onClick={handleDownload}
          >
            {busy ? 'Exporting…' : format === 'snapshot' ? 'Download snapshot' : `Download ${format.toUpperCase()}`}
          </button>
        </div>
      </div>
    </div>
  );
}
