import { describe, expect, it } from 'vitest';
import { EditError, EditSession, elementInfos } from '@omnihtml/server';
import { patchFor } from '../server/src/patches.ts';

const idOf = (s: EditSession, tag: string, nth = 0) => s.idAt(s.elements.map((e, i) => [e, i] as const).filter(([e]) => e.tagName === tag)[nth]![1]);
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

describe('inserting elements', () => {
  it('adds a sibling after, on its own line, and undoes byte for byte', () => {
    const src = '<main>\n  <h2 class="t">A</h2>\n  <p class="body">B</p>\n</main>';
    const s = new EditSession(src);
    const p = idOf(s, 'p');
    const c = s.apply({ kind: 'insert_html', id: p, position: 'after', html: '<p class="body">New text</p>' })!;
    expect(s.source).toBe('<main>\n  <h2 class="t">A</h2>\n  <p class="body">B</p>\n  <p class="body">New text</p>\n</main>');
    expect(c.kind).toBe('insert');
    expect(s.element(c.id).tagName).toBe('p');
    expect(patchFor(s, c)).toMatchObject({ kind: 'insert', at: { id: p, position: 'after' } });
    s.undo();
    expect(s.source).toBe(src);
  });

  it('inserts before, inside at the start and at the end', () => {
    const s = new EditSession('<ul>\n  <li>a</li>\n</ul>');
    const ul = idOf(s, 'ul');
    s.apply({ kind: 'insert_html', id: idOf(s, 'li'), position: 'before', html: '<li>first</li>' });
    s.apply({ kind: 'insert_html', id: ul, position: 'append', html: '<li>last</li>' });
    s.apply({ kind: 'insert_html', id: ul, position: 'prepend', html: '<li>zero</li>' });
    expect(s.source).toBe('<ul><li>zero</li>\n  <li>first</li>\n  <li>a</li>\n  <li>last</li>\n</ul>');
    expect(s.elements.map((e) => e.tagName)).toEqual(['ul', 'li', 'li', 'li', 'li']);
  });

  it('embeds images and strips anything executable', () => {
    const s = new EditSession('<div><p>x</p></div>');
    s.apply({
      kind: 'insert_html', id: idOf(s, 'p'), position: 'after',
      html: `<figure onclick="steal()"><img src="${PNG}" alt="dot" style="max-width: 100%"><script>alert(1)</script><figcaption><a href="javascript:x()">cap</a></figcaption></figure>`,
    });
    expect(s.source).toBe(`<div><p>x</p><figure><img src="${PNG}" alt="dot" style="max-width: 100%"><figcaption><a>cap</a></figcaption></figure></div>`);
  });

  it('refuses data URLs that are not images', () => {
    const s = new EditSession('<p>x</p>');
    s.apply({ kind: 'insert_html', id: idOf(s, 'p'), position: 'after', html: '<img src="data:text/html;base64,PHNjcmlwdD4=">' });
    expect(s.source).toBe('<p>x</p><img>');
  });

  it('refuses spots where the browser would move the element', () => {
    const s = new EditSession('<p>text <b>bold</b></p>');
    expect(() => s.apply({ kind: 'insert_html', id: idOf(s, 'b'), position: 'after', html: '<h2>Heading</h2>' })).toThrow(EditError);
    expect(() => s.apply({ kind: 'insert_html', id: idOf(s, 'p'), position: 'after', html: '<p>a</p><p>b</p>' })).toThrow(/exactly one/);
    expect(s.source).toBe('<p>text <b>bold</b></p>');
  });
});

describe('multi-attribute and multi-style edits', () => {
  it('replaces an image in one undo step', () => {
    const src = '<img src="a.png" srcset="a@2x.png 2x" alt="old" width=400>';
    const s = new EditSession(src);
    const img = idOf(s, 'img');
    s.apply({ kind: 'set_attrs', id: img, attrs: { src: PNG, srcset: null, alt: 'new photo' } });
    expect(s.source).toBe(`<img src="${PNG}" alt="new photo" width=400>`);
    expect(s.history).toHaveLength(1);
    s.undo();
    expect(s.source).toBe(src);
  });

  it('resizes with width and height together', () => {
    const s = new EditSession('<img src="a.png" style="border-radius: 8px">');
    s.apply({ kind: 'set_styles', id: idOf(s, 'img'), styles: { width: '320px', height: 'auto' } });
    expect(s.source).toBe('<img src="a.png" style="border-radius: 8px; width: 320px; height: auto">');
  });

  it('sends embedded images to the UI in short form', () => {
    const big = `data:image/png;base64,${'A'.repeat(4000)}`;
    const s = new EditSession(`<img src="${big}" alt="x">`);
    const [info] = elementInfos(s, [0]);
    expect(info!.attrs.src).toMatch(/^data:image\/png;base64,… \(3 KB\)$/);
    expect(info!.clipped).toEqual(['src']);
    expect(info!.attrs.alt).toBe('x');
  });
});
