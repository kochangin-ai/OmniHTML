import { describe, expect, it } from 'vitest';
import { indexSource, textSpot } from '../server/src/source.ts';

const spot = (src: string, tag: string, child: number, offset: number) => {
  const doc = indexSource(src);
  return textSpot(doc, doc.elements.find((e) => e.tagName === tag)!, child, offset);
};

describe('where a clicked character is written', () => {
  const src = '<p>Hello <b>big</b> world &amp; more</p>';

  it('finds the text node by its place among the children', () => {
    const r = spot(src, 'p', 2, 1)!;
    expect(src.slice(r.start, r.end)).toBe(' world &amp; more');
    expect(src[r.at]).toBe('w');
  });

  it('counts an entity as one character', () => {
    expect(src.slice(spot(src, 'p', 2, 7)!.at)).toMatch(/^&amp;/);
    expect(src.slice(spot(src, 'p', 2, 8)!.at)).toBe(' more</p>');
  });

  it('counts a CRLF as one character, as the page does', () => {
    const crlf = '<p>a\r\nb</p>';
    expect(crlf[spot(crlf, 'p', 0, 2)!.at]).toBe('b');
  });

  it('reads text inside a nested element from that element', () => {
    expect(src[spot(src, 'b', 0, 2)!.at]).toBe('g');
  });

  it('stays inside the text node, and gives nothing for what is not text', () => {
    expect(spot(src, 'p', 0, 99)!.at).toBe(src.indexOf('<b>'));
    expect(spot(src, 'p', 1, 0)).toBeNull();
    expect(spot(src, 'p', 9, 0)).toBeNull();
  });
});
