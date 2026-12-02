// The open document as the UI sees it: elements, edit state, autosave and outside changes.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DocEvent, DocInfo, EditOp, ElementId, ElementInfo, OpResult } from '@omnihtml/shared';
import { api, ApiError } from './api.ts';
import { embedded } from './embed.ts';

export type SaveStatus = 'saved' | 'unsaved' | 'saving' | 'conflict' | 'readonly' | 'error';

const AUTOSAVE_MS = 1200;
/**
 * Edits always go to a draft copy; writing them into the file itself is the user's choice (Save), or this opt-in.
 * Inside VS Code it starts on: the code editor next to it shows the file.
 */
const readAutosave = () => {
  try { const v = localStorage.getItem('omni.autosaveFile'); return embedded ? v !== 'off' : v === 'on'; } catch { return embedded; }
};

export function useDoc(onNotice: (msg: string) => void) {
  const [doc, setDoc] = useState<DocInfo | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [autosave, setAutosaveState] = useState(readAutosave);
  /** Bumps when the iframe must re-render from the server (reload patches, outside changes). */
  const [renderNonce, setRenderNonce] = useState(0);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const docRef = useRef(doc);
  docRef.current = doc;
  const notice = useRef(onNotice);
  notice.current = onNotice;
  const saveTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const byId = useMemo(() => new Map((doc?.elements ?? []).map((e) => [e.id, e])), [doc?.elements]);

  /** Run requests one at a time, so edits apply in the order they were made. */
  const serial = useCallback(<T,>(fn: () => Promise<T>): Promise<T> => {
    const next = queue.current.then(fn, fn);
    queue.current = next.catch(() => undefined);
    return next;
  }, []);

  const save = useCallback(() => serial(async () => {
    const d = docRef.current;
    if (!d || !d.state.dirty || d.state.readOnly) return;
    setSaving(true);
    try {
      const { state } = await api.save(d.docId);
      setDoc((cur) => (cur && cur.docId === d.docId ? { ...cur, state } : cur));
      setSaveError(false);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        const fresh = await api.doc(d.docId).catch(() => null);
        if (fresh) setDoc((cur) => (cur ? { ...cur, state: fresh.state } : cur));
      } else setSaveError(true);
      notice.current((e as Error).message);
    } finally {
      setSaving(false);
    }
  }), [serial]);

  const scheduleSave = useCallback(() => {
    clearTimeout(saveTimer.current);
    if (autosave) saveTimer.current = setTimeout(() => void save(), AUTOSAVE_MS);
  }, [autosave, save]);

  const absorb = useCallback((r: OpResult) => {
    setDoc((cur) => {
      if (!cur) return cur;
      let elements = r.elements ?? cur.elements;
      if (!r.elements && r.updated?.length) {
        const upd = new Map(r.updated.map((e) => [e.id, e]));
        elements = cur.elements.map((e) => upd.get(e.id) ?? e);
      }
      return { ...cur, elements, state: r.state };
    });
    if (r.patch?.kind === 'reload') setRenderNonce((n) => n + 1);
    if (r.state.dirty) scheduleSave();
  }, [scheduleSave]);

  const run = useCallback((fn: (docId: string) => Promise<OpResult>) => serial(async () => {
    const d = docRef.current;
    if (!d) return null;
    try {
      const r = await fn(d.docId);
      absorb(r);
      return r;
    } catch (e) {
      notice.current((e as Error).message);
      return null;
    }
  }), [serial, absorb]);

  const apply = useCallback((op: EditOp, coalesce?: string) => run((id) => api.op(id, op, coalesce)), [run]);
  const undo = useCallback(() => run((id) => api.undo(id)), [run]);
  const redo = useCallback(() => run((id) => api.redo(id)), [run]);

  const resolve = useCallback((action: 'reload' | 'reapply' | 'keep') => serial(async () => {
    const d = docRef.current;
    if (!d) return;
    const r = await api.resolve(d.docId, action);
    setDoc(r.doc);
    setRenderNonce((n) => n + 1);
    if (r.skipped) notice.current(`${r.skipped} edit(s) could not be placed on the new version.`);
    if (action !== 'reload') scheduleSave();
  }), [serial, scheduleSave]);

  /** Replace the document view with a fresh one from the server (discard, draft restore, save as). */
  const replace = useCallback((next: DocInfo) => {
    setDoc(next);
    setRenderNonce((n) => n + 1);
  }, []);

  const discard = useCallback(() => serial(async () => {
    const d = docRef.current;
    if (!d) return;
    clearTimeout(saveTimer.current);
    replace((await api.discard(d.docId)).doc);
  }), [serial, replace]);

  const resolveDraft = useCallback((action: 'restore' | 'drop') => serial(async () => {
    const d = docRef.current;
    if (!d) return;
    replace((await api.draft(d.docId, action)).doc);
  }), [serial, replace]);

  /** Write to another file and keep editing there; the original file stays as it is. */
  const saveAs = useCallback((path: string, overwrite: boolean) => serial(async () => {
    const d = docRef.current;
    if (!d) return null;
    clearTimeout(saveTimer.current);
    const { doc: next } = await api.saveAs(d.docId, path, overwrite);
    replace(next);
    return next;
  }), [serial, replace]);

  const setAutosave = useCallback((on: boolean) => {
    setAutosaveState(on);
    try { localStorage.setItem('omni.autosaveFile', on ? 'on' : 'off'); } catch { /* per-browser preference */ }
  }, []);

  // Outside changes and saves made elsewhere arrive as server-sent events.
  useEffect(() => {
    if (!doc?.docId) return;
    const docId = doc.docId;
    const es = new EventSource(`/api/doc/${docId}/events`);
    es.onmessage = (m) => {
      const e = JSON.parse(m.data) as DocEvent;
      if (e.type === 'reloaded') {
        void api.doc(docId).then((fresh) => {
          setDoc(fresh);
          notice.current('The file changed on disk. Showing the new version.');
        });
      } else {
        setDoc((cur) => (cur && cur.docId === docId ? { ...cur, state: e.state } : cur));
      }
    };
    return () => es.close();
  }, [doc?.docId]);

  // Closing the tab is safe: unsaved edits stay in the server's draft and come back on reopen.

  const state = doc?.state;
  const status: SaveStatus = !state ? 'saved'
    : state.readOnly ? 'readonly'
    : state.conflict ? 'conflict'
    : saving ? 'saving'
    : saveError ? 'error'
    : state.dirty ? 'unsaved' : 'saved';

  const element = useCallback((id: ElementId | null): ElementInfo | null => (id ? byId.get(id) ?? null : null), [byId]);

  return {
    doc, setDoc, byId, element, apply, undo, redo, save, resolve, status, autosave, setAutosave, renderNonce, setRenderNonce,
    discard, resolveDraft, saveAs,
  };
}
