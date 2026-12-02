// E2E for the everyday controls: arrow keys, align and space evenly, group, exact numbers,
// the format painter and the right-click menu. Real mouse and keyboard on a small page.
// Run: npm run build && npm run e2e:quick
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ElementInfo } from '@omnihtml/shared';
import { createApp, DocStore } from '@omnihtml/server';
import { Browser, sleep } from './cdp.ts';

const ROOT = join(import.meta.dirname, '..', '..');
const tmp = mkdtempSync(join(tmpdir(), 'omni-quick-'));
const file = join(tmp, 'quick.html');
const original = `<!doctype html>
<html lang="en">
<head><title>Quick</title>
<style>
  body { margin: 0; padding: 90px 30px 30px; font: 16px sans-serif; }
  .item { width: 100px; height: 60px; background: #ddd; margin-bottom: 10px; }
  .row { display: flex; gap: 12px; margin: 10px 0; }
  .row div { width: 80px; height: 40px; background: #cde; }
  .fancy { color: #b00; background: #fee; border: 2px solid #b00; border-radius: 8px; padding: 12px; font-weight: 700; }
</style>
</head>
<body>
<main id="m">
  <div id="a" class="item">a</div>
  <div id="b" class="item" style="margin-left: 60px">b</div>
  <div id="c" class="item" style="margin-left: 200px">c</div>
  <div id="row" class="row"><div id="r1">1</div><div id="r2">2</div><div id="r3">3</div></div>
  <p id="fancy" class="fancy">Fancy</p>
  <p id="plain">Plain</p>
</main>
</body>
</html>
`;
writeFileSync(file, original);

const app = await createApp({
  port: 5382,
  store: new DocStore(join(tmp, 'state')),
  sdkFile: join(ROOT, 'sdk', 'dist', 'omni-sdk.js'),
  clientDir: join(ROOT, 'client', 'dist'),
});
await app.listen();
const b = await Browser.launch(9348);
await b.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

let failures = 0;
const check = (ok: boolean, msg: string) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) failures++; };
interface Omni { ready: boolean; selectedId: string | null; multi: string[]; state: { dirty: boolean; cursor: number } | null }
const omni = () => b.eval<Omni>('({ ...window.__omni, select: undefined, selectSelector: undefined })');
async function until(fn: () => Promise<boolean>, ms = 6000): Promise<boolean> {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(70)) if (await fn().catch(() => false)) return true;
  return false;
}
const read = () => readFileSync(file, 'utf8');
const has = (selector: string) => b.eval<boolean>(`!!document.querySelector(${JSON.stringify(selector)})`);
const textOf = (selector: string) => b.eval<string>(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? ''`);
const elements = () => b.eval<ElementInfo[]>(`fetch('/api/doc/' + window.__omni.docId).then((r) => r.json()).then((d) => d.elements)`);
const idOf = async (htmlId: string) => (await elements()).find((e) => e.attrs.id === htmlId)!.id;
interface Box { left: number; right: number; top: number; bottom: number; width: number; height: number }
const box = () => b.eval<Box>(`(() => { const r = document.querySelector('.box.selected').getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; })()`);
const select = async (htmlId: string) => {
  const id = await idOf(htmlId);
  await b.eval(`window.__omni.select(${JSON.stringify(id)})`);
  await until(async () => (await omni()).selectedId === id && has('.box.selected'));
  await sleep(130);
  return id;
};
const clickAt = async (x: number, y: number, modifiers = 0, button = 'left') => {
  await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, modifiers });
  await b.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, buttons: button === 'left' ? 1 : 2, clickCount: 1, modifiers });
  await b.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, clickCount: 1, modifiers });
};
/** A point inside the element, away from the handles around its middle. */
const centerOf = async (htmlId: string): Promise<[number, number]> => { await select(htmlId); const r = await box(); return [r.left + 24, r.top + r.height / 2]; };
const key = (name: string, code: string, vk: number, modifiers = 0) => b.send('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code, windowsVirtualKeyCode: vk, modifiers });
const hostKey = (name: string, mods = '') => b.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(name)}, bubbles: true${mods} })); true`);
const clickText = (selector: string, text: string) => b.eval(`(() => {
  const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((x) => x.textContent.includes(${JSON.stringify(text)}));
  if (!el) throw new Error('no ' + ${JSON.stringify(text)});
  el.click(); return true;
})()`);
const clickTitle = (selector: string) => b.eval(`document.querySelector(${JSON.stringify(selector)}).click(); true`);
async function saved(fn: () => Promise<unknown>, ms = 4000): Promise<boolean> {
  const before = (await omni()).state?.cursor;
  await fn();
  return until(async () => { const s = (await omni()).state; return !!s && s.cursor !== before && !s.dirty; }, ms);
}
const undo = async () => {
  await hostKey('z', ', ctrlKey: true');
  await until(async () => !(await omni()).state?.dirty, 3000);
  await sleep(120);
};
const fresh = () => until(async () => read() === original);
const styleOf = (htmlId: string) => new RegExp(`<[a-z0-9]+ id="${htmlId}"[^>]*?style="([^"]*)"`).exec(read())?.[1] ?? '';
const near = (a: number, c: number, slack = 2.5) => Math.abs(a - c) <= slack;
const setNumber = (label: string, value: string) => b.eval(`(() => {
  const field = [...document.querySelectorAll('.num-field')].find((f) => f.querySelector('span').textContent === ${JSON.stringify(label)});
  const input = field.querySelector('input');
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)});
  input.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
})()`);
const pressEnterIn = (label: string) => b.eval(`(() => {
  const field = [...document.querySelectorAll('.num-field')].find((f) => f.querySelector('span').textContent === ${JSON.stringify(label)});
  field.querySelector('input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  return true;
})()`);
const typeNumber = async (label: string, value: string) => {
  await until(() => has('.num-field'));
  await setNumber(label, value);
  await sleep(40);
  await pressEnterIn(label);
};
/** Select several: the first plainly, the rest with Shift+click. */
const selectAll = async (...ids: string[]) => {
  const points: [number, number][] = [];
  for (const id of ids) points.push(await centerOf(id));
  await select(ids[0]!);
  for (const [x, y] of points.slice(1)) await clickAt(x, y, 8);
  await until(async () => (await omni()).multi.length === ids.length - 1);
  await sleep(100);
};
const noMulti = async () => { await hostKey('Escape'); await sleep(80); };

try {
  await b.goto(`${app.uiOrigin}/studio/?open=${encodeURIComponent(file)}`);
  check(await until(async () => (await omni()).ready), 'opened');
  await b.eval(`(() => { const c = document.querySelector('.autosave input'); if (c && !c.checked) c.click(); return true; })()`);

  // Arrow keys: one pixel, ten with Shift, saved as one step when the keys go quiet.
  const [ax, ay] = await centerOf('a');
  await clickAt(ax, ay);
  const steps0 = (await omni()).state!.cursor;
  const r0 = await box();
  check(await saved(async () => {
    for (let i = 0; i < 3; i++) await key('ArrowRight', 'ArrowRight', 39);
    await key('ArrowDown', 'ArrowDown', 40, 8);
  }), 'arrow keys saved');
  check((await omni()).state!.cursor === steps0 + 1, 'a run of presses is one undo step');
  const r1 = await box();
  check(near(r1.left, r0.left + 3) && near(r1.top, r0.top + 10), 'one pixel at a time, ten with Shift');
  check(/translate: 3px 10px/.test(styleOf('a')), `written as a move (${styleOf('a')})`);
  await undo();
  check(await fresh(), 'undo restores the file byte for byte');
  check(await saved(() => hostKey('ArrowLeft')), 'arrow keys work with the focus outside the page too');
  check(/translate: -1px/.test(styleOf('a')), `(${styleOf('a')})`);
  await undo();
  await fresh();

  // Align: several to each other.
  await selectAll('a', 'b', 'c');
  await until(() => has('.align-row'));
  check(await saved(() => clickTitle('.align-row button[title="Align left"]')), 'aligned left');
  check(/translate: -60px/.test(styleOf('b')) && /translate: -200px/.test(styleOf('c')) && !styleOf('a'), `all on the leftmost edge (${styleOf('b')} / ${styleOf('c')})`);
  await undo();
  await fresh();
  check(await saved(() => clickTitle('.align-row button[title="Align right"]')), 'aligned right');
  check(/translate: 200px/.test(styleOf('a')) && /translate: 140px/.test(styleOf('b')) && !/translate/.test(styleOf('c')), 'all on the rightmost edge');
  await undo();
  await fresh();
  check(await saved(() => clickTitle('.align-row button[title="Align top"]')), 'aligned top');
  check(/translate: 0px -70px/.test(styleOf('b')) && /translate: 0px -140px/.test(styleOf('c')), `all on the top edge (${styleOf('b')})`);
  await undo();
  await fresh();
  // Space evenly: the outer two stay; the box of 300 holds 300 of content, so the middle one sits right between.
  check(await saved(() => clickText('.row-btns button', 'Space evenly across')), 'spaced evenly');
  check(/translate: 40px/.test(styleOf('b')) && !/translate/.test(styleOf('a')) && !/translate/.test(styleOf('c')), `the middle one moves, the outer ones stay (${styleOf('b')})`);
  await undo();
  await fresh();
  await noMulti();

  // Align one element inside its parent.
  await select('a');
  const pad = await box();
  await select('m');
  const mainBox = await box();
  await select('a');
  check(await saved(() => clickTitle('.align-row button[title="Align right"]')), 'one element aligned to its parent');
  await sleep(120);
  check(near((await box()).right, mainBox.right), 'against the parent\'s edge');
  check(near(pad.left, mainBox.left), 'starting from the left');
  await undo();
  await fresh();

  // Group: the elements stay where they are; a flex row keeps its layout.
  const rowBefore: Box[] = [];
  for (const id of ['r1', 'r2', 'r3']) { await select(id); rowBefore.push(await box()); }
  await selectAll('r1', 'r2');
  const steps1 = (await omni()).state!.cursor;
  check(await has('.element-bar button[title^="Group"]'), 'the toolbar offers to group');
  check(await saved(() => clickTitle('.element-bar button[title^="Group"]')), 'grouped');
  const groupTag = /<div style="([^"]*)"><div id="r1">1<\/div><div id="r2">2<\/div><\/div><div id="r3">3<\/div>/.exec(read())?.[1] ?? '';
  check(/display: flex; flex-direction: row; gap: 12px/.test(groupTag), `a new div around them, in the row's own layout (${groupTag})`);
  check(/width: auto/.test(groupTag) && /background: none/.test(groupTag), 'free of what ".row div" would give it');
  check((await omni()).state!.cursor === steps1 + 1, 'one undo step');
  check(await until(async () => { const s = await omni(); const e = (await elements()).find((x) => x.id === s.selectedId); return e?.tag === 'div' && !e.attrs.id; }), 'the group is what is selected');
  await sleep(250);
  const rowAfter: Box[] = [];
  for (const id of ['r1', 'r2', 'r3']) { await select(id); rowAfter.push(await box()); }
  check(rowBefore.every((r, i) => near(r.left, rowAfter[i]!.left) && near(r.top, rowAfter[i]!.top)), 'nothing moved on the page');
  await undo();
  check(await fresh(), 'undo removes the group byte for byte');
  await selectAll('a', 'c');
  check(await saved(() => hostKey('g', ', ctrlKey: true')), 'Ctrl+G groups, across an element in between');
  check(/<div>\s*<div id="a"[^>]*>a<\/div>\s*<div id="c"[^>]*>c<\/div>\s*<\/div>\s*<div id="b"/.test(read()), `they come side by side in the group (${/<main[\s\S]*?<div id="row"/.exec(read())?.[0].length})`);
  await undo();
  check(await fresh(), 'undo puts everything back');
  await noMulti();

  // Exact numbers.
  await select('a');
  await typeNumber('W', '240');
  check(await until(async () => /width: 240px/.test(styleOf('a'))), 'width typed in');
  await until(async () => near((await box()).width, 240));
  check(near((await box()).width, 240), 'the box follows');
  await typeNumber('H', '90');
  check(await until(async () => /height: 90px/.test(styleOf('a'))), 'height typed in');
  await typeNumber('X', '15');
  check(await until(async () => /translate: 15px/.test(styleOf('a'))), 'x typed in');
  await until(async () => b.eval<boolean>(`[...document.querySelectorAll('.num-field')].find((f) => f.querySelector('span').textContent === 'X').querySelector('input').value === '15'`));
  await typeNumber('Y', '-5');
  check(await until(async () => /translate: 15px -5px/.test(styleOf('a'))), 'y typed in, keeping x');
  for (let i = 0; i < 4; i++) await undo();
  check(await fresh(), 'undo restores the file byte for byte');
  await select('fancy');
  await typeNumber('W', '200');
  check(await until(async () => /width: 172px/.test(styleOf('fancy'))), `the number is the size on screen, padding and border included (${styleOf('fancy')})`);
  await undo();
  await fresh();

  // Format painter.
  const [px, py] = await centerOf('plain');
  await select('fancy');
  await clickTitle('.element-bar button[aria-label="Copy style"]');
  check(await until(() => has('.paint-note')), 'the painter says what to do');
  await sleep(100);
  check(await saved(() => clickAt(px, py)), 'style pasted with a click');
  check(!(await has('.paint-note')), 'the painter ends after one use');
  check((await omni()).selectedId === await idOf('plain'), 'the element that took the style is selected');
  const painted = styleOf('plain');
  check(/color: rgb\(187, 0, 0\)/.test(painted) && /background-color: rgb\(255, 238, 238\)/.test(painted) && /border-radius: 8px/.test(painted) && /font-weight: 700/.test(painted) && /padding: 12px/.test(painted), `it takes the look (${painted.slice(0, 120)})`);
  await undo();
  await fresh();
  await select('fancy');
  await clickTitle('.element-bar button[aria-label="Copy style"]');
  await until(() => has('.paint-note'));
  await hostKey('Escape');
  check(await until(async () => !(await has('.paint-note'))), 'Esc cancels the painter');
  await hostKey('c', ', ctrlKey: true, altKey: true');
  await select('plain');
  check(await saved(() => hostKey('v', ', ctrlKey: true, altKey: true')), 'Ctrl+Alt+C and Ctrl+Alt+V copy and paste a style');
  await undo();
  await fresh();

  // The right-click menu.
  const [bx, by] = await centerOf('b');
  await select('a');
  await clickAt(bx, by, 0, 'right');
  check(await until(() => has('.context-menu')), 'right click opens the menu');
  check((await omni()).selectedId === await idOf('b'), 'on the element under the pointer');
  const labels = await b.eval<string[]>(`[...document.querySelectorAll('.context-menu button span')].map((s) => s.textContent)`);
  check(['Cut', 'Copy', 'Paste', 'Duplicate', 'Delete', 'Copy style', 'Bring to front', 'Send to back'].every((l) => labels.includes(l)), `with the everyday commands (${labels.join(', ')})`);
  check(await b.eval<boolean>(`(() => { const r = document.querySelector('.context-menu').getBoundingClientRect(); return r.right <= innerWidth && r.bottom <= innerHeight; })()`), 'inside the window');
  check(await saved(() => clickText('.context-menu button', 'Duplicate')), 'its commands work');
  check(!(await has('.context-menu')), 'and it closes');
  check((read().match(/margin-left: 60px/g) ?? []).length === 2, 'the element was duplicated');
  await undo();
  await fresh();
  await clickAt(bx, by, 0, 'right');
  await until(() => has('.context-menu'));
  await b.eval(`document.querySelector('.menu-shield').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); true`);
  check(await until(async () => !(await has('.context-menu'))), 'clicking elsewhere closes it');
  await selectAll('a', 'b');
  await clickAt(bx, by, 0, 'right');
  await until(() => has('.context-menu'));
  const groupLabels = await b.eval<string[]>(`[...document.querySelectorAll('.context-menu button span')].map((s) => s.textContent)`);
  check((await omni()).multi.length === 1, 'right click inside a selection keeps it');
  check(groupLabels.includes('Group') && groupLabels.includes('Align left'), 'and offers group and align');
  writeFileSync(join(ROOT, '.e2e', 'quick-menu.png'), await b.screenshot());
  check(await saved(() => clickText('.context-menu button', 'Align left')), 'align from the menu');
  await undo();
  await fresh();
  await noMulti();
  await b.eval(`(() => {
    const row = document.querySelector('.tree [data-row="' + ${JSON.stringify(await idOf('c'))} + '"]');
    const r = row.getBoundingClientRect();
    row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 20, clientY: r.top + 5 }));
    return true;
  })()`);
  check(await until(() => has('.context-menu')), 'the layer list has the same menu');
  check((await omni()).selectedId === await idOf('c'), 'for the row under the pointer');
  await b.eval(`document.querySelector('.menu-shield').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); true`);
  check(await until(async () => !(await has('.context-menu'))), 'closed');
  check(!(await textOf('.toast')).includes('Could not'), 'no errors along the way');
  check(await fresh(), 'the file ends as it began');
  writeFileSync(join(ROOT, '.e2e', 'quick.png'), await b.screenshot());
} catch (e) {
  failures++;
  console.error(e);
} finally {
  b.close();
  await app.close();
  rmSync(tmp, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} failure(s)` : '\nall everyday control checks passed');
process.exit(failures ? 1 : 0);
