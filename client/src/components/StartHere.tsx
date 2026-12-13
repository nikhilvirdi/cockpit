import { languageName } from '../graphView';
import type { GraphData } from '../types';
import type { topFanIn } from '../orientation';

interface Props {
  fanIn: ReturnType<typeof topFanIn>;
  entries: GraphData['entryPoints'];
  cycles: string[][];
  onFile: (file: string) => void;
  onCycle: (index: number) => void;
}

export default function StartHere({ fanIn, entries, cycles, onFile, onCycle }: Props) {
  const largest = cycles.reduce((best, files, index) => best < 0 || files.length > cycles[best].length ? index : best, -1);
  return <section className="start-here" aria-labelledby="start-here-heading">
    <h2 id="start-here-heading">Start here</h2>
    <details>
      <summary>Files with the most dependents</summary>
      {fanIn.length > 0 ? <ul className="relation-list">
        {fanIn.map(({ file, count }) => <li key={file}>
          <button type="button" className="node-link" onClick={() => onFile(file)}>
            <code>{file}</code><small>{count} {count === 1 ? 'dependent' : 'dependents'}</small>
          </button>
        </li>)}
      </ul> : <p className="muted">No source files found.</p>}
    </details>
    <details>
      <summary>Entry points ({entries?.files.length ?? 0})</summary>
      {entries?.files.length ? <ul className="relation-list">
        {entries.files.map(file => <li key={file}>
          <button type="button" className="node-link" onClick={() => onFile(file)}><code>{file}</code></button>
        </li>)}
      </ul> : entries && entries.unavailable.length === 0 && <p className="muted">No explicit entry points found.</p>}
      {!entries && <p className="muted">Entry point detection unavailable.</p>}
      {!!entries?.unavailable.length && <p className="muted">Entry point detection unavailable for {entries.unavailable.map(language => languageName[language]).join(', ')}.</p>}
    </details>
    <div className="start-here-cycles">
      <span>Dependency cycles ({cycles.length} {cycles.length === 1 ? 'group' : 'groups'})</span>
      {largest >= 0 && <button type="button" className="quiet-button" onClick={() => onCycle(largest)}>
        Largest cycle ({cycles[largest].length} {cycles[largest].length === 1 ? 'file' : 'files'})
      </button>}
    </div>
  </section>;
}
