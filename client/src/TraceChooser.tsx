import type { TraceCandidate } from './api.ts';

/** When a script-drawn text could come from several values, let the user point at the right one. */
export function TraceChooser({ candidates, newText, onPick, onCancel }: {
  candidates: TraceCandidate[]; newText: string; onPick(c: TraceCandidate): void; onCancel(): void;
}) {
  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onCancel(); }}>
      <div className="chooser" role="dialog" aria-modal="true" aria-label="Which value is this?" onKeyDown={(e) => { if (e.key === 'Escape') onCancel(); }}>
        <header>
          <strong>Which value did you change?</strong>
          <span className="muted">This text appears in more than one place in the page's scripts. Pick the one that draws it.</span>
        </header>
        <ul>
          {candidates.map((c, i) => (
            <li key={`${c.block}-${c.start}`}>
              <button type="button" onClick={() => onPick(c)} autoFocus={i === 0}>
                <code className="ctx">
                  <span className="muted">…{c.context[0].slice(-36)}</span>
                  <mark>{c.context[1]}</mark>
                  <span className="muted">{c.context[2].slice(0, 36)}…</span>
                </code>
                <span className="becomes">becomes <strong>{typeof c.value === 'string' ? `“${c.value}”` : String(c.value)}</strong></span>
              </button>
            </li>
          ))}
        </ul>
        <footer>
          <span className="muted">You typed “{newText}”.</span>
          <button type="button" className="ghost" onClick={onCancel}>Cancel</button>
        </footer>
      </div>
    </div>
  );
}
