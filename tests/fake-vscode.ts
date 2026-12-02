// The parts of the VS Code API the extension uses, for tests: vitest gives it to `import 'vscode'`.
// `fake` is what the test drives and reads: commands, tabs, the panel view, code editors, focus.
import { readFileSync } from 'node:fs';

type Fn = (...args: never[]) => unknown;
const disposable = { dispose: () => undefined };

export const ViewColumn = { One: 1, Two: 2, Beside: -2 } as const;
export const TextEditorRevealType = { InCenterIfOutsideViewport: 2 } as const;
export const TextEditorSelectionChangeKind = { Keyboard: 1, Mouse: 2, Command: 3 } as const;
export const OverviewRulerLane = { Center: 2 } as const;
export class ThemeColor {
  readonly id: string;
  constructor(id: string) { this.id = id; }
}

/** Positions are plain offsets here. */
export class Position {
  readonly offset: number;
  constructor(offset: number) { this.offset = offset; }
}

export class Range {
  readonly start: Position;
  readonly end: Position;
  constructor(a: Position, b: Position) {
    [this.start, this.end] = a.offset <= b.offset ? [a, b] : [b, a];
  }
  get isEmpty(): boolean { return this.start.offset === this.end.offset; }
}

export class Selection extends Range {}

export interface FakeUri { scheme: string; fsPath: string; toString(): string }
export const Uri = { file: (fsPath: string): FakeUri => ({ scheme: 'file', fsPath, toString: () => `file:///${fsPath.replace(/\\/g, '/')}` }) };

export class FakeDocument {
  readonly uri: FakeUri;
  /** As VS Code shows it: no byte order mark. */
  text: string;
  constructor(uri: FakeUri) {
    this.uri = uri;
    this.text = readFileSync(uri.fsPath, 'utf8').replace(/^﻿/, '');
  }
  getText = () => this.text;
  positionAt = (offset: number) => new Position(offset);
  offsetAt = (p: Position) => p.offset;
}

export class FakeEditor {
  readonly document: FakeDocument;
  viewColumn = 1;
  selections: Selection[] = [new Selection(new Position(0), new Position(0))];
  constructor(document: FakeDocument) { this.document = document; }
  get selection(): Selection { return this.selections[0]!; }
  set selection(s: Selection) { this.selections = [s]; }
  /** What of the code is on screen; none set: its top. */
  visibleRanges: Range[] = [];
  revealRange(): void { /* in view */ }
  /** The text between the main selection's ends. */
  get selected(): string { return this.document.text.slice(this.selection.start.offset, this.selection.end.offset); }
  /** Marked ranges, by decoration type. */
  decorations = new Map<object, Range[]>();
  setDecorations(type: object, ranges: Range[]): void { this.decorations.set(type, ranges); }
  /** The text of every marked range. */
  get marked(): string[] { return [...this.decorations.values()].flat().map((r) => this.document.text.slice(r.start.offset, r.end.offset)); }
}

export class FakeWebview {
  options: object = {};
  html = '';
  /** What the extension sent to the page. */
  posted: unknown[] = [];
  #listeners: Fn[] = [];
  onDidReceiveMessage(fn: Fn) { this.#listeners.push(fn); return disposable; }
  postMessage(msg: unknown) { this.posted.push(msg); return Promise.resolve(true); }
  /** A message from the page. */
  send(msg: unknown): void { for (const fn of this.#listeners) (fn as (m: unknown) => void)(msg); }
}

export class FakePanel {
  title: string;
  viewColumn = 2;
  /** The tab in front. */
  active = false;
  readonly webview = new FakeWebview();
  #closed: Fn[] = [];
  constructor(title: string) { this.title = title; }
  reveal(): void { fake.focus.push('visual'); fake.active = undefined; }
  onDidDispose(fn: Fn) { this.#closed.push(fn); return disposable; }
  /** The tab is closed. */
  dispose(): void { for (const fn of this.#closed) (fn as () => void)(); }
}

interface ViewProvider { resolveWebviewView(view: { webview: FakeWebview; onDidDispose(): unknown }): void }
interface EditorProvider { resolveCustomTextEditor(document: { uri: FakeUri }, panel: FakePanel): Promise<void> }

export const fake = {
  commands: new Map<string, Fn>(),
  views: new Map<string, ViewProvider>(),
  /** Editors of files ("Reopen Editor With…"), by view type. */
  customEditors: new Map<string, EditorProvider>(),
  /** Resolved views by id. */
  resolved: new Map<string, FakeWebview>(),
  panels: [] as FakePanel[],
  editors: [] as FakeEditor[],
  active: undefined as FakeEditor | undefined,
  /** Where focus went, in order. */
  focus: [] as string[],
  notices: [] as string[],
  selectionListeners: [] as Fn[],
  /** The user moved the cursor in the code (kind: how; none when set from code). */
  moveCursor(editor: FakeEditor, offset: number, kind?: number): void {
    editor.selection = new Selection(new Position(offset), new Position(offset));
    for (const fn of this.selectionListeners) (fn as (e: unknown) => void)({ textEditor: editor, selections: editor.selections, kind });
  },
};

export const window = {
  get activeTextEditor() { return fake.active; },
  get visibleTextEditors() { return fake.editors; },
  registerWebviewViewProvider(id: string, provider: ViewProvider) { fake.views.set(id, provider); return disposable; },
  registerCustomEditorProvider(id: string, provider: EditorProvider) { fake.customEditors.set(id, provider); return disposable; },
  createWebviewPanel(_type: string, title: string) { const p = new FakePanel(title); fake.panels.push(p); return p; },
  createTextEditorDecorationType(options: object) { return { options, dispose: () => undefined }; },
  async showTextDocument(target: FakeUri | FakeDocument) {
    const uri = target instanceof FakeDocument ? target.uri : target;
    let editor = fake.editors.find((e) => e.document.uri.toString() === uri.toString());
    if (!editor) { editor = new FakeEditor(target instanceof FakeDocument ? target : new FakeDocument(uri)); fake.editors.push(editor); }
    fake.active = editor;
    fake.focus.push('code');
    return editor;
  },
  setStatusBarMessage(text: string) { fake.notices.push(text); return disposable; },
  async showErrorMessage(text: string) { fake.notices.push(text); },
  async showInformationMessage(text: string) { fake.notices.push(text); },
  onDidChangeTextEditorSelection(fn: Fn) { fake.selectionListeners.push(fn); return disposable; },
};

export const commands = {
  registerCommand(id: string, fn: Fn) { fake.commands.set(id, fn); return disposable; },
  async getCommands() { return [...fake.commands.keys()]; },
  async executeCommand(id: string, ...args: unknown[]) {
    // "<view>.focus" brings a view up, resolving it the first time.
    const view = id.endsWith('.focus') ? id.slice(0, -'.focus'.length) : null;
    if (view && fake.views.has(view)) {
      fake.focus.push(view);
      if (!fake.resolved.has(view)) {
        const webview = new FakeWebview();
        fake.resolved.set(view, webview);
        fake.views.get(view)!.resolveWebviewView({ webview, onDidDispose: () => disposable });
      }
      return;
    }
    return (fake.commands.get(id) as ((...a: unknown[]) => unknown) | undefined)?.(...args);
  },
};

export const workspace = {
  getConfiguration: () => ({ get: <T>(_key: string, fallback: T) => fallback }),
  workspaceFolders: undefined as { uri: FakeUri }[] | undefined,
};
