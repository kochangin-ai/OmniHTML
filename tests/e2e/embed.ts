// E2E for the editor inside VS Code: framed, as the extension's webview has it, it tells the page
// around it what is picked and picks what it is told, and leaves opening files to VS Code.
// Run: npm run build && npm run e2e:embed
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp, DocStore, elementInfos } from '@omnihtml/server';
import { page } from '../../vscode/src/webview.ts';
import { Browser, sleep } from './cdp.ts';

const ROOT = join(import.meta.dirname, '..', '..');
const tmp = mkdtempSync(join(tmpdir(), 'omni-embed-'));
const file = join(tmp, 'page.html');
writeFileSync(file, `<!doctype html>
<html lang="en">
<head><title>Embed</title><style>body { margin: 0; padding: 30px; font: 16px sans-serif; } p { margin: 4px 0; } #one { color: #333; }</style></head>
<body>
<main id="m">
  <h1 id="t">Title</h1>
  <p id="one">One</p>
  <p id="two">Two</p>
</main>
</body>
</html>
`);

const store = new DocStore(join(tmp, 'state'));
const app = await createApp({
  port: 5395,
  store,
  sdkFile: join(ROOT, 'sdk', 'dist', 'omni-sdk.js'),
  clientDir: join(ROOT, 'client', 'dist'),
});
await app.listen();
// The extension opens the file and frames the editor on it.
const doc = store.open(file);
// Stands in for the webview. A loopback address of its own: a site apart from the editor's and the
// document's, and one Chrome lets frame loopback (a blank page may not).
const host = createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html' });
  // The extension's own webview page, which VS Code gives its theme.
  if (req.url === '/webview') res.end(page(app.uiOrigin, doc.docId));
  else res.end('<!doctype html><title>Webview</title><body style="margin: 0"></body>');
});
await new Promise<void>((ok) => host.listen(5396, '127.0.0.2', ok));
const ids = new Map(elementInfos(doc.session).map((e) => [e.attrs.id ?? e.tag, e.id]));
const b = await Browser.launch(9356);
await b.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

let failures = 0;
const check = (ok: boolean, msg: string) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) failures++; };
async function until(fn: () => Promise<boolean>, ms = 8000): Promise<boolean> {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(80)) if (await fn().catch(() => false)) return true;
  return false;
}
interface Told { type: string; docId: string; ids: string[]; rules?: { text: string; reach?: number }[]; html?: boolean; on?: boolean }
/** Frame the editor in the blank page, as the webview does, and keep what it tells the page. */
const frame = (query: string) => b.eval(`(() => {
  document.body.innerHTML = '';
  window.told = [];
  const f = document.createElement('iframe');
  f.style.cssText = 'width: 1300px; height: 800px; border: 0; display: block';
  f.src = ${JSON.stringify(`${app.uiOrigin}/studio/`)} + ${JSON.stringify(query)};
  document.body.append(f);
  // What the webview passes on (Chrome's own frames talk too).
  onmessage = (e) => {
    if (e.source !== f.contentWindow || !String(e.data?.type).startsWith('omni-embed:')) return;
    told.push(e.data);
    // Answered as the extension does: whether the picked code goes to the agent.
    if (e.data.type === 'omni-embed:attach') {
      if (typeof e.data.on === 'boolean') window.attachOn = e.data.on;
      f.contentWindow.postMessage({ type: 'omni-embed:attach', on: !!window.attachOn, can: true }, '*');
    }
    // And the notes it keeps.
    if (e.data.type === 'omni-embed:notes') {
      window.notes ??= [];
      if (e.data.add) window.notes.push({ note: 'n' + window.notes.length, text: e.data.add.text, state: 'waiting', id: e.data.add.id, where: '<p> line 1' });
      if (e.data.remove) window.notes = window.notes.filter((n) => n.note !== e.data.remove);
      f.contentWindow.postMessage({ type: 'omni-embed:notes', notes: window.notes }, '*');
    }
  };
  return true;
})()`);
const told = () => b.eval<Told[]>('window.told');
const studio = <T>(expression: string) => b.evalInFrame<T>('/studio/', expression);
const selected = () => studio<string | null>('window.__omni.selectedId');
/** Where an element of the document is in the blank page: through the editor's frame and the page's. */
async function centerOf(htmlId: string): Promise<[number, number]> {
  const [fx, fy] = await b.eval<[number, number]>(`(() => { const r = document.querySelector('iframe').getBoundingClientRect(); return [r.left, r.top]; })()`);
  const [cx, cy] = await studio<[number, number]>(`(() => { const r = document.querySelector('.canvas iframe').getBoundingClientRect(); return [r.left, r.top]; })()`);
  const [ex, ey] = await b.evalInFrame<[number, number]>('/doc/', `(() => { const r = document.getElementById(${JSON.stringify(htmlId)}).getBoundingClientRect(); return [r.left + 12, r.top + r.height / 2]; })()`);
  return [fx + cx + ex, fy + cy + ey];
}
async function click(htmlId: string, modifiers = 0): Promise<void> {
  const [x, y] = await centerOf(htmlId);
  await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, modifiers });
  await b.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1, modifiers });
  await b.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1, modifiers });
}
const tell = (id: string) => b.eval(`document.querySelector('iframe').contentWindow.postMessage({ type: 'omni-embed:select', id: ${JSON.stringify(id)} }, '*'); true`);

try {
  await b.goto('http://127.0.0.2:5396/');
  await frame(`?doc=${doc.docId}&embed=vscode`);
  check(await until(() => studio<boolean>('!!window.__omni?.ready')), 'opened in a frame');
  check(await studio<boolean>('!document.querySelector(".open-bar") && !document.querySelector(".brand")'), 'with no file opening of its own');
  check(await studio<boolean>('document.querySelector(".autosave input").checked'), 'writing edits into the file, which the code editor next to it shows');
  check(await studio<boolean>('location.search.includes("embed=vscode")'), 'still embedded once the address is rewritten');

  // The code editor next to it shows the code; the layers are a side bar, away until asked for.
  const layers = () => studio<{ width: number; rows: number; tab: string }>(`(() => ({
    width: document.querySelector('.panel.left').getBoundingClientRect().width,
    rows: document.querySelectorAll('.layers .row').length,
    tab: document.querySelector('.layers-tab')?.getAttribute('aria-label') ?? '',
  }))()`);
  check(await studio<boolean>('!document.querySelector(".code")'), 'with no code panel of its own');
  const away = await layers();
  check(away.width === 0 && away.rows === 0 && away.tab === 'Show layers', `the layers start away, with a tab to bring them (${JSON.stringify(away)})`);
  await studio('document.querySelector(".layers-tab").click()');
  const out = await layers();
  check(out.width > 200 && out.rows > 0 && out.tab === 'Hide layers', `the tab brings them out (${JSON.stringify(out)})`);
  await studio('document.querySelector(".layers-tab").click()');
  check((await layers()).width === 0, 'and puts them away again');
  // The page has its room back: wait for it to be laid out there before clicking in it.
  const pageBox = () => studio<string>(`JSON.stringify(document.querySelector('.canvas iframe').getBoundingClientRect())`);
  for (let last = '', t0 = Date.now(); Date.now() - t0 < 3000; await sleep(150)) { const now = await pageBox(); if (now === last) break; last = now; }

  // Picked in the page: the page around is told.
  await click('one');
  check(await until(async () => (await selected()) === ids.get('one')), 'a click picks');
  check(await until(async () => (await told()).at(-1)?.ids.join() === ids.get('one')), 'and the page around is told');
  const first = (await told()).at(-1)!;
  check(first.type === 'omni-embed:select' && first.docId === doc.docId, `which element of which document (${JSON.stringify(first)})`);
  await click('two', 8);
  check(await until(async () => (await told()).at(-1)?.ids.join() === [ids.get('one'), ids.get('two')].join()), 'Shift adds to it, the main element first');

  // Told by the page around: the code's cursor is in the title.
  const before = (await told()).length;
  await tell(ids.get('t')!);
  check(await until(async () => (await selected()) === ids.get('t')), 'what the code points at is picked');
  check(await studio<boolean>('!!document.querySelector(".box.selected")'), 'and shown picked in the page');
  await sleep(300);
  check((await told()).length === before, 'without telling it back, which would turn the code cursor into a selection');
  await click('two');
  check(await until(async () => (await told()).at(-1)?.ids.join() === ids.get('two')), 'the next pick is told again');

  // Only the page around may tell it what to pick.
  await b.evalInFrame('/doc/', `parent.postMessage({ type: 'omni-embed:select', id: ${JSON.stringify(ids.get('one'))} }, '*'); true`);
  await sleep(300);
  check((await selected()) === ids.get('two'), 'the document itself cannot');

  // Its CSS too: HTML and CSS can both be on, and the code editor is told what is.
  const lastSelect = async () => (await told()).filter((m) => m.type === 'omni-embed:select').at(-1);
  const rulesTold = async () => (await lastSelect())?.rules?.map((r) => r.text).join(' | ') ?? null;
  const kind = (k: string) => studio(`[...document.querySelectorAll('.bar .code-kind button')].find((x) => x.textContent === ${JSON.stringify(k)}).click()`);
  const pressed = () => studio<string>(`[...document.querySelectorAll('.bar .code-kind button')].filter((x) => x.getAttribute('aria-pressed') === 'true').map((x) => x.textContent).join('+')`);
  check(await studio<boolean>('!document.querySelector(".code-rule, .add-chat")'), 'with no list of the rules, and no button to add to the chat: all of it goes');
  await kind('CSS');
  check(await pressed() === 'HTML+CSS', 'CSS turns on beside HTML');
  check(await until(async () => (await rulesTold()) === 'p' && (await lastSelect())?.html === true && (await lastSelect())?.ids[0] === ids.get('two')), `both are told: the rule it is drawn with, and its HTML (${JSON.stringify(await lastSelect())})`);
  await click('one');
  check(await until(async () => (await rulesTold()) === '#one | p'), `for the next pick, all its rules, its own first (${await rulesTold()})`);
  // The agent is told which rules the other elements share: changing one of those changes them too.
  const reach = (await lastSelect())?.rules?.map((r) => r.reach).join();
  check(reach === '1,2', `each with how many elements of the page it draws (${reach})`);
  await kind('HTML');
  check(await pressed() === 'CSS' && await until(async () => (await lastSelect())?.html === false && (await rulesTold()) === '#one | p'), 'HTML turned off: only the rules');
  await kind('CSS');
  check(await pressed() === 'HTML' && await until(async () => { const last = await lastSelect(); return last?.html === true && !last.rules; }), 'turning off the last one turns on the other: never nothing');

  // Whether the agent is told every piece: a switch, as the extension says it is.
  const attached = () => studio<boolean | null>(`document.querySelector('.attach input')?.checked ?? null`);
  check(await attached() === false, 'the switch to attach the code to the agent shows, off');
  const asked = (await told()).length;
  await studio(`document.querySelector('.attach input').click()`);
  check(await until(async () => (await told()).slice(asked).some((m) => m.type === 'omni-embed:attach' && m.on === true)), 'turning it on asks the extension to');
  check(await until(async () => (await attached()) === true), 'and it shows on once the extension says it is');
  writeFileSync(join(ROOT, '.e2e', 'embed-bar.png'), await b.screenshot());
  check(await until(async () => (await told()).slice(asked).some((m) => m.type === 'omni-embed:select' && m.ids[0] === ids.get('one'))), 'the code is told again, to be marked rather than selected');
  await studio(`document.querySelector('.attach input').click()`);
  check(await until(async () => (await attached()) === false), 'and it turns off again');

  // A note for the agent on the picked element: from its bar, kept by the extension, pinned on it.
  check(await studio<boolean>(`!!document.querySelector('.element-bar .note-btn')`), 'the element bar has a note button');
  await studio(`document.querySelector('.element-bar .note-btn').click()`);
  check(await until(() => studio<boolean>(`!!document.querySelector('.note-pop input')`)), 'which opens a box for a few words');
  await studio(`(() => { const i = document.querySelector('.note-pop input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'make it bold'); i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await studio(`document.querySelector('.note-pop button[type=submit]').click()`);
  check(await until(async () => (await told()).some((m) => m.type === 'omni-embed:notes' && (m as Told & { add?: { id: string; text: string } }).add?.text === 'make it bold' && (m as Told & { add?: { id: string } }).add?.id === ids.get('one'))), 'the note goes to the extension, on the picked element');
  check(await until(() => studio<boolean>(`document.querySelector('.note-pin')?.textContent === '1'`)), 'and a numbered pin shows on the element');
  await studio(`document.querySelector('.note-pin').click()`);
  check(await until(() => studio<boolean>(`document.querySelector('.notes-list .note-main textarea')?.value === 'make it bold'`)), 'the pin opens the notes, with the note in them');
  check(await studio<boolean>(`[...document.querySelectorAll('.tabs-bar button')].some((x) => x.textContent === 'Notes · 1')`), 'the Notes tab counts the waiting ones');
  writeFileSync(join(ROOT, '.e2e', 'embed-notes.png'), await b.screenshot());
  await studio(`document.querySelector('.notes-list .note-act[aria-label^="Delete"]').click()`);
  check(await until(() => studio<boolean>(`!document.querySelector('.note-pin') && !document.querySelector('.notes-list')`)), 'deleted, its pin goes too');

  // In the extension's own webview page, it wears VS Code's theme, which VS Code gives that page
  // (colors on its root, the kind as a class of its body): the page passes it on, and each change.
  const { identifier } = await b.send<{ identifier: string }>('Page.addScriptToEvaluateOnNewDocument', { source: 'window.acquireVsCodeApi = () => ({ postMessage() {} });' });
  await b.goto('http://127.0.0.2:5396/webview');
  check(await until(() => studio<boolean>('!!window.__omni?.ready')), "opened in the extension's webview page");
  check(await studio<boolean>('!document.documentElement.dataset.host'), 'with no theme given, it keeps its own colors');
  const wear = (kind: string, vars: Record<string, string>) => b.eval(`(() => {
    for (const [name, value] of Object.entries(${JSON.stringify(vars)})) document.documentElement.style.setProperty(name, value);
    document.body.className = ${JSON.stringify(`vscode-${kind}`)};
    return true;
  })()`);
  const look = () => studio<Record<string, string>>(`(() => ({
    theme: document.documentElement.dataset.theme ?? '',
    scheme: getComputedStyle(document.documentElement).colorScheme,
    panel: getComputedStyle(document.querySelector('.tabs-bar')).backgroundColor,
    ink: getComputedStyle(document.querySelector('.tabs-bar button[aria-selected="true"]')).color,
    accent: getComputedStyle(document.querySelector('.tabs-bar button[aria-selected="true"]')).borderBottomColor,
    page: getComputedStyle(document.querySelector('.canvas')).backgroundColor,
  }))()`);
  await wear('dark', {
    '--vscode-foreground': 'rgb(204, 204, 204)', '--vscode-descriptionForeground': 'rgb(157, 157, 157)', '--vscode-editor-background': 'rgb(30, 30, 30)',
    '--vscode-sideBar-background': 'rgb(37, 37, 38)', '--vscode-button-background': 'rgb(14, 99, 156)', '--vscode-button-foreground': 'rgb(255, 255, 255)',
    '--vscode-input-background': 'rgb(60, 60, 60)', '--vscode-panel-border': 'rgb(68, 68, 68)', '--vscode-font-family': 'Segoe UI, sans-serif',
  });
  check(await until(async () => (await look()).panel === 'rgb(37, 37, 38)'), `a dark theme: the panels take its colors (${JSON.stringify(await look())})`);
  const dark = await look();
  check(dark.theme === 'dark' && dark.scheme === 'dark' && dark.ink === 'rgb(204, 204, 204)' && dark.accent === 'rgb(14, 99, 156)', `its text and accent, and dark controls (${JSON.stringify(dark)})`);
  check(dark.page === 'rgb(255, 255, 255)', 'the page being edited keeps its own');
  writeFileSync(join(ROOT, '.e2e', 'embed-dark.png'), await b.screenshot());
  await wear('light', { '--vscode-sideBar-background': 'rgb(243, 243, 243)', '--vscode-foreground': 'rgb(97, 97, 97)' });
  check(await until(async () => { const l = await look(); return l.panel === 'rgb(243, 243, 243)' && l.scheme === 'light'; }), 'and a change of theme is followed');
  await b.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  await b.goto('http://127.0.0.2:5396/');

  // Not embedded: it keeps to itself.
  await frame(`?doc=${doc.docId}`);
  check(await until(() => studio<boolean>('!!window.__omni?.ready')), 'opened in a frame without being embedded');
  await click('one');
  check(await until(async () => (await selected()) === ids.get('one')), 'a click picks');
  await sleep(300);
  check((await told()).length === 0 && await studio<boolean>('!!document.querySelector(".open-bar")'), `but the page around is not told, and files open as usual (${JSON.stringify(await told())})`);
  await tell(ids.get('t')!);
  await sleep(300);
  check((await selected()) === ids.get('one'), 'nor does it pick what the page around tells it');
  writeFileSync(join(ROOT, '.e2e', 'embed.png'), await b.screenshot());
} catch (e) {
  failures++;
  console.error(e);
} finally {
  b.close();
  await app.close();
  host.close();
  rmSync(tmp, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} failure(s)` : '\nall embed checks passed');
process.exit(failures ? 1 : 0);
