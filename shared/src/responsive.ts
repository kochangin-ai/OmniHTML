// Screen widths: a document's own breakpoints, read from its width @media rules, and where an edit
// made at one width belongs. It cascades the way the usual site editors do (Webflow, Figma Sites,
// Elementor): an edit at the base reaches every width except where the page itself sets that
// property for other screens; an edit at a breakpoint reaches that breakpoint and those beyond it.
// Sizes that already scale with the screen (clamp(), vw) keep scaling, and a size can be made to
// scale between two widths the way Utopia writes it.

/** Screen widths a media query covers, in CSS pixels. Open ends leave the width itself out. */
export interface WidthRange {
  min?: number;
  minOpen?: boolean;
  max?: number;
  maxOpen?: boolean;
}

/**
 * A document's breakpoints. dir max: the base is the widest screen and each breakpoint narrows it
 * (desktop first), widest first in at; dir min: the base is the narrowest screen, narrowest first.
 */
export interface Breakpoints {
  dir: 'max' | 'min';
  at: number[];
}

/** One of the editor's own rules for an element: its media, and the breakpoint it belongs to (null: the base). */
export interface OwnRule {
  media: string | null;
  bound: number | null;
}

/** What decides where an element's style edits go, read off the page by the SDK. */
export interface ResponsiveInfo {
  bp: Breakpoints | null;
  /** How wide the page is shown now, and the breakpoint that falls under; null: the base. */
  at: number;
  bound: number | null;
  /**
   * The page fills the editor's space rather than a chosen screen: an edit changes what is shown and
   * reaches every screen, but for those the page sets its own value for and that are not the one shown.
   */
  fit?: boolean;
  /** Property → the widths at which the page's own @media rules set it for this element. */
  doc: Record<string, WidthRange[]>;
  /** Property → the editor's own rules that set it for this element. */
  own: Record<string, OwnRule[]>;
  /**
   * Its class for the editor's rules, repeated to outrank the page's rules; null: they cannot (the page
   * styles it by id). A script draws it when selector is set: its rules find it by that, and it has no style attribute.
   */
  anchor: { cls: string | null; repeat: number; selector?: string } | null;
  /** Property → the value it is declared with when that scales with the screen, and what it comes to now in pixels. */
  fluid: Record<string, { text: string; px: number }>;
}

/** Properties the editor writes, for which the SDK reports where the page sets them. */
export const EDITOR_PROPS = [
  'width', 'max-width', 'height', 'min-height', 'margin', 'margin-left', 'margin-right', 'margin-top', 'margin-bottom', 'padding',
  'display', 'flex', 'flex-direction', 'gap', 'grid-template-columns', 'justify-content', 'align-items',
  'translate', 'rotate', 'scale', 'transform-origin', 'position', 'z-index',
  'color', 'background-color', 'font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing',
  'text-align', 'text-transform', 'text-decoration-line', 'border-width', 'border-style', 'border-color', 'border-radius', 'box-shadow', 'opacity',
];

/** Of those, the ones a single length that may scale with the screen. */
export const FLUID_PROPS = [
  'font-size', 'letter-spacing', 'padding', 'margin-top', 'margin-bottom', 'margin-left', 'margin-right',
  'gap', 'border-radius', 'width', 'max-width', 'min-height', 'height',
];

const EM = 16;

/** The widths a media query covers, one range per comma-separated query; null when it asks for anything but the width. */
export function parseWidthMedia(text: string): WidthRange[] | null {
  const out: WidthRange[] = [];
  for (const query of text.toLowerCase().split(',')) {
    const q = query.trim().replace(/^only\s+/, '').replace(/^(all|screen)\s+and\s+/, '');
    if (!q.startsWith('(')) return null;
    const r: WidthRange = {};
    for (const part of q.split(/\s+and\s+/)) {
      const f = /^\(\s*(.+?)\s*\)$/.exec(part.trim());
      if (!f || !feature(f[1]!, r)) return null;
    }
    if (r.min === undefined && r.max === undefined) return null;
    out.push(r);
  }
  return out.length ? out : null;
}

const LENGTH = String.raw`(\d*\.?\d+)(px|em|rem)`;
const px = (n: string, unit: string) => Number(n) * (unit === 'px' ? 1 : EM);

function feature(f: string, r: WidthRange): boolean {
  const plain = new RegExp(`^(min|max)-width\\s*:\\s*${LENGTH}$`).exec(f);
  if (plain) {
    bound(r, plain[1] === 'min' ? '>=' : '<=', px(plain[2]!, plain[3]!));
    return true;
  }
  // Range syntax: width <= 640px, 640px >= width, 400px < width <= 640px.
  const range = new RegExp(`^(?:${LENGTH}\\s*(<=?|>=?)\\s*)?width(?:\\s*(<=?|>=?)\\s*${LENGTH})?$`).exec(f);
  if (!range || (!range[1] && !range[5])) return false;
  const flip = { '<': '>', '<=': '>=', '>': '<', '>=': '<=' } as const;
  if (range[1]) bound(r, flip[range[3] as keyof typeof flip], px(range[1], range[2]!));
  if (range[5]) bound(r, range[4] as keyof typeof flip, px(range[5], range[6]!));
  return true;
}

function bound(r: WidthRange, op: '<' | '<=' | '>' | '>=', v: number): void {
  if (op[0] === '>') { r.min = v; r.minOpen = op === '>'; }
  else { r.max = v; r.maxOpen = op === '<'; }
}

/** The breakpoints that a document's width ranges make, in the direction most of them go. */
export function breakpointsOf(ranges: WidthRange[]): Breakpoints | null {
  if (!ranges.length) return null;
  const maxOnly = ranges.filter((r) => r.max !== undefined && r.min === undefined).length;
  const minOnly = ranges.filter((r) => r.min !== undefined && r.max === undefined).length;
  const dir = maxOnly >= minOnly ? 'max' : 'min';
  const at = new Set<number>();
  for (const r of ranges) {
    // The edge between two neighbouring screens, named the way this direction names it.
    if (dir === 'max') {
      if (r.max !== undefined) at.add(Math.round(r.maxOpen ? r.max - 1 : r.max));
      if (r.min !== undefined) at.add(Math.round(r.minOpen ? r.min : r.min - 1));
    } else {
      if (r.min !== undefined) at.add(Math.round(r.minOpen ? r.min + 1 : r.min));
      if (r.max !== undefined) at.add(Math.round(r.maxOpen ? r.max : r.max + 1));
    }
  }
  const list = [...at].filter((n) => n > 0).sort((a, b) => (dir === 'max' ? b - a : a - b));
  return list.length ? { dir, at: list } : null;
}

/** The breakpoint a screen this wide falls under; null: the base. */
export function boundAt(bp: Breakpoints, width: number): number | null {
  let found: number | null = null;
  for (const n of bp.at) if (bp.dir === 'max' ? width <= n : width >= n) found = n;
  return found;
}

/** The breakpoint a media query belongs to: the edge it shares with the base's side. null: the base. */
export function boundOfMedia(bp: Breakpoints, media: string | null): number | null {
  const ranges = media ? parseWidthMedia(media) : null;
  if (!ranges) return null;
  if (bp.dir === 'max') return ranges.every((r) => r.max !== undefined) ? Math.round(Math.max(...ranges.map((r) => r.max!))) : null;
  return ranges.every((r) => r.min !== undefined) ? Math.round(Math.min(...ranges.map((r) => r.min!))) : null;
}

/** Words for where an edit made at this breakpoint applies. */
export function boundLabel(bp: Breakpoints | null, b: number | null): string {
  if (!bp || b === null) return 'every width';
  return bp.dir === 'max' ? `${b}px and narrower` : `${b}px and wider`;
}

// ---------------------------------------------------------------- which widths an edit reaches

interface Span { lo: number; loOpen: boolean; hi: number; hiOpen: boolean }

const ALL: Span = { lo: 0, loOpen: false, hi: Infinity, hiOpen: true };

const spanOf = (r: WidthRange): Span => ({ lo: r.min ?? 0, loOpen: !!r.minOpen, hi: r.max ?? Infinity, hiOpen: r.max === undefined || !!r.maxOpen });

function spanAt(bp: Breakpoints, b: number | null): Span {
  if (b === null) return ALL;
  return bp.dir === 'max' ? { ...ALL, hi: b, hiOpen: false } : { ...ALL, lo: b };
}

/** a holds all of b. */
function holds(a: Span, b: Span): boolean {
  const lo = a.lo < b.lo || (a.lo === b.lo && (!a.loOpen || b.loOpen));
  const hi = a.hi > b.hi || (a.hi === b.hi && (!a.hiOpen || b.hiOpen));
  return lo && hi;
}

const sameSpan = (a: Span, b: Span) => a.lo === b.lo && a.hi === b.hi && a.loOpen === b.loOpen && a.hiOpen === b.hiOpen;

function subtract(a: Span, b: Span): Span[] {
  const out: Span[] = [];
  // What is left below b, and above it.
  if (a.lo < b.lo || (a.lo === b.lo && !a.loOpen && b.loOpen)) out.push({ lo: a.lo, loOpen: a.loOpen, hi: Math.min(a.hi, b.lo), hiOpen: a.hi < b.lo ? a.hiOpen : !b.loOpen });
  if (a.hi > b.hi || (a.hi === b.hi && !a.hiOpen && b.hiOpen)) out.push({ lo: Math.max(a.lo, b.hi), loOpen: a.lo > b.hi ? a.loOpen : !b.hiOpen, hi: a.hi, hiOpen: a.hiOpen });
  return out.filter((s) => s.lo < s.hi || (s.lo === s.hi && !s.loOpen && !s.hiOpen));
}

const n = (v: number) => `${Math.round(v * 100) / 100}px`;

function spanMedia(s: Span): string | null {
  const low = s.lo > 0 || s.loOpen, high = s.hi !== Infinity;
  if (!low && !high) return null;
  if (!low) return s.hiOpen ? `(width < ${n(s.hi)})` : `(max-width: ${n(s.hi)})`;
  if (!high) return s.loOpen ? `(width > ${n(s.lo)})` : `(min-width: ${n(s.lo)})`;
  return `(${n(s.lo)} ${s.loOpen ? '<' : '<='} width ${s.hiOpen ? '<' : '<='} ${n(s.hi)})`;
}

/**
 * The media for an edit at this breakpoint: its own widths, less those where the page sets the
 * property for a screen further from the base. null: every width.
 */
export function scopeFor(bp: Breakpoints, b: number | null, doc: WidthRange[]): string | null {
  const here = spanAt(bp, b);
  let spans = [here];
  for (const r of doc) {
    const s = spanOf(r);
    if (holds(here, s) && !sameSpan(here, s)) spans = spans.flatMap((x) => subtract(x, s));
  }
  if (!spans.length) spans = [here];
  const parts = spans.map(spanMedia);
  return parts.includes(null) ? null : parts.join(', ');
}

/** A screen this wide is among the range's. */
export const covers = (r: WidthRange, width: number) =>
  (r.min === undefined || (r.minOpen ? width > r.min : width >= r.min)) && (r.max === undefined || (r.maxOpen ? width < r.max : width <= r.max));

/**
 * Where an edit to this property goes: the breakpoint, and the page's own ranges that it leaves
 * alone. Filling the editor's space, an edit goes to the rule of the editor's that is in effect,
 * if any, and leaves the page only the ranges that are not shown.
 */
export function placeFor(info: ResponsiveInfo, prop: string): { bound: number | null; doc: WidthRange[] } {
  const doc = info.doc[prop] ?? [];
  if (!info.fit || !info.bp) return { bound: info.bound, doc };
  const bp = info.bp;
  const shown = (info.own[prop] ?? []).map((o) => o.bound).filter((b): b is number => b !== null && covers(bp.dir === 'max' ? { max: b } : { min: b }, info.at));
  const bound = shown.length ? (bp.dir === 'max' ? Math.min(...shown) : Math.max(...shown)) : null;
  return { bound, doc: doc.filter((r) => !covers(r, info.at)) };
}

/** Media texts the same but for spacing and case. */
export const sameMedia = (a: string | null, b: string | null) => (a ?? '').replace(/\s+/g, '').toLowerCase() === (b ?? '').replace(/\s+/g, '').toLowerCase();

export interface RuleChange {
  media: string | null;
  prop: string;
  value: string | null;
}

export interface StylePlan {
  /** Changes to the element's style attribute. */
  inline: Record<string, string | null>;
  /** Declarations in the editor's own stylesheet. */
  rules: RuleChange[];
  /** A class the element needs so that its rules find it. */
  addClass: string | null;
  /** The selector of its rules, when there are any. */
  selector: string | null;
}

/**
 * Where each of these style changes goes. Inline, as always, unless the page or the editor sets
 * the property for other widths: then a rule in the editor's sheet, under the media of the
 * breakpoint the page is shown at, so that what the page does at other widths stays.
 */
export function planStyles(styles: Record<string, string | null>, info: ResponsiveInfo | null, inline: Record<string, string>, freshClass: () => string, exact = false): StylePlan {
  const plan: StylePlan = { inline: {}, rules: [], addClass: null, selector: null };
  let cls = info?.anchor?.cls ?? null;
  const drawn = info?.anchor?.selector;
  const selector = () => drawn ?? `.${cls}`.repeat(info!.anchor!.repeat);
  for (const [prop, raw] of Object.entries(styles)) {
    const value = raw === null || exact ? raw : keepScaling(raw, info?.fluid[prop]);
    const { bound, doc } = info ? placeFor(info, prop) : { bound: null, doc: [] };
    const own = info?.own[prop] ?? [];
    const bp = info?.bp;
    const scoped = !!bp && !!info?.anchor && (bound !== null || doc.length > 0 || own.some((o) => o.bound !== null));
    if (!scoped && drawn) {
      // What a script draws has no style attribute: a rule for every width stands in for it.
      plan.selector = drawn;
      for (const o of own) if (o.media) plan.rules.push({ media: o.media, prop, value: null });
      plan.rules.push({ media: null, prop, value });
      continue;
    }
    if (!scoped) {
      plan.inline[prop] = value;
      // Inline wins over any rule of the editor's at the base: those go.
      if (cls && info?.anchor && own.length) {
        plan.selector = selector();
        for (const o of own) plan.rules.push({ media: o.media, prop, value: null });
      }
      continue;
    }
    if (!cls && !drawn) cls = plan.addClass = freshClass();
    plan.selector = selector();
    const media = scopeFor(bp, bound, doc);
    // The page's breakpoints moved since: the rule for this breakpoint goes under its new media.
    for (const o of own) if (o.bound === bound && !sameMedia(o.media, media)) plan.rules.push({ media: o.media, prop, value: null });
    plan.rules.push({ media, prop, value });
    const held = inline[prop];
    if (held === undefined) continue;
    // A value in the style attribute would outrank every rule.
    plan.inline[prop] = null;
    if (bound === null) continue;
    // It was made at the base: it stays there, and gives way where the page has its own.
    const base = scopeFor(bp, null, doc);
    for (const o of own) if (o.bound === null && !sameMedia(o.media, base)) plan.rules.push({ media: o.media, prop, value: null });
    plan.rules.push({ media: base, prop, value: held });
  }
  return plan;
}

/** Declarations of a style attribute. */
export function parseInline(style: string): Record<string, string> {
  const out: Record<string, string> = {};
  let depth = 0, start = 0, quote = '';
  const take = (end: number) => {
    const decl = style.slice(start, end), at = decl.indexOf(':');
    if (at > 0) out[decl.slice(0, at).trim().toLowerCase()] = decl.slice(at + 1).trim();
  };
  for (let i = 0; i < style.length; i++) {
    const c = style[i]!;
    if (quote) { if (c === quote) quote = ''; continue; }
    if (c === '"' || c === "'") quote = c;
    else if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (c === ';' && depth === 0) { take(i); start = i + 1; }
  }
  take(style.length);
  return out;
}

// ---------------------------------------------------------------- sizes that scale with the screen

const round = (v: number) => Math.round(v * 10000) / 10000;

/** It changes with the screen (or its container): clamp(), min(), max(), viewport units. */
export const isFluid = (text: string) => /\b(clamp|min|max)\(|\d(vw|vh|vmin|vmax|vi|vb|svw|lvw|dvw|cqi|cqw)\b/.test(text);

/** Every length in it, times ratio: clamp(2rem, 5vw, 4rem) × 1.25 → clamp(2.5rem, 6.25vw, 5rem). */
export function scaleLengths(text: string, ratio: number): string {
  return text.replace(/(-?\d*\.?\d+)(px|rem|em|vw|vh|vmin|vmax|vi|vb|svw|lvw|dvw|svh|lvh|dvh|cqi|cqw|cqh|%)(?![\w-])/g, (_, v: string, unit: string) => `${round(Number(v) * ratio)}${unit}`);
}

/**
 * A pixel value for a property whose declared value scales with the screen: the same formula,
 * scaled so that it comes to that value here, rather than one fixed size for every screen.
 */
export function keepScaling(value: string, fluid: { text: string; px: number } | undefined): string {
  const m = /^(-?\d*\.?\d+)px$/.exec(value.trim());
  if (!fluid || !m || !(fluid.px > 0)) return value;
  const ratio = Number(m[1]) / fluid.px;
  return ratio > 0 && Number.isFinite(ratio) ? scaleLengths(fluid.text, ratio) : value;
}

/**
 * A size that goes from `small` on a screen `from` px wide to `large` on one `to` px wide, and
 * stays at those beyond them: clamp(min, preferred, max) as Utopia writes it, in rem.
 */
export function fluidSize(small: number, large: number, from: number, to: number): string {
  const slope = (large - small) / (to - from);
  const intercept = small - slope * from;
  const rem = (v: number) => `${round(v / EM)}rem`;
  const ends = [Math.min(small, large), Math.max(small, large)];
  const vw = round(slope * 100);
  const preferred = intercept === 0 ? `${vw}vw` : `${rem(intercept)} ${vw < 0 ? '-' : '+'} ${Math.abs(vw)}vw`;
  return `clamp(${rem(ends[0]!)}, ${preferred}, ${rem(ends[1]!)})`;
}

/** The two ends of a clamp(), in pixels, when that is what the value is. */
export function clampEnds(text: string): [number, number] | null {
  const m = new RegExp(`^clamp\\(\\s*${LENGTH}\\s*,.*,\\s*${LENGTH}\\s*\\)$`).exec(text.trim());
  return m ? [px(m[1]!, m[2]!), px(m[3]!, m[4]!)] : null;
}
