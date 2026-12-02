import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, unwatchFile, watchFile, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fnv1a, type DocEvent, type DocState, type RecentDoc } from '@omnihtml/shared';
import { EditSession, hasTarget } from './session.ts';

const MAX_RECENT = 12;
const MAX_BACKUPS = 30;
const DRAFT_DELAY_MS = 300;

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

interface DraftMeta {
  path: string;
  /** Hash of the file the draft's edits were made on. */
  baseHash: string;
  savedAt: number;
}

/** Write via a temporary file and rename, so readers never see half a file. */
function writeAtomic(path: string, bytes: Buffer): void {
  const tmp = join(dirname(path), `.${basename(path)}.omnihtml-${process.pid}.tmp`);
  writeFileSync(tmp, bytes);
  try {
    renameSync(tmp, path);
  } catch {
    // Some Windows setups lock the target against rename; fall back to an in-place write.
    writeFileSync(path, bytes);
    rmSync(tmp, { force: true });
  }
}

/**
 * One open file: its edit session, what is on disk, saving and watching.
 *
 * Edits never touch the file until it is saved. Meanwhile they are kept in a
 * draft copy under the state folder, so closing the browser or stopping the
 * server loses nothing; reopening the file brings them back.
 */
export class OpenDoc {
  readonly docId: string;
  /**
   * Names the document in its render URL. Its files carry open CORS headers, and any website can
   * reach loopback, so this must be unguessable: docId is only a hash of the path.
   */
  readonly renderKey = randomBytes(16).toString('hex');
  readonly path: string;
  readonly dir: string;
  readonly name: string;
  session: EditSession;
  /** Source as last loaded from or saved to disk. */
  #saved: string;
  /** Hash of the bytes we last read or wrote; anything else on disk is an outside change. */
  #diskHash: string;
  #savedAt: number | null = null;
  /** History cursor at the last load or save; entries after it are the unsaved edits. */
  #savedCursor = 0;
  #conflict = false;
  #readOnly: string | null;
  #listeners = new Set<(e: DocEvent) => void>();
  #backupDir: string;
  #draftFile: string;
  #draftMetaFile: string;
  #draftTimer: ReturnType<typeof setTimeout> | undefined;
  #draftRestoredAt: number | null = null;
  #staleDraftAt: number | null = null;
  #watching = false;
  /** Bumped when the session is replaced from disk; the UI reloads its view. */
  generation = 0;

  /** `session` continues an existing edit session (save as). */
  constructor(path: string, stateDir: string, session?: EditSession) {
    this.path = path;
    this.dir = dirname(path);
    this.name = basename(path);
    this.docId = fnv1a(process.platform === 'win32' ? path.toLowerCase() : path);
    this.#backupDir = join(stateDir, 'backups', this.docId);
    this.#draftFile = join(stateDir, 'drafts', `${this.docId}.html`);
    this.#draftMetaFile = join(stateDir, 'drafts', `${this.docId}.json`);
    const bytes = readFileSync(path);
    const source = bytes.toString('utf8');
    // Saving re-encodes as UTF-8; refuse if that would not give back the same bytes.
    this.#readOnly = Buffer.from(source, 'utf8').equals(bytes) ? null : 'The file is not valid UTF-8, so saving could change bytes you did not edit.';
    this.session = session ?? new EditSession(source);
    this.#saved = source;
    this.#savedCursor = session?.cursor ?? 0;
    this.#diskHash = sha(bytes);
    if (!session) this.#loadDraft();
  }

  get mtimeMs(): number {
    try { return statSync(this.path).mtimeMs; } catch { return 0; }
  }

  get dirty(): boolean {
    return this.session.source !== this.#saved;
  }

  state(): DocState {
    const s = this.session;
    return {
      dirty: this.dirty,
      canUndo: s.cursor > 0,
      canRedo: s.cursor < s.history.length,
      history: s.history.slice(-100).map((e) => ({ kind: e.op.kind, id: e.forward.id, label: e.label, quote: e.quote, ts: e.ts })),
      cursor: s.cursor - Math.max(0, s.history.length - 100),
      savedAt: this.#savedAt,
      conflict: this.#conflict,
      readOnly: this.#readOnly,
      draft: { restoredAt: this.#draftRestoredAt, staleAt: this.#staleDraftAt },
    };
  }

  /** Call after every edit: keeps the draft copy in step with the session. */
  touch(): void {
    clearTimeout(this.#draftTimer);
    this.#draftTimer = setTimeout(() => this.flushDraft(), DRAFT_DELAY_MS);
  }

  flushDraft(): void {
    clearTimeout(this.#draftTimer);
    if (!this.dirty) { this.#deleteDraft(); return; }
    try {
      mkdirSync(dirname(this.#draftFile), { recursive: true });
      writeAtomic(this.#draftFile, Buffer.from(this.session.source, 'utf8'));
      const meta: DraftMeta = { path: this.path, baseHash: this.#diskHash, savedAt: Date.now() };
      writeFileSync(this.#draftMetaFile, JSON.stringify(meta));
    } catch { /* the in-memory session still has the edits */ }
  }

  /** Throw away unsaved edits and go back to the file. */
  discard(): DocState {
    const bytes = readFileSync(this.path);
    const source = bytes.toString('utf8');
    this.session = new EditSession(source);
    this.#saved = source;
    this.#savedCursor = 0;
    this.#diskHash = sha(bytes);
    this.#conflict = false;
    this.#draftRestoredAt = null;
    this.#staleDraftAt = null;
    this.#deleteDraft();
    this.generation++;
    return this.state();
  }

  /** A draft made on an older version of the file: load it anyway ("restore") or delete it ("drop"). */
  resolveDraft(action: 'restore' | 'drop'): DocState {
    if (action === 'restore' && this.#staleDraftAt !== null && existsSync(this.#draftFile)) {
      this.session = new EditSession(readFileSync(this.#draftFile, 'utf8'));
      this.#savedCursor = 0;
      this.#draftRestoredAt = this.#staleDraftAt;
      this.generation++;
      this.flushDraft(); // now based on the current file
    } else if (action === 'drop') {
      this.#deleteDraft();
    }
    this.#staleDraftAt = null;
    return this.state();
  }

  #loadDraft(): void {
    let meta: DraftMeta;
    try { meta = JSON.parse(readFileSync(this.#draftMetaFile, 'utf8')) as DraftMeta; } catch { return; }
    if (meta.path !== this.path || !existsSync(this.#draftFile)) return;
    if (meta.baseHash !== this.#diskHash) { this.#staleDraftAt = meta.savedAt; return; }
    const draft = readFileSync(this.#draftFile, 'utf8');
    if (draft === this.#saved) { this.#deleteDraft(); return; }
    this.session = new EditSession(draft);
    this.#draftRestoredAt = meta.savedAt;
  }

  #deleteDraft(): void {
    rmSync(this.#draftFile, { force: true });
    rmSync(this.#draftMetaFile, { force: true });
  }

  get draftFile(): string {
    return this.#draftFile;
  }

  /** Write the session to disk: refuse on outside changes, back up the old file, replace atomically. */
  save(): DocState {
    if (this.#readOnly) throw new SaveError(409, this.#readOnly);
    if (!this.dirty) return this.state();
    const disk = existsSync(this.path) ? readFileSync(this.path) : null;
    if (this.#conflict || (disk && sha(disk) !== this.#diskHash)) {
      this.#conflict = true;
      throw new SaveError(409, 'The file changed on disk. Choose how to resolve it before saving.');
    }
    if (disk) this.#backup(disk);
    const bytes = Buffer.from(this.session.source, 'utf8');
    writeAtomic(this.path, bytes);
    this.#deleteDraft();
    this.#draftRestoredAt = null;
    this.#saved = this.session.source;
    this.#savedCursor = this.session.cursor;
    this.#diskHash = sha(bytes);
    this.#savedAt = Date.now();
    const state = this.state();
    this.#emit({ type: 'saved', state });
    return state;
  }

  /**
   * Resolve an outside change: take the disk version ("reload"), take it and replay
   * unsaved edits on top ("reapply"), or keep ours and overwrite on next save ("keep").
   */
  resolve(action: 'reload' | 'reapply' | 'keep'): { state: DocState; skipped: number } {
    const bytes = readFileSync(this.path);
    let skipped = 0;
    if (action === 'keep') {
      this.#diskHash = sha(bytes);
    } else {
      const disk = bytes.toString('utf8');
      const next = new EditSession(disk);
      if (action === 'reapply') skipped = replay(this.session, next, this.#savedCursor);
      this.session = next;
      this.#saved = disk;
      this.#savedCursor = 0;
      this.#diskHash = sha(bytes);
      this.generation++;
    }
    this.#conflict = false;
    return { state: this.state(), skipped };
  }

  subscribe(fn: (e: DocEvent) => void): () => void {
    this.#listeners.add(fn);
    this.#watch();
    return () => { this.#listeners.delete(fn); };
  }

  close(): void {
    if (this.#watching) unwatchFile(this.path);
    this.#watching = false;
    // Keep pending edits safe in the draft.
    if (this.#draftTimer) this.flushDraft();
  }

  /** Forget this document's draft (its edits went to another file). */
  dropDraft(): void {
    clearTimeout(this.#draftTimer);
    this.#draftTimer = undefined;
    this.#deleteDraft();
  }


  #watch(): void {
    if (this.#watching) return;
    this.#watching = true;
    // Polling survives editors and agents that replace the file instead of writing it.
    watchFile(this.path, { interval: 400 }, () => this.#onDiskChange());
  }

  #onDiskChange(): void {
    let bytes: Buffer;
    try { bytes = readFileSync(this.path); } catch { return; }
    const hash = sha(bytes);
    if (hash === this.#diskHash) return; // our own save, or no real change
    if (this.dirty) {
      this.#conflict = true;
      this.#emit({ type: 'conflict', state: this.state() });
      return;
    }
    const source = bytes.toString('utf8');
    this.session = new EditSession(source);
    this.#saved = source;
    this.#savedCursor = 0;
    this.#diskHash = hash;
    this.generation++;
    this.#emit({ type: 'reloaded', reason: 'external' });
  }

  #backup(bytes: Buffer): void {
    try {
      mkdirSync(this.#backupDir, { recursive: true });
      const files = readdirSync(this.#backupDir).sort();
      const last = files[files.length - 1];
      if (last && sha(readFileSync(join(this.#backupDir, last))) === sha(bytes)) return;
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      writeFileSync(join(this.#backupDir, `${stamp}-${this.name}`), bytes);
      for (const old of files.slice(0, Math.max(0, files.length + 1 - MAX_BACKUPS))) rmSync(join(this.#backupDir, old), { force: true });
    } catch { /* a failed backup must not block saving */ }
  }

  #emit(e: DocEvent): void {
    for (const fn of this.#listeners) fn(e);
  }

  get backupDir(): string {
    return this.#backupDir;
  }
}

export class SaveError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Replay unsaved ops (by tree address) onto a session of the new file. Returns how many could not be placed. */
function replay(from: EditSession, onto: EditSession, savedCursor: number): number {
  let skipped = 0;
  for (const e of from.history.slice(Math.min(savedCursor, from.cursor), from.cursor)) {
    if (e.op.kind === 'batch') {
      // Each sub-op finds its element by the address it had before the batch.
      const ops = e.op.ops.map((o, i) => {
        const a = e.subAddresses?.[i];
        const id = o.id === '$last' ? '$last' : a?.id ? onto.resolve(a.id) : null;
        const target = hasTarget(o) ? (o.target === '$last' ? '$last' : a?.target ? onto.resolve(a.target) : null) : undefined;
        return id && target !== null ? ({ ...o, id, ...(hasTarget(o) ? { target } : {}) } as typeof o) : null;
      });
      const scope = onto.resolve(e.address) ?? ops.find((o) => o && o.id !== '$last')?.id;
      if (ops.some((o) => !o) || !scope) { skipped++; continue; }
      try { onto.apply({ kind: 'batch', id: scope, ops: ops as typeof e.op.ops }, { label: e.label, quote: e.quote }); } catch { skipped++; }
      continue;
    }
    const id = onto.resolve(e.address);
    const target = e.targetAddress ? onto.resolve(e.targetAddress) : null;
    if (!id || (e.targetAddress && !target)) { skipped++; continue; }
    const op = { ...e.op, id, ...(hasTarget(e.op) ? { target: target! } : {}) } as typeof e.op;
    try { onto.apply(op, { label: e.label, quote: e.quote }); } catch { skipped++; }
  }
  return skipped;
}

/** Open documents by id, plus the recent-files list. */
export class DocStore {
  #docs = new Map<string, OpenDoc>();
  #stateDir: string;
  #recentFile: string;

  constructor(stateDir = join(homedir(), '.omnihtml')) {
    this.#stateDir = stateDir;
    this.#recentFile = join(stateDir, 'recent.json');
  }

  open(path: string): OpenDoc {
    const abs = resolve(path);
    const stat = statSync(abs);
    if (!stat.isFile()) throw new Error(`not a file: ${abs}`);
    if (!/\.html?$/i.test(abs)) throw new Error(`not an HTML file: ${abs}`);
    const docId = fnv1a(process.platform === 'win32' ? abs.toLowerCase() : abs);
    let doc = this.#docs.get(docId);
    // Re-opening keeps unsaved edits; an unedited document is refreshed from disk.
    if (doc && !doc.dirty && doc.mtimeMs !== stat.mtimeMs) { doc.close(); doc = undefined; }
    if (!doc) {
      doc = new OpenDoc(abs, this.#stateDir);
      this.#docs.set(docId, doc);
    }
    this.#touch(doc);
    return doc;
  }

  get(docId: string): OpenDoc | undefined {
    return this.#docs.get(docId);
  }

  rendered(renderKey: string): OpenDoc | undefined {
    for (const doc of this.#docs.values()) if (doc.renderKey === renderKey) return doc;
    return undefined;
  }

  /**
   * Write the document's current content to another file and continue editing
   * there (edit history included). The original file is left as it is on disk.
   */
  saveAs(doc: OpenDoc, path: string, overwrite: boolean): OpenDoc {
    const abs = resolve(path);
    if (!/\.html?$/i.test(abs)) throw new SaveError(400, 'Save as an .html or .htm file.');
    if (abs.toLowerCase() === doc.path.toLowerCase()) { doc.save(); return doc; }
    if (existsSync(abs) && !overwrite) throw new SaveError(409, `${basename(abs)} already exists.`);
    mkdirSync(dirname(abs), { recursive: true });
    writeAtomic(abs, Buffer.from(doc.session.source, 'utf8'));
    const next = new OpenDoc(abs, this.#stateDir, doc.session);
    this.#docs.get(next.docId)?.close();
    this.#docs.set(next.docId, next);
    doc.dropDraft();
    doc.close();
    this.#docs.delete(doc.docId);
    this.#touch(next);
    return next;
  }

  closeAll(): void {
    for (const d of this.#docs.values()) d.close();
  }

  recent(): RecentDoc[] {
    try {
      const list = JSON.parse(readFileSync(this.#recentFile, 'utf8')) as RecentDoc[];
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  }

  #touch(doc: OpenDoc): void {
    const list = [{ path: doc.path, name: doc.name, openedAt: new Date().toISOString() }, ...this.recent().filter((r) => r.path !== doc.path)];
    try {
      mkdirSync(dirname(this.#recentFile), { recursive: true });
      writeFileSync(this.#recentFile, JSON.stringify(list.slice(0, MAX_RECENT), null, 2));
    } catch { /* recent list is a convenience */ }
  }
}

