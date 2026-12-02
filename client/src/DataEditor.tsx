import { useEffect, useMemo, useState } from 'react';
import { api } from './api.ts';

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
type Row = Record<string, Json>;

/** A list of records somewhere in the data: the part people usually want to edit as a table. */
interface Table { path: (string | number)[]; label: string }

function findTables(v: Json, path: (string | number)[] = [], out: Table[] = [], depth = 0): Table[] {
  if (Array.isArray(v)) {
    if (v.length && v.every((x) => x && typeof x === 'object' && !Array.isArray(x))) out.push({ path, label: path.length ? path.join('.') : 'rows' });
  } else if (v && typeof v === 'object' && depth < 3) {
    for (const [k, x] of Object.entries(v)) findTables(x, [...path, k], out, depth + 1);
  }
  return out;
}

const getAt = (v: Json, path: (string | number)[]): Json => path.reduce<Json>((acc, k) => (acc as Record<string, Json>)?.[k as string] ?? null, v);
function setAt(v: Json, path: (string | number)[], value: Json): Json {
  if (!path.length) return value;
  const [k, ...rest] = path;
  const copy: Json = Array.isArray(v) ? [...v] : { ...(v as Record<string, Json>) };
  (copy as Record<string, Json>)[k as string] = setAt((v as Record<string, Json>)[k as string] ?? null, rest, value);
  return copy;
}

/** Edit a JSON data block as tables (numbers stay numbers) or as raw JSON. */
export function DataEditor({ docId, id, onSave, onClose }: { docId: string; id: string; onSave(json: string): void; onClose(): void }) {
  const [value, setValue] = useState<Json | undefined>(undefined);
  const [raw, setRaw] = useState('');
  const [rawError, setRawError] = useState<string | null>(null);
  const [tab, setTab] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    api.source(docId, id).then(({ text }) => {
      try {
        const v = JSON.parse(text) as Json;
        setValue(v);
        setRaw(JSON.stringify(v, null, 2));
      } catch (e) { setLoadError(`This block is not valid JSON: ${(e as Error).message}`); }
    }).catch((e: Error) => setLoadError(e.message));
  }, [docId, id]);

  const tables = useMemo(() => (value === undefined ? [] : findTables(value)), [value]);
  const isRaw = tab >= tables.length;

  const update = (next: Json) => { setValue(next); setRaw(JSON.stringify(next, null, 2)); };
  const save = () => {
    if (isRaw) {
      try { JSON.parse(raw); } catch (e) { setRawError((e as Error).message); return; }
      onSave(raw);
    } else onSave(JSON.stringify(value));
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="data-editor" role="dialog" aria-modal="true" aria-label="Edit data" onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}>
        <header>
          <strong>Edit data</strong>
          <span className="muted">Charts and widgets drawn from this data re-render after saving.</span>
          <button type="button" className="close" onClick={onClose} aria-label="Close">✕</button>
        </header>
        {loadError ? <p className="browser-error">{loadError}</p> : value === undefined ? <p className="note">Loading…</p> : (
          <>
            <nav className="tabs">
              {tables.map((t, i) => <button key={t.label} type="button" aria-pressed={tab === i} onClick={() => setTab(i)}>{t.label}</button>)}
              <button type="button" aria-pressed={isRaw} onClick={() => setTab(tables.length)}>JSON</button>
            </nav>
            <div className="data-body">
              {isRaw ? (
                <>
                  <textarea className="raw" spellCheck={false} value={raw} onChange={(e) => { setRaw(e.target.value); setRawError(null); }} />
                  {rawError && <p className="browser-error">{rawError}</p>}
                </>
              ) : (
                <TableEditor rows={getAt(value, tables[tab]!.path) as Row[]} onChange={(rows) => update(setAt(value, tables[tab]!.path, rows))} />
              )}
            </div>
            <footer>
              <button type="button" className="ghost" onClick={onClose}>Cancel</button>
              <button type="button" className="primary" onClick={save}>Save data</button>
            </footer>
          </>
        )}
      </div>
    </div>
  );
}

function TableEditor({ rows, onChange }: { rows: Row[]; onChange(rows: Row[]): void }) {
  const columns = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  // A column's type comes from its existing values, so numbers stay numbers.
  const kind = (c: string) => {
    const vals = rows.map((r) => r[c]).filter((v) => v !== undefined && v !== null);
    if (vals.length && vals.every((v) => typeof v === 'number')) return 'number';
    if (vals.length && vals.every((v) => typeof v === 'boolean')) return 'boolean';
    if (vals.some((v) => typeof v === 'object')) return 'json';
    return 'text';
  };
  const set = (i: number, c: string, v: Json) => onChange(rows.map((r, j) => (j === i ? { ...r, [c]: v } : r)));
  const blank = (): Row => Object.fromEntries(columns.map((c) => [c, kind(c) === 'number' ? 0 : kind(c) === 'boolean' ? false : '']));

  return (
    <div className="table-wrap">
      <table className="data-table">
        <thead><tr>{columns.map((c) => <th key={c}>{c}<span className="muted"> {kind(c)}</span></th>)}<th /></tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {columns.map((c) => {
                const k = kind(c), v = r[c];
                return (
                  <td key={c}>
                    {k === 'boolean' ? <input type="checkbox" checked={v === true} onChange={(e) => set(i, c, e.target.checked)} />
                      : k === 'json' ? <code className="muted">{JSON.stringify(v)}</code>
                      : <input
                          type={k === 'number' ? 'number' : 'text'} value={v === null || v === undefined ? '' : String(v)}
                          onChange={(e) => set(i, c, k === 'number' ? (e.target.value === '' ? null : Number(e.target.value)) : e.target.value)}
                        />}
                  </td>
                );
              })}
              <td><button type="button" className="icon" title="Delete row" aria-label="Delete row" onClick={() => onChange(rows.filter((_, j) => j !== i))}>✕</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <button type="button" className="ghost add-row" onClick={() => onChange([...rows, blank()])}>+ Add row</button>
    </div>
  );
}
