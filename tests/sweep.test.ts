import { describe, expect, it } from 'vitest';
import { swept, type Spot } from '@omnihtml/shared';

const spot = (item: string, left: number, top: number, right: number, bottom: number, inside: Spot<string>[] = []): Spot<string> =>
  ({ item, left, top, right, bottom, inside });

// A row of two cards in a wrapper wider than they are, then a paragraph as wide as the page.
const a = spot('a', 10, 10, 100, 100, [spot('a-title', 20, 20, 90, 40), spot('a-value', 20, 50, 90, 90)]);
const b = spot('b', 120, 10, 210, 100);
const row = spot('row', 0, 0, 800, 110, [a, b]);
const paragraph = spot('paragraph', 0, 130, 800, 170);
const page = [row, paragraph];

describe('what a swept box takes', () => {
  it('takes the elements wholly inside it', () => {
    expect(swept(page, { left: 5, top: 5, right: 215, bottom: 105 })).toEqual(['a', 'b']);
  });

  it('never takes a parent and its child', () => {
    expect(swept(page, { left: -5, top: -5, right: 900, bottom: 115 })).toEqual(['row']);
  });

  it('goes inside what sticks out of the box', () => {
    expect(swept(page, { left: 15, top: 15, right: 95, bottom: 95 })).toEqual(['a-title', 'a-value']);
  });

  it('counts what it touches only when nothing fits', () => {
    expect(swept(page, { left: 300, top: 120, right: 400, bottom: 180 })).toEqual(['paragraph']);
    expect(swept(page, { left: 5, top: 5, right: 105, bottom: 150 })).toEqual(['a']);
  });

  it('reaches the innermost elements it touches', () => {
    expect(swept(page, { left: 50, top: 30, right: 60, bottom: 60 })).toEqual(['a-title', 'a-value']);
  });

  it('takes nothing from bare space in a wrapper', () => {
    expect(swept(page, { left: 300, top: 10, right: 400, bottom: 100 })).toEqual([]);
  });

  it('finds what hangs out of its parent', () => {
    const hanging = spot('child', 500, 500, 520, 520);
    expect(swept([spot('parent', 0, 0, 10, 10, [hanging])], { left: 490, top: 490, right: 530, bottom: 530 })).toEqual(['child']);
  });
});
