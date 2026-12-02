import { describe, expect, it } from 'vitest';
import { EditSession, applySplices, indexSource } from '@omnihtml/server';
import { hugeFixture, loadFixtures } from './fixtures.ts';

const fixtures = loadFixtures();
const all = [...fixtures, hugeFixture(fixtures)];

describe('round trip: open and save without edits', () => {
  it.each(all.map((f) => [f.name, f] as const))('%s is byte-identical', (_, f) => {
    expect(Buffer.from(f.source, 'utf8').equals(f.bytes)).toBe(true);
    const session = new EditSession(f.source);
    const saved = Buffer.from(applySplices(session.source, []), 'utf8');
    expect(saved.equals(f.bytes)).toBe(true);
  });
});

describe('source positions are consistent', () => {
  it.each(all.map((f) => [f.name, f] as const))('%s', (_, f) => {
    const { source, elements } = indexSource(f.source);
    expect(elements.length).toBeGreaterThan(0);
    for (const el of elements) {
      expect(el.start).toBeLessThan(el.inner.start);
      expect(el.inner.start).toBeLessThanOrEqual(el.inner.end);
      expect(el.inner.end).toBeLessThanOrEqual(el.end);
      expect(source.slice(el.start, el.start + 1 + el.tagName.length).toLowerCase()).toBe(`<${el.tagName.toLowerCase()}`);
      if (el.hasEndTag) expect(source.slice(el.inner.end, el.end)).toMatch(new RegExp(`^</${el.tagName}\\s*>$`, 'i'));
      if (el.parent !== null && !el.displaced) {
        const p = elements[el.parent]!;
        expect(el.start).toBeGreaterThanOrEqual(p.inner.start);
        expect(el.end).toBeLessThanOrEqual(p.inner.end);
      }
    }
  });

  it('indexes a 2 MB document quickly', () => {
    const huge = all[all.length - 1]!;
    const t = performance.now();
    indexSource(huge.source);
    expect(performance.now() - t).toBeLessThan(5000);
  });
});
