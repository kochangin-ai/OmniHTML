import { describe, expect, it } from 'vitest';
import { EditError, EditSession } from '@omnihtml/server';
import { patchFor } from '../server/src/patches.ts';

const ids = (s: EditSession, tag: string) => s.elements.map((e, i) => [e, i] as const).filter(([e]) => e.tagName === tag).map(([, i]) => s.idAt(i));

const TABLE = `<table>
  <tr><th>Name</th><th>Score</th></tr>
  <tr><td>Kim</td><td>90</td></tr>
  <tr><td>Lee</td><td>85</td></tr>
</table>`;

describe('batches', () => {
  it('adds a column as one undo step and patches only the table', () => {
    const s = new EditSession(TABLE);
    const [table] = ids(s, 'table');
    const rows = ids(s, 'tr');
    const lastCells = rows.map((r) => s.element(r)).map((r) => s.idAt(r.children[r.children.length - 1]!));
    const c = s.apply({
      kind: 'batch', id: table!,
      ops: lastCells.map((id, i) => ({ kind: 'insert_html' as const, id, position: 'after' as const, html: i === 0 ? '<th>Grade</th>' : '<td></td>' })),
    })!;
    expect(s.source).toBe(TABLE.replace('<th>Score</th>', '<th>Score</th><th>Grade</th>').replace('<td>90</td>', '<td>90</td><td></td>').replace('<td>85</td>', '<td>85</td><td></td>'));
    expect(c).toEqual({ kind: 'content', id: table });
    expect(s.history).toHaveLength(1);
    s.undo();
    expect(s.source).toBe(TABLE);
  });

  it('is all or nothing', () => {
    const s = new EditSession(TABLE);
    const [table] = ids(s, 'table');
    const td = ids(s, 'td')[0]!;
    expect(() => s.apply({ kind: 'batch', id: table!, ops: [
      { kind: 'remove', id: td },
      { kind: 'insert_html', id: ids(s, 'td')[1]!, position: 'after', html: '<h2>not here</h2>' },
    ] })).toThrow(EditError);
    expect(s.source).toBe(TABLE);
    expect(s.history).toHaveLength(0);
  });

  it('chains inserts with $last so several pasted elements keep their order', () => {
    const s = new EditSession('<main>\n  <p>A</p>\n</main>');
    const p = ids(s, 'p')[0]!;
    const c = s.apply({ kind: 'batch', id: p, ops: [
      { kind: 'insert_html', id: p, position: 'after', html: '<h2>One</h2>' },
      { kind: 'insert_html', id: '$last', position: 'after', html: '<p>Two</p>' },
    ] })!;
    expect(s.source).toBe('<main>\n  <p>A</p>\n  <h2>One</h2>\n  <p>Two</p>\n</main>');
    expect(c.kind).toBe('batch');
    expect(patchFor(s, c)).toMatchObject({ kind: 'batch', patches: [{ kind: 'insert' }, { kind: 'insert' }] });
  });

  it('deletes scattered elements together (multi-selection)', () => {
    const s = new EditSession('<h1>T</h1>\n<p>a</p>\n<div><p>b</p></div>\n<p>c</p>');
    const [a, b, c] = ids(s, 'p');
    s.apply({ kind: 'batch', id: a!, ops: [{ kind: 'remove', id: a! }, { kind: 'remove', id: c! }] });
    expect(s.source).toBe('<h1>T</h1>\n<div><p>b</p></div>');
    expect(s.has(b!)).toBe(true);
    s.undo();
    expect(s.source).toBe('<h1>T</h1>\n<p>a</p>\n<div><p>b</p></div>\n<p>c</p>');
  });
});

describe('changing element types', () => {
  it('retags a heading, keeping attributes and content bytes', () => {
    const s = new EditSession('<H2 class="t" id=x>Title &amp; <b>more</b></H2 >');
    const h2 = ids(s, 'h2')[0]!;
    const c = s.apply({ kind: 'retag', id: h2, tag: 'h3' })!;
    expect(s.source).toBe('<h3 class="t" id=x>Title &amp; <b>more</b></h3 >');
    expect(c).toEqual({ kind: 'outer', id: h2 });
    expect(patchFor(s, c)).toMatchObject({ kind: 'outer', id: h2 });
    expect(s.element(h2).tagName).toBe('h3');
  });

  it('writes the end tag a paragraph left out', () => {
    const s = new EditSession('<div><p>one\n<p>two</div>');
    s.apply({ kind: 'retag', id: ids(s, 'p')[0]!, tag: 'h2' });
    expect(s.source).toBe('<div><h2>one\n</h2><p>two</div>');
  });

  it('refuses tags that would rearrange the page', () => {
    const s = new EditSession('<ul><li>x</li></ul><p>y</p>');
    expect(() => s.apply({ kind: 'retag', id: ids(s, 'li')[0]!, tag: 'h2' })).toThrow(EditError);
    expect(() => s.apply({ kind: 'retag', id: ids(s, 'p')[0]!, tag: 'script' })).toThrow(EditError);
  });

  it('turns a paragraph into a list and keeps the id on the new root', () => {
    const s = new EditSession('<main>\n  <p class="x">Buy milk</p>\n</main>');
    const p = ids(s, 'p')[0]!;
    s.apply({ kind: 'replace_outer', id: p, html: '<ul class="x"><li>Buy milk</li></ul>' });
    expect(s.source).toBe('<main>\n  <ul class="x"><li>Buy milk</li></ul>\n</main>');
    expect(s.element(p).tagName).toBe('ul');
    s.undo();
    expect(s.element(p).tagName).toBe('p');
  });
});
