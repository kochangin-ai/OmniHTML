// Spike S1 (D1): edit one element through parse5 source positions; every other
// element must keep its exact source text and the document must keep its shape.
import { describe, expect, it } from 'vitest';
import type { EditOp } from '@omnihtml/shared';
import { EditError, applySplices, escapeText, indexSource, planOp, type SourceDoc } from '@omnihtml/server';
import { loadFixtures } from '../fixtures.ts';

const MARKER = '마커 <&> "s1" 👩‍💻';
const fixtures = loadFixtures();

function outer(doc: SourceDoc, i: number): string {
  const e = doc.elements[i]!;
  return doc.source.slice(e.start, e.end);
}

/** Elements whose source text contains the target's start tag necessarily change with it. */
function containsSource(doc: SourceDoc, a: number, of: number): boolean {
  const x = doc.elements[a]!;
  const t = doc.elements[of]!;
  return x.start <= t.start && t.start < x.end;
}

/** Apply op to doc; assert the parse has the same shape and untouched elements are byte-identical. */
function check(doc: SourceDoc, index: number, op: EditOp): SourceDoc {
  const splices = planOp(doc, op, () => doc.elements[index]!);
  const next = indexSource(applySplices(doc.source, splices));
  expect(next.elements.length).toBe(doc.elements.length);
  for (let j = 0; j < doc.elements.length; j++) {
    expect(next.elements[j]!.tagName).toBe(doc.elements[j]!.tagName);
    if (!containsSource(doc, j, index)) expect(outer(next, j)).toBe(outer(doc, j));
  }
  return next;
}

describe('S1: source-preserving splice', () => {
  it.each(fixtures.map((f) => [f.name, f] as const))('%s', (_, f) => {
    const doc = indexSource(f.source);
    const stats = { text: 0, attrAdd: 0, attrChange: 0, attrRemove: 0, rejected: 0 };

    // Every element of normal documents; an even sample of very large ones.
    const stride = Math.ceil(doc.elements.length / 400);
    doc.elements.forEach((el, i) => {
      if (i % stride !== 0) return;
      const id = String(i);
      if (el.isLeaf && !el.isVoid && !el.isRawText && !el.displaced && !el.containsDisplaced) {
        const next = check(doc, i, { kind: 'replace_text', id, text: MARKER });
        const e = next.elements[i]!;
        expect(next.source.slice(e.inner.start, e.inner.end)).toBe(escapeText(MARKER));
        stats.text++;
      }

      const added = check(doc, i, { kind: 'set_attr', id, name: 'data-omni-s1', value: MARKER });
      expect(added.elements[i]!.attrs['data-omni-s1']).toBeDefined();
      stats.attrAdd++;

      const first = Object.keys(el.attrs)[0];
      if (first) {
        check(doc, i, { kind: 'set_attr', id, name: first, value: 'changed' });
        const removed = check(doc, i, { kind: 'set_attr', id, name: first, value: null });
        expect(removed.elements[i]!.attrs[first]).toBeUndefined();
        stats.attrChange++;
        stats.attrRemove++;
      }
    });

    // Raw text (script/style) is refused rather than corrupted.
    for (const [i, el] of doc.elements.entries()) {
      if (!el.isRawText) continue;
      expect(() => planOp(doc, { kind: 'replace_text', id: String(i), text: 'x' }, () => el)).toThrow(EditError);
      stats.rejected++;
    }
    console.log(`S1 ${f.name}: ${doc.elements.length} elements`, JSON.stringify(stats));
  });
});
