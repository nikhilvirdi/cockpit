import { useState, type ReactNode } from 'react';
import type { FunctionGraph, GraphData, Selection, SourceRange, View } from '../types';
import { sourceRangeKey } from '../../../core/src/types';
import { languageName, location, resolutionCounts, resolutionLabel } from '../graphView';
import type { GraphIndex, ViewEdge, ViewNode } from '../graphView';
import type { Theme } from '../theme';
import CopyButton from './CopyButton';
import SourceExcerpt from './SourceExcerpt';

type SourceEvidence = Pick<GraphData, 'source' | 'sourceExcerpts'> & { theme: Theme; files: GraphIndex['byId'] };

interface Props {
  view: View;
  index: GraphIndex;
  selection: Selection;
  unresolved: FunctionGraph['unresolved'];
  dependencyIssues: NonNullable<GraphData['dependencyIssues']>;
  externalImports: NonNullable<GraphData['externalImports']>;
  sourceEvidence?: SourceEvidence;
  canExplore: boolean;
  onClose: () => void;
  onFocus: (id: string) => void;
  onEdge: (id: string) => void;
  onFunctions: (file: string, call?: string) => void;
  onFile: (file: string) => void;
  canOpenFile: (file: string) => boolean;
  callsForEdge: ViewEdge[];
  functions: GraphIndex;
  moduleCalls: FunctionGraph['moduleCalls'];
  aggregate?: ViewEdge;
  aggregateEndpoints?: string[];
  onFileEdge: (id: string) => void;
  onImpact: (id: string) => void;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section className="inspector-section"><h3>{title}</h3>{children}</section>;
}

function Location({ range, evidence }: { range?: SourceRange; evidence?: SourceEvidence }) {
  const loc = location(range);
  const excerpt = range && evidence?.sourceExcerpts?.[sourceRangeKey(range)];
  const source = evidence?.source;
  let permalink: string | undefined;
  if (range && source?.kind === 'github') {
    const parts = range.file.split('/');
    if (parts.every(part => part && part !== '.' && part !== '..' && !part.includes('\\'))) {
      const start = range.startLine + 1;
      const end = Math.max(start, range.endLine + Number(range.endColumn > 0));
      const lines = start === end ? `L${start}` : `L${start}-L${end}`;
      permalink = `${source.url}/blob/${source.commit}/${parts.map(encodeURIComponent).join('/')}#${lines}`;
    }
  }
  return (
    <>
      <code className="source-location">{loc}</code>
      {range && <CopyButton text={loc} title="Copy location" />}
      {permalink && <a className="source-permalink" href={permalink} target="_blank" rel="noreferrer">Open on GitHub</a>}
      {excerpt && range && evidence && <SourceExcerpt code={excerpt} file={range.file} theme={evidence.theme}
        analyzedLanguage={evidence.files.get(range.file)?.language} />}
    </>
  );
}

function DependencySites({ edge, evidence }: { edge: ViewEdge; evidence?: SourceEvidence }) {
  return (['import', 'include', 'package', 'reference'] as const).map(kind => {
    const sites = [...((edge.evidenceKind ?? edge.dependency ?? 'import') === kind ? edge.evidence ?? [] : []),
      ...(kind === 'package' ? [] : edge.additionalEvidence?.[kind] ?? [])];
    return sites.length > 0 && <Section key={kind} title={{ import: 'Import sites', include: 'Include sites',
      package: 'Package import sites', reference: 'Reference sites' }[kind]}>
      <ul className="evidence-list">{sites.map((at, i) => <li key={i}><Location range={at} evidence={evidence} /></li>)}</ul>
    </Section>;
  });
}

function FolderDependencies({ members, endpoints, evidence, index, onClose, onFileEdge }: {
  members: ViewEdge[]; endpoints?: string[]; evidence?: SourceEvidence; index: GraphIndex;
  onClose: () => void; onFileEdge: (id: string) => void;
}) {
  const [limit, setLimit] = useState(20);
  return <aside className="dependency-inspector" aria-label="Folder dependency inspector">
    <header className="inspector-header">
      <h2>Folder dependency inspector</h2>
      <button type="button" className="quiet-button" aria-label="Close inspector" onClick={onClose}>×</button>
    </header>
    <div className="inspector-body">
      <p className="muted">{endpoints?.join(' → ')}</p>
      <Section title="Underlying file edges">
        <p className="muted">{resolutionCounts(members)}</p>
        {members.slice(0, limit).map(edge => <details key={edge.id} className="inspector-details">
          <summary>{index.byId.get(edge.source)?.detail} → {index.byId.get(edge.target)?.detail}</summary>
          <DependencySites edge={edge} evidence={evidence} />
          <button type="button" className="quiet-button" onClick={() => onFileEdge(edge.id)}>Inspect file dependency</button>
        </details>)}
        {members.length > limit && <button type="button" className="quiet-button" onClick={() => setLimit(value => value + 20)}>More file edges</button>}
      </Section>
    </div>
  </aside>;
}

function Relations({ edges, index, incoming, view, onFocus, onEdge }: {
  edges: ViewEdge[]; index: GraphIndex; incoming?: boolean; view: View;
  onFocus: Props['onFocus']; onEdge: Props['onEdge'];
}) {
  if (!edges.length) return <p className="muted">None recorded.</p>;
  return (
    <ul className="relation-list">
      {edges.map(edge => {
        const node = index.byId.get(incoming ? edge.source : edge.target);
        if (!node) return null;
        const count = edge.call?.sites.length ?? edge.symbols?.length ?? 0;
        const noun = view === 'functions' ? 'call' : 'reference';
        return (
          <li key={edge.id}>
            <button type="button" className="node-link" onClick={() => onFocus(node.id)}>
              <strong>{node.label}</strong><small>{node.detail}</small>
            </button>
            <button type="button" className="quiet-button evidence-button" onClick={() => onEdge(edge.id)}
              aria-label={'Inspect ' + (view === 'functions' ? 'call' : 'dependency') + ' ' + (incoming ? 'from ' : 'to ') + node.detail}>
              {count ? count + ' ' + noun + (count === 1 ? '' : 's') : 'Inspect'}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

const kindLabels: Record<string, string> = {
  function: 'Function', arrow: 'Arrow function', method: 'Method', 'static-method': 'Static method',
  constructor: 'Constructor', getter: 'Getter', setter: 'Setter',
};

function Endpoint({ role, node, onFocus }: { role: string; node: ViewNode; onFocus: Props['onFocus'] }) {
  return (
    <div className="inspector-cell">
      <div className="cell-header-row">
        <span className="cell-label">{role}</span>
        <CopyButton text={node.detail} title="Copy path" />
      </div>
      <button type="button" className="node-link" onClick={() => onFocus(node.id)}>
        <strong>{node.label}</strong><small className="cell-path">{node.detail}</small>
      </button>
    </div>
  );
}

export default function FileInspector({
  view, index, selection, unresolved, canExplore, onClose, onFocus, onEdge, onFunctions, onFile, canOpenFile,
  callsForEdge, functions: callableIndex, moduleCalls, sourceEvidence, dependencyIssues, externalImports,
  aggregate, aggregateEndpoints, onFileEdge, onImpact,
}: Props) {
  if (aggregate?.members) return <FolderDependencies key={aggregate.id} members={aggregate.members} endpoints={aggregateEndpoints}
    index={index} evidence={sourceEvidence} onClose={onClose} onFileEdge={onFileEdge} />;
  const node = selection?.kind === 'node' ? index.byId.get(selection.id) : undefined;
  const edge = selection?.kind === 'edge' ? index.byEdge.get(selection.id) : undefined;
  const from = edge && index.byId.get(edge.source);
  const to = edge && index.byId.get(edge.target);
  if (!node && (!edge || !from || !to)) return null;
  const functions = view === 'functions';
  const title = node ? (functions ? 'Function inspector' : node.package ? 'Package inspector' : 'File inspector')
    : (functions ? 'Call inspector' : 'Dependency inspector');
  const outgoing = node ? (index.outgoing.get(node.id) ?? []) : [];
  const incoming = node ? (index.incoming.get(node.id) ?? []) : [];

  return (
    <aside className="dependency-inspector" aria-label={title}>
      <header className="inspector-header">
        <h2>{title}</h2>
        <button type="button" className="quiet-button" aria-label="Close inspector" onClick={onClose}>×</button>
      </header>
      <div className="inspector-body">
        {node && (
          <>
            {node.callable ? (
              <div className="inspector-grid" aria-label="Function summary">
                <div className="inspector-cell">
                  <div className="cell-header-row">
                    <span className="cell-label">Function</span>
                    <CopyButton text={node.callable.qualifiedName || node.label} title="Copy function name" />
                  </div>
                  <strong className="cell-value cell-truncate" title={node.label}>{node.label}</strong>
                </div>
                <div className="inspector-cell">
                  <span className="cell-label">Callees</span>
                  <span className="cell-value">{resolutionCounts(outgoing)}</span>
                </div>
                <div className="inspector-cell inspector-cell-path">
                  <div className="cell-header-row">
                    <span className="cell-label">Location</span>
                    <CopyButton
                      text={node.callable.declaration ? location(node.callable.declaration) : node.file}
                      title="Copy declaration location"
                    />
                  </div>
                  <code className="cell-value cell-path" title={node.callable.declaration ? location(node.callable.declaration) : node.file}>
                    {node.callable.declaration ? location(node.callable.declaration) : node.file}
                  </code>
                </div>
                <div className="inspector-cell">
                  <span className="cell-label">Callers</span>
                  <span className="cell-value">{resolutionCounts(incoming)}</span>
                </div>
              </div>
            ) : (
              <div className="inspector-grid" aria-label="File summary">
                <div className="inspector-cell">
                  <div className="cell-header-row">
                    <span className="cell-label">File</span>
                    <CopyButton text={node.label} title="Copy filename" />
                  </div>
                  <strong className="cell-value cell-truncate" title={node.label}>{node.label}</strong>
                </div>
                <div className="inspector-cell">
                  <span className="cell-label">Dependencies</span>
                  <span className="cell-value">{resolutionCounts(outgoing)}</span>
                </div>
                <div className="inspector-cell inspector-cell-path">
                  <div className="cell-header-row">
                    <span className="cell-label">Location</span>
                    <CopyButton text={node.detail} title="Copy file path" />
                  </div>
                  <code className="cell-value cell-path" title={node.detail}>{node.detail}</code>
                </div>
                <div className="inspector-cell">
                  <span className="cell-label">Dependents</span>
                  <span className="cell-value">{resolutionCounts(incoming)}</span>
                </div>
              </div>
            )}

            <div className="inspector-meta">
              {node.callable ? (
                <>
                  <span className="muted">{Object.hasOwn(kindLabels, node.callable.kind) ? kindLabels[node.callable.kind] : 'Callable'}</span>
                  {node.language && <span className="muted">{languageName[node.language]}</span>}
                  {canOpenFile(node.file) && <button type="button" className="primary-button" onClick={() => onFile(node.file)}>Open declaration file</button>}
                </>
              ) : (
                <>
                  {node.language && <span className="muted">{languageName[node.language]}{node.package ? ' package' : ''}</span>}
                  {node.cycle && <span className="cycle-note">Circular dependency</span>}
                  {canExplore && !node.package && <button type="button" className="primary-button" onClick={() => onFunctions(node.file)}>Explore functions</button>}
                </>
              )}
              <button type="button" className="quiet-button" onClick={() => onImpact(node.id)}>Impact</button>
            </div>

            <Section title={functions ? 'Direct callees' : 'Direct dependencies'}>
              {(outgoing.length > 0 || !externalImports.length) &&
                <Relations edges={outgoing} index={index} view={view} onFocus={onFocus} onEdge={onEdge} />}
              {externalImports.length > 0 && <details className="inspector-details">
                <summary>Third-party imports ({externalImports.length})</summary>
                <ul className="evidence-list">
                  {externalImports.map((imported, i) => <li key={i}>
                    <strong>{imported.packageName}</strong>
                    {imported.specifier !== imported.packageName && <code>{imported.specifier}</code>}
                    <Location range={imported.at} evidence={sourceEvidence} />
                  </li>)}
                </ul>
              </details>}
            </Section>
            {dependencyIssues.length > 0 && (
              <details className="inspector-details">
                <summary>Unresolved dependencies ({dependencyIssues.length})</summary>
                <ul className="evidence-list">
                  {dependencyIssues.map((issue, i) => (
                    <li key={i}>
                      <strong>{issue.specifier || (issue.kind === 'include' ? 'Include' : 'Import')}</strong>
                      <Location range={issue.at} evidence={sourceEvidence} />
                      <p>{issue.reason}</p>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            <Section title={functions ? 'Direct callers' : 'Direct dependents'}>
              <Relations edges={incoming} index={index} view={view} onFocus={onFocus} onEdge={onEdge} incoming />
            </Section>
            {moduleCalls.length > 0 && (
              <details className="inspector-details">
                <summary>Module initialization calls ({resolutionCounts(moduleCalls)})</summary>
                <ul className="evidence-list">
                  {moduleCalls.map((call, i) => (
                    <li key={i}>
                      <strong>{callableIndex.byId.get(call.callee)?.label}</strong>
                      <Location range={call.at} evidence={sourceEvidence} />
                      <small>Target declaration</small><Location range={call.target} evidence={sourceEvidence} />
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {functions && unresolved.length > 0 && (
              <details className="inspector-details">
                <summary>Unresolved and ambiguous calls ({unresolved.length})</summary>
                <ul className="evidence-list">
                  {unresolved.map((call, i) => (
                    <li key={i}>
                      <strong>{call.status === 'ambiguous' ? 'Ambiguous' : 'Unresolved'}</strong>
                      <Location range={call.at} evidence={sourceEvidence} /><p>{call.reason}</p>
                      {call.candidates?.some(id => index.byId.has(id)) && <small>
                        Possible targets · {call.candidates.flatMap(id => {
                          const candidate = index.byId.get(id);
                          return candidate ? [candidate.label + ' · ' + candidate.detail] : [];
                        }).join(', ')}
                      </small>}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </>
        )}
        {edge && from && to && (
          <>
            <div className="inspector-grid" aria-label="Edge summary">
              <Endpoint role={functions ? 'Caller' : 'Consumer'} node={from} onFocus={onFocus} />
              <Endpoint role={functions ? 'Callee' : 'Supplier'} node={to} onFocus={onFocus} />
            </div>
            <div className="inspector-meta">
              {edge.resolution && <span className="muted">{resolutionLabel[edge.resolution]}</span>}
              {edge.cycle && <span className="cycle-note">Circular dependency</span>}
            </div>
            {!edge.call && <DependencySites edge={edge} evidence={sourceEvidence} />}
            {!!edge.configurations?.length && <Section title="Build configuration">
              <ul className="evidence-list">
                {edge.configurations.map(file => <li key={file}><code>{file}</code></li>)}
              </ul>
            </Section>}
            {edge.call ? (
              <Section title={edge.call.invocation === 'construct' ? 'Constructor call sites' : 'Call sites'}>
                {edge.call.sites.length ? (
                  <ol className="evidence-list">
                    {edge.call.sites.map((site, i) => (
                      <li key={i}>
                        <strong>Call {i + 1}</strong><Location range={site.at} evidence={sourceEvidence} />
                        <small>Target declaration</small><Location range={site.target} evidence={sourceEvidence} />
                        {site.signature && <><small>Selected overload</small><Location range={site.signature} evidence={sourceEvidence} /></>}
                      </li>
                    ))}
                  </ol>
                ) : <><p className="muted">Call-site evidence unavailable.</p><Location range={to.callable?.declaration} evidence={sourceEvidence} /></>}
              </Section>
            ) : (
              <Section title="Symbol references">
                {edge.symbols?.length ? (
                  <ul className="evidence-list">
                    {edge.symbols.map((item, i) => (
                      <li key={i}>
                        <strong>{item.importedSymbol} <small>{item.typeOnly ? 'Type-only' : 'Value reference'}</small></strong>
                        <small>Scope · {item.usedInScope}</small>
                        {item.at ? <Location range={item.at} evidence={sourceEvidence} /> : <>
                          <code>{item.usedInFile}:{item.line}</code>
                          <CopyButton text={`${item.usedInFile}:${item.line}`} title="Copy reference location" />
                        </>}
                        {item.declaration && <>
                          <small>Referenced declaration</small><Location range={item.declaration} evidence={sourceEvidence} />
                        </>}
                        {item.note && <p>{item.note}</p>}
                      </li>
                    ))}
                  </ul>
                ) : <p className="muted">No symbol references were recorded for this dependency.</p>}
              </Section>
            )}
            {!!callsForEdge.length && (
              <Section title="Calls between files">
                <p className="muted">{resolutionCounts(callsForEdge)}</p>
                <ul className="relation-list">
                  {callsForEdge.map(call => (
                    <li key={call.id}>
                      <button type="button" className="node-link" onClick={() => onFunctions(from.file, call.id)}>
                        <strong>{callableIndex.byId.get(call.source)?.label} → {callableIndex.byId.get(call.target)?.label}</strong>
                        <small>{call.call?.sites.length ?? 0} call sites</small>
                      </button>
                    </li>
                  ))}
                </ul>
              </Section>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
