import { describe, expect, it } from 'vitest';
import {
  boundAt, boundOfMedia, breakpointsOf, clampEnds, fluidSize, keepScaling, parseInline, parseWidthMedia, planStyles, scaleLengths, scopeFor,
  type ResponsiveInfo,
} from '@omnihtml/shared';
import { EditSession } from '@omnihtml/server';

const info = (over: Partial<ResponsiveInfo> = {}): ResponsiveInfo => ({
  bp: { dir: 'max', at: [820, 640] }, at: 1200, bound: null, doc: {}, own: {}, anchor: { cls: null, repeat: 1 }, fluid: {}, ...over,
});
const fresh = () => 'omni-1';

describe('width media', () => {
  it('reads the widths a media query covers, in either syntax', () => {
    expect(parseWidthMedia('(max-width: 640px)')).toEqual([{ max: 640, maxOpen: false }]);
    expect(parseWidthMedia('screen and (min-width: 48em)')).toEqual([{ min: 768, minOpen: false }]);
    expect(parseWidthMedia('(400px < width <= 640px)')).toEqual([{ min: 400, minOpen: true, max: 640, maxOpen: false }]);
    expect(parseWidthMedia('(max-width: 600px), (min-width: 900px)')).toHaveLength(2);
  });

  it('leaves out media that ask for more than the width', () => {
    expect(parseWidthMedia('print')).toBeNull();
    expect(parseWidthMedia('(prefers-color-scheme: dark)')).toBeNull();
    expect(parseWidthMedia('(max-width: 640px) and (orientation: landscape)')).toBeNull();
  });

  it('finds the breakpoints in the direction most rules go', () => {
    const desktopFirst = breakpointsOf([{ max: 820 }, { max: 640 }, { min: 641, max: 820 }]);
    expect(desktopFirst).toEqual({ dir: 'max', at: [820, 640] });
    expect(boundAt(desktopFirst!, 1440)).toBeNull();
    expect(boundAt(desktopFirst!, 700)).toBe(820);
    expect(boundAt(desktopFirst!, 390)).toBe(640);
    const mobileFirst = breakpointsOf([{ min: 768 }, { min: 1024 }]);
    expect(mobileFirst).toEqual({ dir: 'min', at: [768, 1024] });
    expect(boundAt(mobileFirst!, 900)).toBe(768);
    expect(boundOfMedia(mobileFirst!, '(768px <= width < 1024px)')).toBe(768);
    expect(breakpointsOf([])).toBeNull();
  });

  it('scopes an edit to its widths, less those the page sets further out', () => {
    const bp = { dir: 'max' as const, at: [820, 640] };
    expect(scopeFor(bp, null, [])).toBeNull();
    expect(scopeFor(bp, null, [{ max: 820 }])).toBe('(width > 820px)');
    expect(scopeFor(bp, 820, [{ max: 640 }])).toBe('(640px < width <= 820px)');
    // A rule for wider screens than this one is outranked, not cut out.
    expect(scopeFor(bp, 640, [{ max: 820 }])).toBe('(max-width: 640px)');
    expect(scopeFor({ dir: 'min', at: [768] }, null, [{ min: 768 }])).toBe('(width < 768px)');
  });
});

describe('where an edit goes', () => {
  it('stays in the style attribute when nothing varies by width', () => {
    const plan = planStyles({ padding: '12px' }, info(), {}, fresh);
    expect(plan).toEqual({ inline: { padding: '12px' }, rules: [], addClass: null, selector: null });
  });

  it('leaves the page its own value for narrower screens', () => {
    const plan = planStyles({ 'grid-template-columns': 'repeat(3, 1fr)' }, info({ doc: { 'grid-template-columns': [{ max: 820 }] } }), {}, fresh);
    expect(plan.addClass).toBe('omni-1');
    expect(plan.selector).toBe('.omni-1');
    expect(plan.rules).toEqual([{ media: '(width > 820px)', prop: 'grid-template-columns', value: 'repeat(3, 1fr)' }]);
  });

  it('keeps an edit made at a breakpoint to that breakpoint, and the inline value at the base', () => {
    const plan = planStyles({ padding: '8px' }, info({ at: 390, bound: 640, anchor: { cls: 'omni-4', repeat: 2 } }), { padding: '24px' }, fresh);
    expect(plan.addClass).toBeNull();
    expect(plan.selector).toBe('.omni-4.omni-4');
    expect(plan.inline).toEqual({ padding: null });
    expect(plan.rules).toEqual([
      { media: '(max-width: 640px)', prop: 'padding', value: '8px' },
      { media: null, prop: 'padding', value: '24px' },
    ]);
  });

  it('goes back inline when no width varies, taking the old rule away', () => {
    const plan = planStyles({ color: 'red' }, info({ anchor: { cls: 'omni-2', repeat: 1 }, own: { color: [{ media: null, bound: null }] } }), {}, fresh);
    expect(plan.inline).toEqual({ color: 'red' });
    expect(plan.rules).toEqual([{ media: null, prop: 'color', value: null }]);
  });

  it('filling the space here, changes what is shown and leaves the page only the screens not shown', () => {
    const doc = { padding: [{ max: 820 }, { max: 640 }] };
    // Shown 776px wide: the page's 820px value is what is shown, and gives way; its phone value stays.
    expect(planStyles({ padding: '20px' }, info({ at: 776, bound: 820, fit: true, doc }), {}, fresh).rules).toEqual([{ media: '(width > 640px)', prop: 'padding', value: '20px' }]);
    // Nothing of the page's own for other screens: inline, as always.
    expect(planStyles({ color: 'red' }, info({ at: 776, bound: 820, fit: true }), {}, fresh).inline).toEqual({ color: 'red' });
    // A rule of the editor's in effect here is the one that changes.
    const own = { padding: [{ media: '(max-width: 820px)', bound: 820 }] };
    expect(planStyles({ padding: '20px' }, info({ at: 776, bound: 820, fit: true, own, anchor: { cls: 'omni-1', repeat: 1 } }), {}, fresh).rules).toEqual([{ media: '(max-width: 820px)', prop: 'padding', value: '20px' }]);
  });

  it('keeps what a script draws in rules: for every width, or for one', () => {
    const drawn = { cls: null, repeat: 1, selector: '#chart > div:nth-of-type(2)' };
    expect(planStyles({ color: 'red' }, info({ anchor: drawn }), {}, fresh)).toEqual({ inline: {}, rules: [{ media: null, prop: 'color', value: 'red' }], addClass: null, selector: '#chart > div:nth-of-type(2)' });
    expect(planStyles({ color: 'red' }, info({ anchor: drawn, at: 390, bound: 640 }), {}, fresh).rules).toEqual([{ media: '(max-width: 640px)', prop: 'color', value: 'red' }]);
    expect(planStyles({ padding: '9px' }, info({ anchor: drawn, doc: { padding: [{ max: 640 }] } }), {}, fresh).rules).toEqual([{ media: '(width > 640px)', prop: 'padding', value: '9px' }]);
  });

  it('stays inline where the page styles the element by id', () => {
    const plan = planStyles({ padding: '8px' }, info({ bound: 640, anchor: null }), {}, fresh);
    expect(plan.inline).toEqual({ padding: '8px' });
  });

  it('reads a style attribute, semicolons in values included', () => {
    expect(parseInline('color: red; background: url("a;b.png"); --x: 1')).toEqual({ color: 'red', background: 'url("a;b.png")', '--x': '1' });
  });
});

describe('sizes that scale with the screen', () => {
  it('scales a formula so it comes to the new size here', () => {
    expect(scaleLengths('clamp(2rem, 5vw, 4rem)', 1.25)).toBe('clamp(2.5rem, 6.25vw, 5rem)');
    expect(keepScaling('60px', { text: 'clamp(2rem, 5vw, 4rem)', px: 48 })).toBe('clamp(2.5rem, 6.25vw, 5rem)');
    expect(keepScaling('60px', undefined)).toBe('60px');
    expect(planStyles({ 'font-size': '60px' }, info({ fluid: { 'font-size': { text: 'clamp(2rem, 5vw, 4rem)', px: 48 } } }), {}, fresh).inline).toEqual({ 'font-size': 'clamp(2.5rem, 6.25vw, 5rem)' });
    expect(planStyles({ 'font-size': '60px' }, info({ fluid: { 'font-size': { text: 'clamp(2rem, 5vw, 4rem)', px: 48 } } }), {}, fresh, true).inline).toEqual({ 'font-size': '60px' });
  });

  it('writes a size between two widths as Utopia does, and reads its ends back', () => {
    const v = fluidSize(24, 40, 390, 1440);
    expect(v).toBe('clamp(1.5rem, 1.1286rem + 1.5238vw, 2.5rem)');
    expect(clampEnds(v)).toEqual([24, 40]);
    expect(clampEnds('2rem')).toBeNull();
  });
});

describe('rules for one width', () => {
  const PAGE = '<!doctype html><html><head><title>t</title></head><body><p class="lead">x</p></body></html>';

  it('keeps the base rules first and each breakpoint after, one per line, and undoes to the byte', () => {
    const s = new EditSession(PAGE);
    const p = s.idAt(s.elements.findIndex((e) => e.tagName === 'p'));
    s.apply({ kind: 'batch', id: p, ops: [
      { kind: 'set_attr', id: p, name: 'class', value: 'lead omni-1' },
      { kind: 'set_rule', id: p, selector: '.omni-1', media: '(max-width: 640px)', prop: 'padding', value: '8px' },
      { kind: 'set_rule', id: p, selector: '.omni-1', media: '(640px < width <= 820px)', prop: 'padding', value: '16px' },
      { kind: 'set_rule', id: p, selector: '.omni-1', media: null, prop: 'padding', value: '24px' },
      { kind: 'set_rule', id: p, selector: '.omni-1', media: '(max-width: 640px)', prop: 'color', value: 'red' },
    ] });
    expect(s.source).toContain([
      '<style data-omni-overrides>',
      '.omni-1 { padding: 24px }',
      '@media (640px < width <= 820px) { .omni-1 { padding: 16px } }',
      '@media (max-width: 640px) { .omni-1 { padding: 8px; color: red } }',
      '</style>',
    ].join('\n'));
    expect(s.source).toContain('<p class="lead omni-1">');
    // Spacing in the media does not make another rule.
    s.apply({ kind: 'set_rule', id: p, selector: '.omni-1', media: '(max-width:640px)', prop: 'padding', value: null });
    expect(s.source).toContain('@media (max-width: 640px) { .omni-1 { color: red } }');
    while (s.undo());
    expect(s.source).toBe(PAGE);
  });

  it('changes only the sheet: the element, maybe one a script owns, keeps its attributes', () => {
    const s = new EditSession(PAGE);
    const p = s.idAt(s.elements.findIndex((e) => e.tagName === 'p'));
    const change = s.apply({ kind: 'set_rule', id: p, selector: '.lead', media: '(max-width: 640px)', prop: 'color', value: 'red' })!;
    expect(change.kind).toBe('insert');
  });
});
