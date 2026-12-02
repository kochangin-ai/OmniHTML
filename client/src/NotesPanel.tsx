import { useEffect, useState } from 'react';
import type { ElementId, NoteView } from '@omnihtml/shared';

const STATE: Record<NoteView['state'], string> = {
  waiting: 'Next message',
  held: 'Held',
  sent: 'Sent',
  done: 'Done',
};
const STATE_TIP: Record<NoteView['state'], string> = {
  waiting: 'Goes with your next message to the agent',
  held: 'Kept back: press Send to let it go',
  sent: 'The agent was told',
  done: 'Its element changed after the agent was told',
};

interface Props {
  notes: NoteView[];
  /** Notes go to the agent only with Attach to agent on. */
  attached: boolean;
  onSelect(id: ElementId): void;
  onText(note: string, text: string): void;
  onHold(note: string, held: boolean): void;
  onRemove(note: string): void;
}

/** The notes left on this page for the agent: waiting ones go with the next message to it. */
export function NotesPanel({ notes, attached, onSelect, onText, onHold, onRemove }: Props) {
  return (
    <div className="notes">
      <p className="note">
        {notes.length ? 'Waiting notes go with your next message to the agent, each with the code of its element.' : 'No notes yet. Pick an element and press 💬 in its bar to leave one for the agent.'}
        {!attached && ' Turn on Attach to agent for them to go.'}
      </p>
      {notes.length > 0 && (
        <ol className="notes-list">
          {notes.map((n, i) => <NoteRow key={n.note} n={n} num={i + 1} onSelect={onSelect} onText={onText} onHold={onHold} onRemove={onRemove} />)}
        </ol>
      )}
    </div>
  );
}

function NoteRow({ n, num, onSelect, onText, onHold, onRemove }: { n: NoteView; num: number } & Omit<Props, 'notes' | 'attached'>) {
  const [text, setText] = useState(n.text);
  useEffect(() => setText(n.text), [n.text]);
  const open = n.state === 'waiting' || n.state === 'held';
  return (
    <li className={`note-row ${n.state}`}>
      <button type="button" className="note-num" title={n.id ? 'Select its element' : 'Its element is not found'} disabled={!n.id} onClick={() => n.id && onSelect(n.id)}>{num}</button>
      <div className="note-main">
        <textarea
          rows={2} value={text} aria-label={`Note ${num}`}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); (e.target as HTMLTextAreaElement).blur(); } }}
          onBlur={() => { if (text.trim() && text !== n.text) onText(n.note, text); else setText(n.text); }}
        />
        <div className="note-meta">
          <span className="note-where">{n.where}</span>
          <span className={`note-state ${n.state}`} title={STATE_TIP[n.state]}>{STATE[n.state]}</span>
          {open && <button type="button" className="note-act" onClick={() => onHold(n.note, n.state === 'waiting')}>{n.state === 'waiting' ? 'Hold' : 'Send'}</button>}
          <button type="button" className="note-act" aria-label={`Delete note ${num}`} title="Delete" onClick={() => onRemove(n.note)}>✕</button>
        </div>
      </div>
    </li>
  );
}
