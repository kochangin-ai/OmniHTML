import { describe, expect, it } from 'vitest';
import { EditError, EditSession } from '@omnihtml/server';

const find = (s: EditSession, tag: string, nth = 0) => {
  const i = s.elements.map((e, i) => [e, i] as const).filter(([e]) => e.tagName === tag)[nth]![1];
  return s.idAt(i);
};

describe('edits', () => {
  it('replaces text and escapes markup', () => {
    const s = new EditSession('<p class=a>old</p>');
    s.apply({ kind: 'replace_text', id: find(s, 'p'), text: 'a < b & "c"' });
    expect(s.source).toBe('<p class=a>a &lt; b &amp; "c"</p>');
  });

  it('adds, changes and removes attributes in place', () => {
    const s = new EditSession('<img src=x.png alt="old"/>');
    const id = find(s, 'img');
    s.apply({ kind: 'set_attr', id, name: 'alt', value: 'new "q"' });
    s.apply({ kind: 'set_attr', id, name: 'width', value: '10' });
    s.apply({ kind: 'set_attr', id, name: 'src', value: null });
    expect(s.source).toBe('<img alt="new &quot;q&quot;" width="10"/>');
  });

  it('keeps a trailing slash that belongs to an unquoted value', () => {
    const s = new EditSession('<a href=/docs/>x</a>');
    s.apply({ kind: 'set_attr', id: find(s, 'a'), name: 'title', value: 't' });
    expect(s.source).toBe('<a href=/docs/ title="t">x</a>');
  });

  it('closes omitted end tags before content can slip inside', () => {
    // <ul> implicitly closes the <p>. Without it, <span> would end up inside the paragraph.
    const s = new EditSession('<div><p>one\n<ul><li>a</ul><span>s</span></div>');
    s.apply({ kind: 'remove', id: find(s, 'ul') });
    expect(s.source).toBe('<div><p>one\n</p><span>s</span></div>');
    expect(s.element(find(s, 'span')).parent).toBe(0);
  });

  it('duplicates and moves list items with implied end tags', () => {
    const s = new EditSession('<ul>\n  <li>a\n  <li>b\n</ul>');
    s.apply({ kind: 'duplicate', id: find(s, 'li', 0) });
    expect(s.elements.filter((e) => e.tagName === 'li')).toHaveLength(3);
    s.apply({ kind: 'move', id: find(s, 'li', 2), target: find(s, 'li', 0), position: 'before' });
    expect(s.source.replace(/\s+/g, '')).toBe('<ul><li>b</li><li>a</li><li>a</li></ul>');
  });

  it('keeps ids attached across structural edits', () => {
    const s = new EditSession('<main><h1>t</h1><p>a</p><p>b</p></main>');
    const h1 = find(s, 'h1');
    const b = find(s, 'p', 1);
    s.apply({ kind: 'move', id: b, target: h1, position: 'before' });
    s.apply({ kind: 'remove', id: h1 });
    expect(s.element(b).tagName).toBe('p');
    s.apply({ kind: 'replace_text', id: b, text: 'B' });
    expect(s.source).toBe('<main><p>B</p><p>a</p></main>');
  });

  it('refuses edits the parser would rearrange', () => {
    const s = new EditSession('<table><tr><td>a</td></tr><b>stray</b></table>');
    expect(s.element(find(s, 'b')).displaced).toBe(true);
    expect(() => s.apply({ kind: 'remove', id: find(s, 'table') })).toThrow(EditError);
    expect(() => s.apply({ kind: 'duplicate', id: find(s, 'b') })).toThrow(EditError);
  });

  it('treats self-closing svg elements as empty', () => {
    const s = new EditSession('<svg><rect width=1 /><text>t</text></svg>');
    const rect = s.element(find(s, 'rect'));
    expect(rect.isVoid).toBe(true);
    expect(() => s.apply({ kind: 'replace_text', id: find(s, 'rect'), text: 'x' })).toThrow(EditError);
  });

  it('leaves the source untouched when an edit is refused', () => {
    const src = '<script>let a = "<b>";</script><p>x</p>';
    const s = new EditSession(src);
    expect(() => s.apply({ kind: 'replace_text', id: find(s, 'script'), text: 'y' })).toThrow(EditError);
    expect(s.source).toBe(src);
  });
});
