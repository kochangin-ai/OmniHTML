// Rich text, inline styles and JSON data: the edits a visual editor makes most.
import { parseFragment, serialize, type DefaultTreeAdapterMap } from 'parse5';
import { EditError, type Splice } from './edit.ts';
import type { SourceDoc, SourceElement } from './source.ts';

type Node = DefaultTreeAdapterMap['node'];
type Element = DefaultTreeAdapterMap['element'];
type ParentNode = DefaultTreeAdapterMap['parentNode'];
type ChildNode = DefaultTreeAdapterMap['childNode'];
type TextNode = DefaultTreeAdapterMap['textNode'];

const HTML_NS = 'http://www.w3.org/1999/xhtml';

/** Formatting that may live inside an in-place text edit. */
export const INLINE_TAGS = new Set([
  'a', 'abbr', 'b', 'bdi', 'bdo', 'br', 'cite', 'code', 'data', 'del', 'dfn', 'em', 'i', 'ins', 'kbd',
  'mark', 'q', 's', 'samp', 'small', 'span', 'strike', 'strong', 'sub', 'sup', 'time', 'u', 'var', 'wbr',
]);

/** Elements whose text is not edited in place (form controls, media, structure, foreign content). */
const NOT_IN_PLACE = new Set([
  'html', 'head', 'body', 'title', 'script', 'style', 'noscript', 'template', 'select', 'option', 'optgroup',
  'textarea', 'iframe', 'canvas', 'video', 'audio', 'object', 'picture', 'img', 'input', 'svg', 'math',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'colgroup', 'ul', 'ol', 'dl', 'menu',
]);

/** Text plus inline formatting only, in the HTML namespace, with a source the parser did not rearrange. */
export function inlineEditable(doc: SourceDoc, el: SourceElement): boolean {
  if (el.isVoid || el.isRawText || el.displaced || el.containsDisplaced || el.implied > 0) return false;
  if (NOT_IN_PLACE.has(el.tagName) || doc.nodes[el.index]!.namespaceURI !== HTML_NS) return false;
  for (let i = el.index + 1; i < el.index + el.size; i++) {
    const d = doc.elements[i]!;
    if (!INLINE_TAGS.has(d.tagName) || d.displaced || doc.nodes[i]!.namespaceURI !== HTML_NS) return false;
  }
  return true;
}

// ---------------------------------------------------------------- rich text

const DROP_ATTR = /^(on|data-omni-)|^(contenteditable|spellcheck|autocorrect|autocapitalize)$/i;

export function normalizeHref(href: string): string | null {
  const h = href.trim();
  if (!h || /^(javascript|vbscript|data):/i.test(h.replace(/\s+/g, ''))) return null;
  if (/^(https?:|mailto:|tel:|#|\/|\.\.?\/|\?)/i.test(h)) return h;
  if (/^[\w-]+(\.[\w-]+)+(:\d+)?([/?#]|$)/i.test(h)) return `https://${h}`;
  if (/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(h)) return `mailto:${h}`;
  return h;
}

/** Keep inline formatting; unwrap anything else (block wrappers a browser may add), drop scripting attributes. */
function clean(parent: ParentNode): void {
  const out: ChildNode[] = [];
  for (const node of parent.childNodes) {
    if (!('tagName' in node)) {
      if (node.nodeName === '#text' || node.nodeName === '#comment') out.push(node);
      continue;
    }
    const el = node as Element;
    clean(el);
    if (!INLINE_TAGS.has(el.tagName) || el.namespaceURI !== HTML_NS) {
      for (const c of el.childNodes) { c.parentNode = parent as Element; out.push(c); }
      continue;
    }
    el.attrs = el.attrs.flatMap((a) => {
      if (DROP_ATTR.test(a.name)) return [];
      if (a.name === 'href') { const h = normalizeHref(a.value); return h === null ? [] : [{ ...a, value: h }]; }
      if (a.name === 'style' && /expression\s*\(|javascript:/i.test(a.value)) return [];
      return [a];
    });
    out.push(el);
  }
  parent.childNodes = out;
}

function sameShape(a: ParentNode, b: ParentNode): boolean {
  if (a.childNodes.length !== b.childNodes.length) return false;
  return a.childNodes.every((x, i) => {
    const y = b.childNodes[i]!;
    if (x.nodeName !== y.nodeName) return false;
    if (x.nodeName === '#text') return true;
    if (x.nodeName === '#comment') return (x as DefaultTreeAdapterMap['commentNode']).data === (y as DefaultTreeAdapterMap['commentNode']).data;
    const ex = x as Element, ey = y as Element;
    const attrs = (e: Element) => e.attrs.map((t) => `${t.name}=${t.value}`).sort().join('\u0001');
    return ex.tagName === ey.tagName && attrs(ex) === attrs(ey) && sameShape(ex, ey);
  });
}

function textPairs(a: ParentNode, b: ParentNode, out: [TextNode, TextNode][] = []): [TextNode, TextNode][] {
  a.childNodes.forEach((x, i) => {
    const y = b.childNodes[i]!;
    if (x.nodeName === '#text') out.push([x as TextNode, y as TextNode]);
    else if ('childNodes' in x) textPairs(x as ParentNode, y as ParentNode, out);
  });
  return out;
}

const escapeChanged = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/ /g, '&nbsp;');

/**
 * Splices for new inner HTML of an inline-editable element. When only text
 * changed, only the changed text runs are rewritten, so untouched markup,
 * entities and whitespace stay byte-identical.
 */
export function planInline(doc: SourceDoc, el: SourceElement, html: string): Splice[] {
  const context = doc.nodes[el.index]!;
  const originalSource = doc.source.slice(el.inner.start, el.inner.end);
  const original = parseFragment(context, originalSource, { sourceCodeLocationInfo: true });
  const next = parseFragment(context, html, {});
  clean(next);
  // A browser adds a placeholder <br> to an emptied editable element.
  const last = next.childNodes[next.childNodes.length - 1];
  const origLast = original.childNodes[original.childNodes.length - 1];
  if (last && 'tagName' in last && last.tagName === 'br' && !(origLast && 'tagName' in origLast && origLast.tagName === 'br')) next.childNodes.pop();

  if (sameShape(original, next)) {
    return textPairs(original, next)
      .filter(([o, n]) => o.value !== n.value)
      .map(([o, n]) => {
        const loc = o.sourceCodeLocation!;
        return { start: el.inner.start + loc.startOffset, end: el.inner.start + loc.endOffset, text: escapeChanged(n.value) };
      });
  }
  const text = serialize(next);
  return text === originalSource ? [] : [{ start: el.inner.start, end: el.inner.end, text }];
}

// ---------------------------------------------------------------- inline styles

const PROP = /^(-?[a-z]|--[a-z])[a-z0-9-]*$/;

function splitDeclarations(style: string): string[] {
  const out: string[] = [];
  let depth = 0, quote = '', cur = '';
  for (const ch of style) {
    if (quote) { if (ch === quote) quote = ''; }
    else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === ';' && depth === 0) { if (cur.trim()) out.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** Set or remove one property in a style attribute value; other declarations keep their text. */
export function updateStyle(style: string, prop: string, value: string | null): string {
  const name = prop.trim().toLowerCase();
  if (!PROP.test(name)) throw new EditError(`invalid CSS property ${prop}`);
  if (value !== null && (/[;{}<>]/.test(value) || /expression\s*\(|javascript:/i.test(value) || !value.trim())) {
    throw new EditError(`invalid value for ${name}`);
  }
  const out: string[] = [];
  let placed = false, changed = false;
  for (const decl of splitDeclarations(style)) {
    const colon = decl.indexOf(':');
    const p = decl.slice(0, Math.max(0, colon)).trim().toLowerCase();
    if (p !== name) { out.push(decl); continue; }
    if (!placed && value !== null) {
      const same = decl.slice(colon + 1).trim() === value.trim();
      out.push(same ? decl : `${name}: ${value.trim()}`);
      placed = true;
      changed ||= !same;
    } else changed = true;
  }
  if (!placed && value !== null) { out.push(`${name}: ${value.trim()}`); changed = true; }
  return changed ? out.join('; ') : style.trim();
}

export const attrValue = (node: Element, name: string) => node.attrs.find((a) => a.name === name)?.value ?? null;

// ---------------------------------------------------------------- JSON data blocks

export function isDataBlock(doc: SourceDoc, el: SourceElement): boolean {
  if (el.tagName !== 'script' || el.displaced) return false;
  const type = (attrValue(doc.nodes[el.index]!, 'type') ?? '').trim().toLowerCase();
  return type === 'application/json' || type === 'application/ld+json' || type.endsWith('+json');
}

/** New JSON in the layout of the old block: same surrounding whitespace, pretty or compact as before. */
export function formatJson(original: string, json: string): string {
  let value: unknown;
  try { value = JSON.parse(json); } catch (e) { throw new EditError(`invalid JSON: ${(e as Error).message}`); }
  const lead = /^\s*/.exec(original)![0];
  const trail = /\s*$/.exec(original)![0];
  const body = original.trim();
  let text: string;
  if (body.includes('\n')) {
    const base = lead.includes('\n') ? lead.slice(lead.lastIndexOf('\n') + 1) : '';
    const step = /\n([ \t]+)\S/.exec(body)?.[1]?.slice(base.length) || '  ';
    text = JSON.stringify(value, null, step).split('\n').join(`\n${base}`);
  } else {
    text = JSON.stringify(value);
  }
  // "</script" inside a string would end the element; < is the same character in JSON.
  return lead + text.replace(/</g, '\\u003c') + trail;
}

export type { Node as RichNode };

// ---------------------------------------------------------------- inserting new elements

/** Elements a user may add: text blocks, media, lists, simple structure. Anything else is unwrapped. */
const BLOCK_TAGS = new Set([
  'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'div', 'section', 'article', 'aside', 'header', 'footer', 'main', 'nav',
  'figure', 'figcaption', 'blockquote', 'pre', 'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'hr', 'img', 'picture', 'source',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'caption', 'button', 'label', 'details', 'summary',
]);
const DROP_WITH_CONTENT = new Set(['script', 'style', 'template', 'iframe', 'object', 'embed', 'noscript', 'link', 'meta', 'base', 'form', 'input', 'select', 'textarea']);

/** Only images may carry embedded data, and only as images. */
function safeUrl(name: string, value: string): string | null {
  const v = value.trim();
  if (/^data:/i.test(v)) return name === 'src' && /^data:image\/[a-z0-9.+-]+(;[a-z0-9=.+-]+)*;base64,[a-z0-9+/=\s]*$/i.test(v) ? v : null;
  return normalizeHref(v);
}

function cleanBlock(parent: ParentNode): void {
  const out: ChildNode[] = [];
  for (const node of parent.childNodes) {
    if (!('tagName' in node)) {
      if (node.nodeName === '#text') out.push(node);
      continue;
    }
    const el = node as Element;
    if (DROP_WITH_CONTENT.has(el.tagName)) continue;
    cleanBlock(el);
    if ((!INLINE_TAGS.has(el.tagName) && !BLOCK_TAGS.has(el.tagName)) || el.namespaceURI !== HTML_NS) {
      for (const c of el.childNodes) { c.parentNode = parent as Element; out.push(c); }
      continue;
    }
    el.attrs = el.attrs.flatMap((a) => {
      if (DROP_ATTR.test(a.name)) return [];
      if (a.name === 'href' || a.name === 'src') { const u = safeUrl(a.name, a.value); return u === null ? [] : [{ ...a, value: u }]; }
      if (a.name === 'srcset' && /javascript:/i.test(a.value)) return [];
      if (a.name === 'style' && /expression\s*\(|javascript:/i.test(a.value)) return [];
      return [a];
    });
    out.push(el);
  }
  parent.childNodes = out;
}

/** Sanitized HTML for one new element, parsed in the context it will live in. */
export function prepareInsert(context: Element, html: string): { html: string; tag: string; count: number } {
  const frag = parseFragment(context, html, {});
  cleanBlock(frag);
  const roots = frag.childNodes.filter((n) => 'tagName' in n) as Element[];
  if (roots.length !== 1 || frag.childNodes.some((n) => n.nodeName === '#text' && (n as TextNode).value.trim())) {
    throw new EditError('Insert exactly one element.');
  }
  const root = roots[0]!;
  let count = 0;
  const walk = (n: Node) => { if ('tagName' in n) count++; if ('childNodes' in n) n.childNodes.forEach(walk); };
  walk(root);
  return { html: serialize({ nodeName: '#document-fragment', childNodes: [root] } as unknown as ParentNode), tag: root.tagName, count };
}
