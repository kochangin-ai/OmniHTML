// E2E for selecting by dragging a box over the page: what the box takes, how it joins the selection,
// that it leaves clicks, typing and the page's own drags alone, and that it works beside a narrow page,
// on a shrunk page and on a scrolled one. Nothing here may touch the file until something is moved.
// Run: npm run build && npm run e2e:sweep
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ElementInfo } from '@omnihtml/shared';
import { createApp, DocStore } from '@omnihtml/server';
import { Browser, sleep } from './cdp.ts';

const ROOT = join(import.meta.dirname, '..', '..');
const tmp = mkdtempSync(join(tmpdir(), 'omni-sweep-'));
const file = join(tmp, 'sweep.html');
const original = `<!doctype html>
<html lang="en">
<head><title>Sweep</title>
<style>
  body { margin: 0; padding: 40px; font: 16px sans-serif; }
  .cards { display: flex; gap: 20px; }
  .card { width: 120px; height: 80px; background: #cde; }
  #own, #strip { width: 200px; height: 40px; margin-top: 16px; background: #edc; }
  #strip { cursor: grab; }
  .block { width: 300px; height: 220px; margin-top: 16px; background: #dec; }
  @media (max-width: 600px) { .cards { flex-direction: column; } }
</style>
</head>
<body>
<main id="m">
  <div id="cards" class="cards">
    <div id="a" class="card"><b id="a1">one</b> <i id="a2">two</i></div>
    <div id="b" class="card">b</div>
    <div id="c" class="card">c</div>
  </div>
  <p id="p1">A wide paragraph with a <b id="bold">bold</b> word in it.</p>
  <p id="p2">Another wide paragraph.</p>
  <input id="field" value="some text">
  <div id="own" draggable="true">drags by itself</div>
  <div id="strip">a grab area</div>
  <div id="drawn"></div>
  <div id="b1" class="block">1</div>
  <div id="b2" class="block">2</div>
  <div id="b3" class="block">3</div>
  <div id="b4" class="block">4</div>
  <div id="b5" class="block">5</div>
  <div id="b6" class="block">6</div>
</main>
<script>
  document.getElementById('drawn').innerHTML = '<span>drawn one</span> <span>drawn two</span>';
  addEventListener('pointerup', () => parent.postMessage({ textPicked: String(getSelection()) }, '*'));
  addEventListener('dragstart', () => parent.postMessage({ dragStarted: true }, '*'));
</script>
</body>
</html>
`;
writeFileSync(file, original);

const app = await createApp({
  port: 5380,
  store: new DocStore(join(tmp, 'state')),
  sdkFile: join(ROOT, 'sdk', 'dist', 'omni-sdk.js'),
  clientDir: join(ROOT, 'client', 'dist'),
});
await app.listen();
const b = await Browser.launch(9350);
await b.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });

let failures = 0;
const check = (ok: boolean, msg: string) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) failures++; };
interface Omni { ready: boolean; selectedId: string | null; multi: string[]; state: { dirty: boolean; cursor: number } | null }
const omni = () => b.eval<Omni>('({ ...window.__omni, select: undefined, selectSelector: undefined })');
async function until(fn: () => Promise<boolean>, ms = 4000): Promise<boolean> {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(60)) if (await fn().catch(() => false)) return true;
  return false;
}
const read = () => readFileSync(file, 'utf8');
const has = (selector: string) => b.eval<boolean>(`!!document.querySelector(${JSON.stringify(selector)})`);
const count = (selector: string) => b.eval<number>(`document.querySelectorAll(${JSON.stringify(selector)}).length`);
const elements = () => b.eval<ElementInfo[]>(`fetch('/api/doc/' + window.__omni.docId).then((r) => r.json()).then((d) => d.elements)`);
const idOf = async (htmlId: string) => (await elements()).find((e) => e.attrs.id === htmlId)!.id;
interface Box { left: number; right: number; top: number; bottom: number; width: number; height: number }
const rectOf = (selector: string) => b.eval<Box>(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; })()`);
const page = () => rectOf('.canvas iframe');
const near = (a: number, c: number, slack = 2) => Math.abs(a - c) <= slack;

/** The selection, by the html ids in the test document; the main element first. */
const chosen = async () => {
  const o = await omni(), els = await elements();
  return [o.selectedId, ...o.multi].flatMap((id) => (id ? [els.find((e) => e.id === id)?.attrs.id ?? id] : []));
};
const chosenIs = (...names: string[]) => until(async () => (await chosen()).join() === names.join());
const clear = async () => {
  await b.eval('window.__omni.select(null)');
  await until(async () => (await chosen()).length === 0 && !(await has('.box.selected')));
  await sleep(60);
};
const select = async (htmlId: string) => {
  const id = await idOf(htmlId);
  await b.eval(`window.__omni.select(${JSON.stringify(id)})`);
  await until(async () => (await omni()).selectedId === id && has('.box.selected'));
  await sleep(130);
};
const boxOf = async (htmlId: string) => { await select(htmlId); return rectOf('.box.selected'); };

type Point = [number, number];
const SHIFT = 8;
const mouse = (type: string, [x, y]: Point, extra: Record<string, unknown> = {}) => b.send('Input.dispatchMouseEvent', { type, x, y, ...extra });
const hold = async (at: Point, modifiers = 0) => {
  await mouse('mouseMoved', at, { modifiers });
  await mouse('mousePressed', at, { button: 'left', buttons: 1, clickCount: 1, modifiers });
  await sleep(70);
};
const pull = async (from: Point, to: Point, modifiers = 0) => {
  for (let i = 1; i <= 8; i++) {
    await mouse('mouseMoved', [from[0] + ((to[0] - from[0]) * i) / 8, from[1] + ((to[1] - from[1]) * i) / 8], { button: 'left', buttons: 1, modifiers });
    await sleep(20);
  }
  await sleep(50);
};
const letGo = async (at: Point, modifiers = 0) => { await mouse('mouseReleased', at, { button: 'left', clickCount: 1, modifiers }); await sleep(130); };
const sweep = async (from: Point, to: Point, modifiers = 0) => { await hold(from, modifiers); await pull(from, to, modifiers); await letGo(to, modifiers); };
const clickAt = async (at: Point) => {
  await mouse('mouseMoved', at);
  await mouse('mousePressed', at, { button: 'left', buttons: 1, clickCount: 1 });
  await mouse('mouseReleased', at, { button: 'left', clickCount: 1 });
};
const key = async (name: string, code: number) => {
  await b.send('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code: name, windowsVirtualKeyCode: code });
  await b.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code: name, windowsVirtualKeyCode: code });
};
const wheel = async (at: Point, deltaY: number) => { await mouse('mouseWheel', at, { deltaX: 0, deltaY }); await sleep(220); };
const middle = (r: Box): Point => [r.left + r.width / 2, r.top + r.height / 2];
const around = (first: Box, last: Box, gap = 8): [Point, Point] => [[first.left - gap, first.top - gap], [last.right + gap, last.bottom + gap]];
const showWidth = (name: string) => b.eval(`(() => {
  const el = [...document.querySelectorAll('.width-bar button')].find((x) => x.textContent === ${JSON.stringify(name)});
  if (!el) throw new Error('no ' + ${JSON.stringify(name)});
  el.click(); return true;
})()`);
const pxOf = (htmlId: string, axis: 0 | 1) => {
  const style = new RegExp(`<[a-z0-9]+ id="${htmlId}"[^>]*?style="([^"]*)"`).exec(read())?.[1] ?? '';
  // "translate: 30px" is a move along x alone.
  const m = /translate: *(-?[\d.]+)px(?: *(-?[\d.]+)px)?/.exec(style);
  return m ? Number(m[axis + 1] ?? 0) : NaN;
};
async function saved(fn: () => Promise<unknown>, ms = 5000): Promise<boolean> {
  const before = (await omni()).state?.cursor;
  await fn();
  return until(async () => { const s = (await omni()).state; return !!s && s.cursor !== before && !s.dirty; }, ms);
}
const untouched = async () => !(await omni()).state?.dirty && read() === original;

try {
  await b.goto(`${app.uiOrigin}/studio/?open=${encodeURIComponent(file)}`);
  await until(async () => (await omni()).ready);
  await b.eval(`(() => { const c = document.querySelector('.autosave input'); if (c && !c.checked) c.click(); return true; })()`);
  await b.eval(`(() => {
    window.__picked = ''; window.__dragStarted = false;
    addEventListener('message', (e) => {
      if (typeof e.data?.textPicked === 'string') window.__picked = e.data.textPicked;
      if (e.data?.dragStarted) window.__dragStarted = true;
    });
    return true;
  })()`);
  check(await until(async () => (await omni()).ready), 'the page opens');

  console.log('-- a box over the page');
  const a = await boxOf('a'), bb = await boxOf('b'), c = await boxOf('c');
  await clear();
  const [from, to] = around(a, c);
  await hold(from);
  check(!(await has('.sweep')), 'a press alone draws nothing');
  await pull(from, to);
  check(await has('.sweep'), 'dragging draws the box');
  const box = await rectOf('.sweep');
  check(near(box.left, from[0]) && near(box.top, from[1]) && near(box.right, to[0]) && near(box.bottom, to[1]), 'from the press to the pointer');
  check(await count('.box.hover') === 3, 'outlining what it would take');
  writeFileSync(join(ROOT, '.e2e', 'sweep.png'), await b.screenshot());
  await letGo(to);
  check(await chosenIs('a', 'b', 'c'), `letting go selects them (${await chosen()})`);
  check(!(await has('.sweep')), 'and the box goes away');
  check(await until(async () => await count('.box.selected') === 3), 'three outlines remain');
  check(await untouched(), 'nothing is written');

  await clear();
  await sweep(to, from);
  check(await chosenIs('a', 'b', 'c'), 'any direction will do');

  console.log('-- what the box takes');
  const cards = await boxOf('cards');
  await clear();
  await sweep(...around(cards, cards));
  check(await chosenIs('cards'), 'a whole wrapper, not everything in it');

  await clear();
  await sweep([a.left - 5, a.top - 5], [a.left + 100, a.bottom - 20]);
  check(await chosenIs('a1', 'a2'), `what fits, when its parent sticks out (${await chosen()})`);

  const p1 = await boxOf('p1'), p2 = await boxOf('p2');
  await clear();
  await sweep(middle(p1), middle(p2));
  check(await chosenIs('p1', 'p2'), 'paragraphs too wide to fit count when touched');
  check((await b.eval<string>('window.__picked')) === '', 'and no text gets selected on the way');

  const bold = await boxOf('bold');
  await clear();
  await sweep(...around(bold, bold, 3));
  check(await chosenIs('p1'), 'a sentence stays whole around its bold word');

  const drawn = await boxOf('drawn');
  await clear();
  await sweep(...around(drawn, drawn, -2));
  check(await chosenIs('drawn'), 'what a script drew is not taken, only its source element');

  await select('a');
  await sweep([c.right + 30, c.top + 10], [c.right + 120, c.bottom - 10]);
  check(await chosenIs(), 'bare space takes nothing and clears the selection');
  check(await count('.box.selected') === 0, 'no outline left');

  console.log('-- with shift');
  await select('a');
  const [nearB, nearC] = around(bb, c);
  await hold(nearB, SHIFT);
  await pull(nearB, nearC, SHIFT);
  check(await count('.box.selected') === 1, 'the selection stays in view meanwhile');
  await letGo(nearC, SHIFT);
  check(await chosenIs('a', 'b', 'c'), `it adds to the selection (${await chosen()})`);
  await sweep([c.right + 30, c.top + 10], [c.right + 120, c.bottom - 10], SHIFT);
  check(await chosenIs('a', 'b', 'c'), 'adding nothing changes nothing');

  await select('a');
  await hold(nearB, SHIFT);
  await pull(nearB, nearC, SHIFT);
  check(await has('.sweep'), 'a box again');
  await key('Escape', 27);
  check(await until(async () => !(await has('.sweep'))), 'Esc works with shift, when the page has no focus');
  await letGo(nearC, SHIFT);
  check(await chosenIs('a'), 'and keeps the selection');

  console.log('-- moving what was taken');
  await clear();
  await sweep(from, to);
  await chosenIs('a', 'b', 'c');
  await sleep(150);
  const grip = middle(a);
  // Along their row: down and out of it, they would come out of it.
  check(await saved(async () => { await hold(grip); await pull(grip, [grip[0] + 30, grip[1]]); await letGo([grip[0] + 30, grip[1]]); }), 'dragging one of them is saved');
  check(near(pxOf('a', 0), 30, 6) && near(pxOf('b', 0), 30, 6) && near(pxOf('c', 0), 30, 6), `all three move (${pxOf('a', 0)}, ${pxOf('b', 0)}, ${pxOf('c', 0)})`);
  check(await chosenIs('a', 'b', 'c'), 'and stay selected');
  check(await saved(() => b.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true })); true`)), 'one undo');
  check(await until(async () => read() === original), 'puts all three back');

  console.log('-- Esc');
  await select('a');
  // From the far corner: the selected element's handles and toolbar take a press near it.
  await hold(to);
  await pull(to, nearB);
  check(await has('.sweep'), 'a box to cancel');
  await key('Escape', 27);
  check(await until(async () => !(await has('.sweep'))), 'Esc takes the box away');
  await mouse('mouseMoved', [nearB[0] + 40, nearB[1]], { button: 'left', buttons: 1 });
  await sleep(80);
  check(!(await has('.sweep')), 'for the rest of the drag');
  await letGo(nearB);
  check(await chosenIs('a'), 'and keeps the selection');
  await clear();
  await clickAt(middle(bb));
  check(await chosenIs('b'), 'the next click is an ordinary click');

  console.log('-- clicks and typing');
  await clear();
  const at = middle(c);
  await hold(at);
  await pull(at, [at[0] + 2, at[1] + 1]);
  check(!(await has('.sweep')), 'a shaky click draws no box');
  await letGo([at[0] + 2, at[1] + 1]);
  check(await chosenIs('c'), 'and still selects');

  await clear();
  const line = middle(p2);
  await clickAt(line);
  await mouse('mousePressed', line, { button: 'left', buttons: 1, clickCount: 2 });
  await mouse('mouseReleased', line, { button: 'left', clickCount: 2 });
  check(await until(() => has('.box.editing')), 'a double click still edits');
  await key('Escape', 27);
  await until(async () => !(await has('.box.editing')));

  console.log('-- drags that belong to the page');
  const field = await boxOf('field'), strip = await boxOf('strip');
  const fromPage = async (r: Box) => {
    // A release off the press clicks their common parent, and pressing on a selection moves it.
    await clear();
    const start = middle(r), end: Point = [start[0] + 60, start[1] + 20];
    await hold(start);
    await pull(start, end);
    const swept = await has('.sweep');
    await letGo(end);
    return swept;
  };
  check(!(await fromPage(field)), 'a text field keeps its drag');
  check(!(await fromPage(strip)), 'a grab area keeps its drag');
  check(await untouched(), 'neither writes anything');

  console.log('-- a scrolled page');
  await clear();
  const unscrolled = await boxOf('b1');
  await clear();
  await wheel(middle(p1), 400);
  const b3 = await boxOf('b3'), b2 = await boxOf('b2');
  check(near(b2.top, unscrolled.top + 236 - 400, 3), 'scrolled down');
  await clear();
  await sweep(...around(b2, b3));
  check(await chosenIs('b2', 'b3'), `the box goes by what is on screen (${await chosen()})`);

  await clear();
  const [high, low] = around(b2, b2);
  await hold(high);
  await pull(high, low);
  check(await has('.sweep') && await count('.box.hover') === 1, 'one block in the box');
  const held = await rectOf('.sweep');
  await wheel(low, 240);
  check(await until(async () => await count('.box.hover') === 2), 'the wheel brings in the next');
  check(near((await rectOf('.sweep')).top, held.top - 240, 12), 'the box keeps its corner in the page');
  await letGo(low);
  check(await chosenIs('b2', 'b3'), `both are taken (${await chosen()})`);
  await wheel(middle(p1), -2000);

  console.log('-- beside a narrow page');
  await showWidth('Phone');
  await until(async () => near((await page()).width, 390));
  await sleep(150);
  const f = await page();
  const pa = await boxOf('a'), pb = await boxOf('b'), pc = await boxOf('c');
  check(pb.top > pa.bottom, 'the cards are stacked');
  await clear();
  const outside: Point = [f.left - 30, pa.top - 8], past: Point = [pa.right + 8, pc.bottom + 8];
  await hold(outside);
  await pull(outside, past);
  check(await has('.sweep'), 'a press on the bare canvas sweeps too');
  await letGo(past);
  check(await chosenIs('a', 'b', 'c'), `over the page (${await chosen()})`);
  check(!(await has('.move-shield')), 'nothing left over the page');

  await clear();
  await sweep(past, outside);
  check(await chosenIs('a', 'b', 'c'), 'a box can end out there as well');

  await clickAt([f.left - 30, pc.bottom + 60]);
  check(await chosenIs(), 'a click on the bare canvas still clears');
  await clickAt(middle(pb));
  check(await chosenIs('b'), 'and the next click picks');

  await select('a');
  await sweep([f.left - 30, pb.top - 6], [pb.right + 6, pc.bottom + 6], SHIFT);
  check(await chosenIs('a', 'b', 'c'), 'shift adds from out there');

  await clear();
  await hold(outside);
  await pull(outside, past);
  await key('Escape', 27);
  check(await until(async () => !(await has('.sweep'))), 'Esc works from out there');
  await letGo(past);
  check(await chosenIs() && !(await has('.move-shield')), 'with nothing taken');

  console.log('-- a shrunk page');
  await showWidth('Desktop');
  await until(async () => (await page()).width < 1000 && near((await page()).height, (await rectOf('.canvas')).height));
  await sleep(200);
  const sa = await boxOf('a'), sc = await boxOf('c');
  await clear();
  const [sFrom, sTo] = around(sa, sc, 5);
  await hold(sFrom);
  await pull(sFrom, sTo);
  const shrunk = await rectOf('.sweep');
  check(near(shrunk.left, sFrom[0]) && near(shrunk.right, sTo[0]) && near(shrunk.bottom, sTo[1]), 'the box stays under the pointer');
  await letGo(sTo);
  check(await chosenIs('a', 'b', 'c'), `and takes the right elements (${await chosen()})`);
  await showWidth('Fit');
  await sleep(150);

  // Last: the test browser never finishes an intercepted drag, and leaves the mouse dead after it.
  console.log('-- drag and drop that belongs to the page');
  await b.send('Input.setInterceptDrags', { enabled: true });
  await b.eval('window.__omni.select(null)');
  await sleep(150);
  check(!(await fromPage(await boxOf('own'))), 'a draggable element keeps its drag');
  check(await b.eval<boolean>('window.__dragStarted'), 'and the page gets to start it');

  check(await untouched(), 'the file is as it was');
  check(b.errors.length === 0, `no page errors${b.errors.length ? `: ${b.errors[0]}` : ''}`);
} catch (e) {
  failures++;
  console.error(e);
} finally {
  b.close();
  await app.close();
  rmSync(tmp, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} failure(s)` : '\nall sweep checks passed');
process.exit(failures ? 1 : 0);
