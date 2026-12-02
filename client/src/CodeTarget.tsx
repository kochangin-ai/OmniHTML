import type { CssRuleRef } from '@omnihtml/shared';

/** What the code shows of the selection: its HTML, the CSS rules it is drawn with, or both. */
export interface CodeParts { html: boolean; css: boolean }

/** A rule told apart from the others, across the page's answers. */
export const ruleKey = (r: CssRuleRef) => `${r.sheet}|${r.kind}|${r.text}|${r.nth}`;

const PARTS = ['html', 'css', 'both'] as const;
export const partsOf = (stored: string): CodeParts => ({ html: stored !== 'css', css: stored !== 'html' });
export const partsKey = (p: CodeParts) => PARTS[(p.css ? 1 : 0) + (p.html && p.css ? 1 : 0)]!;

interface Props {
  parts: CodeParts;
  onParts(p: CodeParts): void;
  /** The rules that draw the selection; null while the page is asked. */
  rules: CssRuleRef[] | null;
  /** Nothing is selected: shown, so a bar does not shift, but not to be pressed. */
  disabled?: boolean;
}

/** HTML, CSS, or both. One of them is always on: turning off the last one turns on the other. */
export function CodeTargetPicker({ parts, onParts, rules, disabled }: Props) {
  const flip = (k: keyof CodeParts) => {
    const next = { ...parts, [k]: !parts[k] };
    onParts(next.html || next.css ? next : { html: k !== 'html', css: k !== 'css' });
  };
  return (
    <div className="code-target">
      <div className="code-kind" role="group" aria-label="Code to show" title={disabled ? 'Pick an element to show its code' : undefined}>
        <button type="button" aria-pressed={parts.html} disabled={disabled} title="The element's HTML" onClick={() => flip('html')}>HTML</button>
        <button type="button" aria-pressed={parts.css} disabled={disabled} title="Every CSS rule it is drawn with" onClick={() => flip('css')}>CSS</button>
      </div>
      {parts.css && rules?.length === 0 && <span className="code-none" title="Its look comes from its style attribute or from the browser">No CSS rule</span>}
    </div>
  );
}
