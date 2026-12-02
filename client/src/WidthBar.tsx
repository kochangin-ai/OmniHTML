import { useState } from 'react';
import { boundAt, boundLabel, type Breakpoints } from '@omnihtml/shared';
import { clampWidth, WIDTHS, type PageView } from './pageView.ts';

/**
 * How wide a screen the page is shown on. null fills the space here. The page's own breakpoints,
 * read from its @media rules, get a button each, the way DevTools shows them above the page.
 */
export function WidthBar({ width, view, bp, onChange }: { width: number | null; view: PageView; bp: Breakpoints | null; onChange(width: number | null): void }) {
  /** What is being typed; otherwise the field shows the width in use. */
  const [text, setText] = useState<string | null>(null);
  const commit = () => {
    const v = Number(text);
    if (text?.trim() && Number.isFinite(v)) onChange(clampWidth(v));
    setText(null);
  };
  const bound = bp ? boundAt(bp, Math.round(view.w)) : null;
  const sign = bp?.dir === 'max' ? '≤' : '≥';
  return (
    <div className="width-bar" role="group" aria-label="Screen width">
      {width !== null && (
        <span className="width-note" title={bound === null ? 'This only changes how the page is shown. Edits go to the page itself, not to one width.' : `The page has its own layout for these screens. Edits made here go into a rule for them, and ${bp?.dir === 'max' ? 'wider' : 'narrower'} screens keep theirs.`}>
          Edits apply at {boundLabel(bp, bound)}
        </span>
      )}
      <span className="segmented">
        <button type="button" aria-pressed={width === null} title="Fill the space here" onClick={() => onChange(null)}>Fit</button>
        {WIDTHS.map((w) => (
          <button key={w.name} type="button" aria-pressed={width === w.width} title={`${w.width}px wide`} onClick={() => onChange(w.width)}>{w.name}</button>
        ))}
      </span>
      {bp && (
        <span className="segmented page-breakpoints" role="group" aria-label="The page's breakpoints">
          {bp.at.map((n) => (
            <button key={n} type="button" aria-pressed={bound === n} title={`The page's own layout for screens ${boundLabel(bp, n)}`} onClick={() => onChange(n)}>{sign}{n}</button>
          ))}
        </span>
      )}
      <input
        className="width-field" inputMode="numeric" aria-label="Width in pixels" title="Type a width and press Enter"
        value={text ?? Math.round(view.w)} onChange={(e) => setText(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') commit(); else if (e.key === 'Escape') setText(null); }}
      />
      <span className="muted">px</span>
      {view.scale < 1 && <span className="muted width-scale" title="Shrunk to fit here. The page is still laid out at this width.">{Math.round(view.scale * 100)}%</span>}
    </div>
  );
}
