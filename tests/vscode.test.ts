import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ElementInfo, NoteView } from '@omnihtml/shared';
import { activate, deactivate, hookTarget } from '../vscode/src/extension.ts';
import type { HookAnswer } from '../vscode/src/hook-context.ts';
import { notesFile } from '../vscode/src/notes.ts';
import { innermost, offsetInSource, spanInText } from '../vscode/src/sync.ts';
import { commands, fake, FakePanel, Position, Range, TextEditorSelectionChangeKind, Uri, window, workspace, type FakeEditor } from './fake-vscode.ts';

describe('offsets between the source and the code editor', () => {
  const source = '﻿<p id="a">A</p>\n<p id="b">B</p>\n';
  const text = source.slice(1);
  const start = source.indexOf('<p id="b">'), end = source.indexOf('\n', start);

  it('are the same but for the byte order mark the code editor does not show', () => {
    const span = spanInText(text, source, start, end)!;
    expect(text.slice(span.start, span.end)).toBe('<p id="b">B</p>');
    expect(offsetInSource(text, source, span.start)).toBe(start);
  });

  it('after typing in the code editor, the code is found where it went; a cursor waits for a save', () => {
    const edited = `<!-- new -->\n${text}`;
    const span = spanInText(edited, source, start, end)!;
    expect(edited.slice(span.start, span.end)).toBe('<p id="b">B</p>');
    expect(offsetInSource(edited, source, 5)).toBeNull();
  });

  it('of several copies of the same code, takes the nearest', () => {
    const src = '<i>x</i><b><i>x</i></b><i>x</i>';
    expect(spanInText(`--${src}`, src, 23, 31)).toEqual({ start: 25, end: 33 });
  });

  it('the innermost element holds an offset', () => {
    expect(innermost([['body', 0, 100], ['p', 10, 30], ['b', 15, 20]], 16)).toBe('b');
    expect(innermost([['body', 0, 100], ['p', 10, 30]], 30)).toBe('body');
    expect(innermost([['p', 10, 30]], 5)).toBeNull();
  });
});

describe('the VS Code extension', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'omni-vscode-'));
  const file = join(tmp, 'page.html');
  // With a byte order mark, which the code editor does not show.
  writeFileSync(file, '﻿<!doctype html>\n<html><head><style>\n#two { color: red }\np { margin: 0 }\n</style></head><body>\n<main id="m">\n  <p id="one">One</p>\n  <p id="two">Two <b>bold</b></p>\n  <section id="box"><p id="three">Three</p></section>\n</main>\n</body></html>\n');
  let editor: FakeEditor, tab: FakePanel, docId = '';
  /** Element ids by their id attribute, or tag. */
  const ids = new Map<string, string>();
  const until = async (ok: () => boolean) => { for (let i = 0; i < 150 && !ok(); i++) await new Promise((r) => setTimeout(r, 20)); return ok(); };
  const rest = () => new Promise((r) => setTimeout(r, 250));
  const pick = (webview = tab.webview, ...names: string[]) => webview.send({ type: 'omni-embed:select', docId, ids: names.map((n) => ids.get(n)) });
  /** Ask the extension as Claude Code's HTTP hook does before a message: from a conversation, in a folder. */
  const turnOf = async (session: string, cwd = tmp) => {
    const target = (await hookTarget())!;
    const r = await fetch(target.url, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-OmniHTML-Token': target.token },
      body: JSON.stringify({ session_id: session, cwd, hook_event_name: 'UserPromptSubmit', prompt: 'make it red' }),
    });
    // Nothing to add: an empty answer.
    const text = await r.text();
    return text ? (JSON.parse(text) as HookAnswer).hookSpecificOutput.additionalContext : null;
  };

  beforeAll(async () => {
    activate({ extensionPath: tmp, globalStorageUri: { fsPath: join(tmp, 'state') }, subscriptions: [] } as never);
    editor = await window.showTextDocument(Uri.file(file));
    await commands.executeCommand('omnihtml.open');
    tab = fake.panels[0]!;
    await until(() => tab.webview.html.includes('/studio/'));
    const [, ui, id] = /src="(http:\/\/localhost:\d+)\/studio\/\?doc=([0-9a-f]+)&embed=vscode"/.exec(tab.webview.html) ?? [];
    docId = id!;
    const doc = await (await fetch(`${ui}/api/doc/${docId}`)).json() as { elements: ElementInfo[] };
    for (const e of doc.elements) ids.set(e.attrs.id ?? e.tag, e.id);
  });
  afterAll(async () => {
    await deactivate();
    rmSync(tmp, { recursive: true, force: true });
  });

  it('opens the editor beside the code, served from the extension', () => {
    expect(tab.title).toBe('Visual · page.html');
    expect(ids.has('two') && ids.has('b')).toBe(true);
  });

  it("is an editor of HTML files too (Reopen Editor With…): the same editor in the file's own tab, its code beside", async () => {
    const provider = fake.customEditors.get('omnihtml.editor')!;
    const own = new FakePanel('page.html');
    await provider.resolveCustomTextEditor({ uri: Uri.file(file) }, own);
    expect(own.webview.html).toContain(`?doc=${docId}&embed=vscode`);
    own.active = true;
    fake.active = undefined;
    await commands.executeCommand('omnihtml.showCode');
    expect(window.activeTextEditor?.document.uri.fsPath).toBe(file);
    own.active = false;
    own.dispose();
    // Only files on disk.
    const other = new FakePanel('Untitled-1');
    await provider.resolveCustomTextEditor({ uri: { scheme: 'untitled', fsPath: 'Untitled-1', toString: () => 'untitled:Untitled-1' } }, other);
    expect(other.webview.html).toContain('Only HTML files on disk');
  });

  it("passes VS Code's theme on to the editor in its frame (the frame is another page)", () => {
    expect(tab.webview.html).toContain("kinds.contains('vscode-dark')");
    expect(tab.webview.html).toContain("if (msg.type === 'omni-embed:theme') tellTheme();");
  });

  it('selects the code of what is picked', async () => {
    fake.focus.length = 0;
    pick(tab.webview, 'two');
    expect(await until(() => editor.selected !== '')).toBe(true);
    expect(editor.selected).toBe('<p id="two">Two <b>bold</b></p>');
    // Active for a moment for Claude Code's chat, then back to the visual editor.
    expect(fake.focus).toEqual(['code', 'visual']);
  });

  it('selects several, the main one first', async () => {
    pick(tab.webview, 'three', 'one');
    await until(() => editor.selected.startsWith('<p id="three">'));
    expect(editor.selections.map((s) => editor.document.text.slice(s.start.offset, s.end.offset))).toEqual(['<p id="three">Three</p>', '<p id="one">One</p>']);
  });

  it('ignores a selection in another document', async () => {
    tab.webview.send({ type: 'omni-embed:select', docId: 'ffffffff', ids: [ids.get('one')] });
    await rest();
    expect(editor.selected).toBe('<p id="three">Three</p>');
  });

  const cssRule = (text: string) => ({ sheet: ids.get('style')!, kind: 'style' as const, text, nth: 0, media: [], state: null });
  const pieces = () => editor.selections.map((s) => editor.document.text.slice(s.start.offset, s.end.offset));

  const both = (...rules: string[]) => tab.webview.send({ type: 'omni-embed:select', docId, ids: [ids.get('two')], rules: rules.map(cssRule), html: true });
  /** The code editor shows these lines (1-based). */
  const showLines = (from: number, to: number) => {
    const lines = editor.document.text.split('\n'), at = (l: number) => lines.slice(0, l - 1).join('\n').length + (l > 1 ? 1 : 0);
    editor.visibleRanges = [new Range(new Position(at(from)), new Position(at(to)))];
  };

  it('with HTML and CSS both, selects them all; the main selection is in the part the code was looked at in', async () => {
    showLines(6, 10);
    both('#two', 'p');
    expect(await until(() => editor.selected.startsWith('<p id="two">'))).toBe(true);
    expect(pieces()).toEqual(['<p id="two">Two <b>bold</b></p>', '#two { color: red }', 'p { margin: 0 }']);
    // Looking at the style sheet: the rules come first.
    showLines(2, 5);
    both('p', '#two');
    expect(await until(() => editor.selected.startsWith('p {'))).toBe(true);
    expect(pieces()).toEqual(['p { margin: 0 }', '#two { color: red }', '<p id="two">Two <b>bold</b></p>']);
    editor.visibleRanges = [];
  });

  /** What the hook tells of the pick: the element and each rule, with its lines and code. */
  const told = (text: string) => [...text.matchAll(/^(?:The picked element, (the <\w+> element), )?(line \d+(?: to \d+)?)(?: of .+?)?(?:, (.+?))?:\n(.*)$/gm)].map((m) => m.slice(1).filter(Boolean));

  it("tells Claude Code's hook the picked element and its rules, each with its lines, once in each conversation", async () => {
    const text = (await turnOf('s1'))!;
    expect(text).toContain(`<omnihtml_pick file="${file}">`);
    expect(text).toContain(`line 8 of ${file}:`);
    expect(told(text)).toEqual([
      ['the <p> element', 'line 8', '<p id="two">Two <b>bold</b></p>'],
      ['line 4', 'p', 'p { margin: 0 }'],
      ['line 3', '#two', '#two { color: red }'],
    ]);
    expect(await turnOf('s1')).toBeNull();
    expect(await turnOf('s2')).toContain('line 8 of');
    // Claude Code working in another folder.
    expect(await turnOf('s3', join(tmp, 'elsewhere'))).toBeNull();
  });

  it('with CSS only, shows only the rules in the code, but still tells the agent which element they are for', async () => {
    tab.webview.send({ type: 'omni-embed:select', docId, ids: [ids.get('two')], rules: [{ ...cssRule('#two'), reach: 1 }, { ...cssRule('p'), reach: 3 }], html: false });
    expect(await until(() => pieces().length === 2)).toBe(true);
    expect(pieces()).toEqual(['#two { color: red }', 'p { margin: 0 }']);
    expect(told((await turnOf('s4'))!)).toEqual([
      ['the <p> element', 'line 8', '<p id="two">Two <b>bold</b></p>'],
      ['line 3', '#two, drawing this element only', '#two { color: red }'],
      ['line 4', 'p, shared: it draws 3 elements of the page', 'p { margin: 0 }'],
    ]);
  });

  it('tells the editor whether the picked code goes to the agent, and that it cannot without a folder or Claude Code', async () => {
    tab.webview.posted.length = 0;
    tab.webview.send({ type: 'omni-embed:attach', docId });
    expect(await until(() => tab.webview.posted.length > 0)).toBe(true);
    expect(tab.webview.posted).toEqual([{ type: 'omni-embed:attach', on: false, can: false }]);
  });

  it('a cursor put in a style sheet picks nothing: nothing there is on screen', async () => {
    tab.webview.posted.length = 0;
    fake.moveCursor(editor, editor.document.text.indexOf('color: red'), TextEditorSelectionChangeKind.Mouse);
    await rest();
    expect(tab.webview.posted).toEqual([]);
  });

  it('picks the element the cursor is in when the user moves it', async () => {
    tab.webview.posted.length = 0;
    fake.moveCursor(editor, editor.document.text.indexOf('bold'), TextEditorSelectionChangeKind.Mouse);
    expect(await until(() => tab.webview.posted.length > 0)).toBe(true);
    expect(tab.webview.posted).toEqual([{ type: 'omni-embed:select', id: ids.get('b') }]);
    // The code is what is worked on now: its own selection tells the chat.
    expect(await turnOf('s5')).toBeNull();
  });

  it('but not when the selection was set from code', async () => {
    tab.webview.posted.length = 0;
    fake.moveCursor(editor, editor.document.text.indexOf('Three'));
    await rest();
    expect(tab.webview.posted).toEqual([]);
  });

  it('after typing in the code, still finds what is picked; the cursor waits for a save', async () => {
    const saved = editor.document.text;
    editor.document.text = `<!-- typed -->\n${saved}`;
    pick(tab.webview, 'one');
    await until(() => editor.selected.startsWith('<p id="one">'));
    expect(editor.selected).toBe('<p id="one">One</p>');
    tab.webview.posted.length = 0;
    fake.moveCursor(editor, editor.document.text.indexOf('Two'), TextEditorSelectionChangeKind.Keyboard);
    await rest();
    expect(tab.webview.posted).toEqual([]);
    editor.document.text = saved;
  });

  it('in the panel, the code editor stays the active one', async () => {
    await commands.executeCommand('omnihtml.openInPanel');
    const view = fake.resolved.get('omnihtml.panel')!;
    expect(await until(() => view.html.includes(`?doc=${docId}&`))).toBe(true);
    fake.focus.length = 0;
    pick(view, 'three');
    expect(await until(() => editor.selected.startsWith('<p id="three">'))).toBe(true);
    expect(fake.focus).toEqual([]);
  });

  it("sets its hook in the folder's own Claude Code settings, keeping what is there, and takes it out again", async () => {
    const folder = join(tmp, 'site');
    const settings = join(folder, '.claude', 'settings.local.json');
    mkdirSync(join(folder, '.claude'), { recursive: true });
    const other = { matcher: '', hooks: [{ type: 'command', command: 'echo hi' }] };
    // An earlier version's hook ran a script with node: it makes way.
    const older = { hooks: [{ type: 'command', command: 'node "C:/Users/me/storage/omnihtml-claude-hook.cjs"', timeout: 5 }] };
    writeFileSync(settings, JSON.stringify({ permissions: { allow: ['Bash(ls)'] }, hooks: { UserPromptSubmit: [other, older] } }));
    workspace.workspaceFolders = [{ uri: Uri.file(folder) }];
    await commands.executeCommand('omnihtml.connectClaude');
    await commands.executeCommand('omnihtml.connectClaude');
    const on = JSON.parse(readFileSync(settings, 'utf8')) as { permissions: object; hooks: { UserPromptSubmit: { hooks: object[] }[] } };
    expect(on.permissions).toEqual({ allow: ['Bash(ls)'] });
    // Set twice, there once: an HTTP hook to this window, which Claude Code sends itself (nothing to run).
    expect(on.hooks.UserPromptSubmit).toHaveLength(2);
    expect(on.hooks.UserPromptSubmit[0]).toEqual(other);
    const target = (await hookTarget())!;
    expect(target.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/omnihtml\/user-prompt$/);
    expect(on.hooks.UserPromptSubmit[1]!.hooks).toEqual([{ type: 'http', url: target.url, headers: { 'X-OmniHTML-Token': target.token }, timeout: 5 }]);
    // Kept for the next start of VS Code, so the hook stays as it is set.
    expect(readFileSync(join(tmp, 'state', 'hook-token'), 'utf8')).toBe(target.token);
    // Without the token, or elsewhere, nothing.
    expect((await fetch(target.url, { method: 'POST', body: '{}' })).status).toBe(403);
    expect((await fetch(target.url.replace('/user-prompt', '/other'), { method: 'POST', headers: { 'X-OmniHTML-Token': target.token }, body: '{}' })).status).toBe(403);
    await commands.executeCommand('omnihtml.disconnectClaude');
    expect(JSON.parse(readFileSync(settings, 'utf8'))).toEqual({ permissions: { allow: ['Bash(ls)'] }, hooks: { UserPromptSubmit: [other] } });
    workspace.workspaceFolders = undefined;
  });

  it('the switch in the editor sets the hook and takes it out, quietly but for when to expect it', async () => {
    workspace.workspaceFolders = [{ uri: Uri.file(tmp) }];
    fake.commands.set('claude-vscode.insertAtMention', () => undefined);
    const settings = join(tmp, '.claude', 'settings.local.json');
    tab.webview.posted.length = 0;
    fake.notices.length = 0;
    tab.webview.send({ type: 'omni-embed:attach', docId, on: true });
    expect(await until(() => tab.webview.posted.length > 0)).toBe(true);
    expect(tab.webview.posted).toEqual([{ type: 'omni-embed:attach', on: true, can: true }]);
    expect(readFileSync(settings, 'utf8')).toContain('/omnihtml/user-prompt');
    expect(fake.notices.some((n) => n.includes('Start a new Claude Code conversation'))).toBe(true);
    tab.webview.posted.length = 0;
    fake.notices.length = 0;
    tab.webview.send({ type: 'omni-embed:attach', docId, on: false });
    expect(await until(() => tab.webview.posted.length > 0)).toBe(true);
    expect(tab.webview.posted).toEqual([{ type: 'omni-embed:attach', on: false, can: true }]);
    expect(readFileSync(settings, 'utf8')).not.toContain('/omnihtml/user-prompt');
    expect(fake.notices).toEqual([]);
    fake.commands.delete('claude-vscode.insertAtMention');
    workspace.workspaceFolders = undefined;
  });

  it('with the hook set, marks the pieces instead of selecting them: the chat would attach the first one again', async () => {
    workspace.workspaceFolders = [{ uri: Uri.file(tmp) }];
    await commands.executeCommand('omnihtml.connectClaude');
    fake.focus.length = 0;
    both('#two', 'p');
    expect(await until(() => editor.marked.length === 3)).toBe(true);
    // Nothing for the chat to see in the code: the focus stays in the visual editor.
    expect(fake.focus).toEqual([]);
    expect(editor.marked).toEqual(['<p id="two">Two <b>bold</b></p>', '#two { color: red }', 'p { margin: 0 }']);
    // Only a cursor, before the first piece: the chat hears which file is open, no lines.
    expect(editor.selections).toHaveLength(1);
    expect(editor.selection.isEmpty && editor.selection.start.offset === editor.document.text.indexOf('<p id="two">')).toBe(true);
    expect(told((await turnOf('s6'))!)).toHaveLength(3);
    // Worked on in the code: the marks go with what was left for the hook.
    fake.moveCursor(editor, editor.document.text.indexOf('One'), TextEditorSelectionChangeKind.Mouse);
    expect(editor.marked).toEqual([]);
    expect(await turnOf('s7')).toBeNull();
    await commands.executeCommand('omnihtml.disconnectClaude');
    // Without it, selected again, and the code editor made active for a moment.
    fake.focus.length = 0;
    tab.webview.send({ type: 'omni-embed:select', docId, ids: [ids.get('two')], rules: [cssRule('#two')], html: false });
    expect(await until(() => editor.selected === '#two { color: red }')).toBe(true);
    expect(editor.marked).toEqual([]);
    expect(await until(() => fake.focus.join() === 'code,visual')).toBe(true);
    workspace.workspaceFolders = undefined;
  });

  it('keeps the notes left on elements apart from the file, and sends the waiting ones with the next message, once', async () => {
    const latest = () => tab.webview.posted.filter((m) => (m as { type: string }).type === 'omni-embed:notes').at(-1) as { notes: NoteView[] } | undefined;
    const ask = (m: object = {}) => tab.webview.send({ type: 'omni-embed:notes', docId, ...m });
    tab.webview.posted.length = 0;
    ask({ add: { id: ids.get('one'), text: 'make it bold' } });
    expect(await until(() => latest()?.notes.length === 1)).toBe(true);
    ask({ add: { id: ids.get('three'), text: 'say more' } });
    expect(await until(() => latest()?.notes.length === 2)).toBe(true);
    const [one, three] = latest()!.notes;
    expect([one!.text, one!.state, one!.id, one!.where]).toEqual(['make it bold', 'waiting', ids.get('one'), '<p> line 7']);
    // Held back, it stays.
    ask({ edit: { note: three!.note, held: true } });
    expect(await until(() => latest()?.notes[1]?.state === 'held')).toBe(true);
    const text = (await turnOf('n1'))!;
    expect(text).toContain(`<omnihtml_notes file="${file}">`);
    expect(text).toContain('1. "make it bold" on <p id="one">, line 7:\n   <p id="one">One</p>');
    expect(text).not.toContain('say more');
    expect(await until(() => latest()?.notes[0]?.state === 'sent')).toBe(true);
    // Told once.
    expect(await turnOf('n1')).toBeNull();
    // Kept apart from the file.
    expect(readFileSync(file, 'utf8')).not.toContain('make it bold');
    expect((JSON.parse(readFileSync(notesFile(join(tmp, 'state'), file), 'utf8')) as { text: string; state: string }[]).map((n) => [n.text, n.state])).toEqual([['make it bold', 'sent'], ['say more', 'held']]);
    // The agent changes the element: the note is done.
    const ui = /src="(http:\/\/localhost:\d+)/.exec(tab.webview.html)![1];
    await fetch(`${ui}/api/doc/${docId}/op`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op: { kind: 'replace_text', id: ids.get('one'), text: 'One, bolder' } }) });
    ask();
    expect(await until(() => latest()?.notes[0]?.state === 'done')).toBe(true);
    ask({ remove: three!.note });
    expect(await until(() => latest()?.notes.length === 1)).toBe(true);
  });

  // Last: it changes the file, which the code editor here does not read again.
  it('tells the hook what the user changed by hand since the last message, saving it into the file first', async () => {
    fake.moveCursor(editor, editor.document.text.indexOf('One'), TextEditorSelectionChangeKind.Mouse);
    await turnOf('e0');
    const ui = /src="(http:\/\/localhost:\d+)/.exec(tab.webview.html)![1];
    const op = await fetch(`${ui}/api/doc/${docId}/op`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op: { kind: 'replace_text', id: ids.get('three'), text: 'Three, retyped' } }) });
    expect(op.ok).toBe(true);
    expect(readFileSync(file, 'utf8')).not.toContain('retyped');
    const text = (await turnOf('e1'))!;
    expect(text).toContain(`<omnihtml_user_edits file="${file}">`);
    expect(text).toContain('the changes are saved in the file. Keep them unless asked to change them.');
    expect(text).toMatch(/1\. Edited text: <p>[^\n]*, now at line 9\n   before: .*>Three<\/p>\n   after:  .*>Three, retyped<\/p>/);
    // Saved before the agent reads the file.
    expect(readFileSync(file, 'utf8')).toContain('<p id="three">Three, retyped</p>');
    // Told once: the next message has nothing new.
    expect(await turnOf('e2')).toBeNull();
  });
});
