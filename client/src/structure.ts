// What sits inside what: the steps that make sense for the selected elements, as engine moves.
import type { EditOp, ElementId, ElementInfo, PlacedMove } from '@omnihtml/shared';
import { hintOf } from './api.ts';

export type StructureCommand = 'out' | 'top' | 'into' | 'ungroup';

export interface StructureStep {
  cmd: StructureCommand;
  label: string;
  note: string;
  keys?: string;
  moves: PlacedMove[];
  unwrap: ElementId | null;
  /** Pulled out of its box by dragging: it lands in the flow, and the move made by hand goes. */
  pulled?: boolean;
}

/** Elements that mean nothing outside their parent. */
const NEEDS_PARENT = new Set([
  'li', 'dt', 'dd', 'tr', 'td', 'th', 'thead', 'tbody', 'tfoot', 'caption', 'col', 'colgroup', 'figcaption', 'summary',
  'legend', 'option', 'optgroup', 'source', 'track', 'area', 'html', 'head', 'body', 'title', 'meta', 'link', 'style', 'script', 'base',
]);
/** Parents that only take particular children. */
const STRICT = new Set(['ul', 'ol', 'dl', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'select', 'optgroup', 'picture', 'colgroup', 'svg']);
/** Plain boxes: things can go into them, and taking them away leaves their contents standing. */
const CONTAINERS = new Set(['div', 'section', 'article', 'aside', 'main', 'header', 'footer', 'nav', 'figure', 'g']);

const nameOf = (e: ElementInfo) => e.tag + hintOf(e);
const atPageLevel = (e: ElementInfo | null) => !e || e.tag === 'body' || e.tag === 'html';

function chainOf(el: ElementInfo, byId: ReadonlyMap<ElementId, ElementInfo>): ElementInfo[] {
  const out: ElementInfo[] = [];
  for (let e = el.parent ? byId.get(el.parent) : undefined; e; e = e.parent ? byId.get(e.parent) : undefined) out.push(e);
  return out;
}

/** The element can leave its parent for wherever the parent itself sits. */
function canLeave(el: ElementInfo, byId: ReadonlyMap<ElementId, ElementInfo>): boolean {
  const parent = el.parent ? byId.get(el.parent) ?? null : null;
  if (!el.can.structure || NEEDS_PARENT.has(el.tag) || atPageLevel(parent) || !parent!.can.structure || STRICT.has(parent!.tag)) return false;
  const holder = parent!.parent ? byId.get(parent!.parent) : undefined;
  return !holder || !STRICT.has(holder.tag);
}

/** els: the selection, in document order. */
export function structureSteps(els: ElementInfo[], byId: ReadonlyMap<ElementId, ElementInfo>): StructureStep[] {
  if (!els.length) return [];
  const steps: StructureStep[] = [];
  const last = [...els].reverse(); // the last one goes first, so they arrive in the same order
  if (els.every((e) => canLeave(e, byId))) {
    const parents = new Set(els.map((e) => e.parent));
    const parent = byId.get(els[0]!.parent!)!;
    steps.push({
      cmd: 'out', label: parents.size === 1 ? `Move out of ${nameOf(parent)}` : 'Move out of their parents', note: 'One level up, right after it', keys: 'Alt+←',
      moves: last.map((e) => ({ id: e.id, target: e.parent!, position: 'after' })), unwrap: null,
    });
    const tops = els.map((e) => chainOf(e, byId).find((a) => atPageLevel(a.parent ? byId.get(a.parent) ?? null : null)));
    const free = els.every((e) => !chainOf(e, byId).some((a) => a.tag === 'svg' || STRICT.has(a.tag)));
    if (free && tops.every((t, i) => t && t.id !== els[i]!.parent)) {
      steps.push({
        cmd: 'top', label: 'Move to the page level', note: 'Out of every box around it',
        moves: last.map((e) => ({ id: e.id, target: tops[els.indexOf(e)]!.id, position: 'after' })), unwrap: null,
      });
    }
  }
  if (els.length > 1) return steps;
  const el = els[0]!;
  const parent = el.parent ? byId.get(el.parent) : undefined;
  const prev = parent ? byId.get(parent.children[parent.children.indexOf(el.id) - 1] ?? '') : undefined;
  if (el.can.structure && !NEEDS_PARENT.has(el.tag) && prev && prev.can.structure && CONTAINERS.has(prev.tag)) {
    steps.push({ cmd: 'into', label: `Move into ${nameOf(prev)}`, note: 'Into the box just above it', keys: 'Alt+→', moves: [{ id: el.id, target: prev.id, position: 'append' }], unwrap: null });
  }
  if (el.can.structure && CONTAINERS.has(el.tag) && el.children.length && !(parent && STRICT.has(parent.tag))) {
    steps.push({ cmd: 'ungroup', label: `Ungroup ${nameOf(el)}`, note: 'Removes this box, keeps what is inside', moves: [], unwrap: el.id });
  }
  return steps;
}

/** els: the selection, in document order. Moves that bring them side by side, then the group around them. */
export function groupOps(els: ElementInfo[], byId: ReadonlyMap<ElementId, ElementInfo>, style: string | null): EditOp[] | null {
  const first = els[0], last = els[els.length - 1];
  if (!first || !last || els.length < 2) return null;
  const parent = first.parent ? byId.get(first.parent) : undefined;
  if (parent && STRICT.has(parent.tag)) return null;
  if (!els.every((e) => e.parent === first.parent && e.can.structure && !NEEDS_PARENT.has(e.tag))) return null;
  const moves = els.slice(1).map((e, i) => ({ kind: 'move' as const, id: e.id, target: els[i]!.id, position: 'after' as const }));
  return [...moves, { kind: 'wrap', id: first.id, target: last.id, style }];
}

/** "main > section.card": where the element sits, for the design panel. */
export const whereIs = (el: ElementInfo, byId: ReadonlyMap<ElementId, ElementInfo>) =>
  chainOf(el, byId).filter((e) => !['html', 'body'].includes(e.tag)).reverse().map(nameOf).join(' › ') || 'the page';
