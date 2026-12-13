import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import type { Core } from 'cytoscape';
import { filterFileList, walkDirectoryHandle } from './folderScanner';
import type { FolderHandle, ScannedFolder } from './folderScanner';
import { exclusionReport } from '../../core/src/exclusions';
import type { GraphData, InputMode, Selection, View } from './types';
import { analyze } from './graphData';
import { EDGE_LIMIT, edgeKey, indexGraphs, languageName, location, NODE_LIMIT, projectGraph } from './graphView';
import Sidebar from './components/Sidebar';
import FileInspector from './components/FileInspector';
import ExportPopover from './components/ExportPopover';
import { applyTheme, getStoredTheme, type Theme } from './theme';
import { isTestPath } from './testFiles';
import readme from '../../README.md?raw';
import './App.css';

const GraphCanvas = lazy(() => import('./components/GraphCanvas'));
const emptyGraph: GraphData = { nodes: [], edges: [], analysis: { cycles: [] }, symbolUsage: [] };
const exclusionLabels = {
  directory: 'Filtered directories', unsupported: 'Unsupported files', symlink: 'Symbolic links', unreadable: 'Unreadable paths',
};
const skipLabels = {
  excluded: 'Excluded', 'parse-error': 'Parse or compiler errors',
  'no-compile-db': 'Missing compile commands', unsupported: 'Unsupported or unverified',
};
// The README table is the source of truth for both documented and displayed tiers.
const tierSection = readme.split('<!-- cockpit-language-tiers -->')[1]?.split('<!-- /cockpit-language-tiers -->')[0] ?? '';
const languageTiers = new Map([...tierSection.matchAll(/^\| ([^|]+) \| (Stable|Experimental) \|\s*$/gm)]
  .map(([, language, tier]) => [language, tier]));
const analysisMessage = {
  github: 'Cloning and analyzing repository…',
  folder: 'Analyzing local folder…',
};
const resultLimit = 40;

interface Exploration {
  selection: Selection;
  focus?: string;
  depth: number;
}

interface AnalysisRequest {
  mode: InputMode;
  label: string;
  run: (signal: AbortSignal) => Promise<GraphData>;
}

const overview: Exploration = { selection: null, depth: 1 };

export default function App() {
  const cyRef = useRef<Core | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const [theme, setTheme] = useState<Theme>(getStoredTheme);
  const [inputMode, setInputMode] = useState<InputMode>('github');
  const nextRequestId = useRef(0);
  const activeRequest = useRef<{ id: number; request: AnalysisRequest; controller: AbortController } | undefined>(undefined);
  const pickingFolder = useRef(false);
  const [graph, setGraph] = useState<GraphData | null>(null);
  const [sourceName, setSourceName] = useState('');
  const [loading, setLoading] = useState<InputMode>();
  const [choosingFolder, setChoosingFolder] = useState(false);
  const [interruption, setInterruption] = useState<{ message: string; request: AnalysisRequest; canceled?: boolean }>();
  const [view, setView] = useState<View>('files');
  const [query, setQuery] = useState('');
  const [cycle, setCycle] = useState('');
  const [hideTests, setHideTests] = useState(false);
  const [resetTrigger, setResetTrigger] = useState(0);
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [fileState, setFileState] = useState<Exploration>(overview);
  const [functionState, setFunctionState] = useState<Exploration>(overview);
  const [functionFile, setFunctionFile] = useState<string>();

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => () => { activeRequest.current?.controller.abort(); }, []);

  const indexed = useMemo(() => indexGraphs(graph ?? emptyGraph), [graph]);
  const index = indexed[view];
  const state = view === 'files' ? fileState : functionState;
  const setState = view === 'files' ? setFileState : setFunctionState;
  const functionGraph = graph?.functionGraph;
  const selectedFile = fileState.selection?.kind === 'node' ? fileState.selection.id : undefined;
  const selectedNode = state.selection?.kind === 'node' ? index.byId.get(state.selection.id) : undefined;
  const selectedEdge = state.selection?.kind === 'edge' ? index.byEdge.get(state.selection.id) : undefined;
  const currentCycle = cycle ? graph?.analysis.cycles[Number(cycle)] : undefined;
  const cycleEdges = useMemo(() => {
    if (!currentCycle) return;
    const members = new Set(currentCycle);
    return new Set(indexed.files.edges.filter(edge => members.has(edge.source) && members.has(edge.target)).map(edge => edge.id));
  }, [currentCycle, indexed.files]);
  const scopedFunctions = functionFile ? indexed.functionsByFile.get(functionFile) : undefined;
  const large = index.nodes.length > NODE_LIMIT || index.edges.length > EDGE_LIMIT;

  const visible = useMemo(() => {
    const endpoints = selectedEdge ? [selectedEdge.source, selectedEdge.target] : [];
    if (view === 'files') {
      const roots = currentCycle ?? (large && state.focus ? [state.focus] : undefined);
      const priority = currentCycle ? [] : [...endpoints, ...(state.focus ? [state.focus] : [])];
      return projectGraph(index, roots, state.depth, priority, cycleEdges, selectedEdge?.id);
    }
    const roots = [...new Set([
      ...(state.focus ? [state.focus] : []),
      ...endpoints,
      ...(scopedFunctions ?? []),
    ])];
    return projectGraph(index, roots, state.depth, roots.slice(0, endpoints.length + (state.focus ? 1 : 0)),
      undefined, selectedEdge?.id, !!scopedFunctions);
  }, [view, currentCycle, large, state.focus, state.depth, scopedFunctions, index, selectedEdge, cycleEdges]);

  const filteredVisible = useMemo(() => {
    if (!hideTests) return visible;
    const nodes = visible.nodes.filter(node => !isTestPath(node.file));
    const nodeIds = new Set(nodes.map(n => n.id));
    const edges = visible.edges.filter(edge => nodeIds.has(edge.source) && nodeIds.has(edge.target));
    return {
      ...visible,
      nodes,
      edges,
    };
  }, [visible, hideTests]);

  const results = useMemo(() => {
    const match = query.trim().toLowerCase();
    if (!match) return [];
    const exact = [], partial = [];
    for (const node of index.nodes) {
      if (hideTests && isTestPath(node.file)) continue;
      const label = node.label.toLowerCase();
      if (label === match || node.callable?.name.toLowerCase() === match || node.file.toLowerCase() === match) exact.push(node);
      else if (label.includes(match) || node.detail.toLowerCase().includes(match)) partial.push(node);
      if (exact.length > resultLimit && partial.length > resultLimit) break;
    }
    return [...exact.slice(0, resultLimit + 1), ...partial.slice(0, resultLimit + 1)].slice(0, resultLimit + 1);
  }, [index, query, hideTests]);

  function reset() {
    setState(overview);
    setQuery('');
    if (view === 'files') setCycle('');
  }

  function closeInspector() {
    select(null);
    requestAnimationFrame(() => document.getElementById('node-search-input')?.focus());
  }

  function toggleView(next: View) {
    if (!graph) return;
    if (next === 'functions' && view === 'files' && selectedFile && selectedFile !== functionFile) {
      exploreFunctions(selectedFile);
    } else switchView(next);
  }

  function select(selection: Selection) {
    if (!selection) {
      reset();
      return;
    }
    setState(previous => {
      if (selection.kind === 'node' && index.byId.has(selection.id)) {
        return { ...previous, selection, focus: selection.id };
      }
      if (selection.kind === 'edge' && index.byEdge.has(selection.id)) return { ...previous, selection };
      return previous;
    });
  }

  function focus(id: string) {
    if (view === 'files' && currentCycle && !currentCycle.includes(id)) setCycle('');
    select({ kind: 'node', id });
  }

  function switchView(next: View) {
    if (view === next) return;
    const file = selectedFile;
    if (next === 'functions' && file && !functionFile) setFunctionFile(file);
    setQuery('');
    setView(next);
  }

  function exploreFunctions(file: string, call?: string) {
    setFunctionFile(file);
    setFunctionState(call ? { ...overview, selection: { kind: 'edge', id: call } } : overview);
    setQuery('');
    setView('functions');
  }

  function openFile(file: string) {
    if (!indexed.files.byId.has(file)) return;
    setFileState({ ...overview, focus: file, selection: { kind: 'node', id: file } });
    if (currentCycle && !currentCycle.includes(file)) setCycle('');
    setQuery('');
    setView('files');
  }

  function toggleTheme() {
    setTheme(current => (current === 'dark' ? 'light' : 'dark'));
  }

  function selectTheme(next: Theme) {
    setTheme(next);
  }

  function toggleHideTests() {
    setHideTests(prev => {
      const next = !prev;
      if (next && state.selection?.kind === 'node') {
        const selected = index.byId.get(state.selection.id);
        if (selected && isTestPath(selected.file)) {
          select(null);
        }
      }
      return next;
    });
  }

  function handleResetLayout() {
    setResetTrigger(c => c + 1);
  }

  const selectRef = useRef(select);
  selectRef.current = select;

  function fitGraph() {
    const cy = cyRef.current;
    if (!cy) return;
    cy.fit(undefined, 28);
    if (cy.zoom() > 1.15) {
      cy.zoom({ level: 1.15, renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } });
    }
  }

  // Global keyboard shortcuts
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const isInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (event.key === 'Escape') {
        if (isExportOpen) {
          setIsExportOpen(false);
          return;
        }
        if (state.selection) {
          selectRef.current(null);
          return;
        }
        if (query) {
          setQuery('');
          return;
        }
        if (isInput) {
          target.blur();
        }
        return;
      }

      if (isInput) return;

      if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        const searchInput = document.getElementById('node-search-input');
        searchInput?.focus();
        return;
      }

      if ((event.key === 'f' || event.key === 'F') && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        fitGraph();
        return;
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isExportOpen, query, state.selection]);

  async function runAnalysis(request: AnalysisRequest) {
    if (activeRequest.current || pickingFolder.current) return;
    const id = ++nextRequestId.current;
    const controller = new AbortController();
    activeRequest.current = { id, request, controller };
    setLoading(request.mode);
    setInterruption(undefined);
    try {
      const result = await request.run(controller.signal);
      if (activeRequest.current?.id !== id) return;
      setGraph(result);
      setSourceName(request.label);
      setView('files');
      setFileState(overview);
      setFunctionState(overview);
      setFunctionFile(undefined);
      setQuery('');
      setCycle('');
    } catch (failure) {
      if (activeRequest.current?.id !== id) return;
      const message = failure instanceof Error ? failure.message
        : request.mode === 'github' ? 'The repository could not be analyzed.' : 'The folder could not be analyzed.';
      setInterruption({ request, message });
    } finally {
      if (activeRequest.current?.id === id) {
        activeRequest.current = undefined;
        setLoading(undefined);
      }
    }
  }

  function cancelAnalysis() {
    const active = activeRequest.current;
    if (!active) return;
    activeRequest.current = undefined;
    active.controller.abort();
    setLoading(undefined);
    setInterruption({ message: 'Analysis canceled.', request: active.request, canceled: true });
  }

  function analyzeGithub(url: string) {
    const segments = url.split('/').filter(Boolean);
    const label = segments[segments.length - 1]?.replace(/\.git$/, '') || 'repository';
    return runAnalysis({ mode: 'github', label, run: signal => analyze(fetch('/api/analyze', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ repoUrl: url }), signal,
    })) });
  }

  async function upload(folder: ScannedFolder, name: string, signal: AbortSignal): Promise<GraphData> {
    signal.throwIfAborted();
    if (!folder.files.length) {
      const examples = folder.exclusions.flatMap(group => group.examples).slice(0, 5);
      throw new Error('No supported source or configuration files were found.' + (examples.length ? ` Skipped ${examples.join(', ')}.` : ''));
    }
    const { createZipBundle } = await import('./zipBundle');
    const form = new FormData();
    form.append('bundle', await createZipBundle(folder.files, signal), name + '.zip');
    signal.throwIfAborted();
    const graph = await analyze(fetch('/api/analyze-upload', { method: 'POST', body: form, signal }));
    const exclusions = exclusionReport();
    exclusions.merge(folder.exclusions);
    exclusions.merge(graph.exclusions ?? []);
    return { ...graph, exclusions: exclusions.groups() };
  }

  async function pickFolder() {
    if (activeRequest.current || pickingFolder.current) return;
    const picker = (window as Window & {
      showDirectoryPicker?: (options: { mode: 'read' }) => Promise<FolderHandle>;
    }).showDirectoryPicker;
    if (!picker) return input.current?.click();
    pickingFolder.current = true;
    setChoosingFolder(true);
    let folder: FolderHandle;
    try {
      folder = await picker.call(window, { mode: 'read' });
    } catch (failure) {
      if (!(failure instanceof DOMException && failure.name === 'AbortError')) input.current?.click();
      return;
    } finally {
      pickingFolder.current = false;
      setChoosingFolder(false);
    }
    await runAnalysis({ mode: 'folder', label: folder.name, run: async signal => {
      const files = await walkDirectoryHandle(folder, signal).catch(() => {
        signal.throwIfAborted();
        throw new Error('The selected folder could not be read.');
      });
      return upload(files, folder.name, signal);
    } });
  }

  function folderChanged(event: ChangeEvent<HTMLInputElement>) {
    const files = event.currentTarget.files;
    if (!files?.length || activeRequest.current || pickingFolder.current) return;
    const name = files[0].webkitRelativePath.split('/')[0] || 'Local folder';
    const filtered = filterFileList(files);
    event.currentTarget.value = '';
    void runAnalysis({ mode: 'folder', label: name, run: signal => upload(filtered, name, signal) });
  }

  function changeCycle(value: string) {
    setCycle(value);
    setFileState(overview);
  }

  function setInspection(edge: string) {
    const relationship = index.byEdge.get(edge);
    if (currentCycle && relationship && !cycleEdges?.has(edge) && view === 'files') setCycle('');
    select({ kind: 'edge', id: edge });
  }

  const title = view === 'files' ? 'File dependencies' : 'Function calls';
  const partial = functionGraph?.coverage === 'partial';
  const unavailable = !functionGraph || functionGraph.coverage === 'unavailable';
  const noGraph = view === 'files'
    ? 'No supported source files were found.'
    : unavailable && !index.nodes.length ? 'Function analysis is unavailable for this result.'
    : functionFile && !scopedFunctions?.length ? 'No callables were found in this file. Search to explore another file.'
    : !index.nodes.length ? 'No callable declarations were found.' : 'Search for a function or explore functions from a file.';
  const callsForEdge = view === 'files' && selectedEdge
    ? indexed.callsByFilePair.get(edgeKey(selectedEdge.source, selectedEdge.target)) ?? []
    : [];
  const unresolved = selectedNode && view === 'functions'
    ? indexed.unresolvedByCaller.get(selectedNode.id) ?? [] : [];

  return (
    <div className="app-container">
      <input ref={element => {
        input.current = element;
        element?.setAttribute('webkitdirectory', '');
      }} type="file" multiple hidden
        aria-label="Select a local project folder" onChange={folderChanged} />
      {interruption && <div className={'error-notice' + (interruption.canceled ? ' canceled' : '')} role={interruption.canceled ? 'status' : 'alert'}>
        <span>{interruption.message}</span>
        <div className="analysis-notice-actions">
          <button type="button" className="quiet-button" disabled={choosingFolder} onClick={() => void runAnalysis(interruption.request)}>Retry analysis</button>
          <button type="button" className="quiet-button" onClick={() => setInterruption(undefined)} aria-label="Dismiss analysis message">×</button>
        </div>
      </div>}
      <div className="workspace-container">
        <Sidebar
          theme={theme}
          onToggleTheme={toggleTheme}
          onSelectTheme={selectTheme}
          inputMode={inputMode}
          loading={!!loading || choosingFolder}
          onInputMode={setInputMode}
          onAnalyze={analyzeGithub}
          onFolder={pickFolder}
          view={view}
          onView={toggleView}
          search={query}
          onSearch={setQuery}
          results={results.slice(0, resultLimit)}
          moreResults={results.length > resultLimit}
          onFocus={focus}
          cycles={(graph ?? emptyGraph).analysis.cycles}
          cycle={cycle}
          onCycle={changeCycle}
          onZoomIn={() => changeZoom(1.25)}
          onZoomOut={() => changeZoom(0.8)}
          onFit={fitGraph}
          onResetLayout={handleResetLayout}
          hasGraph={!!graph}
          onOpenExport={() => setIsExportOpen(true)}
          hideTests={hideTests}
          onToggleHideTests={toggleHideTests}
        />
        <main className="graph-workspace" aria-label={title}>
          <h1 className="sr-only">{title}</h1>

          {!!graph?.exclusions?.length && <div className="coverage">
            <details>
              <summary>Excluded from analysis</summary>
              <div className="coverage-body"><ul className="evidence-list">
                {graph.exclusions.map(group => <li key={group.kind}>
                  <strong>{exclusionLabels[group.kind]} ({group.count})</strong>
                  {group.examples.map(path => <code key={path}>{path}</code>)}
                  {group.count > group.examples.length && <small>Showing {group.examples.length} examples</small>}
                </li>)}
              </ul></div>
            </details>
          </div>}
          {!!graph?.languageCoverage?.length && <div className="coverage">
            <details>
              <summary>Language coverage</summary>
              <div className="coverage-body"><ul className="evidence-list">
                {graph.languageCoverage.map(item => <li key={item.language + ':' + item.root}>
                  <strong>{languageName[item.language]} · {item.status}</strong>
                  <small>{languageTiers.get(languageName[item.language])}</small>
                  <code>{item.root} · {item.analyzer}</code>
                  <p>{item.filesAnalyzed} of {item.filesDiscovered} files analyzed</p>
                  {item.skippedGroups.map(group => <div key={group.reason}>
                    <strong>{skipLabels[group.reason]} ({group.count})</strong>
                    {group.examples.length > 0 && <p><code>{group.examples.join(', ')}</code></p>}
                  </div>)}
                  {item.diagnostics.map(message => <p key={message}>{message}</p>)}
                </li>)}
              </ul></div>
            </details>
          </div>}
          {graph && view === 'functions' && (partial || unavailable) && <div className="coverage">
            <details>
              <summary>{unavailable ? 'Function analysis unavailable' : 'Partial function analysis'}</summary>
              {functionGraph ? <Coverage graph={functionGraph} /> : <p>This result contains no callable data.</p>}
            </details>
          </div>}
          {filteredVisible.limited && <p className="graph-message" role="status">
            {filteredVisible.nodes.length < index.nodes.length
              ? 'Showing ' + filteredVisible.nodes.length + ' of ' + index.nodes.length + (view === 'functions' ? ' callables.'
                : graph?.nodes.some(node => node.kind === 'package') ? ' files and packages.' : ' files.')
              : 'Some relationships are outside this view.'}
            {' '}Use search or the inspector to keep exploring.
          </p>}
          {filteredVisible.nodes.length > 0 && !filteredVisible.edges.length && <p className="graph-message">
            {view === 'files' ? 'No dependencies in this view.' : 'No calls in this view.'}
          </p>}
          {graph && <p className="graph-message edge-legend" aria-label="Edge legend">
            <span aria-hidden="true" />Heuristic edge
          </p>}

          <div className="canvas-frame">
            {loading && <AnalysisLoading message={analysisMessage[loading]} hasGraph={!!graph} onCancel={cancelAnalysis} />}
            {graph && <Suspense fallback={<div className="layout-status" role="status">Loading graph…</div>}>
              <GraphCanvas
                cyRef={cyRef}
                nodes={filteredVisible.nodes}
                edges={filteredVisible.edges}
                selection={state.selection}
                theme={theme}
                resetTrigger={resetTrigger}
                onSelect={select}
                viewKey={'result:' + view + (hideTests ? ':notests' : '')}
              />
            </Suspense>}
            {graph && (view === 'functions' || filteredVisible.canExpand) && (
              <div className="view-actions">
                {view === 'functions' && <button type="button" className="quiet-button" onClick={() => switchView('files')}>Back to files</button>}
                {filteredVisible.canExpand && <button type="button" className="quiet-button"
                  onClick={() => setState(previous => ({ ...previous, depth: previous.depth + 1 }))}>Expand neighborhood</button>}
              </div>
            )}
            {graph && !filteredVisible.nodes.length && <div className="graph-empty" role="status">{noGraph}</div>}
          </div>
        </main>
        <FileInspector view={view} index={index} selection={state.selection} unresolved={unresolved}
          dependencyIssues={view === 'files' && selectedNode ? indexed.dependencyIssuesByFile.get(selectedNode.file) ?? [] : []}
          externalImports={view === 'files' && selectedNode ? indexed.externalImportsByFile.get(selectedNode.file) ?? [] : []}
          sourceEvidence={graph ? { source: graph.source, sourceExcerpts: graph.sourceExcerpts, files: indexed.files.byId, theme } : undefined}
          canExplore={!!functionGraph && functionGraph.coverage !== 'unavailable'}
          canOpenFile={file => indexed.files.byId.has(file)} onClose={closeInspector}
          onFocus={focus} onEdge={setInspection} onFunctions={exploreFunctions} onFile={openFile}
          callsForEdge={callsForEdge} functions={indexed.functions}
          moduleCalls={view === 'files' && selectedNode ? indexed.moduleCallsByFile.get(selectedNode.id) ?? [] : []} />
      </div>
      {isExportOpen && (
        <ExportPopover
          cy={cyRef.current}
          graph={index}
          appTheme={theme}
          sourceName={sourceName}
          view={view}
          onClose={() => setIsExportOpen(false)}
        />
      )}
    </div>
  );

  function changeZoom(factor: number) {
    const cy = cyRef.current;
    if (cy) cy.zoom({ level: cy.zoom() * factor, renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } });
  }
}

function AnalysisLoading({ message, hasGraph, onCancel }: { message: string; hasGraph: boolean; onCancel: () => void }) {
  return (
    <div className={'analysis-loading' + (hasGraph ? ' has-result' : '')} role="status">
      <span className="sr-only">{message}</span>
      <span aria-hidden="true">
        {Array.from(message, (letter, index) => (
          <span key={index} style={{ animationDelay: index * 32 + 'ms' }}>{letter}</span>
        ))}
      </span>
      <button type="button" className="quiet-button cancel-analysis" onClick={onCancel}>Cancel analysis</button>
    </div>
  );
}

function Coverage({ graph }: { graph: NonNullable<GraphData['functionGraph']> }) {
  const [limit, setLimit] = useState(20);
  const diagnostics = graph.diagnostics;
  const total = diagnostics.length + graph.unresolved.length;
  return (
    <div className="coverage-body">
      <p>{total
        ? graph.unresolved.length + ' ambiguous or unresolved call sites appear separately from graph edges.'
        : 'The response contains no further coverage details.'}</p>
      <ul className="evidence-list">
        {diagnostics.slice(0, limit).map((item, i) => <li key={'diagnostic-' + i}>
          <strong>{item.code ? 'TS' + item.code : 'Analysis'}</strong>{item.reason}
          {item.at && <code>{location(item.at)}</code>}
        </li>)}
        {graph.unresolved.slice(0, Math.max(0, limit - diagnostics.length)).map((item, i) => <li key={'call-' + i}>
          <strong>{item.status === 'ambiguous' ? 'Ambiguous' : 'Unresolved'}</strong>{item.reason}
          <code>{location(item.at)}</code>
        </li>)}
      </ul>
      {total > limit && <button type="button" className="quiet-button" onClick={() => setLimit(value => value + 20)}>More diagnostics</button>}
    </div>
  );
}
