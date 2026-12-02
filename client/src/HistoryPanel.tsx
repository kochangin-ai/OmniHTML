import type { DocState, EditOpKind } from '@omnihtml/shared';

const VERB: Record<EditOpKind, string> = {
  replace_text: 'Edited text',
  replace_inline: 'Edited text',
  set_attr: 'Changed attribute',
  set_style: 'Changed style',
  remove: 'Deleted',
  duplicate: 'Duplicated',
  move: 'Moved',
  reparent: 'Moved',
  unwrap: 'Ungrouped',
  wrap: 'Grouped',
  replace_data: 'Edited data',
  replace_literal: 'Edited script value',
  set_rule: 'Changed style',
  set_attrs: 'Changed attributes',
  set_styles: 'Changed style',
  insert_html: 'Added',
  insert_sample: 'Added',
  set_effect: 'Changed effect',
  retag: 'Changed type',
  replace_outer: 'Changed type',
  batch: 'Changed',
};

export function HistoryPanel({ state, onSelect, onUndo, onRedo }: {
  state: DocState; onSelect(id: string): void; onUndo(): void; onRedo(): void;
}) {
  const items = state.history;
  return (
    <div className="history">
      <div className="history-actions">
        <button type="button" className="ghost" onClick={onUndo} disabled={!state.canUndo}>↶ Undo</button>
        <button type="button" className="ghost" onClick={onRedo} disabled={!state.canRedo}>↷ Redo</button>
      </div>
      {items.length === 0 ? <p className="note">No edits yet. Every change you make shows up here, newest first.</p> : (
        <ol className="history-list">
          {items.map((h, i) => ({ h, i })).reverse().map(({ h, i }) => (
            <li key={`${h.ts}-${i}`} className={i >= state.cursor ? 'undone' : ''}>
              <button type="button" onClick={() => onSelect(h.id)}>
                <strong>{VERB[h.kind]}</strong>
                <span className="muted">{h.label}</span>
                {h.quote && <span className="quote">“{h.quote}”</span>}
                <time className="muted">{new Date(h.ts).toLocaleTimeString()}</time>
              </button>
            </li>
          ))}
        </ol>
      )}
      <p className="note small">Saved versions are backed up before each save in <code>~/.omnihtml/backups</code>.</p>
    </div>
  );
}
