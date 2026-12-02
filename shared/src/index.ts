// Shared contracts between server, client and the in-iframe SDK.
import type { CssRuleRef } from './css.ts';
import type { Breakpoints, ResponsiveInfo } from './responsive.ts';

export * from './responsive.ts';
export * from './css.ts';

/** Ephemeral element id. Assigned per parse, never written to the file. */
export type ElementId = string;

/** Half-open UTF-16 offset range into the original source. */
export interface Range {
  start: number;
  end: number;
}

/** A user-level edit. The server turns each op into byte-exact source splices. */
export type EditOp =
  | { kind: 'replace_text'; id: ElementId; text: string }
  | { kind: 'set_attr'; id: ElementId; name: string; value: string | null }
  | { kind: 'remove'; id: ElementId }
  | { kind: 'duplicate'; id: ElementId }
  | { kind: 'move'; id: ElementId; target: ElementId; position: 'before' | 'after' }
  /** Move an element out of or into another one: next to target, or at the end inside it. */
  | { kind: 'reparent'; id: ElementId; target: ElementId; position: 'before' | 'after' | 'append' }
  /** Take away an element's own tags and leave what is inside it in its place. */
  | { kind: 'unwrap'; id: ElementId }
  /** Put a new <div> around siblings, from id through target. */
  | { kind: 'wrap'; id: ElementId; target: ElementId; style: string | null }
  /** Rich text: inner HTML limited to text, <br> and inline formatting tags. */
  | { kind: 'replace_inline'; id: ElementId; html: string }
  /** One CSS property in the element's style attribute; null removes it. */
  | { kind: 'set_style'; id: ElementId; prop: string; value: string | null }
  /** New content for a <script type="application/json"> data block. */
  | { kind: 'replace_data'; id: ElementId; json: string }
  /** A value inside a script or data block (absolute source offsets of the literal), for script-drawn content. */
  | { kind: 'replace_literal'; id: ElementId; start: number; end: number; value: string | number | boolean }
  /**
   * A CSS rule in the document's override stylesheet: for elements that only exist at run time (id = nearest
   * source element), and for one screen width (media; id = the element, or the nearest source element).
   */
  | { kind: 'set_rule'; id: ElementId; selector: string; prop: string; value: string | null; media?: string | null }
  /** Several attributes at once, as one undo step (null removes). */
  | { kind: 'set_attrs'; id: ElementId; attrs: Record<string, string | null> }
  /** Several style properties at once, as one undo step (null removes). */
  | { kind: 'set_styles'; id: ElementId; styles: Record<string, string | null> }
  /** A new element (one root, sanitized) next to or inside an existing one. */
  | { kind: 'insert_html'; id: ElementId; position: 'before' | 'after' | 'append' | 'prepend'; html: string }
  /** Change an element's tag (p → h2, h2 → h3, …), keeping its attributes and content bytes. */
  | { kind: 'retag'; id: ElementId; tag: string }
  /** Replace an element with new HTML (one root, sanitized); the new root keeps the id. */
  | { kind: 'replace_outer'; id: ElementId; html: string }
  /** A built-in sample the server writes itself (a table, or a chart with its data and script). */
  | { kind: 'insert_sample'; id: ElementId; position: 'after' | 'append'; spec: SampleSpec }
  /**
   * Turn a built-in effect on with an amount (it replaces the other one of its group), or off (null).
   * A motion effect's options change only those given.
   */
  | { kind: 'set_effect'; id: ElementId; effect: EffectKind; value: number | null; options?: EffectOptions }
  /**
   * Several ops as one undo step. id = the element they all happen in (a table, …).
   * A sub-op id of "$last" means the element the previous sub-op inserted.
   */
  | { kind: 'batch'; id: ElementId; ops: EditOp[] };

export type EditOpKind = EditOp['kind'];

// ---------------------------------------------------------------- samples and effects

export type ChartKind = 'bar' | 'line' | 'hbar' | 'donut' | 'progress';
/** Plain HTML pieces, edited like the rest of the page. */
export type BlockKind = 'stats' | 'cards' | 'timeline' | 'faq';
export type CalloutTone = 'note' | 'tip' | 'warning' | 'important';
export type SampleKind = 'table' | ChartKind | BlockKind | 'callout';

export type SampleSpec =
  | { sample: 'table'; rows: number; columns: number; header: boolean; className: string | null }
  /** series: how many numbers each item has (bars side by side, several lines). */
  | { sample: ChartKind; count: number; series: number; title: string; color: string }
  | { sample: BlockKind; count: number; color: string }
  | { sample: 'callout'; tone: CalloutTone };

export const TABLE_LIMITS = { rows: 50, columns: 12 };

/** What the chart samples are called, how many items they start with and may have, and how many series. */
export const CHARTS: Record<ChartKind, { label: string; items: string; count: number; max: number; series: number }> = {
  bar: { label: 'Bar chart', items: 'Bars', count: 4, max: 12, series: 4 },
  line: { label: 'Line chart', items: 'Points', count: 6, max: 24, series: 4 },
  hbar: { label: 'Ranking bars', items: 'Bars', count: 5, max: 12, series: 1 },
  donut: { label: 'Donut chart', items: 'Slices', count: 3, max: 8, series: 1 },
  progress: { label: 'Progress bars', items: 'Bars', count: 3, max: 10, series: 1 },
};

export const BLOCKS: Record<BlockKind, { label: string; items: string; count: number; max: number; color: boolean }> = {
  stats: { label: 'Number cards', items: 'Cards', count: 3, max: 6, color: true },
  cards: { label: 'Feature cards', items: 'Cards', count: 3, max: 6, color: true },
  timeline: { label: 'Timeline', items: 'Steps', count: 4, max: 10, color: true },
  faq: { label: 'Questions and answers', items: 'Questions', count: 3, max: 10, color: false },
};

export const CALLOUTS: Record<CalloutTone, { label: string; color: string; text: string }> = {
  note: { label: 'Note', color: '#2563EB', text: 'Something the reader should keep in mind.' },
  tip: { label: 'Tip', color: '#16A34A', text: 'A shortcut or a better way to do this.' },
  warning: { label: 'Warning', color: '#D97706', text: 'What can go wrong, and how to avoid it.' },
  important: { label: 'Important', color: '#DC2626', text: 'The one thing the reader must not miss.' },
};

export type EffectKind = 'fade' | 'slide' | 'zoom' | 'wipe' | 'blur' | 'pulse' | 'float' | 'shake' | 'blink' | 'spin' | 'lift' | 'grow';
/** The side an appearing element comes in from. */
export type EffectFrom = 'bottom' | 'top' | 'left' | 'right';
/** How a motion speeds up and slows down. */
export type EffectEase = 'smooth' | 'gentle' | 'steady' | 'bouncy';

export interface EffectAmount {
  label: string;
  unit: string;
  min: number;
  max: number;
  step: number;
  /** The number it starts with. */
  value: number;
}

export interface EffectInfo {
  kind: EffectKind;
  /** An element has at most one effect of each group. */
  group: 'motion' | 'hover';
  /** Motion that plays as the element appears, or keeps going to draw the eye; or a change on hover. */
  sort: 'appear' | 'emphasis' | 'hover';
  label: string;
  /** What it does, in a few words. */
  tip: string;
  /** What its number sets, when it has one. */
  amount?: EffectAmount;
  /** It comes in from a side, which can be chosen. */
  sides?: boolean;
  /** Its own timing: seconds each time round, how many times (null: for ever), and its curve. */
  time: number;
  repeat: number | null;
  ease: EffectEase;
}

export const EFFECTS: EffectInfo[] = [
  { kind: 'fade', group: 'motion', sort: 'appear', label: 'Fade', tip: 'Fades in', time: 0.8, repeat: 1, ease: 'smooth' },
  { kind: 'slide', group: 'motion', sort: 'appear', label: 'Slide', tip: 'Slides in from a side', amount: { label: 'Distance', unit: 'px', min: 0, max: 200, step: 1, value: 40 }, sides: true, time: 0.8, repeat: 1, ease: 'smooth' },
  { kind: 'zoom', group: 'motion', sort: 'appear', label: 'Zoom', tip: 'Grows into place', amount: { label: 'Starts at', unit: '%', min: 10, max: 95, step: 1, value: 80 }, time: 0.6, repeat: 1, ease: 'smooth' },
  { kind: 'wipe', group: 'motion', sort: 'appear', label: 'Wipe', tip: 'Uncovered from a side', sides: true, time: 0.9, repeat: 1, ease: 'smooth' },
  { kind: 'blur', group: 'motion', sort: 'appear', label: 'Focus', tip: 'Comes into focus', amount: { label: 'Blur', unit: 'px', min: 1, max: 40, step: 1, value: 10 }, time: 0.9, repeat: 1, ease: 'smooth' },
  { kind: 'pulse', group: 'motion', sort: 'emphasis', label: 'Pulse', tip: 'Swells and settles, like breathing', amount: { label: 'Size', unit: '%', min: 1, max: 30, step: 1, value: 4 }, time: 1.6, repeat: null, ease: 'gentle' },
  { kind: 'float', group: 'motion', sort: 'emphasis', label: 'Float', tip: 'Bobs up and down', amount: { label: 'Height', unit: 'px', min: 2, max: 40, step: 1, value: 8 }, time: 3, repeat: null, ease: 'gentle' },
  { kind: 'shake', group: 'motion', sort: 'emphasis', label: 'Shake', tip: 'Wiggles now and then', amount: { label: 'Angle', unit: '°', min: 1, max: 30, step: 1, value: 6 }, time: 2, repeat: null, ease: 'gentle' },
  { kind: 'blink', group: 'motion', sort: 'emphasis', label: 'Blink', tip: 'Dims and comes back, slowly', amount: { label: 'Dims to', unit: '%', min: 0, max: 90, step: 1, value: 30 }, time: 1.6, repeat: null, ease: 'gentle' },
  { kind: 'spin', group: 'motion', sort: 'emphasis', label: 'Spin', tip: 'Turns round and round', time: 4, repeat: null, ease: 'steady' },
  { kind: 'lift', group: 'hover', sort: 'hover', label: 'Lift', tip: 'Rises with a shadow', amount: { label: 'Height', unit: 'px', min: 1, max: 24, step: 1, value: 6 }, time: 0.2, repeat: 1, ease: 'smooth' },
  { kind: 'grow', group: 'hover', sort: 'hover', label: 'Grow', tip: 'Gets bigger', amount: { label: 'Amount', unit: '%', min: 1, max: 30, step: 1, value: 5 }, time: 0.2, repeat: 1, ease: 'smooth' },
];

export const EASES: Record<EffectEase, { label: string; css: string }> = {
  smooth: { label: 'Smooth', css: 'ease-out' },
  gentle: { label: 'Gentle', css: 'ease-in-out' },
  steady: { label: 'Steady', css: 'linear' },
  bouncy: { label: 'Bouncy', css: 'cubic-bezier(0.34, 1.56, 0.64, 1)' },
};

/** The ranges of a motion effect's timing, in seconds (repeat: times). */
export const EFFECT_TIMING = {
  time: { min: 0.1, max: 10, step: 0.1 },
  delay: { min: 0, max: 10, step: 0.1 },
  repeat: { min: 1, max: 10 },
  stagger: { min: 0.05, max: 2, step: 0.05, value: 0.15 },
};

/** What else a motion effect is set to. A field left out stays as it is; null puts back the effect's own. */
export interface EffectOptions {
  from?: EffectFrom;
  /** Play as it scrolls into view, not as the page opens. */
  view?: boolean;
  time?: number | null;
  delay?: number | null;
  repeat?: number | 'forever' | null;
  ease?: EffectEase | null;
  /** Its children play it one after another, this many seconds apart; null: the element plays it itself. */
  stagger?: number | null;
}

/** A motion effect on an element, as its attributes have it. null: the effect's own. */
export interface MotionState {
  kind: EffectKind;
  /** Its number; null when it has none. */
  amount: number | null;
  from: EffectFrom;
  view: boolean;
  time: number | null;
  delay: number | null;
  repeat: number | 'forever' | null;
  ease: EffectEase | null;
  stagger: number | null;
}

export interface EffectState {
  motion: MotionState | null;
  hover: { kind: EffectKind; amount: number } | null;
}

/** The class that turns an effect on, and the custom property that holds its number. */
export const effectClass = (kind: EffectKind) => `omni-fx-${kind}`;
export const effectVar = (kind: EffectKind) => `--omni-fx-${kind}`;
export const FX_SIDES: EffectFrom[] = ['bottom', 'top', 'left', 'right'];
/** From below needs no class: it is where an element comes in from unless told. */
export const fromClass = (from: EffectFrom) => `omni-fx-from-${from}`;
export const FX_VIEW = 'omni-fx-on-view';
export const FX_STAGGER = 'omni-fx-stagger';
/** The custom properties a motion effect's timing is kept in, on the element. */
export const FX_VARS = { time: '--omni-fx-time', delay: '--omni-fx-delay', repeat: '--omni-fx-repeat', ease: '--omni-fx-ease', stagger: '--omni-fx-stagger' } as const;

/** The effects an element has, with their numbers and timing, read from its class and style attributes. */
export function effectState(attrs: { class?: string | null; style?: string | null }): EffectState {
  const classes = new Set((attrs.class ?? '').split(/\s+/));
  const style = attrs.style ?? '';
  const value = (name: string) => new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]*)`).exec(style)?.[1]!.trim() ?? null;
  const num = (name: string) => {
    const v = value(name);
    const n = v ? Number(v) : Number.NaN;
    return Number.isFinite(n) ? n : null;
  };
  const out: EffectState = { motion: null, hover: null };
  for (const e of EFFECTS) {
    if (!classes.has(effectClass(e.kind))) continue;
    const amount = e.amount ? num(effectVar(e.kind)) ?? e.amount.value : null;
    if (e.group === 'hover') {
      out.hover ??= { kind: e.kind, amount: amount ?? 0 };
      continue;
    }
    if (out.motion) continue;
    const ease = value(FX_VARS.ease);
    out.motion = {
      kind: e.kind, amount,
      from: FX_SIDES.find((s) => s !== 'bottom' && classes.has(fromClass(s))) ?? 'bottom',
      view: classes.has(FX_VIEW),
      time: num(FX_VARS.time),
      delay: num(FX_VARS.delay),
      repeat: value(FX_VARS.repeat) === 'infinite' ? 'forever' : num(FX_VARS.repeat),
      ease: (Object.keys(EASES) as EffectEase[]).find((k) => EASES[k].css === ease) ?? null,
      stagger: classes.has(FX_STAGGER) ? num(FX_VARS.stagger) ?? EFFECT_TIMING.stagger.value : null,
    };
  }
  return out;
}

// ---------------------------------------------------------------- live patches

/** Where an inserted or moved element goes, relative to an element that stays put. */
export interface Anchor {
  id: ElementId;
  position: 'before' | 'after' | 'append';
}

/**
 * How the iframe catches up with an edit without reloading. HTML in patches is
 * render HTML (ids included). "reload" re-renders the whole document.
 */
export type Patch =
  | { kind: 'content'; id: ElementId; html: string }
  | { kind: 'attrs'; id: ElementId; attrs: Record<string, string> }
  | { kind: 'remove'; id: ElementId }
  | { kind: 'insert'; id: ElementId; html: string; at: Anchor }
  | { kind: 'move'; id: ElementId; at: Anchor }
  /** Replace the element itself (new tag or structure). */
  | { kind: 'outer'; id: ElementId; html: string }
  | { kind: 'batch'; patches: Patch[] }
  | { kind: 'reload' };

export interface HistoryItem {
  kind: EditOpKind;
  id: ElementId;
  label: string;
  /** Short text of the element (after the edit). */
  quote: string;
  ts: number;
}

export interface DocState {
  /** Unsaved edits exist. */
  dirty: boolean;
  canUndo: boolean;
  canRedo: boolean;
  /** Undo stack, oldest first; entries at index >= cursor are redoable. */
  history: HistoryItem[];
  cursor: number;
  savedAt: number | null;
  /** The file changed on disk while there were unsaved edits. */
  conflict: boolean;
  /** Why saving is impossible (e.g. not valid UTF-8), or null. */
  readOnly: string | null;
  /**
   * Unsaved edits live in a draft copy until saved to the file. restoredAt: edits
   * were brought back from a draft on open. staleAt: a draft exists but was made
   * on an older version of the file, so it was not loaded.
   */
  draft: { restoredAt: number | null; staleAt: number | null };
}

export interface OpResult {
  /** Missing when the op changed nothing. */
  patch?: Patch;
  state: DocState;
  /** Full element list when the structure changed; otherwise only the changed elements. */
  elements?: ElementInfo[];
  updated?: ElementInfo[];
  /** Element the UI should select after the edit (the copy after a duplicate, …). */
  focus?: ElementId | null;
}

/** Server-sent document events. */
export type DocEvent =
  | { type: 'saved'; state: DocState }
  | { type: 'reloaded'; reason: 'external' }
  | { type: 'conflict'; state: DocState };

// ---------------------------------------------------------------- documents

/** One element of an open document, as the editor UI sees it. */
export interface ElementInfo {
  id: ElementId;
  tag: string;
  parent: ElementId | null;
  children: ElementId[];
  /** 1-based line of the start tag in the source. */
  line: number;
  /** Text of the nearest heading before this element ('' if none or if this is a heading). */
  heading: string;
  /** 1-based position among same-tag siblings; 0 when it is the only one. */
  nth: number;
  /** Start of the element's text content, whitespace-collapsed. */
  text: string;
  attrs: Record<string, string>;
  /** Attributes whose values were too long to send (embedded images): shown shortened, not editable as text. */
  clipped?: string[];
  /** What the engine allows on this element. */
  can: {
    /** Plain text replacement (text-only elements). */
    text: boolean;
    /** Rich text editing in place (text plus inline formatting). */
    inline: boolean;
    /** Delete, duplicate, move. */
    structure: boolean;
    /** Inline style edits. */
    style: boolean;
    /** JSON data block (script type application/json). */
    data: boolean;
  };
}

export interface DocInfo {
  docId: string;
  path: string;
  name: string;
  /** Absolute URL of the render copy, on the document origin. */
  renderUrl: string;
  /** Origin the document iframe runs on (messages arrive with origin "null"; this is for reference). */
  docOrigin: string;
  elements: ElementInfo[];
  state: DocState;
}

export interface RecentDoc {
  path: string;
  name: string;
  openedAt: string;
}

/** A shortcut in the folder browser. */
export interface Place {
  label: string;
  path: string;
  recent?: boolean;
}

export interface BrowseEntry {
  name: string;
  path: string;
  kind: 'dir' | 'html';
  size?: number;
  mtime?: number;
}

export interface BrowseResult {
  dir: string;
  parent: string | null;
  root: string;
  entries: BrowseEntry[];
  places: Place[];
}

// ---------------------------------------------------------------- iframe RPC

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
  /** The element's own size and angle when it is rotated; x, y, w, h are then its bounding box. */
  turned?: { w: number; h: number; angle: number };
}

/** A resize handle, by compass direction. */
export type BoxHandle = 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'nw';

/**
 * How an element can be reshaped: this decides its handles, and whether it can move or turn.
 * box and media flow in the page, shape is a part of an SVG drawing, cell and row belong to a
 * table's grid, page is the body.
 */
export type ShapeKind = 'box' | 'media' | 'shape' | 'cell' | 'row' | 'page' | 'none';

/** Free to move and turn; the others hold their place in a grid or are the page itself. */
export const MOVABLE: ReadonlySet<ShapeKind> = new Set<ShapeKind>(['box', 'media', 'shape']);

const NO_SHAPE = new Set(['html', 'head', 'thead', 'tbody', 'tfoot', 'caption', 'colgroup', 'col', 'option', 'optgroup']);

export function shapeKind(tag: string, inSvg: boolean): ShapeKind {
  if (inSvg) return /^(tspan|textPath|stop|title|desc|defs|metadata)$/i.test(tag) ? 'none' : 'shape';
  if (NO_SHAPE.has(tag)) return 'none';
  if (tag === 'body') return 'page';
  if (tag === 'td' || tag === 'th') return 'cell';
  if (tag === 'tr') return 'row';
  return /^(img|video|canvas|svg)$/.test(tag) ? 'media' : 'box';
}

/** Which element shows on top where they overlap. */
export type ArrangeCommand = 'front' | 'forward' | 'backward' | 'back';

/** Lining up the selection: edges and centers, or even gaps between three or more. */
export type AlignCommand = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom' | 'space-x' | 'space-y';

/** An element going to a new parent. */
export interface PlacedMove {
  id: ElementId;
  target: ElementId;
  position: 'before' | 'after' | 'append';
}

/**
 * Pulling the selection out of the box it sits in: at the box's edge it moves at `resist` of the
 * pointer's pace, up to `out × resist` px past it, the band where it still belongs there. With the
 * pointer `press` px out of the box, it is held while a gauge runs round the box for `hold` ms, and
 * comes out when it is full; eased off by `back` px, the gauge stops. With the pointer `yank` px out,
 * it breaks loose at once and no box holds it until it is back in its own. The pointer back within
 * `back` px of a box it came out of, it is in there again.
 * Into another box: the pointer `depth` px inside it for `dwell` ms, like a spring-loaded folder.
 */
export const PULL = { resist: 0.35, out: 48, press: 24, back: 8, hold: 1200, yank: 120, depth: 12, dwell: 800 };

/** A gauge running once round a box's edge, over `ms`; `key` tells one run from the next. */
export interface PullGauge { box: Rect; key: string; ms: number }

/** What the host draws while the selection is pulled at a box's edge, or held over another box. */
export interface PullView {
  /** The box it belongs to now (none: the page), or the one it lands in; how hard it is pulled at its edge, 0 to 1. */
  box: Rect | null;
  pull: number;
  /** Pulled out of its box, or held over another long enough, it is shown where it lands: this is where the pointer has it. */
  ghost?: Rect | null;
  /** A box it is held over, not long enough yet to go in. */
  over?: Rect | null;
  /** Held at its box's edge, or over another box: the gauges that run until it goes. */
  gauges?: PullGauge[];
}

/** A finished reshape: the inline styles that make it permanent, per element. */
export interface ShapeChange {
  id: ElementId;
  styles: Record<string, string | null>;
  /** Where the page sets these properties for other screen widths. */
  responsive?: ResponsiveInfo;
}

export interface Edges {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** An element a swept box can take, with the ones nested in it. */
export interface Spot<T> extends Edges {
  item: T;
  inside: Spot<T>[];
}

const within = (outer: Edges, b: Edges) => b.left >= outer.left && b.right <= outer.right && b.top >= outer.top && b.bottom <= outer.bottom;
const meets = (a: Edges, b: Edges) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

function wholly<T>(spots: Spot<T>[], box: Edges): T[] {
  return spots.flatMap((s) => (within(box, s) ? [s.item] : wholly(s.inside, box)));
}

function touched<T>(spots: Spot<T>[], box: Edges): T[] {
  return spots.flatMap((s) => (s.inside.length ? touched(s.inside, box) : meets(box, s) ? [s.item] : []));
}

/**
 * What a box swept over the page takes: the outermost elements wholly inside it, so that a parent
 * and its child are never both taken. A paragraph as wide as the page may not fit in any box, so
 * when nothing does, the innermost elements it touches count. Bare space in a wrapper takes nothing.
 */
export function swept<T>(spots: Spot<T>[], box: Edges): T[] {
  const whole = wholly(spots, box);
  return whole.length ? whole : touched(spots, box);
}

/** Messages the injected SDK sends to the host page. */
export type SdkToHost =
  | { type: 'omni:ready'; version: string }
  | { type: 'omni:hover'; id: ElementId | null; rect: Rect | null }
  /** add: Shift+click, toggles the element in a multi-selection instead of replacing it. */
  | { type: 'omni:select'; id: ElementId; rect: Rect | null; live?: LiveInfo; add?: boolean; at?: TextSpot }
  | { type: 'omni:multi-rects'; rects: Record<ElementId, Rect> }
  /**
   * The page's animations: how many play (scrolling: of them, how many follow the scroll, not time),
   * and those on the selected element and the parts in it.
   */
  | { type: 'omni:animations'; count: number; scrolling: number; selected: PlayingOn | null }
  /** Outlines of the elements the host follows (those with notes). */
  | { type: 'omni:watched-rects'; rects: Record<ElementId, Rect> }
  /** HTML or text pasted while the document had focus (not while editing text). */
  | { type: 'omni:paste'; html: string; text: string }
  /** A live patch could not be applied (the view is out of step): re-render. */
  | { type: 'omni:patch-failed' }
  | { type: 'omni:rects'; hover: Rect | null; selected: Rect | null }
  | { type: 'omni:dynamic'; ids: ElementId[] }
  | { type: 'omni:blocked'; href: string }
  /** Editor shortcut pressed while the document had focus, e.g. "Mod+Z", "Delete", "Alt+ArrowUp". */
  | { type: 'omni:key'; combo: string }
  /** A file is being dragged over the document; the host shows its drop target. kinds = MIME types. */
  | { type: 'omni:drag'; kinds: string[] }
  /** An image was pasted while the document had focus (not while editing text). */
  | { type: 'omni:paste-image'; file: File }
  | { type: 'omni:scroll'; x: number; y: number }
  /** The element asked for an in-place text edit (double click). */
  | { type: 'omni:edit-request'; id: ElementId }
  | { type: 'omni:edit-start'; id: ElementId; traced: boolean }
  /** A script-drawn text was edited; the host traces it to the value it came from. */
  | { type: 'omni:traced-edit'; id: ElementId; anchor: ElementId | null; selector: string; old: string; new: string }
  | { type: 'omni:edit-end'; id: ElementId; html: string | null }
  /** Formatting at the caret, for the text toolbar. */
  | { type: 'omni:format-state'; bold: boolean; italic: boolean; underline: boolean; strike: boolean; link: string | null }
  | { type: 'omni:link-request'; href: string | null }
  /** others: the same about the rest of a multi-selection. */
  | { type: 'omni:styles'; id: ElementId; computed: ComputedStyles; palette: string[]; fonts: string[]; responsive: ResponsiveInfo; others: Record<ElementId, ResponsiveInfo> }
  /** The page's own breakpoints, read from its width @media rules. */
  | { type: 'omni:breakpoints'; bp: Breakpoints | null }
  | { type: 'omni:shape-done'; changes: ShapeChange[] }
  /** Drawing parts paint in document order, so arranging them moves them in the source. */
  | { type: 'omni:arrange-move'; moves: { id: ElementId; target: ElementId; position: 'before' | 'after' }[] }
  /** Something to tell the user. */
  | { type: 'omni:notice'; text: string }
  /** The style that keeps a new group from changing the layout. */
  | { type: 'omni:group-style'; style: string | null }
  /** Waiting for a click that takes the copied style. */
  | { type: 'omni:painter'; active: boolean }
  /** Right click in the document, in its viewport. */
  | { type: 'omni:context'; x: number; y: number }
  /** The styles elements need in their new place: the look they had, when they left a box, and where they were on screen. */
  | { type: 'omni:nesting-look'; changes: ShapeChange[] }
  /** What to show next to the pointer while reshaping: a size or an angle. */
  | { type: 'omni:shape-tip'; text: string }
  /** Dragging the selection around the page; guides are the lines it snapped to. */
  | { type: 'omni:moving'; active: boolean; guides: { x: number[]; y: number[] }; pull?: PullView | null }
  /** The selection was pulled out of its box, or put into another, and let go: these moves put it where it was shown, with the styles it had there. */
  | { type: 'omni:pull-out'; moves: PlacedMove[]; changes: ShapeChange[] }
  /** A box being swept over the page, with outlines of what it would take. No box: it has ended. */
  | { type: 'omni:sweep'; box: Rect | null; hits: Rect[] }
  /** A swept box was let go over these elements; add keeps what was already selected. */
  | { type: 'omni:sweep-done'; ids: ElementId[]; add: boolean }
  | { type: 'omni:siblings'; id: ElementId; items: { id: ElementId; rect: Rect }[] }
  /** The rules of the document's own style sheets that draw the element, the one most its own first. */
  | { type: 'omni:css-rules'; id: ElementId; rules: CssRuleRef[] };

/** Messages the host page sends to the injected SDK. */
export type HostToSdk =
  | { type: 'omni:select'; id: ElementId | null; reveal: boolean }
  | { type: 'omni:hover'; id: ElementId | null }
  | { type: 'omni:ping' }
  /** Elements that may be edited in place. */
  | { type: 'omni:editable'; ids: ElementId[] }
  | { type: 'omni:edit'; id: ElementId }
  /** Finish (true) or abandon (false) the current in-place edit. */
  | { type: 'omni:edit-finish'; commit: boolean }
  | { type: 'omni:format'; cmd: 'bold' | 'italic' | 'underline' | 'strikeThrough' | 'link' | 'unlink' | 'foreColor' | 'removeFormat'; value?: string }
  | { type: 'omni:patch'; patch: Patch }
  | { type: 'omni:preview-style'; id: ElementId; prop: string; value: string | null }
  | { type: 'omni:clear-preview'; id: ElementId }
  /** A handle is being dragged; x, y = the pointer, in the document's viewport. */
  | { type: 'omni:shape-start'; handle: BoxHandle | 'rotate'; x: number; y: number }
  | { type: 'omni:shape-move'; x: number; y: number; shift: boolean }
  | { type: 'omni:shape-end'; commit: boolean }
  | { type: 'omni:arrange'; cmd: ArrangeCommand }
  | { type: 'omni:align'; cmd: AlignCommand }
  /** Arrow keys when the editor has the focus. */
  | { type: 'omni:nudge'; dx: number; dy: number }
  /** A drag of the selection or a swept box, while the pointer is outside the page. free: Space is held, the box lets go. */
  | { type: 'omni:slide-move'; x: number; y: number; shift: boolean; alt: boolean; free?: boolean }
  | { type: 'omni:slide-press'; x: number; y: number }
  /** A press beside the page: dragging from it sweeps a box. */
  | { type: 'omni:sweep-press'; x: number; y: number; add: boolean }
  | { type: 'omni:slide-end'; commit: boolean }
  | { type: 'omni:try-group' }
  /** Exact values typed into the design panel; x and y are the distance from its place in the layout. */
  | { type: 'omni:set-box'; width?: number; height?: number; x?: number; y?: number }
  /** pick: copy the selection's style and wait for a click; paste: apply it to the selection. */
  | { type: 'omni:style'; action: 'copy' | 'pick' | 'paste' | 'cancel' }
  /** Try moves (or taking an element's tags away) in the live page, measure, and put everything back. */
  | { type: 'omni:try-nesting'; moves: PlacedMove[]; unwrap: ElementId | null }
  | { type: 'omni:scroll-to'; x: number; y: number }
  | { type: 'omni:request-styles'; id: ElementId }
  | { type: 'omni:request-siblings'; id: ElementId }
  | { type: 'omni:request-css-rules'; id: ElementId }
  /** Re-select by CSS selector (script-drawn elements get new ids on every render). */
  | { type: 'omni:select-selector'; selector: string }
  /** Extra selected elements (besides the main selection) whose outlines the host draws. */
  | { type: 'omni:multi'; ids: ElementId[] }
  /** Elements whose outlines the host follows besides the selection: those with notes. */
  | { type: 'omni:watch'; ids: ElementId[] }
  /** The page's animations held still or let go, played slower, or one element's (or the whole page's) played again from the start. */
  | { type: 'omni:animations'; paused?: boolean; rate?: number; replay?: ElementId | 'page' }
  /** Play an element's animations again from the start: one of its effects just changed. */
  | { type: 'omni:replay'; id: ElementId };

/** One animation playing on an element, as the page has it. */
export interface AnimationInfo {
  /** The @keyframes name, or the id a script gave it. */
  name: string;
  /** Milliseconds, each time round. */
  duration: number;
  /** How many times; null: for ever. */
  iterations: number | null;
  delay: number;
  /** It follows the scroll, not time. */
  scroll: boolean;
  /** It plays on a part inside the element, not the element itself. */
  inside: boolean;
  /** Its place in the animation-name list of the element it plays on; -1 when made by a script. */
  index: number;
  /** The part inside it plays on. */
  target: ElementId | null;
  /** Its curve, as CSS (animation-timing-function). */
  easing: string;
  /** One of the built-in effects. */
  preset: boolean;
}

/** An element's animation properties as computed: lists, an item for each name. */
export interface AnimationStyle {
  name: string;
  duration: string;
  delay: string;
  iterations: string;
  easing: string;
}

/** What plays on the selected element, and on the parts in it. */
export interface PlayingOn {
  id: ElementId;
  list: AnimationInfo[];
  style: AnimationStyle;
  /** The animation properties of the parts inside that play, to change theirs from here. */
  parts: Record<ElementId, AnimationStyle>;
  /** The animation its own CSS gives it, which a built-in effect plays in place of. */
  replaced: string | null;
}

/** The items of a CSS list value ("0.8s, 2s"; commas inside brackets are not breaks). */
export function splitCssList(value: string): string[] {
  const out: string[] = [];
  let depth = 0, from = 0;
  for (let i = 0; i < value.length; i++) {
    const c = value[i];
    if (c === '(') depth++;
    else if (c === ')') depth = Math.max(0, depth - 1);
    else if (c === ',' && depth === 0) { out.push(value.slice(from, i).trim()); from = i + 1; }
  }
  out.push(value.slice(from).trim());
  return out.filter(Boolean);
}

/**
 * A list value for count animations with one item changed. A shorter list repeats, as CSS reads it,
 * so the others keep what they had.
 */
export function cssListWith(list: string, count: number, index: number, value: string): string {
  const items = splitCssList(list);
  const full = Array.from({ length: Math.max(count, index + 1) }, (_, i) => items.length ? items[i % items.length]! : value);
  full[index] = value;
  return full.join(', ');
}

/** Where in an element's own text a click landed: which of its child nodes, and how many characters in. */
export interface TextSpot {
  child: number;
  offset: number;
}

/**
 * An element inside script-drawn content, as it is at run time. Generated
 * elements (not in the source) get ids starting with "g".
 */
export interface LiveInfo {
  /** Nearest element that exists in the source. */
  anchor: ElementId | null;
  /** A part of an SVG drawing. */
  inSvg: boolean;
  /** CSS selector that finds the element in the running page. */
  selector: string;
  tag: string;
  text: string;
  /** Its text can be changed (and traced to the value it is drawn from). */
  editable: boolean;
  /** Editable right in the page; otherwise (SVG text) the editor overlays an input. */
  inPlace: boolean;
  generated: boolean;
}

/** Computed styles the design panel shows. Colors are #RRGGBB or "transparent". */
export interface ComputedStyles {
  color: string;
  backgroundColor: string;
  fontSize: number;
  fontWeight: number;
  fontStyle: string;
  textDecoration: string;
  textAlign: string;
  lineHeight: number | null;
  letterSpacing: number;
  fontFamily: string;
  opacity: number;
  borderRadius: number;
  padding: number;
  display: string;
  /** Rendered size in CSS pixels. */
  width: number;
  height: number;
  marginTop: number;
  marginBottom: number;
  marginLeft: number;
  marginRight: number;
  borderWidth: number;
  borderColor: string;
  borderStyle: string;
  boxShadow: string;
  /** Degrees. */
  rotate: number;
  /** It has been dragged away from where the layout puts it. */
  moved: boolean;
  x: number;
  y: number;
}

export const SDK_VERSION = '0.1.0';

/** Attribute carrying the ephemeral id in the render copy. */
export const ID_ATTR = 'data-omni-id';
/** Marks tags the server injected into the render copy; they are not part of the document. */
export const INJECTED_ATTR = 'data-omni-injected';

// ---------------------------------------------------------------- inside a code editor

// The editor can run inside a VS Code webview (?embed=vscode): it tells the extension around it
// what is selected, so the code editor selects the same source, and the extension tells it what
// the code points at.

export type EmbedToHost =
  /**
   * The selection, the main element first; script-drawn parts are given as their nearest element in
   * the source. rules: the main element's CSS rules, when CSS is shown. html: false when only those
   * are, not the elements' own code.
   */
  | { type: 'omni-embed:select'; docId: string; ids: ElementId[]; rules?: CssRuleRef[]; html?: boolean }
  /** Does the picked code go to the agent with each message? on: make it so, or not. */
  | { type: 'omni-embed:attach'; docId: string; on?: boolean }
  /** The notes on this document, after leaving one on an element, changing one or taking one off. */
  | { type: 'omni-embed:notes'; docId: string; add?: { id: ElementId; text: string }; edit?: { note: string; text?: string; held?: boolean }; remove?: string };

export type EmbedFromHost =
  /** The code's cursor is in this element. */
  | { type: 'omni-embed:select'; id: ElementId }
  /** The picked code goes to the agent with each message; can: it could here (an agent to tell, the file in the folder it works in). */
  | { type: 'omni-embed:attach'; on: boolean; can: boolean }
  | { type: 'omni-embed:notes'; notes: NoteView[] };

/**
 * VS Code's theme, as it gives it to the webview: the webview passes it on to the editor in its frame
 * (which asks with a bare { type: 'omni-embed:theme' }), and again each time the theme changes.
 * vars: VS Code's --vscode-* colors and fonts.
 */
export interface EmbedTheme { type: 'omni-embed:theme'; kind: 'light' | 'dark' | 'high-contrast' | 'high-contrast-light'; vars: Record<string, string> }

/**
 * A note the user left on an element for the agent. waiting: goes with the next message; held: kept
 * back; sent: the agent was told; done: the element changed since it was told.
 */
export interface NoteView {
  note: string;
  text: string;
  state: 'waiting' | 'held' | 'sent' | 'done';
  /** The element now; null when it is not found any more. */
  id: ElementId | null;
  /** "<h1> line 12". */
  where: string;
}

// ---------------------------------------------------------------- content signatures

/**
 * An element's own content: its id'd children, parser-implied wrappers, and
 * whitespace-collapsed text. The server computes it from the source parse, the
 * SDK from the live DOM; a mismatch means scripts rendered or changed it.
 */
export interface SignatureNode {
  kind: 'element' | 'text' | 'other';
  /** Element tag (localName). */
  tag?: string;
  /** Ephemeral id, or null for parser-implied / script-created elements. */
  id?: ElementId | null;
  injected?: boolean;
  text?: string;
  children?: Iterable<SignatureNode>;
}

export function signatureTokens(children: Iterable<SignatureNode>, out: string[] = []): string[] {
  for (const c of children) {
    if (c.kind === 'text') {
      const t = (c.text ?? '').replace(/\s+/g, ' ').trim();
      if (t) out.push(`"${t}`);
    } else if (c.kind === 'element' && !c.injected) {
      if (c.id) out.push(`#${c.id}`);
      else {
        out.push(`+${c.tag}`);
        signatureTokens(c.children ?? [], out);
        out.push('-');
      }
    }
  }
  return out;
}

/** 32-bit FNV-1a, hex. */
export function fnv1a(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export const signatureHash = (children: Iterable<SignatureNode>) => fnv1a(signatureTokens(children).join('\u0001'));
