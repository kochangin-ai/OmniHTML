import { useEffect, useRef, useState } from 'react';
import type { SampleKind } from '@omnihtml/shared';

export type AddKind = 'heading' | 'text' | 'button' | 'image' | 'divider' | 'item' | SampleKind;

const ITEMS: { kind: AddKind; icon: string; label: string; hint: string }[] = [
  { kind: 'heading', icon: 'H', label: 'Heading', hint: 'A title for a section' },
  { kind: 'text', icon: '¶', label: 'Text', hint: 'A paragraph' },
  { kind: 'image', icon: '🖼', label: 'Image', hint: 'From your computer' },
  { kind: 'button', icon: '▭', label: 'Button', hint: 'A link that looks like a button' },
  { kind: 'item', icon: '•', label: 'List item', hint: 'Next item in this list' },
  { kind: 'divider', icon: '—', label: 'Divider', hint: 'A line between sections' },
];

/** Ready-made pieces: the numbers are chosen before adding and stay editable after. */
const CHART_ITEMS: { kind: SampleKind; icon: string; label: string; hint: string }[] = [
  { kind: 'bar', icon: '▮', label: 'Bar chart…', hint: 'Bars from numbers, or two side by side' },
  { kind: 'line', icon: '⟋', label: 'Line chart…', hint: 'How a number changes over time' },
  { kind: 'hbar', icon: '☰', label: 'Ranking bars…', hint: 'Items compared by length' },
  { kind: 'donut', icon: '◔', label: 'Donut chart…', hint: 'Parts of a whole' },
  { kind: 'progress', icon: '▬', label: 'Progress bars…', hint: 'How far along, in percent' },
];
const BLOCK_ITEMS: { kind: SampleKind; icon: string; label: string; hint: string }[] = [
  { kind: 'table', icon: '▦', label: 'Table…', hint: 'Choose the rows and columns' },
  { kind: 'stats', icon: '#', label: 'Number cards…', hint: 'Key numbers and how they changed' },
  { kind: 'cards', icon: '▤', label: 'Feature cards…', hint: 'An icon, a title and a sentence each' },
  { kind: 'timeline', icon: '⋮', label: 'Timeline…', hint: 'Steps or phases in order' },
  { kind: 'faq', icon: '?', label: 'Questions and answers…', hint: 'Answers that open on click' },
  { kind: 'callout', icon: '!', label: 'Callout…', hint: 'A note, tip or warning box' },
];

export const isSample = (kind: AddKind): kind is SampleKind => [...CHART_ITEMS, ...BLOCK_ITEMS].some((s) => s.kind === kind);

/** "+ Add": new elements go right after the selection (or at the end of the page). */
export function AddMenu({ onAdd, canItem, label = '+ Add', className = '' }: {
  onAdd(kind: AddKind): void; canItem: boolean; label?: string; className?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    addEventListener('mousedown', close);
    return () => removeEventListener('mousedown', close);
  }, [open]);
  const item = (i: { kind: AddKind; icon: string; label: string; hint: string }) => (
    <button key={i.kind} type="button" role="menuitem" onClick={() => { setOpen(false); onAdd(i.kind); }}>
      <span className="add-icon" aria-hidden>{i.icon}</span>
      <span><strong>{i.label}</strong><small>{i.hint}</small></span>
    </button>
  );
  return (
    <span className={`add-menu ${className}`} ref={ref}>
      <button type="button" title="Add an element after the selection" aria-expanded={open} onClick={() => setOpen((v) => !v)}>{label}</button>
      {open && (
        <span className="pop add-pop" role="menu">
          {ITEMS.filter((i) => i.kind !== 'item' || canItem).map(item)}
          <span className="add-group" role="presentation">Charts</span>
          {CHART_ITEMS.map(item)}
          <span className="add-group" role="presentation">Blocks</span>
          {BLOCK_ITEMS.map(item)}
        </span>
      )}
    </span>
  );
}
