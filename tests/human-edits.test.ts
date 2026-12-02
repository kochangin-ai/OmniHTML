import { describe, expect, it } from 'vitest';
import { EditSession } from '@omnihtml/server';
import { closeUp, editsContext, editsSince, markOf } from '../vscode/src/human-edits.ts';

const SOURCE = '<!doctype html>\n<html><body>\n<h1 id="t">Title</h1>\n<p id="a">One</p>\n<p id="b">Two</p>\n</body></html>\n';

function open() {
  const s = new EditSession(SOURCE);
  const id = (attr: string) => s.ids[s.elements.findIndex((e, i) => s.nodes[i] && 'attrs' in s.nodes[i]! && (s.nodes[i] as { attrs: { name: string; value: string }[] }).attrs.some((a) => a.name === 'id' && a.value === attr))]!;
  return { s, id };
}

describe('what the user changed by hand since the agent was last told', () => {
  it('each element changed, what was done, where it is, and how it was and is', () => {
    const { s, id } = open();
    const mark = markOf(s);
    s.apply({ kind: 'replace_text', id: id('t'), text: 'New title' }, { label: 'h1 · first' });
    s.apply({ kind: 'set_style', id: id('a'), prop: 'color', value: 'red' }, { label: 'p #1' });
    const edits = editsSince(mark, s);
    expect(edits.map((e) => [e.what, e.tag, e.line])).toEqual([['Edited text', 'h1', 3], ['Changed style', 'p', 4]]);
    expect(edits[0]!.before).toBe('<h1 id="t">Title</h1>');
    expect(edits[0]!.after).toBe('<h1 id="t">New title</h1>');
  });

  it('nothing before the mark, and nothing that came back to how it was', () => {
    const { s, id } = open();
    s.apply({ kind: 'replace_text', id: id('t'), text: 'Told already' });
    const mark = markOf(s);
    expect(editsSince(mark, s)).toEqual([]);
    s.apply({ kind: 'set_style', id: id('b'), prop: 'color', value: 'red' });
    s.undo();
    expect(editsSince(mark, s)).toEqual([]);
  });

  it('undoing a step the agent was told of is a change too', () => {
    const { s, id } = open();
    s.apply({ kind: 'replace_text', id: id('t'), text: 'Told' });
    const mark = markOf(s);
    s.undo();
    const [e] = editsSince(mark, s);
    expect([e!.before, e!.after]).toEqual(['<h1 id="t">Told</h1>', '<h1 id="t">Title</h1>']);
  });

  it('typing on in the same step after the mark is seen', () => {
    const { s, id } = open();
    s.apply({ kind: 'replace_text', id: id('a'), text: 'On' }, { coalesce: 'typing' });
    const mark = markOf(s);
    s.apply({ kind: 'replace_text', id: id('a'), text: 'Onward' }, { coalesce: 'typing' });
    expect(s.history).toHaveLength(1);
    expect(editsSince(mark, s).map((e) => e.after)).toEqual(['<p id="a">Onward</p>']);
  });

  it('a deleted element says where it was', () => {
    const { s, id } = open();
    const mark = markOf(s);
    s.apply({ kind: 'remove', id: id('b') });
    const [e] = editsSince(mark, s);
    expect([e!.what, e!.tag, e!.line, e!.after]).toEqual(['Deleted', 'p', 5, null]);
  });

  it('nothing for a session read again from the file: the agent changed it, not the user', () => {
    const { s } = open();
    const mark = markOf(s);
    expect(editsSince(mark, new EditSession(SOURCE.replace('Title', 'Agent title')))).toEqual([]);
  });

  it('a few are told one by one, cut down to the change', () => {
    const [b, a] = closeUp(`<p>${'x'.repeat(100)}old${'y'.repeat(100)}</p>`, `<p>${'x'.repeat(100)}new${'y'.repeat(100)}</p>`);
    expect(b).toBe(`…${'x'.repeat(40)}old${'y'.repeat(40)}…`);
    expect(a).toBe(`…${'x'.repeat(40)}new${'y'.repeat(40)}…`);
    const { s, id } = open();
    const mark = markOf(s);
    expect(editsContext('C:\\site\\page.html', mark, s, true)).toBeNull();
    s.apply({ kind: 'replace_text', id: id('t'), text: 'B' }, { label: 'h1 · first' });
    const text = editsContext('C:\\site\\page.html', mark, s, true)!;
    expect(text).toContain('<omnihtml_user_edits file="C:\\site\\page.html">');
    expect(text).toContain('the changes are saved in the file. Keep them unless asked to change them.');
    expect(text).toContain('1. Edited text: <h1> · first, now at line 3\n   before: <h1 id="t">Title</h1>\n   after:  <h1 id="t">B</h1>');
    expect(editsContext('x', mark, s, false)).toContain('could NOT be saved');
  });

  /** Sections of paragraphs: section i has counts[i] of them, ids s{i} and p{i}-{j}. */
  function sections(counts: number[]) {
    const body = counts.map((n, i) => `<section id="s${i}">\n${Array.from({ length: n }, (_, j) => `  <p id="p${i}-${j}">Text ${i}-${j}</p>`).join('\n')}\n</section>`).join('\n');
    const s = new EditSession(`<!doctype html>\n<html><body>\n<main>\n${body}\n</main>\n</body></html>\n`);
    const id = (attr: string) => s.ids[s.nodes.findIndex((n) => !!n && 'attrs' in n && (n as { attrs: { name: string; value: string }[] }).attrs.some((a) => a.name === 'id' && a.value === attr))]!;
    return { s, id };
  }

  it('many are told by the boxes they are in, each with its lines and what was done there', () => {
    const { s, id } = sections([8, 7, 2]);
    const mark = markOf(s);
    for (let j = 0; j < 8; j++) s.apply({ kind: 'replace_text', id: id(`p0-${j}`), text: `New 0-${j}` });
    for (let j = 0; j < 6; j++) s.apply({ kind: 'set_style', id: id(`p1-${j}`), prop: 'color', value: 'red' });
    s.apply({ kind: 'remove', id: id('p1-6') });
    const text = editsContext('page.html', mark, s, true)!;
    expect(text).toContain('They are 15 places, too many to show one by one');
    const lines = text.split('\n').filter((l) => /^\d+\. /.test(l));
    expect(lines).toEqual([
      '1. <section id="s0"> lines 4–13: 8 place(s) (Edited text ×8)',
      '2. <section id="s1"> lines 14–21: 7 place(s) (Changed style ×6, Deleted)',
    ]);
    expect(text.length).toBeLessThan(800);
  });

  it('edits side by side become their box; scattered ones stay apart', () => {
    const { s, id } = sections([4, 1, 1, 1, 1, 1, 1, 1, 1]);
    const mark = markOf(s);
    for (let j = 0; j < 4; j++) s.apply({ kind: 'replace_text', id: id(`p0-${j}`), text: `New 0-${j}` });
    for (let i = 1; i < 9; i++) s.apply({ kind: 'replace_text', id: id(`p${i}-0`), text: `New ${i}` });
    const lines = editsContext('page.html', mark, s, true)!.split('\n').filter((l) => /^\d+\. /.test(l));
    expect(lines[0]).toBe('1. <section id="s0"> lines 4–9: 4 place(s) (Edited text ×4)');
    expect(lines.slice(1)).toHaveLength(8);
    expect(lines.slice(1).every((l) => / <p id="p\d-0"> lines \d+–\d+: 1 place\(s\) \(Edited text\)$/.test(l))).toBe(true);
  });

  it('boxes are never the page: spread too wide, the biggest are told and the rest counted', () => {
    const { s, id } = sections([1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2]);
    // The sections sit in <main>: it would hold them all, so <main> is the one box.
    const mark = markOf(s);
    for (let i = 0; i < 12; i++) s.apply({ kind: 'replace_text', id: id(`p${i}-0`), text: `New ${i}` });
    expect(editsContext('page.html', mark, s, true)!.split('\n').filter((l) => /^\d+\. /.test(l))).toEqual(['1. <main> lines 3–41: 12 place(s) (Edited text ×12)']);
    // Straight in the body, nothing holds them but the page.
    const flat = new EditSession(`<!doctype html>\n<html><body>\n${Array.from({ length: 12 }, (_, i) => `<p id="q${i}">Q${i}</p>`).join('\n')}\n</body></html>\n`);
    const fmark = markOf(flat);
    for (let i = 0; i < 12; i++) flat.apply({ kind: 'replace_text', id: flat.ids[flat.nodes.findIndex((n) => !!n && 'attrs' in n && (n as { attrs: { name: string; value: string }[] }).attrs.some((a) => a.value === `q${i}`))]!, text: `R${i}` });
    const text = editsContext('page.html', fmark, flat, true)!;
    expect(text.split('\n').filter((l) => /^\d+\. /.test(l))).toHaveLength(10);
    expect(text).toContain('… and 2 more place(s) elsewhere in the page.');
  });
});
