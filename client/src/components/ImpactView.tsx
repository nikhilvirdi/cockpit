import type { ImpactDepth } from '../../../core/src/dependencyImpact';
import type { GraphIndex, ViewNode } from '../graphView';

interface Props {
  index: GraphIndex;
  target: string;
  dependents: string[];
  depth: ImpactDepth;
  functions: boolean;
  onDepth: (depth: ImpactDepth) => void;
  onInspect: (id: string) => void;
  onClose: () => void;
}

export default function ImpactView({ index, target, dependents, depth, functions, onDepth, onInspect, onClose }: Props) {
  const of = index.byId.get(target);
  const directories = new Map<string, ViewNode[]>();
  for (const id of dependents) {
    const node = index.byId.get(id)!;
    const separator = node.file.lastIndexOf('/');
    const directory = separator === -1 ? '' : node.file.slice(0, separator);
    const group = directories.get(directory) ?? [];
    group.push(node);
    directories.set(directory, group);
  }
  const noun = functions ? 'caller' : 'dependent';
  return <aside className="dependency-inspector" aria-label="Impact">
    <header className="inspector-header">
      <h2>Impact</h2>
      <button type="button" className="quiet-button" onClick={onClose} aria-label="Close impact">×</button>
    </header>
    <div className="inspector-body">
      <div className="inspector-cell">
        <span className="cell-label">Changed {functions ? 'function' : of?.package ? 'package' : 'file'}</span>
        {of?.callable && <strong>{of.label}</strong>}
        <code>{of?.detail}</code>
      </div>
      <div>
        <label className="field-label" htmlFor="impact-depth">Depth</label>
        <select id="impact-depth" value={depth} onChange={event => {
          const value = event.target.value;
          onDepth(value === '1' ? 1 : value === '2' ? 2 : value === '3' ? 3 : 'all');
        }}>
          <option value="1">1</option><option value="2">2</option><option value="3">3</option><option value="all">All</option>
        </select>
      </div>
      <p role="status">{dependents.length} {noun}{dependents.length === 1 ? '' : 's'} in the analyzed graph.</p>
      {[...directories.keys()].sort().map(directory => <section className="inspector-section" key={directory}>
        <h3>{directory || 'Repository root'}</h3>
        <ul className="relation-list">
          {directories.get(directory)!.sort((a, b) => a.detail.localeCompare(b.detail) || a.label.localeCompare(b.label)).map(node => <li key={node.id}>
            <button type="button" className="node-link" onClick={() => onInspect(node.id)}>
              <strong>{node.label}</strong><small>{node.detail}</small>
            </button>
          </li>)}
        </ul>
      </section>)}
    </div>
  </aside>;
}
