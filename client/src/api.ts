import type { BrowseResult, DocInfo, DocState, EditOp, ElementInfo, OpResult, RecentDoc, TextSpot } from '@omnihtml/shared';

export type LiteralValue = string | number | boolean;

/** A literal in a script or data block that a script-drawn text may come from. */
export interface TraceCandidate {
  block: string;
  start: number;
  end: number;
  value: LiteralValue;
  context: [string, string, string];
  score: number;
}

export interface RecordField {
  key: string;
  start: number;
  end: number;
  value: LiteralValue;
  type: 'string' | 'number' | 'boolean';
}

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, (body as { error?: string }).error ?? `HTTP ${res.status}`);
  return body as T;
}

function post<T>(path: string, body: unknown): Promise<T> {
  return call<T>(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}

export const api = {
  open: (path: string) => post<DocInfo>('/api/open', { path }),
  doc: (docId: string) => call<DocInfo>(`/api/doc/${docId}`),
  recent: () => call<RecentDoc[]>('/api/recent'),
  browse: (dir?: string) => call<BrowseResult>(`/api/browse${dir ? `?dir=${encodeURIComponent(dir)}` : ''}`),
  /** Native "Open" dialog on the local machine. supported=false means none is available. */
  pick: (startDir?: string) => post<{ supported: boolean; path: string | null }>('/api/pick', { startDir }),
  /** Where on disk is this dropped file? The browser only knows its name, size and time. */
  locate: (f: File) => post<{ path: string | null }>('/api/locate', { name: f.name, size: f.size, lastModified: f.lastModified }),
  op: (docId: string, op: EditOp, coalesce?: string) => post<OpResult>(`/api/doc/${docId}/op`, { op, coalesce }),
  undo: (docId: string) => post<OpResult>(`/api/doc/${docId}/undo`, {}),
  redo: (docId: string) => post<OpResult>(`/api/doc/${docId}/redo`, {}),
  save: (docId: string) => post<{ state: DocState }>(`/api/doc/${docId}/save`, {}),
  resolve: (docId: string, action: 'reload' | 'reapply' | 'keep') => post<{ doc: DocInfo; skipped: number }>(`/api/doc/${docId}/resolve`, { action }),
  discard: (docId: string) => post<{ doc: DocInfo }>(`/api/doc/${docId}/discard`, {}),
  draft: (docId: string, action: 'restore' | 'drop') => post<{ doc: DocInfo }>(`/api/doc/${docId}/draft`, { action }),
  /** Native "Save as" dialog; supported=false means none is available. */
  pickSave: (docId: string) => post<{ supported: boolean; path: string | null }>(`/api/doc/${docId}/pick-save`, {}),
  saveAs: (docId: string, path: string, overwrite: boolean) => post<{ doc: DocInfo }>(`/api/doc/${docId}/save-as`, { path, overwrite }),
  source: (docId: string, id: string) => call<{ text: string }>(`/api/doc/${docId}/source/${id}`),
  /** The whole source, with each element's [id, start, end] offsets into it. */
  code: (docId: string) => call<{ source: string; ranges: [string, number, number][] }>(`/api/doc/${docId}/code`),
  /** Where the character a click landed on is written: its text node's range and the character's offset. */
  spot: (docId: string, id: string, at: TextSpot) =>
    call<{ spot: { start: number; end: number; at: number } | null }>(`/api/doc/${docId}/spot/${id}?child=${at.child}&offset=${at.offset}`),
  trace: (docId: string, anchor: string | null, oldText: string, newText: string) =>
    post<{ candidates: TraceCandidate[] }>(`/api/doc/${docId}/trace`, { anchor, old: oldText, new: newText }),
  record: (docId: string, anchor: string | null, text: string) =>
    post<{ record: { block: string; fields: RecordField[] } | null }>(`/api/doc/${docId}/record`, { anchor, text }),
};

/** "p #2 · under “Results”" — how an element is named throughout the UI. */
export function labelOf(el: ElementInfo): string {
  const parts = [el.tag + (el.nth ? ` #${el.nth}` : '')];
  if (el.heading) parts.push(`under “${el.heading}”`);
  return parts.join(' · ');
}

/** Short CSS-ish hint shown next to the tag in the tree. */
export function hintOf(el: ElementInfo): string {
  if (el.attrs.id) return `#${el.attrs.id}`;
  const cls = el.attrs.class?.trim().split(/\s+/).slice(0, 2).join('.');
  return cls ? `.${cls}` : '';
}
