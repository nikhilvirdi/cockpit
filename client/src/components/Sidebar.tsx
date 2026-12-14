import { useRef, type ReactNode } from 'react';
import type { InputMode, View } from '../types';
import type { ViewNode } from '../graphView';
import type { Theme } from '../theme';
import SunIcon, { type SunIconHandle } from './icons/SunIcon';
import MoonIcon, { type MoonIconHandle } from './icons/MoonIcon';
import ExampleGallery from './ExampleGallery';
import type { Example } from '../examples';
import { demo, quickStart } from '../demo';

interface Props {
  theme: Theme;
  onToggleTheme: () => void;
  onSelectTheme?: (theme: Theme) => void;
  inputMode: InputMode;
  loading: boolean;
  onInputMode: (mode: InputMode) => void;
  onAnalyze: (url: string) => void;
  onFolder: () => void;
  onImport: () => void;
  onExample: (example: Example) => void;
  view: View;
  onView: (view: View) => void;
  search: string;
  onSearch: (query: string) => void;
  results: ViewNode[];
  moreResults: boolean;
  onFocus: (id: string) => void;
  cycles: string[][];
  cycle: string;
  onCycle: (cycle: string) => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFit: () => void;
  onResetLayout: () => void;
  hasGraph: boolean;
  onOpenExport: () => void;
  hideTests: boolean;
  onToggleHideTests: () => void;
  orientation?: ReactNode;
  onFindPath: () => void;
}

export default function Sidebar({
  theme, onToggleTheme, onSelectTheme, inputMode, loading, onInputMode, onAnalyze, onFolder, onImport, onExample,
  view, onView, search, onSearch, results, moreResults, onFocus,
  cycles, cycle, onCycle, onZoomIn, onZoomOut, onFit, onResetLayout,
  hasGraph, onOpenExport, hideTests, onToggleHideTests, orientation, onFindPath,
}: Props) {
  const sunRef = useRef<SunIconHandle>(null);
  const moonRef = useRef<MoonIconHandle>(null);

  const handleSetTheme = (nextTheme: Theme) => {
    if (onSelectTheme) {
      onSelectTheme(nextTheme);
    } else if (nextTheme !== theme) {
      onToggleTheme();
    }
  };

  return (
    <aside className="explorer-sidebar" aria-label="Repository and graph navigation">
      <div className="sidebar-header">
        <img src={import.meta.env.BASE_URL + 'cockpit.svg'} alt="Cockpit" className="sidebar-logo" />
      </div>

      <div className="source-controls">
        <div className="source-body">
          {demo && <p className="demo-banner" role="note">
            Run Cockpit locally to analyze your own repository.{' '}
            <a href={quickStart} target="_blank" rel="noopener noreferrer">Quick start</a>
          </p>}
          {!demo && <><div className="segmented" aria-label="Source type">
            <button type="button" aria-pressed={inputMode === 'github'} onClick={() => onInputMode('github')}>GitHub</button>
            <button type="button" aria-pressed={inputMode === 'folder'} onClick={() => onInputMode('folder')}>Local folder</button>
            <button type="button" aria-pressed={inputMode === 'examples'} onClick={() => onInputMode('examples')}>Examples</button>
          </div>
          <form hidden={inputMode !== 'github'} onSubmit={event => {
            event.preventDefault();
            const url = new FormData(event.currentTarget).get('repository');
            if (typeof url === 'string' && url.trim()) onAnalyze(url.trim());
          }}>
            <label className="field-label" htmlFor="github-url-input">Repository URL</label>
            <input id="github-url-input" name="repository" placeholder="https://github.com/owner/repo" required disabled={loading} />
            <button className="primary-button" type="submit" disabled={loading}>Analyze repository</button>
          </form>
          {inputMode === 'folder' && (
            <button className="primary-button" type="button" disabled={loading} onClick={onFolder}>Select folder</button>
          )}</>}
          {inputMode === 'examples' && <ExampleGallery loading={loading} onExample={onExample} />}
          <button type="button" className="quiet-button" disabled={loading} onClick={onImport}>Import snapshot</button>
        </div>
      </div>

      <div className="explorer-controls">
        <div className="segmented" aria-label="Dependency level">
          <button type="button" aria-pressed={view === 'overview'} onClick={() => onView('overview')}>Overview</button>
          <button type="button" aria-pressed={view === 'files'} onClick={() => onView('files')}>Files</button>
          <button type="button" aria-pressed={view === 'functions'} onClick={() => onView('functions')}>Functions</button>
        </div>

        {hasGraph && <button type="button" className="quiet-button" onClick={onFindPath}>Find path</button>}
        <div className="search-label-row">
          <label className="field-label" htmlFor="node-search-input">
            {view === 'functions' ? 'Search functions' : 'Search files'}
          </label>
          <span className="shortcut-hint" aria-hidden="true">/</span>
        </div>
        <div className="search-input">
          <input
            id="node-search-input"
            type="search"
            value={search}
            onChange={event => onSearch(event.target.value)}
            placeholder={view === 'functions' ? 'Name, scope or path (/)' : 'Filename or path (/)'}
            title="Search (/ to focus)"
            onKeyDown={event => {
              if (event.key === 'Enter' && results[0]) onFocus(results[0].id);
              if (event.key === 'Escape' && search) {
                event.stopPropagation();
                onSearch('');
              }
            }}
          />
        </div>

        <div className="filter-controls-row">
          <button
            type="button"
            className="quiet-button test-filter-button"
            aria-pressed={hideTests}
            onClick={onToggleHideTests}
            title={hideTests ? 'Show test files' : 'Hide test files'}
          >
            {hideTests ? 'Show test files' : 'Hide test files'}
          </button>
        </div>

        {view !== 'functions' && cycles.length > 0 && (
          <div className="cycle-filter">
            <label className="field-label" htmlFor="cycle-select-filter">Circular dependencies</label>
            <select id="cycle-select-filter" value={cycle} onChange={event => onCycle(event.target.value)}>
              <option value="">All files</option>
              {cycles.map((ids, i) => <option key={i} value={i}>{ids.length} {ids.length === 1 ? 'file' : 'files'} · {ids[0]}</option>)}
            </select>
          </div>
        )}

        <div className="sidebar-canvas-tools" aria-label="Graph controls">
          <button type="button" className="quiet-button" aria-label="Zoom in" title="Zoom in" onClick={onZoomIn}>+</button>
          <button type="button" className="quiet-button" aria-label="Zoom out" title="Zoom out" onClick={onZoomOut}>−</button>
          <button type="button" className="quiet-button" title="Fit visible graph (F)" onClick={onFit}>Fit</button>
          <button type="button" className="quiet-button" title="Reset layout" onClick={onResetLayout}>Reset</button>
        </div>

        <div className="sidebar-export-row">
          <button
            type="button"
            className="quiet-button export-button"
            disabled={!hasGraph || loading}
            onClick={onOpenExport}
            title="Export graph as SVG or PNG"
          >
            Export…
          </button>
        </div>

        <div className="theme-toggle-row">
          <div className="segmented theme-toggle-segmented" aria-label="Theme mode">
            <button
              type="button"
              aria-pressed={theme === 'light'}
              onClick={() => handleSetTheme('light')}
              aria-label="Light mode (Switch to light theme)"
              title="Light mode"
              onMouseEnter={() => sunRef.current?.startAnimation()}
              onMouseLeave={() => sunRef.current?.stopAnimation()}
            >
              <SunIcon ref={sunRef} size={20} />
            </button>
            <button
              type="button"
              aria-pressed={theme === 'dark'}
              onClick={() => handleSetTheme('dark')}
              aria-label="Dark mode (Switch to dark theme)"
              title="Dark mode"
              onMouseEnter={() => moonRef.current?.startAnimation()}
              onMouseLeave={() => moonRef.current?.stopAnimation()}
            >
              <MoonIcon ref={moonRef} size={20} />
            </button>
          </div>
        </div>
      </div>

      {search.trim() && (
        <div className="search-results" aria-label="Search results">
          {results.length ? (
            <ul>
              {results.map(node => (
                <li key={node.id}>
                  <button type="button" onClick={() => onFocus(node.id)}>
                    <strong>{node.label}</strong><small>{node.detail}</small>
                  </button>
                </li>
              ))}
            </ul>
          ) : <p role="status">No matches.</p>}
          {moreResults && <p>Refine your search for more results.</p>}
        </div>
      )}
      {orientation}
    </aside>
  );
}
