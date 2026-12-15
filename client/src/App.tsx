import { lazy, Suspense, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import type { Core } from 'cytoscape';
import { filterFileList, walkDirectoryHandle } from './folderScanner';
import type { FolderHandle, ScannedFolder } from './folderScanner';
import { exclusionReport } from '../../core/src/exclusions';
import { analysisStream, type AnalysisStage } from '../../core/src/analysisProgress';
import { findDependencyPaths } from '../../core/src/dependencyPaths';
import { findDependencyImpact, type ImpactDepth } from '../../core/src/dependencyImpact';
import type { GraphData, InputMode, LanguageCoverage, Selection, View } from './types';
import { analyze, AnalysisError, isCanceled } from './analysisApi';
import { directoryTree, overviewProjection, OVERVIEW_EDGE_LIMIT, OVERVIEW_NODE_LIMIT, projectDirectories, rankOverview,
  repositoryScope, revealDirectoryFile, type DirectoryScope } from './directoryOverview';
import { EDGE_LIMIT, edgeKey, indexGraphs, languageName, location, NODE_LIMIT, projectGraph } from './graphView';
import Sidebar from './components/Sidebar';
import FileInspector from './components/FileInspector';
import ExportPopover from './components/ExportPopover';
import StartHere from './components/StartHere';
import PathFinder, { type PathQuery } from './components/PathFinder';
import ImpactView from './components/ImpactView';
import CopyButton from './components/CopyButton';
import ViewBoundary from './components/ViewBoundary';
import { queryProjection } from './queryProjection';
import { topFanIn } from './orientation';
import { applyTheme, getStoredTheme, type Theme } from './theme';
import { isTestPath } from './testFiles';
import { readSnapshotFile, snapshotName, SnapshotValidationError, type LoadedSnapshot, type SnapshotMetadata } from './snapshot';
import { loadExample, type Example } from './examples';
import { demo } from './demo';
import readme from '../../README.md?raw';
import './App.css';

const GraphCanvas = lazy(() => import('./components/GraphCanvas'));
const emptyGraph: GraphData = { nodes: [], edges: [], analysis: { cycles: [] }, symbolUsage: [] };
const exclusionLabels = {
  directory: 'Filtered directories', unsupported: 'Unsupported files', symlink: 'Symbolic links', unreadable: 'Unreadable paths',
  binary: 'Binary files',
};
const skipLabels = {
  excluded: 'Excluded', 'parse-error': 'Parse or compiler errors',
  'no-compile-db': 'Missing compile commands', unsupported: 'Unsupported or unverified',
  'unresolved-symbols': 'Unresolved symbols', 'analysis-budget': 'Analysis budget reached', 'analyzer-failed': 'Analyzer failed',
};
// The README table is the source of truth for both documented and displayed tiers.
const tierSection = readme.split('<!-- cockpit-language-tiers -->')[1]?.split('<!-- /cockpit-language-tiers -->')[0] ?? '';
const languageTiers = new Map([...tierSection.matchAll(/^\| ([^|]+) \| (Stable|Experimental) \|/gm)]
  .map(([, language, tier]) => [language, tier]));
const analysisMessage = {
  github: 'Cloning and analyzing repository…',
  folder: 'Analyzing local folder…',
  snapshot: 'Loading snapshot…',
};
const stageMessage: Record<AnalysisStage, string> = {
  acquire: 'Acquiring source…', discover: 'Discovering files…', javascript: 'Analyzing JavaScript and TypeScript…',
  python: 'Analyzing Python…', go: 'Analyzing Go…', java: 'Analyzing Java…', c: 'Analyzing C and C++…',
  build: 'Building the graph…', transfer: 'Receiving the graph…',
};
const resultLimit = 40;

interface Exploration {
  selection: Selection;
  focus?: string;
  depth: number;
}

type LoadMode = keyof typeof analysisMessage;

interface AnalysisRequest {
  mode: LoadMode;
  label: string;
  run: (signal: AbortSignal, onStage: (stage: AnalysisStage) => void) => Promise<GraphData | LoadedSnapshot>;
}

const overview: Exploration = { selection: null, depth: 1 };

function calculateQuery<T>(calculate: () => T, message: string): { value?: T; message?: string } {
  try {
    return { value: calculate() };
  } catch (error) {
    console.error('Cockpit graph query failed.', error);
    return { message };
  }
}

export default function App() {
  const cyRef = useRef<Core | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const snapshotInput = useRef<HTMLInputElement>(null);
  const [theme, setTheme] = useState<Theme>(getStoredTheme);
  const [inputMode, setInputMode] = useState<InputMode>(demo ? 'examples' : 'github');
  const nextRequestId = useRef(0);
  const activeRequest = useRef<{ id: number; request: AnalysisRequest; controller: AbortController } | undefined>(undefined);
  const pickingFolder = useRef(false);
  const [graph, setGraph] = useState<GraphData | null>(null);
  const [sourceName, setSourceName] = useState('');
  const [loading, setLoading] = useState<LoadMode>();
  const [stage, setStage] = useState<AnalysisStage>();
  const [snapshot, setSnapshot] = useState<SnapshotMetadata>();
  const [choosingFolder, setChoosingFolder] = useState(false);
  const [interruption, setInterruption] = useState<{ message: string; request: AnalysisRequest; error?: AnalysisError; canceled?: boolean }>();
  const [unexpectedFailure, setUnexpectedFailure] = useState(false);
  const [failedLayout, setFailedLayout] = useState<string>();
  const [view, setView] = useState<View>('overview');
  const [graphVersion, setGraphVersion] = useState(0);
  const [directoryScope, setDirectoryScope] = useState(repositoryScope);
  const [folderAnchor, setFolderAnchor] = useState<string>();
  const [blockedFolder, setBlockedFolder] = useState<{ id: string; nodes: number; edges: number }>();
  const [query, setQuery] = useState('');
  const [cycle, setCycle] = useState('');
  const [hideTests, setHideTests] = useState(false);
  const [resetTrigger, setResetTrigger] = useState(0);
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [fileState, setFileState] = useState<Exploration>(overview);
  const [functionState, setFunctionState] = useState<Exploration>(overview);
  const [functionFile, setFunctionFile] = useState<string>();
  const [pathQuery, setPathQuery] = useState<PathQuery>();
  const [impactQuery, setImpactQuery] = useState<{ target: string; depth: ImpactDepth }>();
  const [queryInspection, setQueryInspection] = useState<Selection>(null);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => () => { activeRequest.current?.controller.abort(); }, []);
  useEffect(() => {
    function report(event: PromiseRejectionEvent) {
      if (isCanceled(event.reason)) return;
      event.preventDefault();
      console.error('Cockpit background operation failed.', event.reason);
      setUnexpectedFailure(true);
    }
    window.addEventListener('unhandledrejection', report);
    return () => window.removeEventListener('unhandledrejection', report);
  }, []);

  const indexed = useMemo(() => indexGraphs(graph ?? emptyGraph), [graph]);
  const fanIn = useMemo(() => topFanIn(indexed.files), [indexed.files]);
  const index = view === 'functions' ? indexed.functions : indexed.files;
  const state = view === 'functions' ? functionState : fileState;
  const setState = view === 'functions' ? setFunctionState : setFileState;
  const queryOpen = !!(pathQuery || impactQuery);
  const inspection = queryOpen ? queryInspection : state.selection;
  const pathResult = useMemo(() => calculateQuery(() => pathQuery?.start && pathQuery.end
    ? findDependencyPaths(index, pathQuery.start, pathQuery.end, pathQuery.heuristic) : undefined,
  'The path could not be calculated. Choose different endpoints or close the query.'),
  [index, pathQuery?.start, pathQuery?.end, pathQuery?.heuristic]);
  const paths = pathResult.value;
  const shownPath = paths?.[pathQuery?.active ?? 0];
  const impactResult = useMemo(() => calculateQuery(() => impactQuery && findDependencyImpact(index, impactQuery.target, impactQuery.depth),
    'Impact could not be calculated. Close the query and choose another target.'), [index, impactQuery]);
  const impact = impactResult.value;
  const projection = useMemo(() => calculateQuery(() => {
    if (shownPath) return queryProjection(index, shownPath.nodes, shownPath.hops, view === 'overview', true);
    if (impact && impactQuery) return queryProjection(index, [impactQuery.target, ...impact.dependents], impact.edges, view === 'overview');
  }, 'The selected relationships could not be displayed.'), [index, shownPath, impact, impactQuery, view]);
  const focusedQuery = projection.value;
  const queryError = pathResult.message ?? impactResult.message ?? projection.message;
  const currentCycle = cycle ? graph?.analysis.cycles[Number(cycle)] : undefined;
  const directories = useMemo(() => directoryTree(indexed.files, hideTests, currentCycle && new Set(currentCycle)),
    [indexed.files, hideTests, currentCycle]);
  const directoryProjection = useMemo(() => view === 'overview' ? overviewProjection(directories, directoryScope) : undefined,
    [view, directories, directoryScope]);
  const scopeLabel = directoryScope.file && directories.ancestors.has(directoryScope.file) ? directoryScope.file
    : directoryScope.folder && directories.folders.get(directoryScope.folder)?.path;
  const functionGraph = graph?.functionGraph;
  const selectedFile = fileState.selection?.kind === 'node' ? fileState.selection.id : undefined;
  const selectedNode = inspection?.kind === 'node' ? index.byId.get(inspection.id) : undefined;
  const selectedEdgeId = inspection?.kind === 'edge' ? inspection.id : undefined;
  const selectedEdge = selectedEdgeId ? ((queryOpen ? undefined : directoryProjection?.edges.find(edge => edge.id === selectedEdgeId))
    ?? index.byEdge.get(selectedEdgeId)) : undefined;
  const aggregate = selectedEdge?.members ? selectedEdge : undefined;
  const cycleEdges = useMemo(() => {
    if (!currentCycle) return;
    const members = new Set(currentCycle);
    return new Set(indexed.files.edges.filter(edge => members.has(edge.source) && members.has(edge.target)).map(edge => edge.id));
  }, [currentCycle, indexed.files]);
  const scopedFunctions = functionFile ? indexed.functionsByFile.get(functionFile) : undefined;
  const large = index.nodes.length > NODE_LIMIT || index.edges.length > EDGE_LIMIT;

  const visible = useMemo(() => {
    if (focusedQuery) return { nodes: focusedQuery.nodes, edges: focusedQuery.edges, limited: false, canExpand: false };
    if (directoryProjection) return directoryProjection.limited
      ? { nodes: [], edges: [], limited: false, canExpand: false }
      : { nodes: directoryProjection.nodes, edges: directoryProjection.edges, limited: false, canExpand: false };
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
  }, [view, currentCycle, large, state.focus, state.depth, scopedFunctions, index, selectedEdge, cycleEdges, directoryProjection, focusedQuery]);

  const filteredVisible = useMemo(() => {
    if (!hideTests || view === 'overview' || focusedQuery) return visible;
    const nodes = visible.nodes.filter(node => !isTestPath(node.file));
    const nodeIds = new Set(nodes.map(n => n.id));
    const edges = visible.edges.filter(edge => nodeIds.has(edge.source) && nodeIds.has(edge.target));
    return {
      ...visible,
      nodes,
      edges,
    };
  }, [visible, hideTests, view, focusedQuery]);

  const results = useMemo(() => {
    const match = query.trim().toLowerCase();
    if (!match) return [];
    const exact = [], partial = [];
    for (const node of index.nodes) {
      if (hideTests && !pathQuery?.picking && isTestPath(node.file)) continue;
      const label = node.label.toLowerCase();
      if (label === match || node.callable?.name.toLowerCase() === match || node.file.toLowerCase() === match) exact.push(node);
      else if (label.includes(match) || node.detail.toLowerCase().includes(match)) partial.push(node);
      if (exact.length > resultLimit && partial.length > resultLimit) break;
    }
    return [...exact.slice(0, resultLimit + 1), ...partial.slice(0, resultLimit + 1)].slice(0, resultLimit + 1);
  }, [index, query, hideTests, pathQuery?.picking]);

  function focusSearch() {
    requestAnimationFrame(() => document.getElementById('node-search-input')?.focus());
  }

  function openPathFinder() {
    setImpactQuery(undefined);
    setPathQuery({ start: selectedNode?.id, picking: selectedNode ? 'end' : 'start', heuristic: true, active: 0 });
    setQueryInspection(null);
    setQuery('');
    focusSearch();
  }

  function openImpact(target: string) {
    setPathQuery(undefined);
    setImpactQuery({ target, depth: 1 });
    setQueryInspection(null);
  }

  function closeQuery() {
    setPathQuery(undefined);
    setImpactQuery(undefined);
    setQueryInspection(null);
  }

  function chooseSearch(id: string) {
    const field = pathQuery?.picking;
    if (!field || !pathQuery) return focus(id);
    const picking = field === 'start' && !pathQuery.end ? 'end' : undefined;
    setPathQuery({ ...pathQuery, [field]: id, picking, active: 0 });
    setQuery('');
    if (picking) focusSearch();
  }

  function reset() {
    setState(overview);
    setQuery('');
    if (view === 'files') setCycle('');
  }

  function closeInspector() {
    select(null);
    if (!queryOpen) focusSearch();
  }

  function toggleView(next: View) {
    if (!graph) return;
    if (next === 'functions' && view !== 'functions' && selectedFile && selectedFile !== functionFile) {
      exploreFunctions(selectedFile);
    } else switchView(next);
  }

  function select(selection: Selection) {
    if (queryOpen) {
      if (!selection || (selection.kind === 'edge' ? index.byEdge.has(selection.id) : index.byId.has(selection.id))) {
        setQueryInspection(selection);
      }
      return;
    }
    if (!selection) {
      reset();
      return;
    }
    if (view === 'overview' && selection.kind === 'node' && directories.folders.has(selection.id)) {
      toggleFolder(selection.id);
      return;
    }
    setState(previous => {
      if (selection.kind === 'node' && index.byId.has(selection.id)) {
        return { ...previous, selection, focus: selection.id };
      }
      if (selection.kind === 'edge' && (index.byEdge.has(selection.id)
        || directoryProjection?.edges.some(edge => edge.id === selection.id))) return { ...previous, selection };
      return previous;
    });
  }

  function focus(id: string) {
    if (queryOpen) return select({ kind: 'node', id });
    if (view === 'overview') {
      focusInOverview(id);
      return;
    }
    if (view === 'files' && currentCycle && !currentCycle.includes(id)) setCycle('');
    select({ kind: 'node', id });
  }

  function changeScope(scope: DirectoryScope, anchor?: string) {
    setDirectoryScope(scope);
    setFolderAnchor(anchor);
    setBlockedFolder(undefined);
    setFileState(overview);
  }

  function toggleFolder(id: string) {
    const expanded = new Set(directoryScope.expanded);
    if (expanded.has(id)) expanded.delete(id);
    else expanded.add(id);
    const next = { ...directoryScope, expanded };
    const projection = projectDirectories(directories, next);
    if (projection.limited) {
      setBlockedFolder({ id, nodes: projection.nodes.length, edges: projection.edges.length });
      return;
    }
    changeScope(next, id);
  }

  function focusInOverview(id: string) {
    closeQuery();
    const outsideCycle = currentCycle && !currentCycle.includes(id);
    const revealTest = hideTests && isTestPath(id);
    const tree = outsideCycle || revealTest ? directoryTree(indexed.files, hideTests && !revealTest,
      !outsideCycle && currentCycle ? new Set(currentCycle) : undefined) : directories;
    const scope = revealDirectoryFile(tree, directoryScope, id);
    if (!scope) return;
    if (outsideCycle) setCycle('');
    if (revealTest) setHideTests(false);
    changeScope(scope);
    setFileState({ ...overview, focus: id, selection: { kind: 'node', id } });
    setView('overview');
  }

  function focusCycle(index: number) {
    const members = graph?.analysis.cycles[index];
    if (!members) return;
    closeQuery();
    const revealTests = hideTests && members.some(isTestPath);
    const tree = directoryTree(indexed.files, hideTests && !revealTests, new Set(members));
    const scope = { expanded: new Set([...tree.ancestors.values()].flat()) };
    if (revealTests) setHideTests(false);
    setCycle(String(index));
    changeScope(projectDirectories(tree, scope).limited ? repositoryScope : scope);
    setView('overview');
  }

  function openFileEdge(id: string) {
    const edge = indexed.files.byEdge.get(id);
    if (!edge) return;
    setCycle('');
    setView('files');
    setFileState({ ...overview, focus: edge.source, selection: { kind: 'edge', id } });
  }

  function switchView(next: View) {
    if (view === next) return;
    if ((view === 'functions') !== (next === 'functions')) closeQuery();
    const file = selectedFile;
    if (next === 'functions' && file && !functionFile) setFunctionFile(file);
    setQuery('');
    setView(next);
  }

  function exploreFunctions(file: string, call?: string) {
    closeQuery();
    setFunctionFile(file);
    setFunctionState(call ? { ...overview, selection: { kind: 'edge', id: call } } : overview);
    setQuery('');
    setView('functions');
  }

  function openFile(file: string) {
    if (!indexed.files.byId.has(file)) return;
    closeQuery();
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
    setBlockedFolder(undefined);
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
  const handleKeyDown = useEffectEvent((event: KeyboardEvent) => {
    const target = event.target as HTMLElement | null;
    const isInput = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' ||
      target.tagName === 'SELECT' || target.isContentEditable);

    if (event.key === 'Escape') {
      if (isExportOpen) {
        setIsExportOpen(false);
        return;
      }
      if (inspection) {
        selectRef.current(null);
        return;
      }
      if (query) {
        setQuery('');
        return;
      }
      if (isInput) target.blur();
      return;
    }

    if (isInput) return;

    if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      document.getElementById('node-search-input')?.focus();
      return;
    }

    if ((event.key === 'f' || event.key === 'F') && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      fitGraph();
    }
  });

  useEffect(() => {
    const listener = (event: KeyboardEvent) => handleKeyDown(event);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  async function runAnalysis(request: AnalysisRequest) {
    if (activeRequest.current || pickingFolder.current) return;
    const id = ++nextRequestId.current;
    const controller = new AbortController();
    activeRequest.current = { id, request, controller };
    setLoading(request.mode);
    setStage(undefined);
    setInterruption(undefined);
    try {
      const result = await request.run(controller.signal, stage => {
        if (activeRequest.current?.id === id) setStage(stage);
      });
      if (activeRequest.current?.id !== id) return;
      const imported = 'graph' in result ? result : undefined;
      const loaded = 'graph' in result ? result.graph : result;
      setGraph(loaded);
      closeQuery();
      setGraphVersion(id);
      setSourceName(imported ? snapshotName(imported.source) : request.label);
      setSnapshot(imported && { source: imported.source, createdAt: imported.createdAt, credits: imported.credits });
      setView(imported?.viewState?.mode ?? 'overview');
      changeScope(repositoryScope);
      setFileState(overview);
      setFunctionState(overview);
      setFunctionFile(undefined);
      setQuery('');
      setCycle('');
      if (imported) restoreSnapshotView(imported);
    } catch (failure) {
      if (activeRequest.current?.id !== id || isCanceled(failure, controller.signal)) return;
      const error = failure instanceof AnalysisError ? failure : new AnalysisError('local_error', undefined,
        failure instanceof SnapshotValidationError ? failure.message
          : request.mode === 'snapshot' ? 'The snapshot could not be loaded.' : 'The analysis could not be completed.');
      setInterruption({ request, message: error.message, error });
    } finally {
      if (activeRequest.current?.id === id) {
        activeRequest.current = undefined;
        setLoading(undefined);
      }
    }
  }

  function restoreSnapshotView(imported: LoadedSnapshot) {
    setHideTests(false);
    const saved = imported.viewState;
    if (!saved) return;
    const tree = directoryTree(indexGraphs(imported.graph).files, false);
    const paths = new Set(saved.expandedFolders);
    const scope = { expanded: new Set([...tree.folders].filter(([, directory]) => paths.has(directory.path)).map(([id]) => id)) };
    const id = saved.focusedNode;
    const focus = id ? { ...overview, focus: id, selection: { kind: 'node' as const, id } } : overview;
    setDirectoryScope(saved.mode === 'overview' && id ? revealDirectoryFile(tree, scope, id) ?? scope : scope);
    if (saved.mode === 'functions') setFunctionState(focus);
    else setFileState(focus);
  }

  function importChanged(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (file) void runAnalysis({ mode: 'snapshot', label: file.name, run: () => readSnapshotFile(file) });
  }

  function openExample(example: Example) {
    void runAnalysis({ mode: 'snapshot', label: example.name, run: signal => loadExample(example, signal) });
  }

  function cancelAnalysis() {
    const active = activeRequest.current;
    if (!active) return;
    activeRequest.current = undefined;
    active.controller.abort();
    setLoading(undefined);
    setInterruption({ message: active.request.mode === 'snapshot' ? 'Snapshot loading canceled.' : 'Analysis canceled.', request: active.request, canceled: true });
  }

  function analyzeGithub(url: string) {
    if (demo) return;
    const segments = url.split('/').filter(Boolean);
    const label = segments[segments.length - 1]?.replace(/\.git$/, '') || 'repository';
    return runAnalysis({ mode: 'github', label, run: (signal, onStage) => analyze(fetch('/api/analyze', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Accept: analysisStream }, body: JSON.stringify({ repoUrl: url }), signal,
    }), onStage, signal) });
  }

  async function upload(folder: ScannedFolder, name: string, signal: AbortSignal, onStage: (stage: AnalysisStage) => void): Promise<GraphData> {
    signal.throwIfAborted();
    if (!folder.files.length) {
      const examples = folder.exclusions.flatMap(group => group.examples).slice(0, 5);
      throw new AnalysisError('local_error', undefined,
        'No supported source or configuration files were found.' + (examples.length ? ` Skipped ${examples.join(', ')}.` : ''));
    }
    const { createZipBundle } = await import('./zipBundle');
    const form = new FormData();
    form.append('bundle', await createZipBundle(folder.files, signal), name + '.zip');
    signal.throwIfAborted();
    const graph = await analyze(fetch('/api/analyze-upload', { method: 'POST', headers: { Accept: analysisStream }, body: form, signal }), onStage, signal);
    const exclusions = exclusionReport();
    exclusions.merge(folder.exclusions);
    exclusions.merge(graph.exclusions ?? []);
    return { ...graph, exclusions: exclusions.groups() };
  }

  async function pickFolder() {
    if (demo || activeRequest.current || pickingFolder.current) return;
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
    await runAnalysis({ mode: 'folder', label: folder.name, run: async (signal, onStage) => {
      const files = await walkDirectoryHandle(folder, signal).catch(() => {
        signal.throwIfAborted();
        throw new AnalysisError('local_error', undefined, 'The selected folder could not be read.');
      });
      return upload(files, folder.name, signal, onStage);
    } });
  }

  function folderChanged(event: ChangeEvent<HTMLInputElement>) {
    if (demo) return;
    const files = event.currentTarget.files;
    if (!files?.length || activeRequest.current || pickingFolder.current) return;
    const name = files[0].webkitRelativePath.split('/')[0] || 'Local folder';
    const filtered = filterFileList(files);
    event.currentTarget.value = '';
    void runAnalysis({ mode: 'folder', label: name, run: (signal, onStage) => upload(filtered, name, signal, onStage) });
  }

  function changeCycle(value: string) {
    closeQuery();
    setCycle(value);
    changeScope(repositoryScope);
  }

  function setInspection(edge: string) {
    if (queryOpen) return select({ kind: 'edge', id: edge });
    if (directoryProjection && !directoryProjection.edges.some(item => item.id === edge)) {
      openFileEdge(edge);
      return;
    }
    const relationship = index.byEdge.get(edge);
    if (currentCycle && relationship && !cycleEdges?.has(edge) && view === 'files') setCycle('');
    select({ kind: 'edge', id: edge });
  }

  const title = view === 'overview' ? 'Repository overview' : view === 'files' ? 'File dependencies' : 'Function calls';
  const partial = functionGraph?.coverage === 'partial';
  const unavailable = !functionGraph || functionGraph.coverage === 'unavailable';
  const noGraph = view !== 'functions'
    ? 'No supported source files were found.'
    : unavailable && !index.nodes.length ? 'Function analysis is unavailable for this result.'
    : functionFile && !scopedFunctions?.length ? 'No callables were found in this file. Search to explore another file.'
    : !index.nodes.length ? 'No callable declarations were found.' : 'Search for a function or explore functions from a file.';
  const callsForEdge = view !== 'functions' && selectedEdge && !aggregate
    ? indexed.callsByFilePair.get(edgeKey(selectedEdge.source, selectedEdge.target)) ?? []
    : [];
  const unresolved = selectedNode && view === 'functions'
    ? indexed.unresolvedByCaller.get(selectedNode.id) ?? [] : [];
  const unresolvedAtEndpoints = paths?.length === 0 ? [...new Set([pathQuery?.start, pathQuery?.end])].reduce((count, id) =>
    count + (id ? (view === 'functions' ? indexed.unresolvedByCaller.get(id) : indexed.dependencyIssuesByFile.get(id))?.length ?? 0 : 0), 0) : 0;
  const canvasAvailable = focusedQuery ? !focusedQuery.limited : !directoryProjection?.limited;
  const layoutKey = graphVersion + ':' + view + (focusedQuery ? impactQuery ? ':impact' : ':path' : hideTests ? ':notests' : '');
  const useRankedList = failedLayout === layoutKey;
  const selectRankedNode = (node: ReturnType<typeof rankOverview>[number]['node']) => node.folder
    ? changeScope({ folder: node.id, expanded: new Set([node.id]) }) : focus(node.id);

  return (
    <div className="app-container">
      {!demo && <input ref={element => {
        input.current = element;
        element?.setAttribute('webkitdirectory', '');
      }} type="file" multiple hidden
        aria-label="Select a local project folder" onChange={folderChanged} />}
      <input ref={snapshotInput} type="file" hidden accept=".json,application/json"
        aria-label="Select a Cockpit snapshot" onChange={importChanged} />
      {interruption && <div className={'error-notice' + (interruption.canceled ? ' canceled' : '')} role={interruption.canceled ? 'status' : 'alert'}>
        <span>{interruption.message}</span>
        {interruption.error && <details className="analysis-error-details">
          <summary>Details</summary>
          <span>Error code <code>{interruption.error.code}</code></span>
          {interruption.error.requestId && <span>Request ID <code>{interruption.error.requestId}</code></span>}
          <CopyButton label="Copy error details" text={[
            'Error code ' + interruption.error.code, interruption.error.requestId && 'Request ID ' + interruption.error.requestId
          ].filter(Boolean).join('\n')} />
        </details>}
        <div className="analysis-notice-actions">
          <button type="button" className="quiet-button" disabled={choosingFolder} onClick={() => void runAnalysis(interruption.request)}>
            {interruption.request.mode === 'snapshot' ? 'Retry snapshot' : 'Retry analysis'}
          </button>
          <button type="button" className="quiet-button" onClick={() => setInterruption(undefined)} aria-label="Dismiss analysis message">×</button>
        </div>
      </div>}
      {unexpectedFailure && <div className="error-notice canceled" role="status">
        <span>A background operation failed. You can continue using Cockpit.</span>
        <button type="button" className="quiet-button" onClick={() => setUnexpectedFailure(false)}>Dismiss notice</button>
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
          onImport={() => snapshotInput.current?.click()}
          onExample={openExample}
          view={view}
          onView={toggleView}
          search={query}
          onSearch={setQuery}
          results={results.slice(0, resultLimit)}
          moreResults={results.length > resultLimit}
          onFocus={chooseSearch}
          onFindPath={openPathFinder}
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
          orientation={graph && <StartHere fanIn={fanIn} entries={graph.entryPoints} cycles={graph.analysis.cycles}
            onFile={focusInOverview} onCycle={focusCycle} />}
        />
        <main className="graph-workspace" aria-label={title}>
          <h1 className="sr-only">{title}</h1>
          {snapshot && <p className="graph-message snapshot-banner" role="status">
            Loaded from a snapshot. Created {new Date(snapshot.createdAt).toLocaleString()}.
            {snapshot.source.kind === 'github' && <> Commit <code title={snapshot.source.commit}>{snapshot.source.commit.slice(0, 12)}</code>.</>}
          </p>}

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
          {!focusedQuery && view === 'overview' && scopeLabel && <div className="graph-message overview-controls">
            <span>Showing {scopeLabel}</span>
            <button type="button" className="quiet-button" onClick={() => changeScope(repositoryScope)}>Back to repository</button>
          </div>}
          {!focusedQuery && view === 'overview' && blockedFolder && <div className="graph-message overview-controls" role="status">
            <span>Expanding {directories.folders.get(blockedFolder.id)?.path} would show {blockedFolder.nodes} nodes and {blockedFolder.edges} edges.
              The overview allows {OVERVIEW_NODE_LIMIT} nodes and {OVERVIEW_EDGE_LIMIT} edges.</span>
            <button type="button" className="quiet-button" onClick={() => changeScope({
              folder: blockedFolder.id, expanded: new Set([blockedFolder.id]),
            })}>Focus this folder</button>
          </div>}
          {!focusedQuery && directoryProjection?.limited && <div className="graph-message overview-controls" role="status">
            <span>This view has {directoryProjection.nodes.length} nodes and {directoryProjection.edges.length} edges.
              Showing a list ranked by dependency count. The overview allows {OVERVIEW_NODE_LIMIT} nodes and {OVERVIEW_EDGE_LIMIT} edges.</span>
            {directoryProjection.folders.length > 0 && <select aria-label="Focus a folder" value="" onChange={event => {
              const folder = event.target.value;
              if (folder) changeScope({ folder, expanded: new Set([folder]) });
            }}>
              <option value="">Focus a folder</option>
              {directoryProjection.folders.map(folder => <option key={folder.id} value={folder.id}>{folder.path}</option>)}
            </select>}
            {directoryScope.expanded.size > (directoryScope.folder ? 1 : 0) && <button type="button" className="quiet-button"
              onClick={() => changeScope({ ...directoryScope, expanded: new Set(directoryScope.folder ? [directoryScope.folder] : []) })}>Collapse folders</button>}
            <button type="button" className="quiet-button" onClick={() => switchView('files')}>Open files view</button>
            <span>Search for a file to narrow the overview.</span>
          </div>}
          {!focusedQuery && directoryProjection?.coarser && <p className="graph-message" role="status">
            Showing a coarser overview to stay within the canvas limits. Search or open Files for more detail.
          </p>}
          {focusedQuery?.limited && <p className="graph-message" role="status">
            {impactQuery ? 'The impact graph exceeds the canvas limits. The full list is available in the impact panel.'
              : 'This path exceeds the canvas limits. Inspect the full list of hops in the path finder.'}
          </p>}
          {!!graph?.languageCoverage?.length && <LanguageCoveragePanel rows={graph.languageCoverage} />}
          {!!graph?.fileDiagnostics?.length && <details className="coverage-panel">
            <summary>File diagnostics</summary>
            <ul>{graph.fileDiagnostics.map(item => <li key={item.file + ':' + item.stage}>
              <code>{item.file}</code> ({item.stage}). {item.message}
            </li>)}</ul>
          </details>}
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
            {view === 'functions' ? 'No calls in this view.' : 'No dependencies between visible nodes.'}
          </p>}
          {graph && <p className="graph-message edge-legend" aria-label="Edge legend">
            <span aria-hidden="true" />Heuristic edge
          </p>}

          <div className="canvas-frame">
            {loading && <AnalysisLoading message={stage ? stageMessage[stage] : analysisMessage[loading]} hasGraph={!!graph} onCancel={cancelAnalysis} />}
            {!focusedQuery && directoryProjection?.limited && <OverviewList key={graphVersion + ':' + scopeLabel}
              projection={directoryProjection} onSelect={selectRankedNode} />}
            {graph && canvasAvailable && useRankedList && <div className="ranked-layout-fallback">
              <p role="status">Graph layout is unavailable. Showing ranked results.</p>
              <button type="button" className="quiet-button" onClick={() => setFailedLayout(undefined)}>Reload view</button>
              <OverviewList projection={filteredVisible} onSelect={selectRankedNode} />
            </div>}
            {graph && canvasAvailable && !useRankedList && <ViewBoundary key={graphVersion} message="The graph could not render.">
              <Suspense fallback={<div className="layout-status" role="status">Loading graph…</div>}>
              <GraphCanvas
                cyRef={cyRef}
                nodes={filteredVisible.nodes}
                edges={filteredVisible.edges}
                selection={focusedQuery ? null : inspection}
                theme={theme}
                resetTrigger={resetTrigger}
                onSelect={select}
                directories={view === 'overview'}
                layoutAnchor={view === 'overview' && !focusedQuery ? folderAnchor : undefined}
                viewKey={layoutKey}
                onLayoutFailure={() => setFailedLayout(layoutKey)}
              />
              </Suspense>
            </ViewBoundary>}
            {graph && (view === 'functions' || filteredVisible.canExpand) && (
              <div className="view-actions">
                {view === 'functions' && <button type="button" className="quiet-button" onClick={() => switchView('files')}>Back to files</button>}
                {filteredVisible.canExpand && <button type="button" className="quiet-button"
                  onClick={() => setState(previous => ({ ...previous, depth: previous.depth + 1 }))}>Expand neighborhood</button>}
              </div>
            )}
            {graph && canvasAvailable && !filteredVisible.nodes.length && <div className="graph-empty" role="status">{noGraph}</div>}
          </div>
        </main>
        <ViewBoundary key={graphVersion} message="The inspector could not render.">
        {queryError ? <aside className="error-notice" role="alert">
          <span>{queryError}</span><button type="button" className="quiet-button" onClick={closeQuery}>Close query</button>
        </aside> : pathQuery && !queryInspection ? <PathFinder query={pathQuery} index={index} paths={paths}
          unresolved={unresolvedAtEndpoints} functions={view === 'functions'} onClose={closeQuery}
          onPick={picking => { setPathQuery({ ...pathQuery, picking }); setQuery(''); focusSearch(); }}
          onHeuristic={heuristic => setPathQuery({ ...pathQuery, heuristic, active: 0 })}
          onPath={active => setPathQuery({ ...pathQuery, active })} onInspect={setInspection} /> :
        impactQuery && impact && !queryInspection ? <ImpactView index={index} target={impactQuery.target} dependents={impact.dependents}
          depth={impactQuery.depth} functions={view === 'functions'} onClose={closeQuery}
          onDepth={depth => setImpactQuery({ ...impactQuery, depth })} onInspect={id => select({ kind: 'node', id })} /> :
        <FileInspector view={view} index={index} selection={inspection} unresolved={unresolved}
          aggregate={aggregate} aggregateEndpoints={aggregate && directoryProjection ? [aggregate.source, aggregate.target].map(id =>
            directoryProjection.nodes.find(node => node.id === id)?.detail ?? id) : undefined} onFileEdge={openFileEdge}
          dependencyIssues={view !== 'functions' && selectedNode ? indexed.dependencyIssuesByFile.get(selectedNode.file) ?? [] : []}
          externalImports={view !== 'functions' && selectedNode ? indexed.externalImportsByFile.get(selectedNode.file) ?? [] : []}
          sourceEvidence={graph ? { source: graph.source, sourceExcerpts: graph.sourceExcerpts, files: indexed.files.byId, theme } : undefined}
          canExplore={!!functionGraph && functionGraph.coverage !== 'unavailable'}
          canOpenFile={file => indexed.files.byId.has(file)} onClose={closeInspector}
          onFocus={focus} onEdge={setInspection} onFunctions={exploreFunctions} onFile={openFile} onImpact={openImpact}
          callsForEdge={callsForEdge} functions={indexed.functions}
          moduleCalls={view !== 'functions' && selectedNode ? indexed.moduleCallsByFile.get(selectedNode.id) ?? [] : []} />}
        </ViewBoundary>
      </div>
      {isExportOpen && graph && (
        <ExportPopover
          cy={cyRef.current}
          graph={index}
          appTheme={theme}
          sourceName={sourceName}
          view={view === 'functions' ? 'functions' : 'files'}
          result={graph}
          credits={snapshot?.credits}
          viewState={{ mode: view, focusedNode: state.focus, expandedFolders: [...directoryScope.expanded].flatMap(id => {
            const folder = directories.folders.get(id);
            return folder ? [folder.path] : [];
          }) }}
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

function OverviewList({ projection, onSelect }: { projection: Parameters<typeof rankOverview>[0];
  onSelect: (node: ReturnType<typeof rankOverview>[number]['node']) => void }) {
  const [limit, setLimit] = useState(30);
  const ranked = useMemo(() => rankOverview(projection), [projection]);
  return <section className="overview-list" aria-label="Ranked overview">
    <ol className="relation-list">{ranked.slice(0, limit).map(({ node, count }) => <li key={node.id}>
      <button className="node-link" type="button" onClick={() => onSelect(node)}>
        <strong>{node.detail}</strong><small>{count} {count === 1 ? 'relationship' : 'relationships'}</small>
      </button>
    </li>)}</ol>
    {limit < ranked.length && <button className="quiet-button" type="button" onClick={() => setLimit(limit + 30)}>Show more</button>}
  </section>;
}

function LanguageCoveragePanel({ rows }: { rows: LanguageCoverage[] }) {
  const count = (value: { filesDone: number; filesEligible: number }) =>
    `${value.filesDone.toLocaleString()} of ${value.filesEligible.toLocaleString()} files`;
  return <div className="coverage">
    <ul className="coverage-summary" aria-label="Language coverage summary">
      {rows.map(item => {
        const eligible = item.filesDiscovered - (item.filesExcluded ?? 0);
        const failed = item.status === 'failed' && eligible > 0;
        const empty = eligible >= 20 && item.edgeCount === 0;
        const reasons = item.skippedGroups.filter(group => group.reason !== 'excluded').sort((a, b) => b.count - a.count).slice(0, 2);
        return <li key={item.language + ':' + item.root}>
          <strong>{languageName[item.language]}{item.callSites
            ? `: ${item.callSites.resolved.toLocaleString()} of ${item.callSites.total.toLocaleString()} call sites resolved`
            : item.structural ? ` structure: ${count(item.structural)}` : `: ${item.filesVerified === undefined
            ? `${item.filesAnalyzed} of ${item.filesDiscovered} files analyzed in this snapshot`
            : `${item.filesVerified} of ${eligible} files verified`}`}</strong>
          {item.semantic && <small>Symbols and calls: {count(item.semantic)}{item.semantic.stopReason === 'deadline'
            ? ' before the time limit' : item.semantic.stopReason === 'memory' ? ' before the memory limit'
              : item.semantic.stopReason === 'error' ? ' before an analyzer error' : ''}</small>}
          {item.callSites && <small>{item.filesVerified?.toLocaleString()} of {eligible.toLocaleString()} files verified</small>}
          {reasons.length > 0 && <small>{reasons.map(group => `${skipLabels[group.reason]} (${group.count})`).join(', ')}</small>}
          {(failed || empty) && <p className="coverage-warning" role="alert">
            {failed ? `${languageName[item.language]} analysis failed.` : `${languageName[item.language]} analysis returned no edges.`}
            {failed && item.diagnostics[0] && ' ' + item.diagnostics[0]}
            {failed && empty && ' No edges were returned.'}
          </p>}
        </li>;
      })}
    </ul>
    <details>
      <summary>Language coverage</summary>
      <div className="coverage-body"><ul className="evidence-list">
        {rows.map(item => <li key={item.language + ':' + item.root}>
          <strong>{languageName[item.language]} · {item.status}</strong>
          <small>{languageTiers.get(languageName[item.language])}</small>
          <code>{item.root} · {item.analyzer}</code>
          {item.filesVerified !== undefined && <p>{item.filesDiscovered} discovered, {item.filesExcluded} excluded, {item.filesSkipped} skipped</p>}
          {item.skippedGroups.map(group => <div key={group.reason}>
            <strong>{skipLabels[group.reason]} ({group.count})</strong>
            {group.examples.length > 0 && <p><code>{group.examples.join(', ')}</code></p>}
          </div>)}
          {item.diagnostics.map(message => <p key={message}>{message}</p>)}
        </li>)}
      </ul></div>
    </details>
  </div>;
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
