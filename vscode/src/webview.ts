// The page in the webview: it frames the editor, served from the extension, and passes the messages
// between the two on. Apart from the rest (no vscode import), so the end-to-end tests can serve it.
import { randomBytes } from 'node:crypto';

/**
 * The webview: the editor in a frame, and the messages between it and the extension passed through.
 * VS Code gives the webview its theme (--vscode-* colors on the root, the kind as a class of the
 * body); the frame is another page, so it is passed on, at its asking and on every change.
 */
export function page(ui: string, docId: string): string {
  const nonce = randomBytes(16).toString('base64');
  return `<!doctype html>
<html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; frame-src ${ui}; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'">
<style>html, body { margin: 0; padding: 0; height: 100%; overflow: hidden; background: var(--vscode-editor-background, #fff); } iframe { display: block; width: 100%; height: 100%; border: 0; }</style>
</head><body>
<iframe id="studio" src="${ui}/studio/?doc=${docId}&embed=vscode" allow="clipboard-read; clipboard-write"></iframe>
<script nonce="${nonce}">
  const vscode = acquireVsCodeApi(), frame = document.getElementById('studio'), ui = ${JSON.stringify(ui)};
  const theme = () => {
    const style = document.documentElement.style, vars = {}, kinds = document.body.classList;
    for (let i = 0; i < style.length; i++) if (style[i].startsWith('--vscode-')) vars[style[i]] = style.getPropertyValue(style[i]).trim();
    const kind = kinds.contains('vscode-high-contrast-light') ? 'high-contrast-light' : kinds.contains('vscode-high-contrast') ? 'high-contrast' : kinds.contains('vscode-dark') ? 'dark' : 'light';
    return { type: 'omni-embed:theme', kind, vars };
  };
  const tellTheme = () => frame.contentWindow.postMessage(theme(), ui);
  new MutationObserver(tellTheme).observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
  new MutationObserver(tellTheme).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  frame.addEventListener('load', tellTheme);
  addEventListener('message', (e) => {
    const msg = e.data;
    if (!msg || typeof msg.type !== 'string' || !msg.type.startsWith('omni-embed:')) return;
    if (e.source === frame.contentWindow) {
      if (e.origin !== ui) return;
      if (msg.type === 'omni-embed:theme') tellTheme();
      else vscode.postMessage(msg);
    } else frame.contentWindow.postMessage(msg, ui);
  });
</script>
</body></html>`;
}
