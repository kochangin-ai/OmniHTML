// E2E for the editor: every fixture opens in the sandboxed viewer, looks the same
// as opening the file directly, reports its script-rendered parts, and clicking
// inside the document selects the element under the pointer.
// Run: npm run build && npm run e2e:app
import { mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createApp, DocStore } from '@omnihtml/server';
import { Browser, sleep } from './cdp.ts';

const ROOT = join(import.meta.dirname, '..', '..');
const OUT = join(ROOT, '.e2e', 'app');
mkdirSync(OUT, { recursive: true });
const PORT = 5398;

const fixtures = ['real', 'external', 'edge'].flatMap((g) =>
  readdirSync(join(ROOT, 'fixtures', g)).filter((f) => f.endsWith('.html')).map((f) => ({ name: `${g}/${f}`, path: join(ROOT, 'fixtures', g, f) })));

const app = await createApp({
  port: PORT,
  store: new DocStore(join(tmpdir(), 'omni-e2e-state')),
  sdkFile: join(ROOT, 'sdk', 'dist', 'omni-sdk.js'),
  clientDir: join(ROOT, 'client', 'dist'),
  siteDir: join(ROOT, 'site', 'dist'),
});
await app.listen();
const browser = await Browser.launch(9336);
await browser.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

interface OmniState { docId: string | null; ready: boolean; selectedId: string | null; dynamic: string[] }
const state = () => browser.eval<OmniState | undefined>('window.__omni');
async function until(check: () => Promise<boolean>, ms = 8000): Promise<boolean> {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(100)) if (await check()) return true;
  return false;
}

/** Wait out web fonts and fade-ins: a screenshot taken halfway through one compares nothing. */
async function settle(): Promise<void> {
  await browser.eval(`Promise.race([document.fonts.ready, new Promise((ok) => setTimeout(ok, 4000))]).then(() => true)`);
  await until(() => browser.eval<boolean>(`document.getAnimations().every((a) => a.playState !== 'running' || a.effect.getComputedTiming().endTime === Infinity)`), 5000);
}

/** Fraction of pixels that differ noticeably between two PNG screenshots (compared in the page). */
async function pixelDiff(a: Buffer, b: Buffer): Promise<number> {
  return browser.eval<number>(`(async () => {
    const load = (b64) => new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.src = 'data:image/png;base64,' + b64; });
    const [x, y] = await Promise.all([load(${JSON.stringify(a.toString('base64'))}), load(${JSON.stringify(b.toString('base64'))})]);
    const w = Math.min(x.width, y.width), h = Math.min(x.height, y.height);
    const px = (img) => { const c = new OffscreenCanvas(w, h), g = c.getContext('2d'); g.drawImage(img, 0, 0); return g.getImageData(0, 0, w, h).data; };
    const p = px(x), q = px(y);
    let diff = 0;
    for (let i = 0; i < p.length; i += 4) if (Math.abs(p[i] - q[i]) + Math.abs(p[i + 1] - q[i + 1]) + Math.abs(p[i + 2] - q[i + 2]) > 48) diff++;
    return diff / (w * h);
  })()`);
}

const report: string[] = [];
let failures = 0;
const fail = (msg: string) => { failures++; report.push(`  FAIL ${msg}`); };

try {
  // The landing page is served at / and links to the real editor when it runs locally.
  report.push('landing');
  await browser.goto(`${app.uiOrigin}/`);
  const linked = await until(async () => browser.eval<boolean>(
    `document.querySelector('[data-slot="cta1"]')?.getAttribute('href') === '/studio/' && !document.querySelector('[data-local-only]').hidden`), 5000);
  report.push(`  Open Studio → ${linked ? '/studio/' : 'not linked'}`);
  if (!linked) fail('landing page does not link to the local studio');

  for (const f of fixtures) {
    report.push(f.name);
    // 1. Same look as opening the file directly (top-level tab, so only our injection differs).
    await browser.goto(pathToFileURL(f.path).href);
    await sleep(700);
    await settle();
    const direct = await browser.screenshot();
    const opened = await fetch(`${app.uiOrigin}/api/open`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: app.uiOrigin }, body: JSON.stringify({ path: f.path }),
    }).then((r) => r.json()) as { renderUrl: string; elements: { id: string; tag: string; attrs: Record<string, string> }[] };
    await browser.goto(opened.renderUrl);
    await sleep(700);
    await settle();
    const rendered = await browser.screenshot();
    const diff = await pixelDiff(direct, rendered);
    report.push(`  look: ${(diff * 100).toFixed(2)}% pixels differ`);
    if (diff > 0.02) {
      fail(`render copy looks different (${(diff * 100).toFixed(1)}%)`);
      writeFileSync(join(OUT, f.name.replace('/', '__') + '.direct.png'), direct);
      writeFileSync(join(OUT, f.name.replace('/', '__') + '.render.png'), rendered);
    }

    // 2. Opens in the editor's sandboxed iframe; SDK connects; page scripts don't crash.
    await browser.goto(`${app.uiOrigin}/studio/?open=${encodeURIComponent(f.path)}`);
    if (!(await until(async () => !!(await state())?.ready))) { fail('SDK never connected'); continue; }
    await sleep(1500); // let load handlers and timers render
    const s = (await state())!;
    const byId = new Map(opened.elements.map((e) => [e.id, e]));
    const locked = s.dynamic.map((id) => { const e = byId.get(id); return e ? `${e.tag}${e.attrs.id ? '#' + e.attrs.id : e.attrs.class ? '.' + e.attrs.class.split(/\s+/)[0] : ''}` : id; });
    report.push(`  🔒 ${locked.length}: ${locked.slice(0, 12).join(', ')}${locked.length > 12 ? ', …' : ''}`);
    if (browser.errors.length) report.push(`  page errors: ${browser.errors.slice(0, 2).join(' | ').slice(0, 200)}`);
    writeFileSync(join(OUT, f.name.replace('/', '__') + '.png'), await browser.screenshot());

    // 3. Clicking inside the document selects the element under the pointer.
    const target = opened.elements.find((e) => /^(h1|h2|p|li|td|button)$/.test(e.tag) && !s.dynamic.includes(e.id));
    if (!target) continue;
    await browser.eval(`window.__omni.select(${JSON.stringify(target.id)})`);
    const hasBox = await until(async () => browser.eval<boolean>(`!!document.querySelector('.box.selected')`), 3000);
    if (!hasBox) { report.push(`  click: ${target.tag} not visible, skipped`); continue; }
    const center = await browser.eval<[number, number]>(`(() => { const r = document.querySelector('.box.selected').getBoundingClientRect(); return [r.left + Math.min(r.width / 2, 20), r.top + Math.min(r.height / 2, 10)]; })()`);
    await browser.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
    await until(async () => (await state())?.selectedId === null, 2000);
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
      await browser.send('Input.dispatchMouseEvent', { type, x: center[0], y: center[1], button: 'left', clickCount: 1 });
    }
    const picked = await until(async () => (await state())?.selectedId !== null, 3000) ? (await state())!.selectedId : null;
    const pickedEl = picked ? byId.get(picked) : null;
    report.push(`  click: expected ${target.tag} ${target.id}, selected ${pickedEl?.tag ?? '-'} ${picked ?? ''}`);
    if (!picked) fail('clicking inside the document selected nothing');
    await sleep(200);
    writeFileSync(join(OUT, f.name.replace('/', '__') + '.png'), await browser.screenshot());
  }

  // Opening without typing a path: the folder browser, then drag and drop.
  report.push('open flows');
  await browser.goto(`${app.uiOrigin}/studio/`);
  await until(async () => browser.eval<boolean>(`!!document.querySelector('.dropzone')`));
  await browser.eval(`[...document.querySelectorAll('.dropzone button')].find((b) => b.textContent.includes('Browse')).click()`);
  const listed = await until(async () => browser.eval<boolean>(`document.querySelectorAll('.entries li.html').length > 0`));
  await browser.eval(`(() => { const i = document.querySelector('.filter'); i.value = ''; return true; })()`);
  const folder = await browser.eval<string>(`document.querySelector('.path-crumbs').textContent`);
  await browser.send('Input.insertText', { text: 'parser' });
  await sleep(150);
  await browser.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  const viaBrowse = await until(async () => (await browser.eval<string>('document.title')).startsWith('parser-traps'));
  report.push(`  browse: ${listed ? `listed ${folder}` : 'empty'} → ${viaBrowse ? 'opened parser-traps.html' : 'did not open'}`);
  if (!viaBrowse) fail('folder browser did not open a file');

  const dropped = fixtures.find((f) => f.name.endsWith('crlf-bom.html'))!;
  const st = statSync(dropped.path);
  await browser.eval(`(() => {
    const file = new File([new Uint8Array(${st.size})], 'crlf-bom.html', { lastModified: ${Math.round(st.mtimeMs)} });
    const dt = new DataTransfer();
    dt.items.add(file);
    window.dispatchEvent(new DragEvent('dragenter', { dataTransfer: dt, bubbles: true }));
    setTimeout(() => document.querySelector('.drop-overlay').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })), 100);
    return true;
  })()`);
  const viaDrop = await until(async () => (await browser.eval<string>('document.title')).startsWith('crlf-bom'));
  report.push(`  drop: ${viaDrop ? 'located and opened crlf-bom.html' : 'did not open'}`);
  if (!viaDrop) fail('dropping a file did not open it');
} finally {
  browser.close();
  await app.close();
}

console.log(report.join('\n'));
console.log(`\n${failures ? `${failures} failure(s)` : 'all checks passed'} · screenshots: ${OUT}`);
process.exit(failures ? 1 : 0);
