// E2E for the power features: tables, copy/paste, turning text types, fonts,
// multi-selection and layout. Works on a temporary copy of a real report.
// Run: npm run build && npm run e2e:power
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ElementInfo } from '@omnihtml/shared';
import { createApp, DocStore } from '@omnihtml/server';
import { Browser, sleep } from './cdp.ts';

const ROOT = join(import.meta.dirname, '..', '..');
const tmp = mkdtempSync(join(tmpdir(), 'omni-power-'));
const file = join(tmp, 'report.html');
copyFileSync(join(ROOT, 'fixtures', 'real', 'q3-report.html'), file);

const app = await createApp({
  port: 5387,
  store: new DocStore(join(tmp, 'state')),
  sdkFile: join(ROOT, 'sdk', 'dist', 'omni-sdk.js'),
  clientDir: join(ROOT, 'client', 'dist'),
});
await app.listen();
const b = await Browser.launch(9344);
await b.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

let failures = 0;
const check = (ok: boolean, msg: string) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) failures++; };
interface Omni { ready: boolean; selectedId: string | null; editingId: string | null; multi: string[]; state: { dirty: boolean; cursor: number; canUndo: boolean } | null }
const omni = () => b.eval<Omni>('({ ...window.__omni, select: undefined, selectSelector: undefined })');
async function until(fn: () => Promise<boolean>, ms = 8000): Promise<boolean> {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(80)) if (await fn().catch(() => false)) return true;
  return false;
}
const read = () => readFileSync(file, 'utf8');
const elements = () => b.eval<ElementInfo[]>(`fetch('/api/doc/' + window.__omni.docId).then((r) => r.json()).then((d) => d.elements)`);
const select = async (id: string) => { await b.eval(`window.__omni.select(${JSON.stringify(id)})`); await until(async () => (await omni()).selectedId === id && b.eval<boolean>(`!!document.querySelector('.box.selected')`)); await sleep(150); };
async function step(fn: () => Promise<unknown>): Promise<boolean> {
  const before = (await omni()).state?.cursor;
  await fn();
  return until(async () => { const s = (await omni()).state; return !!s && s.cursor !== before && !s.dirty; }, 10000);
}
const clickText = (selector: string, text: string) => b.eval(`(() => {
  const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((x) => x.textContent.trim() === ${JSON.stringify(text)} || x.textContent.includes(${JSON.stringify(text)}));
  if (!el) throw new Error('no ' + ${JSON.stringify(text)});
  el.click(); return true;
})()`);
const choose = (rowLabel: string, value: string) => b.eval(`(() => {
  const row = [...document.querySelectorAll('.d-row')].find((r) => r.querySelector('.d-label')?.textContent === ${JSON.stringify(rowLabel)});
  const sel = row.querySelector('select');
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, ${JSON.stringify(value)});
  sel.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
})()`);
const typeNumber = (rowLabel: string, value: string) => b.eval(`(() => {
  const row = [...document.querySelectorAll('.d-row')].find((r) => r.querySelector('.d-label')?.textContent === ${JSON.stringify(rowLabel)});
  const input = row.querySelector('.num');
  input.focus();
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)});
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.blur();
  return true;
})()`);
const key = (k: string, code: string, vk: number, modifiers = 0) => b.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers });
const rowsOf = (html: string) => (/<tbody>([\s\S]*?)<\/tbody>/.exec(html)![1]!.match(/<tr/g) ?? []).length;
const headCells = (html: string) => (/<thead>([\s\S]*?)<\/thead>/.exec(html)![1]!.match(/<th[\s>]/g) ?? []).length;

try {
  const original = read();
  await b.goto(`${app.uiOrigin}/studio/?open=${encodeURIComponent(file)}`);
  check(await until(async () => (await omni()).ready), 'opened');
  await b.eval(`(() => { const c = document.querySelector('.autosave input'); if (c && !c.checked) c.click(); return true; })()`);
  let els = await elements();

  // ---- 1. Tables
  const firstTd = els.find((e) => e.tag === 'td' && e.text === '디지털 커머스')!;
  await select(firstTd.id);
  check(await until(async () => b.eval<boolean>(`[...document.querySelectorAll('.d-section h3')].some((h) => h.textContent === 'Table')`)), 'selecting a cell shows table tools');
  const rowsBefore = rowsOf(read());
  check(await step(async () => {
    await clickText('.tt-grid button', 'Row below');
    check(await until(async () => !!(await omni()).editingId), 'the new row\'s first cell opens for typing');
    await b.send('Input.insertText', { text: '신규 사업' });
    await key('Tab', 'Tab', 9);
    await until(async () => !!(await omni()).editingId);
    await b.send('Input.insertText', { text: '42' });
    await key('Enter', 'Enter', 13);
  }), 'new row saved');
  const html1 = read();
  check(rowsOf(html1) === rowsBefore + 1, 'one row added to the body');
  check(/디지털 커머스[\s\S]*?<\/tr>\s*<tr><td>신규 사업<\/td><td>42<\/td><td><\/td><td class="up"><\/td>\s*<td style="text-align:left;padding-left:20px"><\/td>/.test(html1) || /<tr><td>신규 사업<\/td><td>42<\/td><td><\/td><td class="up"><\/td><td style="text-align:left;padding-left:20px"><\/td>/.test(html1),
    'new row right below, typed with Tab, keeping cell classes and styles');

  els = await elements();
  await select(els.find((e) => e.tag === 'td' && e.text === '394')!.id);
  const colsBefore = headCells(read());
  check(await step(() => clickText('.tt-grid button', 'Column right')), 'column added');
  check(headCells(read()) === colsBefore + 1 && /<th>3Q25 매출<\/th><th><\/th>|<th>3Q25 매출<\/th>\s*<th><\/th>/.test(read()), 'every row got a cell after the column (header gets a th)');
  check(await step(() => clickText('.tt-grid button', 'Move column →')), 'column moved');
  check(/<td>클라우드 솔루션<\/td><td><\/td><td>394<\/td><td>486<\/td>/.test(read()) && /<th>사업부<\/th>\s*<th><\/th>\s*<th>3Q25 매출<\/th>/.test(read()), 'cells moved together in every row');
  check(await step(() => clickText('.tt-grid button', 'Delete column')), 'column deleted');
  check(headCells(read()) === colsBefore, 'back to the original column count');

  // ---- 2. Paste HTML from elsewhere: two blocks go in after the selection, in order.
  els = await elements();
  const para = els.find((e) => e.tag === 'p' && e.text.length > 20)!;
  await select(para.id);
  check(await step(() => b.eval(`(() => {
    const dt = new DataTransfer();
    dt.setData('text/html', '<h3>Pasted heading</h3><p onclick="x()">Pasted <b>text</b></p>');
    dt.setData('text/plain', 'Pasted heading\\n\\nPasted text');
    window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }));
    return true;
  })()`)), 'paste saved');
  check(/<\/p>\s*<h3>Pasted heading<\/h3>\s*<p>Pasted <b>text<\/b><\/p>/.test(read()), 'pasted blocks follow the paragraph, in order, without scripts');

  // Copy the selected element: its exact source goes to the clipboard.
  await b.eval(`(() => { window.__copied = null; navigator.clipboard.write = async (items) => { window.__copied = await (await items[0].getType('text/html')).text(); }; return true; })()`);
  await select(para.id);
  await b.eval(`document.dispatchEvent(new ClipboardEvent('copy', { bubbles: true })); true`);
  check(await until(async () => {
    const copied = await b.eval<string | null>('window.__copied');
    return !!copied && copied.startsWith('<p') && read().includes(copied);
  }), 'copy puts the element\'s exact source on the clipboard');

  // ---- 3. Turn into: paragraph → heading → bulleted list → paragraph.
  const outer = await b.eval<string>(`fetch('/api/doc/' + window.__omni.docId + '/source/${para.id}?outer=1').then((r) => r.json()).then((d) => d.text)`);
  const inner = outer.replace(/^<p[^>]*>/, '').replace(/<\/p>$/, '');
  const pOpen = /^<p[^>]*>/.exec(outer)![0];
  check(await step(() => choose('Type', 'h2')), 'paragraph turned into a heading');
  check(read().includes(pOpen.replace('<p', '<h2') + inner + '</h2>'), 'tag changed, attributes and content bytes kept');
  check(await step(() => choose('Type', 'ul')), 'heading turned into a list');
  check(read().includes(`<li>${inner}</li></ul>`), 'content now inside a list item');
  check(await step(() => choose('Type', 'p')), 'list turned back into a paragraph');
  check(read().includes(`<p>${inner}</p>`), 'list item became a paragraph again');

  // ---- 4. Font from the page's own fonts.
  els = await elements();
  const h2 = els.find((e) => e.tag === 'h2')!;
  await select(h2.id);
  await until(async () => b.eval<boolean>(`[...document.querySelectorAll('.d-row .d-label')].some((l) => l.textContent === 'Font')`));
  const fontOptions = await b.eval<string[]>(`[...[...document.querySelectorAll('.d-row')].find((r) => r.querySelector('.d-label')?.textContent === 'Font').querySelectorAll('option')].map((o) => o.value).filter(Boolean)`);
  check(fontOptions.length > 0, `font list offers the page's fonts (${fontOptions.slice(0, 3).join(', ')})`);
  const font = fontOptions.find((f) => /mono|consol/i.test(f)) ?? fontOptions[fontOptions.length - 1]!;
  check(await step(() => choose('Font', font)), 'font saved');
  check(read().includes(`font-family: &quot;${font}&quot;`) || read().includes(`font-family: ${font}`), `font-family set to ${font} with a fallback`);

  // ---- 5. Multi-selection: Shift+click a second element, color both, delete both, undo.
  els = await elements();
  const [k1, k2] = els.filter((e) => e.tag === 'div' && e.attrs.class === 'label').slice(0, 2);
  await select(k1!.id);
  await select(k2!.id);
  const [x2, y2] = await b.eval<[number, number]>(`(() => { const r = document.querySelector('.box.selected').getBoundingClientRect(); return [r.left + 10, r.top + r.height / 2]; })()`);
  await select(k1!.id);
  await b.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x2, y: y2, button: 'left', clickCount: 1, modifiers: 8 });
  await b.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x2, y: y2, button: 'left', clickCount: 1, modifiers: 8 });
  check(await until(async () => (await omni()).multi.includes(k2!.id)), 'Shift+click adds to the selection');
  check(await b.eval<boolean>(`document.querySelector('.element-bar')?.textContent.includes('2 selected')`), 'toolbar shows "2 selected"');
  await until(async () => b.eval<boolean>(`!!document.querySelector('.d-row .swatch[title="#DC2626"]')`));
  const colored = await step(() => b.eval(`document.querySelector('.d-row .swatch[title="#DC2626"]').click(); true`));
  check(colored, `color applied to both ${colored ? '' : await b.eval<string>("document.querySelector('.toast')?.textContent ?? 'no toast'")}`);
  check((read().match(/<div class="label" style="color: #DC2626">/g) ?? []).length === 2, 'both elements got the color, in one step');
  const beforeDelete = read();
  check(await step(() => b.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true })); true`)), 'both deleted');
  check(!read().includes('style="color: #DC2626"'), 'both elements gone');
  check(await step(() => b.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true })); true`)), 'undo');
  check(read() === beforeDelete, 'one undo brings both back');

  // ---- 6. Layout: space, border, shadow.
  await select(h2.id);
  await until(async () => b.eval<boolean>(`[...document.querySelectorAll('.d-section h3')].some((h) => h.textContent === 'Layout')`));
  check(await step(() => typeNumber('Space above', '40')), 'space above saved');
  check(await step(() => typeNumber('Border', '2')), 'border saved');
  check(await step(() => b.eval(`[...[...document.querySelectorAll('.d-row')].find((r) => r.querySelector('.d-label')?.textContent === 'Shadow').querySelectorAll('button')].find((x) => x.textContent === 'Soft').click()`)), 'shadow saved');
  const h2Tag = /<h2 [^>]*style="([^"]*)"/.exec(read())?.[1] ?? '';
  check(/margin-top: 40px/.test(h2Tag) && /border-width: 2px; border-style: solid/.test(h2Tag) && /box-shadow: 0 1px 3px/.test(h2Tag), `layout styles written (${h2Tag.slice(0, 120)})`);

  // ---- Undo everything: original bytes.
  for (let i = 0; i < 60 && (await omni()).state?.canUndo; i++) {
    await b.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true })); true`);
    await until(async () => !(await omni()).state?.dirty, 4000);
  }
  check(await until(async () => read() === original, 6000), 'undoing every step restores the original file byte for byte');
  writeFileSync(join(ROOT, '.e2e', 'power.png'), await b.screenshot());
} catch (e) {
  failures++;
  console.error(e);
} finally {
  b.close();
  await app.close();
  rmSync(tmp, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} failure(s)` : '\nall power-feature checks passed');
process.exit(failures ? 1 : 0);
