import type { EditOp } from '@omnihtml/shared';
import { attrValue, formatJson, inlineEditable, isDataBlock, planInline, prepareInsert, updateStyle } from './rich.ts';
import { effectsUsed, planEffectsSheet, sampleHtml, withEffect } from './samples.ts';
import { planLiteral, planRule } from './trace.ts';
import type { SourceDoc, SourceElement } from './source.ts';

/** Replace source[start, end) with text. Zero-length edits are inserts. */
export interface Splice {
  start: number;
  end: number;
  text: string;
}

export class EditError extends Error {}

/** Apply non-overlapping splices; every byte outside them is copied verbatim. */
export function applySplices(source: string, splices: Splice[]): string {
  // Inserts at a position go before a replacement starting there; stable order keeps insert sequence.
  const sorted = splices
    .map((s, i) => ({ s, i }))
    .sort((a, b) => a.s.start - b.s.start || (a.s.end - a.s.start) - (b.s.end - b.s.start) || a.i - b.i)
    .map((x) => x.s);
  let out = '';
  let pos = 0;
  for (const s of sorted) {
    if (s.start < pos || s.end < s.start || s.end > source.length) throw new EditError(`overlapping or invalid splice [${s.start}, ${s.end})`);
    out += source.slice(pos, s.start) + s.text;
    pos = s.end;
  }
  return out + source.slice(pos);
}

export const escapeText = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export const escapeAttr = (s: string): string => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');

const ATTR_NAME = /^[^\s"'>/=\u0000-\u001f]+$/;

/** Zero-length range where a new attribute goes: before the start tag's '>' (or '/>'). */
export function startTagInsertAt(source: string, el: SourceElement): { start: number; end: number } {
  let at = el.inner.start - 1;
  // A trailing '/' is self-closing syntax, unless it ends an unquoted value (<a href=/docs/>).
  const lastAttrEnd = Math.max(-1, ...Object.values(el.attrs).map((a) => a.end));
  if (source[at - 1] === '/' && lastAttrEnd !== at) at--;
  return { start: at, end: at };
}

/** Turn one op into splices against the current source. Throws EditError when the op is unsafe. */
export function planOp(doc: SourceDoc, op: EditOp, byId: (id: string) => SourceElement): Splice[] {
  const el = byId(op.id);
  const { source } = doc;
  switch (op.kind) {
    case 'replace_text': {
      if (!el.isLeaf || el.isVoid || el.isRawText) throw new EditError(`<${el.tagName}> is not a text-only element`);
      if (el.displaced || el.containsDisplaced) throw new EditError(`<${el.tagName}> is restructured by the parser`);
      return [{ start: el.inner.start, end: el.inner.end, text: escapeText(op.text) }];
    }
    case 'set_attr': {
      const name = op.name.toLowerCase();
      if (!ATTR_NAME.test(name)) throw new EditError(`invalid attribute name ${op.name}`);
      const existing = el.attrs[name];
      if (existing) {
        if (op.value === null) {
          // Take the whitespace before the attribute with it.
          let start = existing.start;
          while (start > el.start && /\s/.test(source[start - 1]!)) start--;
          return [{ start, end: existing.end, text: '' }];
        }
        return [{ start: existing.start, end: existing.end, text: `${name}="${escapeAttr(op.value)}"` }];
      }
      if (op.value === null) return [];
      return [{ ...startTagInsertAt(source, el), text: ` ${name}="${escapeAttr(op.value)}"` }];
    }
    case 'remove': {
      assertMovable(el);
      const from = removalStart(source, el);
      return [...sealOpenAt(doc, el.start).map((s) => ({ ...s, start: from, end: from })), { start: from, end: el.end, text: '' }];
    }
    case 'duplicate': {
      assertMovable(el);
      return [...sealOpenAt(doc, el.end), { start: el.end, end: el.end, text: lineBreakIndent(source, el.start) + closedCopy(doc, el) }];
    }
    case 'move': {
      assertMovable(el);
      const target = byId(op.target);
      assertMovable(target);
      if (doc.nodes[target.index]!.parentNode !== doc.nodes[el.index]!.parentNode) throw new EditError('move is limited to siblings');
      if (target.index === el.index) return [];
      return relocate(doc, el, target, op.position);
    }
    case 'reparent': {
      assertMovable(el);
      const target = byId(op.target);
      if (target.index >= el.index && target.index < el.index + el.size) throw new EditError('An element cannot move into itself.');
      if (op.position !== 'append') assertMovable(target);
      else if (target.isVoid || target.isRawText || target.displaced || target.containsDisplaced) throw new EditError(`Nothing can move into <${target.tagName}>.`);
      return relocate(doc, el, target, op.position);
    }
    case 'wrap': {
      assertMovable(el);
      const last = byId(op.target);
      assertMovable(last);
      if (doc.nodes[last.index]!.parentNode !== doc.nodes[el.index]!.parentNode || last.index < el.index) throw new EditError('Only elements side by side can be grouped.');
      const open = `<div${op.style ? ` style="${escapeAttr(op.style)}"` : ''}>`;
      return [
        { start: el.start, end: el.start, text: open + lineBreakIndent(source, el.start) },
        ...sealOpenAt(doc, last.end),
        { start: last.end, end: last.end, text: `${lineBreakIndent(source, last.start)}</div>` },
      ];
    }
    case 'unwrap': {
      assertMovable(el);
      if (el.isVoid || el.isRawText || !el.hasEndTag) throw new EditError(`<${el.tagName}> cannot be taken apart.`);
      return [{ start: tagStart(source, el.start, el.inner.start), end: el.inner.start, text: '' }, { start: tagStart(source, el.inner.end, el.end), end: el.end, text: '' }];
    }
    case 'replace_inline': {
      if (!inlineEditable(doc, el)) throw new EditError(`<${el.tagName}> cannot be edited in place`);
      return planInline(doc, el, op.html);
    }
    case 'set_style': {
      if (el.displaced) throw new EditError(`<${el.tagName}> is restructured by the parser`);
      const current = attrValue(doc.nodes[el.index]!, 'style') ?? '';
      const next = updateStyle(current, op.prop, op.value);
      if (next === current.trim() || (next === '' && !el.attrs.style)) return [];
      return planOp(doc, { kind: 'set_attr', id: op.id, name: 'style', value: next || null }, byId);
    }
    case 'replace_literal':
      return [planLiteral(doc, el, op.start, op.end, op.value)];
    case 'set_rule': {
      const r = planRule(doc, op.selector, op.prop, op.value, updateStyle, op.media ?? null);
      return r.start === r.end && !r.text ? [] : [r];
    }
    case 'set_attrs':
      return Object.entries(op.attrs).flatMap(([name, value]) => planOp(doc, { kind: 'set_attr', id: op.id, name, value }, byId));
    case 'set_styles': {
      if (el.displaced) throw new EditError(`<${el.tagName}> is restructured by the parser`);
      const current = attrValue(doc.nodes[el.index]!, 'style') ?? '';
      let next = current;
      for (const [prop, value] of Object.entries(op.styles)) next = updateStyle(next, prop, value);
      if (next === current.trim() || (next === '' && !el.attrs.style)) return [];
      return planOp(doc, { kind: 'set_attr', id: op.id, name: 'style', value: next || null }, byId);
    }
    case 'insert_html': {
      const inside = op.position === 'append' || op.position === 'prepend';
      if (inside ? el.isVoid || el.isRawText : STRUCTURAL.has(el.tagName)) throw new EditError(`Cannot insert ${inside ? 'into' : 'next to'} <${el.tagName}>`);
      if (el.displaced || el.containsDisplaced) throw new EditError(`<${el.tagName}> is restructured by the parser`);
      const node = doc.nodes[el.index]!;
      const context = inside ? node : (node.parentNode as typeof node);
      const { html } = prepareInsert(context, op.html);
      return placeNew(doc, el, op.position, html);
    }
    case 'insert_sample': {
      const inside = op.position === 'append';
      if (inside ? el.isVoid || el.isRawText : STRUCTURAL.has(el.tagName)) throw new EditError(`Cannot insert ${inside ? 'into' : 'next to'} <${el.tagName}>`);
      if (el.displaced || el.containsDisplaced) throw new EditError(`<${el.tagName}> is restructured by the parser`);
      const last = inside ? lastChild(doc, el) : null;
      const lead = inside ? (last ? lineBreakIndent(source, last.start) : '') : lineBreakIndent(source, el.start);
      return placeNew(doc, el, op.position, sampleHtml(op.spec, lead || '\n'));
    }
    case 'set_effect': {
      if (el.displaced || UNSTYLED.has(el.tagName)) throw new EditError(`<${el.tagName}> cannot have effects`);
      const node = doc.nodes[el.index]!;
      const now = { class: attrValue(node, 'class'), style: attrValue(node, 'style') };
      const next = withEffect(now, op.effect, op.value, op.options);
      const attrs = Object.fromEntries(Object.entries(next).filter(([name, value]) => value !== now[name as keyof typeof now]));
      if (!Object.keys(attrs).length) return [];
      const sheet = planEffectsSheet(doc, effectsUsed(doc, el.index, next.class));
      return [...planOp(doc, { kind: 'set_attrs', id: op.id, attrs }, byId), ...(sheet ? [sheet] : [])];
    }
    case 'retag': {
      const tag = op.tag.toLowerCase();
      const lists = (t: string) => t === 'ul' || t === 'ol';
      if (!(RETAG.has(tag) && RETAG.has(el.tagName)) && !(lists(tag) && lists(el.tagName))) throw new EditError(`<${el.tagName}> cannot become <${tag}>`);
      if (el.displaced || el.containsDisplaced) throw new EditError(`<${el.tagName}> is restructured by the parser`);
      if (tag === el.tagName) return [];
      const open = /^<([a-zA-Z][\w-]*)/.exec(source.slice(el.start, el.start + 40))!;
      const out: Splice[] = [{ start: el.start + 1, end: el.start + 1 + open[1]!.length, text: tag }];
      if (el.hasEndTag) {
        const close = /^<\/([a-zA-Z][\w-]*)/.exec(source.slice(el.inner.end, el.end))!;
        out.push({ start: el.inner.end + 2, end: el.inner.end + 2 + close[1]!.length, text: tag });
      } else {
        // An omitted </p> was implied; a heading needs its end tag written.
        out.push(...sealOpenAt(doc, el.end).filter((s) => s.el !== el), { start: el.end, end: el.end, text: `</${tag}>` });
      }
      return out;
    }
    case 'replace_outer': {
      assertMovable(el);
      const node = doc.nodes[el.index]!;
      const { html } = prepareInsert(node.parentNode as typeof node, op.html);
      return [...sealOpenAt(doc, el.start), { start: el.start, end: el.end, text: html }];
    }
    case 'batch':
      throw new EditError('batch ops are applied by the session');
    case 'replace_data': {
      if (!isDataBlock(doc, el)) throw new EditError(`<${el.tagName}> is not a JSON data block`);
      const text = formatJson(source.slice(el.inner.start, el.inner.end), op.json);
      return [{ start: el.inner.start, end: el.inner.end, text }];
    }
  }
}

const STRUCTURAL = new Set(['html', 'head', 'body']);
const UNSTYLED = new Set(['html', 'head', 'script', 'style', 'meta', 'link', 'title', 'template', 'noscript']);

const lastChild = (doc: SourceDoc, el: SourceElement) => (el.children.length ? doc.elements[el.children[el.children.length - 1]!]! : null);

/** Splices that put new HTML next to or inside an element, on a line of its own like its neighbours. */
function placeNew(doc: SourceDoc, el: SourceElement, position: 'before' | 'after' | 'append' | 'prepend', html: string): Splice[] {
  const { source } = doc;
  switch (position) {
    case 'after': return [...sealOpenAt(doc, el.end), { start: el.end, end: el.end, text: lineBreakIndent(source, el.start) + html }];
    case 'before': return [{ start: el.start, end: el.start, text: html + lineBreakIndent(source, el.start) }];
    case 'prepend': return [{ start: el.inner.start, end: el.inner.start, text: html }];
    case 'append': {
      // Right after the last child, on a line of its own like the child, so the closing tag keeps its line.
      const last = lastChild(doc, el);
      if (!last) return [{ start: el.inner.end, end: el.inner.end, text: html }];
      return [...sealOpenAt(doc, last.end), { start: last.end, end: last.end, text: lineBreakIndent(source, last.start) + html }];
    }
  }
}

/** Text blocks that can turn into one another. */
const RETAG = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'div']);

function assertMovable(el: SourceElement): void {
  if (el.displaced || el.containsDisplaced) throw new EditError(`<${el.tagName}> is reordered by the parser (e.g. foster parenting)`);
  if (STRUCTURAL.has(el.tagName)) throw new EditError(`<${el.tagName}> cannot be restructured`);
}

/**
 * Elements whose end tag was omitted end where the next token starts.
 * Before inserting or deleting at that spot, write their end tag explicitly so
 * the following content cannot slip inside them.
 */
function sealOpenAt(doc: SourceDoc, pos: number): (Splice & { el: SourceElement })[] {
  return doc.elements
    .filter((e) => e.end === pos && !e.hasEndTag && !e.isVoid && e.start < pos && !STRUCTURAL.has(e.tagName))
    .sort((a, b) => b.depth - a.depth)
    .map((e) => ({ start: pos, end: pos, text: `</${e.tagName}>`, el: e }));
}

/** Source text of an element, with implied end tags inside it made explicit. */
function closedCopy(doc: SourceDoc, el: SourceElement): string {
  const local = doc.elements
    .slice(el.index, el.index + el.size)
    .filter((e) => !e.hasEndTag && !e.isVoid)
    // Deepest end tag first when several elements end at the same offset.
    .sort((a, b) => a.end - b.end || b.depth - a.depth)
    .map((e) => ({ start: e.end - el.start, end: e.end - el.start, text: `</${e.tagName}>` }));
  return applySplices(doc.source.slice(el.start, el.end), local);
}

/** Cut an element out and put it down at another spot, with the line layout of its new neighbours. */
function relocate(doc: SourceDoc, el: SourceElement, target: SourceElement, position: 'before' | 'after' | 'append'): Splice[] {
  const { source } = doc;
  const copy = closedCopy(doc, el);
  let at: number, insert: string;
  if (position === 'append') {
    // Right after the last child, on a line of its own like that child, so the closing tag keeps its line.
    const last = target.children.map((i) => doc.elements[i]!).filter((c) => c !== el).at(-1);
    at = last ? last.end : target.inner.end;
    insert = (last ? lineBreakIndent(source, last.start) : '') + copy;
  } else {
    at = position === 'before' ? target.start : target.end;
    insert = position === 'before' ? copy + lineBreakIndent(source, target.start) : lineBreakIndent(source, target.start) + copy;
  }
  const moved = (e: SourceElement) => e.index >= el.index && e.index < el.index + el.size;
  const atSeals = sealOpenAt(doc, at).filter((s) => !moved(s.el));
  const from = removalStart(source, el);
  // Moving right next to its own line break: keep that break for the insert to sit against.
  const cut = at >= from && at <= el.start ? el.start : from;
  const seals = at === el.start ? atSeals : [...sealOpenAt(doc, el.start).map((s) => ({ ...s, start: cut, end: cut })), ...atSeals];
  return [...seals, { start: cut, end: el.end, text: '' }, { start: at, end: at, text: insert }];
}

/** Where removing a tag starts: a tag alone on its line takes the whole line with it. */
function tagStart(source: string, start: number, end: number): number {
  const lead = lineBreakIndent(source, start);
  const next = source[end];
  return lead && (next === undefined || next === '\n' || next === '\r') ? start - lead.length : start;
}

/**
 * Where removing an element starts. An element alone on its line takes its line
 * break and indentation with it (the inverse of lineBreakIndent), so duplicate
 * then delete gives back the same bytes.
 */
function removalStart(source: string, el: SourceElement): number {
  const lead = lineBreakIndent(source, el.start);
  if (!lead) return el.start;
  const next = source[el.end];
  return next === undefined || next === '\n' || next === '\r' ? el.start - lead.length : el.start;
}

/** "\n" + the indentation of the line holding pos, or "" if pos is not at a line's first token. */
function lineBreakIndent(source: string, pos: number): string {
  let i = pos;
  while (i > 0 && (source[i - 1] === ' ' || source[i - 1] === '\t')) i--;
  if (i === 0 || source[i - 1] !== '\n') return '';
  return (source[i - 2] === '\r' ? '\r\n' : '\n') + source.slice(i, pos);
}
