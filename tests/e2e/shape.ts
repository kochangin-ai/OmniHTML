// E2E for the resize and rotate handles, with real mouse drags on a page that covers the layouts
// that make resizing hard: left-aligned, centered, flex, inline, text, pictures, script-drawn.
// Run: npm run build && npm run e2e:shape
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ElementInfo } from '@omnihtml/shared';
import { createApp, DocStore } from '@omnihtml/server';
import { Browser, sleep } from './cdp.ts';

const ROOT = join(import.meta.dirname, '..', '..');
const tmp = mkdtempSync(join(tmpdir(), 'omni-shape-'));
const file = join(tmp, 'shapes.html');
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR42mP8z8BQz0AEYBxVSF8FAP5FBAHo0GmUAAAAAElFTkSuQmCC';
const original = `<!doctype html>
<html lang="en">
<head><title>Shapes</title>
<style>
  body { margin: 0; padding: 30px; font: 16px sans-serif; }
  .box { background: #eee; padding: 10px; margin-bottom: 16px; }
  #left { width: 300px; height: 60px; }
  #center { width: 300px; height: 60px; margin: 0 auto 16px; box-sizing: border-box; }
  .row { display: flex; gap: 10px; margin-bottom: 16px; }
  .row div { flex: 1; background: #ddd; padding: 8px; }
  .mid { text-align: center; margin: 0 0 16px; }
  #turned { transform: scale(1); }
  #center { background: #cde; }
</style>
</head>
<body>
<div id="left" class="box">left</div>
<div id="center" class="box">center</div>
<p class="mid"><button id="btn" style="padding: 8px 16px">Press</button></p>
<p>Some <span id="word">inline</span> text.</p>
<div class="row"><div id="a">a</div><div id="b">b</div></div>
<div id="note" class="box">A note with enough words to wrap onto more than one line when the box gets narrow.</div>
<img id="pic" src="${PNG}" alt="dot" style="width: 100px">
<table id="grid" style="border-collapse: collapse">
  <tr id="r1"><td id="c1" style="padding: 4px; border: 1px solid #999">one</td><td id="c2" style="padding: 4px; border: 1px solid #999">two</td></tr>
</table>
<svg id="drawing" width="400" height="200" viewBox="0 0 200 100">
  <rect id="bar" x="10" y="10" width="50" height="40" fill="#e44d26" stroke="#333"/>
  <rect id="cover" x="40" y="20" width="30" height="40" fill="#2563eb"/>
  <polyline id="line" points="80,90 120,30 180,60" fill="none" stroke="#333" stroke-width="2"/>
</svg>
<div id="stackbox" style="position: relative; height: 70px; background: #ccc">
  <div id="s1" style="position: absolute; left: 0; top: 0; width: 90px; height: 60px; background: #f00"></div>
  <div id="s2" style="position: absolute; left: 30px; top: 0; width: 90px; height: 60px; background: #0f0"></div>
  <div id="s3" style="position: absolute; left: 60px; top: 0; width: 90px; height: 60px; background: #00f"></div>
</div>
</body>
</html>
`;
writeFileSync(file, original);
const dyn = join(tmp, 'dyn.html');
copyFileSync(join(ROOT, 'fixtures', 'edge', 'hidden-dynamic.html'), dyn);
const report = join(tmp, 'report.html');
copyFileSync(join(ROOT, 'fixtures', 'real', 'q3-report.html'), report);

const app = await createApp({
  port: 5384,
  store: new DocStore(join(tmp, 'state')),
  sdkFile: join(ROOT, 'sdk', 'dist', 'omni-sdk.js'),
  clientDir: join(ROOT, 'client', 'dist'),
});
await app.listen();
const b = await Browser.launch(9346);
await b.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

let failures = 0;
const check = (ok: boolean, msg: string) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) failures++; };
interface Omni { ready: boolean; selectedId: string | null; editingId: string | null; multi: string[]; live: { text: string } | null; state: { dirty: boolean; cursor: number; canUndo: boolean } | null; styles: { computed: { rotate: number } } | null }
const omni = () => b.eval<Omni>('({ ...window.__omni, select: undefined, selectSelector: undefined })');
async function until(fn: () => Promise<boolean>, ms = 8000): Promise<boolean> {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(80)) if (await fn().catch(() => false)) return true;
  return false;
}
const read = (f = file) => readFileSync(f, 'utf8');
const has = (selector: string) => b.eval<boolean>(`!!document.querySelector(${JSON.stringify(selector)})`);
const elements = () => b.eval<ElementInfo[]>(`fetch('/api/doc/' + window.__omni.docId).then((r) => r.json()).then((d) => d.elements)`);
const byHtmlId = async (id: string) => (await elements()).find((e) => e.attrs.id === id)!.id;
const select = async (htmlId: string) => {
  const id = await byHtmlId(htmlId);
  await b.eval(`window.__omni.select(${JSON.stringify(id)})`);
  await until(async () => (await omni()).selectedId === id && has('.xf'));
  await sleep(120);
};
interface Box { left: number; right: number; top: number; bottom: number; width: number; height: number }
const box = () => b.eval<Box>(`(() => { const r = document.querySelector('.box.selected').getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; })()`);
const near = (a: number, c: number, slack = 2.5) => Math.abs(a - c) <= slack;
/** Drag a handle with the real mouse and wait for the edit to be saved. */
async function drag(selector: string, dx: number, dy: number, modifiers = 0): Promise<boolean> {
  const [x, y] = await b.eval<[number, number]>(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
  const before = (await omni()).state?.cursor;
  await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await b.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
  await sleep(40);
  for (const f of [0.25, 0.5, 0.75, 1]) {
    await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x + dx * f, y: y + dy * f, button: 'left', buttons: 1, modifiers });
    await sleep(20);
  }
  await b.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x + dx, y: y + dy, button: 'left', clickCount: 1, modifiers });
  return until(async () => { const s = (await omni()).state; return !!s && s.cursor !== before && !s.dirty; }, 6000);
}
/** Press on the selected element itself and drag it. `during` runs before letting go. */
async function pull(dx: number, dy: number, modifiers = 0, during?: () => Promise<void>): Promise<boolean> {
  const r = await box();
  const x = r.left + r.width / 2, y = r.top + r.height / 2;
  const before = (await omni()).state?.cursor;
  await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await b.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
  for (const f of [0.2, 0.5, 0.8, 1]) {
    await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x + dx * f, y: y + dy * f, button: 'left', buttons: 1, modifiers });
    await sleep(20);
  }
  await during?.();
  await b.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x + dx, y: y + dy, button: 'left', clickCount: 1, modifiers });
  return until(async () => { const s = (await omni()).state; return !!s && s.cursor !== before && !s.dirty; }, 2500);
}
const styleOf = (htmlId: string, f = file) => new RegExp(`<[a-z]+ id="${htmlId}"[^>]*?style="([^"]*)"`).exec(read(f))?.[1] ?? '';
const clickText = (selector: string, text: string) => b.eval(`(() => {
  const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((x) => x.textContent.includes(${JSON.stringify(text)}));
  if (!el) throw new Error('no ' + ${JSON.stringify(text)});
  el.click(); return true;
})()`);
const clickReset = () => clickText('.row-btns button', 'Reset position');
/** Turn the selected element a little, with the rotate handle. */
const turn = () => drag('.xf-rotate', 60, -10);
const textOf = (selector: string) => b.eval<string>(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? ''`);
const undo = async () => {
  await b.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true })); true`);
  await until(async () => !(await omni()).state?.dirty, 3000);
  await sleep(80);
};

try {
  await b.goto(`${app.uiOrigin}/studio/?open=${encodeURIComponent(file)}`);
  check(await until(async () => (await omni()).ready), 'opened');
  await b.eval(`(() => { const c = document.querySelector('.autosave input'); if (c && !c.checked) c.click(); return true; })()`);

  // A plain box: eight handles and a rotate handle.
  await select('left');
  check((await b.eval<number>(`document.querySelectorAll('.xf-h').length`)) === 8 && await has('.xf-rotate'), 'a box gets eight resize handles and a rotate handle');

  // Bottom-right corner: both sizes follow the pointer, the top-left stays.
  let r0 = await box();
  check(await drag('.xf-se', 60, 40), 'corner drag saved');
  let r = await box();
  check(near(r.right, r0.right + 60) && near(r.bottom, r0.bottom + 40) && near(r.left, r0.left) && near(r.top, r0.top), 'the corner follows the pointer, the opposite corner stays');
  // 320 × 80 on screen with 10px padding: the style holds the content size.
  check(/width: 360px/.test(styleOf('left')) && /min-height: 100px/.test(styleOf('left')), `content-box sizes written correctly (${styleOf('left')})`);
  // On a narrower screen it gives way: no wider than its container, and taller when its text wraps.
  check(/max-width: calc\(100% - 20px\)/.test(styleOf('left')), `the width has a limit, padding counted (${styleOf('left')})`);
  check(/height: auto; min-height/.test(styleOf('left')) && !/(^|; )height: \d/.test(styleOf('left')), `the height is a least height, over the style sheet's fixed one (${styleOf('left')})`);

  // Left handle on a left-aligned box: the layout pins the left edge, so the margin moves it.
  r0 = await box();
  check(await drag('.xf-w', -20, 0), 'left handle saved');
  r = await box();
  check(near(r.left, r0.left - 20) && near(r.right, r0.right), 'the left edge follows, the right edge stays');
  check(/margin-left: -\d+(\.\d+)?%/.test(styleOf('left')), `by shifting the margin, as a share of the container (${styleOf('left')})`);
  check(/max-width: calc\(10\d(\.\d+)?% - 20px\)/.test(styleOf('left')), 'and the limit makes room for it');

  // Top handle: the box grows upward, and what follows stays put.
  r0 = await box();
  check(await drag('.xf-n', 0, -10), 'top handle saved');
  r = await box();
  check(near(r.top, r0.top - 10) && near(r.bottom, r0.bottom), 'the top edge follows, the bottom edge stays');
  for (let i = 0; i < 3; i++) await undo();
  check(await until(async () => read() === original), 'undo removes every trace, byte for byte');

  // Centered: grows both ways, so the handle needs twice the growth; it stays centered.
  await select('center');
  r0 = await box();
  check(await drag('.xf-e', 40, 0), 'centered box saved');
  r = await box();
  check(near(r.right, r0.right + 40) && near(r.left, r0.left - 40), 'a centered box follows the pointer and stays centered');
  check(/^width: 380px; max-width: 100%$/.test(styleOf('center')), `no margins written (${styleOf('center')})`);
  await undo();

  // A button in centered text.
  await select('btn');
  r0 = await box();
  check(await drag('.xf-se', 30, 20), 'button saved');
  r = await box();
  check(near(r.right, r0.right + 30) && near(r.bottom, r0.bottom + 20), 'a button resizes under the pointer');
  check(/padding: 8px 16px; width: \d+px; max-width: [^;]+; min-height: \d+px/.test(styleOf('btn')), `keeps its own styles (${styleOf('btn')})`);
  await undo();

  // Inline text takes no size until it is an inline-block.
  await select('word');
  r0 = await box();
  check(await drag('.xf-se', 50, 0), 'inline element saved');
  r = await box();
  check(near(r.right, r0.right + 50), 'an inline element resizes');
  check(/display: inline-block/.test(styleOf('word')), 'by becoming an inline-block');
  check(!/height/.test(styleOf('word')), 'and an untouched height is not written');
  await undo();

  // Flex children: flex would overrule the width.
  await select('a');
  r0 = await box();
  check(await drag('.xf-e', -100, 0), 'flex child saved');
  r = await box();
  check(near(r.right, r0.right - 100), 'a flex child resizes');
  check(/flex: 0 1 auto/.test(styleOf('a')), `with flex out of the way, still able to shrink (${styleOf('a')})`);
  await undo();

  // Text is never cut off.
  await select('note');
  r0 = await box();
  check(await drag('.xf-s', 0, -200), 'shrinking text box saved');
  r = await box();
  check(r.height >= r0.height - 1, 'a box stops at the height of its text');
  await undo();

  // Pulled out past its container, it stays as pulled: no limit that would undo the drag.
  r0 = await box();
  check(await drag('.xf-e', 40, 0), 'full-width box widened');
  r = await box();
  check(near(r.right, r0.right + 40) && !/max-width/.test(styleOf('note')), `it goes past its container, with no limit written (${styleOf('note')})`);
  await undo();

  // Shift keeps the shape.
  await select('left');
  r0 = await box();
  check(await drag('.xf-se', 64, 0, 8), 'shift corner drag saved');
  r = await box();
  check(near(r.width / r.height, r0.width / r0.height, 0.05), 'Shift keeps the proportions');
  await undo();

  // Pictures keep their proportions and have no top and bottom handles.
  await select('pic');
  check(!(await has('.xf-n')) && !(await has('.xf-s')) && await has('.xf-e'), 'a picture has no top and bottom handles');
  check(await drag('.xf-se', 50, 50), 'picture saved');
  r = await box();
  check(near(r.width, 150) && near(r.height, 150), 'a picture keeps its proportions');
  check(/^width: 150px; max-width: 100%; height: auto$/.test(styleOf('pic')), `height follows (${styleOf('pic')})`);
  check(await drag('.xf-se', -60, 0), 'picture dragged sideways');
  r = await box();
  check(r.width < 140 && near(r.width, r.height), 'a sideways drag on a corner still resizes it');
  await undo();
  await undo();

  // Rotate: the handle below the box; snaps to 45° when close, 15° steps with Shift.
  await select('left');
  r0 = await box();
  const cx = (r0.left + r0.right) / 2, cy = (r0.top + r0.bottom) / 2;
  const toAngle = async (deg: number, modifiers = 0) => {
    // A pointer at this bearing from the center; 0° is straight below.
    const [hx, hy] = await b.eval<[number, number]>(`(() => { const r = document.querySelector('.xf-rotate').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
    const a = (deg + 90) * Math.PI / 180;
    return drag('.xf-rotate', cx + 100 * Math.cos(a) - hx, cy + 100 * Math.sin(a) - hy, modifiers);
  };
  check(await toAngle(-30), 'rotation saved');
  check(/rotate: -30deg/.test(styleOf('left')), `rotation written (${styleOf('left')})`);
  check(!/transform/.test(styleOf('left')), 'as its own property, so any transform stays');
  check(await until(async () => (await omni()).styles?.computed.rotate === -30), 'the design panel knows the angle');
  check(await has('.xf-rotate') && (await b.eval<string>(`document.querySelector('.xf').style.transform`)) === 'rotate(-30deg)', 'the handles turn with the element');
  check(await toAngle(-47), 'near 45° saved');
  check(/rotate: -45deg/.test(styleOf('left')), 'snaps to 45°');
  check(await toAngle(22, 8), 'Shift rotation saved');
  check(/rotate: 15deg/.test(styleOf('left')) || /rotate: 30deg/.test(styleOf('left')), `Shift rotates in 15° steps (${styleOf('left')})`);

  // Resizing a turned box goes along its own axes.
  check(await toAngle(-90), 'quarter turn saved');
  const before = Number(/width: (\d+)px/.exec(styleOf('left'))?.[1] ?? 300);
  // A quarter turn puts the left handle at the bottom of the box; moving down pulls it outward.
  check(await drag('.xf-w', 0, 40), 'turned box resized');
  check(new RegExp(`width: ${before + 40}px`).test(styleOf('left')), `the pointer works along the turned axis (${styleOf('left')})`);
  for (let i = 0; i < 5; i++) await undo();
  check(await until(async () => read() === original), 'undo restores the file byte for byte');

  // A turned box keeps the corner opposite the handle fixed on screen, like a slide editor.
  const handleAt = (name: string) => b.eval<[number, number]>(`(() => { const r = document.querySelector('.xf-${name}').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
  await select('note');
  r0 = await box();
  const ncx = (r0.left + r0.right) / 2, ncy = (r0.top + r0.bottom) / 2;
  const [rx, ry] = await handleAt('rotate');
  const rad = (150 * Math.PI) / 180; // 60° clockwise from straight below
  check(await drag('.xf-rotate', ncx + 120 * Math.cos(rad) - rx, ncy + 120 * Math.sin(rad) - ry), 'note turned');
  check(/rotate: 60deg/.test(styleOf('note')), `note at 60° (${styleOf('note')})`);
  for (const [grab, hold, dx, dy] of [['se', 'nw', 30, 50], ['nw', 'se', -40, -10], ['e', 'w', 20, 35], ['s', 'n', -30, 18]] as const) {
    await sleep(120);
    const fixed = await handleAt(hold);
    check(await drag(`.xf-${grab}`, dx, dy), `${grab} handle of the turned box saved`);
    await sleep(120);
    const after = await handleAt(hold);
    check(near(after[0], fixed[0]) && near(after[1], fixed[1]), `dragging ${grab} holds ${hold} in place (${fixed.map(Math.round)} → ${after.map(Math.round)})`);
  }
  // Pull a corner that is on screen straight outward: it lands under the pointer.
  const a60 = Math.PI / 3;
  const corners = [['nw', -1, -1], ['ne', 1, -1], ['se', 1, 1], ['sw', -1, 1]] as const;
  const onScreen: { name: string; at: [number, number]; dx: number; dy: number }[] = [];
  for (const [name, sx, sy] of corners) {
    const at = await handleAt(name);
    const dx = 30 * (sx * Math.cos(a60) - sy * Math.sin(a60)), dy = 30 * (sx * Math.sin(a60) + sy * Math.cos(a60));
    if (at[0] + dx > 300 && at[0] + dx < 1100 && at[1] + dy > 60 && at[1] + dy < 830) onScreen.push({ name, at, dx, dy });
  }
  const grab = onScreen[0]!;
  check(await drag(`.xf-${grab.name}`, grab.dx, grab.dy), 'corner dragged');
  await sleep(120);
  const landed = await handleAt(grab.name);
  check(near(landed[0], grab.at[0] + grab.dx, 3) && near(landed[1], grab.at[1] + grab.dy, 3), `the dragged corner lands under the pointer (${landed.map(Math.round)})`);
  for (let i = 0; i < 6; i++) await undo();
  check(await until(async () => read() === original), 'undo restores the turned box byte for byte');

  // Rotating inline text needs an inline-block too.
  await select('word');
  check(await drag('.xf-rotate', 60, -30), 'inline rotation saved');
  check(/rotate: /.test(styleOf('word')) && /display: inline-block/.test(styleOf('word')), `rotation reaches inline text (${styleOf('word')})`);
  await undo();

  // Free move: press on the selection and drag it. Nothing else on the page shifts.
  await select('center');
  const centerAt = await box();
  await select('left');
  r0 = await box();
  check(!(await pull(0, 0)), 'a click on the selection is not a move');
  check(await pull(120, 40), 'dragging the selection saved');
  r = await box();
  check(near(r.left, r0.left + 120) && near(r.top, r0.top + 40), 'the element follows the pointer');
  check(/translate: 120px 40px/.test(styleOf('left')), `written as translate (${styleOf('left')})`);
  check((await omni()).selectedId === await byHtmlId('left'), 'it stays selected');
  await select('center');
  r = await box();
  check(near(r.top, centerAt.top) && near(r.left, centerAt.left), 'the elements around it stay where they were');
  await select('left');
  check(await pull(-20, 0), 'second move saved');
  check(/translate: 100px 40px/.test(styleOf('left')), `moves add up (${styleOf('left')})`);
  await undo();
  await undo();

  // Shift keeps to one direction.
  r0 = await box();
  check(await pull(70, 12, 9), 'Shift move saved');
  r = await box();
  check(near(r.left, r0.left + 70) && near(r.top, r0.top), 'Shift keeps the move to one axis');
  await undo();

  // Snapping: the left box lands on the centered box's left edge, with a guide.
  await select('left');
  r0 = await box();
  let sawGuide = false;
  check(await pull(centerAt.left - r0.left + 3, 15, 0, async () => { sawGuide = await has('.guide'); }), 'move near another edge saved');
  r = await box();
  check(near(r.left, centerAt.left, 0.6), 'it snaps to the other element\'s edge');
  check(sawGuide, 'a guide shows the alignment while dragging');
  check(!(await has('.guide')), 'and goes away on release');
  await undo();
  r0 = await box();
  check(await pull(centerAt.left - r0.left + 3, 15, 1), 'Alt move saved');
  r = await box();
  check(near(r.left, centerAt.left + 3, 0.6), 'Alt turns snapping off');
  await undo();

  // Esc drops the move.
  const steps = (await omni()).state!.cursor;
  r0 = await box();
  await pull(90, 30, 0, async () => {
    await b.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await sleep(60);
  });
  r = await box();
  check((await omni()).state!.cursor === steps && near(r.left, r0.left) && near(r.top, r0.top), 'Esc cancels the move and keeps the selection');

  // Pictures (the browser would start its own drag), inline text, turned elements.
  await select('pic');
  r0 = await box();
  check(await pull(200, -60, 1), 'picture moved');
  r = await box();
  check(near(r.left, r0.left + 200) && near(r.top, r0.top - 60), 'a picture moves with the pointer');
  await undo();
  await select('word');
  check(await pull(30, 30), 'inline text moved');
  check(/display: inline-block/.test(styleOf('word')) && /translate: /.test(styleOf('word')), `inline text can move (${styleOf('word')})`);
  await undo();
  await select('btn');
  check(await turn(), 'button rotated');
  check(await pull(40, 0), 'turned button moved');
  check(/rotate: /.test(styleOf('btn')) && /translate: 40px/.test(styleOf('btn')), `moving keeps the rotation (${styleOf('btn')})`);
  check(await until(() => has('.row-btns button')), 'the design panel offers to reset the position');
  await clickText('.tabs-bar button', 'Design');
  await clickReset();
  check(await until(async () => !/translate/.test(styleOf('btn'))), 'reset position removes the move');
  await undo();
  await undo();
  await undo();
  check(await until(async () => read() === original), 'undo restores the file byte for byte after all the moves');

  // Table cells and rows grow from their far sides; they keep their place in the grid.
  await select('c1');
  check(await has('.xf-e') && await has('.xf-s') && await has('.xf-se') && !(await has('.xf-w')) && !(await has('.xf-n')) && !(await has('.xf-rotate')), 'a cell grows from its right and bottom sides, and does not turn');
  r0 = await box();
  check(await drag('.xf-e', 80, 0), 'column resized');
  r = await box();
  check(near(r.right, r0.right + 80) && near(r.left, r0.left), 'the column follows the pointer');
  check(/width: \d+px/.test(styleOf('c1')), `width written on the cell (${styleOf('c1')})`);
  r0 = await box();
  check(await drag('.xf-s', 0, 24), 'row resized through the cell');
  r = await box();
  check(near(r.bottom, r0.bottom + 24), 'the row follows the pointer');
  check(!(await pull(40, 20)), 'a cell does not leave the grid');
  await select('r1');
  check(await has('.xf-s') && !(await has('.xf-e')) && !(await has('.xf-rotate')), 'a row only grows downward');
  r0 = await box();
  check(await drag('.xf-s', 0, 30), 'row resized');
  r = await box();
  check(near(r.bottom, r0.bottom + 30) && /height: \d+px/.test(styleOf('r1')), `height written on the row (${styleOf('r1')})`);
  for (let i = 0; i < 3; i++) await undo();
  check(await until(async () => read() === original), 'undo restores the table byte for byte');

  // Parts of an SVG drawing: this one is drawn at 2×, so screen pixels are not drawing units.
  await select('bar');
  check((await b.eval<number>(`document.querySelectorAll('.xf-h').length`)) === 8 && await has('.xf-rotate'), 'a drawing part gets all the handles');
  r0 = await box();
  check(near(r0.width, 100, 4) && near(r0.height, 80, 4), `the outline fits it (${Math.round(r0.width)} × ${Math.round(r0.height)})`);
  check(await drag('.xf-se', 60, 40), 'drawing part resized');
  r = await box();
  check(near(r.right, r0.right + 60) && near(r.bottom, r0.bottom + 40) && near(r.left, r0.left) && near(r.top, r0.top), 'the corner follows the pointer, the opposite corner stays');
  check(/scale: 1\.\d+ 1\.\d+/.test(styleOf('bar')), `stretched with scale (${styleOf('bar')})`);
  check(/vector-effect: non-scaling-stroke/.test(styleOf('bar')), 'the stroke keeps its width');
  check(/<rect id="bar" x="10" y="10" width="50" height="40" fill/.test(read()), 'its own geometry stays as written');
  r0 = await box();
  check(await drag('.xf-nw', -20, -16), 'other corner dragged');
  r = await box();
  check(near(r.left, r0.left - 20) && near(r.top, r0.top - 16) && near(r.right, r0.right) && near(r.bottom, r0.bottom), 'and the other way around');
  r0 = await box();
  check(await pull(40, 20, 1), 'drawing part moved');
  r = await box();
  check(near(r.left, r0.left + 40) && near(r.top, r0.top + 20), 'moving goes by screen pixels');
  r0 = await box();
  const barCenter = [(r0.left + r0.right) / 2, (r0.top + r0.bottom) / 2] as const;
  const [bx, by] = await b.eval<[number, number]>(`(() => { const r = document.querySelector('.xf-rotate').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
  check(await drag('.xf-rotate', barCenter[0] + 90 - bx, barCenter[1] - by), 'drawing part turned');
  check(/rotate: -90deg/.test(styleOf('bar')) && /transform-box: fill-box/.test(styleOf('bar')), `turned around its own center (${styleOf('bar')})`);
  r = await box();
  check(near((r.left + r.right) / 2, barCenter[0]) && near((r.top + r.bottom) / 2, barCenter[1]), 'its center stays put');
  for (let i = 0; i < 4; i++) await undo();
  check(await until(async () => read() === original), 'undo restores the drawing byte for byte');
  await select('line');
  r0 = await box();
  check(await drag('.xf-e', 40, 0), 'polyline resized');
  r = await box();
  check(near(r.right, r0.right + 40, 3), 'a polyline stretches');
  check(await pull(-30, 10, 1), 'polyline moved');
  // Stretching already slid it 10 units to hold its left side; this drag adds half its screen pixels.
  check(/translate: -5px 5px/.test(styleOf('line')), `in drawing units (${styleOf('line')})`);
  await undo();
  await undo();

  // Several elements: one set of handles, and everything is one undo step.
  await select('center');
  const c0 = await box();
  await select('left');
  const l0 = await box();
  const cx0 = (c0.left + c0.right) / 2, cy0 = (c0.top + c0.bottom) / 2;
  await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cx0, y: cy0, modifiers: 8 });
  await b.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: cx0, y: cy0, button: 'left', buttons: 1, clickCount: 1, modifiers: 8 });
  await b.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: cx0, y: cy0, button: 'left', clickCount: 1, modifiers: 8 });
  check(await until(async () => (await omni()).multi.length === 1 && has('.xf-se')), 'several elements share one set of handles');
  check((await b.eval<number>(`document.querySelectorAll('.xf-h').length`)) === 8 && await has('.xf-rotate'), 'with all eight, and rotation');
  const steps0 = (await omni()).state!.cursor;
  check(await pull(30, 50, 1), 'group moved');
  check(/translate: 30px 50px/.test(styleOf('left')) && /translate: 30px 50px/.test(styleOf('center')), `they move together (${styleOf('left')} / ${styleOf('center')})`);
  check((await omni()).state!.cursor === steps0 + 1, 'as one undo step');
  await undo();
  check(await until(async () => read() === original), 'one undo brings both back');
  const groupBox = () => b.eval<Box>(`(() => { const r = document.querySelector('.xf').getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; })()`);
  await until(() => has('.xf-se'));
  await sleep(150);
  const g0 = await groupBox();
  check(near(g0.left, Math.min(l0.left, c0.left)) && near(g0.right, Math.max(l0.right, c0.right)), 'the handles go around the whole selection');
  check(await drag('.xf-se', 100, 40), 'group resized');
  await sleep(150);
  const g1 = await groupBox();
  check(near(g1.right, g0.right + 100, 3) && near(g1.bottom, g0.bottom + 40, 3) && near(g1.left, g0.left, 3) && near(g1.top, g0.top, 3), `the group follows the pointer, its far corner stays (${Math.round(g1.right)} vs ${Math.round(g0.right + 100)})`);
  check(/width: \d+px/.test(styleOf('left')) && /width: \d+px/.test(styleOf('center')), 'every element scales');
  await undo();
  await until(async () => read() === original);
  await sleep(150);
  const gx = (g0.left + g0.right) / 2, gy = (g0.top + g0.bottom) / 2;
  const [hx1, hy1] = await b.eval<[number, number]>(`(() => { const r = document.querySelector('.xf-rotate').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
  check(await drag('.xf-rotate', gx + 60 * Math.cos(Math.PI / 3) - hx1, gy + 60 * Math.sin(Math.PI / 3) - hy1), 'group turned');
  check(/rotate: -30deg/.test(styleOf('left')) && /rotate: -30deg/.test(styleOf('center')), `they turn together (${styleOf('left')})`);
  check(/translate: /.test(styleOf('left')) && /translate: /.test(styleOf('center')), 'and swing around the middle of the group');
  await undo();
  check(await until(async () => read() === original), 'undo restores the group byte for byte');
  await b.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true`);
  await sleep(100);

  // Order: what shows on top where elements overlap, read off the screen itself.
  const shown = async (x: number, y: number) => {
    const png = (await b.screenshot()).toString('base64');
    const [red, green, blue] = await b.eval<[number, number, number]>(`(async () => {
      const i = new Image();
      await new Promise((ok) => { i.onload = ok; i.src = 'data:image/png;base64,${png}'; });
      const c = new OffscreenCanvas(1, 1), g = c.getContext('2d');
      g.drawImage(i, -${Math.round(x)}, -${Math.round(y)});
      return [...g.getImageData(0, 0, 1, 1).data].slice(0, 3);
    })()`);
    return Math.max(red, green, blue) - Math.min(red, green, blue) < 18 ? 'gray' : red > green && red > blue ? 'red' : green > blue ? 'green' : 'blue';
  };
  const order = async (label: string) => {
    const before = (await omni()).state?.cursor;
    await b.eval(`document.querySelector(${JSON.stringify(`.order-row button[title^="${label}"]`)}).click(); true`);
    return until(async () => { const s = (await omni()).state; return !!s && s.cursor !== before && !s.dirty; }, 1500);
  };
  await clickText('.tabs-bar button', 'Design');
  await select('s1');
  await until(() => has('.order-row'));
  await sleep(150);
  const s0 = await box();
  // High in the boxes: at the bottom of the screen the rotate handle sits lower down.
  const all3 = [s0.left + 75, s0.top + 16] as const, s1s2 = [s0.left + 45, s0.top + 16] as const, s3only = [s0.left + 140, s0.top + 16] as const;
  const baseline = read();
  check(await shown(...all3) === 'blue' && await shown(...s1s2) === 'green', 'the last element starts on top');
  check(await order('Bring to front'), 'bring to front saved');
  check(await shown(...all3) === 'red', 'bring to front puts it above the others');
  check(/z-index: 1/.test(styleOf('s1')) && !/z-index/.test(styleOf('s2')) && !/z-index/.test(styleOf('s3')), `only that element changes (${styleOf('s1')})`);
  check(!/position: relative/.test(styleOf('s1')), 'a positioned element needs no extra position');
  await undo();
  check(await until(async () => read() === baseline), 'undo restores the file byte for byte');

  const steps1 = (await omni()).state!.cursor;
  check(await order('Bring forward'), 'bring forward saved');
  check((await omni()).state!.cursor === steps1 + 1, 'one step, even when a neighbour has to change too');
  check(await shown(...s1s2) === 'red' && await shown(...all3) === 'blue', 'bring forward passes one element, and stays under the next');
  await undo();
  await until(async () => read() === baseline);

  await select('s3');
  check(await order('Send backward'), 'send backward saved');
  check(await shown(...all3) === 'green', 'send backward goes under one element');
  await undo();
  await until(async () => read() === baseline);
  check(await order('Send to back'), 'send to back saved');
  check(await shown(...all3) === 'green' && await shown(...s3only) === 'blue', 'send to back stays visible above the parent');
  check(/z-index: -1/.test(styleOf('s3')) && /isolation: isolate/.test(styleOf('stackbox')), `the parent holds it in front of its background (${styleOf('stackbox')})`);
  await undo();
  await until(async () => read() === baseline);
  check(!(await order('Bring to front')), 'what is already on top stays');
  check(await until(async () => (await textOf('.toast')).includes('already in front')), 'and it says so');

  // The toolbar menu and the keyboard do the same.
  await select('s2');
  await b.eval(`document.querySelector('.element-bar .arrange-menu > button').click(); true`);
  await until(() => has('.arrange-menu .add-pop'));
  await clickText('.arrange-menu .add-pop button', 'Bring to front');
  check(await until(async () => await shown(...all3) === 'green'), 'the toolbar menu works');
  await undo();
  await until(async () => read() === baseline);
  await b.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: '}', ctrlKey: true, shiftKey: true, bubbles: true })); true`);
  check(await until(async () => await shown(...all3) === 'green'), 'Ctrl+Shift+] brings it to the front');
  await undo();
  await until(async () => read() === baseline);

  // Elements in the ordinary flow take no z-index until they are positioned.
  await select('left');
  await sleep(100);
  const fl = await box();
  await select('center');
  await sleep(100);
  const fc = await box();
  await select('left');
  check(await pull(fc.left - fl.left + 30, fc.top - fl.top + 10, 1), 'moved over the next box');
  const both = [fc.left + 200, fc.top + 30] as const;
  check(await shown(...both) === 'gray', 'a moved element paints over the flow');
  await select('center');
  check(await order('Bring to front'), 'flow element brought to front');
  check(await shown(...both) === 'blue', 'and shows on top');
  check(/position: relative/.test(styleOf('center')) && /z-index: 1/.test(styleOf('center')), `by becoming positioned (${styleOf('center')})`);
  await undo();
  await undo();
  await until(async () => read() === baseline);

  // Drawings paint in document order: arranging moves them in the source.
  await select('bar');
  await sleep(100);
  const cursor0 = (await omni()).state!.cursor;
  await b.eval(`document.querySelector('.element-bar .arrange-menu > button').click(); true`);
  await until(() => has('.arrange-menu .add-pop'));
  await clickText('.arrange-menu .add-pop button', 'Bring to front');
  check(await until(async () => { const s = (await omni()).state!; return s.cursor === cursor0 + 1 && !s.dirty; }), 'drawing part brought to front');
  check(read().indexOf('id="cover"') < read().indexOf('id="bar"') && read().indexOf('id="line"') < read().indexOf('id="bar"'), 'its place in the source changes');
  check(/<rect id="bar" x="10" y="10" width="50" height="40" fill="#e44d26" stroke="#333"\/>/.test(read()), 'the element itself stays byte for byte');
  await undo();
  check(await until(async () => read() === baseline), 'undo puts it back byte for byte');

  // Several elements keep their order among themselves.
  await select('s1');
  await sleep(100);
  await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: s1s2[0], y: s1s2[1], modifiers: 8 });
  await b.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: s1s2[0], y: s1s2[1], button: 'left', buttons: 1, clickCount: 1, modifiers: 8 });
  await b.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: s1s2[0], y: s1s2[1], button: 'left', clickCount: 1, modifiers: 8 });
  await until(async () => (await omni()).multi.length === 1);
  const steps2 = (await omni()).state!.cursor;
  await b.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: '}', ctrlKey: true, shiftKey: true, bubbles: true })); true`);
  check(await until(async () => (await omni()).state!.cursor === steps2 + 1), 'a group is brought to front in one step');
  check(await until(async () => await shown(...all3) === 'green'), 'and keeps its own order');
  await undo();
  await until(async () => read() === baseline);
  await b.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true`);
  await sleep(100);

  // The page: only its width. The root element has no box of its own to change.
  const els = await elements();
  const body = els.find((e) => e.tag === 'body')!;
  await b.eval(`window.__omni.select(${JSON.stringify(body.id)})`);
  await until(async () => (await omni()).selectedId === body.id && has('.xf-e'));
  await sleep(120);
  check(await has('.xf-e') && !(await has('.xf-se')) && !(await has('.xf-rotate')), 'the page has a single width handle');
  r0 = await box();
  check(await drag('.xf-e', -300, 0), 'page width saved');
  r = await box();
  check(near(r.right, r0.right - 300), 'the page follows the pointer');
  check(/<body style="max-width: \d+px">/.test(read()), 'written on the body as a limit, so a phone still gets all of it');
  await undo();
  check(await until(async () => read() === original), 'undo restores the page byte for byte');
  const html = els.find((e) => e.tag === 'html')!;
  await b.eval(`window.__omni.select(${JSON.stringify(html.id)})`);
  await until(async () => (await omni()).selectedId === html.id);
  await sleep(120);
  check(!(await has('.xf')), 'the root element has no handles');

  // Script-drawn parts go to the override stylesheet.
  await b.goto(`${app.uiOrigin}/studio/?open=${encodeURIComponent(dyn)}`);
  check(await until(async () => (await omni()).ready), 'opened the chart page');
  await b.eval(`(() => { const c = document.querySelector('.autosave input'); if (c && !c.checked) c.click(); return true; })()`);
  await sleep(600);
  await b.eval(`window.__omni.selectSelector('#chart > div:nth-of-type(2)'); true`);
  await until(async () => (await omni()).live?.text === 'Q2' && has('.xf-se'));
  check(await drag('.xf-e', 30, 0), 'script-drawn bar resized');
  check(/#chart > div:nth-of-type\(2\) \{[^}]*width: \d+px/.test(read(dyn)), 'its size goes to the override stylesheet');

  // A line a script draws is not in the layer list, but it can be selected and moved.
  await b.goto(`${app.uiOrigin}/studio/?open=${encodeURIComponent(report)}`);
  check(await until(async () => (await omni()).ready), 'opened the report');
  await b.eval(`(() => { const c = document.querySelector('.autosave input'); if (c && !c.checked) c.click(); return true; })()`);
  await sleep(600);
  await b.eval(`window.__omni.selectSelector('#trend > svg > polyline'); true`);
  check(await until(() => has('.xf-rotate')), 'a script-drawn line gets handles');
  await sleep(150);
  // Selecting by selector does not scroll: wheel the line into view before grabbing it.
  const canvasBottom = await b.eval<number>(`document.querySelector('.canvas').getBoundingClientRect().bottom`);
  for (let i = 0; i < 10 && (await box()).bottom > canvasBottom - 24; i++) {
    await b.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 700, y: 400, deltaX: 0, deltaY: 200 });
    await sleep(200);
  }
  check(await pull(20, 10, 1), 'script-drawn line moved');
  const overrides = /<style data-omni-overrides>[\s\S]*?<\/style>/.exec(read(report))?.[0] ?? '';
  check(/#trend > svg[^>]*> polyline[^{]*\{[^}]*translate: /.test(overrides), `its move goes to the override stylesheet (${overrides})`);

  writeFileSync(join(ROOT, '.e2e', 'shape.png'), await b.screenshot());
} catch (e) {
  failures++;
  console.error(e);
} finally {
  b.close();
  await app.close();
  rmSync(tmp, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} failure(s)` : '\nall resize and rotate checks passed');
process.exit(failures ? 1 : 0);
