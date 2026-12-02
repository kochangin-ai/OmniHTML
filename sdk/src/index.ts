// Injected into the sandboxed document iframe (D3). Must stay dependency-free:
// it is bundled into a single classic script with only @omnihtml/shared inlined.
import {
  EDITOR_PROPS, FLUID_PROPS, ID_ATTR, INJECTED_ATTR, MOVABLE, PULL, SDK_VERSION, boundAt, boundOfMedia, breakpointsOf, isFluid, normSelector, parseWidthMedia, shapeKind, signatureHash, splitCssList, swept,
  type AnimationInfo, type AnimationStyle, type PlayingOn, type Breakpoints, type CssRuleRef, type PullGauge, type PullView, type ResponsiveInfo, type WidthRange, type AlignCommand, type ArrangeCommand, type BoxHandle, type ComputedStyles, type PlacedMove, type ElementId, type HostToSdk, type ShapeKind, type LiveInfo, type Patch, type Rect, type SdkToHost, type ShapeChange, type SignatureNode, type Spot, type TextSpot,
} from '@omnihtml/shared';

/** Tabs, accordions and toggles change what the page shows without leaving it, so clicks reach them. */
const IN_PAGE_CONTROL = "[aria-expanded], [aria-controls], [aria-pressed], [aria-selected], [role='tab']";
const FIELD = 'input, textarea, select, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]';

/** Run-time ids for elements a script created; they are not in the source. */
const GEN_ATTR = 'data-omni-gen';
let genSeq = 0;
const INLINE = new Set(['a', 'abbr', 'b', 'bdi', 'br', 'cite', 'code', 'em', 'i', 'kbd', 'mark', 'q', 's', 'small', 'span', 'strong', 'sub', 'sup', 'time', 'u', 'var']);

const post = (msg: SdkToHost) => window.parent.postMessage(msg, '*');
const byId = (id: ElementId) => id.startsWith('g')
  ? document.querySelector<HTMLElement>(`[${GEN_ATTR}="${CSS.escape(id)}"]`)
  : document.querySelector<HTMLElement>(`[${ID_ATTR}="${CSS.escape(id)}"]`);
const owner = (target: EventTarget | null): HTMLElement | null =>
  target instanceof Element ? target.closest<HTMLElement>(`[${ID_ATTR}]`) : null;
const idOf = (el: Element | null) => el?.getAttribute(ID_ATTR) ?? el?.getAttribute(GEN_ATTR) ?? null;

/** Inside content a script draws or changes (🔒)? */
function inDynamic(el: Element | null): boolean {
  for (let a = el ? owner(el) : null; a; a = owner(a.parentElement)) if (dynamic.has(idOf(a)!)) return true;
  return false;
}

/**
 * What a click picks. In script-drawn content that is the element under the
 * pointer itself (a bar, a label, a cell), even though it is not in the source.
 */
function pick(target: EventTarget | null): Element | null {
  if (!(target instanceof Element)) return null;
  const own = owner(target);
  if (own && target !== own && !target.closest(`[${INJECTED_ATTR}]`) && inDynamic(own)) {
    if (!target.hasAttribute(GEN_ATTR)) target.setAttribute(GEN_ATTR, `g${++genSeq}`);
    return target;
  }
  return own;
}

/** A selector that finds el in the running page; prefers a unique id, then counts siblings. */
function selectorOf(el: Element): string {
  const parts: string[] = [];
  for (let e: Element | null = el; e && e !== document.documentElement; e = e.parentElement) {
    const id = e.getAttribute('id');
    if (id && document.querySelectorAll(`#${CSS.escape(id)}`).length === 1) { parts.unshift(`#${CSS.escape(id)}`); break; }
    if (e === document.body) { parts.unshift('body'); break; }
    let n = 1;
    for (let sib = e.previousElementSibling; sib; sib = sib.previousElementSibling) if (sib.localName === e.localName) n++;
    parts.unshift(`${CSS.escape(e.localName)}:nth-of-type(${n})`);
  }
  return parts.join(' > ');
}

/** Plain text (maybe with inline tags) in an HTML element: editable in place, then traced to its data. */
const tracedEditable = (el: Element): el is HTMLElement =>
  el instanceof HTMLElement && !!el.textContent?.trim() && [...el.querySelectorAll('*')].every((c) => INLINE.has(c.localName));

function liveInfo(el: Element): LiveInfo | undefined {
  if (!inDynamic(el)) return undefined;
  const generated = !el.hasAttribute(ID_ATTR);
  return {
    anchor: idOf(owner(generated ? el.parentElement : el)),
    inSvg: inSvg(el),
    selector: selectorOf(el),
    tag: el.localName,
    text: (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 300),
    // SVG text cannot be contenteditable, but its text can still be traced.
    editable: tracedEditable(el) || (el instanceof SVGElement && /^(text|tspan|textPath)$/.test(el.localName) && !!el.textContent?.trim()),
    inPlace: tracedEditable(el),
    generated,
  };
}

/** The element's CSS `rotate`, in degrees. */
function rotationOf(el: Element): number {
  const r = getComputedStyle(el).rotate;
  return r === 'none' ? 0 : Number(/(-?[\d.]+)deg/.exec(r)?.[1] ?? 0);
}

function rectOf(el: Element | null): Rect | null {
  if (!el || !el.isConnected) return null;
  const r = el.getBoundingClientRect();
  const rect: Rect = { x: r.left, y: r.top, w: r.width, h: r.height };
  const angle = rotationOf(el);
  if (angle) {
    const own = el instanceof HTMLElement ? { width: el.offsetWidth, height: el.offsetHeight } : flatRect(el as Boxed);
    rect.turned = { w: own.width, h: own.height, angle };
  }
  return rect;
}

const sameRect = (a: Rect | null, b: Rect | null) =>
  a === b || (!!a && !!b && Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5 && Math.abs(a.w - b.w) < 0.5 && Math.abs(a.h - b.h) < 0.5
    && a.turned?.angle === b.turned?.angle && a.turned?.w === b.turned?.w && a.turned?.h === b.turned?.h);

// ---------------------------------------------------------------- hover and selection

let hovered: Element | null = null;
let selected: Element | null = null;
let multi: ElementId[] = [];
let lastMulti = '';
/** Elements the host follows besides the selection (those with notes). */
let watched: ElementId[] = [];
let lastWatched = '';
let lastHover: Rect | null = null;
let lastSelected: Rect | null = null;

function setHover(el: Element | null): void {
  if (el === hovered) return;
  hovered = el;
  lastHover = rectOf(el);
  post({ type: 'omni:hover', id: idOf(el), rect: lastHover });
}

function setSelected(el: Element | null, announce: boolean, at?: TextSpot): void {
  flushNudge();
  selected?.removeAttribute(MOVE_ATTR);
  selected = el;
  if (el && canMove(el)) el.setAttribute(MOVE_ATTR, '');
  lastSelected = rectOf(el);
  const id = idOf(el);
  if (announce && id) post({ type: 'omni:select', id, rect: lastSelected, live: liveInfo(el!), at });
  else post({ type: 'omni:rects', hover: lastHover, selected: lastSelected });
  postAnimations();
}

/**
 * The character a click landed on, in the element's own text: the host shows that exact spot in the
 * code. The page's DOM and the source parse alike, so child positions match unless a script moved them.
 */
function textSpotAt(el: Element, x: number, y: number): TextSpot | undefined {
  const caret = document.caretRangeFromPoint?.(x, y);
  const node = caret?.startContainer;
  if (!caret || !node || node.nodeType !== Node.TEXT_NODE || node.parentElement !== el || inDynamic(el)) return undefined;
  return { child: [...el.childNodes].indexOf(node as ChildNode), offset: caret.startOffset };
}

// ---------------------------------------------------------------- the page's animations
// Played again, held still or slowed down from the editor, as a browser's developer tools do. The Web
// Animations API sees CSS animations and those a script makes with it; motion a script draws frame by
// frame (a canvas, a library's own loop) is not its. Scroll-driven ones follow the scroll, not time.

let animPaused = false;
let animRate = 1;
let lastAnimations = '';
/** Those held still here: letting go plays only them, not one the page itself keeps still. */
const heldHere = new WeakSet<Animation>();

const isTransition = (a: Animation) => typeof CSSTransition !== 'undefined' && a instanceof CSSTransition;
const scrollDriven = (a: Animation) => !!a.timeline && typeof DocumentTimeline !== 'undefined' && !(a.timeline instanceof DocumentTimeline);
/** The page's animations; a hover's short transitions are not among them. */
const pageAnimations = (root?: Element) => (root ? root.getAnimations({ subtree: true }) : document.getAnimations()).filter((a) => !isTransition(a));

/** An element's animation properties as computed. */
function animationStyle(el: Element): AnimationStyle {
  const cs = getComputedStyle(el);
  return { name: cs.animationName, duration: cs.animationDuration, delay: cs.animationDelay, iterations: cs.animationIterationCount, easing: cs.animationTimingFunction };
}

function animationInfo(a: Animation, el: Element, styleOf: (el: Element) => AnimationStyle): AnimationInfo {
  const timing = a.effect?.getComputedTiming();
  const target = a.effect instanceof KeyframeEffect ? a.effect.target : null;
  const name = (a as CSSAnimation).animationName || a.id || 'animation';
  const inside = !!target && target !== el;
  // Where it is in the lists of the element it plays on, to change it there and leave the others as they are.
  const style = styleOf(target ?? el);
  const index = typeof CSSAnimation !== 'undefined' && a instanceof CSSAnimation ? splitCssList(style.name).indexOf(a.animationName) : -1;
  const easings = splitCssList(style.easing);
  return {
    name,
    duration: Number(timing?.duration) || 0,
    iterations: timing?.iterations === Infinity ? null : timing?.iterations ?? 1,
    delay: timing?.delay ?? 0,
    scroll: scrollDriven(a),
    inside,
    index,
    target: inside ? idOf(target) : null,
    easing: index >= 0 && easings.length ? easings[index % easings.length]! : '',
    preset: name.startsWith('omni-fx-'),
  };
}

/** One of the element's animations as its CSS sets it, when none plays now (it played once and is over). */
function setAnimation(style: AnimationStyle, name: string, index: number): AnimationInfo {
  const item = (list: string) => { const items = splitCssList(list); return items.length ? items[index % items.length]! : ''; };
  const ms = (t: string) => (/ms$/.test(t) ? parseFloat(t) : parseFloat(t) * 1000) || 0;
  const iterations = item(style.iterations);
  return {
    name, duration: ms(item(style.duration)), delay: ms(item(style.delay)),
    iterations: iterations === 'infinite' ? null : parseFloat(iterations) || 1,
    scroll: false, inside: false, index, target: null, easing: item(style.easing), preset: name.startsWith('omni-fx-'),
  };
}

/**
 * The animation the element's own CSS gives it: its style attribute, else the rule that wins of those
 * for the screen it is shown on. A built-in effect plays in place of it.
 */
function pageAnimationName(el: Element): string | null {
  const own = (el as HTMLElement).style?.animationName;
  if (own) return own === 'none' ? null : own;
  let best: { name: string; spec: number[] } | null = null;
  for (const sheet of document.styleSheets) {
    const owner = sheet.ownerNode instanceof Element ? sheet.ownerNode : null;
    if (owner?.hasAttribute('data-omni-effects') || owner?.hasAttribute(INJECTED_ATTR)) continue;
    let rules: CSSRuleList;
    try { rules = sheet.cssRules; } catch { continue; }
    const walk = (list: CSSRuleList, on: boolean) => {
      for (const r of list) {
        if (r instanceof CSSStyleRule) {
          const name = on ? r.style.animationName : '';
          const hit = name ? ruleHit(el, r.selectorText) : null;
          // Of equals, the later wins.
          if (hit && !hit.state && (!best || cmpSpec(hit.spec, best.spec) >= 0)) best = { name, spec: hit.spec };
        } else if (r instanceof CSSMediaRule) walk(r.cssRules, on && matchMedia(r.media.mediaText).matches);
        else if (r instanceof CSSGroupingRule) walk(r.cssRules, on);
      }
    };
    walk(rules, true);
  }
  const found = best as { name: string } | null;
  return found && found.name !== 'none' ? found.name : null;
}

/** Tell the host what plays: on the page, and on the selection. Only when that changed. */
function postAnimations(): void {
  const all = pageAnimations();
  const id = idOf(selected);
  let playing: PlayingOn | null = null;
  if (selected && id) {
    // Each element's lists read once: the selection's, and those of the parts inside that play.
    const styles = new Map<Element, AnimationStyle>();
    const styleOf = (el: Element) => { let s = styles.get(el); if (!s) styles.set(el, s = animationStyle(el)); return s; };
    const style = styleOf(selected);
    const running = pageAnimations(selected).map((a) => animationInfo(a, selected!, styleOf));
    // Its own in the order its CSS names them, those that played once and are over too: they are
    // still set on it, to be changed or played again.
    const own = splitCssList(style.name).flatMap((name, index) => name === 'none' ? [] : [running.find((a) => !a.inside && a.index === index) ?? setAnimation(style, name, index)]);
    const list = [...own, ...running.filter((a) => a.inside || a.index < 0)];
    const parts: Record<ElementId, AnimationStyle> = {};
    for (const [el, s] of styles) { const part = el !== selected ? idOf(el) : null; if (part) parts[part] = s; }
    playing = { id, list, style, parts, replaced: own.some((a) => a.preset) ? pageAnimationName(selected) : null };
  }
  const msg: SdkToHost = { type: 'omni:animations', count: all.length, scrolling: all.filter(scrollDriven).length, selected: playing };
  const key = JSON.stringify(msg);
  if (key !== lastAnimations) { lastAnimations = key; post(msg); }
}

/** Keep the page's animations as the editor set them: new ones too, as they start. */
function holdAnimations(): void {
  for (const a of pageAnimations()) {
    if (a.playbackRate !== animRate) a.updatePlaybackRate(animRate);
    if (animPaused && a.playState === 'running' && !scrollDriven(a)) { a.pause(); heldHere.add(a); }
  }
}

function setAnimations(msg: Extract<HostToSdk, { type: 'omni:animations' }>): void {
  if (typeof msg.rate === 'number' && msg.rate > 0) animRate = msg.rate;
  if (typeof msg.paused === 'boolean' && msg.paused !== animPaused) {
    animPaused = msg.paused;
    if (!animPaused) for (const a of pageAnimations()) if (heldHere.has(a)) { heldHere.delete(a); a.play(); }
  }
  if (msg.replay) {
    const root = msg.replay === 'page' ? undefined : byId(msg.replay) ?? undefined;
    if (msg.replay === 'page' || root) for (const a of pageAnimations(root)) if (!scrollDriven(a)) { heldHere.delete(a); a.cancel(); a.play(); }
  }
  holdAnimations();
  postAnimations();
}

// Keep the host's overlay glued to the elements through scrolling, layout and animation.
function trackRects(): void {
  if (selected && !selected.isConnected) selected = null;
  const h = rectOf(hovered), s = rectOf(selected);
  if (!sameRect(h, lastHover) || !sameRect(s, lastSelected)) {
    lastHover = h; lastSelected = s;
    post({ type: 'omni:rects', hover: h, selected: s });
  }
  if (multi.length || lastMulti) {
    const rects: Record<ElementId, Rect> = {};
    for (const id of multi) { const r = rectOf(byId(id)); if (r) rects[id] = r; }
    const key = JSON.stringify(rects);
    if (key !== lastMulti) { lastMulti = multi.length ? key : ''; post({ type: 'omni:multi-rects', rects }); }
  }
  if (watched.length || lastWatched) {
    const rects: Record<ElementId, Rect> = {};
    for (const id of watched) { const r = rectOf(byId(id)); if (r) rects[id] = r; }
    const key = JSON.stringify(rects);
    if (key !== lastWatched) { lastWatched = watched.length ? key : ''; post({ type: 'omni:watched-rects', rects }); }
  }
  requestAnimationFrame(trackRects);
}

// ---------------------------------------------------------------- click policy

function onClick(e: MouseEvent): void {
  const target = e.target instanceof Element ? e.target : null;
  if (!target || revealing) return;
  // The click that ends a drag is not a click.
  if (swallowClick) { swallowClick = false; e.preventDefault(); e.stopPropagation(); return; }
  if (painterOn) {
    e.preventDefault();
    e.stopPropagation();
    setPainter(false);
    const el = pick(target);
    if (el) { setSelected(el, true); pasteLook([el]); }
    return;
  }
  if (editing?.el.contains(target)) { e.stopPropagation(); return; }
  const link = target.closest('a[href]');
  const href = link?.getAttribute('href') ?? '';
  if (link && !href.startsWith('#')) {
    // Leaving the document would unload the editor's view of it.
    e.preventDefault();
    post({ type: 'omni:blocked', href });
  }
  const button = target.closest("button, [role='button'], input[type='submit'], input[type='button'], input[type='reset']");
  // A tab still switches, even one that only names its panel or sits in a row beside the panels.
  if (button && !button.matches(IN_PAGE_CONTROL) && !controlled(button).length && !tabPairs().some((p) => p.row.some((t) => t.contains(button)))) {
    // A bare button may submit, delete or route away; only selection happens.
    e.preventDefault();
    e.stopPropagation();
  }
  // Anything else is only picked: a page that takes any click for "next slide" would move on with it.
  if (!forPage(target)) e.stopPropagation();
  const el = pick(target);
  if (el && e.shiftKey && idOf(el)) {
    // Shift+click adds to (or removes from) a multi-selection; the host keeps the list.
    e.preventDefault();
    post({ type: 'omni:select', id: idOf(el)!, rect: rectOf(el), add: true });
    return;
  }
  if (el) setSelected(el, true, textSpotAt(el, e.clientX, e.clientY));
}

// ---------------------------------------------------------------- hidden parts: tabs and folds

/** Never on screen, whatever is pressed. */
const UNSEEN = 'head, script, style, template, noscript, link, meta, base, title, datalist, option, optgroup';
/** Set while the SDK presses one of the page's controls: the page handles that click, the editor does not. */
let revealing = false;
let revealSeq = 0;

/**
 * Laid out and not made invisible: what a reader sees once scrolled to it. A closed <details> still
 * lays out what it folds, so boxes alone do not tell.
 */
const shown = (el: Element) => typeof el.checkVisibility === 'function'
  ? el.checkVisibility({ visibilityProperty: true })
  : el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';

/**
 * Elements a control names, so it shows or hides part of this page: `aria-controls`, `href="#…"`,
 * or a data attribute holding an id (`data-tab="t2"`, `data-target="#faq"`).
 */
function controlled(ctrl: Element): Element[] {
  const out: Element[] = [];
  for (const a of ctrl.attributes) {
    const named = a.name === 'aria-controls' ? a.value.split(/\s+/)
      : a.name === 'href' ? (a.value.startsWith('#') ? [a.value] : [])
      : a.name.startsWith('data-') && !a.name.startsWith('data-omni') ? [a.value.trim()] : [];
    for (const v of named) {
      const id = v.startsWith('#') ? v.slice(1) : v;
      const el = id ? document.getElementById(id) : null;
      if (el && el !== ctrl && !out.includes(el)) out.push(el);
    }
  }
  return out;
}

/** Controls that name this element, the most explicit kind first. */
function namedBy(box: Element): Element[] {
  if (!box.id) return [];
  const all = [...document.body.querySelectorAll('*')].filter((c) => !box.contains(c) && controlled(c).includes(box));
  const rank = (c: Element) => c.hasAttribute('aria-controls') ? 0 : c.localName === 'a' ? 2 : 1;
  return all.sort((a, b) => rank(a) - rank(b));
}

const clickable = (el: Element) =>
  el.matches('button, a[href^="#"], a:not([href]), [role="tab"], [role="button"], [tabindex], label') || getComputedStyle(el).cursor === 'pointer';

/** What the page itself is told of a click on: its links and controls, and what it shows as clickable. */
function forPage(target: Element): boolean {
  if (target.closest(`a[href], button, label, summary, [onclick], [role='button'], [role='link'], [role='checkbox'], [role='switch'], [role='menuitem'], ${FIELD}, ${IN_PAGE_CONTROL}`)) return true;
  // The cursor is inherited: one shown over a box is shown over what is in it.
  if (getComputedStyle(target).cursor === 'pointer') return true;
  return tabPairs().some((p) => p.row.some((t) => t.contains(target)));
}

/** The one item that looks pressed: marked selected, or wearing a class the others lack. */
function pressedIn(items: Element[]): number {
  const marked = items.findIndex((e) => e.getAttribute('aria-selected') === 'true' || e.getAttribute('aria-pressed') === 'true' || (e.getAttribute('aria-current') ?? 'false') !== 'false');
  if (marked >= 0) return marked;
  const odd = items.map((e, i) => [...e.classList].some((c) => items.every((o, j) => j === i || !o.classList.contains(c))) ? i : -1).filter((i) => i >= 0);
  return odd.length === 1 ? odd[0]! : -1;
}

/**
 * Tabs that name nothing: a row of like controls and a stack of like panels, matched by position.
 * They pair only when the control that looks pressed stands where the one panel that shows does.
 */
function tabPairs(): { row: Element[]; panels: Element[] }[] {
  const rows: Element[][] = [], stacks: { panels: Element[]; open: number }[] = [];
  for (const parent of [document.body, ...document.body.querySelectorAll('*')]) {
    if (parent.childElementCount < 2 || parent.matches(UNSEEN)) continue;
    const groups = new Map<string, Element[]>();
    for (const c of parent.children) {
      if (c.matches(UNSEEN)) continue;
      const role = c.getAttribute('role');
      const key = role === 'tab' || role === 'tabpanel' ? role : `${c.localName}.${c.classList[0] ?? ''}`;
      groups.set(key, [...groups.get(key) ?? [], c]);
    }
    for (const g of groups.values()) {
      if (g.length < 2) continue;
      const open = g.filter(shown);
      if (open.length === 1) stacks.push({ panels: g, open: g.indexOf(open[0]!) });
      else if (open.length === g.length && g.every(clickable) && pressedIn(g) >= 0) rows.push(g);
    }
  }
  const depth = (a: Element, b: Element) => { let d = 0; for (let e: Element | null = a.parentElement; e; e = e.parentElement) if (e.contains(b)) d++; return d; };
  const pairs: { row: Element[]; panels: Element[] }[] = [];
  for (const row of rows) {
    const fits = stacks.filter((s) => s.panels.length === row.length && s.open === pressedIn(row) && !s.panels.some((p) => p.contains(row[0]!)));
    // The stack nearest to the row is the one it switches.
    const best = fits.sort((a, b) => depth(row[0]!, b.panels[0]!) - depth(row[0]!, a.panels[0]!))[0];
    if (best) pairs.push({ row, panels: best.panels });
  }
  return pairs;
}

/** The page's own click on one of its controls, as a reader's would be. */
function pressControl(ctrl: Element): void {
  revealing = true;
  try {
    if (ctrl instanceof HTMLElement) ctrl.click();
    else ctrl.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
  } finally {
    revealing = false;
  }
}

/** A frame for the page to react to a press (a framework renders on its own time). */
const reacted = () => new Promise<void>((done) => { requestAnimationFrame(() => done()); setTimeout(done, 60); });

/** Show one hidden box: open its <details>, or press the tab or toggle that shows it. */
async function uncover(box: Element): Promise<boolean> {
  const parent = box.parentElement;
  if (parent instanceof HTMLDetailsElement && !parent.open) { parent.open = true; return shown(box); }
  const tabs = tabPairs().flatMap((p) => { const i = p.panels.indexOf(box); return i >= 0 ? [p.row[i]!] : []; });
  for (const ctrl of [...namedBy(box).slice(0, 2), ...tabs]) {
    if (!shown(ctrl)) continue;
    pressControl(ctrl);
    await reacted();
    if (shown(box)) return true;
  }
  // A question and its folded answer, side by side in their own box.
  const toggle = box.previousElementSibling;
  if (parent?.childElementCount === 2 && toggle && shown(toggle) && clickable(toggle)) {
    pressControl(toggle);
    await reacted();
    if (shown(box)) return true;
    pressControl(toggle); // not what it does: put it back
  }
  return false;
}

/**
 * Bring a hidden element into view the way a reader would, outer tabs before inner ones. Only the
 * page's own controls are used, so its scripts keep track; the source is not touched.
 */
async function unhide(el: Element): Promise<void> {
  const seq = ++revealSeq;
  // A box of display: contents has none of its own; its children are what shows.
  if (!document.body.contains(el) || el.closest(UNSEEN) || getComputedStyle(el).display === 'contents') return;
  for (let step = 0; step < 6 && seq === revealSeq && !shown(el); step++) {
    // The outermost box that hides it.
    let box: Element | null = null;
    for (let e: Element | null = el; e && e !== document.body; e = e.parentElement) if (!shown(e)) box = e;
    if (!box || !(await uncover(box))) return;
  }
}

// ---------------------------------------------------------------- in-place text editing

let editable = new Set<ElementId>();
let editing: { el: HTMLElement; id: ElementId; original: string; attr: string | null; traced: boolean; text: string } | null = null;
let savedRange: Range | null = null;

/**
 * Start editing in place. Source elements edit as rich text; script-drawn text
 * edits as plain text, and the change is traced back to the value it came from.
 */
function beginEdit(el: HTMLElement, at?: { x: number; y: number }): void {
  const id = idOf(el);
  if (!id) return;
  const traced = !editable.has(id);
  if (traced && !(inDynamic(el) && tracedEditable(el))) return;
  if (editing) finishEdit(true);
  editing = { el, id, original: el.innerHTML, attr: el.getAttribute('contenteditable'), traced, text: el.textContent ?? '' };
  el.setAttribute('contenteditable', 'true');
  el.focus({ preventScroll: true });
  const sel = getSelection();
  const range = at ? document.caretRangeFromPoint?.(at.x, at.y) : null;
  if (sel) {
    sel.removeAllRanges();
    if (range && el.contains(range.startContainer)) sel.addRange(range);
    else { const r = document.createRange(); r.selectNodeContents(el); sel.addRange(r); }
  }
  setSelected(el, false);
  post({ type: 'omni:edit-start', id, traced });
  reportFormat();
}

function finishEdit(commit: boolean): void {
  if (!editing) return;
  const { el, id, original, attr, traced, text } = editing;
  editing = null;
  savedRange = null;
  if (attr === null) el.removeAttribute('contenteditable'); else el.setAttribute('contenteditable', attr);
  if (!commit) {
    el.innerHTML = original;
    observer?.takeRecords();
  }
  getSelection()?.removeAllRanges();
  if (traced) {
    // The typed text stays visible until the page re-renders from the changed data.
    const next = el.textContent ?? '';
    post({ type: 'omni:edit-end', id, html: null });
    if (commit && next !== text) post({ type: 'omni:traced-edit', id, anchor: idOf(owner(el.hasAttribute(ID_ATTR) ? el : el.parentElement)), selector: selectorOf(el), old: text, new: next });
    return;
  }
  const html = el.innerHTML;
  post({ type: 'omni:edit-end', id, html: commit && html !== original ? html : null });
}

function reportFormat(): void {
  if (!editing) return;
  const sel = getSelection();
  const node = sel?.anchorNode ?? null;
  if (!node || !editing.el.contains(node)) return;
  savedRange = sel!.rangeCount ? sel!.getRangeAt(0).cloneRange() : null;
  const link = (node instanceof Element ? node : node.parentElement)?.closest('a');
  post({
    type: 'omni:format-state',
    bold: document.queryCommandState('bold'),
    italic: document.queryCommandState('italic'),
    underline: document.queryCommandState('underline'),
    strike: document.queryCommandState('strikeThrough'),
    link: link && editing.el.contains(link) ? link.getAttribute('href') : null,
  });
}

function format(cmd: Extract<HostToSdk, { type: 'omni:format' }>): void {
  if (!editing) return;
  editing.el.focus({ preventScroll: true });
  const sel = getSelection();
  if (savedRange && sel) { sel.removeAllRanges(); sel.addRange(savedRange); }
  switch (cmd.cmd) {
    case 'foreColor':
      document.execCommand('styleWithCSS', false, 'true');
      document.execCommand('foreColor', false, cmd.value);
      document.execCommand('styleWithCSS', false, 'false');
      break;
    case 'link': {
      if (!cmd.value) break;
      if (sel?.isCollapsed) document.execCommand('insertHTML', false, `<a href="${cmd.value.replace(/"/g, '&quot;')}">${cmd.value.replace(/</g, '&lt;')}</a>`);
      else document.execCommand('createLink', false, cmd.value);
      break;
    }
    case 'removeFormat':
      document.execCommand('removeFormat');
      document.execCommand('unlink');
      break;
    default:
      document.execCommand('styleWithCSS', false, 'false');
      document.execCommand(cmd.cmd);
  }
  reportFormat();
}

function onPaste(e: ClipboardEvent): void {
  if (!editing) {
    // A pasted image goes into the document (the editor decides where), unless the page's own field has focus.
    if (e.target instanceof Element && e.target.closest(FIELD)) return;
    const file = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith('image/'));
    if (file) { e.preventDefault(); post({ type: 'omni:paste-image', file }); return; }
    const html = e.clipboardData?.getData('text/html') ?? '', text = e.clipboardData?.getData('text/plain') ?? '';
    if (html || text) { e.preventDefault(); post({ type: 'omni:paste', html, text }); }
    return;
  }
  if (!editing.el.contains(e.target as Node)) return;
  // Plain text only: pasted markup would bring in styles and structure from elsewhere.
  e.preventDefault();
  e.stopPropagation();
  const lines = (e.clipboardData?.getData('text/plain') ?? '').replace(/\r\n?/g, '\n').split('\n');
  lines.forEach((line, i) => {
    if (i > 0) document.execCommand('insertLineBreak');
    if (line) document.execCommand('insertText', false, line);
  });
}

/** Copy the selected element as HTML (without editor ids) and as plain text. */
function onCopy(e: ClipboardEvent, cut: boolean): void {
  if (editing || !selected || (e.target instanceof Element && e.target.closest(FIELD))) return;
  if (getSelection()?.toString()) return; // the user selected text: let the browser copy that
  const copy = selected.cloneNode(true) as Element;
  for (const el of [copy, ...copy.querySelectorAll('*')]) {
    for (const a of [...el.attributes]) if (a.name.startsWith('data-omni-') || (a.name === 'contenteditable' && el === copy)) el.removeAttribute(a.name);
  }
  e.preventDefault();
  e.clipboardData?.setData('text/html', copy.outerHTML);
  e.clipboardData?.setData('text/plain', (selected.textContent ?? '').trim());
  if (cut) post({ type: 'omni:key', combo: 'Delete' });
}

// ---------------------------------------------------------------- keyboard

function combo(e: KeyboardEvent): string {
  const key = e.key.length === 1 ? e.key.toUpperCase() : e.key;
  return `${e.ctrlKey || e.metaKey ? 'Mod+' : ''}${e.shiftKey ? 'Shift+' : ''}${e.altKey ? 'Alt+' : ''}${key}`;
}

/** Shortcuts that belong to the editor even while the document has focus. */
const GLOBAL = new Set(['Mod+S', 'Mod+Shift+S', 'Mod+O', 'Mod+Z', 'Mod+Shift+Z', 'Mod+Y', 'Mod+D']);
/** Shortcuts that act on the selected element, unless the user is typing in a field of the page. */
const ON_SELECTION = new Set(['Delete', 'Backspace', 'Enter', 'Escape', 'Alt+ArrowUp', 'Alt+ArrowDown', 'Alt+ArrowLeft', 'Alt+ArrowRight', 'Tab', 'Shift+Tab', 'Mod+G', 'Mod+Shift+G', 'Mod+Alt+C', 'Mod+Alt+V', 'Mod+]', 'Mod+[', 'Mod+Shift+}', 'Mod+Shift+{']);

const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

function onKeyDown(e: KeyboardEvent): void {
  if ((slide || sweep) && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); endSlide(false); return; }
  if (slide && e.key === ' ') {
    e.preventDefault();
    e.stopPropagation();
    if (!spaceHeld) { spaceHeld = true; slideTo(slide.last); }
    return;
  }
  if (painterOn && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setPainter(false); return; }
  const c = combo(e);
  if (editing) {
    // While editing, the page's own key handlers must not react to typing.
    e.stopPropagation();
    if (e.key === 'Enter' && !e.shiftKey) {
      // Korean/Japanese/Chinese input: Enter confirms the composition, not the edit.
      if (e.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      finishEdit(true);
    } else if (editing.traced && (e.key === 'Enter' || /^Mod\+[BIUK]$/.test(c))) {
      // Script-drawn text is plain: no line breaks or formatting to trace.
      e.preventDefault();
    } else if (e.key === 'Enter' && e.shiftKey) {
      e.preventDefault();
      document.execCommand('insertLineBreak');
    } else if (e.key === 'Escape') {
      e.preventDefault();
      finishEdit(false);
    } else if (c === 'Mod+K') {
      e.preventDefault();
      reportFormat();
      const node = getSelection()?.anchorNode;
      const a = (node instanceof Element ? node : node?.parentElement)?.closest('a');
      post({ type: 'omni:link-request', href: a?.getAttribute('href') ?? null });
    } else if (c === 'Mod+S') {
      e.preventDefault();
      finishEdit(true);
      post({ type: 'omni:key', combo: c });
    } else if ((c === 'Tab' || c === 'Shift+Tab') && /^(td|th)$/.test(editing.el.localName)) {
      // Spreadsheet-style: finish this cell and go straight on to the next one, so typing
      // right after Tab lands there. Past the last cell the host adds a row.
      e.preventDefault();
      const next = adjacentCell(editing.el, c === 'Shift+Tab');
      finishEdit(true);
      if (next) { setSelected(next, true); beginEdit(next); }
      else post({ type: 'omni:key', combo: c });
    }
    return;
  }
  const inField = e.target instanceof Element && !!e.target.closest(FIELD);
  const arrow = ARROWS[e.key];
  if (arrow && !inField && !e.altKey && !e.ctrlKey && !e.metaKey && selected && dragged().every(canMove)) {
    // The page's own arrow keys (a deck's next slide) wait until nothing is selected.
    e.preventDefault();
    e.stopPropagation();
    const step = e.shiftKey ? 10 : 1;
    nudge(arrow[0] * step, arrow[1] * step);
    return;
  }
  if (GLOBAL.has(c) && !(inField && c !== 'Mod+S' && c !== 'Mod+O')) {
    e.preventDefault();
    e.stopPropagation();
    post({ type: 'omni:key', combo: c });
  } else if (ON_SELECTION.has(c) && !inField && (selected || c === 'Escape')) {
    if (c === 'Enter' && selected instanceof HTMLElement && (editable.has(idOf(selected)!) || (inDynamic(selected) && tracedEditable(selected)))) {
      e.preventDefault();
      beginEdit(selected);
      return;
    }
    if (c !== 'Escape') e.preventDefault();
    post({ type: 'omni:key', combo: c });
  }
}

// ---------------------------------------------------------------- live patches and previews

const previews = new Map<Element, string | null>();
/** Let go where it was shown landing: until the move is saved, how to put it back if it is not. */
let landed: { els: Set<Element>; undo: () => void } | null = null;

function preview(id: ElementId, prop: string, value: string | null): void {
  const el = byId(id);
  if (!el) return;
  if (!previews.has(el)) previews.set(el, el.getAttribute('style'));
  if (value === null) el.style.removeProperty(prop); else el.style.setProperty(prop, value);
}

// Reshaping: the handles around the selection, and dragging the selection itself. In a flowing page
// an element's edges do not simply follow its size: a centered box grows both ways, and a
// left-aligned one keeps its left edge whatever its width. So each move measures where the dragged
// edge really went and corrects until it sits under the pointer.

type Boxed = HTMLElement | SVGGraphicsElement;
interface Axis { size: 'width' | 'height'; start: 'left' | 'top'; end: 'right' | 'bottom' }
const X: Axis = { size: 'width', start: 'left', end: 'right' };
const Y: Axis = { size: 'height', start: 'top', end: 'bottom' };
/** What the format painter carries from one element to another. */
const PAINT_PROPS = [
  'color', 'font-family', 'font-size', 'font-weight', 'font-style', 'text-decoration-line', 'line-height', 'letter-spacing', 'text-align', 'text-transform',
  'background-color', 'border-width', 'border-style', 'border-color', 'border-radius', 'box-shadow', 'padding', 'opacity',
];
/** Everything these controls may write. */
const SHAPE_PROPS = [
  'width', 'max-width', 'height', 'min-height', 'margin-left', 'margin-right', 'margin-top', 'margin-bottom', 'display', 'flex',
  'translate', 'rotate', 'scale', 'transform-box', 'transform-origin', 'vector-effect',
  'position', 'z-index', 'isolation', ...PAINT_PROPS,
];
const MIN_SIZE = 8;
const MOVE_ATTR = 'data-omni-move';
/** How close, in pixels, an edge or center has to come to another one to snap to it. */
const SNAP = 5;
const DRAG_FROM = 4;

/** One element being reshaped, as it was before the drag. */
interface Part {
  el: Boxed;
  id: ElementId;
  kind: ShapeKind;
  angle: number;
  /** Box without rotation. */
  rect: DOMRect;
  /** `translate` and `scale` before the drag. */
  offset: [number, number];
  stretch: [number, number];
  /** Screen pixels per unit of its own `translate`: SVG drawings have their own scale. */
  zoom: number;
  style: string | null;
  /** Inline values before the drag. */
  before: Record<string, string>;
  /** Margins in use, in pixels. */
  margin: Record<string, number>;
  /** What CSS width and height leave out on content-box elements. */
  extra: { width: number; height: number };
  /** The width its percentages count from, once measured. */
  room?: number;
  /** Where the page sets its properties for other screens, read before anything changed. */
  responsive: ResponsiveInfo;
}

interface Bounds { left: number; right: number; top: number; bottom: number }

interface Reshape {
  parts: Part[];
  handle: BoxHandle | 'rotate';
  x: number;
  y: number;
  moved: boolean;
  /** The whole selection's box at the start. */
  box: Bounds;
}

interface Slide {
  parts: Part[];
  startX: number;
  startY: number;
  box: Bounds;
  /** Lines to snap to: edges and centers of what surrounds the selection. */
  lines: { x: number[]; y: number[] };
  /** The boxes it can be pulled out of; null when it moves freely (on the page itself, or Space held). */
  leash: Leash | null;
  /** The boxes it came from. */
  homes: Element[];
  /** Another box it is held over, since when, and, held long enough, where it would land in it. */
  into: { target: Element | null; since: number; timer: number; spot: Leash['spot'] };
  /** The pointer, to go again when Space is pressed or let go. */
  last: Pick<PointerEvent, 'clientX' | 'clientY' | 'shiftKey' | 'altKey'>;
  /** Shown where it lands, as it will look there. */
  shown: Landing | null;
}

let reshape: Reshape | null = null;
/**
 * `pointer` is null when the press landed in the host, which then reports the drag.
 * `add` is set on a press off the selection, which sweeps a box instead of moving anything.
 */
let press: { x: number; y: number; pointer: number | null; add?: boolean } | null = null;
let slide: Slide | null = null;
let swallowClick = false;

const inSvg = (el: Element) => !!el.parentElement?.closest('svg');
function kindOf(el: Element): ShapeKind {
  const kind = shapeKind(el.localName, inSvg(el));
  return kind === 'shape' && !(el instanceof SVGGraphicsElement) ? 'none' : kind;
}
const canMove = (el: Element) => MOVABLE.has(kindOf(el));
const dragged = (): Element[] => (selected ? [selected, ...multi.flatMap((id) => byId(id) ?? [])] : []);

/** The element's box as if it were not rotated: resizing happens along its own axes. */
function flatRect(el: Boxed): DOMRect {
  const { rotate } = el.style;
  el.style.rotate = 'none';
  const r = el.getBoundingClientRect();
  el.style.rotate = rotate;
  return r;
}

const setOrClear = (el: Boxed, prop: string, value: string) => { if (value) el.style.setProperty(prop, value); else el.style.removeProperty(prop); };

function offsetOf(el: Element): [number, number] {
  const [x = 0, y = 0] = (getComputedStyle(el).translate.match(/-?[\d.]+(?=px)/g) ?? []).map(Number);
  return [x, y];
}

function partOf(el: Boxed): Part {
  const cs = getComputedStyle(el);
  const px = (v: string) => parseFloat(v) || 0;
  const content = cs.boxSizing !== 'border-box';
  const kind = kindOf(el);
  const [sx = 1, sy = sx] = cs.scale === 'none' ? [] : cs.scale.split(' ').map(Number);
  const ctm = kind === 'shape' ? (el.parentNode as SVGGraphicsElement).getScreenCTM?.() : null;
  return {
    el, id: idOf(el)!, kind,
    angle: rotationOf(el),
    rect: flatRect(el),
    offset: offsetOf(el),
    stretch: [sx, sy],
    zoom: ctm ? Math.hypot(ctm.a, ctm.b) : 1,
    style: el.getAttribute('style'),
    before: Object.fromEntries(SHAPE_PROPS.map((p) => [p, el.style.getPropertyValue(p)])),
    responsive: responsiveInfo(el),
    margin: { left: px(cs.marginLeft), right: px(cs.marginRight), top: px(cs.marginTop), bottom: px(cs.marginBottom) },
    extra: {
      width: content ? px(cs.paddingLeft) + px(cs.paddingRight) + px(cs.borderLeftWidth) + px(cs.borderRightWidth) : 0,
      height: content ? px(cs.paddingTop) + px(cs.paddingBottom) + px(cs.borderTopWidth) + px(cs.borderBottomWidth) : 0,
    },
  };
}

function boundsOf(els: Element[]): Bounds {
  const rects = els.map((el) => el.getBoundingClientRect());
  return {
    left: Math.min(...rects.map((r) => r.left)), right: Math.max(...rects.map((r) => r.right)),
    top: Math.min(...rects.map((r) => r.top)), bottom: Math.max(...rects.map((r) => r.bottom)),
  };
}

const centerOf = (r: DOMRect | Bounds): [number, number] => [(r.left + r.right) / 2, (r.top + r.bottom) / 2];

/** Moves a part this many screen pixels from where it started. */
function setOffset(p: Part, dx: number, dy: number): void {
  const at = (from: number, d: number) => { const n = from + d / p.zoom; return p.zoom === 1 ? Math.round(n) : Math.round(n * 10) / 10; };
  const x = at(p.offset[0], dx), y = at(p.offset[1], dy);
  setOrClear(p.el, 'translate', x || y ? `${x}px ${y}px` : '');
}

/** Transforms skip plain inline boxes, and drawings turn around their own center. */
function makeTransformable(p: Part): void {
  liftInline(p);
  if (p.kind === 'shape') {
    p.el.style.setProperty('transform-box', 'fill-box');
    p.el.style.setProperty('transform-origin', 'center');
  }
}

/** Sizes that take effect at all: flex can overrule the main axis, and strokes should not fatten. */
function makeSizable(p: Part, horizontal: boolean, vertical: boolean): void {
  makeTransformable(p);
  if (p.kind === 'shape') p.el.style.setProperty('vector-effect', 'non-scaling-stroke');
  const cs = getComputedStyle(p.el);
  const parent = p.el.parentElement ? getComputedStyle(p.el.parentElement) : null;
  if (parent?.display.includes('flex') && (cs.flexGrow !== '0' || cs.flexBasis !== 'auto')) {
    const row = parent.flexDirection.startsWith('row');
    if (row ? horizontal : vertical) {
      // Hold the current size first: without flex the box would fall back to its content's size.
      const a = row ? X : Y;
      p.el.style.setProperty(a.size, `${Math.round(p.rect[a.size] - p.extra[a.size])}px`);
      // It still gives way when the row runs out of room, on a narrower screen.
      p.el.style.flex = '0 1 auto';
    }
  }
  p.rect = flatRect(p.el);
}

function setBoxSize(p: Part, a: Axis, value: number): void {
  if (p.kind === 'shape') {
    // Lines and paths have no size to set: a drawing is stretched instead.
    const round = (n: number) => Math.round(n * 1000) / 1000;
    const scaled = (i: 0 | 1, axis: Axis) => (a === axis && p.rect[axis.size] ? (p.stretch[i] * Math.max(MIN_SIZE, value)) / p.rect[axis.size] : Number(p.el.style.scale.split(' ')[i] ?? NaN) || p.stretch[i]);
    p.el.style.setProperty('scale', `${round(scaled(0, X))} ${round(scaled(1, Y))}`);
    return;
  }
  const el = p.el;
  if (a === X) {
    const width = `${Math.round(Math.max(MIN_SIZE, value) - p.extra.width)}px`;
    // The page only narrows: on a smaller screen it is as wide as the screen.
    if (p.kind === 'page') { el.style.setProperty('max-width', width); return; }
    el.style.width = width;
    if (p.kind !== 'cell') capWidth(p);
    return;
  }
  // Text is never cut off: a box stops at the height of what is in it.
  el.style.minHeight = '0';
  el.style.height = 'auto';
  const content = flatRect(el).height;
  const size = Math.max(MIN_SIZE, value, content);
  const height = `${Math.round(size - p.extra.height)}px`;
  if (p.kind === 'box' && !/auto|scroll/.test(getComputedStyle(el).overflowY)) {
    // A least height: text that wraps onto more lines on a narrow screen still has room.
    el.style.removeProperty('height');
    // The page's own height would hold it at every width.
    if (Math.abs(flatRect(el).height - content) >= 0.5) el.style.height = 'auto';
    el.style.minHeight = height;
    if (Math.abs(flatRect(el).height - size) <= 1) return;
  }
  // Table rows and cells, scrolling boxes, and boxes a least height does not reach.
  setOrClear(el, 'min-height', p.before['min-height']!);
  el.style.height = height;
}

/** A fixed width still gives way where its container is narrower, on a phone say; here it looks the same. */
function capWidth(p: Part): void {
  const el = p.el;
  // Margins in percent take their share of the container; padding and border come on top of a content-box width.
  const inPercent = (side: string) => { const v = el.style.getPropertyValue(`margin-${side}`); return v.endsWith('%') ? parseFloat(v) : 0; };
  const share = Math.round((100 - inPercent('left') - inPercent('right')) * 100) / 100;
  const cap = p.extra.width ? `calc(${share}% - ${Math.ceil(p.extra.width)}px)` : `${share}%`;
  el.style.removeProperty('max-width');
  // Only a limit that changes nothing here: a box pulled out past its container stays as pulled.
  if (flatRect(el).width > (roomOf(p) * share) / 100 + 0.5) { setOrClear(el, 'max-width', p.before['max-width']!); return; }
  // Nothing to write when the page's own style sheet already sets the same limit.
  if (cap !== '100%' || getComputedStyle(el).maxWidth !== cap || p.before['max-width'] === cap) el.style.setProperty('max-width', cap);
}

/** The width that its margins and max-width count percentages from. */
function roomOf(p: Part): number {
  if (p.room === undefined) {
    const was = p.el.style.getPropertyValue('margin-left');
    p.el.style.setProperty('margin-left', '100%');
    p.room = parseFloat(getComputedStyle(p.el).marginLeft) || 0;
    setOrClear(p.el, 'margin-left', was);
  }
  return p.room;
}

/** Everything a size along this axis writes. */
const SIZE_PROPS = { width: ['width', 'max-width'], height: ['height', 'min-height'] } as const;
const restoreSize = (p: Part, a: Axis) => { for (const prop of SIZE_PROPS[a.size]) setOrClear(p.el, prop, p.before[prop]!); };

/** Make the dragged edge end up where the pointer is. sign: +1 for right and bottom, -1 for left and top. */
function fitAxis(p: Part, a: Axis, sign: 1 | -1, want: number): void {
  const side = sign > 0 ? a.end : a.start;
  const margin = `margin-${side}`;
  setOrClear(p.el, margin, p.before[margin]!);
  const from = p.rect[a.size], edge = p.rect[side];
  if (Math.abs(want - from) < 0.5) { restoreSize(p, a); return; } // left as it was: nothing to write
  setBoxSize(p, a, want);
  const now = flatRect(p.el);
  const grown = now[a.size] - from;
  if (Math.abs(grown) < 0.5) return; // at a limit (min-content, max-width)
  const miss = sign * (edge + sign * (want - from) - now[side]);
  if (Math.abs(miss) < 0.5) return;
  // How much of the growth reaches this edge: 1/2 when centered, 0 when the layout pins it.
  const follows = (sign * (now[side] - edge)) / grown;
  if (follows > 0.2) setBoxSize(p, a, want + miss / follows);
  // Table cells and the page cannot slide by a margin.
  else if (MOVABLE.has(p.kind)) {
    const shift = p.margin[side]! - miss, room = a === X ? roomOf(p) : 0;
    if (room < 1) { p.el.style.setProperty(margin, `${Math.round(shift)}px`); return; }
    // A share of the container, so that on a narrower screen the margin narrows too.
    p.el.style.setProperty(margin, `${Math.round((shift / room) * 10000) / 100}%`);
    capWidth(p);
  }
}

/**
 * A rotated box still grows from its place in the layout, and a drawing grows around its center.
 * Slide it back so the corner (or edge) opposite the handle stays exactly where it was on screen.
 */
function holdOppositeSide(p: Part, sx: number, sy: number): void {
  setOrClear(p.el, 'translate', p.before.translate!);
  const now = flatRect(p.el);
  const a = (p.angle * Math.PI) / 180;
  const turned = (x: number, y: number) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)] as const;
  const [x0, y0] = turned((-sx * p.rect.width) / 2, (-sy * p.rect.height) / 2);
  const [x1, y1] = turned((-sx * now.width) / 2, (-sy * now.height) / 2);
  const [cx0, cy0] = centerOf(p.rect), [cx1, cy1] = centerOf(now);
  setOffset(p, cx0 + x0 - (cx1 + x1), cy0 + y0 - (cy1 + y1));
}

function resizePart(p: Part, dx: number, dy: number, sx: number, sy: number, keepRatio: boolean): void {
  const media = p.kind === 'media';
  // The pointer's movement along the element's own axes.
  const a = (p.angle * Math.PI) / 180;
  const lx = dx * Math.cos(a) + dy * Math.sin(a), ly = -dx * Math.sin(a) + dy * Math.cos(a);
  const w0 = p.rect.width, h0 = p.rect.height;
  let w = w0 + sx * lx, h = h0 + sy * ly;
  if (media || (keepRatio && sx && sy)) {
    // On a corner, the pointer's position along the box's diagonal decides.
    const scale = sx && sy ? 1 + (sx * lx * w0 + sy * ly * h0) / (w0 * w0 + h0 * h0) : sx ? w / w0 : h / h0;
    w = w0 * scale;
    h = h0 * scale;
  }
  if (p.angle || p.kind === 'shape') {
    if (sx) setBoxSize(p, X, w);
    if (media) p.el.style.height = 'auto';
    else if (sy) setBoxSize(p, Y, h);
    holdOppositeSide(p, sx, sy);
    return;
  }
  if (sx) fitAxis(p, X, sx as 1 | -1, w);
  if (media) {
    p.el.style.height = 'auto';
    // The height follows on its own; a top handle keeps the bottom where it was.
    if (sy < 0) p.el.style.marginTop = `${Math.round(p.margin.top! - (flatRect(p.el).height - h0))}px`;
  } else if (sy) fitAxis(p, Y, sy as 1 | -1, h);
}

/** Every part scales, and its center keeps its place in the group; translate does not disturb the layout. */
function resizeGroup(d: Reshape, dx: number, dy: number, sx: number, sy: number, keepRatio: boolean): void {
  const b = d.box, w = b.right - b.left, h = b.bottom - b.top;
  let fx = sx ? Math.max(0.05, 1 + (sx * dx) / w) : 1, fy = sy ? Math.max(0.05, 1 + (sy * dy) / h) : 1;
  if (keepRatio && sx && sy) fx = fy = Math.max(0.05, 1 + (sx * dx * w + sy * dy * h) / (w * w + h * h));
  const ax = sx > 0 ? b.left : b.right, ay = sy > 0 ? b.top : b.bottom;
  for (const p of d.parts) {
    if (sx || p.kind === 'media') setBoxSize(p, X, p.rect.width * (sx ? fx : fy));
    if (p.kind === 'media') p.el.style.height = 'auto';
    else if (sy) setBoxSize(p, Y, p.rect.height * fy);
  }
  // Only once all sizes are in: each one pushes what comes after it.
  for (const p of d.parts) {
    setOrClear(p.el, 'translate', p.before.translate!);
    const [cx0, cy0] = centerOf(p.rect), [cx1, cy1] = centerOf(flatRect(p.el));
    setOffset(p, (sx ? ax + (cx0 - ax) * fx : cx0) - cx1, (sy ? ay + (cy0 - ay) * fy : cy0) - cy1);
  }
}

/** Lands on 15° steps with Shift, and on 45° steps when close. */
function snapAngle(raw: number, fine: boolean): number {
  const a = ((raw + 540) % 360) - 180;
  if (fine) return Math.round(a / 15) * 15;
  const near = Math.round(a / 45) * 45;
  return Math.abs(a - near) <= 3 ? near : Math.round(a);
}

const setAngle = (p: Part, a: number) => setOrClear(p.el, 'rotate', a % 360 ? `${((a + 540) % 360) - 180}deg` : '');

function rotateTo(d: Reshape, x: number, y: number, fine: boolean): void {
  const [cx, cy] = centerOf(d.box);
  // The handle starts straight below the center.
  const angle = snapAngle((Math.atan2(y - cy, x - cx) * 180) / Math.PI - 90, fine);
  post({ type: 'omni:shape-tip', text: `${angle}°` });
  if (d.parts.length === 1) { setAngle(d.parts[0]!, angle); return; }
  const a = (angle * Math.PI) / 180;
  for (const p of d.parts) {
    setAngle(p, p.angle + angle);
    // Each part also swings around the group's center.
    const [px, py] = centerOf(p.rect);
    const vx = px - cx, vy = py - cy;
    setOffset(p, vx * Math.cos(a) - vy * Math.sin(a) - vx, vx * Math.sin(a) + vy * Math.cos(a) - vy);
  }
}

function shapeStart(handle: BoxHandle | 'rotate', x: number, y: number): void {
  flushNudge();
  const els = dragged() as Boxed[];
  if (!els.length) return;
  reshape = { parts: els.map(partOf), handle, x, y, moved: false, box: boundsOf(els) };
  post({ type: 'omni:shape-tip', text: '' });
}

function shapeMove(x: number, y: number, shift: boolean): void {
  const d = reshape;
  if (!d) return;
  const first = !d.moved;
  d.moved = true;
  if (d.handle === 'rotate') {
    if (first) d.parts.forEach(makeTransformable);
    rotateTo(d, x, y, shift);
    return;
  }
  const sx = d.handle.includes('e') ? 1 : d.handle.includes('w') ? -1 : 0;
  const sy = d.handle.includes('s') ? 1 : d.handle.includes('n') ? -1 : 0;
  if (first) for (const p of d.parts) makeSizable(p, !!sx, !!sy);
  if (d.parts.length > 1) resizeGroup(d, x - d.x, y - d.y, sx, sy, shift);
  else resizePart(d.parts[0]!, x - d.x, y - d.y, sx, sy, shift);
  const b = d.parts.length > 1 ? boundsOf(d.parts.map((p) => p.el)) : flatRect(d.parts[0]!.el);
  post({ type: 'omni:shape-tip', text: `${Math.round(b.right - b.left)} × ${Math.round(b.bottom - b.top)}` });
}

/** The drag is over: put everything back, or report the styles that make it permanent. */
function settle(parts: Part[], commit: boolean): void {
  if (!commit) {
    for (const p of parts) { if (p.style === null) p.el.removeAttribute('style'); else p.el.setAttribute('style', p.style); }
    return;
  }
  const changes = parts.map((p) => {
    const styles: Record<string, string | null> = {};
    for (const prop of SHAPE_PROPS) {
      const value = p.el.style.getPropertyValue(prop);
      if (value !== p.before[prop]) styles[prop] = value || null;
    }
    return { id: p.id, styles, responsive: p.responsive };
  }).filter((c) => Object.keys(c.styles).length);
  // The preview stays on until the saved styles replace it: an attribute patch, or, when they went
  // into rules for one screen width, the host clearing it.
  for (const p of parts) if (!previews.has(p.el)) previews.set(p.el, p.style);
  if (changes.length) post({ type: 'omni:shape-done', changes });
}

function shapeEnd(commit: boolean): void {
  const d = reshape;
  reshape = null;
  if (d) settle(d.parts, commit && d.moved);
}

// Moving freely: press on the selection and drag. `translate` leaves the layout as it is, so
// nothing else on the page shifts, and it adds to any rotate or transform the element has.

/** Transforms skip plain inline boxes. */
function liftInline(p: Part): void {
  if (p.kind === 'box' && getComputedStyle(p.el).display === 'inline') p.el.style.display = 'inline-block';
}

function beginSlide(x: number, y: number, pointer: number | null): void {
  flushNudge();
  const els = dragged() as Boxed[];
  const parts = els.map(partOf);
  parts.forEach(liftInline);
  const lines = { x: [] as number[], y: [] as number[] };
  const parent = els[0]!.parentElement;
  const around = parent ? [parent, ...[...parent.children].filter((c) => !els.includes(c as Boxed)).slice(0, 200)] : [];
  for (const el of around) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    lines.x.push(r.left, (r.left + r.right) / 2, r.right);
    lines.y.push(r.top, (r.top + r.bottom) / 2, r.bottom);
  }
  slide = {
    parts, startX: x, startY: y, box: boundsOf(els), lines, leash: leashFor(els), homes: [...new Set(els.flatMap((el) => el.parentElement ?? []))],
    into: { target: null, since: 0, timer: 0, spot: null }, last: { clientX: x, clientY: y, shiftKey: false, altKey: false }, shown: null,
  };
  holdPointer('move', pointer);
}

// Pulling out of a box. Inside the box it sits in, the selection moves freely; at the box's edge it
// meets resistance, and a band around the box shows where it still belongs there. Pulled hard, it is
// held there while a gauge runs round the box, and comes out into the box around once it is full,
// shown where it would land: a hold-to-confirm, so that it leaves only when meant to, unlike
// Figma, where the slightest move re-nests. Yanked well clear, it breaks loose at once, the way a
// browser tab tears out of its strip, and moves freely until brought back into its own box.

/** Parents that take only particular children, and children that mean nothing outside theirs. */
const STRICT_PARENT = new Set(['ul', 'ol', 'dl', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'select', 'optgroup', 'picture', 'colgroup', 'svg']);
const NEEDS_PARENT = new Set(['li', 'dt', 'dd', 'tr', 'td', 'th', 'thead', 'tbody', 'tfoot', 'caption', 'figcaption', 'summary', 'legend', 'option', 'optgroup', 'source', 'track', 'area']);

interface Leash {
  /** The boxes around the selection, its parent first and out to the page, as they were at the start. */
  boxes: { el: Element; rect: Bounds }[];
  /** How many of them it has been pulled out of. */
  level: number;
  /** Pulled out: where it would land. */
  spot: { target: Element; position: 'before' | 'after' | 'append' } | null;
  /** Pulled hard at the edge of the box it is in: since when, and the timer that brings it out. */
  since: number;
  timer: number;
  /** Yanked out: no box holds it, until it is back in the one it came from. */
  free: boolean;
}

function stopHold(l: Leash): void {
  clearTimeout(l.timer);
  l.since = 0;
}

function leashFor(els: Element[]): Leash | null {
  const parent = els[0]!.parentElement;
  if (!parent || parent === document.body || !els.every((e) => e.parentElement === parent)) return null;
  // What the source does not have and a drawing's parts move freely, as before.
  if (els.some((e) => !e.hasAttribute(ID_ATTR) || inDynamic(e) || inSvg(e) || getComputedStyle(e).position === 'fixed')) return null;
  // What means nothing outside its parent (a list item, a cell) only meets resistance there.
  const stays = els.some((e) => NEEDS_PARENT.has(e.localName));
  const boxes: Leash['boxes'] = [];
  for (let box: Element = parent; ; ) {
    boxes.push({ el: box, rect: box.getBoundingClientRect() });
    const out = box.parentElement;
    // The way out ends at the page, or at a box it could not go into: there it only meets resistance.
    if (stays || box === document.body || !out || !out.hasAttribute(ID_ATTR) || STRICT_PARENT.has(out.localName) || STRICT_PARENT.has(box.localName) || inDynamic(out)) break;
    box = out;
  }
  return { boxes, level: 0, spot: null, since: 0, timer: 0, free: false };
}

/** How far the selection may move inside a box, from where it started. */
function roomIn(box: Bounds, from: Bounds) {
  return { x0: Math.min(0, box.left - from.left), x1: Math.max(0, box.right - from.right), y0: Math.min(0, box.top - from.top), y1: Math.max(0, box.bottom - from.bottom) };
}

/**
 * Where, among a box's children, something let go at this point lands, in reading order: before the
 * first child whose line the pointer is above, or, in a line shared with others (a row, a grid, a
 * wrap), before the first it is short of the middle of.
 */
function spotIn(box: Element, at: Pick<PointerEvent, 'clientX' | 'clientY'>): NonNullable<Leash['spot']> {
  const moving = dragged();
  const kids = [...box.children].filter((c) => c.hasAttribute(ID_ATTR) && !moving.includes(c) && !c.matches(UNSEEN) && c.getClientRects().length > 0);
  const rects = kids.map((k) => k.getBoundingClientRect());
  const level = (a: DOMRect, b: DOMRect) => a.top < b.bottom - 1 && b.top < a.bottom - 1;
  for (const [i, r] of rects.entries()) {
    const inRow = rects.some((o, j) => j !== i && level(o, r));
    if (at.clientY < r.top || (at.clientY <= r.bottom && (inRow ? at.clientX < (r.left + r.right) / 2 : at.clientY < (r.top + r.bottom) / 2))) return { target: kids[i]!, position: 'before' };
  }
  const last = kids.at(-1);
  return last ? { target: last, position: 'after' } : { target: box, position: 'append' };
}

const rectFrom = (b: Bounds): Rect => ({ x: b.left, y: b.top, w: b.right - b.left, h: b.bottom - b.top });

/**
 * The move the leash allows for the pointer's: free inside the box it belongs to, slowed at its
 * edges, and held there while pulled hard, until the gauge is full and it comes out into the box
 * around. Yanked well clear, it is loose at once. Brought back to a box it came out of, it is in
 * there again. The page holds it loosely.
 */
function leashed(d: Slide, dx: number, dy: number, at: Pick<PointerEvent, 'clientX' | 'clientY'>): { dx: number; dy: number; pull: number } {
  const l = d.leash!;
  // How far the pointer is out of a box: to pull the selection out, the pointer has to leave it, so a
  // block as wide as its box still moves sideways to a box beside it. (From where it was pressed.)
  const past = (b: Bounds) => Math.max(0, Math.min(b.left, d.startX) - at.clientX, at.clientX - Math.max(b.right, d.startX), Math.min(b.top, d.startY) - at.clientY, at.clientY - Math.max(b.bottom, d.startY));
  // How far the selection would go past the room it has: what it is held back by at the edge.
  const pressed = (b: Bounds) => { const g = roomIn(b, d.box); return Math.max(0, g.x0 - dx, dx - g.x1, g.y0 - dy, dy - g.y1); };
  const top = l.boxes.length - 1;
  if (!l.free) {
    while (l.level > 0 && past(l.boxes[l.level - 1]!.rect) < PULL.back) { l.level--; stopHold(l); }
    // Pulled hard at the edge of a box it can leave: the gauge runs, and when it is full, out it comes.
    const strain = l.level < top ? past(l.boxes[l.level]!.rect) : 0;
    if (strain >= PULL.yank) { stopHold(l); l.free = true; }
    else if (strain < (l.since ? PULL.press - PULL.back : PULL.press)) stopHold(l);
    else if (!l.since) { l.since = performance.now(); l.timer = window.setTimeout(() => { if (slide === d) slideTo(d.last); }, PULL.hold); }
    else if (performance.now() - l.since >= PULL.hold - 10) { stopHold(l); l.level++; }
  }
  if (l.free) {
    // Loose: in the innermost box around that it is back inside, held by none, until back in its own.
    if (past(l.boxes[0]!.rect) < PULL.back) { l.free = false; l.level = 0; }
    else for (l.level = 1; l.level < top && past(l.boxes[l.level]!.rect) >= PULL.back; l.level++);
  }
  const here = l.boxes[l.level]!;
  l.spot = l.level > 0 ? spotIn(here.el, at) : null;
  if (l.free || here.el === document.body) return { dx, dy, pull: 0 };
  const g = roomIn(here.rect, d.box);
  const give = (v: number, lo: number, hi: number) => (v < lo ? lo - Math.min(lo - v, PULL.out) * PULL.resist : v > hi ? hi + Math.min(v - hi, PULL.out) * PULL.resist : v);
  return { dx: give(dx, g.x0, g.x1), dy: give(dy, g.y0, g.y1), pull: Math.min(1, pressed(here.rect) / PULL.out) };
}

// Into another box: held over it, well inside its edge, for a moment, the way a spring-loaded folder
// opens. Passing over on the way somewhere else puts nothing in, unlike Figma's instant re-nesting.

/** Boxes that take a block of content, and those that take text and what sits in a line of it. */
const HOLDS_BLOCKS = new Set(['div', 'section', 'article', 'aside', 'main', 'header', 'footer', 'nav', 'figure', 'form', 'li', 'dd', 'td', 'th', 'blockquote', 'details', 'fieldset']);
const HOLDS_TEXT = new Set([...HOLDS_BLOCKS, 'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'label', 'span', 'strong', 'em', 'b', 'i', 'figcaption', 'summary', 'dt', 'caption', 'legend']);
const IN_LINE = new Set([...INLINE, 'img', 'input', 'select', 'textarea', 'svg', 'video', 'canvas', 'label', 'button']);

/**
 * The box under the pointer that the selection could go into, when the pointer is well inside it,
 * and inside `within`, the box it belongs to: anywhere else, it has to be pulled out first.
 * `homes` are the boxes it came from, wherever it is shown landing now.
 */
function boxUnder(at: Pick<PointerEvent, 'clientX' | 'clientY'>, moving: Element[], homes: Element[], within: Element | null): Element | null {
  const holds = moving.every((m) => IN_LINE.has(m.localName)) ? HOLDS_TEXT : HOLDS_BLOCKS;
  for (const el of document.elementsFromPoint(at.clientX, at.clientY)) {
    if (moving.some((m) => m.contains(el))) continue;
    // Its own box, or one around it: pulling out has that.
    if (homes.some((h) => el.contains(h))) return null;
    if (within && !within.contains(el)) return null;
    if (!el.hasAttribute(ID_ATTR) || !holds.has(el.localName) || inDynamic(el) || inSvg(el)) continue;
    const r = el.getBoundingClientRect(), depth = Math.min(PULL.depth, r.width / 4, r.height / 4);
    // Only just over its edge: not this one, and not the one around it either.
    if (at.clientX - r.left < depth || r.right - at.clientX < depth || at.clientY - r.top < depth || r.bottom - at.clientY < depth) return null;
    return el;
  }
  return null;
}

/** Held over another box: which one, since when, and, after a moment there, where it would land. */
function heldOver(d: Slide, at: Pick<PointerEvent, 'clientX' | 'clientY'>): void {
  const i = d.into;
  const box = boxUnder(at, d.parts.map((p) => p.el), d.homes, d.leash ? d.leash.boxes[d.leash.level]!.el : null);
  if (box !== i.target) {
    clearTimeout(i.timer);
    Object.assign(i, { target: box, since: performance.now(), spot: null });
    // The moment passes with the pointer still: look again then.
    if (box) i.timer = window.setTimeout(() => { if (slide === d) slideTo(d.last); }, PULL.dwell);
  }
  i.spot = box && performance.now() - i.since >= PULL.dwell - 10 ? spotIn(box, at) : null;
}

/** Where the selection lands if let go now, if anywhere: in a box it is held over, or the one it was pulled out into. */
const landingOf = (d: Slide): Leash['spot'] => (spaceHeld ? null : d.into.spot ?? (d.leash && d.leash.level > 0 ? d.leash.spot : null));

const inOrder = (parts: Part[]) => [...parts].sort((a, b) => (a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));

interface Landing { key: string; changes: ShapeChange[]; undo: () => void }

/**
 * Show the selection where it lands, as it will look there, the way a sortable list makes room for
 * the item dragged across it: the page shows the result before it is let go, and the pointer keeps
 * an outline of it. Its look is what it has there (see keepLook); the move by hand goes.
 */
function showLanding(d: Slide, spot: Leash['spot']): void {
  const key = spot ? `${idOf(spot.target)} ${spot.position}` : '';
  if ((d.shown?.key ?? '') === key) return;
  d.shown?.undo();
  d.shown = null;
  if (spot) {
    const parts = inOrder(d.parts);
    const was = new Map(parts.map((p) => [p.el, lookOf(p.el)]));
    const back = parts.map((p) => ({ el: p.el, parent: p.el.parentNode, next: p.el.nextSibling, style: p.el.getAttribute('style') }));
    parts.forEach((p, i) => { if (i) parts[i - 1]!.el.after(p.el); else placeBy(p.el, spot); });
    const changes = parts.map((p) => ({ id: p.id, styles: keepLook(p.el, was.get(p.el)!) })).filter((c) => Object.keys(c.styles).length);
    for (const c of changes) for (const [k, v] of Object.entries(c.styles)) if (v !== null) byId(c.id)?.style.setProperty(k, v);
    for (const p of parts) p.el.style.removeProperty('translate');
    d.shown = {
      key, changes,
      undo: () => {
        for (const b of back.reverse()) {
          b.parent?.insertBefore(b.el, b.next);
          if (b.style === null) b.el.removeAttribute('style'); else b.el.setAttribute('style', b.style);
        }
        observer?.takeRecords();
      },
    };
  }
  // The page did not change itself.
  observer?.takeRecords();
}

function placeBy(el: Element, spot: NonNullable<Leash['spot']>): void {
  if (spot.position === 'before') spot.target.before(el);
  else if (spot.position === 'after') spot.target.after(el);
  else spot.target.append(el);
}

/** What the host draws: the box it belongs to or lands in, the box it is held over, the gauges running, and the pointer's outline. */
function pullView(d: Slide, dx: number, dy: number, pull: number): PullView | null {
  const l = spaceHeld ? null : d.leash, i = d.into;
  const live = (el: Element) => rectFrom(el.getBoundingClientRect());
  const home = i.spot ? i.target : l ? l.boxes[l.level]!.el : null;
  const over = i.target && !i.spot ? live(i.target) : null;
  const gauges: PullGauge[] = [];
  if (l?.since && !i.spot) gauges.push({ box: live(l.boxes[l.level]!.el), key: `out-${l.since}`, ms: PULL.hold });
  if (over) gauges.push({ box: over, key: `in-${i.since}`, ms: PULL.dwell });
  if (!home && !over) return null;
  const b = d.box;
  return {
    box: home && home !== document.body ? live(home) : null,
    pull: d.shown ? 0 : pull,
    ghost: d.shown ? { x: b.left + dx, y: b.top + dy, w: b.right - b.left, h: b.bottom - b.top } : null,
    over, gauges,
  };
}

/** The selection can go into another box: what the source has, outside drawings, lists and tables. */
const canNest = (d: Slide) => d.parts.every((p) => p.el.hasAttribute(ID_ATTR) && !inDynamic(p.el) && !inSvg(p.el) && !NEEDS_PARENT.has(p.el.localName) && getComputedStyle(p.el).position !== 'fixed');

/** Space held while dragging: the selection moves freely, as if no box held it. */
let spaceHeld = false;

function holdPointer(cursor: string, pointer: number | null): void {
  getSelection()?.removeAllRanges();
  document.documentElement.style.userSelect = 'none';
  document.documentElement.style.cursor = cursor;
  if (pointer !== null) document.documentElement.setPointerCapture?.(pointer);
}

function letPointerGo(): void {
  document.documentElement.style.removeProperty('user-select');
  document.documentElement.style.removeProperty('cursor');
  if (!document.documentElement.getAttribute('style')) document.documentElement.removeAttribute('style');
}

/** The nudge that lands one of `edges` on the nearest line, if any is close enough. */
function nearestLine(edges: number[], lines: number[]): { shift: number; line: number } | null {
  let best: { shift: number; line: number } | null = null;
  for (const edge of edges) {
    for (const line of lines) {
      if (Math.abs(line - edge) <= SNAP && (!best || Math.abs(line - edge) < Math.abs(best.shift))) best = { shift: line - edge, line };
    }
  }
  return best;
}

function slideTo(e: Pick<PointerEvent, 'clientX' | 'clientY' | 'shiftKey' | 'altKey'>): void {
  const d = slide!;
  d.last = e;
  let dx = e.clientX - d.startX, dy = e.clientY - d.startY;
  if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
  const guides = { x: [] as number[], y: [] as number[] };
  if (!e.altKey) {
    const b = d.box;
    const sx = nearestLine([b.left + dx, (b.left + b.right) / 2 + dx, b.right + dx], d.lines.x);
    const sy = nearestLine([b.top + dy, (b.top + b.bottom) / 2 + dy, b.bottom + dy], d.lines.y);
    if (sx && !(e.shiftKey && dx === 0)) { dx += sx.shift; guides.x.push(sx.line); }
    if (sy && !(e.shiftKey && dy === 0)) { dy += sy.shift; guides.y.push(sy.line); }
  }
  let pull = 0;
  if (d.leash && !spaceHeld) ({ dx, dy, pull } = leashed(d, dx, dy, e));
  else if (d.leash) { Object.assign(d.leash, { level: 0, spot: null, free: false }); stopHold(d.leash); }
  if (canNest(d) && !spaceHeld) heldOver(d, e);
  else { clearTimeout(d.into.timer); Object.assign(d.into, { target: null, spot: null }); }
  // Where it lands if let go now, it is shown there; anywhere else, it stays with the pointer.
  showLanding(d, landingOf(d));
  if (!d.shown) for (const p of d.parts) setOffset(p, dx, dy);
  post({ type: 'omni:moving', active: true, guides: d.shown ? { x: [], y: [] } : guides, pull: pullView(d, dx, dy, pull) });
}

/** The pointer moved with a press held: past a few pixels, that is a drag. */
function pressMoved(e: Pick<PointerEvent, 'clientX' | 'clientY' | 'shiftKey' | 'altKey'> & { buttons?: number }): void {
  if (!press) return;
  // No button down: the release went somewhere this page did not see. The press is over, or the
  // next drag would start from where this one was pressed.
  if (e.buttons === 0) { releaseSlide(true); return; }
  if (!slide && !sweep) {
    if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < DRAG_FROM) return;
    if (press.add === undefined) beginSlide(press.x, press.y, press.pointer);
    else beginSweep(press.x, press.y, press.pointer, press.add);
  }
  if (sweep) sweepTo(e);
  else slideTo(e);
}

function endSlide(commit: boolean): void {
  press = null;
  if (sweep) { endSweep(commit); return; }
  const d = slide;
  slide = null;
  if (!d) return;
  letPointerGo();
  swallowClick = true; // until the button comes up: Esc ends a drag with it still down
  post({ type: 'omni:moving', active: false, guides: { x: [], y: [] } });
  clearTimeout(d.into.timer);
  if (d.leash) stopHold(d.leash);
  const l = spaceHeld ? null : d.leash;
  // Held over another box long enough, it goes in there; else, pulled out, into the box around.
  const spot = landingOf(d);
  spaceHeld = false;
  if (commit && spot) {
    // The host moves it where it was shown, and until then it stays shown there.
    showLanding(d, spot);
    const parts = inOrder(d.parts);
    const moves: PlacedMove[] = parts.map((p, i) => (i ? { id: p.id, target: parts[i - 1]!.id, position: 'after' } : { id: p.id, target: idOf(spot.target)!, position: spot.position }));
    for (const p of parts) if (!previews.has(p.el)) previews.set(p.el, p.style);
    landed = { els: new Set(parts.map((p) => p.el)), undo: d.shown!.undo };
    post({ type: 'omni:pull-out', moves, changes: d.shown!.changes });
    return;
  }
  showLanding(d, null);
  if (commit && l) {
    // Let go in the band around its box: it settles back inside.
    const g = roomIn(l.boxes[0]!.rect, d.box);
    const [x, y] = offsetOf(d.parts[0]!.el), [x0, y0] = d.parts[0]!.offset;
    const dx = Math.min(Math.max(x - x0, g.x0), g.x1), dy = Math.min(Math.max(y - y0, g.y0), g.y1);
    for (const p of d.parts) setOffset(p, dx, dy);
  }
  settle(d.parts, commit);
}

function releaseSlide(commit: boolean): void {
  endSlide(commit);
  setTimeout(() => { swallowClick = false; }, 0);
}

// Selecting by dragging a box over the page. The box is held in page coordinates, so that it
// keeps its corner when the wheel scrolls the page mid-drag.

interface Sweep {
  x: number;
  y: number;
  add: boolean;
  spots: Spot<Element>[];
  hits: Element[];
  /** Where the pointer is: a scroll changes what the box covers without a move. */
  last: Pick<PointerEvent, 'clientX' | 'clientY'>;
}

let sweep: Sweep | null = null;

/** Text of its own makes an element one thing: a box does not pick the bold word out of a sentence. */
const hasOwnText = (el: Element) => [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim());

function spotsIn(parent: Element): Spot<Element>[] {
  return [...parent.children].flatMap((el) => {
    const inside = hasOwnText(el) ? [] : spotsIn(el);
    const r = el.getBoundingClientRect();
    // Implied wrappers, script output and what does not show cannot be taken, but what they hold can.
    if (!el.hasAttribute(ID_ATTR) || !r.width || !r.height || getComputedStyle(el).visibility === 'hidden') return inside;
    return [{ item: el, left: r.left + scrollX, top: r.top + scrollY, right: r.right + scrollX, bottom: r.bottom + scrollY, inside }];
  });
}

function beginSweep(x: number, y: number, pointer: number | null, add: boolean): void {
  sweep = { x: x + scrollX, y: y + scrollY, add, spots: spotsIn(document.body), hits: [], last: { clientX: x, clientY: y } };
  setHover(null);
  holdPointer('crosshair', pointer);
}

function sweepTo(e: Pick<PointerEvent, 'clientX' | 'clientY'>): void {
  const s = sweep!;
  s.last = e;
  const x = e.clientX + scrollX, y = e.clientY + scrollY;
  const box = { left: Math.min(s.x, x), top: Math.min(s.y, y), right: Math.max(s.x, x), bottom: Math.max(s.y, y) };
  s.hits = swept(s.spots, box);
  post({
    type: 'omni:sweep',
    box: { x: box.left - scrollX, y: box.top - scrollY, w: box.right - box.left, h: box.bottom - box.top },
    hits: s.hits.flatMap((el) => rectOf(el) ?? []),
  });
}

function endSweep(commit: boolean): void {
  const s = sweep!;
  sweep = null;
  letPointerGo();
  swallowClick = true; // until the button comes up: Esc ends a drag with it still down
  post({ type: 'omni:sweep', box: null, hits: [] });
  if (commit) post({ type: 'omni:sweep-done', ids: s.hits.flatMap((el) => idOf(el) ?? []), add: s.add });
}

/** Scrollbars take the press for themselves, and may never report the release. */
function onScrollbar(e: PointerEvent, el: Element): boolean {
  const root = document.documentElement;
  if (e.clientX >= root.clientWidth || e.clientY >= root.clientHeight) return true;
  if (el === root || (el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth)) return false;
  const r = el.getBoundingClientRect();
  return e.clientX - r.left - el.clientLeft >= el.clientWidth || e.clientY - r.top - el.clientTop >= el.clientHeight;
}

/** Where a drag already means something: typing, sliders, the page's own drag and drop or grab areas. */
function pageDrags(e: PointerEvent): boolean {
  const el = e.target;
  return !(el instanceof Element) || !!el.closest(`${FIELD}, [draggable="true"]`) || getComputedStyle(el).cursor.includes('grab') || onScrollbar(e, el);
}

// Which element shows on top where they overlap. Changing the document order would also move
// things on the page, so boxes take a z-index. Drawings have none: they paint in document order.

interface Layered { el: Element; layer: number; index: number }
interface OrderPlan { all: Layered[]; near: Layered[]; self: Layered; at: number }

const paintsAbove = (a: Layered, b: Layered) => a.layer > b.layer || (a.layer === b.layer && a.index > b.index);

const overlaps = (a: DOMRect, b: DOMRect) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;

const inGrid = (el: Element) => /flex|grid/.test(el.parentElement ? getComputedStyle(el.parentElement).display : '');

/** Its layer among its siblings. -0.5 is ordinary flow, which paints below anything positioned. */
function layerOf(el: Element): number {
  const cs = getComputedStyle(el);
  if (cs.zIndex !== 'auto' && (cs.position !== 'static' || inGrid(el))) return Number(cs.zIndex);
  const lifted = cs.position !== 'static' || cs.transform !== 'none' || cs.translate !== 'none' || cs.rotate !== 'none' || cs.scale !== 'none' || cs.filter !== 'none' || Number(cs.opacity) < 1;
  return lifted ? 0 : -0.5;
}

/** Its siblings as they paint, bottom to top. */
function stackOf(el: Element): Layered[] {
  const drawing = kindOf(el) === 'shape';
  const siblings = [...(el.parentElement?.children ?? [el])].filter((c) => {
    if (c === el) return true;
    const r = c.getBoundingClientRect();
    return !c.hasAttribute(INJECTED_ATTR) && r.width > 0 && r.height > 0;
  });
  return siblings.map((c, index) => ({ el: c, layer: drawing ? 0 : layerOf(c), index })).sort((a, b) => a.layer - b.layer || a.index - b.index);
}

function orderPlan(el: Element, cmd: ArrangeCommand): OrderPlan | string {
  const all = stackOf(el);
  const self = all.find((s) => s.el === el)!;
  const box = el.getBoundingClientRect();
  const near = all.filter((s) => s === self || overlaps(s.el.getBoundingClientRect(), box));
  const at = near.indexOf(self);
  if (near.length === 1) return 'Nothing overlaps this element.';
  if ((cmd === 'front' || cmd === 'forward') && at === near.length - 1) return 'This is already in front.';
  if ((cmd === 'back' || cmd === 'backward') && at === 0) return 'This is already at the back.';
  return { all, near, self, at };
}

function setLayer(item: Layered, layer: number, touched: Map<Element, Part>): boolean {
  const el = item.el as Boxed;
  if (!idOf(el)) return false;
  if (!touched.has(el)) touched.set(el, partOf(el));
  if (getComputedStyle(el).position === 'static' && !inGrid(el)) el.style.position = 'relative';
  el.style.zIndex = String(layer);
  item.layer = layer;
  const parent = el.parentElement;
  if (layer < 0 && parent && idOf(parent)) {
    // Below zero it would slip behind the parent's own background and vanish.
    if (!touched.has(parent)) touched.set(parent, partOf(parent));
    parent.style.setProperty('isolation', 'isolate');
  }
  return true;
}

/** Everything from `from` upward keeps painting above what lies below it; only what must change does. */
function raise(stack: Layered[], from: number, touched: Map<Element, Part>): void {
  for (let i = from; i < stack.length; i++) {
    const cur = stack[i]!, below = stack[i - 1];
    if (!below || paintsAbove(cur, below)) return;
    const layer = Number.isInteger(below.layer) && cur.index > below.index ? below.layer : Math.floor(below.layer) + 1;
    if (!setLayer(cur, layer, touched)) return;
  }
}

function arrangeBox(plan: OrderPlan, cmd: ArrangeCommand, touched: Map<Element, Part>): void {
  const { all, near, self, at } = plan;
  const others = all.filter((s) => s !== self);
  if (cmd === 'front') {
    raise([...others, self], others.length, touched);
  } else if (cmd === 'back') {
    const lowest = others[0]!;
    setLayer(self, Number.isInteger(lowest.layer) && self.index < lowest.index ? lowest.layer : Math.ceil(lowest.layer) - 1, touched);
  } else {
    // One step: trade places with the next overlapping element. The upper one of the two moves.
    const lower = cmd === 'forward' ? at : at - 1;
    const stack = [...near];
    [stack[lower], stack[lower + 1]] = [stack[lower + 1]!, stack[lower]!];
    raise(stack, lower + 1, touched);
  }
}

/** The source move that puts a drawing part in its place. */
function arrangeDrawing(plan: OrderPlan, cmd: ArrangeCommand): { target: Layered; position: 'before' | 'after' } {
  const { all, near, at } = plan;
  if (cmd === 'front') return { target: all[all.length - 1]!, position: 'after' };
  if (cmd === 'back') return { target: all[0]!, position: 'before' };
  return cmd === 'forward' ? { target: near[at + 1]!, position: 'after' } : { target: near[at - 1]!, position: 'before' };
}

function arrange(cmd: ArrangeCommand): void {
  flushNudge();
  // Several elements keep their order among themselves, so the one going first depends on the direction.
  const rising = cmd === 'front' || cmd === 'backward';
  const rank = (el: Element) => stackOf(el).findIndex((s) => s.el === el);
  const els = dragged().sort((a, b) => (rising ? rank(a) - rank(b) : rank(b) - rank(a)));
  const touched = new Map<Element, Part>();
  const moves: { id: ElementId; target: ElementId; position: 'before' | 'after' }[] = [];
  let reason = '';
  for (const el of els) {
    const plan = orderPlan(el, cmd);
    if (typeof plan === 'string') { reason = plan; continue; }
    if (kindOf(el) !== 'shape') { arrangeBox(plan, cmd, touched); continue; }
    const { target, position } = arrangeDrawing(plan, cmd);
    if (el.hasAttribute(ID_ATTR) && target.el.hasAttribute(ID_ATTR)) moves.push({ id: idOf(el)!, target: idOf(target.el)!, position });
    else reason = 'A script draws this part, so its order cannot change.';
  }
  if (touched.size) settle([...touched.values()], true);
  if (moves.length) post({ type: 'omni:arrange-move', moves });
  if (!touched.size && !moves.length && reason) post({ type: 'omni:notice', text: reason });
}

// Leaving a parent changes more than the place: what the element inherited, and what rules like
// ".card p" gave it, stay behind. Try the change in the live page, see what differs, and report the
// styles that keep it looking the same. Going into another box is the other way round: there it
// takes on what that box gives its contents, and looks like what is already inside.

const LOOK_PROPS = [
  'color', 'font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing', 'text-align', 'text-transform',
  'background-color', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left', 'margin-top', 'margin-bottom', 'border-radius',
];

interface Look { values: Record<string, string>; rect: DOMRect; position: string; left: number; top: number; offset: [number, number]; backdrop: string; around: Element[] }

/** The nearest background that shows behind an element. */
function backdropOf(el: Element): string {
  for (let e = el.parentElement; e; e = e.parentElement) {
    const c = getComputedStyle(e).backgroundColor;
    if (!/^rgba\(.*, 0\)$|^transparent$/.test(c)) return c;
  }
  return 'rgb(255, 255, 255)';
}

/** The boxes an element sits in, the nearest first. */
function boxesAround(el: Element): Element[] {
  const out: Element[] = [];
  for (let e = el.parentElement; e; e = e.parentElement) out.push(e);
  return out;
}

function lookOf(el: Element): Look {
  const cs = getComputedStyle(el);
  return {
    values: Object.fromEntries(LOOK_PROPS.map((p) => [p, cs.getPropertyValue(p)])),
    rect: el.getBoundingClientRect(),
    position: cs.position,
    left: parseFloat(cs.left) || 0,
    top: parseFloat(cs.top) || 0,
    offset: offsetOf(el),
    backdrop: backdropOf(el),
    around: boxesAround(el),
  };
}

/** WCAG contrast ratio of two CSS colors. */
function contrast(a: string, b: string): number {
  const luminance = (c: string) => {
    const [r = 0, g = 0, bl = 0] = (c.match(/[\d.]+/g) ?? []).map((v) => { const n = Number(v) / 255; return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Styles that make an element look as it did, if it went out into a box it was in, and keep it on
 * screen if it was placed there by hand.
 */
function keepLook(el: Element, was: Look): Record<string, string | null> {
  const now = lookOf(el);
  const styles: Record<string, string | null> = {};
  const out = !!el.parentElement && was.around.includes(el.parentElement);
  if (out) for (const p of LOOK_PROPS) if (now.values[p] !== was.values[p]) styles[p] = was.values[p]!;
  // Light text from a dark box would vanish on a light page: there the new color is the better one.
  if (styles.color && contrast(styles.color, now.backdrop) < 2) delete styles.color;
  const dx = was.rect.left - now.rect.left, dy = was.rect.top - now.rect.top;
  if (was.position === 'absolute') {
    styles.left = `${Math.round(now.left + dx)}px`;
    styles.top = `${Math.round(now.top + dy)}px`;
  } else if (was.offset[0] || was.offset[1]) {
    styles.translate = `${Math.round(was.offset[0] + dx)}px ${Math.round(was.offset[1] + dy)}px`;
  }
  return styles;
}

function tryNesting(moves: PlacedMove[], unwrap: ElementId | null): void {
  const wrapper = unwrap ? byId(unwrap) : null;
  const watched = wrapper ? [...wrapper.children] : moves.flatMap((m) => byId(m.id) ?? []);
  const before = new Map(watched.map((el) => [el, lookOf(el)]));
  const undo: (() => void)[] = [];
  for (const m of moves) {
    const el = byId(m.id);
    if (!el) continue;
    const { parentNode, nextSibling } = el;
    place(el, { id: m.target, position: m.position });
    undo.push(() => parentNode?.insertBefore(el, nextSibling));
  }
  if (wrapper) {
    const inside = [...wrapper.childNodes];
    const { parentNode, nextSibling } = wrapper;
    wrapper.replaceWith(...inside);
    undo.push(() => { parentNode?.insertBefore(wrapper, inside[0] ?? nextSibling); wrapper.append(...inside); });
  }
  const changes = watched.map((el) => ({ id: idOf(el)!, styles: keepLook(el, before.get(el)!) })).filter((c) => c.id && Object.keys(c.styles).length);
  for (const fn of undo.reverse()) fn();
  observer?.takeRecords();
  patchFailed = false;
  post({ type: 'omni:nesting-look', changes });
}

// Arrow keys. Key repeat is faster than saving, so the page moves at once and the whole run of
// presses is saved as one step when the keys go quiet.

const NUDGE_SETTLE = 350;
let nudging: { parts: Part[]; dx: number; dy: number; timer: number } | null = null;

function flushNudge(): void {
  if (!nudging) return;
  const { parts, timer } = nudging;
  clearTimeout(timer);
  nudging = null;
  settle(parts, true);
}

function nudge(dx: number, dy: number): void {
  const els = dragged() as Boxed[];
  if (!els.length || !els.every(canMove)) return;
  if (!nudging) {
    const parts = els.map(partOf);
    parts.forEach(liftInline);
    nudging = { parts, dx: 0, dy: 0, timer: 0 };
  }
  nudging.dx += dx;
  nudging.dy += dy;
  for (const p of nudging.parts) setOffset(p, nudging.dx, nudging.dy);
  clearTimeout(nudging.timer);
  nudging.timer = window.setTimeout(flushNudge, NUDGE_SETTLE);
}

/** Line up the selection, or one element within its parent. Translate leaves the layout alone. */
function alignSelection(cmd: AlignCommand): void {
  flushNudge();
  const els = dragged() as Boxed[];
  if (!els.length || !els.every(canMove)) return;
  const parts = els.map(partOf);
  parts.forEach(liftInline);
  const rects = els.map((el) => el.getBoundingClientRect());
  const frame = els.length > 1 ? boundsOf(els) : els[0]!.parentElement?.getBoundingClientRect() ?? boundsOf(els);
  if (cmd === 'space-x' || cmd === 'space-y') {
    if (els.length < 3) return;
    const [start, end, size] = cmd === 'space-x' ? ['left', 'right', 'width'] as const : ['top', 'bottom', 'height'] as const;
    const order = rects.map((r, i) => ({ r, i })).sort((a, b) => a.r[start] - b.r[start]);
    const gap = (frame[end] - frame[start] - order.reduce((n, o) => n + o.r[size], 0)) / (order.length - 1);
    let at = frame[start];
    for (const { r, i } of order) {
      setOffset(parts[i]!, cmd === 'space-x' ? at - r.left : 0, cmd === 'space-y' ? at - r.top : 0);
      at += r[size] + gap;
    }
  } else {
    rects.forEach((r, i) => {
      const dx = cmd === 'left' ? frame.left - r.left : cmd === 'right' ? frame.right - r.right : cmd === 'center' ? (frame.left + frame.right - r.left - r.right) / 2 : 0;
      const dy = cmd === 'top' ? frame.top - r.top : cmd === 'bottom' ? frame.bottom - r.bottom : cmd === 'middle' ? (frame.top + frame.bottom - r.top - r.bottom) / 2 : 0;
      setOffset(parts[i]!, dx, dy);
    });
  }
  settle(parts, true);
}

/** Rules like ".row div" also catch a new div: what an empty one picks up here has to be undone. */
function groupResets(parent: Element): string[] {
  const probe = document.createElement('div');
  parent.append(probe);
  const cs = getComputedStyle(probe);
  const sized = (prop: 'width' | 'height') => {
    const given = cs[prop];
    probe.style[prop] = 'auto';
    const free = cs[prop];
    probe.style[prop] = '';
    return given !== free;
  };
  const resets = [
    sized('width') && 'width: auto',
    sized('height') && 'height: auto',
    !/^rgba\(.*, 0\)$|^transparent$/.test(cs.backgroundColor) && 'background: none',
    parseFloat(cs.paddingTop) + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + parseFloat(cs.paddingBottom) > 0 && 'padding: 0',
    parseFloat(cs.marginTop) + parseFloat(cs.marginLeft) + parseFloat(cs.marginRight) + parseFloat(cs.marginBottom) !== 0 && 'margin: 0',
    cs.borderTopStyle !== 'none' && 'border: 0',
  ].filter((r): r is string => !!r);
  probe.remove();
  observer?.takeRecords();
  return resets;
}

/** What a new <div> around these elements needs so that they stay as they are. */
function groupStyle(els: Element[]): string | null {
  const parent = els[0]?.parentElement;
  if (!parent) return null;
  const cs = getComputedStyle(parent);
  const layout = cs.display.includes('flex') ? [`display: flex; flex-direction: ${cs.flexDirection}; gap: ${cs.gap}; align-items: ${cs.alignItems}`]
    : cs.display.includes('grid') ? [`display: flex; gap: ${cs.gap}; grid-column: span ${els.length}`]
    : els.every((el) => getComputedStyle(el).display.startsWith('inline')) ? ['display: inline-block'] : [];
  return [...layout, ...groupResets(parent)].join('; ') || null;
}

function setBox(v: { width?: number; height?: number; x?: number; y?: number }): void {
  flushNudge();
  const el = selected as Boxed | null;
  if (!el || kindOf(el) === 'none') return;
  const p = partOf(el);
  if (v.width !== undefined || v.height !== undefined) makeSizable(p, v.width !== undefined, v.height !== undefined);
  if (v.width !== undefined) setBoxSize(p, X, v.width);
  if (p.kind === 'media') { if (v.width !== undefined) el.style.height = 'auto'; }
  else if (v.height !== undefined) setBoxSize(p, Y, v.height);
  if ((v.x !== undefined || v.y !== undefined) && canMove(el)) {
    liftInline(p);
    const x = v.x ?? p.offset[0], y = v.y ?? p.offset[1];
    setOrClear(el, 'translate', x || y ? `${x}px ${y}px` : '');
  }
  settle([p], true);
}

// Format painter: the look of one element onto another.

let copiedLook: Record<string, string> | null = null;
let painterOn = false;

function setPainter(on: boolean): void {
  painterOn = on;
  if (on) document.documentElement.style.cursor = 'copy';
  else {
    document.documentElement.style.removeProperty('cursor');
    if (!document.documentElement.getAttribute('style')) document.documentElement.removeAttribute('style');
  }
  post({ type: 'omni:painter', active: on });
}

function copyLook(): void {
  if (!selected) return;
  const cs = getComputedStyle(selected);
  copiedLook = Object.fromEntries(PAINT_PROPS.map((p) => [p, cs.getPropertyValue(p)]).filter(([, v]) => v));
}

function pasteLook(els: Element[]): void {
  if (!copiedLook) return;
  flushNudge();
  const parts = (els as Boxed[]).filter((el) => el.hasAttribute(ID_ATTR)).map(partOf);
  for (const p of parts) {
    const cs = getComputedStyle(p.el);
    for (const [prop, value] of Object.entries(copiedLook)) if (cs.getPropertyValue(prop) !== value) p.el.style.setProperty(prop, value);
  }
  if (!parts.length) post({ type: 'omni:notice', text: 'A script draws this part, so its style cannot be pasted here.' });
  settle(parts, true);
}

function clearPreview(id: ElementId): void {
  const el = byId(id);
  if (el && landed?.els.has(el)) { landed.undo(); landed = null; }
  if (!el || !previews.has(el)) return;
  const original = previews.get(el)!;
  previews.delete(el);
  if (original === null) el.removeAttribute('style'); else el.setAttribute('style', original);
}

function place(node: Node | DocumentFragment, at: { id: ElementId; position: 'before' | 'after' | 'append' }): boolean {
  const ref = byId(at.id);
  if (!ref) { patchFailed = true; return false; }
  if (at.position === 'before') ref.before(node);
  else if (at.position === 'after') ref.after(node);
  else ref.append(node);
  return true;
}

let patchFailed = false;

/** The cell before or after this one in reading order, when it can be edited in place. */
function adjacentCell(cell: HTMLElement, back: boolean): HTMLElement | null {
  const table = cell.closest('table');
  if (!table) return null;
  const cells = [...table.querySelectorAll<HTMLElement>('td, th')].filter((c) => c.closest('table') === table);
  const next = cells[cells.indexOf(cell) + (back ? -1 : 1)];
  const id = next ? idOf(next) : null;
  return next && id && editable.has(id) ? next : null;
}

/** Whether a patch rewrites the element being edited, what holds it, or what is inside it. */
function touchesEditing(p: Patch): boolean {
  if (!editing) return false;
  const el = editing.el;
  const near = (id: ElementId) => { const t = byId(id); return !!t && (t.contains(el) || el.contains(t)); };
  const into = (at: { id: ElementId; position: string }) => { const a = byId(at.id); return !!a && el.contains(a) && (a !== el || at.position === 'append'); };
  switch (p.kind) {
    case 'batch': return p.patches.some(touchesEditing);
    case 'attrs': return false;
    case 'insert': return into(p.at);
    case 'move': return near(p.id) || into(p.at);
    case 'reload': return true;
    default: return near(p.id);
  }
}

function applyPatch(p: Patch, nested = false): void {
  if (!nested) flushNudge();
  // Patches elsewhere (the cell just left with Tab, a style change) keep the edit going.
  if (touchesEditing(p)) finishEdit(true);
  palette = null;
  if (!nested) patchFailed = false;
  // Re-rendered content replaces nodes; find the selection again by its id afterwards.
  const keepId = nested ? null : idOf(selected);
  const need = (el: Element | null) => { if (!el) patchFailed = true; return el; };
  switch (p.kind) {
    case 'batch':
      for (const sub of p.patches) applyPatch(sub, true);
      break;
    case 'outer': {
      const el = need(byId(p.id));
      if (!el) break;
      const tpl = document.createElement('template');
      tpl.innerHTML = p.html;
      const wasSelected = selected === el;
      const next = tpl.content.firstElementChild;
      el.replaceWith(tpl.content);
      if (wasSelected && next) selected = next;
      break;
    }
    case 'content': {
      const el = need(byId(p.id));
      if (el) el.innerHTML = p.html;
      break;
    }
    case 'attrs': {
      const el = byId(p.id);
      if (!el) break;
      previews.delete(el);
      const keep = (name: string) => name === ID_ATTR || (name === 'contenteditable' && editing?.el === el);
      for (const a of [...el.attributes]) if (!keep(a.name) && !(a.name in p.attrs)) el.removeAttribute(a.name);
      for (const [k, v] of Object.entries(p.attrs)) if (el.getAttribute(k) !== v) el.setAttribute(k, v);
      break;
    }
    case 'remove':
      byId(p.id)?.remove();
      break;
    case 'insert': {
      const tpl = document.createElement('template');
      tpl.innerHTML = p.html;
      place(tpl.content, p.at);
      break;
    }
    case 'move': {
      const el = need(byId(p.id));
      if (el) place(el, p.at);
      if (el && landed?.els.has(el)) landed = null;
      break;
    }
  }
  if (nested) return;
  if (keepId && selected && !selected.isConnected) selected = byId(keepId);
  if (patchFailed) post({ type: 'omni:patch-failed' });
  postBreakpoints();
  // Our own changes are not the page rendering itself.
  observer?.takeRecords();
  if (selected && !selected.isConnected) selected = null;
}

// ---------------------------------------------------------------- screen widths: the page's own breakpoints
// Read straight from the page's style sheets: which widths its @media rules split the screens at,
// and, for one element, which properties they set for which widths. That decides whether an edit
// can stay in the style attribute or has to go into a rule for the width it was made at.

const OWN_SHEET = 'style[data-omni-overrides]';
const ANCHOR_CLASS = /^omni-\d+$/;

interface Matched { style: CSSStyleDeclaration; media: string[]; spec: number[]; own: boolean; selector: string }

/** Every style rule of the page, in cascade order, with the media around it; and every media rule. */
function walkSheets(visit: { rule?(rule: CSSStyleRule, media: string[], own: boolean): void; media?(text: string, own: boolean): void }): void {
  const walk = (rules: CSSRuleList, media: string[], own: boolean) => {
    for (const r of rules) {
      if (r instanceof CSSStyleRule) visit.rule?.(r, media, own);
      else if (r instanceof CSSMediaRule) { visit.media?.(r.media.mediaText, own); walk(r.cssRules, [...media, r.media.mediaText], own); }
      else if (r instanceof CSSSupportsRule || (typeof CSSLayerBlockRule !== 'undefined' && r instanceof CSSLayerBlockRule)) walk(r.cssRules, media, own);
      else if (r instanceof CSSImportRule && r.styleSheet) { try { walk(r.styleSheet.cssRules, media, own); } catch { /* another origin's */ } }
    }
  };
  for (const sheet of document.styleSheets) {
    const owner = sheet.ownerNode instanceof Element ? sheet.ownerNode : null;
    if (owner?.hasAttribute(INJECTED_ATTR)) continue;
    let rules: CSSRuleList;
    try { rules = sheet.cssRules; } catch { continue; }
    walk(rules, sheet.media.mediaText ? [sheet.media.mediaText] : [], !!owner?.matches(OWN_SHEET));
  }
}

function pageBreakpoints(): Breakpoints | null {
  const ranges: WidthRange[] = [];
  walkSheets({ media: (text, own) => { if (!own) ranges.push(...(parseWidthMedia(text) ?? [])); } });
  return breakpointsOf(ranges);
}

let lastBreakpoints = '';
function postBreakpoints(): void {
  const bp = pageBreakpoints();
  const key = JSON.stringify(bp);
  if (key !== lastBreakpoints) { lastBreakpoints = key; post({ type: 'omni:breakpoints', bp }); }
}

/** A selector list, split at its own commas. */
function selectorParts(text: string): string[] {
  const out: string[] = [];
  let depth = 0, start = 0, quote = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quote) { if (c === '\\') i++; else if (c === quote) quote = ''; continue; }
    if (c === '\\') i++;
    else if (c === '"' || c === "'") quote = c;
    else if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    else if (c === ',' && depth === 0) { out.push(text.slice(start, i).trim()); start = i + 1; }
  }
  out.push(text.slice(start).trim());
  return out.filter(Boolean);
}

const cmpSpec = (x: number[], y: number[]) => x[0]! - y[0]! || x[1]! - y[1]! || x[2]! - y[2]!;

/** [ids, classes and the like, tags] of one selector. */
function specificity(sel: string): number[] {
  const s = [0, 0, 0];
  let i = 0;
  const ident = () => { while (i < sel.length && /[\w -￿\\-]/.test(sel[i]!)) i += sel[i] === '\\' ? 2 : 1; };
  const args = () => {
    const start = i + 1;
    for (let depth = 0; i < sel.length; i++) { if (sel[i] === '(') depth++; else if (sel[i] === ')' && --depth === 0) break; }
    return sel.slice(start, i++);
  };
  const add = (list: string) => {
    const most = selectorParts(list).map(specificity).reduce((m, x) => (cmpSpec(x, m) > 0 ? x : m), [0, 0, 0]);
    for (let k = 0; k < 3; k++) s[k]! += most[k]!;
  };
  while (i < sel.length) {
    const c = sel[i]!;
    if (c === '#') { s[0]!++; i++; ident(); }
    else if (c === '.') { s[1]!++; i++; ident(); }
    else if (c === '[') { s[1]!++; while (i < sel.length && sel[i] !== ']') i++; i++; }
    else if (c === ':') {
      if (sel[i + 1] === ':') { s[2]!++; i += 2; ident(); if (sel[i] === '(') args(); continue; }
      const start = ++i;
      ident();
      const name = sel.slice(start, i).toLowerCase();
      const inner = sel[i] === '(' ? args() : null;
      if (name === 'where') continue;
      if (inner !== null && /^(is|not|has|matches|-webkit-any)$/.test(name)) add(inner);
      else if (/^(before|after|first-line|first-letter)$/.test(name)) s[2]!++;
      else { s[1]!++; if (inner !== null && /^nth-(last-)?child$/.test(name) && /\sof\s/i.test(inner)) add(inner.split(/\sof\s/i)[1]!); }
    } else if (/[a-zA-Z_ -￿\\]/.test(c)) { s[2]!++; ident(); }
    else i++;
  }
  return s;
}

/** The page's rules that select this element, with the strongest of their selectors that does. */
function matchedRules(el: Element): Matched[] {
  const out: Matched[] = [];
  walkSheets({
    rule: (rule, media, own) => {
      let best: number[] | null = null;
      for (const part of selectorParts(rule.selectorText)) {
        let hit = false;
        try { hit = el.matches(part); } catch { /* a selector this browser does not know */ }
        if (hit) { const s = specificity(part); if (!best || cmpSpec(s, best) > 0) best = s; }
      }
      if (best) out.push({ style: rule.style, media, spec: best, own, selector: rule.selectorText });
    },
  });
  return out;
}

// ---------------------------------------------------------------- the CSS an element is drawn with
// For the code view: the rules of the document's own <style> elements that select the element, the
// way a browser's developer tools list them. Rules for a state (":hover") or a part ("::before")
// count too, after the rest, and so do the @keyframes of its animations.

/** States and parts a rule may be for: without them, it would select the element now. */
const STATES = /::?(hover|focus-visible|focus-within|focus|active|visited|target|before|after|marker|placeholder|selection|first-line|first-letter|backdrop)\b(?!\()/gi;

/** The strongest of a selector list's selectors that picks this element, and in what state, if one does. */
function ruleHit(el: Element, selectorText: string): { spec: number[]; state: string | null } | null {
  let best: { spec: number[]; state: string | null } | null = null;
  for (const part of selectorParts(selectorText)) {
    let state: string | null = null, hit = false, bare = part;
    try { hit = el.matches(part); } catch { /* a selector this browser does not know */ }
    if (!hit) {
      const states: string[] = [];
      // Where nothing else is left of a compound, it stands for any element.
      bare = part.replace(STATES, (m, _name, at: number) => { states.push(m); return at === 0 || /[\s>+~(,]/.test(part[at - 1]!) ? '*' : ''; });
      if (!states.length) continue;
      try { hit = el.matches(bare); } catch { /* still unknown */ }
      state = states.join('');
    }
    // A rule for every element (* { box-sizing }, ::before) is no rule of its own.
    if (!hit || !specificity(bare).some(Boolean)) continue;
    const spec = specificity(part);
    if (!best || (!!best.state && !state) || (!best.state === !state && cmpSpec(spec, best.spec) > 0)) best = { spec, state };
  }
  return best;
}

/**
 * How many elements of the page a rule draws, in any state (".card:hover" draws every card): the
 * agent is told, so that it changes the picked one alone rather than a rule the others share.
 */
function ruleReach(selectorText: string): number {
  const drawn = new Set<Element>();
  for (const part of selectorParts(selectorText)) {
    const bare = part.replace(STATES, (_m, _name, at: number) => (at === 0 || /[\s>+~(,]/.test(part[at - 1]!) ? '*' : ''));
    if (!specificity(bare).some(Boolean)) continue;
    try { for (const e of document.querySelectorAll(bare)) if (!e.closest(`[${INJECTED_ATTR}]`)) drawn.add(e); } catch { /* a selector this browser does not know */ }
  }
  return drawn.size;
}

function cssRulesOf(el: Element): CssRuleRef[] {
  const found: { ref: CssRuleRef; on: boolean; spec: number[]; order: number }[] = [];
  const keyframes = new Map<string, CssRuleRef>();
  let order = 0;
  for (const sheet of document.styleSheets) {
    const owner = sheet.ownerNode instanceof Element ? sheet.ownerNode : null;
    // Only sheets written in the document; a script's own are not in its source.
    const id = owner?.getAttribute(ID_ATTR);
    if (!owner || !id || owner.localName !== 'style' || owner.hasAttribute(INJECTED_ATTR)) continue;
    let rules: CSSRuleList;
    try { rules = sheet.cssRules; } catch { continue; }
    const seen = new Map<string, number>();
    const walk = (list: CSSRuleList, media: string[]) => {
      for (const r of list) {
        if (r instanceof CSSStyleRule) {
          const key = normSelector(r.selectorText), nth = seen.get(key) ?? 0;
          seen.set(key, nth + 1);
          const hit = ruleHit(el, r.selectorText);
          const on = media.every((m) => matchMedia(m).matches);
          if (hit) found.push({ ref: { sheet: id, kind: 'style', text: r.selectorText, nth, media, state: hit.state, reach: ruleReach(r.selectorText) }, on, spec: hit.spec, order: order++ });
        } else if (r instanceof CSSKeyframesRule) keyframes.set(r.name, { sheet: id, kind: 'keyframes', text: r.name, nth: 0, media, state: null });
        else if (r instanceof CSSMediaRule) walk(r.cssRules, [...media, r.media.mediaText]);
        else if (r instanceof CSSGroupingRule) walk(r.cssRules, media);
      }
    };
    walk(rules, []);
  }
  // Its own rules first: those for the screen it is shown on, the most specific, and of equals the
  // later, which wins. Then its animations, then the rules for a state or a part.
  const plain = found.filter((f) => !f.ref.state), states = found.filter((f) => f.ref.state);
  const rank = (a: typeof found[number], b: typeof found[number]) => Number(b.on) - Number(a.on) || cmpSpec(b.spec, a.spec) || b.order - a.order;
  const names = getComputedStyle(el).animationName.split(',').map((n) => n.trim()).filter((n) => n && n !== 'none');
  return [
    ...plain.sort(rank).map((f) => f.ref),
    ...[...new Set(names)].flatMap((n) => keyframes.get(n) ?? []),
    ...states.sort(rank).map((f) => f.ref),
  ];
}

const longhandCache = new Map<string, string[]>();
function longhands(prop: string): string[] {
  let list = longhandCache.get(prop);
  if (!list) {
    const probe = document.createElement('div').style;
    probe.setProperty(prop, 'inherit');
    list = [...probe].filter((p) => p !== prop);
    longhandCache.set(prop, list);
  }
  return list;
}
const declares = (style: CSSStyleDeclaration, prop: string) => !!style.getPropertyValue(prop) || longhands(prop).some((l) => !!style.getPropertyValue(l));

/** The width ranges of a rule's media; [] when it has none, null when it asks for more than the width. */
function widthsOf(media: string[]): WidthRange[] | null {
  if (!media.length) return [];
  for (const m of media) if (!parseWidthMedia(m)) return null;
  return parseWidthMedia(media[media.length - 1]!);
}

/** The value a property is declared with for this element at this screen width, as written. */
function declared(el: Element, mine: Matched[], prop: string): string {
  const inline = (el as HTMLElement).style?.getPropertyValue(prop);
  if (inline) return inline;
  let best: Matched | null = null, important = false;
  for (const m of mine) {
    if (!m.style.getPropertyValue(prop) || m.media.some((q) => !matchMedia(q).matches)) continue;
    const imp = m.style.getPropertyPriority(prop) === 'important';
    if (!best || (imp && !important) || (imp === important && cmpSpec(m.spec, best.spec) >= 0)) { best = m; important = imp; }
  }
  return best?.style.getPropertyValue(prop) ?? '';
}

/** Where the page sets this element's properties for other screens, and what its rules must outrank. */
function responsiveInfo(el: Element): ResponsiveInfo {
  const bp = pageBreakpoints();
  const mine = matchedRules(el);
  const doc: Record<string, WidthRange[]> = {};
  const own: ResponsiveInfo['own'] = {};
  const fluid: ResponsiveInfo['fluid'] = {};
  const cls = [...el.classList].find((c) => ANCHOR_CLASS.test(c)) ?? null;
  // What a script draws is not in the source to take a class: its rules find it by where it sits.
  const drawn = el.hasAttribute(ID_ATTR) ? null : selectorOf(el);
  const flat = (s: string) => s.replace(/\s+/g, '');
  const anchorOnly = cls ? new RegExp(`^(\\.${cls})+$`) : null;
  const ownRule = (selector: string) => (drawn ? flat(selector) === flat(drawn) : !!anchorOnly?.test(flat(selector)));
  let top = [0, 0, 0];
  for (const m of mine) {
    if (m.own) {
      if (!ownRule(m.selector)) continue;
      const media = m.media.at(-1) ?? null;
      const bound = bp && media ? boundOfMedia(bp, media) : null;
      for (const p of EDITOR_PROPS) if (declares(m.style, p)) (own[p] ??= []).push({ media, bound });
      continue;
    }
    if (cmpSpec(m.spec, top) > 0) top = m.spec;
    const widths = widthsOf(m.media);
    if (widths?.length) for (const p of EDITOR_PROPS) if (declares(m.style, p)) (doc[p] ??= []).push(...widths);
  }
  // A property drawn from a variable that the page sets per width, on the element or around it.
  const vars = new Map<string, WidthRange[]>();
  walkSheets({
    rule: (rule, media, ownSheet) => {
      const widths = ownSheet ? null : widthsOf(media);
      if (!widths?.length) return;
      const custom = [...rule.style].filter((p) => p.startsWith('--'));
      let hit = false;
      if (custom.length) try { hit = !!el.closest(rule.selectorText); } catch { /* unknown selector */ }
      if (hit) for (const name of custom) vars.set(name, [...(vars.get(name) ?? []), ...widths]);
    },
  });
  if (vars.size) {
    for (const p of EDITOR_PROPS) {
      for (const [, name] of declared(el, mine, p).matchAll(/var\(\s*(--[\w-]+)/g)) {
        const widths = vars.get(name!);
        if (widths) (doc[p] ??= []).push(...widths);
      }
    }
  }
  const cs = getComputedStyle(el);
  for (const p of FLUID_PROPS) {
    const text = declared(el, mine, p), now = cs.getPropertyValue(p).trim();
    if (text && isFluid(text) && /^-?\d*\.?\d+px$/.test(now) && parseFloat(now) > 0) fluid[p] = { text, px: parseFloat(now) };
  }
  return {
    bp, at: innerWidth, bound: bp ? boundAt(bp, innerWidth) : null, doc, own, fluid,
    // An id outranks any number of classes: such an element keeps its edits in the style attribute.
    anchor: drawn ? { cls: null, repeat: 1, selector: drawn } : top[0]! > 0 ? null : { cls, repeat: top[2]! > 0 ? top[1]! + 1 : Math.max(1, top[1]!) },
  };
}

// ---------------------------------------------------------------- styles for the design panel

const toHex = (c: string): string => {
  const m = c.match(/[\d.]+/g);
  if (!m || m.length < 3) return c;
  if (m.length >= 4 && Number(m[3]) === 0) return 'transparent';
  return `#${m.slice(0, 3).map((n) => Math.round(Number(n)).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
};

function computed(el: HTMLElement): ComputedStyles {
  const cs = getComputedStyle(el);
  const size = parseFloat(cs.fontSize) || 16;
  const align = cs.textAlign === 'start' ? (cs.direction === 'rtl' ? 'right' : 'left') : cs.textAlign === 'end' ? (cs.direction === 'rtl' ? 'left' : 'right') : cs.textAlign;
  return {
    color: toHex(cs.color),
    backgroundColor: toHex(cs.backgroundColor),
    fontSize: Math.round(size * 10) / 10,
    fontWeight: parseInt(cs.fontWeight, 10) || 400,
    fontStyle: cs.fontStyle,
    textDecoration: cs.textDecorationLine,
    textAlign: align,
    lineHeight: cs.lineHeight === 'normal' ? null : Math.round((parseFloat(cs.lineHeight) / size) * 100) / 100,
    letterSpacing: cs.letterSpacing === 'normal' ? 0 : Math.round((parseFloat(cs.letterSpacing) / size) * 1000) / 1000,
    fontFamily: cs.fontFamily.split(',')[0]!.replace(/["']/g, '').trim(),
    opacity: Number(cs.opacity),
    borderRadius: parseFloat(cs.borderTopLeftRadius) || 0,
    padding: parseFloat(cs.paddingTop) || 0,
    display: cs.display,
    width: flatRect(el).width,
    height: flatRect(el).height,
    marginTop: parseFloat(cs.marginTop) || 0,
    marginBottom: parseFloat(cs.marginBottom) || 0,
    marginLeft: parseFloat(cs.marginLeft) || 0,
    marginRight: parseFloat(cs.marginRight) || 0,
    borderWidth: parseFloat(cs.borderTopWidth) || 0,
    borderColor: toHex(cs.borderTopColor),
    borderStyle: cs.borderTopStyle,
    boxShadow: cs.boxShadow,
    rotate: rotationOf(el),
    moved: cs.translate !== 'none',
    x: offsetOf(el)[0],
    y: offsetOf(el)[1],
  };
}

function postStyles(id: ElementId): void {
  const el = byId(id);
  if (!el) return;
  // The rest of a multi-selection: each one's changes go where its own rules say.
  const others = Object.fromEntries(multi.flatMap((m) => { const e = m === id ? null : byId(m); return e ? [[m, responsiveInfo(e)]] : []; }));
  post({ type: 'omni:styles', id, computed: computed(el), palette: documentPalette(), fonts: documentFonts(), responsive: responsiveInfo(el), others });
}

let palette: string[] | null = null;
let fonts: string[] | null = null;

/** Font families the document uses (its own design), most used first, plus loaded web fonts. */
function documentFonts(): string[] {
  if (fonts) return fonts;
  const counts = new Map<string, number>();
  const els = document.querySelectorAll(`[${ID_ATTR}]`);
  for (let i = 0; i < els.length && i < 3000; i++) {
    const family = getComputedStyle(els[i]!).fontFamily.split(',')[0]!.replace(/["']/g, '').trim();
    if (family) counts.set(family, (counts.get(family) ?? 0) + 1);
  }
  for (const f of document.fonts ?? []) { const family = f.family.replace(/["']/g, ''); if (!counts.has(family)) counts.set(family, 0); }
  fonts = [...counts].sort((a, b) => b[1] - a[1]).map(([f]) => f).slice(0, 14);
  return fonts;
}

/** The document's own colors, most used first, so swatches match its design. */
function documentPalette(): string[] {
  if (palette) return palette;
  const counts = new Map<string, number>();
  const els = document.querySelectorAll(`[${ID_ATTR}]`);
  for (let i = 0; i < els.length && i < 3000; i++) {
    const cs = getComputedStyle(els[i]!);
    for (const c of [cs.color, cs.backgroundColor, cs.borderTopColor]) {
      const hex = toHex(c);
      if (hex.startsWith('#')) counts.set(hex, (counts.get(hex) ?? 0) + 1);
    }
  }
  palette = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([c]) => c);
  return palette;
}

// ---------------------------------------------------------------- script-rendered content (🔒)

function* domChildren(node: Node): Generator<SignatureNode> {
  for (const c of node.childNodes) {
    if (c.nodeType === Node.TEXT_NODE) yield { kind: 'text', text: c.nodeValue ?? '' };
    else if (c instanceof Element) {
      const injected = c.hasAttribute(INJECTED_ATTR);
      const id = c.getAttribute(ID_ATTR);
      yield { kind: 'element', tag: c.localName, id, injected, children: id || injected ? [] : domChildren(c) };
    }
  }
}

const dynamic = new Set<ElementId>();
let pending: ElementId[] = [];
let flushQueued = false;
let observer: MutationObserver | null = null;
let isReady = false;

function markDynamic(id: ElementId | null): void {
  if (!id || dynamic.has(id)) return;
  dynamic.add(id);
  pending.push(id);
  if (!flushQueued) {
    flushQueued = true;
    setTimeout(() => {
      flushQueued = false;
      post({ type: 'omni:dynamic', ids: pending });
      pending = [];
    }, 50);
  }
}

/** Compare every element's live content with the source parse; then watch for later changes. */
function detectDynamic(): void {
  let expected: Record<ElementId, string> = {};
  try {
    expected = JSON.parse(document.querySelector('script[data-omni-expect]')?.textContent ?? '{}');
  } catch { /* no expectations: only watch */ }
  for (const el of document.querySelectorAll(`[${ID_ATTR}]`)) {
    const id = el.getAttribute(ID_ATTR)!;
    // Canvas pixels always come from script.
    if (el.localName === 'canvas' || (id in expected && expected[id] !== signatureHash(domChildren(el)))) markDynamic(id);
  }
  observer = new MutationObserver((records) => {
    for (const r of records) {
      const target = r.type === 'characterData' ? r.target.parentElement : r.target;
      if (!(target instanceof Element) || target.closest(`[${INJECTED_ATTR}]`)) continue;
      // Typing in an in-place edit is the user, not the page.
      if (editing?.el.contains(target)) continue;
      markDynamic(idOf(owner(target)));
    }
  });
  observer.observe(document.documentElement, { childList: true, characterData: true, subtree: true });
}

// ---------------------------------------------------------------- host messages

function onMessage(e: MessageEvent<HostToSdk>): void {
  if (e.source !== window.parent) return;
  const msg = e.data;
  switch (msg?.type) {
    case 'omni:ping':
      if (isReady) { post({ type: 'omni:ready', version: SDK_VERSION }); lastBreakpoints = ''; postBreakpoints(); }
      break;
    case 'omni:hover': {
      const el = msg.id ? byId(msg.id) : null;
      hovered = el;
      lastHover = rectOf(el);
      post({ type: 'omni:rects', hover: lastHover, selected: lastSelected });
      break;
    }
    case 'omni:select': {
      const el = msg.id ? byId(msg.id) : null;
      if (editing && el !== editing.el) finishEdit(true);
      const into = (e: Element) => {
        const r = e.getBoundingClientRect();
        if (r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) e.scrollIntoView({ block: 'center', inline: 'nearest' });
      };
      if (el && msg.reveal && shown(el)) into(el);
      setSelected(el, false);
      // Picked in the layers or the code while it sits in another tab or a folded part: show it.
      if (el && msg.reveal && !shown(el)) {
        void unhide(el).then(() => { if (selected === el && shown(el)) { into(el); setSelected(el, false); } });
      } else revealSeq++;
      break;
    }
    case 'omni:editable':
      editable = new Set(msg.ids);
      break;
    case 'omni:watch':
      watched = msg.ids;
      lastWatched = '\0';
      break;
    case 'omni:multi': {
      multi = msg.ids;
      const id = idOf(selected);
      if (id && multi.length) postStyles(id);
      break;
    }
    case 'omni:edit': {
      const el = byId(msg.id);
      if (el) beginEdit(el);
      break;
    }
    case 'omni:edit-finish':
      finishEdit(msg.commit);
      break;
    case 'omni:format':
      format(msg);
      break;
    case 'omni:patch':
      applyPatch(msg.patch);
      break;
    case 'omni:preview-style':
      preview(msg.id, msg.prop, msg.value);
      break;
    case 'omni:clear-preview':
      clearPreview(msg.id);
      break;
    case 'omni:animations':
      setAnimations(msg);
      break;
    case 'omni:replay':
      // Its children's too: they may play its effect one after another.
      for (const a of byId(msg.id)?.getAnimations({ subtree: true }) ?? []) { a.cancel(); a.play(); }
      break;
    case 'omni:shape-start':
      shapeStart(msg.handle, msg.x, msg.y);
      break;
    case 'omni:shape-move':
      shapeMove(msg.x, msg.y, msg.shift);
      break;
    case 'omni:shape-end':
      shapeEnd(msg.commit);
      break;
    case 'omni:arrange':
      arrange(msg.cmd);
      break;
    case 'omni:try-nesting':
      tryNesting(msg.moves, msg.unwrap);
      break;
    case 'omni:align':
      alignSelection(msg.cmd);
      break;
    case 'omni:slide-press': {
      const els = dragged();
      if (els.length && !editing && !reshape && els.every(canMove)) press = { x: msg.x, y: msg.y, pointer: null };
      break;
    }
    case 'omni:sweep-press':
      if (!editing && !reshape && !painterOn) press = { x: msg.x, y: msg.y, pointer: null, add: msg.add };
      break;
    case 'omni:slide-move':
      if (msg.free !== undefined) spaceHeld = msg.free;
      pressMoved({ clientX: msg.x, clientY: msg.y, shiftKey: msg.shift, altKey: msg.alt });
      break;
    case 'omni:slide-end':
      if (msg.commit) releaseSlide(true);
      else endSlide(false);
      break;
    case 'omni:nudge':
      nudge(msg.dx, msg.dy);
      break;
    case 'omni:try-group':
      flushNudge();
      post({ type: 'omni:group-style', style: groupStyle(dragged()) });
      break;
    case 'omni:set-box':
      setBox(msg);
      break;
    case 'omni:style':
      if (msg.action === 'cancel') { if (painterOn) setPainter(false); break; }
      if (msg.action === 'paste') { pasteLook(dragged()); break; }
      copyLook();
      if (msg.action === 'pick') setPainter(true);
      break;
    case 'omni:scroll-to':
      scrollTo(msg.x, msg.y);
      break;
    case 'omni:request-styles':
      postStyles(msg.id);
      break;
    case 'omni:select-selector': {
      let el: Element | null = null;
      try { el = document.querySelector(msg.selector); } catch { /* stale selector */ }
      if (el) {
        if (!el.hasAttribute(ID_ATTR) && !el.hasAttribute(GEN_ATTR)) el.setAttribute(GEN_ATTR, `g${++genSeq}`);
        setSelected(el, true);
      }
      break;
    }
    case 'omni:request-css-rules': {
      const el = byId(msg.id);
      post({ type: 'omni:css-rules', id: msg.id, rules: el ? cssRulesOf(el) : [] });
      break;
    }
    case 'omni:request-siblings': {
      const el = byId(msg.id);
      const items = el?.parentElement
        ? [...el.parentElement.children].filter((c) => c.hasAttribute(ID_ATTR)).map((c) => ({ id: idOf(c)!, rect: rectOf(c)! }))
        : [];
      post({ type: 'omni:siblings', id: msg.id, items });
      break;
    }
  }
}

function installSdk(): void {
  // An adopted sheet touches nothing in the page's DOM.
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`[${MOVE_ATTR}] { cursor: move; }`);
  document.adoptedStyleSheets.push(sheet);
  addEventListener('message', onMessage);
  // Capture on window runs before any listener the document registers.
  addEventListener('click', onClick, true);
  addEventListener('dblclick', (e) => {
    const el = pick(e.target);
    if (!el || editing?.el === el) return;
    e.preventDefault();
    e.stopPropagation();
    setSelected(el, true);
    if (el instanceof HTMLElement && (editable.has(idOf(el)!) || (inDynamic(el) && tracedEditable(el)))) beginEdit(el, { x: e.clientX, y: e.clientY });
    else post({ type: 'omni:edit-request', id: idOf(el)! });
  }, true);
  for (const type of ['mousedown', 'mouseup', 'input', 'beforeinput', 'keyup', 'keypress'] as const) {
    addEventListener(type, (e) => { if (editing?.el.contains(e.target as Node)) e.stopPropagation(); }, true);
  }
  addEventListener('focusout', (e) => {
    // Clicking elsewhere in the document ends the edit, like leaving a text box.
    if (editing && e.target === editing.el) setTimeout(() => { if (editing && document.activeElement !== editing.el) finishEdit(true); }, 0);
  }, true);
  // Shift+click picks elements; without this the browser would also extend a text selection.
  addEventListener('mousedown', (e) => { if (e.shiftKey && !editing && owner(e.target)) e.preventDefault(); }, true);
  addEventListener('paste', onPaste, true);
  addEventListener('copy', (e) => onCopy(e, false), true);
  addEventListener('cut', (e) => onCopy(e, true), true);
  addEventListener('drop', (e) => { if (editing?.el.contains(e.target as Node)) e.preventDefault(); }, true);
  document.addEventListener('selectionchange', reportFormat);
  addEventListener('submit', (e) => e.preventDefault(), true);
  addEventListener('mouseover', (e) => { if (!slide && !sweep) setHover(pick(e.target)); }, true);
  // Press on the selection, then drag: it moves. Anywhere else a drag sweeps a box.
  // A press that stays put is still a click.
  addEventListener('pointerdown', (e) => {
    const target = e.target;
    if (e.button !== 0 || editing || reshape || !(target instanceof Node)) return;
    const els = dragged();
    // A line or an unfilled shape has nothing to press on between its strokes: its box counts.
    const inBox = (el: Element) => {
      const r = el.getBoundingClientRect();
      return kindOf(el) === 'shape' && e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    };
    if (!e.shiftKey && els.some((el) => el.contains(target) || inBox(el)) && els.every(canMove)) press = { x: e.clientX, y: e.clientY, pointer: e.pointerId };
    else if (!painterOn && !pageDrags(e)) press = { x: e.clientX, y: e.clientY, pointer: e.pointerId, add: e.shiftKey };
  }, true);
  // A press that may sweep must not start a text selection on the way.
  addEventListener('selectstart', (e) => { if (press?.add !== undefined) e.preventDefault(); }, true);
  addEventListener('pointermove', pressMoved, true);
  addEventListener('pointerup', () => releaseSlide(true), true);
  addEventListener('pointercancel', () => releaseSlide(false), true);
  addEventListener('contextmenu', (e) => {
    if (editing?.el.contains(e.target as Node)) return; // spelling and paste, while typing
    e.preventDefault();
    const el = pick(e.target);
    if (el && !dragged().includes(el)) setSelected(el, true);
    post({ type: 'omni:context', x: e.clientX, y: e.clientY });
  }, true);
  // Pictures and links would start the browser's own drag instead.
  addEventListener('dragstart', (e) => { if (press) e.preventDefault(); }, true);
  document.documentElement.addEventListener('mouseleave', () => setHover(null));
  addEventListener('keydown', onKeyDown, true);
  addEventListener('keyup', (e) => {
    if (e.key !== ' ' || !spaceHeld) return;
    spaceHeld = false;
    if (slide) slideTo(slide.last);
  }, true);
  // Animations start and end as the page plays: count them now and then, and keep new ones as set.
  setInterval(() => { if (animPaused || animRate !== 1) holdAnimations(); postAnimations(); }, 400);
  let scrollTimer = 0;
  addEventListener('scroll', () => {
    if (sweep) sweepTo(sweep.last);
    clearTimeout(scrollTimer);
    scrollTimer = window.setTimeout(() => post({ type: 'omni:scroll', x: scrollX, y: scrollY }), 120);
  }, { passive: true });
  // Files dragged over the document belong to the editor (open), not to the page.
  addEventListener('dragenter', (e) => {
    if (e.dataTransfer?.types.includes('Files')) post({ type: 'omni:drag', kinds: [...e.dataTransfer.items].map((i) => i.type) });
  }, true);
  requestAnimationFrame(trackRects);
  // Shown at another width, the page may fall under another breakpoint: the design panel follows.
  let resizeTimer = 0;
  addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => { const id = idOf(selected); if (id) postStyles(id); }, 120);
  });
  // Ready only once the page's scripts have run and their output is known: the host restores
  // a selection by selector right away, and script-drawn elements must already count as such.
  const ready = () => { detectDynamic(); isReady = true; post({ type: 'omni:ready', version: SDK_VERSION }); postBreakpoints(); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ready, { once: true });
  else ready();
}

installSdk();
