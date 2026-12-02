// E2E for samples and effects: a table of a chosen size, charts that draw themselves from data
// you can edit, and motion and hover effects with their numbers, all with undo.
// Run: npm run build && npm run e2e:samples
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ElementInfo } from '@omnihtml/shared';
import { createApp, DocStore } from '@omnihtml/server';
import { Browser, sleep } from './cdp.ts';

const ROOT = join(import.meta.dirname, '..', '..');
const OUT = join(ROOT, '.e2e');
mkdirSync(OUT, { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), 'omni-samples-'));
const file = join(tmp, 'plan.html');
const original = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Plan</title>
<style>
  body { font: 16px/1.5 system-ui, sans-serif; margin: 40px; max-width: 760px; color: #1B1B1B; }
  h1 { color: #2563EB; }
  .card { padding: 16px; border-radius: 12px; background: #F2F1EB; }
</style>
</head>
<body>
<h1>Launch plan</h1>
<p>What we will ship this quarter, and how far along each part is.</p>
<div class="card">Owner: the web team</div>
</body>
</html>
`;
writeFileSync(file, original);

const app = await createApp({
  port: 5379,
  store: new DocStore(join(tmp, 'state')),
  sdkFile: join(ROOT, 'sdk', 'dist', 'omni-sdk.js'),
  clientDir: join(ROOT, 'client', 'dist'),
});
await app.listen();
const b = await Browser.launch(9351);
await b.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

let failures = 0;
const check = (ok: boolean, msg: string) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) failures++; };
interface Omni { ready: boolean; selectedId: string | null; state: { dirty: boolean; cursor: number } | null }
const omni = () => b.eval<Omni>('({ ...window.__omni, select: undefined, selectSelector: undefined })');
async function until(fn: () => Promise<boolean>, ms = 8000): Promise<boolean> {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(80)) if (await fn().catch(() => false)) return true;
  return false;
}
const read = () => readFileSync(file, 'utf8');
const elements = () => b.eval<ElementInfo[]>(`fetch('/api/doc/' + window.__omni.docId).then((r) => r.json()).then((d) => d.elements)`);
const byTag = async (tag: string, nth = 0) => (await elements()).filter((e) => e.tag === tag)[nth]!;
const select = async (id: string) => { await b.eval(`window.__omni.select(${JSON.stringify(id)})`); await until(async () => b.eval<boolean>(`!!document.querySelector('.box.selected')`)); };
const selectedTag = async () => { const id = (await omni()).selectedId; return (await elements()).find((e) => e.id === id)?.tag; };
/** Run an action and wait until it is in the history, written to the file and drawn again. */
async function step(fn: () => Promise<unknown>): Promise<boolean> {
  const before = (await omni()).state?.cursor;
  await fn();
  return until(async () => { const o = await omni(); return !!o.state && o.state.cursor !== before && !o.state.dirty && o.ready; }, 12000);
}
const click = (selector: string, text?: string) => b.eval(`(() => {
  const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((x) => ${text ? `x.textContent.includes(${JSON.stringify(text)})` : 'true'});
  if (!el) throw new Error('no ' + ${JSON.stringify(selector)});
  el.click(); return true;
})()`);
/** Type into a field the way React hears it (and optionally press Enter). */
const fill = (selector: string, value: string, enter = false) => b.eval(`(() => {
  const input = document.querySelector(${JSON.stringify(selector)});
  input.focus();
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)});
  input.dispatchEvent(new Event('input', { bubbles: true }));
  ${enter ? `input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));` : ''}
  return true;
})()`);
const choose = (label: string, value: string) => b.eval(`(() => {
  const select = document.querySelector('select[aria-label=${JSON.stringify(label)}]');
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, ${JSON.stringify(value)});
  select.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
})()`);
/** Type a number into the effect option of this label, and press Enter. */
const fillRow = (label: string, value: string) => b.eval(`(() => {
  const row = [...document.querySelectorAll('.fx-options .d-row')].find((r) => r.querySelector('.d-label')?.textContent === ${JSON.stringify(label)});
  const input = row.querySelector('input.num');
  input.focus();
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)});
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  return true;
})()`);
const inPage = <T>(expression: string, first: [string, object][] = []) => b.evalInFrame<T>('/doc/', expression, first);
const key = (k: string, code: string, vk: number, modifiers = 0) => b.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers });
// Shortcuts belong to the editor only when no field has the focus.
const undo = async () => { await b.eval('document.activeElement?.blur(); true'); await key('z', 'KeyZ', 90, process.platform === 'darwin' ? 4 : 2); };
/** Open + Add → a sample, and wait for its dialog. */
async function openSample(name: string): Promise<boolean> {
  await click('.add-menu.in-top > button');
  await click('.add-pop button', name);
  return until(async () => b.eval<boolean>(`!!document.querySelector('.sample-dialog')`));
}

try {
  await b.goto(`${app.uiOrigin}/studio/?open=${encodeURIComponent(file)}`);
  check(await until(async () => (await omni()).ready), 'opened');
  await b.eval(`(() => { const c = document.querySelector('.autosave input'); if (c && !c.checked) c.click(); return true; })()`);
  const para = await byTag('p');

  console.log('\n-- the menu');
  await select(para.id);
  await click('.add-menu.in-top > button');
  const menu = await b.eval<string>(`document.querySelector('.add-pop').textContent`);
  check(['Charts', 'Bar chart…', 'Line chart…', 'Ranking bars…', 'Donut chart…', 'Progress bars…', 'Blocks', 'Table…', 'Number cards…', 'Feature cards…', 'Timeline…', 'Questions and answers…', 'Callout…'].every((t) => menu.includes(t)), 'the + menu lists charts and blocks under their own headings');
  await click('.add-menu.in-top > button');

  console.log('\n-- a table of a chosen size');
  check(await openSample('Table…'), 'Table… asks for the size first');
  await key('Escape', 'Escape', 27);
  check(await until(async () => b.eval<boolean>(`!document.querySelector('.sample-dialog')`)), 'Esc closes it');
  check(read() === original && (await omni()).selectedId === para.id, 'nothing added, the paragraph still selected');
  await openSample('Table…');
  await b.eval(`(() => { const [rows, cols] = document.querySelectorAll('.sample-dialog input[type=number]'); for (const [input, v] of [[rows, '4'], [cols, '2']]) { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, v); input.dispatchEvent(new Event('input', { bubbles: true })); } return true; })()`);
  check(await step(() => click('.sample-dialog footer .primary')), 'table added');
  const src1 = read();
  const table = /<table[\s\S]*?<\/table>/.exec(src1)?.[0] ?? '';
  check(/<\/p>\n<table style="[^"]+">/.test(src1), 'it goes right after the paragraph, on a line of its own');
  check((table.match(/<tr>/g) ?? []).length === 5 && (table.match(/<th /g) ?? []).length === 2 && (table.match(/<td /g) ?? []).length === 8, 'a header row and 4 rows of 2 cells');
  check(await until(async () => (await selectedTag()) === 'table'), 'the new table is selected');

  console.log('\n-- a bar chart in the page\'s color, drawn from its data');
  await select(para.id);
  await until(async () => b.eval<boolean>(`!!window.__omni.styles`));
  await openSample('Bar chart…');
  check(await b.eval<string>(`document.querySelector('.sample-dialog code').textContent`) === '#2563EB', 'the color starts as the page\'s accent (its heading blue)');
  await fill('.sample-dialog input[type=number]', '5');
  await fill('.sample-dialog input.attr-input:not([type])', 'Sales by region');
  check(await step(() => click('.sample-dialog footer .primary')), 'bar chart added');
  const src2 = read();
  check(/<\/p>\n<figure class="omni-chart" style="margin: 24px 0">\n  <figcaption[^>]*>Sales by region<\/figcaption>\n  <div class="omni-chart-plot"><\/div>\n  <script type="application\/json">/.test(src2), 'written as a figure: title, plot, data block');
  check(/"colors": \[\n\s+"#2563EB"/.test(src2) && (src2.match(/"label": "Item \d"/g) ?? []).length === 5, 'its data has 5 items and the accent color first');
  const bars = () => inPage<number>(`document.querySelector('.omni-chart-plot svg') ? document.querySelectorAll('.omni-chart-plot')[0].querySelectorAll('rect').length : -1`);
  check(await until(async () => (await bars()) === 5), 'the script ran and drew 5 bars');
  check(await until(async () => (await selectedTag()) === 'figure'), 'the chart is selected after the page re-renders');

  console.log('\n-- changing its numbers');
  check(await until(async () => b.eval<boolean>(`[...document.querySelectorAll('.d-section button')].some((x) => x.textContent.startsWith('Edit data'))`)), 'the Design panel offers Edit data');
  await click('.d-section button', 'Edit data');
  check(await until(async () => b.eval<boolean>(`document.querySelectorAll('.data-editor .data-table tbody tr').length === 5`)), 'the data opens as a table of 5 rows');
  await fill('.data-editor .data-table input[type=number]', '50');
  check(await step(() => click('.data-editor footer .primary')), 'data saved');
  check(/"label": "Item 1",\n\s+"value": 50\n/.test(read()), 'the new number is in the file, still a number');
  check(await until(async () => inPage<boolean>(`[...document.querySelectorAll('.omni-chart-plot text')].some((t) => t.textContent === '50')`)), 'the chart redrew with it');
  const heights = await inPage<number[]>(`[...document.querySelectorAll('.omni-chart-plot')[0].querySelectorAll('rect')].map((r) => r.getBBox().height)`);
  check(heights[0]! === Math.max(...heights), 'and the first bar is now the tallest');

  console.log('\n-- the other charts');
  await select(para.id);
  await openSample('Donut chart…');
  check(await step(() => click('.sample-dialog footer .primary')), 'donut added');
  check(await until(async () => inPage<boolean>(`[...document.querySelectorAll('.omni-chart-plot')].some((p) => p.querySelectorAll('circle').length === 3)`)), 'drawn with 3 slices');
  await select(para.id);
  await openSample('Line chart…');
  await fill('.sample-dialog input[type=number]', '8');
  check(await step(() => click('.sample-dialog footer .primary')), 'line chart added');
  check(await until(async () => inPage<boolean>(`[...document.querySelectorAll('.omni-chart-plot polyline')].some((l) => l.getAttribute('points').split(' ').length === 8)`)), 'drawn through 8 points');
  await select(para.id);
  await openSample('Progress bars…');
  check(await step(() => click('.sample-dialog footer .primary')), 'progress bars added');
  check(await until(async () => inPage<boolean>(`[...document.querySelectorAll('.omni-chart-plot text')].some((t) => t.textContent === '72%')`)), 'drawn with their percentages');
  await select(para.id);
  await openSample('Ranking bars…');
  check(await step(() => click('.sample-dialog footer .primary')), 'ranking bars added');
  check(await until(async () => inPage<boolean>(`(() => { const r = [...document.querySelectorAll('.omni-chart-plot')[0].querySelectorAll('rect')].map((x) => x.getBBox().width); return r.length === 5 && r.every((w, i) => !i || w < r[i - 1]); })()`)), 'drawn as 5 bars, longest first');

  console.log('\n-- two series side by side');
  await select(para.id);
  await openSample('Bar chart…');
  await b.eval(`(() => { const [n, series] = document.querySelectorAll('.sample-dialog input[type=number]'); for (const [input, v] of [[n, '3'], [series, '2']]) { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, v); input.dispatchEvent(new Event('input', { bubbles: true })); } return true; })()`);
  check(await step(() => click('.sample-dialog footer .primary')), 'compared bars added');
  check(/"label": "Item 1",\n\s+"This year": 12,\n\s+"Last year": 10\n/.test(read()), 'each item has a number per series');
  check(await until(async () => inPage<boolean>(`(() => { const p = document.querySelectorAll('.omni-chart-plot')[0]; const t = [...p.querySelectorAll('text')].map((x) => x.textContent); return p.querySelectorAll('rect').length === 3 * 2 + 2 && t.includes('This year') && t.includes('Last year'); })()`)), 'drawn as pairs of bars with a legend');

  console.log('\n-- blocks');
  await select(para.id);
  await openSample('Number cards…');
  check(await step(() => click('.sample-dialog footer .primary')), 'number cards added');
  check(/<\/p>\n<div style="display: grid; grid-template-columns: repeat\(auto-fit, minmax\(160px, 1fr\)\)/.test(read()), 'a grid of cards after the paragraph');
  check(await until(async () => inPage<boolean>(`[...document.querySelectorAll('div')].filter((d) => /^\\$1\\.2M$|^8,420$|^3\\.4%$/.test(d.textContent)).length === 3`)), 'showing 3 key numbers');
  const revenue = (await elements()).find((e) => e.text === '$1.2M')!;
  await select(revenue.id);
  await b.eval('document.activeElement?.blur(); true');
  await key('Enter', 'Enter', 13);
  check(await until(async () => !!(await b.eval<string | null>('window.__omni.editingId'))), 'a number opens for typing with Enter');
  check(await step(async () => {
    await key('a', 'KeyA', 65, process.platform === 'darwin' ? 4 : 2);
    await b.send('Input.insertText', { text: '$2.5M' });
    await key('Enter', 'Enter', 13);
  }), 'number typed in place');
  check(/color: #2563EB">\$2\.5M<\/div>/.test(read()), 'the new number is in the file, in the accent color');

  await select(para.id);
  await openSample('Feature cards…');
  await fill('.sample-dialog input[type=number]', '2');
  check(await step(() => click('.sample-dialog footer .primary')), 'feature cards added');
  check((read().match(/<h3 style="margin: 14px 0 6px; font-size: 18px">/g) ?? []).length === 2, 'two cards, each with a title');
  await select(para.id);
  await openSample('Timeline…');
  check(await step(() => click('.sample-dialog footer .primary')), 'timeline added');
  check(await until(async () => inPage<number>(`document.querySelector('ol').children.length`).then((n) => n === 4)), 'four steps on the page');
  await select(para.id);
  await openSample('Questions and answers…');
  check(!(await b.eval<boolean>(`!!document.querySelector('.sample-dialog input[type=color]')`)), 'no color to choose for questions');
  check(await step(() => click('.sample-dialog footer .primary')), 'questions added');
  check(await until(async () => inPage<boolean>(`(() => { const d = document.querySelectorAll('details'); return d.length === 3 && d[0].open && !d[1].open; })()`)), 'three questions, the first one open');
  await select(para.id);
  await openSample('Callout…');
  await choose('Kind', 'warning');
  check(await step(() => click('.sample-dialog footer .primary')), 'callout added');
  check(/<\/p>\n<div style="[^"]*border-left: 4px solid #D97706[^"]*"><strong style="color: #D97706">Warning:<\/strong>/.test(read()), 'a warning callout right after the paragraph');
  check(b.errors.length === 0, `no page errors${b.errors.length ? `: ${b.errors.join(' | ')}` : ''}`);

  console.log('\n-- effects');
  const card = await byTag('div', (await elements()).filter((e) => e.tag === 'div').findIndex((e) => e.attrs.class === 'card'));
  await select(card.id);
  check(await until(async () => b.eval<boolean>(`!!document.querySelector('.fx-tiles .fx-tile.fx-float')`)), 'the Design panel has Effects for the card');
  check(await step(() => click('.fx-tile.fx-float')), 'Float turned on');
  check(/<div class="card omni-fx-float" style="--omni-fx-float: 8">/.test(read()), 'the card has the effect and its number');
  check(/<style data-omni-effects>\n[^<]*omni-fx-float[^<]*<\/style>\n<\/head>/.test(read()), 'its CSS is in one sheet at the end of the head');
  const animation = () => inPage<string>(`getComputedStyle(document.querySelector('.card')).animationName`);
  check(await until(async () => (await animation()) === 'omni-fx-float'), 'the card floats right away, without a reload');
  const amount = '.fx-options .slider input.num';
  check(await until(async () => b.eval<boolean>(`!!document.querySelector(${JSON.stringify(amount)})`)), 'with a number for its height');
  check(await step(() => fill(amount, '20', true)), 'height changed');
  check(/--omni-fx-float: 20"/.test(read()), 'the new number is written');
  check(await step(() => click('.fx-tile.fx-pulse')), 'switched to Pulse');
  check(/<div class="card omni-fx-pulse" style="--omni-fx-pulse: 4">/.test(read()) && !/omni-fx-float/.test(read()), 'one motion at a time: Float made way for Pulse, CSS too');

  check(await until(async () => (await animation()) === 'omni-fx-pulse'), 'the card pulses');

  // What plays can be played again, held still and slowed, from the bar under the page.
  const pulse = () => inPage<{ state: string; rate: number; time: number }>(`(() => { const a = document.querySelector('.card').getAnimations()[0]; return { state: a.playState, rate: a.playbackRate, time: Number(a.currentTime) }; })()`);
  check(await until(async () => (await b.eval<string>(`document.querySelector('.anim-bar .anim-count')?.textContent ?? ''`)) === 'Motion 1'), 'the bar under the page counts what plays');
  check(await until(async () => (await b.eval<string>(`[...document.querySelectorAll('.d-section')].find((s) => s.querySelector('h3').textContent === 'Animation')?.textContent ?? ''`)).includes('Pulsepreset1.6s · repeats')), 'the Design panel says what plays on the card');
  await click('.anim-bar button[aria-label="Pause"]');
  check(await until(async () => (await pulse()).state === 'paused'), 'held still');
  await b.eval(`(() => { const s = document.querySelector('.anim-bar select'); s.value = '0.25'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  await click('.anim-bar button[aria-label="Play"]');
  check(await until(async () => { const p = await pulse(); return p.state === 'running' && p.rate === 0.25; }), 'let go, and slower');
  await sleep(400);
  const before = (await pulse()).time;
  await b.eval(`[...document.querySelectorAll('.d-section')].find((s) => s.querySelector('h3').textContent === 'Animation').querySelector('button.wide').click(); true`);
  check(await until(async () => (await pulse()).time < before), 'and played again from the start from the Design panel');
  await b.eval(`(() => { const s = document.querySelector('.anim-bar select'); s.value = '1'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);

  // A tile plays its motion under the pointer, before it is picked.
  const tile = await b.eval<{ x: number; y: number }>(`(() => { const r = document.querySelector('.fx-tile.fx-shake').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: tile.x, y: tile.y });
  check(await until(async () => (await b.eval<string>(`getComputedStyle(document.querySelector('.fx-tile.fx-shake .fx-mini i')).animationName`)) === 'fxp-shake'), 'a tile shows its motion under the pointer');
  await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 });

  console.log('\n-- motion options');
  /** The card's motion; one that appears plays once, so when it is over it is started again. */
  const cardMotion = `(() => {
    const card = document.querySelector('.card');
    if (!card.getAnimations().length) { card.style.setProperty('animation-name', 'none', 'important'); void card.offsetWidth; card.style.removeProperty('animation-name'); }
    return card.getAnimations()[0];
  })()`;
  /** A computed style of the card with its motion held at the start, as it is before it plays. */
  const atStart = (prop: string) => inPage<string>(`(() => {
    const card = document.querySelector('.card'), a = ${cardMotion};
    if (!a) return '';
    a.pause(); a.currentTime = 0;
    const v = getComputedStyle(card)[${JSON.stringify(prop)}];
    a.play();
    return v;
  })()`);
  check(await step(() => click('.fx-tile.fx-slide')), 'Slide picked');
  check(/<div class="card omni-fx-slide" style="--omni-fx-slide: 40">/.test(read()), 'in place of Pulse, with its distance');
  check(await step(() => click('.fx-options button[aria-label="From the left"]')), 'from the left');
  check(/<div class="card omni-fx-slide omni-fx-from-left" style="--omni-fx-slide: 40">/.test(read()), 'the side is a class');
  check(await until(async () => (await atStart('translate')).startsWith('-40px')), 'it starts 40px to the left');
  check(await step(() => fillRow('Delay', '0.5')), 'a delay');
  check(await step(() => fillRow('Duration', '1.5')), 'a longer time');
  check(await step(() => choose('Repeat', '2')), 'twice');
  check(await step(() => choose('Easing', 'bouncy')), 'with a bounce');
  await b.eval(`document.querySelector('.fx-tiles')?.scrollIntoView({ block: 'start' }); true`);
  writeFileSync(join(OUT, 'samples-effects.png'), await b.screenshot());
  check(read().includes('style="--omni-fx-slide: 40; --omni-fx-delay: 0.5; --omni-fx-time: 1.5; --omni-fx-repeat: 2; --omni-fx-ease: cubic-bezier(0.34, 1.56, 0.64, 1)"'), 'the timing is written as custom properties');
  const timing = await inPage<{ delay: number; duration: number; iterations: number }>(`(() => { const t = ${cardMotion}.effect.getComputedTiming(); return { delay: t.delay, duration: Number(t.duration), iterations: t.iterations }; })()`);
  check(timing.delay === 500 && timing.duration === 1500 && timing.iterations === 2, `and the page plays it so (${JSON.stringify(timing)})`);
  check(await step(() => click('.fx-options button', 'In view')), 'played as it is scrolled to');
  check(/class="card omni-fx-slide omni-fx-from-left omni-fx-on-view"/.test(read()), 'a class says so');
  check(await until(async () => (await inPage<string>(`getComputedStyle(document.querySelector('.card')).animationTimeline`)) === 'view()'), 'and the page ties it to the scroll');
  check(!(await b.eval<boolean>(`[...document.querySelectorAll('.fx-options .d-label')].some((l) => l.textContent === 'Delay')`)), 'with no time to set then');
  check(await step(() => click('.fx-options button', 'Page opens')), 'back to playing as the page opens');
  check(await step(() => click('.fx-tile.fx-wipe')), 'Wipe picked');
  check(/<div class="card omni-fx-wipe omni-fx-from-left" style="--omni-fx-delay: 0.5">/.test(read()), 'its side and delay kept, the rest its own');
  check(await until(async () => /^inset\(0(px|%)? 100% 0(px|%)? 0(px|%)?\)$/.test(await atStart('clipPath'))), `uncovered from the left (${await atStart('clipPath')})`);
  check(await step(() => click('.fx-tile.fx-zoom')), 'Zoom picked');
  check(await until(async () => (await atStart('scale')) === '0.8'), 'it starts at 80%');
  check(await step(() => click('.fx-tile.fx-blur')), 'Focus picked');
  check(await until(async () => (await atStart('filter')) === 'blur(10px)'), 'it starts blurred');
  check(await step(() => fillRow('Delay', '0')), 'no delay');
  check(await step(() => click('.fx-tile.fx-pulse')), 'back to Pulse');
  check(/<div class="card omni-fx-pulse" style="--omni-fx-pulse: 4">/.test(read()), 'with nothing left of the others');

  console.log('\n-- children one after another');
  const ol = await byTag('ol');
  await select(ol.id);
  check(await step(() => click('.fx-tile.fx-fade')), 'Fade on the timeline');
  check(await step(() => choose('Repeat', 'forever')), 'played over and over, to be watched');
  check(await step(() => click('.fx-check input')), 'its steps one after another');
  check(/<ol [^>]*class="(?:[^"]* )?omni-fx-fade omni-fx-stagger"/.test(read()), 'a class on the list, none on its steps');
  const steps = () => inPage<{ delay: number; duration: number }[]>(`[...document.querySelector('ol').children].map((li) => { const t = li.getAnimations()[0]?.effect.getComputedTiming(); return { delay: t?.delay ?? -1, duration: Number(t?.duration ?? -1) }; })`);
  check(await until(async () => (await steps()).map((t) => Math.round(t.delay)).join() === '0,150,300,450'), `each a little after the one before (${(await steps()).map((t) => t.delay).join()})`);
  check(await inPage<boolean>(`document.querySelector('ol').getAnimations().length === 0`), 'the list itself stays still');
  check(await step(() => fillRow('Duration', '2')), 'the steps take 2s');
  check(await until(async () => (await steps()).every((t) => t.duration === 2000)), 'every step takes its time from the list');
  const second = (await elements()).filter((e) => e.tag === 'li' && e.parent === ol.id)[1]!;
  await select(second.id);
  check(await until(async () => (await b.eval<string>(`[...document.querySelectorAll('.anim-row')].map((r) => r.textContent).join()`)).includes('Fadepreset2s · repeats · after 0.15s · set on its parent')), 'a step shows the list\'s preset, as set on its parent');
  check(await step(() => click('.fx-tile.fx-pulse')), 'one step pulses on its own');
  check(await until(async () => inPage<boolean>(`(() => { const a = document.querySelector('ol').children[1].getAnimations()[0]; return a?.animationName === 'omni-fx-pulse' && a.effect.getComputedTiming().duration === 1600; })()`)), "at its own pace, not the list's");
  check(await step(() => click('.fx-tile[aria-pressed="true"]')), 'and stops again');
  await select(ol.id);
  check(await step(() => click('.fx-tile[aria-pressed="true"]')), "the list's motion off");
  // (The card still pulses: the shared part of the sheet stays.)
  const trace = /class="[^"]*\bomni-fx-(stagger|fade)\b|nth-child|@keyframes omni-fx-fade/;
  check(!trace.test(read()), `with every trace of it${/.{0,80}/.exec(read().slice(read().search(trace)))?.[0] ?? ''}`);
  await select(card.id);

  const still = await inPage<[boolean, string]>(
    `[matchMedia('(prefers-reduced-motion: reduce)').matches, getComputedStyle(document.querySelector('.card')).animationName]`,
    [['Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }]],
  );
  check(still[0] && still[1] === 'none', `nothing moves for people who ask for less motion (${still.join(', ')})`);

  check(await step(() => choose('On hover', 'lift')), 'Lift added');
  check(/<div class="card omni-fx-pulse omni-fx-lift" style="--omni-fx-pulse: 4; --omni-fx-lift: 6">/.test(read()), 'a hover effect sits next to the motion');
  check(await step(() => click('.fx-tile[aria-pressed="true"]')), 'motion off');
  const box = await inPage<{ x: number; y: number; top: number }>(`(() => { const r = document.querySelector('.card').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, top: r.top }; })()`);
  const frame = await b.eval<{ x: number; y: number }>(`(() => { const r = document.querySelector('.canvas iframe').getBoundingClientRect(); return { x: r.left, y: r.top }; })()`);
  await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: frame.x + box.x, y: frame.y + box.y });
  check(await until(async () => inPage<boolean>(`document.querySelector('.card').getBoundingClientRect().top < ${box.top - 4}`)), 'it lifts under the pointer');
  await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 });

  console.log('\n-- undo');
  check(await step(() => choose('On hover', '')), 'lift off');
  check(!/data-omni-effects|omni-fx/.test(read()) && /<div class="card">Owner/.test(read()), 'the last effect gone: the sheet and every trace of it too');
  check(await step(() => undo()), 'undo');
  check(/omni-fx-lift/.test(read()) && /data-omni-effects/.test(read()), 'undo brings the effect and its sheet back');
  writeFileSync(join(OUT, 'samples.png'), await b.screenshot());
  check(b.errors.length === 0, `no page errors${b.errors.length ? `: ${b.errors.join(' | ')}` : ''}`);

  console.log("\n-- the page's own animations");
  // Written by someone else: changed here for one element, its rule and keyframes left as they are.
  const file2 = join(tmp, 'motion.html');
  const rule = '.hero h2 { animation: rise 0.8s cubic-bezier(0.2, 0.7, 0.2, 1) 0.2s infinite; }';
  writeFileSync(file2, `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Motion</title>
<style>
  body { font: 16px/1.5 system-ui, sans-serif; margin: 40px; }
  ${rule}
  .badge { display: inline-block; animation: spin 4s linear infinite, glow 2s ease-in-out infinite; }
  @keyframes rise { from { opacity: 0; translate: 0 20px; } }
  @keyframes spin { to { rotate: 1turn; } }
  @keyframes glow { 50% { opacity: 0.5; } }
</style>
</head>
<body>
<div class="hero">
<h2>Big news</h2>
<span class="badge">New</span>
</div>
</body>
</html>
`);
  const read2 = () => readFileSync(file2, 'utf8');
  await b.goto(`${app.uiOrigin}/studio/?open=${encodeURIComponent(file2)}`);
  check(await until(async () => (await omni()).ready && (await elements()).some((e) => e.tag === 'h2')), 'a page with animations of its own opened');
  await b.eval(`(() => { const c = document.querySelector('.autosave input'); if (c && !c.checked) c.click(); return true; })()`);
  const section = `[...document.querySelectorAll('.d-section')].find((s) => s.querySelector('h3').textContent === 'Animation')`;
  const rows = () => b.eval<string[]>(`[...(${section}?.querySelectorAll('.anim-row') ?? [])].map((r) => r.textContent)`);
  const named = (selector: string) => inPage<string>(`document.querySelector(${JSON.stringify(selector)}).getAnimations().map((a) => a.animationName + ':' + a.effect.getComputedTiming().delay + ':' + a.effect.getComputedTiming().duration).join()`);
  const h2 = await byTag('h2');
  await select(h2.id);
  check(await until(async () => (await rows()).join() === 'rise0.8s · repeats · after 0.2s'), "the heading's animation is listed");
  check(await until(async () => b.eval<boolean>(`!!document.querySelector('.anim-list .fx-options')`)), 'open to be changed, as the only one');
  check(await step(() => fillRow('Duration', '1.5')), 'made longer');
  check(read2().includes('<h2 style="animation-duration: 1.5s">Big news</h2>') && read2().includes(rule), 'in its style attribute; its rule as it was');
  check(await until(async () => (await named('h2')) === 'rise:200:1500'), 'and the page plays it so');
  check(await step(() => choose('Easing', 'bouncy')), 'a bouncy curve in place of its own');
  check(read2().includes('<h2 style="animation-duration: 1.5s; animation-timing-function: cubic-bezier(0.34, 1.56, 0.64, 1)">'), 'written next to it');

  const badge = await byTag('span');
  await select(badge.id);
  check(await until(async () => (await rows()).join() === 'spin4s · repeats,glow2s · repeats'), 'the badge lists its two');
  await click('.anim-row', 'glow');
  check(await step(() => fillRow('Delay', '0.3')), 'a delay for the second');
  check(read2().includes('<span class="badge" style="animation-delay: 0s, 0.3s">'), 'the first keeps its own, in the same list');
  check(await until(async () => (await named('.badge')) === 'spin:0:4000,glow:300:2000'), 'only the second waits');
  await b.eval(`document.querySelector('.anim-list')?.scrollIntoView({ block: 'start' }); true`);
  writeFileSync(join(OUT, 'samples-animation.png'), await b.screenshot());
  check(await step(() => click('.anim-x[aria-label="Turn off spin here"]')), 'the spin turned off here, by its ✕');
  check(read2().includes('style="animation-delay: 0s, 0.3s; animation-name: none, glow"'), 'its name is none in the list');
  check(await until(async () => (await named('.badge')) === 'glow:300:2000'), 'only the glow plays');
  check(await step(() => click('.anim-changed .link')), 'reset');
  check(read2().includes('<span class="badge">New</span>'), 'the style attribute as it was');
  check(await until(async () => (await named('.badge')) === 'spin:0:4000,glow:0:2000'), 'both play as the page has them');

  await select(h2.id);
  check(await step(() => click('.fx-tile.fx-zoom')), 'a preset on the heading');
  // (It plays once and is over soon: what its CSS sets says it.)
  check(await until(async () => (await inPage<string>(`getComputedStyle(document.querySelector('h2')).animationName`)) === 'omni-fx-zoom'), 'it plays in place of rise, changed here or not');
  check(await until(async () => (await b.eval<string>(`${section}?.textContent ?? ''`)).includes('in place of rise')), 'and the panel says so');
  check(await until(async () => (await rows()).join() === 'Zoompreset0.6s · once'), 'the preset is a row like the others, there when it is over');
  check(await until(async () => b.eval<boolean>(`!!document.querySelector('.anim-list .fx-options [aria-label="Starts"]')`)), 'open with its settings');
  check(await step(() => fillRow('Starts at', '50')), 'its number changed from its row');
  check(/<h2 [^>]*class="omni-fx-zoom"/.test(read2()) && read2().includes('animation-timing-function: cubic-bezier(0.34, 1.56, 0.64, 1); --omni-fx-zoom: 50"'), 'written as a preset, next to what was changed here');
  check(await step(() => click('.anim-x[aria-label="Remove the Zoom preset"]')), 'the preset taken off by its ✕');
  check(!read2().includes('omni-fx'), 'with every trace of it');
  check(await until(async () => (await named('h2')) === 'rise:200:1500'), 'rise plays again, as changed here');

  const hero = (await elements()).find((e) => e.attrs.class === 'hero')!;
  await select(hero.id);
  check(await until(async () => (await rows()).length === 3), 'the box lists what plays inside it');
  check(await until(async () => (await rows()).join('|').includes('spin4s · repeats · on span.badge')), 'each with the part it plays on');
  // Changed right there: its arrow opens it, and it is written on the part, the box still selected.
  await click('.anim-caret[aria-label="Change glow on span.badge"]');
  check(await until(async () => b.eval<boolean>(`!!document.querySelector('.anim-list .fx-options')`)), 'its arrow opens it in place');
  await b.eval(`document.querySelector('.anim-list')?.scrollIntoView({ block: 'start' }); true`);
  writeFileSync(join(OUT, 'samples-inside.png'), await b.screenshot());
  check(await step(() => fillRow('Delay', '0.4')), "a delay for the badge's glow, from the box");
  check(read2().includes('<span class="badge" style="animation-delay: 0s, 0.4s">'), 'written on the badge, its spin kept');
  check((await omni()).selectedId === hero.id, 'the box is still selected');
  check(await until(async () => (await named('.badge')) === 'spin:0:4000,glow:400:2000'), 'and the badge plays it so');
  check(await step(() => click('.anim-x[aria-label="Turn off spin on span.badge"]')), "the badge's spin turned off from the box");
  check(read2().includes('<span class="badge" style="animation-delay: 0s, 0.4s; animation-name: none, glow">') && (await omni()).selectedId === hero.id, 'on the badge only, the box still selected');
  await sleep(300);
  // The panel scrolled to the section, then a real click on a row there: the panel stays on it.
  const sectionTop = () => b.eval<number>(`(() => { const body = document.querySelector('.tab-body'); return Math.round(${section}.getBoundingClientRect().top - body.getBoundingClientRect().top); })()`);
  await b.eval(`(() => { const body = document.querySelector('.tab-body'); body.scrollTop += ${section}.getBoundingClientRect().top - body.getBoundingClientRect().top - 60; return true; })()`);
  await sleep(200);
  const kept = await sectionTop();
  // Its name, like a link, goes to the part.
  const row = await b.eval<{ x: number; y: number }>(`(() => { const r = [...document.querySelectorAll('.anim-link')].find((x) => x.textContent === 'glow').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  await b.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: row.x, y: row.y, button: 'left', clickCount: 1 });
  await b.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: row.x, y: row.y, button: 'left', clickCount: 1 });
  check(await until(async () => (await omni()).selectedId === badge.id), 'a click selects the part it plays on');
  await sleep(1500);
  const after = await sectionTop();
  check(Math.abs(after - kept) <= 2, `and the panel stays on Animation (${kept}px from its top, then ${after}px)`);
  check(b.errors.length === 0, `no page errors${b.errors.length ? `: ${b.errors.join(' | ')}` : ''}`);
} catch (e) {
  console.error(e);
  failures++;
} finally {
  b.close();
  await app.close();
  rmSync(tmp, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} sample checks failed` : '\nall sample checks passed');
process.exit(failures ? 1 : 0);
