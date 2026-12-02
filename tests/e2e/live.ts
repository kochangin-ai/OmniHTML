// E2E for script-drawn content: pick parts of a chart, edit their text or data,
// and check the change landed in the data the script draws from.
// Run: npm run build && npm run e2e:live
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp, DocStore } from '@omnihtml/server';
import { Browser, sleep } from './cdp.ts';

const ROOT = join(import.meta.dirname, '..', '..');
const tmp = mkdtempSync(join(tmpdir(), 'omni-live-'));
const dyn = join(tmp, 'dyn.html');
const report = join(tmp, 'q3.html');
copyFileSync(join(ROOT, 'fixtures', 'edge', 'hidden-dynamic.html'), dyn);
copyFileSync(join(ROOT, 'fixtures', 'real', 'q3-report.html'), report);

const app = await createApp({
  port: 5390,
  store: new DocStore(join(tmp, 'state')),
  sdkFile: join(ROOT, 'sdk', 'dist', 'omni-sdk.js'),
  clientDir: join(ROOT, 'client', 'dist'),
});
await app.listen();
const b = await Browser.launch(9341);
await b.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

let failures = 0;
const check = (ok: boolean, msg: string) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) failures++; };
interface Omni {
  ready: boolean; editingId: string | null; state: { dirty: boolean; cursor: number } | null;
  live: { text: string; editable: boolean; inPlace: boolean; generated: boolean } | null;
  record: { fields: { key: string; value: unknown }[] } | null;
  styles: { computed: { backgroundColor: string } } | null;
}
const omni = () => b.eval<Omni>('({ ...window.__omni, select: undefined, selectSelector: undefined })');
async function until(fn: () => Promise<boolean>, ms = 8000): Promise<boolean> {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(80)) if (await fn().catch(() => false)) return true;
  return false;
}
const pickBy = async (selector: string, text?: string) => {
  await b.eval(`window.__omni.selectSelector(${JSON.stringify(selector)}); true`);
  return until(async () => { const l = (await omni()).live; return !!l && (text === undefined || l.text === text); }, 4000);
};
const center = () => b.eval<[number, number]>(`(() => { const r = document.querySelector('.box.selected').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
async function dblclick(): Promise<void> {
  const [x, y] = await center();
  for (const clickCount of [1, 2]) {
    await b.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount });
    await b.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount });
  }
}
const key = (k: string, code: string, vk: number, modifiers = 0) => b.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers });
/** Wait for an edit to land, re-render and save. */
const landed = async (file: string, pattern: RegExp) => until(async () => pattern.test(readFileSync(file, 'utf8')) && (await omni()).ready && !(await omni()).state?.dirty, 12000);

try {
  await b.goto(`${app.uiOrigin}/studio/?open=${encodeURIComponent(dyn)}`);
  check(await until(async () => (await omni()).ready), 'opened the chart page');
  // These checks read the file after each edit, so turn on "Auto-save to file" (off by default: edits go to a draft).
  await b.eval(`(() => { const c = document.querySelector('.autosave input'); if (c && !c.checked) c.click(); return true; })()`);

  await sleep(600);

  // A chart bar is selectable even though the script created it.
  check(await pickBy('#chart > div:nth-of-type(2)', 'Q2'), 'selects a script-made chart bar');
  const bar = (await omni()).live!;
  check(bar.generated && bar.editable && bar.inPlace, 'the bar label can be edited in place');
  check(await until(async () => (await omni()).record?.fields.map((f) => `${f.key}=${f.value}`).join() === 'label=Q2,value=18'), 'shows the data record behind the bar');

  // Double-click the label and retype it: the data changes, the chart re-renders.
  await dblclick();
  check(await until(async () => !!(await omni()).editingId), 'double-click edits the script-drawn label');
  await key('a', 'KeyA', 65, 2);
  await b.send('Input.insertText', { text: '2분기' });
  await key('Enter', 'Enter', 13);
  check(await landed(dyn, /"label": "2분기", "value": 18/), 'label change written into the JSON data');
  check(await until(async () => (await omni()).live?.text === '2분기'), 'selection follows the re-rendered bar');

  // Change a value with no text on screen (the bar height) through the record.
  await until(async () => (await omni()).record?.fields.some((f) => f.key === 'value') ?? false);
  await b.eval(`(() => {
    const field = [...document.querySelectorAll('.record .field')].find((f) => f.textContent.startsWith('value'));
    const input = field.querySelector('input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '40');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    input.blur();
    return true;
  })()`);
  check(await landed(dyn, /"label": "2분기", "value": 40/), 'record value written as a number');

  // A heading the script composes from two values: the edited part maps to one of them.
  check(await pickBy('#chart-title', '분기별 매출 (억 원)'), 'selects the script-filled heading');
  await dblclick();
  await until(async () => !!(await omni()).editingId);
  await key('a', 'KeyA', 65, 2);
  await b.send('Input.insertText', { text: '분기별 이익 (억 원)' });
  await key('Enter', 'Enter', 13);
  check(await landed(dyn, /"title": "분기별 이익"/), 'heading change written into the title value only');
  check(/"unit": "억 원"/.test(readFileSync(dyn, 'utf8')), 'the unit value is untouched');

  // Color one script-made bar: a rule in the override stylesheet.
  check(await pickBy('#chart > div:nth-of-type(3)', 'Q3'), 'selects another bar');
  await until(async () => b.eval<boolean>(`!!document.querySelectorAll('.d-section')[2]?.querySelector('.swatch[title="#2563EB"]')`));
  await b.eval(`[...document.querySelectorAll('.d-section')].find((s) => s.textContent.startsWith('Fill')).querySelector('.swatch[title="#2563EB"]').click(); true`);
  check(await landed(dyn, /<style data-omni-overrides>\n#chart > div:nth-of-type\(3\) \{ background-color: #2563EB \}\n<\/style>/), 'style rule saved for the script-made bar');
  check(await until(async () => (await omni()).styles?.computed.backgroundColor === '#2563EB'), 'the bar shows the new color right away');

  // A clock the script computes: nothing to trace, nothing written.
  const before = readFileSync(dyn, 'utf8');
  check(await pickBy('#clock'), 'selects the live clock');
  await dblclick();
  await until(async () => !!(await omni()).editingId);
  await key('a', 'KeyA', 65, 2);
  await b.send('Input.insertText', { text: '12:00' });
  await key('Enter', 'Enter', 13);
  check(await until(async () => b.eval<boolean>(`document.querySelector('.toast')?.textContent.includes('computes this text') ?? false`)), 'explains that a computed value cannot be changed');
  check(readFileSync(dyn, 'utf8') === before, 'file untouched');

  // An SVG chart whose data lives in the script code itself.
  await b.goto(`${app.uiOrigin}/studio/?open=${encodeURIComponent(report)}`);
  await until(async () => (await omni()).ready);
  await sleep(600);
  let found = false;
  for (let k = 1; k <= 60 && !found; k++) found = await pickBy(`#trend > svg > text:nth-of-type(${k})`, '1,284');
  check(found, 'selects the "1,284" label inside the SVG chart');
  check(!!(await omni()).live?.editable && !(await omni()).live?.inPlace, 'SVG text is editable through an overlay');
  check(await until(async () => (await omni()).record?.fields.map((f) => f.key).join() === 'q,rev,op'), 'finds the {q, rev, op} record in the script');
  await b.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); true`);
  check(await until(async () => b.eval<boolean>(`document.activeElement?.closest('.overlay-edit') !== null`)), 'Enter opens the overlay input');
  await b.send('Input.insertText', { text: '1,300' });
  await key('Enter', 'Enter', 13);
  check(await landed(report, /\{q:"3Q26", rev:1300, op:168\}/), 'number written into the script data');

  writeFileSync(join(ROOT, '.e2e', 'live.png'), await b.screenshot());
} catch (e) {
  failures++;
  console.error(e);
} finally {
  b.close();
  await app.close();
  rmSync(tmp, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} failure(s)` : '\nall script-drawn content checks passed');
process.exit(failures ? 1 : 0);
