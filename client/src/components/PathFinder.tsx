import type { DependencyPath } from '../../../core/src/dependencyPaths';
import { resolutionLabel, type GraphIndex, type IndexedEdge } from '../graphView';

export interface PathQuery {
  start?: string;
  end?: string;
  picking?: 'start' | 'end';
  heuristic: boolean;
  active: number;
}

const kindLabel = { import: 'Import', include: 'Include', package: 'Package', call: 'Call' };

interface Props {
  query: PathQuery;
  index: GraphIndex;
  paths?: DependencyPath<IndexedEdge>[];
  unresolved: number;
  functions: boolean;
  onPick: (field: 'start' | 'end') => void;
  onHeuristic: (checked: boolean) => void;
  onPath: (active: number) => void;
  onInspect: (id: string) => void;
  onClose: () => void;
}

export default function PathFinder({ query, index, paths, unresolved, functions, onPick, onHeuristic, onPath, onInspect, onClose }: Props) {
  const display = (id: string) => {
    const node = index.byId.get(id);
    return node?.callable ? `${node.label} (${node.detail})` : node?.detail ?? id;
  };
  const path = paths?.[query.active];
  return <aside className="dependency-inspector" aria-label="Path finder">
    <header className="inspector-header">
      <h2>Path finder</h2>
      <button type="button" className="quiet-button" onClick={onClose} aria-label="Close path finder">×</button>
    </header>
    <div className="inspector-body">
      <div className="inspector-grid">
        {(['start', 'end'] as const).map(field => <div key={field} className="inspector-cell">
          <span className="cell-label">{field === 'start' ? 'From' : 'To'}</span>
          {query[field] && <code>{display(query[field]!)}</code>}
          <button type="button" className="quiet-button" aria-pressed={query.picking === field} onClick={() => onPick(field)}>
            {field === 'start' ? 'Choose start' : 'Choose end'}
          </button>
        </div>)}
      </div>
      {query.picking && <p className="muted">Use search to choose the {query.picking === 'start' ? 'starting' : 'ending'} {functions ? 'function' : 'file or package'}.</p>}
      <label className="query-option"><input type="checkbox" checked={query.heuristic} onChange={event => onHeuristic(event.target.checked)} />
        Include heuristic edges</label>
      {paths?.length === 0 && <div role="status">
        <p>No path found in the analyzed graph.</p>
        <p className="muted">{unresolved} unresolved {functions ? 'call' : 'import or include'} {unresolved === 1 ? 'site' : 'sites'} at the endpoints.</p>
      </div>}
      {!!paths?.length && <div>
        <label className="field-label" htmlFor="path-option">Path</label>
        <select id="path-option" value={query.active} onChange={event => onPath(Number(event.target.value))}>
          {paths.map((item, i) => <option key={i} value={i}>Path {i + 1} ({item.hops.length} {item.hops.length === 1 ? 'hop' : 'hops'})</option>)}
        </select>
      </div>}
      {path && (path.hops.length ? <ol className="query-hops">
        {path.hops.map(hop => <li key={hop.id}>
          <code>{display(hop.source)} → {display(hop.target)}</code>
          <small className={hop.resolution === 'heuristic' ? 'heuristic-label' : undefined}>
            {kindLabel[hop.kind]} · {resolutionLabel[hop.resolution]}
          </small>
          <button type="button" className="quiet-button" onClick={() => onInspect(hop.id)}
            aria-label={`Inspect hop from ${display(hop.source)} to ${display(hop.target)}`}>Inspect hop</button>
        </li>)}
      </ol> : <p>Both endpoints are the same node.</p>)}
    </div>
  </aside>;
}
