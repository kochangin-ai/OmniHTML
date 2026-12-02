import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { EditOp } from '@omnihtml/shared';
import { EditError, EditSession, elementInfos } from '@omnihtml/server';
import { OpenDoc } from '../server/src/docs.ts';
import { patchFor } from '../server/src/patches.ts';
import { normalizeHref, updateStyle } from '../server/src/rich.ts';
import { loadFixtures, rng } from './fixtures.ts';

const idOf = (s: EditSession, tag: string, nth = 0) => s.idAt(s.elements.map((e, i) => [e, i] as const).filter(([e]) => e.tagName === tag)[nth]![1]);

describe('rich text', () => {
  it('rewrites only changed text runs, keeping entities and markup bytes', () => {
    const src = '<p class=x>Hello <b data-k=1>world</b> &amp; more&nbsp;!</p>';
    const s = new EditSession(src);
    s.apply({ kind: 'replace_inline', id: idOf(s, 'p'), html: 'Hi <b data-k="1" data-omni-id="h9">world</b> &amp; more&nbsp;!' });
    expect(s.source).toBe('<p class=x>Hi <b data-k=1>world</b> &amp; more&nbsp;!</p>');
  });

  it('serializes when formatting changes, and sanitizes', () => {
    const s = new EditSession('<p>plain text</p>');
    s.apply({
      kind: 'replace_inline', id: idOf(s, 'p'),
      html: '<b onclick="x()">bold</b> <a href="javascript:alert(1)">bad</a> <a href="example.com">ok</a><div>block</div><br>',
    });
    expect(s.source).toBe('<p><b>bold</b> <a>bad</a> <a href="https://example.com">ok</a>block</p>');
    expect(s.elements.map((e) => e.tagName)).toEqual(['html', 'head', 'body', 'p', 'b', 'a', 'a'].slice(3));
  });

  it('refuses elements with block children', () => {
    const s = new EditSession('<div><p>a</p></div>');
    expect(() => s.apply({ kind: 'replace_inline', id: idOf(s, 'div'), html: 'x' })).toThrow(EditError);
  });

  it('normalizes link addresses', () => {
    expect(normalizeHref('example.com/a')).toBe('https://example.com/a');
    expect(normalizeHref('me@example.com')).toBe('mailto:me@example.com');
    expect(normalizeHref(' java\nscript:alert(1)')).toBeNull();
    expect(normalizeHref('#section')).toBe('#section');
  });
});

describe('styles', () => {
  it('sets, replaces and removes one property, leaving the rest', () => {
    expect(updateStyle('color:red; margin: 0 auto', 'font-size', '18px')).toBe('color:red; margin: 0 auto; font-size: 18px');
    expect(updateStyle('color:red;margin:0', 'color', '#E44D26')).toBe('color: #E44D26; margin:0');
    expect(updateStyle('color:red; background: url("a;b.png")', 'color', null)).toBe('background: url("a;b.png")');
    expect(updateStyle('color:red;', 'color', 'red')).toBe('color:red;');
    expect(() => updateStyle('', 'color', 'red; x: y')).toThrow(EditError);
  });

  it('edits the style attribute in place', () => {
    const s = new EditSession('<h1 id=t style="margin:0">Title</h1>');
    const id = idOf(s, 'h1');
    s.apply({ kind: 'set_style', id, prop: 'color', value: '#E44D26' });
    s.apply({ kind: 'set_style', id, prop: 'font-family', value: '"Space Grotesk", sans-serif' });
    expect(s.source).toBe('<h1 id=t style="margin:0; color: #E44D26; font-family: &quot;Space Grotesk&quot;, sans-serif">Title</h1>');
    s.apply({ kind: 'set_style', id, prop: 'margin', value: null });
    s.apply({ kind: 'set_style', id, prop: 'color', value: null });
    s.apply({ kind: 'set_style', id, prop: 'font-family', value: null });
    expect(s.source).toBe('<h1 id=t>Title</h1>');
  });

  it('merges a slider drag into one undo step', () => {
    const s = new EditSession('<p>x</p>');
    const id = idOf(s, 'p');
    for (const v of ['10px', '12px', '14px']) s.apply({ kind: 'set_style', id, prop: 'font-size', value: v }, { coalesce: `${id}:font-size` });
    expect(s.history).toHaveLength(1);
    s.undo();
    expect(s.source).toBe('<p>x</p>');
  });
});

describe('data blocks', () => {
  it('keeps the block layout', () => {
    const src = '<script type="application/json" id="d">\n  {\n    "a": 1,\n    "list": [1, 2]\n  }\n</script>';
    const s = new EditSession(src);
    s.apply({ kind: 'replace_data', id: idOf(s, 'script'), json: '{"a": 2, "list": [1, 2, 3], "s": "</script>"}' });
    expect(s.source).toBe('<script type="application/json" id="d">\n  {\n    "a": 2,\n    "list": [\n      1,\n      2,\n      3\n    ],\n    "s": "\\u003c/script>"\n  }\n</script>');
    expect(JSON.parse(s.source.replace(/^[^>]*>|<\/script>$/g, ''))).toEqual({ a: 2, list: [1, 2, 3], s: '</script>' });
  });

  it('refuses ordinary scripts and invalid JSON', () => {
    const s = new EditSession('<script>let a = 1</script><script type="application/json">{}</script>');
    expect(() => s.apply({ kind: 'replace_data', id: idOf(s, 'script', 0), json: '{}' })).toThrow(EditError);
    expect(() => s.apply({ kind: 'replace_data', id: idOf(s, 'script', 1), json: '{oops' })).toThrow(/invalid JSON/);
  });
});

describe('undo and redo', () => {
  const fixtures = loadFixtures().filter((f) => !f.name.includes('big-table'));
  it.each(fixtures.map((f, i) => [f.name, f, i] as const))('%s restores every byte', (_, f, seed) => {
    const random = rng(7000 + seed);
    const s = new EditSession(f.source);
    const originalIds = [...s.ids];
    const sources = [s.source];
    for (let attempt = 0; s.history.length < 30 && attempt < 1500; attempt++) {
      const i = Math.floor(random() * s.elements.length);
      const id = s.idAt(i);
      const [info] = elementInfos(s, [i]);
      const r = random();
      const op: EditOp =
        r < 0.25 && info!.can.inline ? { kind: 'replace_inline', id, html: `수정 <b>${attempt}</b>` }
        : r < 0.45 ? { kind: 'set_style', id, prop: 'color', value: `#${(attempt * 99999 % 0xffffff).toString(16).padStart(6, '0')}` }
        : r < 0.6 ? { kind: 'remove', id }
        : r < 0.8 ? { kind: 'duplicate', id }
        : { kind: 'set_attr', id, name: 'title', value: `t${attempt}` };
      try {
        if (s.apply(op)) sources.push(s.source);
      } catch (e) {
        if (!(e instanceof EditError)) throw e;
      }
    }
    expect(s.history.length).toBe(30);
    for (let k = sources.length - 1; k > 0; k--) {
      s.undo();
      expect(s.source).toBe(sources[k - 1]);
    }
    expect(s.source).toBe(f.source);
    expect([...s.ids]).toEqual(originalIds);
    while (s.redo());
    expect(s.source).toBe(sources[sources.length - 1]);
  });
});

describe('structure edits leave no stray whitespace', () => {
  it.each([
    ['indented block', '<main>\n  <h2>A</h2>\n  <p>B</p>\n</main>', 'h2'],
    ['CRLF list', '<ul>\r\n\t<li>a</li>\r\n\t<li>b</li>\r\n</ul>', 'li'],
    ['inline run', '<p><b>x</b> <i>y</i></p>', 'b'],
  ])('%s: duplicate then delete the copy is a no-op', (_, src, tag) => {
    const s = new EditSession(src);
    const copy = s.apply({ kind: 'duplicate', id: idOf(s, tag) })!;
    s.apply({ kind: 'remove', id: copy.id });
    expect(s.source).toBe(src);
  });

  it('moving a line keeps one line per element', () => {
    const s = new EditSession('<ul>\n  <li>a</li>\n  <li>b</li>\n  <li>c</li>\n</ul>');
    s.apply({ kind: 'move', id: idOf(s, 'li', 2), target: idOf(s, 'li', 0), position: 'before' });
    expect(s.source).toBe('<ul>\n  <li>c</li>\n  <li>a</li>\n  <li>b</li>\n</ul>');
  });
});

describe('live patches', () => {
  it('describes each change for the iframe', () => {
    const s = new EditSession('<ul>\n  <li class=a>one</li>\n  <li>two</li>\n</ul>');
    const li = idOf(s, 'li');
    const dup = s.apply({ kind: 'duplicate', id: li })!;
    const p = patchFor(s, dup);
    expect(p).toMatchObject({ kind: 'insert', at: { id: li, position: 'after' } });
    expect((p as { html: string }).html).toBe(`\n  <li class=a data-omni-id="${dup.id}">one</li>`);
    expect(patchFor(s, s.apply({ kind: 'set_style', id: li, prop: 'color', value: 'red' })!)).toEqual({ kind: 'attrs', id: li, attrs: { class: 'a', style: 'color: red' } });
    expect(patchFor(s, s.undo()!)).toEqual({ kind: 'attrs', id: li, attrs: { class: 'a' } });
    expect(patchFor(s, s.undo()!)).toEqual({ kind: 'remove', id: dup.id });
  });
});

describe('saving', () => {
  const dir = mkdtempSync(join(tmpdir(), 'omni-save-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('writes only the edit, backs up, and refuses to overwrite outside changes', () => {
    const file = join(dir, 'doc.html');
    const original = '<!doctype html>\r\n<h1>Title</h1>\r\n<p>Body</p>\r\n';
    writeFileSync(file, original);
    const doc = new OpenDoc(file, join(dir, 'state'));
    const s = doc.session;
    s.apply({ kind: 'replace_inline', id: idOf(s, 'h1'), html: 'New title' });
    expect(doc.state().dirty).toBe(true);
    doc.save();
    expect(readFileSync(file, 'utf8')).toBe(original.replace('Title', 'New title'));
    expect(readdirSync(doc.backupDir)).toHaveLength(1);
    expect(doc.state().dirty).toBe(false);

    // Someone else edits the file while we have unsaved edits.
    s.apply({ kind: 'set_style', id: idOf(s, 'p'), prop: 'color', value: 'red' });
    writeFileSync(file, readFileSync(file, 'utf8').replace('Body', 'Agent body'));
    expect(() => doc.save()).toThrow(/changed on disk/);

    const { skipped } = doc.resolve('reapply');
    expect(skipped).toBe(0);
    doc.save();
    expect(readFileSync(file, 'utf8')).toBe('<!doctype html>\r\n<h1>New title</h1>\r\n<p style="color: red">Agent body</p>\r\n');
    doc.close();
  });

  it('keeps edits in a draft until saved, and brings them back on reopen', () => {
    const file = join(dir, 'draft.html');
    const original = '<h1>Title</h1>\n<p>Body</p>\n';
    writeFileSync(file, original);
    const state = join(dir, 'state-draft');
    const doc = new OpenDoc(file, state);
    doc.session.apply({ kind: 'replace_inline', id: idOf(doc.session, 'h1'), html: 'Draft title' });
    doc.flushDraft();
    expect(readFileSync(file, 'utf8')).toBe(original);
    expect(readFileSync(doc.draftFile, 'utf8')).toContain('Draft title');
    doc.close();

    // A new server (or browser) session finds the draft and restores it.
    const again = new OpenDoc(file, state);
    expect(again.state().dirty).toBe(true);
    expect(again.state().draft.restoredAt).not.toBeNull();
    expect(again.session.source).toContain('Draft title');

    // Discarding goes back to the file and removes the draft.
    again.discard();
    expect(again.session.source).toBe(original);
    expect(existsSync(again.draftFile)).toBe(false);
    again.close();
  });

  it('does not load a draft made on an older version of the file', () => {
    const file = join(dir, 'stale.html');
    writeFileSync(file, '<p>v1</p>');
    const state = join(dir, 'state-stale');
    const doc = new OpenDoc(file, state);
    doc.session.apply({ kind: 'replace_inline', id: idOf(doc.session, 'p'), html: 'mine' });
    doc.flushDraft();
    doc.close();
    writeFileSync(file, '<p>v2 from the agent</p>');
    const again = new OpenDoc(file, state);
    expect(again.state().dirty).toBe(false);
    expect(again.state().draft.staleAt).not.toBeNull();
    again.resolveDraft('restore');
    expect(again.session.source).toBe('<p>mine</p>');
    expect(again.state().dirty).toBe(true);
    again.close();
  });

  it('saves as another file and continues editing there', async () => {
    const { DocStore } = await import('../server/src/docs.ts');
    const store = new DocStore(join(dir, 'state-as'));
    const file = join(dir, 'orig.html');
    writeFileSync(file, '<p>original</p>');
    const doc = store.open(file);
    doc.session.apply({ kind: 'replace_inline', id: idOf(doc.session, 'p'), html: 'edited' });
    const copy = store.saveAs(doc, join(dir, 'copy.html'), false);
    expect(readFileSync(join(dir, 'copy.html'), 'utf8')).toBe('<p>edited</p>');
    expect(readFileSync(file, 'utf8')).toBe('<p>original</p>');
    expect(copy.state().dirty).toBe(false);
    expect(copy.state().canUndo).toBe(true);
    expect(store.get(doc.docId)).toBeUndefined();
    expect(() => store.saveAs(copy, file, false)).toThrow(/already exists/);
    copy.close();
  });

  it('opens files that are not valid UTF-8 read-only', () => {
    const file = join(dir, 'latin1.html');
    writeFileSync(file, Buffer.from([0x3c, 0x70, 0x3e, 0xe9, 0x3c, 0x2f, 0x70, 0x3e]));
    const doc = new OpenDoc(file, join(dir, 'state'));
    expect(doc.state().readOnly).toMatch(/UTF-8/);
    doc.close();
  });
});
