import { useEffect, useState } from 'react';
import { listExamples, type Example } from '../examples';
import { languageName } from '../graphView';

export default function ExampleGallery({ loading, onExample }: { loading: boolean; onExample: (example: Example) => void }) {
  const [examples, setExamples] = useState<Example[]>();
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    void listExamples(controller.signal).then(items => {
      if (!controller.signal.aborted) setExamples(items);
    }).catch(failure => {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'The example gallery could not be loaded.');
    });
    return () => controller.abort();
  }, []);
  if (error) return <p role="alert" className="muted">{error}</p>;
  if (!examples) return <p role="status" className="muted">Loading examples…</p>;
  return <ul className="relation-list example-list" aria-label="Precomputed examples">
    {examples.map(example => <li key={example.id}>
      <button className="node-link" type="button" disabled={loading} onClick={() => onExample(example)}>
        <strong>{example.name}</strong>
        <small>{example.languages.map(language => languageName[language]).join(', ')} · {example.fileCount} files</small>
        <small title={example.commit}>{example.commit.slice(0, 8)} · {example.license} · {example.attribution}</small>
      </button>
    </li>)}
  </ul>;
}
