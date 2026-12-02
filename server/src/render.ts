// The render copy: what the iframe actually loads. The original file is never touched.
import type { DefaultTreeAdapterMap } from 'parse5';
import { ID_ATTR, INJECTED_ATTR, signatureHash, type ElementInfo, type SignatureNode } from '@omnihtml/shared';
import { applySplices, escapeAttr, startTagInsertAt, type Splice } from './edit.ts';
import { inlineEditable, isDataBlock } from './rich.ts';
import type { EditSession } from './session.ts';

type Node = DefaultTreeAdapterMap['node'];

/**
 * Sandboxed documents have an opaque origin, where touching localStorage,
 * sessionStorage or document.cookie throws. Agent-made pages use them for
 * small state (kanban boards, toggles), so give them in-memory stand-ins.
 */
const STORAGE_SHIM = `(function(){function S(){var m=new Map();return{get length(){return m.size},key:function(i){return Array.from(m.keys())[i]??null},getItem:function(k){k=String(k);return m.has(k)?m.get(k):null},setItem:function(k,v){m.set(String(k),String(v))},removeItem:function(k){m.delete(String(k))},clear:function(){m.clear()}}}["localStorage","sessionStorage"].forEach(function(n){try{window[n].length}catch(e){Object.defineProperty(window,n,{value:S(),configurable:true})}});try{document.cookie}catch(e){var c="";Object.defineProperty(document,"cookie",{get:function(){return c},set:function(v){c=String(v).split(";")[0]},configurable:true})}})();`;

export interface RenderOptions {
  /** URL of the SDK bundle, relative to the document. */
  sdkSrc: string;
}

/**
 * Original source plus: an id attribute on every positioned element, a storage
 * shim at the top of the head, and the SDK (with expected content signatures)
 * before the last </body>. Nothing else changes, so the page renders as it
 * would when opened directly.
 */
export function renderCopy(session: EditSession, opts: RenderOptions): string {
  const { source, elements } = session;
  const splices = idSplices(session, 0, source.length);

  const shim = `<script ${INJECTED_ATTR}>${STORAGE_SHIM}</script>`;
  splices.push({ start: headStart(session), end: headStart(session), text: shim });

  const expect = JSON.stringify(Object.fromEntries(elements.map((_, i) => [session.idAt(i), contentSignature(session, i)])));
  const tail =
    `<script type="application/json" ${INJECTED_ATTR} data-omni-expect>${expect.replace(/</g, '\\u003c')}</script>` +
    `<script ${INJECTED_ATTR} src="${escapeAttr(opts.sdkSrc)}"></script>`;
  const at = lastCloseTag(source, 'body') ?? lastCloseTag(source, 'html') ?? source.length;
  splices.push({ start: at, end: at, text: tail });

  return applySplices(source, splices);
}

/** Id attributes for every element whose start tag lies in [from, to). */
function idSplices(session: EditSession, from: number, to: number): Splice[] {
  const { source, elements } = session;
  const splices: Splice[] = [];
  const seen = new Set<number>();
  elements.forEach((el, i) => {
    // Adoption-agency clones share a start tag; one attribute covers both.
    if (seen.has(el.start) || el.start < from || el.start >= to) return;
    seen.add(el.start);
    splices.push({ ...startTagInsertAt(source, el), text: ` ${ID_ATTR}="${session.idAt(i)}"` });
  });
  return splices;
}

/** Render HTML (ids included) for a slice of the source, for live patches. */
export function renderRange(session: EditSession, from: number, to: number): string {
  const local = idSplices(session, from, to).map((s) => ({ ...s, start: s.start - from, end: s.end - from }));
  return applySplices(session.source.slice(from, to), local);
}

/** Where a script lands in the head: just inside <head>, else <html>, else after the doctype. */
function headStart(session: EditSession): number {
  const { elements } = session;
  const head = elements.find((e) => e.tagName === 'head') ?? elements.find((e) => e.tagName === 'html');
  if (head) return head.inner.start;
  const m = /^\uFEFF?\s*(<!--[\s\S]*?-->\s*)*(<!doctype[^>]*>)?/i.exec(session.source);
  return m?.[0].length ?? 0;
}

/** Offset of the last `</tag>`. An inline script may contain the string; only the final one closes the document. */
function lastCloseTag(source: string, tag: string): number | null {
  const re = new RegExp(`</${tag}\\s*>`, 'gi');
  let last: number | null = null;
  for (let m = re.exec(source); m; m = re.exec(source)) last = m.index;
  return last;
}

// ---------------------------------------------------------------- signatures and element info

function* signatureChildren(node: Node, ids: Map<Node, string>): Generator<SignatureNode> {
  if (!('childNodes' in node)) return;
  for (const c of node.childNodes) {
    if (c.nodeName === '#text') yield { kind: 'text', text: (c as DefaultTreeAdapterMap['textNode']).value };
    else if ('tagName' in c) {
      const id = ids.get(c) ?? null;
      yield { kind: 'element', tag: c.tagName, id, children: id ? [] : signatureChildren(c, ids) };
    }
  }
}

const idMaps = new WeakMap<EditSession, { source: string; ids: Map<Node, string> }>();
function idMap(session: EditSession): Map<Node, string> {
  const cached = idMaps.get(session);
  if (cached && cached.source === session.source) return cached.ids;
  // Adoption-agency clones share a start tag, so in the DOM they carry the first clone's id.
  const firstAt = new Map<number, string>();
  session.elements.forEach((e, i) => { if (!firstAt.has(e.start)) firstAt.set(e.start, session.idAt(i)); });
  const ids = new Map<Node, string>(session.nodes.map((n, i) => [n, firstAt.get(session.elements[i]!.start)!]));
  idMaps.set(session, { source: session.source, ids });
  return ids;
}

export function contentSignature(session: EditSession, index: number): string {
  return signatureHash(signatureChildren(session.nodes[index]!, idMap(session)));
}

function textContent(node: Node): string {
  if (node.nodeName === '#text') return (node as DefaultTreeAdapterMap['textNode']).value;
  if (!('childNodes' in node) || ('tagName' in node && ['script', 'style', 'template'].includes(node.tagName))) return '';
  return node.childNodes.map(textContent).join('');
}

function clipValue(v: string): string {
  const kb = Math.round((v.length * 3) / 4 / 1024);
  return `${v.slice(0, Math.min(v.indexOf(',') + 1 || 40, 60))}… (${kb} KB)`;
}

const clip = (s: string, n: number) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

/** UI view of every element, or only of the given element indices. */
export function elementInfos(session: EditSession, only?: number[]): ElementInfo[] {
  const { source, elements, nodes } = session;
  const lineStarts = [0];
  for (let i = source.indexOf('\n'); i !== -1; i = source.indexOf('\n', i + 1)) lineStarts.push(i + 1);
  const lineOf = (offset: number) => {
    let lo = 0, hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid]! <= offset) lo = mid; else hi = mid - 1;
    }
    return lo + 1;
  };

  // Headings in source order, for "the heading before this element".
  const headings = elements
    .map((e, i) => ({ start: e.start, i }))
    .filter(({ i }) => /^h[1-6]$/.test(elements[i]!.tagName))
    .map(({ start, i }) => ({ start, text: clip(textContent(nodes[i]!), 60) }));

  const doc = session.doc;
  return (only ?? elements.map((_, i) => i)).map((i) => {
    const el = elements[i]!;
    let heading = '';
    if (!/^h[1-6]$/.test(el.tagName)) {
      for (const h of headings) {
        if (h.start >= el.start) break;
        heading = h.text;
      }
    }
    const siblings = el.parent === null ? [] : elements[el.parent]!.children.filter((c) => elements[c]!.tagName === el.tagName);
    const node = nodes[i]!;
    return {
      id: session.idAt(i),
      tag: el.tagName,
      parent: el.parent === null ? null : session.idAt(el.parent),
      children: el.children.map((c) => session.idAt(c)),
      line: lineOf(el.start),
      heading,
      nth: siblings.length > 1 ? siblings.indexOf(i) + 1 : 0,
      text: clip(textContent(node), 80),
      // Embedded images can be megabytes: send a short form, the UI shows its size.
      attrs: Object.fromEntries(node.attrs.map((a) => [a.name, a.value.length > 600 ? clipValue(a.value) : a.value])),
      ...(node.attrs.some((a) => a.value.length > 600) ? { clipped: node.attrs.filter((a) => a.value.length > 600).map((a) => a.name) } : {}),
      can: {
        text: el.isLeaf && !el.isVoid && !el.isRawText && !el.displaced && !el.containsDisplaced,
        inline: inlineEditable(doc, el),
        structure: !el.displaced && !el.containsDisplaced && !['html', 'head', 'body'].includes(el.tagName),
        style: !el.displaced && !['html', 'head', 'script', 'style', 'meta', 'link', 'title', 'template', 'noscript'].includes(el.tagName),
        data: isDataBlock(doc, el),
      },
    };
  });
}
