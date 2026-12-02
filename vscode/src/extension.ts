// OmniHTML in VS Code (proof of concept): the visual editor next to the code. Picking an element
// there selects its code (its HTML, or a CSS rule it is drawn with) in the code editor, so whatever
// reads that selection (Claude Code among them) gets what was picked; moving the cursor in the code
// selects the element it is in. Claude Code's chat attaches the main selection only, so a hook of
// its own asks here before each message, and is told every piece picked and what was changed by
// hand (see hook-context.ts, human-edits.ts).
// The editor itself is the OmniHTML app, served from here and shown in a webview.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer, type Server } from 'node:http';
import { createServer, type AddressInfo } from 'node:net';
import { basename, dirname, join } from 'node:path';
import * as vscode from 'vscode';
import { cssRuleInSource, cssRuleLabel, type CssRuleRef, type ElementId, type ElementInfo, type EmbedFromHost, type EmbedToHost, type NoteView } from '@omnihtml/shared';
import { createApp, DocStore, elementInfos, type App, type EditSession } from '@omnihtml/server';
import { HOOK_PATH, hookAnswer, inside, pickedContext, preferredPort, type PickedCode, type TurnRequest } from './hook-context.ts';
import { editsContext, markOf, type Mark } from './human-edits.ts';
import { anchorOf, findAnchor, loadNotes, notesContext, notesFile, saveNotes, type Note } from './notes.ts';
import { innermost, offsetInSource, spanInText, type Span } from './sync.ts';
import { page } from './webview.ts';

/** The standalone app takes 5317. */
const PORT = 5318;

let context: vscode.ExtensionContext;
let running: Promise<{ app: App; store: DocStore }> | null = null;
const visuals = new Set<Visual>();

/** The app, started on first use. */
function server(): Promise<{ app: App; store: DocStore }> {
  running ??= (async () => {
    const dist = join(context.extensionPath, 'dist');
    // Its own recent files, drafts and backups, apart from the standalone app's.
    const store = new DocStore(context.globalStorageUri.fsPath);
    const app = await createApp({ port: await freePort(PORT), store, sdkFile: join(dist, 'omni-sdk.js'), clientDir: join(dist, 'client') });
    await app.listen();
    return { app, store };
  })();
  running.catch(() => { running = null; });
  return running;
}

/** The port asked for, or any free one when that is taken. */
function freePort(want: number): Promise<number> {
  const free = (port: number) => new Promise<number>((ok, fail) => {
    const probe = createServer();
    probe.once('error', fail);
    probe.listen(port, '127.0.0.1', () => {
      const got = (probe.address() as { port: number }).port;
      probe.close(() => ok(got));
    });
  });
  return free(want).catch(() => free(0));
}

/** The visual editor as an editor of HTML files (package.json, customEditors). */
const EDITOR = 'omnihtml.editor';

/** A command of Claude Code's: there is one when it is installed. */
const CLAUDE = 'claude-vscode.insertAtMention';

/** Elements never on screen. */
const UNSEEN = new Set(['head', 'title', 'meta', 'link', 'base', 'style', 'script', 'template', 'noscript']);

const isHtml = (uri: vscode.Uri | undefined): uri is vscode.Uri => !!uri && uri.scheme === 'file' && /\.html?$/i.test(uri.fsPath);

/** The HTML file in front: the one given, or the active editor's, or one in view. */
function htmlFile(given?: vscode.Uri): vscode.Uri | undefined {
  if (isHtml(given)) return given;
  const active = vscode.window.activeTextEditor?.document.uri;
  if (isHtml(active)) return active;
  return vscode.window.visibleTextEditors.map((e) => e.document.uri).find(isHtml);
}

const notice = (text: string) => vscode.window.setStatusBarMessage(`OmniHTML: ${text}`, 5000);

/** One visual editor, in an editor tab or in the panel, showing one HTML file. */
class Visual {
  readonly webview: vscode.Webview;
  /** The editor tab it is in; null in the panel. */
  readonly tab: vscode.WebviewPanel | null;
  uri: vscode.Uri | null = null;
  /** What is picked now, for the hook; null when nothing is, or the code's cursor moved since. */
  picked: PickedCode | null = null;
  /** When it was picked (or let go): of two editors on one file, the later is told. */
  pickedAt = 0;
  #docId = '';
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(webview: vscode.Webview, tab: vscode.WebviewPanel | null) {
    this.webview = webview;
    this.tab = tab;
    webview.options = { enableScripts: true };
    webview.onDidReceiveMessage((msg: EmbedToHost) => {
      if (msg?.docId !== this.#docId) return;
      if (msg.type === 'omni-embed:select' && Array.isArray(msg.ids)) void this.selectInCode(msg.ids, msg.rules, msg.html !== false);
      else if (msg.type === 'omni-embed:attach') {
        // The switch tells the editors once the hook is set (or taken out).
        void (typeof msg.on === 'boolean' ? setHook(msg.on, false) : Promise.resolve()).then(() => { for (const v of visuals) void v.tellAttach(); });
      } else if (msg.type === 'omni-embed:notes') void changeNotes(this, msg);
    });
  }

  /** Tell the editor whether the picked code goes to the agent, and whether it could. */
  async tellAttach(): Promise<void> {
    if (!this.uri) return;
    const can = !!folderOf(this.uri) && (await vscode.commands.getCommands(true)).includes(CLAUDE);
    void this.webview.postMessage({ type: 'omni-embed:attach', on: hookTells(this.uri), can } satisfies EmbedFromHost);
  }

  get docId(): string {
    return this.#docId;
  }

  async show(uri: vscode.Uri): Promise<void> {
    const { app, store } = await server();
    const doc = store.open(uri.fsPath);
    if (doc.docId === this.#docId) return;
    this.uri = uri;
    this.#docId = doc.docId;
    // Edits made from here on are the user's to tell of.
    if (told.get(doc.docId)?.session !== doc.session) told.set(doc.docId, markOf(doc.session));
    if (this.tab) this.tab.title = `Visual · ${basename(uri.fsPath)}`;
    this.webview.html = page(app.uiOrigin, doc.docId);
  }

  /** Gone: what it picked is no longer to tell. */
  close(): void {
    this.#unmark();
    this.picked = null;
  }

  /** Keep what is picked for the hook; no elements: nothing is. */
  #leave(elements: PickedCode['elements'], rules: PickedCode['rules'] = []): void {
    this.picked = elements.length && this.uri ? { key: randomBytes(6).toString('hex'), file: this.uri.fsPath, elements, rules } : null;
    this.pickedAt = Date.now();
  }

  /**
   * Where the code is in the code editor: the CSS rules and the elements' HTML, and whether the code
   * editor was looking at the style sheet (the part it looked at comes first, to be scrolled to).
   */
  async #spans(editor: vscode.TextEditor, ids: string[], rules: CssRuleRef[]) {
    type Piece<T> = Span & T;
    const none = { css: [] as Piece<{ ref: CssRuleRef }>[], html: [] as Piece<{ tag: string }>[], inSheet: false };
    const s = (await server()).store.get(this.#docId)?.session;
    if (!s) return none;
    const text = editor.document.getText();
    const css = rules.flatMap((ref) => {
      const at = s.has(ref.sheet) ? cssRuleInSource(s.source, s.element(ref.sheet), ref) : null;
      const span = at && spanInText(text, s.source, at.start, at.end);
      return span ? [{ ...span, ref }] : [];
    });
    const html = ids.filter((id) => s.has(id)).flatMap((id) => {
      const e = s.element(id), span = spanInText(text, s.source, e.start, e.end);
      return span ? [{ ...span, tag: e.tagName }] : [];
    });
    const seen = editor.visibleRanges[0];
    const mid = seen && offsetInSource(text, s.source, (editor.document.offsetAt(seen.start) + editor.document.offsetAt(seen.end)) >> 1);
    const inSheet = mid != null && s.elements.some((e) => e.tagName === 'style' && e.start <= mid && mid < e.end);
    return { css, html, inSheet };
  }

  /**
   * Show the elements' code in the code editor (their HTML, their CSS rules, or both), and leave
   * the elements and the rules shown for Claude Code's hook (the elements even when only their CSS
   * is shown: they are what the message is about). With the hook set, the pieces are marked, not
   * selected: the chat would attach the main selection again, so the cursor waits before the first
   * piece, and the focus stays here. Without it they are selected, as a Ctrl+drag would, and the
   * chat attaches the first one.
   */
  async selectInCode(ids: string[], rules: CssRuleRef[] = [], withHtml = true): Promise<void> {
    if (!this.uri) return;
    if (!ids.length) { this.#unmark(); this.#leave([]); return; }
    const editor = await this.#codeEditor();
    const { css, html, inSheet } = await this.#spans(editor, ids, rules);
    const spans: Span[] = !withHtml ? css : inSheet || !html.length ? [...css, ...html] : [...html, ...css];
    if (!spans.length) { this.#unmark(); this.#leave([]); notice('the code was edited and the element is not found in it. Save the file to bring the two together.'); return; }
    const text = editor.document.getText();
    const piece = (sp: Span) => ({ startLine: lineAt(text, sp.start), endLine: lineAt(text, Math.max(sp.start, sp.end - 1)), text: text.slice(sp.start, sp.end) });
    this.#leave(
      html.map((sp) => ({ ...piece(sp), tag: sp.tag })),
      css.map((sp) => ({ ...piece(sp), rule: cssRuleLabel(sp.ref), ...(sp.ref.reach ? { reach: sp.ref.reach } : {}) })),
    );
    const pos = (offset: number) => editor.document.positionAt(offset);
    const hooked = hookTells(this.uri);
    if (hooked) {
      editor.selections = [new vscode.Selection(pos(spans[0]!.start), pos(spans[0]!.start))];
      editor.setDecorations(marks(), spans.map((sp) => new vscode.Range(pos(sp.start), pos(sp.end))));
    } else {
      editor.selections = spans.map((sp) => new vscode.Selection(pos(sp.start), pos(sp.end)));
      editor.setDecorations(marks(), []);
    }
    editor.revealRange(new vscode.Range(pos(spans[0]!.start), pos(spans[0]!.end)), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
    // A chat that reads only the active editor's selection (Claude Code's) does not see the change
    // while this tab is the active one. Make the code editor active for a moment, then come back.
    // With the hook set there is nothing for it to see: the hook tells every piece, and a selection
    // the chat still holds goes with one message at most.
    if (this.tab && !hooked && vscode.workspace.getConfiguration('omnihtml').get<boolean>('handOffFocus', true)) {
      await vscode.window.showTextDocument(editor.document, { viewColumn: editor.viewColumn, preserveFocus: false });
      this.tab.reveal(this.tab.viewColumn, false);
    }
  }

  /** The code's cursor moved: select the element it is in, once it rests. */
  followCode(editor: vscode.TextEditor): void {
    // The code is what is being worked on now: its own selection tells the chat.
    this.#unmark();
    this.#leave([]);
    clearTimeout(this.#timer);
    this.#timer = setTimeout(async () => {
      const s = (await server()).store.get(this.#docId)?.session;
      if (!s) return;
      const at = offsetInSource(editor.document.getText(), s.source, editor.document.offsetAt(editor.selection.start));
      // Edited in the code editor: offsets differ until it is saved.
      if (at === null) return;
      const id = innermost(s.elements.map((e, i) => [s.idAt(i), e.start, e.end] as const), at);
      // In a style sheet or a script (a CSS rule picked from the page, say): nothing on screen to pick.
      if (id && !UNSEEN.has(s.element(id).tagName)) void this.webview.postMessage({ type: 'omni-embed:select', id } satisfies EmbedFromHost);
    }, 120);
  }

  /** Take the marks of the picked pieces off the code. */
  #unmark(): void {
    const uri = this.uri?.toString();
    for (const e of vscode.window.visibleTextEditors) if (e.document.uri.toString() === uri) e.setDecorations(marks(), []);
  }

  /** The code editor showing the file, opened beside if none is. */
  async #codeEditor(): Promise<vscode.TextEditor> {
    const uri = this.uri!.toString();
    const shown = vscode.window.visibleTextEditors.find((e) => e.document.uri.toString() === uri);
    if (shown) return shown;
    const column = this.tab?.viewColumn === vscode.ViewColumn.One ? vscode.ViewColumn.Two : vscode.ViewColumn.One;
    return vscode.window.showTextDocument(this.uri!, { viewColumn: column, preserveFocus: true, preview: false });
  }
}

/** 1-based line an offset is on. */
const lineAt = (text: string, offset: number) => text.slice(0, offset).split('\n').length;

// ---------------------------------------------------------------- Claude Code: what the user did
// Claude Code's UserPromptSubmit hook asks here before each message: an HTTP hook, which Claude Code
// sends itself, so nothing else has to be installed (no Node.js, no script). It is set in the folder's
// own .claude/settings.local.json, which is not shared, and answered on 127.0.0.1 only, to a token.

/** Each document as the agent was last told of it. */
const told = new Map<string, Mark>();
/** Picks each conversation was told of: "conversation|pick". */
const sentPicks = new Set<string>();
/** Where the hook reaches this window, once it listens. */
interface Agent { server: Server; url: string; token: string }
let agent: Agent | null = null;
let agentReady: Promise<Agent | null> = Promise.resolve(null);

/**
 * The token the hook sends: kept in the extension's storage, so the hook set in a folder stays the same
 * from one start of VS Code to the next.
 */
function hookToken(): string {
  const file = join(context.globalStorageUri.fsPath, 'hook-token');
  try {
    const kept = readFileSync(file, 'utf8').trim();
    if (/^[0-9a-f]{48}$/.test(kept)) return kept;
  } catch { /* a new one */ }
  const token = randomBytes(24).toString('hex');
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, token);
  } catch { /* this start only */ }
  return token;
}

/** Listen for the hook: on the folder's own port when it is free, so the hook's address stays the same. */
function startAgent(): void {
  const token = hookToken();
  const http = createHttpServer((req, res) => {
    if (req.method !== 'POST' || req.url !== HOOK_PATH || req.headers['x-omnihtml-token'] !== token) { res.writeHead(403).end(); return; }
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (c: string) => { body += c; if (body.length > 1_000_000) req.destroy(); });
    req.on('end', () => {
      let ask: TurnRequest = {};
      try { ask = JSON.parse(body) as TurnRequest; } catch { /* asked for nothing in particular */ }
      turn(ask).then(
        // Nothing to tell: an empty answer, which Claude Code reads as nothing to add.
        (told) => res.writeHead(200, { 'Content-Type': 'application/json' }).end(told ? JSON.stringify(hookAnswer(told)) : ''),
        () => res.writeHead(500).end(),
      );
    });
  });
  const first = preferredPort(vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '');
  agentReady = new Promise<Agent | null>((done) => {
    const listen = (port: number, tries: number) => {
      http.once('error', () => (tries > 0 ? listen(port + 1, tries - 1) : port !== 0 ? listen(0, 0) : done(null)));
      http.listen(port, '127.0.0.1', () => {
        const ready: Agent = { server: http, url: `http://127.0.0.1:${(http.address() as AddressInfo).port}${HOOK_PATH}`, token };
        agent = ready;
        refreshHook();
        done(ready);
      });
    };
    listen(first, 8);
  });
}

/**
 * Before a message from the folder Claude Code works in: save what was edited in the visual editors
 * there (the agent reads the file), and say what the user changed by hand since the last message, the
 * notes left waiting, and what is picked now. A pick is told once in each conversation, a note once.
 */
async function turn(ask: TurnRequest): Promise<string | null> {
  const store = (await running?.catch(() => null))?.store;
  if (!store) return null;
  const here = [...visuals].filter((v) => v.uri && (!ask.cwd || inside(v.uri.fsPath, ask.cwd)));
  const parts: string[] = [];
  const done = new Set<string>();
  for (const v of here) {
    const doc = store.get(v.docId);
    if (!doc || done.has(v.docId)) continue;
    done.add(v.docId);
    let saved = true;
    if (doc.dirty) try { doc.save(); } catch { saved = false; }
    const mark = told.get(v.docId);
    const text = mark && editsContext(v.uri!.fsPath, mark, doc.session, saved);
    told.set(v.docId, markOf(doc.session));
    if (text) parts.push(text);
  }
  // The waiting notes of each file go along, once.
  for (const path of new Set(here.map((v) => v.uri!.fsPath))) {
    const doc = store.get(here.find((v) => v.uri!.fsPath === path)!.docId);
    if (!doc) continue;
    const going = placeNotes(path, doc.session).filter((p) => p.note.state === 'waiting');
    const text = notesContext(path, going);
    if (!text) continue;
    for (const p of going) { p.note.state = 'sent'; p.note.sentCode = p.code ?? undefined; }
    keepNotes(path);
    void tellNotes(path);
    parts.push(text);
  }
  // The latest pick in each file: the user's last word on it.
  const latest = new Map<string, Visual>();
  for (const v of here) if (!latest.has(v.docId) || v.pickedAt > latest.get(v.docId)!.pickedAt) latest.set(v.docId, v);
  for (const v of latest.values()) {
    const key = `${ask.session_id ?? ''}|${v.picked?.key}`;
    if (!v.picked || sentPicks.has(key)) continue;
    if (sentPicks.size > 1000) sentPicks.clear();
    sentPicks.add(key);
    parts.push(pickedContext(v.picked));
  }
  return parts.length ? parts.join('\n') : null;
}

// ---------------------------------------------------------------- notes for the agent (see notes.ts)

/** Each file's notes, as kept in the storage. */
const notesByFile = new Map<string, Note[]>();
/** Where a note's element was last found, and in which session: ids last one editing session. */
const noteAt = new Map<string, { session: object; id: ElementId }>();

function notesOf(path: string): Note[] {
  let list = notesByFile.get(path);
  if (!list) notesByFile.set(path, list = loadNotes(notesFile(context.globalStorageUri.fsPath, path)));
  return list;
}

function keepNotes(path: string): void {
  try { saveNotes(notesFile(context.globalStorageUri.fsPath, path), notesOf(path)); } catch { /* kept until VS Code closes */ }
}

/** A file's notes, each found in the document as it is now. One told of an element that changed since is done. */
function placeNotes(path: string, s: EditSession): { note: Note; id: ElementId | null; info: ElementInfo | null; code: string | null }[] {
  const list = notesOf(path);
  if (!list.length) return [];
  const infos = elementInfos(s);
  const byId = new Map(infos.map((i) => [i.id, i]));
  const codeOf = (id: ElementId) => { const e = s.element(id); return s.source.slice(e.start, e.end); };
  let changed = false;
  const out = list.map((note) => {
    const last = noteAt.get(note.note);
    const id = last && last.session === s && s.has(last.id) ? last.id : findAnchor(note.anchor, { infos, codeOf });
    if (id) noteAt.set(note.note, { session: s, id });
    const code = id ? codeOf(id) : null;
    if (note.state === 'sent' && code !== null && note.sentCode !== undefined && code !== note.sentCode) { note.state = 'done'; changed = true; }
    return { note, id, info: id ? byId.get(id) ?? null : null, code };
  });
  if (changed) keepNotes(path);
  return out;
}

/** Tell the visual editors on a file its notes. */
async function tellNotes(path: string): Promise<void> {
  const store = (await running?.catch(() => null))?.store;
  for (const v of visuals) {
    const doc = v.uri?.fsPath === path ? store?.get(v.docId) : undefined;
    if (!doc) continue;
    const notes: NoteView[] = placeNotes(path, doc.session).map(({ note, id, info }) => ({
      note: note.note, text: note.text, state: note.state, id,
      where: info ? `<${info.tag}> line ${info.line}` : `<${note.anchor.tag}>, not found`,
    }));
    void v.webview.postMessage({ type: 'omni-embed:notes', notes } satisfies EmbedFromHost);
  }
}

/** Leave a note, change one (its words, or held back) or take one off; then tell the editors. */
async function changeNotes(v: Visual, msg: Extract<EmbedToHost, { type: 'omni-embed:notes' }>): Promise<void> {
  const doc = (await server()).store.get(v.docId);
  if (!doc || !v.uri) return;
  const path = v.uri.fsPath, list = notesOf(path), s = doc.session;
  let changed = false;
  const text = msg.add?.text.trim();
  if (msg.add && text && s.has(msg.add.id)) {
    const el = s.element(msg.add.id);
    const [info] = elementInfos(s, [el.index]);
    if (info) {
      const note: Note = { note: randomBytes(6).toString('hex'), text: text.slice(0, 2000), state: 'waiting', at: Date.now(), anchor: anchorOf(info, s.source.slice(el.start, el.end)) };
      list.push(note);
      noteAt.set(note.note, { session: s, id: msg.add.id });
      changed = true;
    }
  }
  const n = msg.edit && list.find((x) => x.note === msg.edit!.note);
  if (n) {
    const words = msg.edit!.text?.trim();
    // New words are a new request.
    if (words && words !== n.text) { n.text = words.slice(0, 2000); n.state = 'waiting'; changed = true; }
    if (typeof msg.edit!.held === 'boolean' && (n.state === 'waiting' || n.state === 'held')) { n.state = msg.edit!.held ? 'held' : 'waiting'; changed = true; }
  }
  const gone = msg.remove ? list.findIndex((x) => x.note === msg.remove) : -1;
  if (gone >= 0) { list.splice(gone, 1); noteAt.delete(msg.remove!); changed = true; }
  if (changed) keepNotes(path);
  await tellNotes(path);
}

interface Hook { type: string; command?: string; url?: string; headers?: Record<string, string>; timeout?: number }
interface HookGroup { matcher?: string; hooks?: Hook[] }
type ClaudeSettings = Record<string, unknown> & { hooks?: Record<string, HookGroup[]> };

const settingsFile = (folder: vscode.WorkspaceFolder) => join(folder.uri.fsPath, '.claude', 'settings.local.json');
/** Ours: the HTTP hook to this extension, or the script an earlier version ran with node. */
const ours = (g: HookGroup) => !!g.hooks?.some((h) => h.url?.endsWith(HOOK_PATH) || h.command?.includes('omnihtml-claude-hook'));
/** The hook as this window sets it. */
const ourHook = (a: Agent): HookGroup => ({ hooks: [{ type: 'http', url: a.url, headers: { 'X-OmniHTML-Token': a.token }, timeout: 5 }] });

/** The folder's own Claude Code settings; null when the file is there but is not JSON. */
function readSettings(file: string): ClaudeSettings | null {
  if (!existsSync(file)) return {};
  try { return JSON.parse(readFileSync(file, 'utf8')) as ClaudeSettings; } catch { return null; }
}
const connected = (folder: vscode.WorkspaceFolder) => !!readSettings(settingsFile(folder))?.hooks?.UserPromptSubmit?.some(ours);

/** The folder opened in VS Code, if the file is in it: the one Claude Code works in. */
function folderOf(uri: vscode.Uri): vscode.WorkspaceFolder | undefined {
  const folder = vscode.workspace.workspaceFolders?.[0];
  const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  return folder && norm(uri.fsPath).startsWith(`${norm(folder.uri.fsPath)}/`) ? folder : undefined;
}

/** The hook is set, and tells of this file. */
function hookTells(uri: vscode.Uri): boolean {
  const folder = folderOf(uri);
  return !!folder && connected(folder);
}

let marksType: vscode.TextEditorDecorationType | null = null;
/** How the picked pieces are marked in the code while they are not selected: like found text. */
const marks = () => (marksType ??= vscode.window.createTextEditorDecorationType({
  backgroundColor: new vscode.ThemeColor('editor.findMatchHighlightBackground'),
  overviewRulerColor: new vscode.ThemeColor('editorOverviewRuler.findMatchForeground'),
  overviewRulerLane: vscode.OverviewRulerLane.Center,
}));

/** The folder's settings with ours taken out of its hooks, and this one put in; null when it is not JSON. */
function withHook(file: string, hook: HookGroup | null): { settings: ClaudeSettings; text: string } | null {
  const settings = readSettings(file);
  if (!settings) return null;
  const groups = (settings.hooks?.UserPromptSubmit ?? []).filter((g) => !ours(g));
  if (hook) groups.push(hook);
  const hooks = { ...settings.hooks, UserPromptSubmit: groups };
  if (!groups.length) delete (hooks as Partial<typeof hooks>).UserPromptSubmit;
  if (Object.keys(hooks).length) settings.hooks = hooks; else delete settings.hooks;
  return { settings, text: `${JSON.stringify(settings, null, 2)}\n` };
}

/**
 * Set the folder's hook: ours replaces an older one of ours, the others stay. From a command it says
 * what it did; from the visual editor's switch, only that it waits for a new conversation.
 */
async function setHook(on: boolean, say = true): Promise<void> {
  const folder = vscode.workspace.workspaceFolders?.[0];
  if (!folder) { void vscode.window.showInformationMessage('OmniHTML: open the folder Claude Code works in first.'); return; }
  const file = settingsFile(folder);
  const a = on ? await agentReady : null;
  if (on && !a) { void vscode.window.showErrorMessage('OmniHTML: could not listen on 127.0.0.1 for Claude Code.'); return; }
  const next = withHook(file, a && ourHook(a));
  if (!next) { void vscode.window.showErrorMessage(`OmniHTML: ${file} is not JSON, so it was left as it is.`); return; }
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, next.text);
  if (on) void vscode.window.showInformationMessage('OmniHTML: Claude Code now gets every piece picked in the visual editor (its CSS rules and HTML, each with its lines) with your next message. Start a new Claude Code conversation for it to take effect.');
  else if (say) void vscode.window.showInformationMessage('OmniHTML: Claude Code no longer gets the pieces picked in the visual editor.');
}

/** The visual editor in the panel (or wherever it is dragged): the code editor stays the active one. */
class PanelView implements vscode.WebviewViewProvider {
  visual: Visual | null = null;
  pending: vscode.Uri | undefined;

  resolveWebviewView(view: vscode.WebviewView): void {
    const visual = new Visual(view.webview, null);
    this.visual = visual;
    visuals.add(visual);
    view.onDidDispose(() => { visual.close(); visuals.delete(visual); if (this.visual === visual) this.visual = null; });
    const uri = this.pending ?? htmlFile();
    if (uri) void visual.show(uri).catch((e: Error) => vscode.window.showErrorMessage(`OmniHTML: ${e.message}`));
    else view.webview.html = '<p style="font: 13px sans-serif; padding: 12px">Open an HTML file, then run <b>OmniHTML: Show in Panel</b>.</p>';
  }
}

/**
 * The folder's hook, when it is ours, pointed at this window: its port may have changed, and an
 * earlier version's hook ran a script with node, which this one does not need.
 */
function refreshHook(): void {
  const folder = vscode.workspace.workspaceFolders?.[0];
  if (!folder || !agent || !connected(folder)) return;
  const file = settingsFile(folder);
  const next = withHook(file, ourHook(agent));
  try {
    if (next && next.text !== readFileSync(file, 'utf8')) writeFileSync(file, next.text);
  } catch { /* left as it is */ }
}

/** Where the hook reaches this window, and with which token (for tests). */
export const hookTarget = () => agentReady;

export function activate(ctx: vscode.ExtensionContext): void {
  context = ctx;
  startAgent();
  const panel = new PanelView();
  const fail = (e: unknown) => void vscode.window.showErrorMessage(`OmniHTML: ${(e as Error).message}`);

  ctx.subscriptions.push(
    vscode.window.registerWebviewViewProvider('omnihtml.panel', panel, { webviewOptions: { retainContextWhenHidden: true } }),

    vscode.commands.registerCommand('omnihtml.open', async (given?: vscode.Uri) => {
      const uri = htmlFile(given);
      if (!uri) { void vscode.window.showInformationMessage('OmniHTML: open an HTML file first.'); return; }
      const open = [...visuals].find((v) => v.tab && v.uri?.toString() === uri.toString());
      if (open) { open.tab!.reveal(); return; }
      if (!vscode.window.visibleTextEditors.some((e) => e.document.uri.toString() === uri.toString())) await vscode.window.showTextDocument(uri, { preview: false });
      const tab = vscode.window.createWebviewPanel('omnihtml.visual', `Visual · ${basename(uri.fsPath)}`, { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true }, { enableScripts: true, retainContextWhenHidden: true });
      tab.iconPath = vscode.Uri.file(join(context.extensionPath, 'media', 'logo.svg'));
      const visual = new Visual(tab.webview, tab);
      visuals.add(visual);
      tab.onDidDispose(() => { visual.close(); visuals.delete(visual); });
      await visual.show(uri).catch(fail);
    }),

    // An editor of HTML files, as VS Code knows editors: "Reopen Editor With…", "Open With…", or the
    // default editor of .html files. It is the same visual editor, in the file's own tab.
    vscode.window.registerCustomEditorProvider(EDITOR, {
      async resolveCustomTextEditor(document: vscode.TextDocument, tab: vscode.WebviewPanel): Promise<void> {
        if (!isHtml(document.uri)) {
          tab.webview.html = '<p style="font: 13px var(--vscode-font-family, sans-serif); padding: 12px; color: var(--vscode-foreground)">Only HTML files on disk open in the visual editor.</p>';
          return;
        }
        const visual = new Visual(tab.webview, tab);
        visuals.add(visual);
        tab.onDidDispose(() => { visual.close(); visuals.delete(visual); });
        await visual.show(document.uri).catch(fail);
      },
    }, { webviewOptions: { retainContextWhenHidden: true } }),

    // From the visual editor in the file's own tab: its code, beside.
    vscode.commands.registerCommand('omnihtml.showCode', async () => {
      const visual = [...visuals].find((v) => v.tab?.active && v.uri);
      if (visual) await vscode.window.showTextDocument(visual.uri!, { viewColumn: vscode.ViewColumn.Beside, preview: false });
    }),

    vscode.commands.registerCommand('omnihtml.openInPanel', async (given?: vscode.Uri) => {
      const uri = htmlFile(given);
      if (!uri) { void vscode.window.showInformationMessage('OmniHTML: open an HTML file first.'); return; }
      panel.pending = uri;
      await vscode.commands.executeCommand('omnihtml.panel.focus');
      await panel.visual?.show(uri).catch(fail);
    }),

    vscode.commands.registerCommand('omnihtml.connectClaude', () => setHook(true)),
    vscode.commands.registerCommand('omnihtml.disconnectClaude', () => setHook(false)),

    vscode.window.onDidChangeTextEditorSelection((e) => {
      // Only the user's own moves: the selections set from the visual editor come without a kind.
      if (e.kind !== vscode.TextEditorSelectionChangeKind.Mouse && e.kind !== vscode.TextEditorSelectionChangeKind.Keyboard) return;
      const uri = e.textEditor.document.uri.toString();
      for (const v of visuals) if (v.uri?.toString() === uri) v.followCode(e.textEditor);
    }),
  );
}

export async function deactivate(): Promise<void> {
  for (const v of visuals) v.close();
  if (agent) { agent.server.close(); agent = null; }
  const s = await running?.catch(() => null);
  await s?.app.close();
}
