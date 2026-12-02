import { describe, expect, it } from 'vitest';
import { EditError, EditSession } from '@omnihtml/server';
import { patchFor } from '../server/src/patches.ts';

const nth = (s: EditSession, tag: string, n = 0) => s.idAt(s.elements.map((e, i) => [e, i] as const).filter(([e]) => e.tagName === tag)[n]![1]);

const page = `<main>
  <section class="card">
    <h3>Title</h3>
    <p id="one">One</p>
    <p id="two">Two</p>
  </section>
  <p id="after">After</p>
</main>
`;

describe('moving out of and into elements', () => {
  it('moves out of the parent, onto a line of its own, keeping its bytes and id', () => {
    const s = new EditSession(page);
    const one = nth(s, 'p');
    const c = s.apply({ kind: 'reparent', id: one, target: nth(s, 'section'), position: 'after' })!;
    expect(s.source).toBe(`<main>
  <section class="card">
    <h3>Title</h3>
    <p id="two">Two</p>
  </section>
  <p id="one">One</p>
  <p id="after">After</p>
</main>
`);
    expect(c).toMatchObject({ kind: 'move', id: one });
    expect(s.element(one).parent).toBe(s.element(nth(s, 'main')).index);
    expect(patchFor(s, c)).toMatchObject({ kind: 'move', id: one, at: { position: 'after' } });
    s.undo();
    expect(s.source).toBe(page);
  });

  it('moves into the end of an element, after its last child', () => {
    const s = new EditSession(page);
    const after = nth(s, 'p', 2);
    s.apply({ kind: 'reparent', id: after, target: nth(s, 'section'), position: 'append' });
    expect(s.source).toBe(`<main>
  <section class="card">
    <h3>Title</h3>
    <p id="one">One</p>
    <p id="two">Two</p>
    <p id="after">After</p>
  </section>
</main>
`);
    s.undo();
    expect(s.source).toBe(page);
  });

  it('moves into an empty element', () => {
    const s = new EditSession('<div id="a"></div><p>x</p>');
    s.apply({ kind: 'reparent', id: nth(s, 'p'), target: nth(s, 'div'), position: 'append' });
    expect(s.source).toBe('<div id="a"><p>x</p></div>');
  });

  it('skips levels, to right after a far ancestor', () => {
    const s = new EditSession('<div><section><p><b>x</b></p></section></div><footer>f</footer>');
    s.apply({ kind: 'reparent', id: nth(s, 'b'), target: nth(s, 'div'), position: 'after' });
    expect(s.source).toBe('<div><section><p></p></section></div><b>x</b><footer>f</footer>');
  });

  it('keeps moved children attached to the moved element', () => {
    const s = new EditSession('<div><section><p>x</p></section></div>');
    const p = nth(s, 'p');
    s.apply({ kind: 'reparent', id: nth(s, 'section'), target: nth(s, 'div'), position: 'after' });
    expect(s.source).toBe('<div></div><section><p>x</p></section>');
    expect(s.element(p).tagName).toBe('p');
  });

  it('spells out end tags the source left out', () => {
    const s = new EditSession('<div><p>one<p>two</div>');
    s.apply({ kind: 'reparent', id: nth(s, 'p'), target: nth(s, 'div'), position: 'after' });
    expect(s.source).toContain('</div><p>one</p>');
    expect(s.elements.map((e) => e.tagName).filter((t) => t === 'p')).toHaveLength(2);
  });

  it('refuses to move an element into itself or next to the page', () => {
    const s = new EditSession('<html><body><div><p>x</p></div></body></html>');
    expect(() => s.apply({ kind: 'reparent', id: nth(s, 'div'), target: nth(s, 'p'), position: 'append' })).toThrow(/into itself/);
    expect(() => s.apply({ kind: 'reparent', id: nth(s, 'p'), target: nth(s, 'body'), position: 'after' })).toThrow(EditError);
    expect(() => s.apply({ kind: 'reparent', id: nth(s, 'p'), target: nth(s, 'p'), position: 'after' })).toThrow(/into itself/);
  });

  it('refuses a place the browser would not keep it', () => {
    const src = '<div><table><tbody><tr><td><p>x</p></td></tr></tbody></table><p id="b">y</p></div>';
    const s = new EditSession(src);
    expect(() => s.apply({ kind: 'reparent', id: nth(s, 'td'), target: nth(s, 'table'), position: 'after' })).toThrow(EditError);
    expect(() => s.apply({ kind: 'reparent', id: nth(s, 'p', 1), target: nth(s, 'tr'), position: 'append' })).toThrow(EditError);
    expect(s.source).toBe(src);
  });

  it('counts as one undo step together with the styles that keep the look', () => {
    const s = new EditSession(page);
    const one = nth(s, 'p'), section = nth(s, 'section');
    s.apply({ kind: 'batch', id: one, ops: [
      { kind: 'reparent', id: one, target: section, position: 'after' },
      { kind: 'set_styles', id: one, styles: { color: 'red' } },
    ] });
    expect(s.source).toContain('</section>\n  <p id="one" style="color: red">One</p>');
    s.undo();
    expect(s.source).toBe(page);
  });

  it('keeps document order when several leave together, last one first', () => {
    const s = new EditSession(page);
    const section = nth(s, 'section'), one = nth(s, 'p'), two = nth(s, 'p', 1);
    s.apply({ kind: 'batch', id: one, ops: [two, one].map((id) => ({ kind: 'reparent' as const, id, target: section, position: 'after' as const })) });
    expect(s.source.indexOf('id="one"')).toBeLessThan(s.source.indexOf('id="two"'));
    expect(s.source.indexOf('</section>')).toBeLessThan(s.source.indexOf('id="one"'));
    s.undo();
    expect(s.source).toBe(page);
  });
});

describe('grouping', () => {
  it('puts a div around siblings, keeping their bytes and ids', () => {
    const s = new EditSession(page);
    const one = nth(s, 'p'), two = nth(s, 'p', 1);
    const c = s.apply({ kind: 'wrap', id: one, target: two, style: null })!;
    expect(s.source).toBe(`<main>
  <section class="card">
    <h3>Title</h3>
    <div>
    <p id="one">One</p>
    <p id="two">Two</p>
    </div>
  </section>
  <p id="after">After</p>
</main>
`);
    expect(s.element(c.id).tagName).toBe('div');
    expect(s.element(one).parent).toBe(s.element(c.id).index);
    expect(s.element(two).parent).toBe(s.element(c.id).index);
    s.undo();
    expect(s.source).toBe(page);
  });

  it('writes the style that keeps the layout', () => {
    const s = new EditSession('<main><b>a</b> <i>b</i></main>');
    s.apply({ kind: 'wrap', id: nth(s, 'b'), target: nth(s, 'i'), style: 'font-family: "x"' });
    expect(s.source).toBe('<main><div style="font-family: &quot;x&quot;"><b>a</b> <i>b</i></div></main>');
  });

  it('refuses a div where the browser would not keep one', () => {
    const src = '<p><b>a</b> <i>b</i></p>';
    const s = new EditSession(src);
    expect(() => s.apply({ kind: 'wrap', id: nth(s, 'b'), target: nth(s, 'i'), style: null })).toThrow(EditError);
    expect(s.source).toBe(src);
  });

  it('undoes grouping and ungrouping back to the same bytes', () => {
    const src = '<main><p>a</p><p>b</p></main>';
    const s = new EditSession(src);
    const c = s.apply({ kind: 'wrap', id: nth(s, 'p'), target: nth(s, 'p', 1), style: null })!;
    s.apply({ kind: 'unwrap', id: c.id });
    expect(s.source).toBe(src);
    s.undo();
    s.undo();
    expect(s.source).toBe(src);
  });

  it('refuses elements that are not siblings, and places the browser would not keep', () => {
    const s = new EditSession('<div><p>a</p></div><p>b</p><table><tbody><tr><td>c</td><td>d</td></tr></tbody></table>');
    expect(() => s.apply({ kind: 'wrap', id: nth(s, 'p'), target: nth(s, 'p', 1), style: null })).toThrow(/side by side/);
    expect(() => s.apply({ kind: 'wrap', id: nth(s, 'td'), target: nth(s, 'td', 1), style: null })).toThrow(EditError);
    expect(s.source).toContain('<td>c</td><td>d</td>');
  });
});

describe('ungrouping', () => {
  it('takes away the tags and leaves the contents, line by line', () => {
    const s = new EditSession(page);
    const h3 = nth(s, 'h3');
    const c = s.apply({ kind: 'unwrap', id: nth(s, 'section') })!;
    expect(s.source).toBe(`<main>
    <h3>Title</h3>
    <p id="one">One</p>
    <p id="two">Two</p>
  <p id="after">After</p>
</main>
`);
    expect(c).toMatchObject({ kind: 'reload', id: h3 });
    expect(s.element(h3).parent).toBe(s.element(nth(s, 'main')).index);
    s.undo();
    expect(s.source).toBe(page);
  });

  it('leaves text and tags on one line as they are', () => {
    const s = new EditSession('<p>a <span>b <b>c</b></span> d</p>');
    s.apply({ kind: 'unwrap', id: nth(s, 'span') });
    expect(s.source).toBe('<p>a b <b>c</b> d</p>');
  });

  it('points at the parent when nothing was inside', () => {
    const s = new EditSession('<main><div></div></main>');
    const main = nth(s, 'main');
    expect(s.apply({ kind: 'unwrap', id: nth(s, 'div') })).toMatchObject({ kind: 'reload', id: main });
    expect(s.source).toBe('<main></main>');
  });

  it('refuses what has no tags to take away, and what the parser would rearrange', () => {
    const s = new EditSession('<html><body><img src="a.png"><div><p>x<p>y</div><ul><li>a</li></ul></body></html>');
    expect(() => s.apply({ kind: 'unwrap', id: nth(s, 'img') })).toThrow(EditError);
    expect(() => s.apply({ kind: 'unwrap', id: nth(s, 'body') })).toThrow(EditError);
    expect(() => s.apply({ kind: 'unwrap', id: nth(s, 'p') })).toThrow(EditError);
  });
});
