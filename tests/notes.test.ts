import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EditSession, elementInfos } from '@omnihtml/server';
import { anchorOf, findAnchor, loadNotes, notesContext, notesFile, saveNotes, type Note } from '../vscode/src/notes.ts';

const SOURCE = '<!doctype html>\n<html><body>\n<h1 class="hero">Title</h1>\n<p>One</p>\n<p>Two</p>\n<section id="plans"><p>Plan</p></section>\n</body></html>\n';

function now(source: string) {
  const s = new EditSession(source);
  const infos = elementInfos(s);
  const codeOf = (id: string) => { const e = s.element(id); return s.source.slice(e.start, e.end); };
  const find = (tag: string, text: string) => infos.find((i) => i.tag === tag && i.text === text)!;
  return { s, infos, codeOf, find };
}

describe('notes for the agent', () => {
  it('find their element again by how it looked, when the file was changed around it', () => {
    const before = now(SOURCE);
    const two = before.find('p', 'Two');
    const anchor = anchorOf(two, before.codeOf(two.id));
    // The agent added lines above it, and the heading changed.
    const after = now(SOURCE.replace('<h1 class="hero">Title</h1>', '<h1 class="hero">New title</h1>\n<p>Added</p>\n<p>Added too</p>'));
    expect(after.codeOf(findAnchor(anchor, after)!)).toBe('<p>Two</p>');
  });

  it('an id counts most: the element is found by it though its text changed', () => {
    const before = now(SOURCE);
    const plans = before.infos.find((i) => i.attrs.id === 'plans')!;
    const anchor = anchorOf(plans, before.codeOf(plans.id));
    const after = now(SOURCE.replace('<p>Plan</p>', '<p>Plans for next year</p>'));
    expect(after.infos.find((i) => i.id === findAnchor(anchor, after))?.attrs.id).toBe('plans');
  });

  it('of look-alikes, the one nearest where it was; too unlike, not found', () => {
    const doc = now('<!doctype html>\n<html><body>\n<p>Same</p>\n<p>Other</p>\n<p>Same</p>\n</body></html>\n');
    const second = doc.infos.filter((i) => i.tag === 'p' && i.text === 'Same')[1]!;
    expect(findAnchor({ ...anchorOf(second, doc.codeOf(second.id)), line: 5 }, doc)).toBe(second.id);
    expect(findAnchor({ ...anchorOf(second, doc.codeOf(second.id)), text: 'Gone', html: '<p>Gone</p>' }, doc)).toBeNull();
  });

  it('go to the agent as a list: the words, the element, its code', () => {
    const doc = now(SOURCE);
    const h1 = doc.find('h1', 'Title');
    const note: Note = { note: 'n1', text: 'make it shorter', state: 'waiting', at: 0, anchor: anchorOf(h1, doc.codeOf(h1.id)) };
    const lost: Note = { ...note, note: 'n2', text: 'fix this', anchor: { ...note.anchor, tag: 'table', line: 40 } };
    const text = notesContext('C:\\site\\page.html', [{ note, info: h1, code: doc.codeOf(h1.id) }, { note: lost, info: null, code: null }])!;
    expect(text).toContain('<omnihtml_notes file="C:\\site\\page.html">');
    expect(text).toContain('1. "make it shorter" on <h1 class="hero">, line 3:\n   <h1 class="hero">Title</h1>');
    expect(text).toContain('2. "fix this" on an element no longer found (it was a <table> at line 40)');
    expect(notesContext('x', [])).toBeNull();
  });

  it('are kept apart from the file, by its path', () => {
    const dir = mkdtempSync(join(tmpdir(), 'omni-notes-'));
    const file = notesFile(dir, 'C:\\Site\\Page.html');
    expect(notesFile(dir, 'c:\\site\\page.html')).toBe(file);
    expect(loadNotes(file)).toEqual([]);
    const doc = now(SOURCE);
    const h1 = doc.find('h1', 'Title');
    const notes: Note[] = [{ note: 'n1', text: 'shorter', state: 'held', at: 1, anchor: anchorOf(h1, doc.codeOf(h1.id)) }];
    saveNotes(file, notes);
    expect(loadNotes(file)).toEqual(notes);
    rmSync(dir, { recursive: true, force: true });
  });
});
