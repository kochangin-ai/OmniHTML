// E2E for structure: moving elements out of others and ungrouping, while they keep their look,
// and into others, where they take on theirs; and dragging one out of its box, past the
// resistance at its edge.
// Overlap order lives in shape.ts; this also checks the two stay apart in the UI.
// Run: npm run build && npm run e2e:nesting
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PULL, type ElementInfo } from '@omnihtml/shared';
import { createApp, DocStore } from '@omnihtml/server';
import { Browser, sleep } from './cdp.ts';

const ROOT = join(import.meta.dirname, '..', '..');
const tmp = mkdtempSync(join(tmpdir(), 'omni-nesting-'));
const file = join(tmp, 'nesting.html');
const original = `<!doctype html>
<html lang="en">
<head><title>Nesting</title>
<style>
  body { margin: 0; padding: 30px; font: 16px sans-serif; color: #222; }
  .card { color: #b00; font-size: 20px; background: #eee; padding: 10px; margin-bottom: 10px; }
  .card p { margin: 0; letter-spacing: 2px; }
  .dark { background: #111; color: #fff; padding: 10px; }
  #pinbox { position: relative; height: 60px; background: #ddd; margin-top: 10px; }
  #pin { position: absolute; left: 40px; top: 10px; width: 50px; height: 30px; background: #09f; }
</style>
</head>
<body>
<main id="m">
  <section id="card" class="card">
    <h3 id="t">Title</h3>
    <p id="one">One</p>
    <p id="two">Two</p>
    <div id="inner"><span id="deep">Deep</span></div>
  </section>
  <p id="after">After</p>
  <div id="dark" class="dark"><p id="light">Light text</p></div>
  <div id="pinbox"><div id="pin"></div></div>
  <ul id="list"><li id="item">Item</li></ul>
  <div id="grid" style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px; padding: 8px"><p id="g1">G1</p><p id="g2">G2</p><p id="g3">G3</p><p id="g4">G4</p></div>
</main>
</body>
</html>
`;
writeFileSync(file, original);

const app = await createApp({
  port: 5383,
  store: new DocStore(join(tmp, 'state')),
  sdkFile: join(ROOT, 'sdk', 'dist', 'omni-sdk.js'),
  clientDir: join(ROOT, 'client', 'dist'),
});
await app.listen();
const b = await Browser.launch(9347);
await b.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

let failures = 0;
const check = (ok: boolean, msg: string) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) failures++; };
interface Omni { ready: boolean; selectedId: string | null; multi: string[]; state: { dirty: boolean; cursor: number } | null; styles: { computed: { fontSize: number; color: string } } | null }
const omni = () => b.eval<Omni>('({ ...window.__omni, select: undefined, selectSelector: undefined })');
async function until(fn: () => Promise<boolean>, ms = 8000): Promise<boolean> {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(80)) if (await fn().catch(() => false)) return true;
  return false;
}
const read = () => readFileSync(file, 'utf8');
const has = (selector: string) => b.eval<boolean>(`!!document.querySelector(${JSON.stringify(selector)})`);
const elements = () => b.eval<ElementInfo[]>(`fetch('/api/doc/' + window.__omni.docId).then((r) => r.json()).then((d) => d.elements)`);
const idOf = async (htmlId: string) => (await elements()).find((e) => e.attrs.id === htmlId)!.id;
const select = async (htmlId: string) => {
  const id = await idOf(htmlId);
  await b.eval(`window.__omni.select(${JSON.stringify(id)})`);
  await until(async () => (await omni()).selectedId === id && has('.box.selected'));
  await sleep(150);
  return id;
};
const clickText = (selector: string, text: string) => b.eval(`(() => {
  const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((x) => x.textContent.includes(${JSON.stringify(text)}));
  if (!el) throw new Error('no ' + ${JSON.stringify(text)});
  el.click(); return true;
})()`);
/** Run an action and wait until it has reached the file. */
async function saved(fn: () => Promise<unknown>): Promise<boolean> {
  const before = (await omni()).state?.cursor;
  await fn();
  return until(async () => { const s = (await omni()).state; return !!s && s.cursor !== before && !s.dirty; }, 5000);
}
/** Pick a step from the toolbar's structure menu. */
const fromMenu = async (label: string) => saved(async () => {
  await b.eval(`document.querySelector('.element-bar .structure-menu > button').click(); true`);
  await until(() => has('.structure-menu .add-pop'));
  await clickText('.structure-menu .add-pop button', label);
});
const undo = async () => {
  await b.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true })); true`);
  await until(async () => !(await omni()).state?.dirty, 3000);
  await sleep(120);
};
const key = (name: string, keyCode: number) => b.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(name)}, keyCode: ${keyCode}, altKey: true, bubbles: true })); true`);
const backToOriginal = () => until(async () => read() === original);
const styleOf = (htmlId: string) => new RegExp(`<[a-z0-9]+ id="${htmlId}"[^>]*?style="([^"]*)"`).exec(read())?.[1] ?? '';
const parentTag = async (htmlId: string) => {
  const els = await elements();
  const e = els.find((x) => x.attrs.id === htmlId)!;
  return els.find((x) => x.id === e.parent)?.attrs.id ?? els.find((x) => x.id === e.parent)?.tag;
};
const box = () => b.eval<{ left: number; top: number }>(`(() => { const r = document.querySelector('.box.selected').getBoundingClientRect(); return { left: r.left, top: r.top }; })()`);
const near = (a: number, c: number) => Math.abs(a - c) <= 2.5;

try {
  await b.goto(`${app.uiOrigin}/studio/?open=${encodeURIComponent(file)}`);
  check(await until(async () => (await omni()).ready), 'opened');
  await b.eval(`(() => { const c = document.querySelector('.autosave input'); if (c && !c.checked) c.click(); return true; })()`);

  // Two separate questions, two separate places.
  await select('one');
  check(await has('.element-bar .arrange-menu') && await has('.element-bar .structure-menu'), 'overlap and structure are separate menus');
  check(await until(async () => {
    const titles = await b.eval<string[]>(`[...document.querySelectorAll('.d-section h3')].map((h) => h.textContent)`);
    return titles.includes('Overlap') && titles.includes('Structure');
  }), 'and separate sections in the design panel');
  check((await b.eval<string>(`[...document.querySelectorAll('.d-section')].find((s) => s.querySelector('h3').textContent === 'Structure').textContent`)).includes('Inside main#m › section#card'), 'structure says where the element sits');

  // Out of the parent, one level.
  const steps0 = (await omni()).state!.cursor;
  check(await fromMenu('Move out of section#card'), 'moved out of its parent');
  check(await parentTag('one') === 'm', 'it now sits in the parent\'s parent');
  check(read().indexOf('</section>') < read().indexOf('id="one"') && read().indexOf('id="one"') < read().indexOf('id="after"'), 'right after the box it left');
  check((await omni()).selectedId === await idOf('one'), 'it stays selected');
  check((await omni()).state!.cursor === steps0 + 1, 'one undo step');
  check(/font-size: 20px/.test(styleOf('one')) && /letter-spacing: 2px/.test(styleOf('one')) && /margin-top: 0px/.test(styleOf('one')) && /color: rgb\(187, 0, 0\)/.test(styleOf('one')), `it keeps what it had inherited and what ".card p" gave it (${styleOf('one')})`);
  check(await until(async () => { const s = (await omni()).styles; return s?.computed.fontSize === 20 && s.computed.color === '#BB0000'; }), 'and looks the same on the page');
  await undo();
  check(await backToOriginal(), 'undo restores the file byte for byte');
  check(await parentTag('one') === 'card', 'and puts it back inside');

  // The keyboard goes out and in.
  await select('one');
  check(await saved(() => key('ArrowLeft', 37)), 'Alt+Left moves it out');
  check(await parentTag('one') === 'm', 'one level');
  await undo();
  await backToOriginal();

  // Into the box above.
  await select('after');
  check(await fromMenu('Move into section#card'), 'moved into the box above');
  check(await parentTag('after') === 'card', 'it sits at the end of that box');
  check(!/color|font|margin|letter-spacing/.test(styleOf('after')), `it takes on the box's look instead of keeping its own (${styleOf('after')})`);
  check(await until(async () => { const s = (await omni()).styles; return s?.computed.fontSize === 20 && s.computed.color === '#BB0000'; }), 'and looks like the paragraphs already there');
  await undo();
  await backToOriginal();
  await select('after');
  check(await saved(() => key('ArrowRight', 39)), 'Alt+Right moves it in');
  await undo();
  await backToOriginal();

  // All the way out.
  await select('deep');
  check(await fromMenu('Move to the page level'), 'moved to the page level');
  check(read().indexOf('</main>') < read().indexOf('id="deep"'), 'out of every box');
  await undo();
  await backToOriginal();

  // Several at once keep their order.
  await select('one');
  const twoAt = await (async () => { await select('two'); const r = await box(); await select('one'); return r; })();
  await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: twoAt.left + 12, y: twoAt.top + 8, modifiers: 8 });
  await b.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: twoAt.left + 12, y: twoAt.top + 8, button: 'left', buttons: 1, clickCount: 1, modifiers: 8 });
  await b.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: twoAt.left + 12, y: twoAt.top + 8, button: 'left', clickCount: 1, modifiers: 8 });
  await until(async () => (await omni()).multi.length === 1);
  const steps1 = (await omni()).state!.cursor;
  check(await fromMenu('Move out of section#card'), 'several moved out together');
  check(read().indexOf('</section>') < read().indexOf('id="one"') && read().indexOf('id="one"') < read().indexOf('id="two"'), 'in the same order');
  check((await omni()).state!.cursor === steps1 + 1, 'as one undo step');
  await undo();
  await backToOriginal();
  await b.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true`);
  await sleep(100);

  // Ungroup: the box goes, what was inside stays and keeps its look.
  await select('card');
  check(await fromMenu('Ungroup section#card'), 'ungrouped');
  check(!read().includes('<section'), 'the box is gone');
  check(await parentTag('t') === 'm' && await parentTag('one') === 'm', 'what was inside moved up');
  check(/font-size: 20px/.test(styleOf('one')) && /font-size: 23.4px/.test(styleOf('t')), `and keeps its look (${styleOf('t')})`);
  check(await until(async () => (await omni()).selectedId === await idOf('t')), 'the selection goes to what was inside');
  await undo();
  check(await backToOriginal(), 'undo brings the box back byte for byte');

  // Light text from a dark box must not vanish on a light page.
  await select('light');
  check(await fromMenu('Move out of div#dark'), 'light text moved out');
  check(!/(^|; )color:/.test(styleOf('light')), `it takes the page's color instead of white on white (${styleOf('light')})`);
  await undo();
  await backToOriginal();

  // What was placed by hand stays where it is on screen.
  await select('pin');
  let r0 = await box();
  check(await fromMenu('Move out of div#pinbox'), 'absolute element moved out');
  await sleep(150);
  let r = await box();
  check(near(r.left, r0.left) && near(r.top, r0.top), `an absolute element stays on screen (${styleOf('pin')})`);
  await undo();
  await backToOriginal();

  console.log('-- pulling out of a box by dragging');
  /**
   * Where to take hold of the selection: a little right of its middle. The resize handles sit in the
   * middle of its top and bottom edges, and synthetic input is not kept by the page's frame once pressed
   * there (a real mouse is), so a drag that crossed a handle would go to the handle instead.
   */
  const grip = () => b.eval<[number, number]>(`(() => { const r = document.querySelector('.box.selected').getBoundingClientRect(); return [r.left + r.width / 2 + 25, r.top + r.height / 2]; })()`);
  /**
   * Press on the selection and drag it with the real mouse (Alt: no snapping). space: held after the first
   * step; hold: how long the pointer rests before `during` and letting go; step: the pause between moves.
   */
  const dragSel = async (dx: number, dy: number, during?: () => Promise<void>, space = false, hold = 80, step = 25) => {
    const [x, y] = await grip();
    await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, modifiers: 1 });
    await b.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1, modifiers: 1 });
    for (let i = 1; i <= 10; i++) {
      await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x + (dx * i) / 10, y: y + (dy * i) / 10, button: 'left', buttons: 1, modifiers: 1 });
      if (i === 1 && space) await b.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
      await sleep(step);
    }
    await sleep(hold);
    await during?.();
    await b.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x + dx, y: y + dy, button: 'left', clickCount: 1, modifiers: 1 });
    if (space) await b.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
  };
  /** How far the element is moved by hand right now, in the page itself. */
  const movedBy = (htmlId: string) => b.evalInFrame<number>('/doc/', `parseFloat(getComputedStyle(document.getElementById(${JSON.stringify(htmlId)})).translate) || 0`);
  await b.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true`);

  await select('one');
  check(await saved(() => dragSel(0, 12)), 'a small move inside its box is saved');
  check((await parentTag('one')) === 'card' && /translate: 0px 12px/.test(styleOf('one')), `inside its box it moves freely (${styleOf('one')})`);
  await undo();
  await backToOriginal();

  /** Where the page shows the element right now: the id of its parent, and of what follows it. */
  const shownAt = (htmlId: string) => b.evalInFrame<[string, string]>('/doc/', `(() => { const e = document.getElementById(${JSON.stringify(htmlId)}); return [e.parentElement.id, e.nextElementSibling?.id ?? '']; })()`);
  /** How long the gauge now running round a box takes to fill, in ms; 0 with none. */
  const gaugeMs = () => b.eval<number>(`document.querySelector('.pull-gauge path')?.getAnimations()[0]?.effect.getTiming().duration ?? 0`);

  // The card's padding leaves 10px to the right; past that the paragraph holds back.
  await select('two');
  let band = false, midway = 0, gauge = 0;
  check(await saved(() => dragSel(40, 0, async () => { band = await has('.pull-band'); midway = await movedBy('two'); gauge = await gaugeMs(); })), 'a pull at the edge is saved');
  check(band && midway > 12 && midway < 30, `at the edge it holds back, and the band shows (${midway}px of 40)`);
  check(gauge === 0, `with the pointer still in its box, nothing pulls it out: no gauge (${gauge}ms)`);
  check((await parentTag('two')) === 'card' && /translate: 10px\b(?! \d)/.test(styleOf('two')), `let go before it is full, it settles back inside its box (${styleOf('two')})`);
  check(!(await has('.pull-band')) && !(await has('.pull-gauge')), 'and the band and gauge go');
  await undo();
  await backToOriginal();

  await select('one');
  const pastCard = await b.evalInFrame<number>('/doc/', `(() => { const c = document.getElementById('card').getBoundingClientRect(), o = document.getElementById('one').getBoundingClientRect(); return Math.round(c.bottom - o.bottom + 80); })()`);
  check(await saved(() => dragSel(0, pastCard, async () => { gauge = await gaugeMs(); })), 'a quick hard pull is saved');
  check(gauge === PULL.hold, `with the pointer out of its box, a gauge runs round the box for as long as it must be held (${gauge}ms)`);
  check((await parentTag('one')) === 'card', `pulled hard but short of a yank, for a moment only, it stays in its box (${await parentTag('one')})`);
  await undo();
  await backToOriginal();

  // Eased off before the gauge is full, it starts again from nothing.
  await select('one');
  const [ox, oy] = await grip();
  const mouse = (type: string, x: number, y: number) => b.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, modifiers: 1 });
  let still = true;
  check(await saved(async () => {
    await mouse('mouseMoved', ox, oy);
    await mouse('mousePressed', ox, oy);
    for (const [dy, rest] of [[pastCard, PULL.hold * 0.6], [pastCard - 75, 100], [pastCard, PULL.hold * 0.6]] as const) {
      for (let i = 1; i <= 5; i++) { await mouse('mouseMoved', ox, oy + dy * i / 5); await sleep(15); }
      await sleep(rest);
    }
    still = !(await has('.pull-ghost')) && (await shownAt('one'))[0] === 'card';
    await mouse('mouseReleased', ox, oy + pastCard);
  }), 'pulling, easing off and pulling again is saved');
  check(still && (await parentTag('one')) === 'card', `eased off, the gauge starts over, so two short pulls do not take it out (${await parentTag('one')})`);
  await undo();
  await backToOriginal();

  // Held out past the card, in the gap between "after" and the dark box.
  await select('one');
  const outCard = await b.evalInFrame<number>('/doc/', `(() => { const c = document.getElementById('card').getBoundingClientRect(), o = document.getElementById('one').getBoundingClientRect(), d = document.getElementById('dark').getBoundingClientRect(), a = document.getElementById('after').getBoundingClientRect(); return Math.round((a.bottom + d.top) / 2 - (o.top + o.bottom) / 2); })()`);
  let shownOut: [string, string] = ['', ''], ghost = false, into = false, unsaved = false;
  check(await saved(() => dragSel(0, outCard, async () => { shownOut = await shownAt('one'); ghost = await has('.pull-ghost'); into = await has('.pull-box.into'); unsaved = read() === original; }, false, PULL.hold + 300)), 'pulling it out and holding is saved');
  check(shownOut.join() === 'm,dark' && ghost && into, `held until the gauge is full, it comes out: the page shows it where it lands, in the box around, with an outline at the pointer (${shownOut})`);
  check(unsaved, 'and nothing is saved before it is let go');
  check((await parentTag('one')) === 'm', `it is in the box around now (${await parentTag('one')})`);
  check(read().indexOf('id="after"') < read().indexOf('id="one"') && read().indexOf('id="one"') < read().indexOf('id="dark"'), 'where it was shown');
  check(!/translate/.test(styleOf('one')) && /letter-spacing: 2px/.test(styleOf('one')), `in the flow, looking as it did (${styleOf('one')})`);
  check((await omni()).selectedId === await idOf('one'), 'still selected');
  await undo();
  check(await backToOriginal(), 'one undo puts it back');

  // Yanked well clear, it breaks loose at once: here into the gap between the dark box and the pinned one.
  await select('one');
  const [yank, strain] = await b.evalInFrame<[number, number]>('/doc/', `(() => { const c = document.getElementById('card').getBoundingClientRect(), o = document.getElementById('one').getBoundingClientRect(), d = document.getElementById('dark').getBoundingClientRect(), p = document.getElementById('pinbox').getBoundingClientRect(); const dy = Math.round((d.bottom + p.top) / 2 - (o.top + o.bottom) / 2); return [dy, Math.round((d.bottom + p.top) / 2 - c.bottom)]; })()`);
  let loose: [string, string] = ['', ''], ghostAt = 0;
  const top0 = (await box()).top;
  check(await saved(() => dragSel(0, yank, async () => { loose = await shownAt('one'); ghostAt = await b.eval<number>(`document.querySelector('.pull-ghost')?.getBoundingClientRect().top ?? -1`); })), 'a yank is saved');
  check(strain >= PULL.yank && loose.join() === 'm,pinbox', `yanked ${strain}px out of its box, it is loose at once and shown where it lands (${loose})`);
  check(Math.abs(ghostAt - (top0 + yank)) <= 3, `while its outline goes freely with the pointer (${ghostAt - top0}px of ${yank})`);
  check((await parentTag('one')) === 'm' && read().indexOf('id="dark"') < read().indexOf('id="one"') && read().indexOf('id="one"') < read().indexOf('id="pinbox"'), `and lands where it is let go, with no wait (${await parentTag('one')})`);
  await undo();
  await backToOriginal();

  await select('one');
  check(await saved(async () => {
    await mouse('mouseMoved', ox, oy);
    await mouse('mousePressed', ox, oy);
    for (const dy of [yank / 2, yank, yank / 2, 12]) { await mouse('mouseMoved', ox, oy + dy); await sleep(40); }
    await sleep(80);
    await mouse('mouseReleased', ox, oy + 12);
  }), 'a yank brought back is saved');
  check((await parentTag('one')) === 'card' && /translate: 0px 12px/.test(styleOf('one')), `brought back into its own box, it is held there again (${styleOf('one')})`);
  await undo();
  await backToOriginal();

  await select('two');
  check(await saved(() => dragSel(60, 0, undefined, true)), 'a drag with Space held is saved');
  check((await parentTag('two')) === 'card' && /translate: 60px\b(?! \d)/.test(styleOf('two')), `with Space held, no box holds it (${styleOf('two')})`);
  await undo();
  await backToOriginal();

  // Into another box: held over it for a moment, like a spring-loaded folder.
  await select('after');
  const toCard = await b.evalInFrame<[number, number]>('/doc/', `(() => { const c = document.getElementById('card').getBoundingClientRect(), a = document.getElementById('after').getBoundingClientRect(); return [Math.round(c.left + c.width / 2 - (a.left + a.width / 2)), Math.round(c.top + c.height / 2 - (a.top + a.height / 2))]; })()`);
  check(await saved(() => dragSel(...toCard, undefined, false, 0, 8)), 'passing over a box quickly is saved');
  check((await parentTag('after')) === 'm' && /translate/.test(styleOf('after')), `passing over, it does not fall in (${await parentTag('after')})`);
  await undo();
  await backToOriginal();
  await select('after');
  let runs = 0;
  check(await saved(() => dragSel(...toCard, async () => { runs = await gaugeMs(); }, false, 100, 8)), 'a moment over a box is saved');
  check(runs === PULL.dwell, `a gauge runs round the box for as long as it must be held there (${runs}ms)`);
  await undo();
  await backToOriginal();
  await select('after');
  let shown = false, shownIn: [string, string] = ['', ''], shownLook = '';
  const lookIn = (htmlId: string) => b.evalInFrame<string>('/doc/', `(() => { const s = getComputedStyle(document.getElementById(${JSON.stringify(htmlId)})); return [s.color, s.fontSize, s.letterSpacing].join(); })()`);
  const cardLook = await lookIn('one');
  check(await saved(() => dragSel(...toCard, async () => { shown = await has('.pull-box.into') && await has('.pull-ghost'); shownIn = await shownAt('after'); shownLook = await lookIn('after'); }, false, PULL.dwell + 250)), 'holding it over a box is saved');
  check(shown && shownIn[0] === 'card', `held there, the page shows it in the box before it is let go (${shownIn})`);
  check(shownLook === cardLook, `looking like what is already inside (${shownLook}; inside: ${cardLook})`);
  check((await parentTag('after')) === 'card', `it goes into the box (${await parentTag('after')})`);
  check(!/translate|color|font/.test(styleOf('after')) && (await lookIn('after')) === cardLook, `in its flow, as it was shown (${styleOf('after')})`);
  await undo();
  check(await backToOriginal(), 'one undo takes it back out');

  // Shown in the box, then Esc: back where it was, and nothing saved.
  await select('after');
  await dragSel(...toCard, async () => { await b.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); }, false, PULL.dwell + 250);
  await sleep(400);
  check((await shownAt('after')).join() === 'm,dark' && read() === original && !(await has('.pull-ghost')), `called off, it is back where it was (${await shownAt('after')})`);

  // A grid fills in reading order: held over the right of its second row, it lands there, not at the end.
  await select('after');
  const toG4 = await b.evalInFrame<[number, number]>('/doc/', `(() => { const g = document.getElementById('g4').getBoundingClientRect(), a = document.getElementById('after').getBoundingClientRect(); return [Math.round(g.left + g.width / 4 - (a.left + a.width / 2)), Math.round(g.top + g.height / 2 - (a.top + a.height / 2))]; })()`);
  let inGrid: [string, string] = ['', ''];
  check(await saved(() => dragSel(...toG4, async () => { inGrid = await shownAt('after'); }, false, PULL.dwell + 250)), 'holding it over a grid is saved');
  check(inGrid.join() === 'grid,g4', `shown in the grid before the cell it is over (${inGrid})`);
  check(read().indexOf('id="g3"') < read().indexOf('id="after"') && read().indexOf('id="after"') < read().indexOf('id="g4"'), 'and lands there');
  await undo();
  check(await backToOriginal(), 'one undo takes it back out of the grid');

  // A list item means nothing outside its list: it only meets resistance there.
  await select('item');
  await dragSel(0, 150);
  await sleep(500);
  check((await parentTag('item')) === 'list' && read() === original, 'a list item stays in its list');

  // What cannot stand alone offers nothing.
  await select('item');
  check(!(await has('.element-bar .structure-menu')), 'a list item stays in its list');
  await select('m');
  await b.eval(`document.querySelector('.element-bar .structure-menu > button').click(); true`);
  await until(() => has('.structure-menu .add-pop'));
  const labels = await b.eval<string[]>(`[...document.querySelectorAll('.structure-menu .add-pop strong')].map((s) => s.textContent)`);
  check(await b.eval<boolean>(`(() => { const p = document.querySelector('.structure-menu .add-pop').getBoundingClientRect(), c = document.querySelector('.canvas').getBoundingClientRect(); return p.left >= c.left && p.right <= c.right && p.top >= c.top && p.bottom <= c.bottom; })()`), 'the menu stays inside the canvas');
  check(labels.join() === 'Ungroup main#m', `what is already at the page level can only be ungrouped (${labels.join()})`);

  r0 = await box();
  r = await box();
  check(near(r.left, r0.left), 'still selected');
  check(await backToOriginal(), 'the file ends as it began');
  writeFileSync(join(ROOT, '.e2e', 'nesting.png'), await b.screenshot());
} catch (e) {
  failures++;
  console.error(e);
} finally {
  b.close();
  await app.close();
  rmSync(tmp, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} failure(s)` : '\nall structure checks passed');
process.exit(failures ? 1 : 0);
