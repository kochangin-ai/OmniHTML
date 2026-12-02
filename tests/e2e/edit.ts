// E2E for editing: in-place text (with Korean IME), styles, structure, undo,
// saving, outside changes and data blocks. Works on temporary copies of fixtures.
// Run: npm run build && npm run e2e:edit
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ElementInfo } from '@omnihtml/shared';
import { createApp, DocStore } from '@omnihtml/server';
import { Browser, sleep } from './cdp.ts';

const ROOT = join(import.meta.dirname, '..', '..');
const tmp = mkdtempSync(join(tmpdir(), 'omni-edit-'));
const report = join(tmp, 'q3.html');
const dynamic = join(tmp, 'dyn.html');
copyFileSync(join(ROOT, 'fixtures', 'real', 'q3-report.html'), report);
copyFileSync(join(ROOT, 'fixtures', 'edge', 'hidden-dynamic.html'), dynamic);

const app = await createApp({
  port: 5393,
  store: new DocStore(join(tmp, 'state')),
  sdkFile: join(ROOT, 'sdk', 'dist', 'omni-sdk.js'),
  clientDir: join(ROOT, 'client', 'dist'),
  // The native "Save as" dialog cannot run headless: answer it with a fixed path.
  pickSaveFile: async () => join(tmp, 'q3-copy.html'),
});
await app.listen();
const b = await Browser.launch(9339);
await b.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

let failures = 0;
const check = (ok: boolean, msg: string) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) failures++; };
interface Omni { ready: boolean; selectedId: string | null; editingId: string | null; docId: string; state: { dirty: boolean; savedAt: number | null; conflict: boolean; cursor: number } | null; styles: { id: string; computed: { color: string } } | null }
const omni = () => b.eval<Omni>('({ ...window.__omni, select: undefined })');
async function until(fn: () => Promise<boolean>, ms = 8000): Promise<boolean> {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(80)) if (await fn().catch(() => false)) return true;
  return false;
}
const elements = async () => b.eval<ElementInfo[]>(`fetch('/api/doc/' + window.__omni.docId).then((r) => r.json()).then((d) => d.elements)`);
const select = async (id: string) => { await b.eval(`window.__omni.select(${JSON.stringify(id)})`); await until(async () => b.eval<boolean>(`!!document.querySelector('.box.selected')`)); };
const boxCenter = () => b.eval<[number, number]>(`(() => { const r = document.querySelector('.box.selected, .box.editing').getBoundingClientRect(); return [r.left + Math.min(40, r.width / 2), r.top + r.height / 2]; })()`);
const hostKey = (key: string, mods: { ctrl?: boolean; shift?: boolean; alt?: boolean } = {}) =>
  b.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, ctrlKey: ${!!mods.ctrl}, shiftKey: ${!!mods.shift}, altKey: ${!!mods.alt}, bubbles: true })); true`);
const saved = async () => until(async () => { const s = (await omni()).state; return !!s && !s.dirty; }, 10000);
/** Run an action, wait until it lands in the history, then until it is autosaved. */
async function step(fn: () => Promise<unknown>): Promise<boolean> {
  const before = (await omni()).state?.cursor;
  await fn();
  return (await until(async () => (await omni()).state?.cursor !== before)) && saved();
}
const read = () => readFileSync(report, 'utf8');

/** The one replacement that turns a into b. */
function change(a: string, c: string): { removed: string; added: string } {
  let p = 0;
  while (p < a.length && a[p] === c[p]) p++;
  let s = 0;
  while (s < a.length - p && s < c.length - p && a[a.length - 1 - s] === c[c.length - 1 - s]) s++;
  return { removed: a.slice(p, a.length - s), added: c.slice(p, c.length - s) };
}

try {
  const original = read();
  await b.goto(`${app.uiOrigin}/studio/?open=${encodeURIComponent(report)}`);
  check(await until(async () => (await omni()).ready), 'editor opened the copy');
  // These checks read the file after each edit, so turn on "Auto-save to file" (off by default: edits go to a draft).
  await b.eval(`(() => { const c = document.querySelector('.autosave input'); if (c && !c.checked) c.click(); return true; })()`);
  let els = await elements();

  // 1. Double-click a heading, type Korean through an IME, Enter during composition must not finish.
  const h1 = els.find((e) => e.tag === 'h1')!;
  await select(h1.id);
  const [x, y] = await boxCenter();
  for (const clickCount of [1, 2]) {
    await b.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount });
    await b.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount });
  }
  check(await until(async () => (await omni()).editingId === h1.id), 'double-click starts an in-place edit');
  await b.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', code: 'KeyA', modifiers: 2, windowsVirtualKeyCode: 65 });
  await b.send('Input.imeSetComposition', { text: '새', selectionStart: 1, selectionEnd: 1 });
  await b.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 229, nativeVirtualKeyCode: 229 });
  await sleep(150);
  check((await omni()).editingId === h1.id, 'Enter while composing Hangul keeps editing');
  await b.send('Input.insertText', { text: '새 제목' });
  check(await step(async () => {
    await b.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    check(await until(async () => (await omni()).editingId === null), 'Enter finishes the edit');
  }), 'autosaved');
  const afterText = read();
  const oldTitle = /<h1[^>]*>([\s\S]*?)<\/h1>/.exec(original)![1]!;
  const textChange = change(original, afterText);
  // (The same words are also in <title>, so compare the one replacement rather than a string replace.)
  check(textChange.removed === oldTitle && textChange.added === '새 제목', `only the heading text changed on disk (${JSON.stringify(textChange)})`);

  // 2. A color swatch: live in the page, one style attribute in the file.
  els = await elements();
  const para = els.find((e) => e.tag === 'p' && e.can.style && e.text.length > 20)!;
  await select(para.id);
  await until(async () => b.eval<boolean>(`!!document.querySelector('.d-row .swatch[title="#E44D26"]')`));
  check(await step(() => b.eval(`document.querySelector('.d-row .swatch[title="#E44D26"]').click(); true`)), 'autosaved style');
  check(await until(async () => (await omni()).styles?.computed.color === '#E44D26'), 'color shows in the page right away');
  const afterStyle = read();
  check(change(afterText, afterStyle).added === ' style="color: #E44D26"' && change(afterText, afterStyle).removed === '', 'file gained exactly one style attribute');

  // 3. Duplicate, delete, then undo three times: back to the edited heading only.
  const h2 = els.find((e) => e.tag === 'h2')!;
  await select(h2.id);
  check(await step(() => hostKey('d', { ctrl: true })), 'autosaved duplicate');
  check((await omni()).selectedId !== h2.id, 'Ctrl+D duplicates and selects the copy');
  const afterDup = read();
  const dup = change(afterStyle, afterDup);
  const h2s = (t: string) => (t.match(/<h2[\s>]/g) ?? []).length;
  check(dup.removed === '' && h2s(afterDup) === h2s(afterStyle) + 1, 'duplicate inserted one copy');
  check(await step(() => hostKey('Delete')), 'autosaved delete');
  check(read() === afterStyle, `deleting the copy restores the bytes ${JSON.stringify(change(afterStyle, read())).slice(0, 300)}`);
  for (let i = 0; i < 3; i++) await step(() => hostKey('z', { ctrl: true }));
  check(await saved(), 'autosaved undo');
  check(read() === afterText, 'three undos restore the file byte for byte');

  // 4. Outside change while clean: the view follows the file.
  writeFileSync(report, read().replace('</body>', '<!-- agent note --></body>'));
  check(await until(async () => b.eval<boolean>(`document.querySelector('.toast')?.textContent.includes('changed on disk') ?? false`), 6000), 'outside change reloads the view');
  await until(async () => (await omni()).ready);

  // Outside change with unsaved edits: conflict, then reapply ours on top.
  await b.eval(`(() => { const c = document.querySelector('.autosave input'); if (c.checked) c.click(); return true; })()`);
  els = await elements();
  const p2 = els.find((e) => e.tag === 'p' && e.can.style)!;
  await select(p2.id);
  await until(async () => b.eval<boolean>(`!!document.querySelector('.d-row .swatch[title="#16A34A"]')`));
  await b.eval(`document.querySelector('.d-row .swatch[title="#16A34A"]').click(); true`);
  await until(async () => !!(await omni()).state?.dirty);
  writeFileSync(report, read().replace('<!-- agent note -->', '<!-- agent note 2 -->'));
  check(await until(async () => b.eval<boolean>(`!!document.querySelector('.conflict')`), 6000), 'conflict banner appears');
  await b.eval(`document.querySelector('.conflict .primary').click(); true`);
  await until(async () => !(await omni()).state?.conflict);
  await hostKey('s', { ctrl: true });
  check(await saved(), 'saved after reapplying');
  const merged = read();
  check(merged.includes('<!-- agent note 2 -->') && merged.includes('color: #16A34A'), 'file has both the outside change and our edit');
  await b.eval(`(() => { const c = document.querySelector('.autosave input'); if (!c.checked) c.click(); return true; })()`);

  // 5. Drafts: with auto-save to file off, edits stay in a draft until Save; Save as writes a new file.
  await b.eval(`(() => { const c = document.querySelector('.autosave input'); if (c.checked) c.click(); return true; })()`);
  const docId = (await omni()).docId;
  const fileBefore = read();
  els = await elements();
  await select(els.find((e) => e.tag === 'h2')!.id);
  await until(async () => b.eval<boolean>(`!!document.querySelector('.d-row .swatch[title="#7C3AED"]')`));
  await b.eval(`document.querySelector('.d-row .swatch[title="#7C3AED"]').click(); true`);
  await until(async () => !!(await omni()).state?.dirty);
  await sleep(1800);
  const draft = join(tmp, 'state', 'drafts', `${docId}.html`);
  check(read() === fileBefore, 'with auto-save off, the file is untouched');
  check(existsSync(draft) && readFileSync(draft, 'utf8').includes('#7C3AED'), 'the edit is kept in a draft copy');
  check(await b.eval<boolean>(`document.querySelector('.save-state').textContent.includes('not in the file')`), 'status says the draft is not in the file');
  await hostKey('s', { ctrl: true });
  check(await saved(), 'Ctrl+S saves');
  check(read().includes('#7C3AED') && !existsSync(draft), 'Save writes the file and clears the draft');

  await select(els.find((e) => e.tag === 'h2')!.id);
  await b.eval(`document.querySelector('.d-row .swatch[title="#16A34A"]').click(); true`);
  await until(async () => !!(await omni()).state?.dirty);
  const beforeSaveAs = read();
  await b.eval(`[...document.querySelectorAll('.doc-actions button')].find((x) => x.textContent.includes('Save as')).click(); true`);
  const switched = await until(async () => (await b.eval<string>('document.title')).startsWith('q3-copy'));
  check(switched, `Save as switches to the new file ${switched ? '' : await b.eval<string>("document.querySelector('.toast')?.textContent ?? 'no toast'")}`);
  const copyFile = join(tmp, 'q3-copy.html');
  check(existsSync(copyFile) && readFileSync(copyFile, 'utf8').includes('#16A34A'), 'the new file has the edits');
  check(read() === beforeSaveAs, 'the original file is unchanged');

  await b.eval(`document.querySelector('.d-row .swatch[title="#DC2626"]')?.click(); true`);
  await until(async () => !!(await omni()).state?.dirty);
  await b.eval(`window.confirm = () => true; [...document.querySelectorAll('.doc-actions button')].find((x) => x.textContent.includes('Discard')).click(); true`);
  check(await until(async () => (await omni()).ready && !(await omni()).state?.dirty), 'Discard throws away unsaved edits');
  check(!readFileSync(copyFile, 'utf8').includes('#DC2626'), 'discarded edit never reached the file');
  await b.eval(`(() => { const c = document.querySelector('.autosave input'); if (!c.checked) c.click(); return true; })()`);

  // 5b. The design panel's sections fold by their heads, stay folded from one selection to the
  // next, and fold or open all at once with Alt.
  const sections = () => b.eval<{ title: string; open: boolean; body: boolean }[]>(`[...document.querySelectorAll('.d-section')].map((s) => ({
    title: s.querySelector('h3').textContent, open: s.querySelector('.d-head').getAttribute('aria-expanded') === 'true', body: s.children.length > 1,
  }))`);
  const head = (title: string, alt = false) => b.eval(`[...document.querySelectorAll('.d-head')].find((x) => x.textContent === ${JSON.stringify(title)}).dispatchEvent(new MouseEvent('click', { bubbles: true, altKey: ${alt} })); true`);
  const textOf = async () => (await sections()).find((s) => s.title === 'Text');
  const headings = (await elements()).filter((e) => e.tag === 'h2');
  await select(headings[0]!.id);
  await until(async () => !!(await textOf()));
  check((await sections()).every((s) => s.open && s.body), 'every section starts open');
  await head('Text');
  check(await until(async () => (await textOf())?.open === false && (await textOf())?.body === false), 'a click on its head folds a section, leaving only the head');
  await select(headings.at(-1)!.id);
  check(await until(async () => (await textOf())?.open === false), 'and it stays folded for the next selection');
  await head('Text');
  check(await until(async () => (await textOf())?.open === true && !!(await b.eval<boolean>(`!!document.querySelector('select[aria-label="Weight"]')`))), 'opened again, with the weight now a list');
  await head('Fill', true);
  check(await until(async () => (await sections()).every((s) => !s.open)), 'Alt+click folds them all');
  await head('Fill', true);
  check(await until(async () => (await sections()).every((s) => s.open)), 'and opens them all again');

  // 6. Data block: edit a number in the table, the chart re-renders from it.
  await b.goto(`${app.uiOrigin}/studio/?open=${encodeURIComponent(dynamic)}`);
  await until(async () => (await omni()).ready);
  els = await elements();
  const data = els.find((e) => e.can.data)!;
  await b.eval(`window.__omni.select(${JSON.stringify(data.id)})`);
  await until(async () => b.eval<boolean>(`[...document.querySelectorAll('button.wide')].some((x) => x.textContent.includes('Edit data'))`));
  await b.eval(`[...document.querySelectorAll('button.wide')].find((x) => x.textContent.includes('Edit data')).click(); true`);
  check(await until(async () => b.eval<boolean>(`!!document.querySelector('.data-table input[type=number]')`)), 'data opens as a table with number cells');
  await b.eval(`(() => {
    const input = document.querySelector('.data-table input[type=number]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '30');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await b.eval(`[...document.querySelectorAll('.data-editor footer button')].find((x) => x.textContent.includes('Save')).click(); true`);
  await until(async () => (await omni()).ready === false, 3000);
  check(await until(async () => (await omni()).ready && !(await omni()).state?.dirty, 10000), 'data saved and the page re-rendered');
  const dyn = readFileSync(dynamic, 'utf8');
  check(/"value":30/.test(dyn) && /"label":"Q2","value":18/.test(dyn.replace(/\s/g, '')), 'JSON updated, numbers kept as numbers');

  const shot = await b.screenshot();
  writeFileSync(join(ROOT, '.e2e', 'edit.png'), shot);
} catch (e) {
  failures++;
  console.error(e);
} finally {
  b.close();
  await app.close();
  rmSync(tmp, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} failure(s)` : '\nall editing checks passed');
process.exit(failures ? 1 : 0);
