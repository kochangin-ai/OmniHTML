// E2E for the screen width preview: the page lays itself out for the chosen width, nothing is written
// to the file, and clicks, handles, drags and the right-click menu land right at full size and shrunk.
// A box resized on a wide screen still fits a phone.
// Run: npm run build && npm run e2e:width
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ElementInfo } from '@omnihtml/shared';
import { createApp, DocStore } from '@omnihtml/server';
import { Browser, sleep } from './cdp.ts';

const ROOT = join(import.meta.dirname, '..', '..');
const tmp = mkdtempSync(join(tmpdir(), 'omni-width-'));
const file = join(tmp, 'width.html');
const original = `<!doctype html>
<html lang="en">
<head><title>Widths</title>
<style>
  body { margin: 0; padding: 70px 24px 24px; font: 16px sans-serif; }
  .cards { display: flex; gap: 20px; }
  .card { width: 120px; height: 80px; background: #cde; }
  .note { margin: 30px 0 0; padding: 12px; background: #eee; }
  @media (max-width: 600px) { .cards { flex-direction: column; } }
</style>
</head>
<body>
<main id="m">
  <div id="cards" class="cards">
    <div id="a" class="card">a</div>
    <div id="b" class="card">b</div>
    <div id="c" class="card">c</div>
  </div>
  <p id="note" class="note">Sized on a wide screen, this text wraps onto more lines on a phone, and its box has to grow with it.</p>
</main>
<div id="free" class="card" style="margin-top: 30px">free</div>
</body>
</html>
`;
writeFileSync(file, original);

const app = await createApp({
  port: 5381,
  store: new DocStore(join(tmp, 'state')),
  sdkFile: join(ROOT, 'sdk', 'dist', 'omni-sdk.js'),
  clientDir: join(ROOT, 'client', 'dist'),
});
await app.listen();
const b = await Browser.launch(9349);
const screen = (width: number, height = 900) => b.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
await screen(1280);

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
const rectOf = (selector: string) => b.eval<Box>(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; })()`);
const box = () => rectOf('.box.selected');
const page = () => rectOf('.canvas iframe');
const canvas = () => rectOf('.canvas');
const select = async (htmlId: string) => {
  const id = await idOf(htmlId);
  await b.eval(`window.__omni.select(${JSON.stringify(id)})`);
  await until(async () => (await omni()).selectedId === id && has('.box.selected'));
  await sleep(130);
  return id;
};
const boxOf = async (htmlId: string) => { await select(htmlId); return box(); };
const clickAt = async (x: number, y: number, button = 'left') => {
  await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await b.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, buttons: button === 'left' ? 1 : 2, clickCount: 1 });
  await b.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, clickCount: 1 });
};
const drag = async (from: [number, number], to: [number, number]) => {
  await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from[0], y: from[1] });
  await b.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: from[0], y: from[1], button: 'left', buttons: 1, clickCount: 1 });
  await sleep(90);
  for (let i = 1; i <= 8; i++) {
    await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', button: 'left', buttons: 1, x: from[0] + ((to[0] - from[0]) * i) / 8, y: from[1] + ((to[1] - from[1]) * i) / 8 });
    await sleep(25);
  }
  await b.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: to[0], y: to[1], button: 'left', clickCount: 1 });
};
const centerOfHandle = async (selector: string): Promise<[number, number]> => { const r = await rectOf(selector); return [r.left + r.width / 2, r.top + r.height / 2]; };
const showWidth = (name: string) => b.eval(`(() => {
  const el = [...document.querySelectorAll('.width-bar button')].find((x) => x.textContent === ${JSON.stringify(name)});
  if (!el) throw new Error('no ' + ${JSON.stringify(name)});
  el.click(); return true;
})()`);
const typeWidth = async (value: string) => {
  await b.eval(`document.querySelector('.width-field').focus(); document.querySelector('.width-field').select(); true`);
  await b.send('Input.insertText', { text: value });
  await b.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await b.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
};
const shownWidth = () => b.eval<string>(`document.querySelector('.width-field').value`);
const near = (a: number, c: number, slack = 1.5) => Math.abs(a - c) <= slack;
/** The element's style attribute, with what the editor's rules for one screen width give it. */
const styleOf = (htmlId: string) => {
  const html = read();
  const tag = new RegExp(`<[a-z0-9]+ id="${htmlId}"[^>]*>`).exec(html)?.[0] ?? '';
  const cls = /\bomni-\d+\b/.exec(tag)?.[0];
  const rules = cls ? [...html.matchAll(new RegExp(`(?:\\.${cls})+ \\{ ([^}]*) \\}`, 'g'))].map((m) => m[1]!) : [];
  return [/style="([^"]*)"/.exec(tag)?.[1] ?? '', ...rules].filter(Boolean).join('; ');
};
const pxOf = (htmlId: string, prop: string) => Number(new RegExp(`(?:^|; *)${prop}: *(-?[\\d.]+)px`).exec(styleOf(htmlId))?.[1] ?? NaN);
async function saved(fn: () => Promise<unknown>, ms = 5000): Promise<boolean> {
  const before = (await omni()).state?.cursor;
  await fn();
  return until(async () => { const s = (await omni()).state; return !!s && s.cursor !== before && !s.dirty; }, ms);
}

try {
  await b.goto(`${app.uiOrigin}/studio/?open=${encodeURIComponent(file)}`);
  await until(async () => (await omni()).ready);
  await b.eval(`(() => { const c = document.querySelector('.autosave input'); if (c && !c.checked) c.click(); return true; })()`);
  check(await until(async () => (await omni()).ready), 'the page opens');

  console.log('-- fit');
  let f = await page(), c = await canvas();
  check(f.left === c.left && f.width === c.width && f.height === c.height, 'by default the page fills the canvas');
  check(Number(await shownWidth()) === Math.round(c.width), 'the field shows the width in use');
  check(!(await has('.width-note')), 'no note while nothing is chosen');
  let a = await boxOf('a'), bb = await boxOf('b');
  check(near(a.top, bb.top) && bb.left > a.right, 'the wide layout, side by side');

  console.log('-- phone');
  await showWidth('Phone');
  await until(async () => near((await page()).width, 390));
  f = await page(); c = await canvas();
  check(near(f.left - c.left, (c.width - 390) / 2, 1), 'a phone-wide page in the middle of the canvas');
  check(near(f.height, c.height, 1), 'as tall as the canvas');
  check((await shownWidth()) === '390', 'the field shows 390');
  check(await has('.width-note'), 'it says edits are not for one width only');
  check(await until(async () => near((await box()).left, f.left + 24)), 'the selection stays on its element');
  a = await boxOf('a'); bb = await boxOf('b');
  check(near(a.left, f.left + 24) && bb.top > a.bottom, 'the page\'s own phone layout: stacked');
  check(!(await omni()).state?.dirty && read() === original, 'looking at a width changes nothing in the file');

  const target = await boxOf('c');
  await select('a');
  await clickAt(target.left + 30, target.top + 40);
  check(await until(async () => (await omni()).selectedId === await idOf('c')), 'a real click picks what is under it');

  await select('free');
  const bar = await rectOf('.element-bar');
  c = await canvas();
  check(bar.left >= c.left && bar.right <= c.right && bar.width > 0, 'the toolbar is whole');
  writeFileSync(join(ROOT, '.e2e', 'width-phone.png'), await b.screenshot());

  check(await saved(async () => drag(await centerOfHandle('.xf-se'), (([x, y]) => [x + 30, y + 20] as [number, number])(await centerOfHandle('.xf-se')))), 'a corner handle works here');
  check(near(pxOf('free', 'width'), 150, 1) && near(pxOf('free', 'min-height'), 100, 1), `and resizes by what the pointer moved (${styleOf('free')})`);
  check(/@media \(max-width: 600px\) \{ \.omni-\d+ \{ width: 150px/.test(read()), "into a rule for the page's phone layout, since a phone width is chosen");

  const before = await box();
  check(await saved(async () => drag([before.left + 30, before.top + 40], [before.left - 100, before.top + 40])), 'a drag past the page\'s edge is saved');
  check(near(pxOf('free', 'translate'), -130, 3), `and follows the pointer out there (${styleOf('free')})`);

  console.log('-- pressing the selection beside the page');
  const side = await box();
  f = await page();
  const aside: [number, number] = [side.left + 30, side.top + 40];
  check(aside[0] < f.left, 'part of the outline is out beside the page');
  await clickAt(...aside);
  await sleep(150);
  check((await omni()).selectedId === await idOf('free') && await has('.box.selected'), 'a click on it keeps the selection');
  check(!(await has('.move-shield')) && !(await omni()).state?.dirty, 'and changes nothing');
  check(await saved(() => drag(aside, [aside[0] + 70, aside[1]])), 'a drag from there is saved');
  check(near(pxOf('free', 'translate'), -60, 3), `and follows the pointer, over the page too (${styleOf('free')})`);
  check((await omni()).selectedId === await idOf('free') && !(await has('.move-shield')), 'the element stays selected');

  const held = await box();
  const kept = read();
  const grip: [number, number] = [held.left + 10, held.top + 40];
  check(grip[0] < f.left, 'still out beside the page');
  await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: grip[0], y: grip[1] });
  await b.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: grip[0], y: grip[1], button: 'left', buttons: 1, clickCount: 1 });
  await sleep(90);
  await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', button: 'left', buttons: 1, x: grip[0] + 25, y: grip[1] });
  await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', button: 'left', buttons: 1, x: grip[0] + 50, y: grip[1] });
  check(await until(async () => near((await box()).left, held.left + 50, 3)), 'mid-drag it moves');
  await b.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await b.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  check(await until(async () => near((await box()).left, held.left, 1)), 'Esc puts it back');
  await b.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: grip[0] + 50, y: grip[1], button: 'left', clickCount: 1 });
  await sleep(150);
  check((await omni()).selectedId === await idOf('free') && !(await omni()).state?.dirty && read() === kept, 'with nothing written and the selection kept');

  const out = await box();
  check(await saved(async () => drag([out.right - 10, out.top + 40], [out.right - 240, out.top + 40])), 'so is one that ends out there, far from the page');
  check(near(pxOf('free', 'translate'), -290, 3), `at the pointer (${styleOf('free')})`);
  await select('a');
  const pick = await boxOf('c');
  await select('a');
  await clickAt(pick.left + 30, pick.top + 40);
  check(await until(async () => (await omni()).selectedId === await idOf('c')), 'the next click is an ordinary click');

  const spot = await boxOf('c');
  await clickAt(spot.left + 30, spot.top + 40, 'right');
  check(await until(() => has('.context-menu')), 'the right-click menu opens');
  let menu = await rectOf('.context-menu');
  check(near(menu.left, spot.left + 30, 6), `at the pointer (${Math.round(menu.left)} vs ${Math.round(spot.left + 30)})`);
  await b.eval(`document.querySelector('.menu-shield').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); true`);
  await until(async () => !(await has('.context-menu')));

  c = await canvas();
  await clickAt(c.left + 30, c.top + 300);
  check(await until(async () => (await omni()).selectedId === null), 'a click beside the page clears the selection');

  console.log('-- wider than the canvas');
  await showWidth('Desktop');
  await until(async () => (await shownWidth()) === '1440');
  await sleep(120);
  f = await page(); c = await canvas();
  const scale = f.width / 1440;
  check(near(f.width, c.width, 1) && scale < 1, `shrunk to fit (${Math.round(scale * 100)}%)`);
  check(near(f.height, c.height, 1), 'and still as tall as the canvas');
  check((await textOf('.width-scale')) === `${Math.round(scale * 100)}%`, 'the bar says how far');
  a = await boxOf('a'); bb = await boxOf('b');
  check((await canvas()).width === c.width, 'a long path does not widen the canvas');
  check(near(a.top, bb.top) && bb.left > a.right, 'the desktop layout, side by side');
  check(near(a.left, f.left + 24 * scale) && near(a.width, 120 * scale), 'the outline matches the shrunk page');

  await select('a');
  await clickAt(bb.left + bb.width / 2, bb.top + bb.height / 2);
  check(await until(async () => (await omni()).selectedId === await idOf('b')), 'a real click picks what is under it');

  await select('b');
  const handle = await centerOfHandle('.xf-se');
  const handleSize = (await rectOf('.xf-se')).width;
  check(handleSize >= 8, 'handles keep their size');
  check(await saved(() => drag(handle, [handle[0] + 50 * scale, handle[1] + 10 * scale])), 'a corner handle works here');
  check(near(pxOf('b', 'width'), 170, 2) && near(pxOf('b', 'min-height'), 90, 2), `and counts in page pixels (${styleOf('b')})`);

  const point = await boxOf('a');
  await clickAt(point.left + point.width / 2, point.top + point.height / 2, 'right');
  check(await until(() => has('.context-menu')), 'the right-click menu opens');
  menu = await rectOf('.context-menu');
  check(near(menu.left, point.left + point.width / 2, 6), `at the pointer (${Math.round(menu.left)} vs ${Math.round(point.left + point.width / 2)})`);
  await b.eval(`document.querySelector('.menu-shield').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); true`);
  await until(async () => !(await has('.context-menu')));

  const roomy = (await canvas()).height;
  await select('a');
  check((await canvas()).height === roomy && await b.eval<boolean>(`(() => { const c = document.querySelector('.crumbs'), last = c.querySelector('button.current').getBoundingClientRect(), r = c.getBoundingClientRect(); return last.right <= r.right + 1 && c.scrollHeight <= c.clientHeight + 1; })()`), 'a long path stays on one line, its end in view');

  const first = await boxOf('a');
  await select('c');
  check(await saved(async () => drag(await centerOfHandle('.element-bar .handle'), [first.left + first.width * 0.2, first.top + first.height / 2])), 'dragging to change the order is saved');
  check(read().indexOf('id="c"') < read().indexOf('id="a"'), 'and lands where the line showed');
  writeFileSync(join(ROOT, '.e2e', 'width-desktop.png'), await b.screenshot());

  await screen(1100);
  check(await until(async () => (await page()).width < f.width - 100), 'a smaller window shrinks it further');
  await sleep(150);
  f = await page();
  a = await boxOf('a');
  const smaller = f.width / 1440;
  check(near(a.left, f.left + (24 + 120 + 20) * smaller) && near(a.width, 120 * smaller), 'and the outline follows');
  await screen(1280);
  await sleep(150);

  console.log('-- typed width');
  await typeWidth('500');
  check(await until(async () => near((await page()).width, 500)), 'a typed width applies');
  await sleep(120);
  a = await boxOf('a'); bb = await boxOf('b');
  check(bb.top > a.bottom, 'the page reflows for it');
  check(!(await textOf('.width-bar')).includes('%'), 'full size again');
  await typeWidth('100');
  check(await until(async () => near((await page()).width, 240)), 'too small a width stops at 240');
  check(await until(async () => (await shownWidth()) === '240'), 'and the field says so');
  await typeWidth('abc');
  check(await until(async () => (await shownWidth()) === '240'), 'nonsense is ignored');

  console.log('-- reload keeps the view');
  await showWidth('Phone');
  await until(async () => near((await page()).width, 390));
  await select('a');
  const reloaded = await b.eval<boolean>(`(() => { const f = document.querySelector('.canvas iframe'); window.__frame = f; return true; })()`);
  const up = await boxOf('b');
  await select('a');
  await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: up.left + 20, y: up.top + 30 });
  await b.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: up.left + 20, y: up.top + 30, button: 'left', buttons: 1, clickCount: 1, modifiers: 8 });
  await b.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: up.left + 20, y: up.top + 30, button: 'left', clickCount: 1, modifiers: 8 });
  check(await until(async () => (await omni()).multi.length === 1), 'a second element joins the selection');
  check(await saved(() => b.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', ctrlKey: true, bubbles: true })); true`)), 'grouping redraws the page');
  check(reloaded && await until(() => b.eval<boolean>(`document.querySelector('.canvas iframe') !== window.__frame`)), 'in a new frame');
  check(await until(async () => near((await page()).width, 390)), 'which keeps the chosen width');
  check(await until(() => has('.box.selected')), 'and an outline on the group');

  console.log('-- back to fit');
  await showWidth('Fit');
  check(await until(async () => { const p = await page(), k = await canvas(); return p.left === k.left && p.width === k.width; }), 'the page fills the canvas again');
  check(!(await has('.canvas.sized')) && !(await has('.width-note')), 'plain view again');
  check(!(await b.eval<string>(`document.querySelector('.canvas iframe').getAttribute('style') ?? ''`)), 'nothing left on the frame');

  console.log('-- sized on a wide screen, it still fits a phone');
  await showWidth('Desktop');
  await until(async () => (await shownWidth()) === '1440');
  await sleep(150);
  const k = (await page()).width / 1440;
  const n0 = await boxOf('note');
  const pull = async (handle: string, dx: number, dy: number) => saved(async () => { const h = await centerOfHandle(handle); await drag(h, [h[0] + dx * k, h[1] + dy * k]); });
  // Taller first: on the shrunk page a thin box has no side handles.
  check(await pull('.xf-s', 0, 40), 'made taller');
  check(await pull('.xf-e', -600, 0), 'narrowed from the right');
  check(await pull('.xf-w', 200, 0), 'narrowed from the left');
  const wide = await box();
  check(near(wide.width, n0.width - 800 * k, 3) && near(wide.left, n0.left + 200 * k, 3), `on the wide screen it is as dragged (${Math.round(wide.width / k)} wide)`);
  check(/max-width: calc\(\d+(\.\d+)?% - 24px\)/.test(styleOf('note')) && /margin-left: \d+(\.\d+)?%/.test(styleOf('note')) && /min-height: \d+px/.test(styleOf('note')) && !/(^|; )height: \d/.test(styleOf('note')), `written so it can give way (${styleOf('note')})`);
  await showWidth('Phone');
  await until(async () => near((await page()).width, 390));
  await sleep(200);
  const fits = await b.evalInFrame<{ sideways: number; spill: number; inside: boolean }>('/doc/', `(() => {
    const el = document.getElementById('note'), r = el.getBoundingClientRect(), m = document.getElementById('m').getBoundingClientRect();
    return { sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth, spill: el.scrollHeight - el.clientHeight, inside: r.left >= m.left - 0.5 && r.right <= m.right + 0.5 };
  })()`);
  check(fits.inside && fits.sideways <= 0, `on a phone it stays inside its container, with no sideways scroll (${JSON.stringify(fits)})`);
  check(fits.spill <= 1, 'and the text that wraps more still fits in it');
  check(!(await omni()).state?.dirty && /max-width/.test(styleOf('note')), 'looking at the phone changed nothing');

  check(!(await textOf('.toast')).includes('Could not'), 'no errors along the way');
  check(b.errors.length === 0, `no page errors${b.errors.length ? `: ${b.errors[0]}` : ''}`);
} catch (e) {
  failures++;
  console.error(e);
} finally {
  b.close();
  await app.close();
  rmSync(tmp, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} failure(s)` : '\nall width preview checks passed');
process.exit(failures ? 1 : 0);
