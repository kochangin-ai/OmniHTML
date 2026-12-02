import { describe, expect, it } from 'vitest';
import { cssListWith, effectState, splitCssList, type SampleSpec } from '@omnihtml/shared';
import { EditError, EditSession, elementInfos } from '@omnihtml/server';
import { patchFor } from '../server/src/patches.ts';

const idOf = (s: EditSession, tag: string, nth = 0) => s.idAt(s.elements.map((e, i) => [e, i] as const).filter(([e]) => e.tagName === tag)[nth]![1]);
const count = (s: EditSession, tag: string) => s.elements.filter((e) => e.tagName === tag).length;
const table = (rows: number, columns: number, more: Partial<Extract<SampleSpec, { sample: 'table' }>> = {}): SampleSpec => ({ sample: 'table', rows, columns, header: true, className: null, ...more });
const chart = (more: Partial<Extract<SampleSpec, { title: string }>> = {}): SampleSpec => ({ sample: 'bar', count: 5, series: 1, title: 'Sales', color: '#2563EB', ...more });
const bar = chart;
const dataOf = (s: EditSession, nth = 0) => {
  const block = elementInfos(s).filter((e) => e.can.data)[nth]!;
  return JSON.parse(s.source.slice(s.element(block.id).inner.start, s.element(block.id).inner.end));
};

describe('samples', () => {
  it('adds a table of the chosen size, indented like its neighbours, and undoes byte for byte', () => {
    const src = '<main>\n  <p>A</p>\n</main>';
    const s = new EditSession(src);
    const c = s.apply({ kind: 'insert_sample', id: idOf(s, 'p'), position: 'after', spec: table(2, 3) })!;
    expect([count(s, 'tr'), count(s, 'th'), count(s, 'td')]).toEqual([3, 3, 6]);
    expect(s.source).toContain('<p>A</p>\n  <table style="width: 100%; border-collapse: collapse; margin: 16px 0">\n    <thead>\n      <tr><th');
    expect(s.source).toContain('</tbody>\n  </table>\n</main>');
    expect(s.element(c.id).tagName).toBe('table');
    expect(patchFor(s, c).kind).toBe('insert');
    s.undo();
    expect(s.source).toBe(src);
  });

  it('takes the class of the page\'s other tables instead of its own look, and can leave out the header', () => {
    const s = new EditSession('<p>A</p>');
    s.apply({ kind: 'insert_sample', id: idOf(s, 'p'), position: 'after', spec: table(1, 2, { className: 'grid "x"', header: false }) });
    expect(s.source).toBe('<p>A</p><table class="grid &quot;x&quot;">\n  <tbody>\n    <tr><td></td><td></td></tr>\n  </tbody>\n</table>');
  });

  it('refuses sizes out of range', () => {
    const s = new EditSession('<p>A</p>');
    const p = idOf(s, 'p');
    for (const spec of [table(0, 2), table(51, 2), table(2, 13), table(1.5, 2), bar({ count: 13 }), bar({ color: 'red' }), { sample: 'pie', count: 2, title: '', color: '#000' } as unknown as SampleSpec]) {
      expect(() => s.apply({ kind: 'insert_sample', id: p, position: 'after', spec })).toThrow(EditError);
    }
    expect(s.source).toBe('<p>A</p>');
  });

  it('writes a chart as a figure with its data block and drawing script, and the view re-renders it', () => {
    const s = new EditSession('<body>\n  <h1>Report</h1>\n</body>');
    const c = s.apply({ kind: 'insert_sample', id: idOf(s, 'body'), position: 'append', spec: bar({ title: 'Sales <2026> & more' }) })!;
    const figure = s.element(c.id);
    expect(figure.tagName).toBe('figure');
    expect(s.source).toContain('<h1>Report</h1>\n  <figure class="omni-chart"');
    expect(s.source).toContain('<figcaption style="margin-bottom: 8px; font-weight: 600">Sales &lt;2026&gt; &amp; more</figcaption>');
    const info = elementInfos(s);
    const block = info.find((e) => e.can.data)!;
    expect(block.tag).toBe('script');
    const json = JSON.parse(s.source.slice(s.element(block.id).inner.start, s.element(block.id).inner.end));
    expect(json).toMatchObject({ type: 'bar', unit: '', rows: [{ label: 'Item 1', value: 12 }, {}, {}, {}, {}] });
    expect(json.colors[0]).toBe('#2563EB');
    expect(count(s, 'script')).toBe(2);
    // Scripts only run on load: inserting one needs a fresh render, and so does undoing its removal.
    expect(patchFor(s, c).kind).toBe('reload');
    const removed = s.apply({ kind: 'remove', id: c.id })!;
    expect(patchFor(s, removed).kind).toBe('remove');
    expect(patchFor(s, s.undo()!).kind).toBe('reload');
  });

  it('keeps the data block\'s layout when its numbers are edited', () => {
    const s = new EditSession('<div>\n    <p>A</p>\n</div>');
    s.apply({ kind: 'insert_sample', id: idOf(s, 'p'), position: 'after', spec: { sample: 'progress', count: 1, series: 1, title: '', color: '#16A34A' } });
    expect(count(s, 'figcaption')).toBe(0);
    const block = elementInfos(s).find((e) => e.can.data)!;
    s.apply({ kind: 'replace_data', id: block.id, json: JSON.stringify({ type: 'progress', unit: '%', max: 100, colors: ['#16A34A'], rows: [{ label: 'Done', value: 95 }] }) });
    expect(s.source).toContain('<p>A</p>\n    <figure class="omni-chart" style="margin: 24px 0">\n      <div class="omni-chart-plot"></div>');
    expect(s.source).toContain('      <script type="application/json">\n      {\n        "type": "progress",');
    expect(s.source).toContain('"label": "Done",\n            "value": 95\n');
  });

  it('makes line labels months and donut labels parts', () => {
    const s = new EditSession('<p>A</p>');
    s.apply({ kind: 'insert_sample', id: idOf(s, 'p'), position: 'after', spec: chart({ sample: 'line', count: 3 }) });
    s.apply({ kind: 'insert_sample', id: idOf(s, 'p'), position: 'after', spec: chart({ sample: 'donut', count: 2 }) });
    expect(s.source).toMatch(/"label": "Part 2"[\s\S]*"label": "Mar"/);
  });

  it('gives each item one number per series, to compare side by side', () => {
    const s = new EditSession('<p>A</p>');
    s.apply({ kind: 'insert_sample', id: idOf(s, 'p'), position: 'after', spec: chart({ count: 2, series: 2 }) });
    expect(dataOf(s).rows).toEqual([{ label: 'Item 1', 'This year': 12, 'Last year': 10 }, { label: 'Item 2', 'This year': 19, 'Last year': 15 }]);
    for (const spec of [chart({ series: 5 }), chart({ sample: 'donut', series: 2 }), chart({ sample: 'hbar', series: 2 })]) {
      expect(() => s.apply({ kind: 'insert_sample', id: idOf(s, 'p'), position: 'after', spec })).toThrow(EditError);
    }
  });

  it('starts ranking bars longest first', () => {
    const s = new EditSession('<p>A</p>');
    s.apply({ kind: 'insert_sample', id: idOf(s, 'p'), position: 'after', spec: chart({ sample: 'hbar', count: 3, color: '#abc' }) });
    expect(dataOf(s)).toMatchObject({ type: 'hbar', rows: [{ label: 'Item 1', value: 42 }, { value: 35 }, { value: 28 }] });
    expect(dataOf(s).colors[0]).toBe('#AABBCC');
  });

  it('writes number cards, feature cards, a timeline and questions as plain HTML to edit in place', () => {
    const s = new EditSession('<body>\n  <p>A</p>\n</body>');
    const add = (spec: SampleSpec) => s.apply({ kind: 'insert_sample', id: idOf(s, 'p'), position: 'after', spec })!;
    const inline = (text: string) => elementInfos(s).find((e) => e.text === text)?.can.inline;

    const stats = add({ sample: 'stats', count: 4, color: '#2563EB' });
    expect(patchFor(s, stats).kind).toBe('insert');
    expect(s.element(stats.id).children.length).toBe(4);
    expect(s.source).toContain('font-weight: 700; line-height: 1.2; color: #2563EB">$1.2M</div>');
    expect(s.source).toContain('color: #DC2626">▼ 0.3 pt vs last month</div>');
    expect(inline('$1.2M')).toBe(true);

    add({ sample: 'cards', count: 2, color: '#16a34a' });
    expect(count(s, 'h3')).toBe(2);
    expect(s.source).toContain('background: #16A34A1A; font-size: 22px">⚡</div>');

    add({ sample: 'timeline', count: 3, color: '#7C3AED' });
    expect(count(s, 'li')).toBe(3);
    expect(s.source).toContain('<li style="position: relative; padding: 0 0 0px 28px;');
    expect(inline('Phase 3')).toBe(true);

    add({ sample: 'faq', count: 2, color: '#000000' });
    expect(s.source).toMatch(/<details open style="[^"]+">\n {6}<summary[^>]*>How does it work\?<\/summary>[\s\S]*<details style=/);
    expect(inline('What does it cost?')).toBe(true);

    expect(count(s, 'script') + count(s, 'style')).toBe(0);
    expect(s.source).toContain('<body>\n  <p>A</p>\n  <div style="margin: 24px 0; border-top');
  });

  it('writes a callout of the chosen kind as one paragraph to edit in place', () => {
    const s = new EditSession('<p>A</p>');
    s.apply({ kind: 'insert_sample', id: idOf(s, 'p'), position: 'after', spec: { sample: 'callout', tone: 'warning' } });
    expect(s.source).toBe('<p>A</p><div style="margin: 24px 0; padding: 14px 18px; border-left: 4px solid #D97706; border-radius: 8px; background: #D9770614"><strong style="color: #D97706">Warning:</strong> What can go wrong, and how to avoid it.</div>');
    expect(elementInfos(s).find((e) => e.tag === 'div')!.can.inline).toBe(true);
  });

  it('refuses kinds it does not know, even ones every object has', () => {
    const s = new EditSession('<p>A</p>');
    const p = idOf(s, 'p');
    for (const spec of [
      { sample: 'callout', tone: '__proto__' }, { sample: 'constructor', count: 1, series: 1, title: '', color: '#000' },
      { sample: 'stats', count: 7, color: '#000' }, { sample: 'cards', count: 2, color: 'blue' },
    ] as unknown as SampleSpec[]) {
      expect(() => s.apply({ kind: 'insert_sample', id: p, position: 'after', spec })).toThrow(EditError);
    }
    expect(s.source).toBe('<p>A</p>');
  });
});

describe('effects', () => {
  const src = '<html><head>\n<title>t</title>\n</head><body>\n<div class="card">x</div>\n<p>y</p>\n</body></html>';

  it('turns an effect on with its number, adding the effects sheet, and off again, taking it away', () => {
    const s = new EditSession(src);
    const div = idOf(s, 'div');
    const on = s.apply({ kind: 'set_effect', id: div, effect: 'lift', value: 10 })!;
    expect(s.source).toContain('<div class="card omni-fx-lift" style="--omni-fx-lift: 10">');
    expect(s.source).toContain('<title>t</title>\n<style data-omni-effects>\n.omni-fx-lift { transition:');
    expect(s.source).toContain('</style>\n</head>');
    expect(on).toMatchObject({ kind: 'batch', changes: [{ kind: 'attrs', id: div }, { kind: 'insert' }] });
    expect(patchFor(s, on)).toMatchObject({ kind: 'batch', patches: [{ kind: 'attrs' }, { kind: 'insert' }] });
    expect(effectState(elementInfos(s).find((e) => e.id === div)!.attrs).hover).toEqual({ kind: 'lift', amount: 10 });

    const off = s.apply({ kind: 'set_effect', id: div, effect: 'lift', value: null })!;
    expect(off).toMatchObject({ kind: 'batch', changes: [{ kind: 'attrs' }, { kind: 'remove' }] });
    expect(s.source).toBe(src);
    s.undo();
    s.undo();
    expect(s.source).toBe(src);
    s.redo();
    expect(s.source).toContain('omni-fx-lift');
  });

  it('keeps one effect per group, and both groups side by side', () => {
    const s = new EditSession(src);
    const div = idOf(s, 'div');
    s.apply({ kind: 'set_effect', id: div, effect: 'lift', value: 10 });
    s.apply({ kind: 'set_effect', id: div, effect: 'grow', value: 8 });
    s.apply({ kind: 'set_effect', id: div, effect: 'float', value: 12 });
    expect(s.source).toContain('<div class="card omni-fx-grow omni-fx-float" style="--omni-fx-grow: 8; --omni-fx-float: 12">');
    expect(s.source).not.toContain('omni-fx-lift');
    // The sheet holds what is used, in the catalog's order.
    expect(s.source).toMatch(/animation: omni-fx-float[\s\S]*\.omni-fx-grow \{ transition/);
    s.apply({ kind: 'set_effect', id: div, effect: 'grow', value: null });
    s.apply({ kind: 'set_effect', id: div, effect: 'float', value: null });
    expect(s.source).toBe(src);
  });

  it('keeps the sheet while another element still uses the effect', () => {
    const s = new EditSession(src);
    s.apply({ kind: 'set_effect', id: idOf(s, 'div'), effect: 'pulse', value: 1 });
    s.apply({ kind: 'set_effect', id: idOf(s, 'p'), effect: 'pulse', value: 2 });
    const c = s.apply({ kind: 'set_effect', id: idOf(s, 'div'), effect: 'pulse', value: null })!;
    expect(c).toEqual({ kind: 'attrs', id: idOf(s, 'div') });
    expect(s.source).toContain('<p class="omni-fx-pulse" style="--omni-fx-pulse: 2">');
    expect(s.source).toContain('animation: omni-fx-pulse');
  });

  it('keeps numbers in range and on their step', () => {
    const s = new EditSession(src);
    const div = idOf(s, 'div');
    s.apply({ kind: 'set_effect', id: div, effect: 'slide', value: 999 });
    expect(s.source).toContain('--omni-fx-slide: 200"');
    s.apply({ kind: 'set_effect', id: div, effect: 'slide', value: 40.4 });
    expect(s.source).toContain('--omni-fx-slide: 40"');
    expect(() => s.apply({ kind: 'set_effect', id: div, effect: 'slide', value: Number.NaN })).toThrow(EditError);
    expect(() => s.apply({ kind: 'set_effect', id: div, effect: 'twirl' as 'fade', value: 1 })).toThrow(EditError);
  });

  it('refuses elements that are not drawn', () => {
    const s = new EditSession(src);
    for (const tag of ['head', 'title']) expect(() => s.apply({ kind: 'set_effect', id: idOf(s, tag), effect: 'fade', value: 1 })).toThrow(EditError);
  });

  it('reads the effects an element has, with the starting number when none is written', () => {
    expect(effectState({ class: 'a omni-fx-fade omni-fx-grow', style: 'color: red; --omni-fx-grow: 12' })).toEqual({
      motion: { kind: 'fade', amount: null, from: 'bottom', view: false, time: null, delay: null, repeat: null, ease: null, stagger: null },
      hover: { kind: 'grow', amount: 12 },
    });
    expect(effectState({ class: 'omni-fx-pulse', style: '--omni-fx-repeat: infinite; --omni-fx-ease: linear' }).motion).toMatchObject({ kind: 'pulse', amount: 4, repeat: 'forever', ease: 'steady' });
    expect(effectState({})).toEqual({ motion: null, hover: null });
  });

  it('sets where a motion comes in from, when it starts and its timing, writing only what is not its own', () => {
    const s = new EditSession(src);
    const div = idOf(s, 'div');
    const motion = () => effectState(elementInfos(s).find((e) => e.id === div)!.attrs).motion;
    s.apply({ kind: 'set_effect', id: div, effect: 'slide', value: 40 });
    expect(s.source).toContain('<div class="card omni-fx-slide" style="--omni-fx-slide: 40">');
    s.apply({ kind: 'set_effect', id: div, effect: 'slide', value: 40, options: { from: 'left', view: true, delay: 0.5 } });
    expect(s.source).toContain('<div class="card omni-fx-slide omni-fx-from-left omni-fx-on-view" style="--omni-fx-slide: 40; --omni-fx-delay: 0.5">');
    // Its own timing is not written; the rest is kept in range and on its step.
    s.apply({ kind: 'set_effect', id: div, effect: 'slide', value: 40, options: { view: false, time: 0.8, repeat: 1, ease: 'smooth' } });
    expect(s.source).toContain('<div class="card omni-fx-slide omni-fx-from-left" style="--omni-fx-slide: 40; --omni-fx-delay: 0.5">');
    s.apply({ kind: 'set_effect', id: div, effect: 'slide', value: 40, options: { time: 1.26, repeat: 'forever', ease: 'bouncy', delay: 60 } });
    expect(s.source).toContain('style="--omni-fx-slide: 40; --omni-fx-delay: 10; --omni-fx-time: 1.3; --omni-fx-repeat: infinite; --omni-fx-ease: cubic-bezier(0.34, 1.56, 0.64, 1)"');
    expect(motion()).toEqual({ kind: 'slide', amount: 40, from: 'left', view: false, time: 1.3, delay: 10, repeat: 'forever', ease: 'bouncy', stagger: null });
    // Null puts back the effect's own.
    s.apply({ kind: 'set_effect', id: div, effect: 'slide', value: 40, options: { delay: null, time: null } });
    expect(motion()).toMatchObject({ delay: null, time: null, repeat: 'forever' });

    // Another motion keeps the delay and the start; its own timing comes back, and a side only where it has one.
    s.apply({ kind: 'set_effect', id: div, effect: 'slide', value: 40, options: { view: true, delay: 0.4 } });
    s.apply({ kind: 'set_effect', id: div, effect: 'zoom', value: 80 });
    expect(s.source).toContain('<div class="card omni-fx-zoom omni-fx-on-view" style="--omni-fx-delay: 0.4; --omni-fx-zoom: 80">');
    // One that draws the eye does not wait to be scrolled to.
    s.apply({ kind: 'set_effect', id: div, effect: 'pulse', value: 4 });
    expect(s.source).toContain('<div class="card omni-fx-pulse" style="--omni-fx-delay: 0.4; --omni-fx-pulse: 4">');
    s.apply({ kind: 'set_effect', id: div, effect: 'pulse', value: null });
    expect(s.source).toBe(src);
  });

  it('plays a motion on the children one after another', () => {
    const s = new EditSession('<html><head></head><body>\n<ul class="cards"><li>a</li><li>b</li><li>c</li></ul>\n</body></html>');
    const ul = idOf(s, 'ul');
    s.apply({ kind: 'set_effect', id: ul, effect: 'fade', value: 1, options: { stagger: 0.15 } });
    expect(s.source).toContain('<ul class="cards omni-fx-fade omni-fx-stagger">');
    expect(s.source).toContain('.omni-fx-stagger > :nth-child(2) { --omni-fx-order: 1; }');
    expect(s.source).toContain(':is(.omni-fx-fade:not(.omni-fx-stagger), .omni-fx-stagger.omni-fx-fade > *) { animation: omni-fx-fade');
    s.apply({ kind: 'set_effect', id: ul, effect: 'fade', value: 1, options: { stagger: 0.33 } });
    expect(s.source).toContain('<ul class="cards omni-fx-fade omni-fx-stagger" style="--omni-fx-stagger: 0.35">');
    s.apply({ kind: 'set_effect', id: ul, effect: 'fade', value: 1, options: { stagger: null } });
    expect(s.source).toContain('<ul class="cards omni-fx-fade">');
    expect(s.source).not.toContain('nth-child');
  });

  it('writes the CSS of what is used: shared parts first, the start in view last', () => {
    const s = new EditSession(src);
    s.apply({ kind: 'set_effect', id: idOf(s, 'div'), effect: 'wipe', value: 1, options: { from: 'right', view: true } });
    s.apply({ kind: 'set_effect', id: idOf(s, 'p'), effect: 'grow', value: 5 });
    const sheet = /<style data-omni-effects>\n([\s\S]*?)\n<\/style>/.exec(s.source)![1]!.split('\n');
    expect(sheet[0]).toMatch(/^:where\(\[class\*="omni-fx-"\]\) \{ --omni-fx-time: initial;/);
    expect(sheet[1]).toBe('.omni-fx-from-right { --omni-fx-x: 1; --omni-fx-y: 0; }');
    expect(sheet[2]).toMatch(/^@media \(prefers-reduced-motion: no-preference\) \{ :is\(.omni-fx-wipe:not/);
    expect(sheet[3]).toMatch(/^@keyframes omni-fx-wipe \{ from \{ clip-path: inset\(/);
    expect(sheet.at(-1)).toMatch(/^@supports \(animation-timeline: view\(\)\) \{ .* animation-timeline: view\(\) !important;/);
    expect(sheet.some((l) => l.includes('omni-fx-from-left') || l.includes('nth-child'))).toBe(false);
    // Only a hover effect: none of the motion's shared parts.
    s.apply({ kind: 'set_effect', id: idOf(s, 'div'), effect: 'wipe', value: null });
    expect(s.source).toContain('<style data-omni-effects>\n.omni-fx-grow { transition');
  });

  it('keeps the effect classes where they were, and the hover effect through motion changes', () => {
    const s = new EditSession('<p class="a omni-fx-lift b omni-fx-float c" style="--omni-fx-lift: 6; --omni-fx-float: 8">x</p>');
    const p = idOf(s, 'p');
    s.apply({ kind: 'set_effect', id: p, effect: 'grow', value: 5 });
    s.apply({ kind: 'set_effect', id: p, effect: 'shake', value: 6 });
    expect(s.source).toContain('<p class="a omni-fx-grow b omni-fx-shake c" style="--omni-fx-grow: 5; --omni-fx-shake: 6">');
    s.apply({ kind: 'set_effect', id: p, effect: 'shake', value: null });
    expect(s.source).toContain('<p class="a omni-fx-grow b c" style="--omni-fx-grow: 5">');
  });

  it('refuses options it does not know', () => {
    const s = new EditSession(src);
    const div = idOf(s, 'div');
    for (const options of [{ from: 'middle' }, { ease: 'wobbly' }, { repeat: 'often' }, { time: Number.NaN }, { view: 'yes' }, { stagger: '1' }]) {
      expect(() => s.apply({ kind: 'set_effect', id: div, effect: 'slide', value: 40, options: options as never })).toThrow(EditError);
    }
    expect(s.source).toBe(src);
  });

  it('lets custom properties be set and removed like any style', () => {
    const s = new EditSession('<p style="--gap: 4px; color: red">x</p>');
    s.apply({ kind: 'set_style', id: idOf(s, 'p'), prop: '--gap', value: null });
    expect(s.source).toBe('<p style="color: red">x</p>');
  });
});

describe('animation lists', () => {
  it('splits a list where its commas are, not inside brackets', () => {
    expect(splitCssList('linear, cubic-bezier(0.2, 0.7, 0.2, 1), steps(4, end)')).toEqual(['linear', 'cubic-bezier(0.2, 0.7, 0.2, 1)', 'steps(4, end)']);
    expect(splitCssList('spin')).toEqual(['spin']);
    expect(splitCssList('')).toEqual([]);
  });

  it('changes one item, the others keeping what CSS reads for them', () => {
    expect(cssListWith('0s, 0s', 2, 1, '0.3s')).toBe('0s, 0.3s');
    // A shorter list repeats: each animation keeps its value, spelled out.
    expect(cssListWith('1s', 3, 2, '2s')).toBe('1s, 1s, 2s');
    expect(cssListWith('a, b', 4, 0, 'x')).toBe('x, b, a, b');
    expect(cssListWith('', 1, 0, 'none')).toBe('none');
  });
});
