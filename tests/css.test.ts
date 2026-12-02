import { describe, expect, it } from 'vitest';
import { cssRuleInSource, cssRuleLabel, cssRuleSpans, findCssRule, normSelector } from '@omnihtml/shared';

const CSS = `
/* a { not: this } */
* { box-sizing: border-box }
.card, .tile { padding: 8px; content: "}" }
@media (max-width: 700px) {
  .card { padding: 4px }
  @supports (display: grid) { .card { display: grid } }
}
@keyframes float { 50% { transform: translateY(-8px) } }
@font-face { font-family: X; src: url(x.woff) }
@import url("x.css");
.card:hover { box-shadow: 0 0 4px }
a[href^='http'] > span:before { content: '>' }
@keyframes float { to { opacity: 0 } }
`;

const text = (r: { start: number; end: number } | null) => (r ? CSS.slice(r.start, r.end) : null);

describe('CSS rules in a sheet', () => {
  it('lists style rules and keyframes in order, inside @media and @supports, past comments and strings', () => {
    expect(cssRuleSpans(CSS).map((s) => `${s.kind} ${s.text}`)).toEqual([
      'style *', 'style .card, .tile', 'style .card', 'style .card', 'keyframes float', 'style .card:hover',
      "style a[href^='http'] > span:before", 'keyframes float',
    ]);
  });

  it('finds a rule as the browser writes its selector, by how many with that selector come before', () => {
    expect(text(findCssRule(CSS, { kind: 'style', text: '.card, .tile', nth: 0 }))).toBe('.card, .tile { padding: 8px; content: "}" }');
    expect(text(findCssRule(CSS, { kind: 'style', text: '.card', nth: 0 }))).toBe('.card { padding: 4px }');
    expect(text(findCssRule(CSS, { kind: 'style', text: '.card', nth: 1 }))).toBe('.card { display: grid }');
    expect(text(findCssRule(CSS, { kind: 'style', text: 'a[href^="http"] > span::before', nth: 0 }))).toBe("a[href^='http'] > span:before { content: '>' }");
    expect(findCssRule(CSS, { kind: 'style', text: '.nothing', nth: 0 })).toBeNull();
  });

  it('finds the @keyframes that plays: the last of its name', () => {
    expect(text(findCssRule(CSS, { kind: 'keyframes', text: 'float', nth: 0 }))).toBe('@keyframes float { to { opacity: 0 } }');
  });

  it('reads the same selector however it is spaced, quoted or cased', () => {
    expect(normSelector('A  >  .b,.c:BEFORE')).toBe(normSelector('a > .b, .c::before'));
    expect(normSelector("[x='1']")).toBe(normSelector('[x="1"]'));
    expect(normSelector('li:nth-child( 2n+1 )')).toBe(normSelector('li:nth-child(2n+1)'));
  });

  it('is found in the document from where its <style> element is', () => {
    const source = `<html><head><style id="s">\n.a { color: red }\n</style></head><body class="a"></body></html>`;
    const start = source.indexOf('<style'), end = source.indexOf('</style>') + 8;
    const at = cssRuleInSource(source, { start, end }, { kind: 'style', text: '.a', nth: 0 })!;
    expect(source.slice(at.start, at.end)).toBe('.a { color: red }');
  });

  it('reads in a list with its @media', () => {
    expect(cssRuleLabel({ sheet: 'h1', kind: 'style', text: '.card', nth: 0, media: ['(max-width: 700px)'], state: null })).toBe('@media (max-width: 700px) · .card');
    expect(cssRuleLabel({ sheet: 'h1', kind: 'keyframes', text: 'float', nth: 0, media: [], state: null })).toBe('@keyframes float');
  });
});
