// Which sections of the design panel are folded, by title: one list for all of them, kept across
// selections and visits, as panels in design tools keep theirs.
import { useSyncExternalStore } from 'react';

const KEY = 'omni.folded';

const read = (): Set<string> => {
  try { return new Set(JSON.parse(localStorage.getItem(KEY) ?? '[]') as string[]); } catch { return new Set(); }
};

let folded = read();
const listeners = new Set<() => void>();

function set(next: Set<string>): void {
  folded = next;
  try { localStorage.setItem(KEY, JSON.stringify([...next])); } catch { /* not remembered */ }
  for (const l of listeners) l();
}

/** Every section title, for folding them all at once. */
export const SECTIONS = ['Table', 'Content', 'Image', 'Link', 'Screen width', 'Text', 'Fill', 'Box', 'Size and position', 'Align', 'Overlap', 'Structure', 'Layout', 'Animation', 'Custom styles'];

/** Whether a section is open, and turning it: with all, every section goes the same way. */
export function useFold(title: string): [boolean, (all: boolean) => void] {
  const now = useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => folded);
  const open = !now.has(title);
  const toggle = (all: boolean) => {
    const next = new Set(folded);
    for (const t of all ? SECTIONS : [title]) if (open) next.add(t); else next.delete(t);
    set(next);
  };
  return [open, toggle];
}
