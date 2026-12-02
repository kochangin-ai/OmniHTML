// What the user changed by hand in the visual editor since the agent was last told. The agent only
// reads the file: without this it would not know a heading was just retyped, and could write over it.
// Edits are found from the edit history (which elements each step touched, undone steps too) and
// shown as each element was then and is now; ids stay the same within one editing session.
// A few are told one by one; many are told by the boxes they are in, so the message stays short.

import type { ElementId } from '@omnihtml/shared';

interface ChangeLike { id: ElementId; changes?: ChangeLike[] }
interface EntryLike { op: { kind: string }; forward: ChangeLike; diff: unknown; ts: number; label: string }
interface ElementLike { start: number; end: number; tagName: string; parent: number | null; depth: number }
/** The parts of a server EditSession read here. */
export interface SessionLike {
  readonly source: string;
  readonly history: readonly EntryLike[];
  readonly cursor: number;
  readonly ids: readonly ElementId[];
  readonly elements: readonly ElementLike[];
  /** parse5 nodes, aligned with elements: their attributes name a box. */
  readonly nodes: readonly unknown[];
}

/** The document as it was when the agent was last told. */
export interface Mark {
  session: SessionLike;
  source: string;
  ranges: Map<ElementId, [number, number]>;
  /** Each element's parent then: a deleted one is told under the box it was in. */
  parents: Map<ElementId, ElementId | null>;
  /** Applied history steps then, with what they changed: a step typed on since has a new one. */
  applied: Map<EntryLike, unknown>;
}

export interface HumanEdit {
  id: ElementId;
  /** What was done: "Edited text", "Deleted"… */
  what: string;
  tag: string;
  /** How the editor names the element: "h2 #1 · under “Plans”". */
  label: string;
  /** 1-based line where it is now, or where it was when it is gone. */
  line: number;
  before: string | null;
  after: string | null;
}

/** The words the History tab uses. */
const VERB: Record<string, string> = {
  replace_text: 'Edited text', replace_inline: 'Edited text', set_attr: 'Changed an attribute', set_attrs: 'Changed attributes',
  set_style: 'Changed style', set_styles: 'Changed style', set_rule: 'Changed style', set_effect: 'Changed an effect',
  remove: 'Deleted', duplicate: 'Duplicated', move: 'Moved', reparent: 'Moved', wrap: 'Grouped', unwrap: 'Ungrouped',
  replace_data: 'Edited data', replace_literal: 'Edited a script value', insert_html: 'Added', insert_sample: 'Added',
  retag: 'Changed type', replace_outer: 'Changed type', batch: 'Changed',
};

/** Told one by one up to here; past it, by box. About 2K tokens: small beside a Claude Code turn. */
const DETAIL_MAX = 10;
const DETAIL_BUDGET = 6000;
const MAX_BOXES = 10;
/** Of an edited element's code, this much either side of the change. */
const CONTEXT = 40;
const MAX_SNIPPET = 240;

const rangesOf = (s: SessionLike) => new Map(s.ids.map((id, i) => [id, [s.elements[i]!.start, s.elements[i]!.end] as [number, number]]));
const lineAt = (text: string, offset: number) => text.slice(0, offset).split('\n').length;

/** Where things stand now: the next edits are counted from here. */
export function markOf(s: SessionLike): Mark {
  return {
    session: s, source: s.source, ranges: rangesOf(s),
    parents: new Map(s.ids.map((id, i) => { const p = s.elements[i]!.parent; return [id, p === null ? null : s.ids[p]!]; })),
    applied: new Map(s.history.slice(0, s.cursor).map((e) => [e, e.diff])),
  };
}

const idsOf = (c: ChangeLike): ElementId[] => [c.id, ...(c.changes ?? []).flatMap(idsOf)];

/**
 * The elements changed since the mark, each once, in the order they were last touched. Nothing when
 * the session is another one: the file was read again, and what changed it was not the user here.
 */
export function editsSince(mark: Mark, s: SessionLike): HumanEdit[] {
  if (mark.session !== s) return [];
  const applied = s.history.slice(0, s.cursor);
  const now = new Set(applied);
  // Done since, typed on since, or undone since.
  const touched = [
    ...[...mark.applied].filter(([e]) => !now.has(e)).map(([e]) => e),
    ...applied.filter((e) => mark.applied.get(e) !== e.diff),
  ];
  const last = new Map<ElementId, EntryLike>();
  for (const e of touched.sort((a, b) => a.ts - b.ts)) for (const id of idsOf(e.forward)) { last.delete(id); last.set(id, e); }
  const ranges = rangesOf(s);
  const out: HumanEdit[] = [];
  for (const [id, e] of last) {
    const was = mark.ranges.get(id), is = ranges.get(id);
    const before = was ? mark.source.slice(was[0], was[1]) : null;
    const after = is ? s.source.slice(is[0], is[1]) : null;
    if (before === after) continue;
    const i = s.ids.indexOf(id);
    out.push({
      id,
      what: !after ? 'Deleted' : !before ? 'Added' : VERB[e.op.kind] ?? 'Changed',
      tag: i >= 0 ? s.elements[i]!.tagName : /^<([a-zA-Z][\w-]*)/.exec(before ?? '')?.[1]?.toLowerCase() ?? '?',
      label: e.label,
      line: is ? lineAt(s.source, is[0]) : lineAt(mark.source, was![0]),
      before, after,
    });
  }
  return out;
}

/** Before and after with what they share cut down to a little either side of the change. */
export function closeUp(before: string, after: string): [string, string] {
  let p = 0;
  while (p < before.length && p < after.length && before[p] === after[p]) p++;
  let q = 0;
  while (q < before.length - p && q < after.length - p && before[before.length - 1 - q] === after[after.length - 1 - q]) q++;
  const from = Math.max(0, p - CONTEXT);
  const cut = (t: string) => {
    const to = Math.min(t.length, t.length - q + CONTEXT);
    let piece = t.slice(from, to);
    if (piece.length > MAX_SNIPPET) piece = `${piece.slice(0, MAX_SNIPPET)}…`;
    return `${from > 0 ? '…' : ''}${piece}${to < t.length ? '…' : ''}`;
  };
  return [cut(before), cut(after)];
}

const short = (t: string) => (t.length > MAX_SNIPPET ? `${t.slice(0, MAX_SNIPPET)}…` : t);

/** One edit, with how the element was and is. */
function detail(e: HumanEdit, n: number): string {
  // The label starts with the tag ("p #2 · under “Plans”"): it is said once.
  const name = `<${e.tag}>${e.label.startsWith(e.tag) ? e.label.slice(e.tag.length) : ` ${e.label}`}`;
  const head = `${n}. ${e.what}: ${name}, ${e.after === null ? 'was at' : 'now at'} line ${e.line}`;
  if (e.before !== null && e.after !== null) {
    const [b, a] = closeUp(e.before, e.after);
    return `${head}\n   before: ${b}\n   after:  ${a}`;
  }
  return `${head}\n   ${e.after === null ? 'was' : 'is'}: ${short(e.after ?? e.before ?? '')}`;
}

/** A box as the code reads: `<section id="features">`, `<div class="card">`. */
function boxName(s: SessionLike, i: number): string {
  const attrs = (s.nodes[i] as { attrs?: { name: string; value: string }[] } | undefined)?.attrs ?? [];
  const id = attrs.find((a) => a.name === 'id')?.value;
  const cls = attrs.find((a) => a.name === 'class')?.value.trim().split(/\s+/)[0];
  return `<${s.elements[i]!.tagName}${id ? ` id="${id}"` : cls ? ` class="${cls}"` : ''}>`;
}

const PAGE = new Set(['html', 'head', 'body']);

/** Past too many boxes, a box that holds this many of them still becomes one: a cluster reads as one. */
const CLUSTER = 3;

/**
 * Many edits, by the boxes they are in: each edit starts in its own element (a deleted one in the box
 * it was in). While there are too many boxes, those that share the smallest box around them become
 * that box; after that, so do clusters (CLUSTER boxes or more in one), and lone edits stay as they are.
 * The page itself is never one: past that, the biggest boxes are told.
 */
function byBox(edits: HumanEdit[], mark: Mark, s: SessionLike): { index: number; edits: HumanEdit[] }[] {
  const indexOf = new Map(s.ids.map((id, i) => [id, i]));
  const home = (e: HumanEdit): number | null => {
    for (let id: ElementId | null | undefined = e.id; id; id = mark.parents.get(id)) {
      const i = indexOf.get(id);
      if (i !== undefined) return i;
    }
    return null;
  };
  const boxes = new Map<number, HumanEdit[]>();
  const loose: HumanEdit[] = [];
  for (const e of edits) {
    const i = home(e);
    if (i === null) loose.push(e); else boxes.set(i, [...(boxes.get(i) ?? []), e]);
  }
  const ancestors = (i: number) => { const out: number[] = []; for (let p = s.elements[i]!.parent; p !== null; p = s.elements[p]!.parent) out.push(p); return out; };
  for (;;) {
    // The deepest element, short of the page, that holds two boxes while there are too many, or
    // after that has CLUSTER of them side by side as its children: scattered edits stay apart.
    const tooMany = boxes.size > MAX_BOXES;
    const holds = new Map<number, number>();
    for (const i of boxes.keys()) for (const a of tooMany ? ancestors(i) : ancestors(i).slice(0, 1)) holds.set(a, (holds.get(a) ?? 0) + 1);
    const enough = tooMany ? 2 : CLUSTER;
    const pick = [...holds].filter(([a, n]) => n >= enough && !PAGE.has(s.elements[a]!.tagName))
      .sort(([a], [b]) => s.elements[b]!.depth - s.elements[a]!.depth || (s.elements[a]!.end - s.elements[a]!.start) - (s.elements[b]!.end - s.elements[b]!.start))[0];
    if (!pick) break;
    const [box] = pick;
    const merged = boxes.get(box) ?? [];
    for (const [i, list] of [...boxes]) if (i !== box && ancestors(i).includes(box)) { merged.push(...list); boxes.delete(i); }
    boxes.set(box, merged);
  }
  const out = [...boxes].map(([index, list]) => ({ index, edits: list }));
  if (loose.length) out.push({ index: -1, edits: loose });
  return out.sort((a, b) => b.edits.length - a.edits.length);
}

/** "Edited text ×6, Changed style ×3": the most done first. */
function kinds(edits: HumanEdit[]): string {
  const n = new Map<string, number>();
  for (const e of edits) n.set(e.what, (n.get(e.what) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1]).map(([w, k]) => (k > 1 ? `${w} ×${k}` : w)).join(', ');
}

/**
 * What the agent is told of the user's edits since the mark; null when there are none. saved: they
 * are in the file on disk.
 */
export function editsContext(file: string, mark: Mark, s: SessionLike, saved: boolean): string | null {
  const edits = editsSince(mark, s);
  if (!edits.length) return null;
  const head = `Since your last message, the user changed this file by hand in the OmniHTML visual editor${saved ? '; the changes are saved in the file' : '; they could NOT be saved, so the file on disk does not have them yet'}. Keep them unless asked to change them.`;
  const each = edits.map((e, i) => detail(e, i + 1));
  if (edits.length <= DETAIL_MAX && each.join('\n').length <= DETAIL_BUDGET) {
    return [`<omnihtml_user_edits file="${file}">`, head, ...each, '</omnihtml_user_edits>'].join('\n');
  }
  const boxes = byBox(edits, mark, s);
  const shown = boxes.slice(0, MAX_BOXES);
  const rest = boxes.slice(MAX_BOXES).reduce((n, b) => n + b.edits.length, 0);
  const lines = shown.map((b, n) => {
    if (b.index < 0) return `${n + 1}. Parts no longer in the page: ${b.edits.length} place(s) (${kinds(b.edits)})`;
    const el = s.elements[b.index]!;
    const where = `lines ${lineAt(s.source, el.start)}–${lineAt(s.source, Math.max(el.start, el.end - 1))}`;
    return `${n + 1}. ${boxName(s, b.index)} ${where}: ${b.edits.length} place(s) (${kinds(b.edits)})`;
  });
  return [
    `<omnihtml_user_edits file="${file}">`,
    head,
    `They are ${edits.length} places, too many to show one by one, so here they are by the part of the page they are in. Read those lines for the details.`,
    ...lines,
    ...(rest ? [`… and ${rest} more place(s) elsewhere in the page.`] : []),
    '</omnihtml_user_edits>',
  ].join('\n');
}
