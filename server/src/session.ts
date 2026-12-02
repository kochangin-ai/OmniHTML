import type { EditOp, ElementId } from '@omnihtml/shared';
import { EditError, applySplices, planOp } from './edit.ts';
import { indexSource, type SourceDoc, type SourceElement } from './source.ts';
import { effectsIndex } from './samples.ts';
import { overridesIndex } from './trace.ts';

/** What changed, in terms the live view can patch. */
export type Change =
  | { kind: 'content' | 'attrs' | 'remove' | 'insert' | 'move' | 'outer'; id: ElementId }
  | { kind: 'reload'; id: ElementId }
  | { kind: 'batch'; id: ElementId; changes: Change[] };

/** The smallest single replacement that turns one source into another. */
interface Diff {
  start: number;
  before: string;
  after: string;
}

/** Where an element sits in the tree, independent of ids: child positions from the root, with tags. */
export type Address = { i: number; tag: string }[];

export interface Entry {
  op: EditOp;
  diff: Diff;
  idsBefore: ElementId[];
  idsAfter: ElementId[];
  forward: Change;
  inverse: Change;
  ts: number;
  label: string;
  quote: string;
  coalesce?: string;
  /** Ops addressed by tree position, for replaying onto a newer version of the file. */
  address: Address;
  targetAddress?: Address;
  /** Batch: addresses of each sub-op's element (and move target) before the batch ran. */
  subAddresses?: { id: Address | null; target: Address | null }[];
}

export interface ApplyOptions {
  /** Consecutive ops with the same key within a short window become one undo step (slider drags, typing). */
  coalesce?: string;
  label?: string;
  quote?: string;
}

const COALESCE_MS = 2000;
const MAX_HISTORY = 500;

function diffOf(a: string, b: string): Diff {
  let p = 0;
  const max = Math.min(a.length, b.length);
  while (p < max && a.charCodeAt(p) === b.charCodeAt(p)) p++;
  let s = 0;
  while (s < max - p && a.charCodeAt(a.length - 1 - s) === b.charCodeAt(b.length - 1 - s)) s++;
  return { start: p, before: a.slice(p, a.length - s), after: b.slice(p, b.length - s) };
}

const forwardOf = (d: Diff, source: string) => source.slice(0, d.start) + d.after + source.slice(d.start + d.before.length);
const backwardOf = (d: Diff, source: string) => source.slice(0, d.start) + d.before + source.slice(d.start + d.after.length);

/** Ops that name a second element, which has to be found again when ops are replayed. */
export const hasTarget = (op: EditOp): op is Extract<EditOp, { kind: 'move' | 'reparent' | 'wrap' }> => op.kind === 'move' || op.kind === 'reparent' || op.kind === 'wrap';

function inverseOf(c: Change): Change {
  switch (c.kind) {
    case 'remove': return { kind: 'insert', id: c.id };
    case 'insert': return { kind: 'remove', id: c.id };
    case 'batch': return { kind: 'batch', id: c.id, changes: c.changes.map(inverseOf).reverse() };
    default: return c;
  }
}

/**
 * An open document plus ephemeral element ids (D2) and its edit history.
 *
 * Ids live only in memory. After every edit the source is re-parsed and ids are
 * carried over by the structural change the op is known to make. If the new
 * parse does not have exactly the expected shape, the edit is rejected and the
 * source is left untouched. Undo and redo restore earlier sources exactly, with
 * the ids they had.
 */
export class EditSession {
  #doc: SourceDoc;
  #ids: ElementId[];
  #byId = new Map<ElementId, number>();
  #next = 0;
  #history: Entry[] = [];
  #cursor = 0;

  constructor(source: string) {
    this.#doc = indexSource(source);
    this.#ids = this.#doc.elements.map(() => this.#fresh());
    this.#reindex();
  }

  get source(): string {
    return this.#doc.source;
  }

  get elements(): readonly SourceElement[] {
    return this.#doc.elements;
  }

  get doc(): SourceDoc {
    return this.#doc;
  }

  /** parse5 nodes aligned with elements. */
  get nodes(): SourceDoc['nodes'] {
    return this.#doc.nodes;
  }

  get ids(): readonly ElementId[] {
    return this.#ids;
  }

  get history(): readonly Entry[] {
    return this.#history;
  }

  /** Number of applied history entries; entries from here on can be redone. */
  get cursor(): number {
    return this.#cursor;
  }

  idAt(index: number): ElementId {
    const id = this.#ids[index];
    if (id === undefined) throw new RangeError(`no element at ${index}`);
    return id;
  }

  has(id: ElementId): boolean {
    return this.#byId.has(id);
  }

  element(id: ElementId): SourceElement {
    const i = this.#byId.get(id);
    if (i === undefined) throw new EditError(`unknown element ${id}`);
    return this.#doc.elements[i]!;
  }

  /** Apply an op; returns what changed, or null when it changed nothing. */
  apply(op: EditOp, opts: ApplyOptions = {}): Change | null {
    if (op.kind === 'batch') return this.#applyBatch(op, opts);
    const r = this.#compute(op);
    if (!r) return null;
    const address = this.addressOf(op.id);
    const targetAddress = hasTarget(op) ? this.addressOf(op.target) : undefined;
    const before = this.#doc.source;
    const idsBefore = this.#ids;
    this.#commit(r.next, r.ids);
    this.#record({ op, before, idsBefore, forward: r.forward, address, targetAddress, opts });
    return r.forward;
  }

  /** Several ops as one history entry; all or nothing. */
  #applyBatch(op: Extract<EditOp, { kind: 'batch' }>, opts: ApplyOptions): Change | null {
    const startDoc = this.#doc, startIds = this.#ids;
    const scopeId = this.has(op.id) ? op.id : null;
    // Strictly inside the scope element, in the document as it is now (scope may have shifted).
    const inside = (id: string) => {
      if (!scopeId || !this.has(scopeId) || !this.has(id)) return false;
      const sc = this.element(scopeId), e = this.element(id);
      return e.index > sc.index && e.index < sc.index + sc.size;
    };
    const subAddresses = op.ops.map((o) => ({
      id: o.id !== '$last' && this.has(o.id) ? this.addressOf(o.id) : null,
      target: hasTarget(o) && this.has(o.target) ? this.addressOf(o.target) : null,
    }));
    let inScope = scopeId !== null;
    const changes: Change[] = [];
    let last: ElementId | null = null;
    try {
      for (const sub of op.ops) {
        if (sub.kind === 'batch') throw new EditError('batches cannot nest');
        const resolved = { ...sub, id: sub.id === '$last' ? last! : sub.id } as EditOp;
        if (hasTarget(resolved) && resolved.target === '$last') resolved.target = last!;
        if (!resolved.id) throw new EditError('nothing was inserted before "$last"');
        const intoScope = resolved.id === scopeId && resolved.kind === 'insert_html' && (resolved.position === 'append' || resolved.position === 'prepend');
        if (!(inside(resolved.id) || intoScope) || (hasTarget(resolved) && !inside(resolved.target))) inScope = false;
        const r = this.#compute(resolved);
        if (!r) continue;
        this.#commit(r.next, r.ids);
        changes.push(r.forward);
        if (r.forward.kind === 'insert') last = r.forward.id;
      }
    } catch (e) {
      this.#commit(startDoc, startIds);
      throw e;
    }
    if (!changes.length) return null;
    // Everything happened inside one element: re-render just that element in the view.
    const forward: Change = inScope && this.has(op.id) ? { kind: 'content', id: op.id } : { kind: 'batch', id: op.id, changes };
    this.#record({ op, before: startDoc.source, idsBefore: startIds, forward, address: scopeId ? this.#addressIn(startDoc, startIds, op.id) : [], subAddresses, opts });
    return forward;
  }

  #commit(doc: SourceDoc, ids: ElementId[]): void {
    this.#doc = doc;
    this.#ids = ids;
    this.#reindex();
  }

  /** Address of an id in an earlier version of the document. */
  #addressIn(doc: SourceDoc, ids: ElementId[], id: ElementId): Address {
    const saved = { doc: this.#doc, ids: this.#ids };
    this.#commit(doc, ids);
    try { return this.addressOf(id); } finally { this.#commit(saved.doc, saved.ids); }
  }

  /** Plan and validate one op against the current document, without changing anything. */
  #compute(op: EditOp): { next: SourceDoc; ids: ElementId[]; forward: Change } | null {
    const splices = planOp(this.#doc, op, (id) => this.element(id));
    if (splices.length === 0) return null;
    const next = indexSource(applySplices(this.#doc.source, splices));
    if (next.elements.some((e) => e.displaced) && !this.#doc.elements.some((e) => e.displaced)) {
      throw new EditError(`${op.kind} made the parser reorder elements`);
    }
    const ids = this.#remap(op, next);
    if (op.kind === 'insert_html' || op.kind === 'insert_sample') this.#checkInsert(op, next, ids);
    if (op.kind === 'retag' || op.kind === 'replace_outer') this.#checkReplace(op, next, ids);
    if (op.kind === 'reparent' || op.kind === 'unwrap') this.#checkNesting(op, next, ids);
    if (op.kind === 'wrap') this.#checkWrap(op, next, ids);
    if (ids.length !== next.elements.length) {
      throw new EditError(`${op.kind} changed the parse unexpectedly (${ids.length} ids for ${next.elements.length} elements)`);
    }
    const el = this.element(op.id);
    const implied = this.#doc.implied + (op.kind === 'remove' ? -el.implied : op.kind === 'duplicate' ? el.implied : 0);
    if (next.implied !== implied) throw new EditError(`${op.kind} changed parser-implied structure`);
    // Same bytes and same ids: nothing happened. (Swapping two identical siblings keeps the bytes but moves ids.)
    if (next.source === this.#doc.source && ids.every((id, i) => id === this.#ids[i])) return null;
    return { next, ids, forward: this.#changeOf(op, ids, next) };
  }

  undo(): Change | null {
    if (this.#cursor === 0) return null;
    const e = this.#history[--this.#cursor]!;
    this.#restore(backwardOf(e.diff, this.#doc.source), e.idsBefore);
    return e.inverse;
  }

  redo(): Change | null {
    if (this.#cursor >= this.#history.length) return null;
    const e = this.#history[this.#cursor++]!;
    this.#restore(forwardOf(e.diff, this.#doc.source), e.idsAfter);
    return e.forward;
  }

  /** Tree position of an element, for finding "the same" element in another version of the file. */
  addressOf(id: ElementId): Address {
    const out: Address = [];
    for (let i: number | null = this.element(id).index; i !== null; i = this.#doc.elements[i]!.parent) {
      const el = this.#doc.elements[i]!;
      const siblings = el.parent === null ? this.#doc.elements.filter((e) => e.parent === null).map((e) => e.index) : this.#doc.elements[el.parent]!.children;
      out.unshift({ i: siblings.indexOf(i), tag: el.tagName });
    }
    return out;
  }

  resolve(address: Address): ElementId | null {
    let candidates = this.#doc.elements.filter((e) => e.parent === null).map((e) => e.index);
    let found: number | null = null;
    for (const step of address) {
      const i = candidates[step.i];
      if (i === undefined || this.#doc.elements[i]!.tagName !== step.tag) return null;
      found = i;
      candidates = this.#doc.elements[i]!.children;
    }
    return found === null ? null : this.idAt(found);
  }

  #record(r: { op: EditOp; before: string; idsBefore: ElementId[]; forward: Change; address: Address; targetAddress?: Address; subAddresses?: Entry['subAddresses']; opts: ApplyOptions }): void {
    const now = Date.now();
    const last = this.#history[this.#cursor - 1];
    this.#history.length = this.#cursor; // a new edit drops the redo tail
    if (r.opts.coalesce && last && last.coalesce === r.opts.coalesce && this.#cursor === this.#history.length && now - last.ts < COALESCE_MS) {
      const original = backwardOf(last.diff, r.before);
      last.diff = diffOf(original, this.#doc.source);
      last.idsAfter = this.#ids;
      last.ts = now;
      last.op = r.op;
      return;
    }
    this.#history.push({
      op: r.op,
      diff: diffOf(r.before, this.#doc.source),
      idsBefore: r.idsBefore,
      idsAfter: this.#ids,
      forward: r.forward,
      inverse: inverseOf(r.forward),
      ts: now,
      label: r.opts.label ?? r.op.kind,
      quote: r.opts.quote ?? '',
      coalesce: r.opts.coalesce,
      address: r.address,
      targetAddress: r.targetAddress,
      subAddresses: r.subAddresses,
    });
    if (this.#history.length > MAX_HISTORY) this.#history.shift();
    this.#cursor = this.#history.length;
  }

  #restore(source: string, ids: ElementId[]): void {
    const doc = indexSource(source);
    if (doc.elements.length !== ids.length) throw new EditError('history is out of step with the document');
    this.#doc = doc;
    this.#ids = ids;
    this.#reindex();
  }

  #changeOf(op: EditOp, idsAfter: ElementId[], next: SourceDoc): Change {
    switch (op.kind) {
      case 'replace_text':
      case 'replace_inline':
        return { kind: 'content', id: op.id };
      case 'set_attr':
      case 'set_style':
        return { kind: 'attrs', id: op.id };
      case 'remove':
        return { kind: 'remove', id: op.id };
      case 'duplicate': {
        const el = this.element(op.id);
        return { kind: 'insert', id: idsAfter[el.index + el.size]! };
      }
      case 'move':
      case 'reparent':
        return { kind: 'move', id: op.id };
      case 'wrap':
        return { kind: 'reload', id: idsAfter[this.element(op.id).index]! };
      case 'unwrap': {
        // What was inside takes its place; an empty element leaves its parent.
        const el = this.element(op.id);
        return { kind: 'reload', id: idsAfter[el.size > 1 ? el.index : el.parent ?? 0]! };
      }
      case 'replace_data':
      case 'replace_literal':
        // Scripts read their data when the page loads: re-render.
        return { kind: 'reload', id: op.id };
      case 'set_attrs':
      case 'set_styles':
        return { kind: 'attrs', id: op.id };
      case 'retag':
      case 'replace_outer':
        return { kind: 'outer', id: op.id };
      case 'batch':
        return { kind: 'reload', id: op.id };
      case 'insert_html':
      case 'insert_sample':
        return { kind: 'insert', id: idsAfter[this.#insertIndex(op)]! };
      case 'set_rule': {
        const sheet = idsAfter[overridesIndex(next)]!;
        return { kind: overridesIndex(this.#doc) >= 0 ? 'content' : 'insert', id: sheet };
      }
      case 'set_effect': {
        // The element's attributes, and the sheet that holds the effects' CSS (new, changed or gone).
        const was = effectsIndex(this.#doc), now = effectsIndex(next);
        const css = (d: SourceDoc, i: number) => d.source.slice(d.elements[i]!.inner.start, d.elements[i]!.inner.end);
        const sheet: Change | null = now < 0 ? (was >= 0 ? { kind: 'remove', id: this.#ids[was]! } : null)
          : was < 0 ? { kind: 'insert', id: idsAfter[now]! }
          : css(this.#doc, was) === css(next, now) ? null : { kind: 'content', id: idsAfter[now]! };
        return sheet ? { kind: 'batch', id: op.id, changes: [{ kind: 'attrs', id: op.id }, sheet] } : { kind: 'attrs', id: op.id };
      }
    }
  }

  /** Expected id list after op, in the new document's pre-order. */
  #remap(op: EditOp, next: SourceDoc): ElementId[] {
    const ids = this.#ids;
    const el = this.element(op.id);
    const block = ids.slice(el.index, el.index + el.size);
    const before = ids.slice(0, el.index);
    const after = ids.slice(el.index + el.size);
    switch (op.kind) {
      case 'replace_text':
      case 'set_attr':
      case 'set_style':
      case 'replace_data':
      case 'replace_literal':
      case 'set_attrs':
      case 'set_styles':
      case 'retag':
      case 'batch':
        return [...ids];
      case 'replace_outer': {
        // The new root keeps the element's id; its contents are new.
        const fresh = next.elements.length - (before.length + 1 + after.length);
        if (fresh < 0) return [];
        return [...before, ids[el.index]!, ...Array.from({ length: fresh }, () => this.#fresh()), ...after];
      }
      case 'insert_html':
      case 'insert_sample': {
        const added = next.elements.length - ids.length;
        if (added < 1) return [];
        const at = this.#insertIndex(op);
        return [...ids.slice(0, at), ...Array.from({ length: added }, () => this.#fresh()), ...ids.slice(at)];
      }
      case 'set_rule': {
        if (overridesIndex(this.#doc) >= 0) return [...ids];
        // A new <style> joined the head: give it an id at its position.
        const at = overridesIndex(next);
        return at < 0 ? [] : [...ids.slice(0, at), this.#fresh(), ...ids.slice(at)];
      }
      case 'set_effect': {
        // The effects sheet comes with the first effect and goes with the last.
        const was = effectsIndex(this.#doc), now = effectsIndex(next);
        if (was >= 0 && now < 0) return ids.filter((_, i) => i !== was);
        if (was < 0 && now >= 0) return [...ids.slice(0, now), this.#fresh(), ...ids.slice(now)];
        return [...ids];
      }
      case 'replace_inline': {
        // The element keeps its id; its inline children are new.
        const fresh = next.elements.length - (before.length + 1 + after.length);
        if (fresh < 0) return [];
        return [...before, ids[el.index]!, ...Array.from({ length: fresh }, () => this.#fresh()), ...after];
      }
      case 'remove':
        return [...before, ...after];
      case 'duplicate': {
        const copies = Array.from({ length: el.size }, () => this.#fresh());
        return [...before, ...block, ...copies, ...after];
      }
      case 'move': {
        const target = this.element(op.target);
        const rest = [...before, ...after];
        let at = rest.indexOf(ids[target.index]!);
        if (op.position === 'after') at += target.size;
        return [...rest.slice(0, at), ...block, ...rest.slice(at)];
      }
      case 'reparent': {
        const target = this.element(op.target);
        const rest = [...before, ...after];
        let at = rest.indexOf(ids[target.index]!);
        if (op.position !== 'before') {
          const holdsIt = el.index > target.index && el.index < target.index + target.size;
          at += target.size - (holdsIt ? block.length : 0);
        }
        return [...rest.slice(0, at), ...block, ...rest.slice(at)];
      }
      case 'unwrap':
        return [...before, ...block.slice(1), ...after];
      case 'wrap':
        // The new element comes first; everything else keeps its id.
        return [...before, this.#fresh(), ...block, ...after];
    }
  }

  /** Pre-order index the inserted element takes in the new document. */
  #insertIndex(op: Extract<EditOp, { kind: 'insert_html' | 'insert_sample' }>): number {
    const el = this.element(op.id);
    switch (op.position) {
      case 'before': return el.index;
      case 'prepend': return el.index + 1;
      default: return el.index + el.size;
    }
  }

  /** Retag/replace: the element stays at its place as the expected tag; nothing outside it changed. */
  #checkReplace(op: Extract<EditOp, { kind: 'retag' | 'replace_outer' }>, next: SourceDoc, ids: ElementId[]): void {
    const el = this.element(op.id);
    const grown = next.elements.length - this.#doc.elements.length;
    const tags = (d: SourceDoc) => d.elements.map((e) => e.tagName);
    const before = tags(this.#doc), after = tags(next);
    const end = el.index + el.size;
    const outsideSame = before.slice(0, el.index).every((t, i) => t === after[i])
      && before.slice(end).every((t, i) => t === after[end + grown + i]);
    const want = op.kind === 'retag' ? op.tag.toLowerCase() : /^\s*<([a-zA-Z][\w-]*)/.exec(op.html)?.[1]?.toLowerCase();
    if (ids.length !== after.length || !outsideSame || after[el.index] !== want || next.elements[el.index]!.parent !== el.parent) {
      throw new EditError('That change would make the browser rearrange the page.');
    }
  }

  /** Every element is still what it was, and the moved ones have the parent that was intended. */
  #checkNesting(op: Extract<EditOp, { kind: 'reparent' | 'unwrap' }>, next: SourceDoc, ids: ElementId[]): void {
    const tagOf = new Map(this.#ids.map((id, i) => [id, this.#doc.elements[i]!.tagName]));
    const el = this.element(op.id);
    const parentIdOf = (id: ElementId) => { const p = next.elements[ids.indexOf(id)]!.parent; return p === null ? null : ids[p]!; };
    const held = el.parent === null ? null : this.#ids[el.parent]!;
    const placed = op.kind === 'unwrap'
      ? el.children.every((i) => parentIdOf(this.#ids[i]!) === held)
      : parentIdOf(op.id) === (op.position === 'append' ? op.target : (() => { const p = this.element(op.target).parent; return p === null ? null : this.#ids[p]!; })());
    if (ids.length !== next.elements.length || !ids.every((id, i) => tagOf.get(id) === next.elements[i]!.tagName) || !placed) {
      throw new EditError('That change would make the browser rearrange the page.');
    }
  }

  /** The group stands where the first element stood, and holds exactly what was meant to go in. */
  #checkWrap(op: Extract<EditOp, { kind: 'wrap' }>, next: SourceDoc, ids: ElementId[]): void {
    const el = this.element(op.id);
    const tagOf = new Map(this.#ids.map((id, i) => [id, this.#doc.elements[i]!.tagName]));
    const group = next.elements[el.index];
    const inside = (id: ElementId) => next.elements[ids.indexOf(id)]!.parent === el.index;
    if (ids.length !== next.elements.length || group?.tagName !== 'div' || group.parent !== el.parent || !inside(op.id) || !inside(op.target)
      || !ids.every((id, i) => i === el.index || tagOf.get(id) === next.elements[i]!.tagName)) {
      throw new EditError('That change would make the browser rearrange the page.');
    }
  }

  /** The parser must have put the new element exactly where intended, with everything else unchanged. */
  #checkInsert(op: Extract<EditOp, { kind: 'insert_html' | 'insert_sample' }>, next: SourceDoc, ids: ElementId[]): void {
    const at = this.#insertIndex(op);
    const added = next.elements.length - this.#doc.elements.length;
    const tags = (d: SourceDoc) => d.elements.map((e) => e.tagName);
    const before = tags(this.#doc), after = tags(next);
    const same = added >= 1 && ids.length === after.length
      && before.every((t, i) => t === after[i < at ? i : i + added]);
    const parentOk = (() => {
      const placed = next.elements[at];
      if (!placed) return false;
      const el = this.element(op.id);
      const wantParent = op.position === 'append' || op.position === 'prepend' ? el.index : el.parent;
      return placed.parent === (wantParent === null ? null : wantParent < at ? wantParent : wantParent + added);
    })();
    if (!same || !parentOk) throw new EditError('That element cannot go there (the browser would move it). Try another spot.');
  }

  #fresh(): ElementId {
    return `h${(this.#next++).toString(36)}`;
  }

  #reindex(): void {
    this.#byId = new Map(this.#ids.map((id, i) => [id, i]));
  }
}
