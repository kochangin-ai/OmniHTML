import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { cssRuleInSource, type CssRuleRef, type ElementId, type TextSpot } from '@omnihtml/shared';
import { api } from './api.ts';
import { Chevron } from './Chevron.tsx';
import { ruleKey } from './CodeTarget.tsx';

/** Height of one line of code, in pixels (matches the CSS). */
const LINE = 18;
/** Longer lines (embedded pictures) are cut short on screen; the file keeps all of it. */
const MAX_COLS = 1000;

interface Code {
  source: string;
  /** Offset where each line starts. */
  lines: number[];
  ranges: Map<ElementId, [number, number]>;
  list: [ElementId, number, number][];
  widest: number;
}

function indexCode(c: { source: string; ranges: [string, number, number][] }): Code {
  const lines = [0];
  for (let i = c.source.indexOf('\n'); i >= 0; i = c.source.indexOf('\n', i + 1)) lines.push(i + 1);
  let widest = 0;
  for (let i = 0; i < lines.length; i++) widest = Math.max(widest, Math.min(MAX_COLS, (lines[i + 1] ?? c.source.length + 1) - 1 - lines[i]!));
  return { source: c.source, lines, ranges: new Map(c.ranges.map(([id, s, e]) => [id, [s, e]])), list: c.ranges, widest };
}

/** Line holding an offset. */
function lineOf(code: Code, offset: number): number {
  let lo = 0, hi = code.lines.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (code.lines[mid]! <= offset) lo = mid; else hi = mid - 1;
  }
  return lo;
}

/** Rough HTML colors for one line: tags, attribute names, quoted values, comments. */
const TOKENS = /(<!--.*?(?:-->|$))|(<\/?[A-Za-z][\w:-]*|\/?>)|("[^"]*"|'[^']*')|([\w:-]+(?==))/g;
function tokens(text: string): [number, number, string][] {
  const out: [number, number, string][] = [];
  for (const m of text.matchAll(TOKENS)) out.push([m.index, m.index + m[0].length, m[1] ? 'c-com' : m[2] ? 'c-tag' : m[3] ? 'c-str' : 'c-attr']);
  return out;
}

interface Props {
  docId: string;
  /** Changes whenever the source may have changed. */
  rev: unknown;
  open: boolean;
  onToggle(): void;
  /** The element to show; a script-drawn part shows its nearest element in the source. */
  focusId: ElementId | null;
  /** The character a click in the page landed on: the code goes right to it. */
  spot: { id: ElementId; at: TextSpot } | null;
  multi: ElementId[];
  hoverId: ElementId | null;
  onSelect(id: ElementId): void;
  /** The CSS rules to show, when CSS is. */
  rules: CssRuleRef[] | null;
  /** CSS is shown, and the page is still asked for the rules: where the code goes waits for them. */
  rulesPending: boolean;
  /** The element's own code is shown too. */
  html: boolean;
  /** HTML, CSS or both, shown in the header. */
  picker: ReactNode;
}

/**
 * The document's source next to the page: the selected element's code and the CSS rules it is drawn
 * with are marked, the part last looked at (the style sheet or the rest) scrolled to; a click in
 * the code selects the element written there.
 */
export function CodeView({ docId, rev, open, onToggle, focusId, spot, multi, hoverId, onSelect, rules, rulesPending, html, picker }: Props) {
  const [code, setCode] = useState<Code | null>(null);
  const [view, setView] = useState({ top: 0, height: 400 });
  const [copied, setCopied] = useState(false);
  // null while looking it up, 'none' when the click was not on text the source holds.
  const [exact, setExact] = useState<{ id: ElementId; start: number; end: number; at: number } | 'none' | null>(null);
  const body = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    // Typing and slider drags change the source many times a second: fetch once it settles.
    const t = setTimeout(() => { api.code(docId).then((c) => { if (alive) setCode(indexCode(c)); }).catch(() => undefined); }, 120);
    return () => { alive = false; clearTimeout(t); };
  }, [docId, rev, open]);

  // A click on text in the page: find where that very character is written.
  const clicked = !!spot && spot.id === focusId;
  useEffect(() => {
    setExact(null);
    if (!open || !spot || !clicked) return;
    let alive = true;
    api.spot(docId, spot.id, spot.at)
      .then((r) => { if (alive) setExact(r.spot ? { id: spot.id, ...r.spot } : 'none'); })
      .catch(() => { if (alive) setExact('none'); });
    return () => { alive = false; };
  }, [docId, spot, clicked, open, rev]); // eslint-disable-line react-hooks/exhaustive-deps
  const ruleSpans = useMemo(() => (rules ?? []).flatMap((r) => {
    const sheet = code?.ranges.get(r.sheet);
    const at = sheet && code ? cssRuleInSource(code.source, { start: sheet[0], end: sheet[1] }, r) : null;
    return at ? [[at.start, at.end] as [number, number]] : [];
  }), [code, rules]);
  const own = focusId ? code?.ranges.get(focusId) : undefined;

  // With both shown, the code goes to the part it was looked at in last: a style sheet's rules, or
  // the element. Decided as the selection (or what is shown of it) changes, not as it scrolls.
  const pickKey = `${focusId}|${html}|${(rules ?? []).map(ruleKey).join(',')}`;
  const [cssSide, setCssSide] = useState(false);
  useLayoutEffect(() => {
    if (!code || !rules?.length || !html) return;
    const mid = code.lines[Math.min(code.lines.length - 1, Math.floor((view.top + view.height / 2) / LINE))]!;
    setCssSide(rules.some((r) => { const s = code.ranges.get(r.sheet); return !!s && s[0] <= mid && mid < s[1]; }));
  }, [pickKey, code !== null]); // eslint-disable-line react-hooks/exhaustive-deps
  const toRule = ruleSpans.length > 0 && (!html || !own || cssSide);
  const waiting = !toRule && clicked && exact !== 'none';

  const focus = toRule ? ruleSpans[0] : own;
  const [first, last] = focus && code ? [lineOf(code, focus[0]), lineOf(code, Math.max(focus[0], focus[1] - 1))] : [-1, -1];
  const here = !toRule && exact && exact !== 'none' && exact.id === focusId && code ? exact : null;

  /** Scroll so that the offset shows: vertically when its line is out of view, sideways when its column is. */
  const reveal = (offset: number, line: number, top: number, bottom: number) => {
    const el = body.current!;
    if (top < el.scrollTop || bottom > el.scrollTop + el.clientHeight) el.scrollTop = Math.max(0, top - Math.min(el.clientHeight * 0.25, 80));
    const x = (offset - code!.lines[line]!) * 7.2;
    if (x < el.scrollLeft || x > el.scrollLeft + el.clientWidth - 120) el.scrollLeft = Math.max(0, x - 40);
    setView({ top: el.scrollTop, height: el.clientHeight });
  };

  // Bring the selected element's code into view when the selection moves to it; a clicked character
  // is shown instead once it is found.
  useLayoutEffect(() => {
    if (!body.current || !code || !focus || waiting || rulesPending) return;
    reveal(focus[0], first, first * LINE, (last + 1) * LINE);
  }, [pickKey, toRule, code !== null, open, waiting, rulesPending]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    if (!body.current || !code || !here) return;
    const line = lineOf(code, here.at);
    reveal(here.at, line, line * LINE, (line + 1) * LINE);
    // Wide characters (Korean) make columns a poor guide sideways: measure the mark once it is drawn,
    // and leave some of the line before it in view.
    const frame = requestAnimationFrame(() => {
      const el = body.current, mark = el?.querySelector<HTMLElement>('.code-line .at');
      if (!el || !mark) return;
      const x = mark.offsetLeft;
      if (x < el.scrollLeft + 80 || x > el.scrollLeft + el.clientWidth - 40) el.scrollLeft = Math.max(0, x - el.clientWidth / 3);
    });
    return () => cancelAnimationFrame(frame);
  }, [here?.at, code !== null]); // eslint-disable-line react-hooks/exhaustive-deps

  const marks = useMemo(() => {
    const out: { range: [number, number]; cls: string }[] = [];
    if (!code) return out;
    const add = (id: ElementId | null, cls: string) => { const r = id ? code.ranges.get(id) : undefined; if (r && r[1] > r[0]) out.push({ range: r, cls }); };
    if (hoverId !== focusId) add(hoverId, 'hov');
    for (const id of multi) add(id, 'also');
    add(focusId, html || !ruleSpans.length ? 'sel' : 'also');
    for (const range of ruleSpans) out.push({ range, cls: 'sel' });
    if (here) {
      out.push({ range: [here.start, here.end], cls: 'sel spot' });
      if (here.at < here.end) out.push({ range: [here.at, here.at + 1], cls: 'sel spot at' });
    }
    return out;
  }, [code, focusId, multi, hoverId, here, ruleSpans, html]);

  const select = (e: React.MouseEvent) => {
    if (!code) return;
    const row = (e.target as Element).closest<HTMLElement>('[data-l]');
    if (!row) return;
    let offset = code.lines[Number(row.dataset.l)]!;
    const caret = document.caretRangeFromPoint?.(e.clientX, e.clientY);
    const piece = caret?.startContainer.parentElement?.closest<HTMLElement>('[data-c]');
    if (caret && piece && row.contains(piece)) offset += Number(piece.dataset.c) + caret.startOffset;
    // The innermost element written around that spot.
    let best: [ElementId, number, number] | null = null;
    for (const r of code.list) if (r[1] <= offset && offset < r[2] && (!best || r[2] - r[1] <= best[2] - best[1])) best = r;
    if (best) onSelect(best[0]);
  };

  const copy = () => {
    if (!code || !focus) return;
    void navigator.clipboard.writeText(code.source.slice(focus[0], focus[1])).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); });
  };

  const rows: ReactNode[] = [];
  if (code && open) {
    const from = Math.max(0, Math.floor(view.top / LINE) - 20);
    const to = Math.min(code.lines.length, Math.ceil((view.top + view.height) / LINE) + 20);
    for (let l = from; l < to; l++) rows.push(<Line key={l} code={code} l={l} marks={marks} inside={l >= first && l <= last} />);
  }

  return (
    <section className={open ? 'code open' : 'code'} aria-label="Code">
      <header className="fold-head">
        <button type="button" className="fold-toggle code-toggle" aria-expanded={open} onClick={onToggle}><Chevron open={open} /> Code</button>
        {open && focusId && picker}
        {open && focus && (
          <>
            <span className="code-where">
              {first === last ? `line ${first + 1}` : `lines ${first + 1}–${last + 1}`}
              {here && code && ` · clicked at ${lineOf(code, here.at) + 1}`}
            </span>
            <button type="button" className="code-copy" onClick={copy} title={toRule ? 'Copy this rule' : "Copy this element's code"}>{copied ? 'Copied' : 'Copy'}</button>
          </>
        )}
      </header>
      {open && (
        <div className="code-body" ref={body} onScroll={(e) => setView({ top: e.currentTarget.scrollTop, height: e.currentTarget.clientHeight })} onClick={select}>
          {!code ? <p className="note">Loading the code…</p> : (
            <div className="code-lines" style={{ height: code.lines.length * LINE, minWidth: `calc(${code.widest + 2}ch + 56px)` }}>{rows}</div>
          )}
        </div>
      )}
    </section>
  );
}

/** One line: numbered, colored, and marked where it belongs to the selected (or hovered) elements. */
function Line({ code, l, marks, inside }: { code: Code; l: number; marks: { range: [number, number]; cls: string }[]; inside: boolean }) {
  const start = code.lines[l]!;
  const end = (code.lines[l + 1] ?? code.source.length + 1) - 1;
  let text = code.source.slice(start, end).replace(/\r$/, '');
  const cut = text.length > MAX_COLS ? text.length - MAX_COLS : 0;
  if (cut) text = text.slice(0, MAX_COLS);
  // Every place a color or a mark begins or ends splits the line into pieces.
  const toks = tokens(text);
  const local = marks.flatMap((m) => {
    const s = Math.max(m.range[0], start) - start, e = Math.min(m.range[1], end) - start;
    return e > s ? [{ s, e: Math.min(e, text.length), cls: m.cls }] : [];
  });
  const cuts = new Set([0, text.length, ...toks.flatMap(([s, e]) => [s, e]), ...local.flatMap((m) => [m.s, m.e])]);
  const points = [...cuts].filter((c) => c >= 0 && c <= text.length).sort((a, b) => a - b);
  const pieces: ReactNode[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const s = points[i]!, e = points[i + 1]!;
    if (e <= s) continue;
    const tok = toks.find(([ts, te]) => ts <= s && e <= te)?.[2];
    // The last mark wins: the selection over a multi-selection over the hovered element.
    const mark = local.filter((m) => m.s <= s && e <= m.e).at(-1)?.cls;
    pieces.push(<span key={s} data-c={s} className={[tok, mark].filter(Boolean).join(' ') || undefined}>{text.slice(s, e)}</span>);
  }
  return (
    <div className={inside ? 'code-line in' : 'code-line'} data-l={l} style={{ top: l * LINE }}>
      <span className="ln">{l + 1}</span>
      {pieces}
      {cut > 0 && <span className="code-cut"> … {cut.toLocaleString()} more characters</span>}
    </div>
  );
}
