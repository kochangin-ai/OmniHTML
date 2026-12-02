import { useEffect, useMemo, useRef, useState } from 'react';
import type { BrowseResult } from '@omnihtml/shared';
import { api } from './api.ts';

const SEP = /[\\/]/;

/** In-app folder browser: works everywhere, including where no native dialog exists. */
export function FileBrowser({ start, onOpen, onClose }: { start: string | null; onOpen(path: string): void; onClose(): void }) {
  const [data, setData] = useState<BrowseResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const [active, setActive] = useState(0);
  const filterRef = useRef<HTMLInputElement>(null);

  const go = (dir?: string) => {
    setError(null);
    setFilter('');
    setActive(0);
    api.browse(dir).then(setData).catch((e: Error) => setError(e.message));
  };
  useEffect(() => { go(start ?? undefined); filterRef.current?.focus(); }, [start]);

  const entries = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return (data?.entries ?? []).filter((e) => !q || e.name.toLowerCase().includes(q));
  }, [data, filter]);

  const choose = (i: number) => {
    const e = entries[i];
    if (!e) return;
    if (e.kind === 'dir') go(e.path);
    else onOpen(e.path);
  };

  // Path segments as clickable crumbs: C:\ › Users › me › Desktop
  const crumbs = useMemo(() => {
    if (!data) return [];
    const sep = data.dir.includes('\\') ? '\\' : '/';
    const rest = data.dir.slice(data.root.length).split(SEP).filter(Boolean);
    return [{ label: data.root, path: data.root }, ...rest.map((name, i) => ({ label: name, path: data.root + rest.slice(0, i + 1).join(sep) }))];
  }, [data]);

  const htmlCount = data?.entries.filter((e) => e.kind === 'html').length ?? 0;

  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div
        className="browser"
        role="dialog"
        aria-modal="true"
        aria-label="Browse for an HTML file"
        onKeyDown={(e) => {
          if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
          else if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, entries.length - 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
          else if (e.key === 'Enter') { e.preventDefault(); choose(active); }
          else if (e.key === 'Backspace' && !filter && data?.parent) { e.preventDefault(); go(data.parent); }
        }}
      >
        <aside className="places">
          <div className="places-title">Places</div>
          {data?.places.filter((p) => !p.recent).map((p) => (
            <button key={p.path} type="button" className={data.dir === p.path ? 'is-current' : ''} onClick={() => go(p.path)} title={p.path}>{p.label}</button>
          ))}
          {!!data?.places.some((p) => p.recent) && <div className="places-title">Recent folders</div>}
          {data?.places.filter((p) => p.recent).map((p) => (
            <button key={p.path} type="button" className={data.dir === p.path ? 'is-current' : ''} onClick={() => go(p.path)} title={p.path}>{p.label}</button>
          ))}
        </aside>

        <section className="listing">
          <header className="listing-head">
            <button type="button" className="up" disabled={!data?.parent} onClick={() => data?.parent && go(data.parent)} aria-label="Parent folder">↑</button>
            <nav className="path-crumbs" aria-label="Folder path">
              {crumbs.map((c, i) => (
                <span key={c.path}>
                  {i > 0 && <span className="sep">›</span>}
                  <button type="button" onClick={() => go(c.path)}>{c.label}</button>
                </span>
              ))}
            </nav>
            <button type="button" className="close" onClick={onClose} aria-label="Close">✕</button>
          </header>
          <input
            ref={filterRef}
            className="filter"
            placeholder="Filter…   (↑↓ to move, Enter to open, Backspace for parent folder)"
            value={filter}
            onChange={(e) => { setFilter(e.target.value); setActive(0); }}
            aria-label="Filter files"
          />
          {error && <p className="browser-error">{error}</p>}
          <ul className="entries" role="listbox" aria-label="Folder contents">
            {entries.map((e, i) => (
              <li
                key={e.path}
                role="option"
                aria-selected={i === active}
                className={`${e.kind} ${i === active ? 'is-active' : ''}`}
                onMouseEnter={() => setActive(i)}
                onClick={() => choose(i)}
              >
                <span className="icon" aria-hidden>{e.kind === 'dir' ? '📁' : '📄'}</span>
                <span className="name">{e.name}</span>
                {e.kind === 'html' && <span className="meta">{formatSize(e.size)} · {formatDate(e.mtime)}</span>}
              </li>
            ))}
            {data && entries.length === 0 && <li className="none">{filter ? 'No matches' : 'No folders or HTML files here'}</li>}
          </ul>
          <footer className="listing-foot muted">{data ? `${htmlCount} HTML file${htmlCount === 1 ? '' : 's'} in this folder` : 'Loading…'}</footer>
        </section>
      </div>
    </div>
  );
}

const formatSize = (n = 0) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
const formatDate = (t = 0) => new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
