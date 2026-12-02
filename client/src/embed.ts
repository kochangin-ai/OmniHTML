// Inside a VS Code webview: the extension around the editor shows the code, so the editor tells it
// what is selected and selects what the code points at (see EmbedToHost in shared).
import type { EmbedFromHost, EmbedTheme, EmbedToHost } from '@omnihtml/shared';

/** Read once: the address is rewritten when a document opens. */
export const embedded = new URLSearchParams(location.search).get('embed') === 'vscode';

/** The query that keeps the editor embedded across the rewrite. */
export const embedQuery = embedded ? '&embed=vscode' : '';

export function toHost(msg: EmbedToHost): void {
  // The webview's origin is VS Code's own; nothing in the message is private.
  if (embedded) window.parent.postMessage(msg, '*');
}

// VS Code's theme: the editor wears it (app.css maps its own colors to VS Code's under data-host).
// Listened for from the start, before anything is drawn, and asked for once.
const KINDS = new Set<EmbedTheme['kind']>(['light', 'dark', 'high-contrast', 'high-contrast-light']);
function wear(theme: EmbedTheme): void {
  const root = document.documentElement;
  // No colors given (not VS Code's webview after all): the editor keeps its own.
  if (!Object.keys(theme.vars).some((name) => name.startsWith('--vscode-'))) return;
  for (const name of [...root.style].filter((p) => p.startsWith('--vscode-'))) root.style.removeProperty(name);
  for (const [name, value] of Object.entries(theme.vars)) if (/^--vscode-[\w-]+$/.test(name) && typeof value === 'string') root.style.setProperty(name, value);
  root.dataset.host = 'vscode';
  root.dataset.theme = theme.kind === 'light' || theme.kind === 'high-contrast-light' ? 'light' : 'dark';
  root.dataset.contrast = theme.kind.startsWith('high-contrast') ? 'high' : 'normal';
}
if (embedded) {
  window.addEventListener('message', (e) => {
    const msg = e.data as EmbedTheme | null;
    if (e.source === window.parent && msg?.type === 'omni-embed:theme' && KINDS.has(msg.kind) && msg.vars && typeof msg.vars === 'object') wear(msg);
  });
  window.parent.postMessage({ type: 'omni-embed:theme' }, '*');
}

export function fromHost(fn: (msg: EmbedFromHost) => void): () => void {
  if (!embedded) return () => undefined;
  const on = (e: MessageEvent) => {
    const msg = e.data as EmbedFromHost | null;
    if (e.source !== window.parent || !msg) return;
    if ((msg.type === 'omni-embed:select' && typeof msg.id === 'string') || (msg.type === 'omni-embed:attach' && typeof msg.on === 'boolean')
      || (msg.type === 'omni-embed:notes' && Array.isArray(msg.notes))) fn(msg);
  };
  window.addEventListener('message', on);
  return () => window.removeEventListener('message', on);
}
