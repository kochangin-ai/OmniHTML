// Turn an engine change into a patch the iframe can apply without reloading.
import type { Anchor, Patch } from '@omnihtml/shared';
import { renderRange } from './render.ts';
import { isDataBlock } from './rich.ts';
import type { Change, EditSession } from './session.ts';

export function patchFor(session: EditSession, change: Change): Patch {
  if (change.kind === 'reload') return { kind: 'reload' };
  if (change.kind === 'batch') {
    const patches = change.changes.map((c) => patchFor(session, c));
    return patches.some((p) => p.kind === 'reload') ? { kind: 'reload' } : { kind: 'batch', patches };
  }
  if (change.kind === 'remove') return { kind: 'remove', id: change.id };
  if (!session.has(change.id)) return { kind: 'reload' };
  const el = session.element(change.id);
  const node = session.nodes[el.index]!;
  // Scripts only run as the page loads, so new HTML that carries one (a chart sample) needs a fresh render.
  const from = el.index + (change.kind === 'content' ? 1 : 0);
  if (change.kind !== 'attrs' && change.kind !== 'move' && runsScript(session, from, el.index + el.size)) return { kind: 'reload' };
  switch (change.kind) {
    case 'content':
      return { kind: 'content', id: change.id, html: renderRange(session, el.inner.start, el.inner.end) };
    case 'attrs':
      return { kind: 'attrs', id: change.id, attrs: Object.fromEntries(node.attrs.map((a) => [a.name, a.value])) };
    case 'insert': {
      const at = anchorOf(session, el.index);
      if (!at) return { kind: 'reload' };
      // Carry the whitespace in front of the element, so inline layout matches a fresh load.
      let ws = el.start;
      while (ws > 0 && /\s/.test(session.source[ws - 1]!)) ws--;
      const lead = at.position === 'after' ? session.source.slice(ws, el.start) : '';
      return { kind: 'insert', id: change.id, html: lead + renderRange(session, el.start, el.end), at };
    }
    case 'move': {
      const at = anchorOf(session, el.index);
      return at ? { kind: 'move', id: change.id, at } : { kind: 'reload' };
    }
    case 'outer':
      return { kind: 'outer', id: change.id, html: renderRange(session, el.start, el.end) };
  }
}

/** Some element in [from, to) is a script that runs (not a JSON data block). */
function runsScript(session: EditSession, from: number, to: number): boolean {
  return session.elements.slice(from, to).some((e) => e.tagName === 'script' && !isDataBlock(session.doc, e));
}

/** A positioned neighbour to insert next to: previous sibling, else next sibling, else the parent. */
function anchorOf(session: EditSession, index: number): Anchor | null {
  const node = session.nodes[index]!;
  const siblings = node.parentNode?.childNodes ?? [];
  const at = siblings.indexOf(node);
  const idOf = (n: unknown) => {
    const i = session.nodes.indexOf(n as (typeof session.nodes)[number]);
    return i >= 0 ? session.idAt(i) : null;
  };
  for (let i = at - 1; i >= 0; i--) {
    const id = 'tagName' in siblings[i]! ? idOf(siblings[i]) : null;
    if (id) return { id, position: 'after' };
  }
  for (let i = at + 1; i < siblings.length; i++) {
    const id = 'tagName' in siblings[i]! ? idOf(siblings[i]) : null;
    if (id) return { id, position: 'before' };
  }
  const parent = idOf(node.parentNode);
  return parent ? { id: parent, position: 'append' } : null;
}
