// Frames for the GIFs the VS Code Marketplace page shows, which takes no SVG:
//   agent: .github/assets/vscode.svg (a CSS animation), held still at each tenth of a second.
//   theme: the editor in the extension's own webview page, in VS Code's default dark and light themes.
// Each scene's frames go to .e2e/readme/<scene>/, and gif.py turns them into .github/assets/<scene>.gif.
// Run: npm run build && node scripts/readme/stills.ts [scene ...] && python scripts/readme/gif.py agent theme
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createApp, DocStore } from '@omnihtml/server';
import { Browser, sleep } from '../../tests/e2e/cdp.ts';
import { page } from '../../vscode/src/webview.ts';

const ROOT = join(import.meta.dirname, '..', '..');
const OUT = join(ROOT, '.e2e', 'readme');
const wanted = process.argv.slice(2);
const runs = (scene: string) => !wanted.length || wanted.includes(scene);

// VS Code's default themes (Dark Modern, Light Modern): the colors the editor takes from them.
const BASE = { '--vscode-font-family': '"Segoe WPC", "Segoe UI", sans-serif', '--vscode-font-size': '13px' };
const DARK: Record<string, string> = {
  ...BASE, '--vscode-foreground': '#cccccc', '--vscode-descriptionForeground': '#9d9d9d',
  '--vscode-editor-background': '#1f1f1f', '--vscode-sideBar-background': '#181818', '--vscode-editorGroupHeader-tabsBackground': '#181818',
  '--vscode-button-background': '#0078d4', '--vscode-button-foreground': '#ffffff', '--vscode-button-hoverBackground': '#026ec1',
  '--vscode-input-background': '#313131', '--vscode-input-border': '#3c3c3c', '--vscode-panel-border': '#2b2b2b', '--vscode-widget-border': '#313131',
  '--vscode-focusBorder': '#0078d4', '--vscode-list-hoverBackground': '#2a2d2e', '--vscode-list-activeSelectionBackground': '#04395e',
  '--vscode-list-activeSelectionForeground': '#ffffff', '--vscode-list-inactiveSelectionBackground': '#37373d', '--vscode-textLink-foreground': '#4daafc',
  '--vscode-menu-background': '#1f1f1f', '--vscode-editorWidget-background': '#202020', '--vscode-icon-foreground': '#cccccc',
  '--vscode-disabledForeground': '#cccccc80', '--vscode-symbolIcon-classForeground': '#ee9d28', '--vscode-symbolIcon-variableForeground': '#75beff',
  '--vscode-scrollbarSlider-background': '#79797966', '--vscode-errorForeground': '#f85149', '--vscode-editorWarning-foreground': '#cca700',
};
const LIGHT: Record<string, string> = {
  ...BASE, '--vscode-foreground': '#3b3b3b', '--vscode-descriptionForeground': '#717171',
  '--vscode-editor-background': '#ffffff', '--vscode-sideBar-background': '#f8f8f8', '--vscode-editorGroupHeader-tabsBackground': '#f8f8f8',
  '--vscode-button-background': '#005fb8', '--vscode-button-foreground': '#ffffff', '--vscode-button-hoverBackground': '#0258a8',
  '--vscode-input-background': '#ffffff', '--vscode-input-border': '#cecece', '--vscode-panel-border': '#e5e5e5', '--vscode-widget-border': '#e5e5e5',
  '--vscode-focusBorder': '#005fb8', '--vscode-list-hoverBackground': '#f2f2f2', '--vscode-list-activeSelectionBackground': '#e8e8e8',
  '--vscode-list-activeSelectionForeground': '#000000', '--vscode-list-inactiveSelectionBackground': '#e4e6f1', '--vscode-textLink-foreground': '#005fb8',
  '--vscode-menu-background': '#ffffff', '--vscode-editorWidget-background': '#f8f8f8', '--vscode-icon-foreground': '#3b3b3b',
  '--vscode-disabledForeground': '#61616180', '--vscode-symbolIcon-classForeground': '#d67e00', '--vscode-symbolIcon-variableForeground': '#007acc',
  '--vscode-scrollbarSlider-background': '#64646466', '--vscode-errorForeground': '#f85149', '--vscode-editorWarning-foreground': '#bf8803',
};

const b = await Browser.launch(9363);
/** A scene's frames, and when each was taken (ms). */
function scene(name: string) {
  const dir = join(OUT, name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const times: number[] = [];
  return {
    async shot(at: number) {
      writeFileSync(join(dir, `${String(times.length).padStart(4, '0')}.png`), await b.screenshot());
      times.push(at);
    },
    done() { writeFileSync(join(dir, 'times.json'), JSON.stringify(times)); console.log(`${name}: ${times.length} frames`); },
  };
}

try {
  if (runs('agent')) {
    // Twice the size, for sharp text once it is made smaller.
    await b.send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 560, deviceScaleFactor: 2, mobile: false });
    await b.goto(pathToFileURL(join(ROOT, '.github', 'assets', 'vscode.svg')).href);
    const s = scene('agent');
    const LOOP = 11000;
    for (let t = 0; t < LOOP; t += 100) {
      await b.eval(`(() => {
        for (const a of document.getAnimations()) { a.pause(); a.currentTime = ${t}; }
        return new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))));
      })()`);
      await s.shot(t);
    }
    s.done();
  }

  if (runs('theme')) {
    const tmp = mkdtempSync(join(tmpdir(), 'omni-stills-'));
    const file = join(tmp, 'launch-brief.html');
    copyFileSync(join(import.meta.dirname, 'demo.html'), file);
    const store = new DocStore(join(tmp, 'state'));
    const app = await createApp({ port: 5391, store, sdkFile: join(ROOT, 'sdk', 'dist', 'omni-sdk.js'), clientDir: join(ROOT, 'client', 'dist') });
    await app.listen();
    const doc = store.open(file);
    // The extension's webview page, on a site of its own, as VS Code gives it.
    const host = createServer((_req, res) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(page(app.uiOrigin, doc.docId)); });
    await new Promise<void>((ok) => host.listen(5390, '127.0.0.2', ok));
    try {
      await b.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 760, deviceScaleFactor: 1, mobile: false });
      await b.send('Emulation.setLocaleOverride', { locale: 'en-US' });
      await b.send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.acquireVsCodeApi = () => ({ postMessage() {} });' });
      await b.goto('http://127.0.0.2:5390/');
      const studio = <T>(x: string) => b.evalInFrame<T>('/studio/', x);
      for (let i = 0; i < 100 && !(await studio<boolean>('!!window.__omni?.ready').catch(() => false)); i++) await sleep(100);
      const wear = async (kind: string, vars: Record<string, string>) => {
        await b.eval(`(() => {
          const s = document.documentElement.style;
          for (const n of [...s].filter((p) => p.startsWith('--vscode-'))) s.removeProperty(n);
          for (const [n, v] of Object.entries(${JSON.stringify(vars)})) s.setProperty(n, v);
          document.body.className = 'vscode-${kind}';
          return true;
        })()`);
        await sleep(500);
      };
      await wear('dark', DARK);
      // A card picked, so the design panel shows its controls.
      const [fx, fy] = await studio<[number, number]>(`(() => { const r = document.querySelector('.canvas iframe').getBoundingClientRect(); return [r.left, r.top]; })()`);
      const [ex, ey] = await b.evalInFrame<[number, number]>('/doc/', `(() => { const r = document.querySelector('.card, .stat, section h2, h2').getBoundingClientRect(); return [r.left + 14, r.top + r.height / 2]; })()`);
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await b.send('Input.dispatchMouseEvent', { type, x: fx + ex, y: fy + ey, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 });
      await studio('document.activeElement?.blur?.(), true');
      await sleep(800);
      const s = scene('theme');
      await s.shot(0);
      await wear('light', LIGHT);
      await s.shot(2600);
      await s.shot(4000);
      s.done();
    } finally {
      await app.close();
      host.close();
      rmSync(tmp, { recursive: true, force: true });
    }
  }
} finally {
  b.close();
}
process.exit(0);
