import { parse } from 'parse5';
import type { DefaultTreeAdapterMap } from 'parse5';
import type { Range } from '@omnihtml/shared';

type Node = DefaultTreeAdapterMap['node'];
type Element = DefaultTreeAdapterMap['element'];

const VOID = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr',
]);
// Raw text content is not markup and has no safe text escaping. title/textarea (RCDATA) are editable.
const HTML_NS = 'http://www.w3.org/1999/xhtml';
const RAW_TEXT = new Set(['script', 'style', 'xmp', 'iframe', 'noembed', 'noframes', 'noscript', 'plaintext']);

/** One element that has a position in the source. Indexed in tree pre-order. */
export interface SourceElement {
  index: number;
  tagName: string;
  /** Outer range, start tag through end tag (or implied end). */
  start: number;
  end: number;
  /** Content range between the start tag and the end tag (or implied end). */
  inner: Range;
  hasEndTag: boolean;
  isVoid: boolean;
  isRawText: boolean;
  /** Nearest ancestor that has a source position, or null. */
  parent: number | null;
  children: number[];
  depth: number;
  /** Text-only content (no element children), safe for replace_text. */
  isLeaf: boolean;
  /** Source position disagrees with tree position (e.g. foster-parented out of a table). */
  displaced: boolean;
  /** Source range contains an element that the tree placed elsewhere. */
  containsDisplaced: boolean;
  /** Attribute name ranges inside the start tag, keyed by lowercased name. */
  attrs: Record<string, Range>;
  /** Number of elements in this subtree, including itself. */
  size: number;
  /** Parser-implied elements (tbody, html, ...) inside this subtree. */
  implied: number;
}

export interface SourceDoc {
  source: string;
  elements: SourceElement[];
  /** parse5 nodes, aligned with elements by index. */
  nodes: Element[];
  /** Parser-implied elements in the whole document. */
  implied: number;
}

/**
 * Where a character of an element's own text is written: the range of its text node in the source,
 * and the offset of the character. An entity (&amp;) or a CRLF is one character on the page.
 */
export function textSpot(doc: SourceDoc, el: SourceElement, child: number, offset: number): { start: number; end: number; at: number } | null {
  const node = doc.nodes[el.index]!.childNodes[child] as Node | undefined;
  const loc = node && 'sourceCodeLocation' in node ? node.sourceCodeLocation : null;
  if (!node || node.nodeName !== '#text' || !loc) return null;
  let at = loc.startOffset;
  for (let k = 0; k < offset && at < loc.endOffset; k++) {
    const entity = doc.source[at] === '&' ? /^&(#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);/i.exec(doc.source.slice(at, at + 40)) : null;
    at += entity ? entity[0].length : doc.source.startsWith('\r\n', at) ? 2 : 1;
  }
  return { start: loc.startOffset, end: loc.endOffset, at: Math.min(at, loc.endOffset) };
}

export function indexSource(source: string): SourceDoc {
  const doc = parse(source, { sourceCodeLocationInfo: true });
  const elements: SourceElement[] = [];
  const nodes: Element[] = [];
  let implied = 0;

  const visit = (node: Node, parent: number | null, depth: number): void => {
    const impliedBefore = implied;
    let nextParent = parent;
    let nextDepth = depth;
    if ('tagName' in node) {
      const el = node as Element;
      const loc = el.sourceCodeLocation;
      if (loc?.startTag) {
        const index = elements.length;
        nodes.push(el);
        const attrs: Record<string, Range> = {};
        for (const [name, a] of Object.entries(loc.attrs ?? {})) attrs[name] = { start: a.startOffset, end: a.endOffset };
        elements.push({
          index,
          tagName: el.tagName,
          start: loc.startOffset,
          end: loc.endOffset,
          inner: { start: loc.startTag.endOffset, end: loc.endTag ? loc.endTag.startOffset : loc.endOffset },
          hasEndTag: !!loc.endTag,
          // In SVG and MathML, <x/> really is self-closing and has no content.
          isVoid: VOID.has(el.tagName) || (el.namespaceURI !== HTML_NS && source[loc.startTag.endOffset - 2] === '/'),
          isRawText: RAW_TEXT.has(el.tagName),
          parent,
          children: [],
          depth,
          isLeaf: true,
          displaced: false,
          containsDisplaced: false,
          attrs,
          size: 1,
          implied: 0,
        });
        if (parent !== null) {
          elements[parent]!.children.push(index);
          elements[parent]!.isLeaf = false;
        }
        nextParent = index;
        nextDepth = depth + 1;
      } else {
        implied++;
        // A location-less element (implied tbody, etc.) still means the parent has element content.
        if (parent !== null) elements[parent]!.isLeaf = false;
      }
      if (el.tagName === 'template') {
        const content = (el as DefaultTreeAdapterMap['template']).content;
        for (const c of content.childNodes) visit(c, nextParent, nextDepth);
      }
    }
    for (const c of ('childNodes' in node ? node.childNodes : [])) visit(c, nextParent, nextDepth);
    if (nextParent !== parent && nextParent !== null) {
      const self = elements[nextParent]!;
      self.size = elements.length - nextParent;
      self.implied = implied - impliedBefore;
    }
  };
  visit(doc, null, 0);

  markDisplaced(elements);
  return { source, elements, nodes, implied };
}

/** Compare source nesting against tree nesting; flag elements where they disagree. */
function markDisplaced(elements: SourceElement[]): void {
  const bySource = [...elements].sort((a, b) => a.start - b.start || b.end - a.end);
  const stack: SourceElement[] = [];
  let prev: SourceElement | null = null;
  for (const el of bySource) {
    // The adoption agency algorithm clones elements; clones share the original's source.
    if (prev && prev.start === el.start) prev.displaced = el.displaced = true;
    prev = el;
    while (stack.length && stack[stack.length - 1]!.end <= el.start) stack.pop();
    const container = stack[stack.length - 1] ?? null;
    // Misnested tags (<b><i></b></i>) give ranges that cross instead of nest.
    const crosses = container !== null && el.end > container.end;
    if (crosses || (container?.index ?? null) !== el.parent) {
      el.displaced = true;
      if (container) container.containsDisplaced = true;
    }
    stack.push(el);
  }
  // Containment is inherited: an ancestor of a container also holds the stray element.
  for (let i = elements.length - 1; i >= 0; i--) {
    const el = elements[i]!;
    if (el.containsDisplaced && el.parent !== null) elements[el.parent]!.containsDisplaced = true;
  }
}

/** Index of the element whose subtree is [index, index + size). */
export function subtreeEnd(el: SourceElement): number {
  return el.index + el.size;
}
