// The style rules an element is drawn with, and where in the source each is written. The SDK asks
// the page which rules of its own <style> elements select the element (the browser knows, as its
// developer tools show), and names each by its selector and how many rules before it in that sheet
// have the same one. The code is then found by reading the sheet's text, the way Brackets' Quick
// Edit went from an element to its CSS.

import type { ElementId } from './index.ts';

/** One rule of a document's own <style>, as the page found it for an element. */
export interface CssRuleRef {
  /** The <style> element it is written in. */
  sheet: ElementId;
  kind: 'style' | 'keyframes';
  /** The selector as the browser writes it, or the animation's name. */
  text: string;
  /** Rules with the same selector before it in that sheet. */
  nth: number;
  /** The @media rules around it, outermost first. */
  media: string[];
  /** It applies only in these states or to this part: ":hover", "::before". */
  state: string | null;
  /**
   * How many elements of the page it draws, in any state, this one included: more than one, and a
   * change to it is a change to the others too.
   */
  reach?: number;
}

/** A selector written the same way however it was spaced, quoted or cased. */
export function normSelector(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/["']/g, '')
    .replace(/(^|[^:]):(before|after|first-line|first-letter)\b/gi, '$1::$2')
    .replace(/\s+/g, ' ')
    .replace(/\s*([>+~,()])\s*/g, '$1')
    .trim()
    .toLowerCase();
}

/** At-rules that hold rules, as the page's style sheets have them. */
const GROUPING = /^@(media|supports|layer|container|scope|starting-style|document|-moz-document)\b/i;
const KEYFRAMES = /^@(-webkit-|-moz-)?keyframes\s+(\S+)/i;

export interface CssRuleSpan {
  kind: 'style' | 'keyframes';
  /** The selector, or the animation's name. */
  text: string;
  /** From the selector to the closing brace, in the sheet's text. */
  start: number;
  end: number;
}

/** Every style and @keyframes rule written in a sheet, in order, with where it is. */
export function cssRuleSpans(css: string): CssRuleSpan[] {
  const out: CssRuleSpan[] = [];
  let i = 0;
  /** Past a comment or a string starting at i, if one does. */
  const skip = (): boolean => {
    if (css.startsWith('/*', i)) { const e = css.indexOf('*/', i + 2); i = e < 0 ? css.length : e + 2; return true; }
    const q = css[i];
    if (q === '"' || q === "'") {
      for (i++; i < css.length && css[i] !== q && css[i] !== '\n'; i++) if (css[i] === '\\') i++;
      i++;
      return true;
    }
    return false;
  };
  /** From inside a block to just past its closing brace. */
  const closeBlock = () => {
    for (let depth = 1; i < css.length;) {
      if (skip()) continue;
      const c = css[i++];
      if (c === '{') depth++;
      else if (c === '}' && --depth === 0) return;
    }
  };
  const rules = (nested: boolean) => {
    while (i < css.length) {
      if (skip()) continue;
      const c = css[i]!;
      if (/\s/.test(c) || c === ';') { i++; continue; }
      if (c === '}') { if (nested) { i++; return; } i++; continue; }
      if (css.startsWith('<!--', i) || css.startsWith('-->', i)) { i += css[i] === '<' ? 4 : 3; continue; }
      // A prelude, up to the block it opens or the semicolon that ends a statement.
      const start = i;
      let end = -1;
      while (i < css.length) {
        if (skip()) continue;
        const d = css[i]!;
        if (d === '{' || d === ';' || (d === '}' && nested)) { end = i; break; }
        i++;
      }
      if (end < 0) return;
      const prelude = css.slice(start, end).trim();
      if (css[end] !== '{') { if (css[end] === ';') i++; continue; }
      i = end + 1;
      if (prelude.startsWith('@')) {
        const kf = KEYFRAMES.exec(prelude);
        if (GROUPING.test(prelude)) { rules(true); continue; }
        closeBlock();
        if (kf) out.push({ kind: 'keyframes', text: kf[2]!.replace(/["']/g, ''), start, end: i });
        continue;
      }
      closeBlock();
      out.push({ kind: 'style', text: prelude, start, end: i });
    }
  };
  rules(false);
  return out;
}

/** Where a rule the page found is written in its sheet's text; null when it is not there. */
export function findCssRule(css: string, ref: Pick<CssRuleRef, 'kind' | 'text' | 'nth'>): { start: number; end: number } | null {
  const spans = cssRuleSpans(css);
  if (ref.kind === 'keyframes') {
    // The last one of a name is the one that plays.
    const kf = spans.filter((s) => s.kind === 'keyframes' && s.text === ref.text).at(-1);
    return kf ? { start: kf.start, end: kf.end } : null;
  }
  const want = normSelector(ref.text);
  const same = spans.filter((s) => s.kind === 'style' && normSelector(s.text) === want);
  const hit = same[Math.min(ref.nth, same.length - 1)];
  return hit ? { start: hit.start, end: hit.end } : null;
}

/** Where a rule is in the document's source, given where its <style> element starts and ends there. */
export function cssRuleInSource(source: string, sheet: { start: number; end: number }, ref: Pick<CssRuleRef, 'kind' | 'text' | 'nth'>): { start: number; end: number } | null {
  const open = source.indexOf('>', sheet.start) + 1;
  const close = source.lastIndexOf('<', sheet.end - 1);
  if (open <= 0 || close < open) return null;
  const at = findCssRule(source.slice(open, close), ref);
  return at && { start: open + at.start, end: open + at.end };
}

/** How a rule reads in a list: "@media (max-width: 700px) · .card:hover". */
export function cssRuleLabel(ref: CssRuleRef): string {
  const head = ref.kind === 'keyframes' ? `@keyframes ${ref.text}` : ref.text;
  return [...ref.media.map((m) => `@media ${m}`), head].join(' · ');
}
