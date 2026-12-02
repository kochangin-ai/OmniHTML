import { useEffect, useState } from 'react';
import type { RecentDoc } from '@omnihtml/shared';
import { api } from './api.ts';

interface OpenActions {
  onOpen(path: string): void;
  onPick(): void;
  onBrowse(): void;
}

export function OpenBar({ current, busy, onOpen, onPick, onBrowse }: OpenActions & { current: string | null; busy: boolean }) {
  const [path, setPath] = useState(current ?? '');
  const [recent, setRecent] = useState<RecentDoc[]>([]);
  useEffect(() => { setPath(current ?? ''); }, [current]);
  useEffect(() => { api.recent().then(setRecent).catch(() => setRecent([])); }, [current]);

  return (
    <div className="open-bar">
      {/* With a document open, saving is what the bar puts first. */}
      <button type="button" className={current ? 'ghost' : 'primary'} onClick={onPick} disabled={busy} title="Open file… (Ctrl+O)">Open file…</button>
      <button type="button" className="ghost" onClick={onBrowse} title="Browse folders">Browse</button>
      <form onSubmit={(e) => { e.preventDefault(); if (path.trim()) onOpen(path.trim()); }}>
        <input
          aria-label="HTML file path"
          placeholder="…or paste a path, e.g. C:\reports\q3.html"
          value={path}
          onChange={(e) => setPath(e.target.value)}
          list="recent-docs"
          spellCheck={false}
        />
        <datalist id="recent-docs">
          {recent.map((r) => <option key={r.path} value={r.path}>{r.name}</option>)}
        </datalist>
        <button type="submit" className="ghost" disabled={busy || !path.trim()}>{busy ? '…' : 'Go'}</button>
      </form>
    </div>
  );
}

export function Welcome({ onOpen, onPick, onBrowse }: OpenActions) {
  const [recent, setRecent] = useState<RecentDoc[]>([]);
  useEffect(() => { api.recent().then(setRecent).catch(() => setRecent([])); }, []);
  return (
    <section className="welcome">
      <p className="kicker">OmniHTML Studio</p>
      <h1>HTML is the new <span>Black.</span></h1>

      <div className="dropzone">
        <p className="dropzone-title">Drop an HTML file anywhere in this window</p>
        <div className="dropzone-actions">
          <button type="button" className="primary" onClick={onPick}>Open file… <kbd>Ctrl O</kbd></button>
          <button type="button" className="ghost" onClick={onBrowse}>Browse folders</button>
        </div>
        <p className="muted small">Files are only read. Nothing is written until saving arrives.</p>
      </div>

      {recent.length > 0 && (
        <>
          <h3>Recent</h3>
          <ul className="recent">
            {recent.map((r) => (
              <li key={r.path}>
                <button type="button" onClick={() => onOpen(r.path)}>
                  <span className="recent-name"><strong>{r.name}</strong><span className="muted">{ago(r.openedAt)}</span></span>
                  <span className="muted path">{r.path}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="welcome-foot"><a href="/">← About OmniHTML</a></p>
    </section>
  );
}

function ago(iso: string): string {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (!Number.isFinite(s)) return '';
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}
