// E2E for edits on a page with its own breakpoints: the width bar shows them, an edit at the base leaves
// the page its own values for narrower screens, an edit at a breakpoint stays there and can be taken back,
// and sizes that scale with the screen keep scaling.
// Run: npm run build && npm run e2e:responsive
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ElementInfo } from '@omnihtml/shared';
import { createApp, DocStore } from '@omnihtml/server';
import { Browser, sleep } from './cdp.ts';

const ROOT = join(import.meta.dirname, '..', '..');
const tmp = mkdtempSync(join(tmpdir(), 'omni-responsive-'));
const file = join(tmp, 'widths.html');
const original = `<!doctype html>
<html lang="en">
<head><title>Widths</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; padding: 24px; font: 16px/1.5 sans-serif; }
  .title { font-size: clamp(2rem, 5vw, 4rem); margin: 0 0 12px; }
  .cols { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; }
  .card { padding: 24px; background: #eee; }
  .bar { padding: 8px; margin-top: 4px; background: #cde; }
  #named { color: #333; }
  @media (max-width: 820px) { .cols { grid-template-columns: repeat(2, 1fr); } }
  @media (max-width: 640px) { .cols { grid-template-columns: 1fr; } .card { padding: 12px; } .bar { padding: 2px; } }
</style>
</head>
<body>
<h1 id="title" class="title">A title that scales</h1>
<div id="cols" class="cols">
  <div id="a" class="card">a</div>
  <div id="b" class="card" style="padding: 30px">b</div>
  <div id="c" class="card">c</div>
</div>
<p id="plain">Plain text with nothing of its own for other screens.</p>
<p id="named">Styled by its id.</p>
<div id="chart"></div>
<script>document.getElementById('chart').innerHTML = '<div class="bar">Q1</div><div class="bar">Q2</div>';</script>
</body>
</html>
`;
writeFileSync(file, original);

const app = await createApp({
  port: 5394,
  store: new DocStore(join(tmp, 'state')),
  sdkFile: join(ROOT, 'sdk', 'dist', 'omni-sdk.js'),
  clientDir: join(ROOT, 'client', 'dist'),
});
await app.listen();
const b = await Browser.launch(9355);
await b.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

let failures = 0;
const check = (ok: boolean, msg: string) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) failures++; };
interface Omni { ready: boolean; selectedId: string | null; state: { dirty: boolean; cursor: number; canUndo: boolean } | null }
const omni = () => b.eval<Omni>('({ ...window.__omni, select: undefined, selectSelector: undefined })');
async function until(fn: () => Promise<boolean>, ms = 6000): Promise<boolean> {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(70)) if (await fn().catch(() => false)) return true;
  return false;
}
const read = () => readFileSync(file, 'utf8');
const textOf = (selector: string) => b.eval<string>(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? ''`);
const elements = () => b.eval<ElementInfo[]>(`fetch('/api/doc/' + window.__omni.docId).then((r) => r.json()).then((d) => d.elements)`);
const idOf = async (htmlId: string) => (await elements()).find((e) => e.attrs.id === htmlId)!.id;
const tagOf = (htmlId: string) => new RegExp(`<[a-z0-9]+ id="${htmlId}"[^>]*>`).exec(read())?.[0] ?? '';
const overrides = () => /<style data-omni-overrides>([\s\S]*?)<\/style>/.exec(read())?.[1] ?? '';
/** What the page itself computes for an element, at the width it is shown at. */
const cssAt = (selector: string, prop: string) => b.evalInFrame<string>('/doc/', `getComputedStyle(document.querySelector(${JSON.stringify(selector)})).getPropertyValue(${JSON.stringify(prop)})`);
const css = (htmlId: string, prop: string) => cssAt(`#${htmlId}`, prop);
const select = async (htmlId: string) => {
  const id = await idOf(htmlId);
  await b.eval(`window.__omni.select(${JSON.stringify(id)})`);
  await until(async () => (await omni()).selectedId === id && await b.eval<boolean>(`!!document.querySelector('.design .d-row')`));
  await sleep(250);
};
const showWidth = async (name: string, px: number) => {
  await b.eval(`[...document.querySelectorAll('.width-bar button')].find((x) => x.textContent === ${JSON.stringify(name)}).click(); true`);
  await until(async () => (await b.eval<string>(`document.querySelector('.width-field').value`)) === String(px));
  // The page lays itself out again, and the design panel hears where that falls.
  await sleep(450);
};
async function saved(fn: () => Promise<unknown>, ms = 6000): Promise<boolean> {
  const before = (await omni()).state?.cursor;
  await fn();
  return until(async () => { const s = (await omni()).state; return !!s && s.cursor !== before && !s.dirty; }, ms);
}
/** Type into a field with the keyboard and press Enter. */
async function typeInto(find: string, value: string): Promise<void> {
  await b.eval(`(() => { const input = ${find}; input.focus(); input.select(); return true; })()`);
  await b.send('Input.insertText', { text: value });
  await b.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await b.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
}
const typeNumber = (rowLabel: string, value: string) => typeInto(`[...document.querySelectorAll('.d-row')].find((r) => r.querySelector('.d-label')?.textContent === ${JSON.stringify(rowLabel)}).querySelector('.num')`, value);
const typeField = (title: string, value: string) => typeInto(`document.querySelector(${JSON.stringify(`.num-field[title="${title}"] input`)})`, value);
const click = (selector: string) => b.eval(`document.querySelector(${JSON.stringify(selector)}).click(); true`);
/** Drag a handle with the real mouse. */
async function drag(selector: string, dx: number, dy: number): Promise<void> {
  const [x, y] = await b.eval<[number, number]>(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
  await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await b.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
  await sleep(40);
  for (const f of [0.25, 0.5, 0.75, 1]) {
    await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x + dx * f, y: y + dy * f, button: 'left', buttons: 1 });
    await sleep(20);
  }
  await b.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x + dx, y: y + dy, button: 'left', clickCount: 1 });
}

try {
  await b.goto(`${app.uiOrigin}/studio/?open=${encodeURIComponent(file)}`);
  check(await until(async () => (await omni()).ready), 'opened');
  await b.eval(`(() => { const c = document.querySelector('.autosave input'); if (c && !c.checked) c.click(); return true; })()`);

  console.log("-- the page's breakpoints");
  check(await until(async () => (await b.eval<string[]>(`[...document.querySelectorAll('.page-breakpoints button')].map((x) => x.textContent)`)).join() === '≤820,≤640'), 'the width bar shows the breakpoints the page sets');
  await b.eval(`document.querySelector('.page-breakpoints button').click(); true`);
  check(await until(async () => (await b.eval<string>(`document.querySelector('.width-field').value`)) === '820'), 'a breakpoint button shows the page that wide');
  check(await until(async () => (await textOf('.width-note')).includes('820px and narrower')), `and the note says which screens an edit reaches (${await textOf('.width-note')})`);

  console.log('-- filling the space here, an edit changes what is shown');
  await b.eval(`[...document.querySelectorAll('.width-bar button')].find((x) => x.textContent === 'Fit').click(); true`);
  await sleep(450);
  const fit = Number(await b.eval<string>(`document.querySelector('.width-field').value`));
  check(fit > 640 && fit <= 820, `the editor's space falls under the page's 820px breakpoint (${fit}px)`);
  check(!(await textOf('.width-note')), 'with no note: this is no chosen screen');
  await select('a');
  check(await saved(() => typeNumber('Padding', '20')), 'padding saved');
  check((await css('a', 'padding-top')) === '20px', 'it shows here');
  check(overrides().includes('@media (width > 640px) { .omni-1 { padding: 20px } }'), `it reaches every width but the phones the page has its own padding for (${overrides().trim()})`);
  await b.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true })); true`);
  check(await until(async () => read() === original), 'undone');

  console.log('-- an edit at the base leaves the page its own phone values');
  await showWidth('Desktop', 1440);
  await select('a');
  check(await until(async () => (await textOf('.width-scope')).includes('every width, except where the page sets its own for other screens: padding')), `the panel says what the page keeps for other screens (${await textOf('.width-scope')})`);
  check(await saved(() => typeNumber('Padding', '40')), 'padding saved');
  check(/class="card omni-1"/.test(tagOf('a')) && !/style=/.test(tagOf('a')), `the element gets a class of its own, and no inline style (${tagOf('a')})`);
  check(overrides().includes('@media (width > 640px) { .omni-1 { padding: 40px } }'), `a rule for the screens the page has no value of its own for (${overrides().trim()})`);
  check((await css('a', 'padding-top')) === '40px', 'it shows here');
  await showWidth('Phone', 390);
  check((await css('a', 'padding-top')) === '12px', "on a phone the page's own padding stays");

  console.log('-- an edit at a breakpoint stays there');
  await select('a');
  check(await until(async () => (await textOf('.width-scope')).includes('640px and narrower')), `the panel says where changes go (${await textOf('.width-scope')})`);
  check(await saved(() => typeNumber('Padding', '6')), 'phone padding saved');
  check(overrides().includes('@media (max-width: 640px) { .omni-1 { padding: 6px } }'), `a rule for phones (${overrides().trim()})`);
  check((await css('a', 'padding-top')) === '6px', 'it shows on the phone');
  await showWidth('Desktop', 1440);
  check((await css('a', 'padding-top')) === '40px', 'the desktop keeps its own');
  await showWidth('Phone', 390);
  await select('a');
  check(await until(async () => (await textOf('.width-own')).includes('padding')), `the panel lists what this width has of its own (${await textOf('.width-own')})`);
  check(await saved(() => click('.width-own button')), 'reset saved');
  check(!overrides().includes('max-width: 640px'), 'the rule for phones is gone');
  check((await css('a', 'padding-top')) === '12px', "the phone follows the page's own value again");

  console.log('-- a value in the style attribute stays at the base');
  await select('b');
  check(await saved(() => typeNumber('Padding', '10')), 'phone padding saved');
  check(/class="card omni-2"/.test(tagOf('b')) && !/padding/.test(tagOf('b')), `the inline value leaves the attribute (${tagOf('b')})`);
  check(overrides().includes('@media (width > 640px) { .omni-2 { padding: 30px } }') && overrides().includes('@media (max-width: 640px) { .omni-2 { padding: 10px } }'), `and becomes the base rule (${overrides().trim()})`);
  check((await css('b', 'padding-top')) === '10px', 'the phone has the new value');
  await showWidth('Desktop', 1440);
  check((await css('b', 'padding-top')) === '30px', 'the desktop keeps the old one');

  console.log('-- resizing at a breakpoint');
  await showWidth('Phone', 390);
  await select('c');
  await until(() => b.eval<boolean>(`!!document.querySelector('.xf-s')`));
  const h0 = parseFloat(await css('c', 'height'));
  check(await saved(() => drag('.xf-s', 0, 40)), 'resized on the phone');
  check(/class="card omni-3"/.test(tagOf('c')) && !/style=/.test(tagOf('c')), `the size goes to a rule, not the attribute (${tagOf('c')})`);
  check(Math.abs(parseFloat(await css('c', 'height')) - (h0 + 40)) <= 2, `taller on the phone (${h0} → ${await css('c', 'height')})`);
  await showWidth('Desktop', 1440);
  check((await css('c', 'min-height')) === '0px' || (await css('c', 'min-height')) === 'auto', `the desktop is as it was (${await css('c', 'min-height')})`);

  console.log('-- sizes that scale with the screen');
  await select('title');
  check((await css('title', 'font-size')) === '64px', 'the title is at its largest here');
  check(await saved(() => typeNumber('Size', '80')), 'size saved');
  check(/style="font-size: clamp\(2\.5rem, 6\.25vw, 5rem\)"/.test(tagOf('title')), `the formula is scaled, not replaced by one size (${tagOf('title')})`);
  check((await css('title', 'font-size')) === '80px', 'it comes to the size asked for');
  await showWidth('Phone', 390);
  check((await css('title', 'font-size')) === '40px', 'and a phone gets the same share bigger (32 → 40)');
  await showWidth('Desktop', 1440);
  await select('title');
  check(await until(async () => (await b.eval<string>(`document.querySelector('.fluid > button')?.getAttribute('aria-pressed') ?? ''`)) === 'true'), 'the panel knows it scales with the screen');
  check(await until(async () => (await b.eval<string>(`document.querySelector('.num-field[title="Size on a screen 390px wide"] input')?.value ?? ''`)) === '40'), 'and shows its size on a phone');
  check(await saved(() => typeField('Size on a screen 390px wide', '30')), 'phone size typed');
  check(/font-size: clamp\(1\.875rem, /.test(tagOf('title')), `written the way Utopia writes it (${tagOf('title')})`);
  check((await css('title', 'font-size')) === '80px', 'the desktop size stays');
  await showWidth('Phone', 390);
  check(Math.abs(parseFloat(await css('title', 'font-size')) - 30) < 0.6, `a phone gets 30 (${await css('title', 'font-size')})`);
  await showWidth('Desktop', 1440);
  await select('title');
  check(await saved(() => click('.fluid > button')), 'fluid turned off');
  check(/style="font-size: 80px"/.test(tagOf('title')), `one size again (${tagOf('title')})`);
  await select('plain');
  check(await saved(() => click('.fluid > button')), 'fluid turned on for plain text');
  check(/font-size: clamp\(/.test(tagOf('plain')) && Math.abs(parseFloat(await css('plain', 'font-size')) - 16) < 0.6, `it keeps its size here (${tagOf('plain')}, ${await css('plain', 'font-size')})`);
  await showWidth('Phone', 390);
  check(Math.abs(parseFloat(await css('plain', 'font-size')) - 11) < 0.6, `and a phone gets 70% of it (${await css('plain', 'font-size')})`);

  console.log('-- an element the page styles by id');
  await select('named');
  check(await until(async () => (await textOf('.width-scope')).includes('by its id')), `the panel says its changes reach every width (${await textOf('.width-scope')})`);
  check(await saved(() => typeNumber('Size', '20')), 'size saved');
  check(/<p id="named" style="font-size: 20px">/.test(read()), 'in its style attribute, as before');

  console.log('-- several elements at once');
  await showWidth('Phone', 390);
  await select('c');
  const cAt = await b.eval<[number, number]>(`(() => { const r = document.querySelector('.box.selected').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
  await select('a');
  await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cAt[0], y: cAt[1], modifiers: 8 });
  await b.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: cAt[0], y: cAt[1], button: 'left', buttons: 1, clickCount: 1, modifiers: 8 });
  await b.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: cAt[0], y: cAt[1], button: 'left', clickCount: 1, modifiers: 8 });
  check(await until(async () => (await b.eval<string[]>('window.__omni.multi')).length === 1), 'a second element joins the selection');
  await sleep(300);
  check(await saved(() => typeNumber('Padding', '4')), 'padding saved for both');
  check(/@media \(max-width: 640px\) \{ \.omni-1 \{[^}]*padding: 4px/.test(overrides()) && /@media \(max-width: 640px\) \{ \.omni-3 \{[^}]*padding: 4px/.test(overrides()), `each one gets a rule for phones (${overrides().trim()})`);
  check((await css('a', 'padding-top')) === '4px' && (await css('c', 'padding-top')) === '4px', 'both show it on the phone');
  await showWidth('Desktop', 1440);
  check((await css('a', 'padding-top')) === '40px' && (await css('c', 'padding-top')) === '24px', 'and the desktop keeps what each had');
  await b.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true`);

  console.log('-- what a script draws');
  const bar = '#chart > div:nth-of-type(2)';
  const pickBar = async () => {
    await b.eval(`window.__omni.selectSelector(${JSON.stringify(bar)}); true`);
    await until(async () => (await b.eval<{ text: string } | null>('window.__omni.live'))?.text === 'Q2' && await b.eval<boolean>(`!!document.querySelector('.design .d-row')`));
    await sleep(300);
  };
  await showWidth('Phone', 390);
  await pickBar();
  check(await until(async () => (await textOf('.width-scope')).includes('640px and narrower')), `the panel says where its changes go (${await textOf('.width-scope')})`);
  check(await saved(() => typeNumber('Padding', '14')), 'phone padding saved');
  check(overrides().includes(`@media (max-width: 640px) { ${bar} { padding: 14px } }`), `a rule for phones, by where it sits (${overrides().trim()})`);
  check((await cssAt(bar, 'padding-top')) === '14px', 'it shows on the phone');
  await showWidth('Desktop', 1440);
  check((await cssAt(bar, 'padding-top')) === '8px', 'the desktop keeps its own');
  await pickBar();
  check(await saved(() => typeNumber('Padding', '20')), 'desktop padding saved');
  check(overrides().includes(`@media (width > 640px) { ${bar} { padding: 20px } }`), `at the base, it leaves the phones theirs (${overrides().trim()})`);
  check((await cssAt(bar, 'padding-top')) === '20px', 'it shows on the desktop');
  await showWidth('Phone', 390);
  check((await cssAt(bar, 'padding-top')) === '14px', 'the phone keeps its own');

  console.log('-- undo');
  for (let i = 0; i < 30 && (await omni()).state?.canUndo; i++) {
    await b.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true })); true`);
    await until(async () => !(await omni()).state?.dirty, 3000);
    await sleep(60);
  }
  check(await until(async () => read() === original), 'undo restores the file byte for byte');
  check(b.errors.length === 0, `no page errors${b.errors.length ? `: ${b.errors[0]}` : ''}`);
  writeFileSync(join(ROOT, '.e2e', 'responsive.png'), await b.screenshot());
} catch (e) {
  failures++;
  console.error(e);
} finally {
  b.close();
  await app.close();
  rmSync(tmp, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} failure(s)` : '\nall breakpoint checks passed');
process.exit(failures ? 1 : 0);
