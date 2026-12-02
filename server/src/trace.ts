// Script-drawn content: trace what the user sees back to the literal in the page's
// data blocks and inline scripts that produced it, so edits can go there instead.
import { Script } from 'node:vm';
import { parseWidthMedia, sameMedia } from '@omnihtml/shared';
import { EditError } from './edit.ts';
import { attrValue, isDataBlock } from './rich.ts';
import type { EditSession } from './session.ts';
import type { SourceDoc, SourceElement } from './source.ts';

export type LiteralValue = string | number | boolean;

/** A token of a JS or JSON source. Offsets are relative to the scanned text. */
interface Tok {
  type: 'string' | 'number' | 'word' | 'punct';
  start: number;
  end: number;
  value: LiteralValue;
  /** Quote character of a string token (" ' or `). */
  quote?: string;
  /** Template chunks: the token spans its opening ` or } and, if it has one, the closing `. */
  closed?: boolean;
}

const UNESCAPE: Record<string, string> = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', '0': '\0' };

/** A small JS/JSON tokenizer: enough to find string, number and boolean literals with their exact offsets. */
export function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  const n = src.length;
  const readString = (q: string, from: number, stopAtDollar: boolean): { end: number; value: string; dollar: boolean } => {
    let j = from, value = '';
    while (j < n) {
      const c = src[j]!;
      if (c === '\\') {
        const e = src[j + 1] ?? '';
        if (e === 'u' && src[j + 2] === '{') { const k = src.indexOf('}', j); value += String.fromCodePoint(parseInt(src.slice(j + 3, k), 16)); j = k + 1; continue; }
        if (e === 'u') { value += String.fromCharCode(parseInt(src.slice(j + 2, j + 6), 16)); j += 6; continue; }
        if (e === 'x') { value += String.fromCharCode(parseInt(src.slice(j + 2, j + 4), 16)); j += 4; continue; }
        if (e === '\r' || e === '\n') { j += e === '\r' && src[j + 2] === '\n' ? 3 : 2; continue; }
        value += UNESCAPE[e] ?? e;
        j += 2;
        continue;
      }
      if (c === q) return { end: j + 1, value, dollar: false };
      if (stopAtDollar && c === '$' && src[j + 1] === '{') return { end: j, value, dollar: true };
      if (q !== '`' && (c === '\n' || c === '\r')) return { end: j, value, dollar: false };
      value += c;
      j++;
    }
    return { end: n, value, dollar: false };
  };
  const skipExpression = (from: number): number => {
    // Inside ${ … }: balance braces, stepping over nested strings.
    let depth = 1, j = from;
    while (j < n && depth > 0) {
      const c = src[j]!;
      if (c === '"' || c === "'" || c === '`') { j = readString(c, j + 1, false).end; continue; }
      if (c === '{') depth++;
      else if (c === '}') depth--;
      j++;
    }
    return j;
  };
  while (i < n) {
    const c = src[i]!;
    if (/\s/.test(c)) { i++; continue; }
    if (c === '/' && src[i + 1] === '/') { const k = src.indexOf('\n', i); i = k < 0 ? n : k; continue; }
    if (c === '/' && src[i + 1] === '*') { const k = src.indexOf('*/', i + 2); i = k < 0 ? n : k + 2; continue; }
    if (c === '"' || c === "'") {
      const r = readString(c, i + 1, false);
      out.push({ type: 'string', start: i, end: r.end, value: r.value, quote: c });
      i = r.end;
      continue;
    }
    if (c === '`') {
      // Each static chunk of a template literal is its own editable string.
      let j = i + 1;
      for (;;) {
        const r = readString('`', j, true);
        if (r.value) out.push({ type: 'string', start: j - 1, end: r.end, value: r.value, quote: '`', closed: !r.dollar });
        if (!r.dollar) { i = r.end; break; }
        j = skipExpression(r.end + 2);
      }
      continue;
    }
    const num = /^(?:0[xX][\da-fA-F]+|\d[\d_]*\.?\d*(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?)/.exec(src.slice(i, i + 40));
    if (num && !/[\w$]/.test(src[i - 1] ?? '')) {
      out.push({ type: 'number', start: i, end: i + num[0].length, value: Number(num[0].replace(/_/g, '')) });
      i += num[0].length;
      continue;
    }
    const word = /^[A-Za-z_$][\w$]*/.exec(src.slice(i, i + 64));
    if (word) {
      const w = word[0];
      out.push({ type: 'word', start: i, end: i + w.length, value: w === 'true' ? true : w === 'false' ? false : w });
      i += w.length;
      continue;
    }
    out.push({ type: 'punct', start: i, end: i + 1, value: c });
    i++;
  }
  return out;
}

const isLiteral = (t: Tok) => t.type === 'string' || t.type === 'number' || (t.type === 'word' && typeof t.value === 'boolean');

/** Inline scripts and JSON blocks: the places a page keeps the data it draws from. */
function sources(doc: SourceDoc): { el: SourceElement; index: number; json: boolean; module: boolean; text: string; tokens: Tok[] }[] {
  return doc.elements.flatMap((el, index) => {
    if (el.tagName !== 'script' || el.displaced) return [];
    const node = doc.nodes[index]!;
    if (attrValue(node, 'src') !== null) return [];
    const json = isDataBlock(doc, el);
    const type = (attrValue(node, 'type') ?? '').trim().toLowerCase();
    if (!json && type && !/^(text\/javascript|application\/javascript|module)$/.test(type)) return [];
    const text = doc.source.slice(el.inner.start, el.inner.end);
    return [{ el, index, json, module: type === 'module', text, tokens: tokenize(text) }];
  });
}

// ---------------------------------------------------------------- encoding

function encode(tok: Pick<Tok, 'type' | 'quote' | 'value'>, value: LiteralValue, json: boolean): string {
  if (tok.type === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new EditError('This value must be a number.');
    return String(value);
  }
  if (typeof tok.value === 'boolean') {
    if (typeof value !== 'boolean') throw new EditError('This value must be true or false.');
    return String(value);
  }
  const s = String(value);
  if (json || tok.quote === '"') return JSON.stringify(s).replace(/</g, '\\u003c');
  if (tok.quote === "'") return `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/<\/(script)/gi, '<\\/$1')}'`;
  // Template chunk: the token covers the chunk plus its opening ` or }, so keep that first character.
  return s.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${').replace(/<\/(script)/gi, '<\\/$1');
}

/** Splice for writing a new value into the literal at [start, end) of a script/JSON block. */
export function planLiteral(doc: SourceDoc, el: SourceElement, start: number, end: number, value: LiteralValue): { start: number; end: number; text: string } {
  const src = sources(doc).find((s) => s.el === el);
  if (!src) throw new EditError('Not a script or data block.');
  const tok = src.tokens.find((t) => t.start === start - el.inner.start && t.end === end - el.inner.start && isLiteral(t));
  if (!tok) throw new EditError('That value has moved. Reload and try again.');
  let text = encode(tok, value, src.json);
  if (tok.quote === '`') text = src.text[tok.start] + text + (tok.closed ? '`' : '');
  const next = src.text.slice(0, tok.start) + text + src.text.slice(tok.end);
  if (src.json) {
    try { JSON.parse(next); } catch { throw new EditError('The data would no longer be valid JSON.'); }
  } else if (!src.module) {
    try { new Script(next); } catch (e) { throw new EditError(`The script would stop working: ${(e as Error).message}`); }
  }
  return { start, end, text };
}

// ---------------------------------------------------------------- finding the source of a value

export interface TraceCandidate {
  /** Script or data block holding the literal. */
  block: string;
  start: number;
  end: number;
  /** New value to write (decoded). */
  value: LiteralValue;
  /** Context for choosing between candidates: text before, the literal, text after. */
  context: [string, string, string];
  score: number;
}

const NUMBER = /-?\d[\d,]*(?:\.\d+)?|-?\.\d+/g;

/** The number in text that covers [from, to), if any (so "1,284" changes as a whole). */
function numberAround(text: string, from: number, to: number): { start: number; end: number; value: number } | null {
  for (const m of text.matchAll(NUMBER)) {
    const s = m.index!, e = s + m[0].length;
    if (s <= from && to <= e) return { start: s, end: e, value: Number(m[0].replace(/,/g, '')) };
  }
  return null;
}

/**
 * Where does the changed part of a script-drawn text come from? Looks for string
 * literals containing it (with surrounding context) and number literals equal to it.
 */
export function trace(session: EditSession, anchorId: string | null, oldText: string, newText: string): TraceCandidate[] {
  if (oldText === newText) return [];
  let p = 0;
  while (p < oldText.length && oldText[p] === newText[p]) p++;
  let s = 0;
  while (s < oldText.length - p && s < newText.length - p && oldText[oldText.length - 1 - s] === newText[newText.length - 1 - s]) s++;

  const anchorHints = hintsFor(session, anchorId);
  const out: TraceCandidate[] = [];
  const oldNum = numberAround(oldText, p, oldText.length - s);
  const newNum = oldNum && numberAround(newText, oldNum.start, oldNum.end + (newText.length - oldText.length));
  const numberEdit = oldNum && newNum && oldNum.start === newNum.start && /^[\d,.\-]+$/.test(newText.slice(newNum.start, newNum.end));

  for (const src of sources(session.doc)) {
    const relevance = (src.json ? 1 : 0) + anchorHints.reduce((acc, h) => acc + (src.text.includes(h) ? 2 : 0), 0);
    for (const t of src.tokens) {
      const ctx = (): [string, string, string] => [
        src.text.slice(Math.max(0, t.start - 40), t.start).replace(/\s+/g, ' '),
        src.text.slice(t.start, t.end),
        src.text.slice(t.end, t.end + 40).replace(/\s+/g, ' '),
      ];
      const base = { block: session.idAt(src.index), start: src.el.inner.start + t.start, end: src.el.inner.start + t.end };
      if (numberEdit && t.type === 'number' && t.value === oldNum.value) {
        out.push({ ...base, value: Number(newText.slice(newNum.start, newNum.end).replace(/,/g, '')), context: ctx(), score: 2 + relevance });
      } else if (t.type === 'string') {
        const v = t.value as string;
        // The longest stretch of the old text around the change that this literal contains.
        for (const pad of [Infinity, 12, 6, 2, 0]) {
          const from = Math.max(0, p - pad), to = Math.min(oldText.length, oldText.length - s + pad);
          const key = oldText.slice(from, to);
          if (!key.trim()) continue;
          const at = v.indexOf(key);
          if (at < 0) continue;
          const replaced = v.slice(0, at) + newText.slice(from, newText.length - (oldText.length - to)) + v.slice(at + key.length);
          const whole = from === 0 && to === oldText.length;
          out.push({ ...base, value: replaced, context: ctx(), score: (whole ? 3 : 1) + key.length / Math.max(1, oldText.length) + relevance });
          break;
        }
      }
    }
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 8);
}

/** Strings a script that draws the anchor would likely mention: its id and classes. */
function hintsFor(session: EditSession, anchorId: string | null): string[] {
  const hints: string[] = [];
  for (let id: string | null = anchorId; id && session.has(id) && hints.length < 6;) {
    const el = session.element(id);
    const node = session.nodes[el.index]!;
    const htmlId = attrValue(node, 'id');
    if (htmlId) hints.push(htmlId);
    const cls = attrValue(node, 'class')?.split(/\s+/).find(Boolean);
    if (cls) hints.push(cls);
    id = el.parent === null ? null : session.idAt(el.parent);
  }
  return hints;
}

// ---------------------------------------------------------------- the record a value belongs to

export interface RecordField {
  key: string;
  start: number;
  end: number;
  value: LiteralValue;
  type: 'string' | 'number' | 'boolean';
}

/** The object literal around the best match for text: e.g. {label: "Q2", value: 18} for a bar labelled Q2. */
export function recordFor(session: EditSession, anchorId: string | null, text: string): { block: string; fields: RecordField[] } | null {
  const t = text.replace(/\s+/g, ' ').trim();
  if (!t) return null;
  const hints = hintsFor(session, anchorId);
  let best: { score: number; block: string; fields: RecordField[] } | null = null;
  for (const src of sources(session.doc)) {
    const relevance = (src.json ? 1 : 0) + hints.reduce((acc, h) => acc + (src.text.includes(h) ? 2 : 0), 0);
    src.tokens.forEach((tok, k) => {
      const v = tok.type === 'string' ? String(tok.value).trim() : tok.type === 'number' ? String(tok.value) : null;
      if (v === null || (v !== t && Number(t.replace(/,/g, '')) !== tok.value)) return;
      const fields = objectAround(src.tokens, k);
      if (!fields || fields.length < 2) return;
      const score = relevance + fields.length / 10;
      if (!best || score > best.score) {
        best = { score, block: session.idAt(src.index), fields: fields.map((f) => ({ ...f, start: f.start + src.el.inner.start, end: f.end + src.el.inner.start })) };
      }
    });
  }
  const b = best as { block: string; fields: RecordField[] } | null;
  return b ? { block: b.block, fields: b.fields } : null;
}

function objectAround(tokens: Tok[], k: number): RecordField[] | null {
  let depth = 0, open = -1;
  for (let i = k - 1; i >= 0; i--) {
    const v = tokens[i]!.type === 'punct' ? tokens[i]!.value : null;
    if (v === '}' || v === ']' || v === ')') depth++;
    else if (v === '{' || v === '[' || v === '(') {
      if (depth === 0) { if (v === '{') open = i; break; }
      depth--;
    }
  }
  if (open < 0) return null;
  const fields: RecordField[] = [];
  depth = 0;
  for (let i = open + 1; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (t.type === 'punct' && (t.value === '{' || t.value === '[' || t.value === '(')) depth++;
    else if (t.type === 'punct' && (t.value === '}' || t.value === ']' || t.value === ')')) {
      if (depth === 0) break;
      depth--;
    } else if (depth === 0 && (t.type === 'string' || t.type === 'word') && tokens[i + 1]?.value === ':' && tokens[i + 1]?.type === 'punct') {
      const val = tokens[i + 2];
      const after = tokens[i + 3];
      // Only plain literal values (not expressions like a + b).
      if (val && isLiteral(val) && (!after || (after.type === 'punct' && (after.value === ',' || after.value === '}')))) {
        fields.push({
          key: String(t.value), start: val.start, end: val.end, value: val.value,
          type: val.type === 'number' ? 'number' : typeof val.value === 'boolean' ? 'boolean' : 'string',
        });
      }
    }
  }
  return fields;
}

// ---------------------------------------------------------------- override stylesheet

export const OVERRIDES_ATTR = 'data-omni-overrides';

/** Index of the document's override stylesheet (<style data-omni-overrides>), or -1. */
export function overridesIndex(doc: SourceDoc): number {
  return doc.elements.findIndex((e, i) => e.tagName === 'style' && attrValue(doc.nodes[i]!, OVERRIDES_ATTR) !== null);
}

const SELECTOR_BAD = /[{}<;]|\/\*|\*\//;
const MEDIA_BAD = /[{};]|\/\*|\*\//;
const MEDIA_LINE = /^\s*@media\s+([^{]+?)\s*\{\s*([^{}]*?)\s*\{\s*(.*?)\s*\}\s*\}\s*$/;
const RULE_LINE = /^\s*(.*?)\s*\{\s*(.*?)\s*\}\s*$/;

const ruleLine = (media: string | null, sel: string, decls: string) => (media ? `@media ${media} { ${sel} { ${decls} } }` : `${sel} { ${decls} }`);

/** Where a rule goes among the others: plain rules first, then by breakpoint, from the base's side outward. */
function mediaKey(media: string | null): [number, number] {
  if (!media) return [-Infinity, -Infinity];
  const ranges = parseWidthMedia(media);
  if (!ranges) return [Infinity, 0];
  return [-Math.max(...ranges.map((r) => r.max ?? Infinity)), Math.min(...ranges.map((r) => r.min ?? 0))];
}
const later = (a: [number, number], b: [number, number]) => a[0] > b[0] || (a[0] === b[0] && a[1] > b[1]);

/**
 * Set one declaration of one rule in the override stylesheet, creating the sheet
 * at the end of <head> when needed. Rules are one per line: "selector { decls }",
 * or "@media query { selector { decls } }" for one screen width.
 */
export function planRule(doc: SourceDoc, selector: string, prop: string, value: string | null, update: (style: string, prop: string, value: string | null) => string, media: string | null = null): { start: number; end: number; text: string } {
  const sel = selector.trim().replace(/\s+/g, ' ');
  if (!sel || SELECTOR_BAD.test(sel)) throw new EditError('That element cannot be styled by a rule.');
  const query = media?.trim().replace(/\s+/g, ' ') || null;
  if (query && MEDIA_BAD.test(query)) throw new EditError('Invalid media query.');
  const at = overridesIndex(doc);
  const sheet = at >= 0 ? doc.elements[at]! : null;
  const css = sheet ? doc.source.slice(sheet.inner.start, sheet.inner.end) : '';
  const rules: { line: string; media: string | null }[] = [];
  let found = false;
  for (const line of css.split('\n')) {
    const m = MEDIA_LINE.exec(line) ?? RULE_LINE.exec(line);
    if (!m) { if (line.trim()) rules.push({ line, media: null }); continue; }
    const [lineMedia, lineSel, lineDecls] = m.length === 4 ? [m[1]!, m[2]!, m[3]!] : [null, m[1]!, m[2]!];
    if (lineSel !== sel || !sameMedia(lineMedia, query)) { rules.push({ line, media: lineMedia }); continue; }
    found = true;
    const decls = update(lineDecls, prop, value);
    if (decls) rules.push({ line: ruleLine(lineMedia, sel, decls), media: lineMedia });
  }
  if (!found) {
    if (value === null) return { start: 0, end: 0, text: '' };
    const key = mediaKey(query);
    const place = rules.findIndex((r) => later(mediaKey(r.media), key));
    rules.splice(place < 0 ? rules.length : place, 0, { line: ruleLine(query, sel, update('', prop, value)), media: query });
  }
  const text = `\n${rules.map((r) => r.line).join('\n')}\n`;
  if (/<\/style/i.test(text)) throw new EditError('Invalid style value.');
  if (sheet) return { start: sheet.inner.start, end: sheet.inner.end, text };
  const head = doc.elements.find((e) => e.tagName === 'head');
  const pos = head ? head.inner.end : (doc.elements.find((e) => e.tagName === 'html')?.inner.start ?? 0);
  return { start: pos, end: pos, text: `<style ${OVERRIDES_ATTR}>${text}</style>\n` };
}
