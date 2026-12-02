import { useEffect, useState } from 'react';
import type { ElementInfo } from '@omnihtml/shared';
import { labelOf } from './api.ts';

const NAME = /^[^\s"'>/=\u0000-\u001f]+$/;

export function Inspector({ el, locked, visible, onSetAttr }: {
  el: ElementInfo | null; locked: boolean; visible: boolean; onSetAttr?(name: string, value: string | null): void;
}) {
  if (!el) return <aside className="inspector empty-note">Click anything in the document to inspect it.</aside>;
  const attrs = Object.entries(el.attrs);
  const editable = !!onSetAttr && el.can.style;
  return (
    <aside className="inspector">
      <h2><code>&lt;{el.tag}&gt;</code></h2>
      {/* Its name in the layers, when that says more than the tag. */}
      {labelOf(el) !== el.tag && <p className="muted">{labelOf(el)}</p>}
      <dl className="facts">
        <dt>Line</dt><dd>{el.line || '—'}</dd>
      </dl>
      <div className="flags">
        {locked && <span className="flag lock">🔒 Script-rendered</span>}
        {!visible && <span className="flag">Hidden right now</span>}
        <span className={`flag ${el.can.text || el.can.inline ? 'ok' : ''}`}>{el.can.text || el.can.inline ? 'Text editable' : 'No direct text'}</span>
        <span className={`flag ${el.can.structure ? 'ok' : ''}`}>{el.can.structure ? 'Movable' : 'Fixed in place'}</span>
      </div>
      {el.text && (
        <>
          <h3>Text</h3>
          <p className="text-preview">{el.text}</p>
        </>
      )}
      <h3>Attributes</h3>
      {attrs.length === 0 && !editable && <p className="muted">None</p>}
      <table className="attrs">
        <tbody>
          {attrs.map(([k, v]) => (
            <AttrRow key={`${el.id}-${k}`} name={k} value={v} readOnly={!editable || !!el.clipped?.includes(k) || k === 'style'} onSetAttr={onSetAttr} />
          ))}
        </tbody>
      </table>
      {editable && <NewAttr key={el.id} onAdd={(n, v) => onSetAttr!(n, v)} taken={attrs.map(([k]) => k)} />}
      {editable && <p className="muted small">Style is edited in the Design tab. Embedded images are replaced from the Design tab too.</p>}
    </aside>
  );
}

function AttrRow({ name, value, readOnly, onSetAttr }: { name: string; value: string; readOnly: boolean; onSetAttr?(name: string, value: string | null): void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <tr>
      <th>{name}</th>
      <td>
        {readOnly ? value : (
          <input
            className="attr-input" value={text} aria-label={`${name} value`}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setText(value); }}
            onBlur={() => { if (text !== value) onSetAttr?.(name, text); }}
          />
        )}
      </td>
      <td>{!readOnly && <button type="button" className="icon-btn" title={`Remove ${name}`} aria-label={`Remove ${name}`} onClick={() => onSetAttr?.(name, null)}>✕</button>}</td>
    </tr>
  );
}

function NewAttr({ onAdd, taken }: { onAdd(name: string, value: string): void; taken: string[] }) {
  const [name, setName] = useState('');
  const [value, setValue] = useState('');
  const n = name.trim().toLowerCase();
  const ok = NAME.test(n) && !taken.includes(n) && !/^on/.test(n) && n !== 'style';
  return (
    <form className="new-attr" onSubmit={(e) => { e.preventDefault(); if (ok) { onAdd(n, value); setName(''); setValue(''); } }}>
      <input placeholder="name" value={name} onChange={(e) => setName(e.target.value)} aria-label="New attribute name" />
      <input placeholder="value" value={value} onChange={(e) => setValue(e.target.value)} aria-label="New attribute value" />
      <button type="submit" className="ghost" disabled={!ok}>Add</button>
    </form>
  );
}
