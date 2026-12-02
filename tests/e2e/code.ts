// E2E for the code panel: the selected element's source is shown and marked next to the page, a
// click in the code selects the element written there, and the code follows edits. Also the left
// panel's two parts, and how picking a part another tab hides brings that tab up.
// Run: npm run build && npm run e2e:code
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ElementInfo } from '@omnihtml/shared';
import { createApp, DocStore } from '@omnihtml/server';
import { Browser, sleep } from './cdp.ts';

const ROOT = join(import.meta.dirname, '..', '..');
const OUT = join(ROOT, '.e2e');
mkdirSync(OUT, { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), 'omni-code-'));
const report = join(tmp, 'q3.html');
const big = join(tmp, 'big.html');
copyFileSync(join(ROOT, 'fixtures', 'real', 'q3-report.html'), report);
copyFileSync(join(ROOT, 'fixtures', 'edge', 'big-table.html'), big);
const explainer = join(tmp, 'api.html');
copyFileSync(join(ROOT, 'fixtures', 'real', 'api-explainer.html'), explainer);
// Tabs switched by position, an answer folded under its question, and a button that is neither.
const plain = join(tmp, 'plain.html');
writeFileSync(plain, `<!doctype html>
<html><head><meta charset="utf-8"><style>
.pane { display: none } .pane.on { display: block }
.item .a { display: none } .item.open .a { display: block }
</style></head><body>
<div class="bar"><button class="t on">One</button><button class="t">Two</button><button class="t">Three</button></div>
<div class="pane on"><p>first pane</p></div>
<div class="pane"><p>second pane</p></div>
<div class="pane"><p>third pane</p></div>
<div class="item"><button class="q">Question?</button><div class="a"><p>the answer</p></div></div>
<div class="tool"><button id="go">Count</button><p class="out" hidden>result</p><span>x</span></div>
<script>
const ts = document.querySelectorAll('.t'), ps = document.querySelectorAll('.pane');
ts.forEach((t, i) => t.addEventListener('click', () => { ts.forEach((x) => x.classList.toggle('on', x === t)); ps.forEach((p, j) => p.classList.toggle('on', j === i)); }));
document.querySelector('.q').addEventListener('click', (e) => e.target.closest('.item').classList.toggle('open'));
window.clicks = 0;
document.getElementById('go').addEventListener('click', () => { window.clicks++; });
// What a slide deck does: any click, or an arrow key, anywhere is the next slide.
window.pageClicks = 0; window.arrows = 0;
document.addEventListener('click', () => { window.pageClicks++; });
document.addEventListener('keydown', (e) => { if (e.key === 'ArrowRight') window.arrows++; });
</script>
</body></html>
`);

const app = await createApp({
  port: 5376,
  store: new DocStore(join(tmp, 'state')),
  sdkFile: join(ROOT, 'sdk', 'dist', 'omni-sdk.js'),
  clientDir: join(ROOT, 'client', 'dist'),
});
await app.listen();
const b = await Browser.launch(9354);
await b.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

let failures = 0;
const check = (ok: boolean, msg: string) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) failures++; };
interface Omni { ready: boolean; selectedId: string | null; editingId: string | null; state: { dirty: boolean; cursor: number } | null }
const omni = () => b.eval<Omni>('({ ...window.__omni, select: undefined, selectSelector: undefined })');
async function until(fn: () => Promise<boolean>, ms = 8000): Promise<boolean> {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(80)) if (await fn().catch(() => false)) return true;
  return false;
}
const elements = () => b.eval<ElementInfo[]>(`fetch('/api/doc/' + window.__omni.docId).then((r) => r.json()).then((d) => d.elements)`);
const code = () => b.eval<{ source: string; ranges: [string, number, number][] }>(`fetch('/api/doc/' + window.__omni.docId + '/code').then((r) => r.json())`);
const select = async (id: string) => { await b.eval(`window.__omni.select(${JSON.stringify(id)})`); await until(async () => b.eval<boolean>(`!!document.querySelector('.box.selected')`)); };
const tagOf = async (id: string | null) => (await elements()).find((e) => e.id === id)?.tag;
/** 1-based lines an element spans in the source. */
const linesOf = (source: string, [, start, end]: [string, number, number]) => [source.slice(0, start).split('\n').length, source.slice(0, end - 1).split('\n').length];
const key = (k: string, code: string, vk: number, modifiers = 0) => b.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers });
const mod = process.platform === 'darwin' ? 4 : 2;
async function clickAt(x: number, y: number): Promise<void> {
  await b.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await b.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
}
const open = async (file: string) => {
  await b.goto(`${app.uiOrigin}/studio/?open=${encodeURIComponent(file)}`);
  return until(async () => (await omni()).ready);
};

try {
  check(await open(report), 'opened the report');
  await b.eval(`(() => { const c = document.querySelector('.autosave input'); if (c && !c.checked) c.click(); return true; })()`);

  console.log('\n-- the selection in the code');
  check(await b.eval<boolean>(`!!document.querySelector('.code') && !document.querySelector('.code-body')`), 'with nothing selected the code stays folded');

  console.log('\n-- a click on text goes right to it');
  const frameAt = () => b.eval<{ x: number; y: number }>(`(() => { const r = document.querySelector('.canvas iframe').getBoundingClientRect(); return { x: r.left, y: r.top }; })()`);
  /** Click the left edge of the first character of `word`, wherever it stands in the page. */
  const clickWord = async (word: string) => {
    const frame = await frameAt();
    const at = await b.evalInFrame<{ x: number; y: number } | null>('/doc/', `(() => {
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        const i = n.data.indexOf(${JSON.stringify(word)});
        if (i < 0) continue;
        const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1);
        const box = r.getBoundingClientRect();
        return { x: box.left + box.width * 0.25, y: box.top + box.height / 2 };
      }
      return null;
    })()`);
    if (!at) throw new Error(`no "${word}" in the page`);
    await clickAt(frame.x + at.x, frame.y + at.y);
  };
  const src0 = (await code()).source;
  const lineOfText = (text: string) => src0.slice(0, src0.indexOf(text)).split('\n').length;
  // The summary starts two lines above this sentence, which follows a <strong> in it.
  await clickWord('클라우드 솔루션 사업부의');
  check(await until(async () => { const id = (await omni()).selectedId; return (await elements()).find((e) => e.id === id)?.attrs.class === 'summary'; }), 'a click on the summary\'s text selects the summary');
  const sentence = lineOfText('클라우드 솔루션 사업부의');
  check(await until(async () => (await b.eval<string>(`document.querySelector('.code-where')?.textContent ?? ''`)).endsWith(`clicked at ${sentence}`)), `the code names the clicked line (${sentence}), not just where the summary starts`);
  check(await until(async () => b.eval<boolean>(`document.querySelector('.code-line .at')?.textContent === '클'`)), 'the very character is marked');
  check(await b.eval<boolean>(`[...document.querySelectorAll('.code-line .spot')].map((s) => s.textContent).join('').includes('클라우드 솔루션 사업부의 고성장')`), 'and the text around it');
  check(await b.eval<boolean>(`(() => { const body = document.querySelector('.code-body').getBoundingClientRect(); const r = document.querySelector('.code-line .at').getBoundingClientRect(); return r.top >= body.top && r.bottom <= body.bottom && r.left >= body.left && r.right <= body.right; })()`), 'scrolled so that it shows');
  await clickWord('14.2% 성장');
  check(await until(async () => (await tagOf((await omni()).selectedId)) === 'strong'), 'a click on bold text inside it selects the <strong>');
  check(await until(async () => b.eval<boolean>(`document.querySelector('.code-line .at')?.textContent === '1' && document.querySelector('.code-line .sel')?.textContent.startsWith('<strong')`)), 'and the code goes into it, to the clicked character');
  console.log('\n-- the CSS it is drawn with');
  const markedCode = () => b.eval<string>(`[...document.querySelectorAll('.code-line .sel')].map((s) => s.textContent).join('')`);
  const kind = (k: string) => b.eval(`[...document.querySelectorAll('.code-kind button')].find((x) => x.textContent === ${JSON.stringify(k)}).click(); true`);
  const pressed = () => b.eval<string>(`[...document.querySelectorAll('.code-kind button')].filter((x) => x.getAttribute('aria-pressed') === 'true').map((x) => x.textContent).join('+')`);
  /** The code is at this line: the header names it. */
  const atLine = async (line: number) => new RegExp(`^lines? ${line}\\b`).test(await b.eval<string>(`document.querySelector('.code-where')?.textContent ?? ''`));
  const summary = (await elements()).find((e) => e.attrs.class === 'summary')!;
  await select(summary.id);
  await kind('CSS');
  check(await pressed() === 'HTML+CSS' && await b.eval<boolean>(`!document.querySelector('.code-rule')`), 'CSS turns on beside HTML, with no list of the rules');
  check(await until(() => atLine(lineOfText('class="summary"'))), 'with both, the code stays with the element: that is where it was looked at');
  await kind('HTML');
  check(await until(async () => (await atLine(lineOfText('.summary{'))) && (await markedCode()).startsWith('.summary{')), 'HTML turned off: the code goes to the rule it is drawn with, marked');
  const title = (await elements()).find((e) => e.tag === 'h1')!;
  await select(title.id);
  check(await until(async () => ((await atLine(lineOfText('h1{margin'))) || (await atLine(lineOfText('h1{font-size:24px}')))) && (await markedCode()).includes('h1{')), 'another element: to its rules');
  await kind('HTML');
  check(await pressed() === 'HTML+CSS', 'HTML on again, beside CSS');
  const bodyRow = (await elements()).find((e) => e.tag === 'tr' && (e.text ?? '').includes('클라우드'))!;
  await select(bodyRow.id);
  check(await until(() => atLine(lineOfText('tbody tr:hover'))), 'with both, the code stays among the rules, where it was looked at: a rule for when the pointer is over the row');
  await kind('CSS');
  check(await pressed() === 'HTML' && await until(async () => (await markedCode()).startsWith('<tr')), 'CSS off: the element\'s own code');

  const table = (await elements()).find((e) => e.tag === 'table')!;
  await select(table.id);
  check(await until(async () => b.eval<boolean>(`!!document.querySelector('.code-line .sel')`)), 'selecting the table unfolds the code, marked');
  const c1 = await code();
  const [first, last] = linesOf(c1.source, c1.ranges.find(([id]) => id === table.id)!);
  check(await b.eval<string>(`document.querySelector('.code-where').textContent`) === `lines ${first}–${last}`, `the header names its lines (${first}–${last})`);
  const marked = await b.eval<number[]>(`[...document.querySelectorAll('.code-line.in .ln')].map((n) => Number(n.textContent))`);
  check(marked[0] === first && marked.at(-1) === last, 'exactly those lines are marked in the gutter');
  check(await b.eval<boolean>(`document.querySelector('.code-line .sel').textContent.startsWith('<table')`), 'the mark starts at the table\'s own tag');
  check(await b.eval<boolean>(`(() => { const body = document.querySelector('.code-body').getBoundingClientRect(); const r = document.querySelector('.code-line.in').getBoundingClientRect(); return r.top >= body.top && r.bottom <= body.bottom; })()`), 'and scrolled into view');

  console.log('\n-- a click in the code');
  const cell = await b.eval<[number, number]>(`(() => { const t = [...document.querySelectorAll('.code-line .sel.c-tag')].find((s) => s.textContent === '<td'); const r = t.getBoundingClientRect(); return [r.left + 2, r.top + r.height / 2]; })()`);
  await clickAt(cell[0], cell[1]);
  check(await until(async () => (await tagOf((await omni()).selectedId)) === 'td'), 'clicking a <td> in the code selects that cell in the page');
  const td = (await omni()).selectedId!;
  check(await until(async () => b.eval<boolean>(`document.querySelector('.code-line .sel')?.textContent.startsWith('<td')`)), 'and the mark moves to it');

  await b.eval(`(() => { window.__copied = null; navigator.clipboard.writeText = async (t) => { window.__copied = t; }; return true; })()`);
  await b.eval(`document.querySelector('.code-copy').click(); true`);
  const tdRange = c1.ranges.find(([id]) => id === td)!;
  check(await until(async () => (await b.eval<string | null>('window.__copied')) === c1.source.slice(tdRange[1], tdRange[2])), 'Copy puts exactly that element\'s code on the clipboard');

  console.log('\n-- the code follows edits');
  const note = (await elements()).find((e) => e.tag === 'p' && e.text.startsWith('단위'))!;
  await select(note.id);
  await b.eval('document.activeElement?.blur(); true');
  await key('Enter', 'Enter', 13);
  check(await until(async () => !!(await omni()).editingId), 'editing a paragraph');
  await key('a', 'KeyA', 65, mod);
  await b.send('Input.insertText', { text: '코드 패널이 따라옵니다' });
  await key('Enter', 'Enter', 13);
  check(await until(async () => /코드 패널이 따라옵니다/.test(readFileSync(report, 'utf8')) && !(await omni()).state?.dirty, 12000), 'edit saved');
  check(await until(async () => b.eval<boolean>(`[...document.querySelectorAll('.code-line .sel')].some((s) => s.textContent.includes('코드 패널이 따라옵니다'))`)), 'the code shows the new text, still marked');

  console.log('\n-- hover, folding and width');
  // The table sits right above the paragraph, so its code is among the lines on screen.
  const row = await b.eval<[number, number]>(`(() => { const el = document.querySelector('[data-row="${table.id}"]'); el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return [r.left + 30, r.top + r.height / 2]; })()`);
  await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: row[0], y: row[1] });
  check(await until(async () => b.eval<boolean>(`!!document.querySelector('.code-line .hov')`)), 'pointing at a layer tints its code lightly');
  await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 700, y: 20 });

  await b.eval(`document.querySelector('.code-toggle').click(); true`);
  check(await until(async () => b.eval<boolean>(`!document.querySelector('.code-body')`)), 'the code folds by hand');
  const h2 = (await elements()).filter((e) => e.tag === 'h2')[0]!;
  await select(h2.id);
  await sleep(300);
  check(await b.eval<boolean>(`!document.querySelector('.code-body')`), 'and stays folded when the selection changes');
  await b.eval(`document.querySelector('.code-toggle').click(); true`);
  check(await until(async () => b.eval<boolean>(`!!document.querySelector('.code-line .sel')`)), 'unfolds again on the selected heading');

  const width = () => b.eval<number>(`document.querySelector('.panel.left').getBoundingClientRect().width`);
  const w0 = await width();
  const edge = await b.eval<[number, number]>(`(() => { const r = document.querySelector('.panel-resize').getBoundingClientRect(); return [r.left + r.width / 2, r.top + 200]; })()`);
  await b.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: edge[0], y: edge[1], button: 'left', clickCount: 1 });
  for (let dx = 20; dx <= 120; dx += 20) await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: edge[0] + dx, y: edge[1], button: 'left', buttons: 1 });
  await b.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: edge[0] + 120, y: edge[1], button: 'left', clickCount: 1 });
  const w1 = await width();
  check(Math.abs(w1 - w0 - 120) <= 2, `dragging the edge widens the panel (${Math.round(w0)} → ${Math.round(w1)}px)`);
  check(await open(report) && Math.abs((await width()) - w1) <= 2, 'and the width is kept after a reload');

  console.log('\n-- the layers and the code share the height');
  const heights = () => b.eval<{ layers: number; code: number; panel: number; codeBottom: number; panelBottom: number }>(`(() => {
    const r = (s) => document.querySelector(s).getBoundingClientRect();
    return { layers: r('.layers').height, code: r('.code').height, panel: r('.panel.left').height, codeBottom: r('.code').bottom, panelBottom: r('.panel.left').bottom };
  })()`);
  check(await b.eval<boolean>(`!!document.querySelector('.layers-body') && !!document.querySelector('.code-body') && !!document.querySelector('.split')`), 'both open, with a line between them');
  const h0 = await heights();
  check(Math.abs(h0.layers / (h0.layers + h0.code) - 0.4) < 0.03, `the layers take 40% at first (${Math.round(h0.layers)} of ${Math.round(h0.layers + h0.code)}px)`);
  const line = await b.eval<[number, number]>(`(() => { const r = document.querySelector('.split').getBoundingClientRect(); return [r.left + 60, r.top + r.height / 2]; })()`);
  await b.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: line[0], y: line[1], button: 'left', clickCount: 1 });
  for (let dy = 20; dy <= 100; dy += 20) await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: line[0], y: line[1] + dy, button: 'left', buttons: 1 });
  await b.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: line[0], y: line[1] + 100, button: 'left', clickCount: 1 });
  const h1 = await heights();
  check(Math.abs(h1.layers - h0.layers - 100) <= 3 && Math.abs(h1.layers + h1.code - h0.layers - h0.code) <= 2, `dragging the line down gives the layers 100px more (${Math.round(h0.layers)} → ${Math.round(h1.layers)}px), taken from the code`);
  check(await open(report) && Math.abs((await heights()).layers - h1.layers) <= 3, 'and the share is kept after a reload');
  await b.eval(`document.querySelector('.split').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); true`);
  check(await until(async () => { const h = await heights(); return Math.abs(h.layers / (h.layers + h.code) - 0.4) < 0.03; }), 'a double-click on the line puts it back');

  await b.eval(`document.querySelector('.layers-toggle').click(); true`);
  check(await until(async () => b.eval<boolean>(`!document.querySelector('.layers-body') && !document.querySelector('.split')`)), 'the layers fold by hand');
  const folded = await heights();
  check(folded.code > folded.panel - 40, `and the code takes the whole height (${Math.round(folded.code)} of ${Math.round(folded.panel)}px)`);
  await clickWord('클라우드 솔루션 사업부의');
  check(await until(async () => b.eval<boolean>(`document.querySelector('.code-line .at')?.textContent === '클'`)), 'a click in the page still takes the code to the clicked character');
  check(await b.eval<boolean>(`!document.querySelector('.layers-body')`), 'while the layers stay folded');
  await b.eval(`document.querySelector('.layers-toggle').click(); true`);
  const picked = (await omni()).selectedId;
  check(await until(async () => b.eval<boolean>(`(() => { const row = document.querySelector('[data-row="${picked}"].is-selected'); if (!row) return false; const box = document.querySelector('.layers-body').getBoundingClientRect(), r = row.getBoundingClientRect(); return r.top >= box.top && r.bottom <= box.bottom; })()`)), 'unfolded, they show the selected layer');
  await b.eval(`document.querySelector('.code-toggle').click(); true`);
  check(await until(async () => { const h = await heights(); return !(await b.eval<boolean>(`!!document.querySelector('.code-body')`)) && Math.abs(h.codeBottom - h.panelBottom) <= 1 && h.layers > h.panel - 60; }), 'folding the code leaves its head at the bottom and the layers the rest');
  await b.eval(`document.querySelector('.code-toggle').click(); true`);

  console.log('\n-- picking what another tab hides');
  check(await open(explainer), 'opened the API explainer, whose parts sit in tabs');
  const inPage = <T>(expr: string) => b.evalInFrame<T>('/doc/', expr);
  /** A real click on the middle of an element in the page. */
  const clickInPage = async (sel: string) => {
    const f = await frameAt();
    const at = await inPage<{ x: number; y: number }>(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    await clickAt(f.x + at.x, f.y + at.y);
  };
  const showing = (sel: string) => inPage<boolean>(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); return !!el && el.getClientRects().length > 0; })()`);
  const boxShows = () => b.eval<boolean>(`!!document.querySelector('.box.selected')`);
  const ex = await elements();
  const idWhere = (pred: (e: ElementInfo) => boolean) => ex.find(pred)!.id;
  const inside = (e: ElementInfo, outer: string): boolean => { const p = ex.find((x) => x.id === e.parent); return !!p && (p.attrs.id === outer || inside(p, outer)); };
  const codeHeading = idWhere((e) => e.tag === 'h2' && e.text.startsWith('실제로는'));
  await b.eval(`window.__omni.select(${JSON.stringify(codeHeading)}); true`);
  check(await until(async () => (await showing('#t3 h2')) && boxShows()), 'selecting a heading in the third tab switches the page to that tab, and the box shows');
  check(await inPage<boolean>(`document.querySelector('[data-tab="t3"]').getAttribute('aria-selected') === 'true'`), 'with its tab pressed, as a reader would see it');

  // Selecting that heading opened its section in the layers, so the second example's row is there.
  const second = idWhere((e) => e.attrs.id === 'e2');
  await b.eval(`document.querySelector('[data-row="${second}"]').click(); true`);
  check(await until(async () => (await showing('#e2')) && !(await showing('#e1'))), 'a click on a layer in a tab inside the tab switches that one');
  check(await until(boxShows), 'and the box shows on it');

  const table1 = idWhere((e) => e.tag === 'table' && inside(e, 't1'));
  await b.eval(`window.__omni.select(${JSON.stringify(table1)}); true`);
  check(await until(async () => (await showing('#t1 table')) && !(await showing('#t3'))), 'back on the first tab with its table');
  const srcEx = (await code()).source;
  const askLine = srcEx.slice(0, srcEx.indexOf('<h2>요청 한 번')).split('\n').length - 1;
  const tagAt = await until(async () => b.eval<boolean>(`!!document.querySelector('.code-line[data-l="${askLine}"] .c-tag')`));
  check(tagAt, 'the second tab\'s heading is in view in the code');
  if (tagAt) {
    const at = await b.eval<[number, number]>(`(() => { const r = document.querySelector('.code-line[data-l="${askLine}"] .c-tag').getBoundingClientRect(); return [r.left + 3, r.top + r.height / 2]; })()`);
    await clickAt(at[0], at[1]);
    check(await until(async () => (await tagOf((await omni()).selectedId)) === 'h2' && (await showing('#t2 h2')) && boxShows()), 'a click on it in the code selects it and switches to the second tab');
  }

  const notFound = idWhere((e) => e.tag === 'pre' && inside(e, 'e3'));
  await b.eval(`window.__omni.select(${JSON.stringify(notFound)}); true`);
  check(await until(async () => (await showing('#e3 pre')) && boxShows()), 'a part two tabs deep: the outer tab, then the inner one');
  const answer = idWhere((e) => e.tag === 'p' && e.text.startsWith('메뉴판이라고'));
  await b.eval(`window.__omni.select(${JSON.stringify(answer)}); true`);
  check(await until(async () => (await inPage<boolean>(`[...document.querySelectorAll('#t5 details')][1].open`)) && (await showing('#t5 details:nth-of-type(2) p')) && boxShows()), 'an answer folded in a question of the last tab: the tab switches and the question opens');

  await clickInPage('[data-tab="t3"]');
  check(await until(() => showing('#t3 h2')), 'the page\'s own tabs switch with a click, as before');
  await clickInPage('[data-ex="e1"]');
  check(await until(async () => (await showing('#e1')) && !(await showing('#e3'))), 'and so do the inner ones, plain buttons that name their panel');

  console.log('\n-- tabs that name nothing, folds, and buttons that are neither');
  check(await open(plain), 'opened a page of unnamed tabs');
  const pl = await elements();
  const third = pl.find((e) => e.tag === 'p' && e.text === 'third pane')!.id;
  await b.eval(`window.__omni.select(${JSON.stringify(third)}); true`);
  check(await until(async () => (await inPage<boolean>(`document.querySelectorAll('.pane')[2].classList.contains('on') && document.querySelectorAll('.t')[2].classList.contains('on')`)) && boxShows()), 'a tab matched by its place in the row switches to the third pane');
  await clickInPage('.t:nth-child(2)');
  check(await until(() => inPage<boolean>(`document.querySelectorAll('.pane')[1].classList.contains('on')`)), 'and such a tab switches with a click in the page');
  const reply = pl.find((e) => e.tag === 'p' && e.text === 'the answer')!.id;
  await b.eval(`window.__omni.select(${JSON.stringify(reply)}); true`);
  check(await until(async () => (await inPage<boolean>(`document.querySelector('.item').classList.contains('open')`)) && boxShows()), 'an answer folded under its question: the question is pressed');
  const out = pl.find((e) => e.tag === 'p' && e.attrs.class === 'out')!.id;
  await b.eval(`window.__omni.select(${JSON.stringify(out)}); true`);
  await sleep(500);
  check(await inPage<boolean>(`window.clicks === 0 && document.querySelector('.out').hidden`), 'a hidden result next to a plain button is left alone: nothing is pressed');
  await clickInPage('#go');
  await sleep(300);
  check(await inPage<boolean>(`window.clicks === 0`), 'and a click on that button in the page still only selects it');

  console.log('\n-- a page that takes any click or arrow key for its own, as a slide deck does');
  const secondPane = pl.find((e) => e.tag === 'p' && e.text === 'second pane')!.id;
  const clicks0 = await inPage<number>('window.pageClicks');
  await clickInPage('.pane.on p');
  check(await until(async () => (await omni()).selectedId === secondPane), 'a click on its text selects it');
  check(await inPage<number>('window.pageClicks') === clicks0, 'and the page is not told, or it would turn the slide with the selection');
  const tool = pl.find((e) => e.tag === 'div' && e.attrs.class === 'tool')!.id;
  await select(tool);
  await key('ArrowRight', 'ArrowRight', 39);
  check(await until(() => inPage<boolean>(`!!document.querySelector('.tool').getAttribute('style')`)), 'an arrow key nudges the selected box');
  check(await inPage<number>('window.arrows') === 0, 'and the page does not take it as its own');
  await b.eval(`window.__omni.select(null); true`);
  await key('ArrowRight', 'ArrowRight', 39);
  check(await until(async () => (await inPage<number>('window.arrows')) === 1), 'with nothing selected the page has its arrow keys');
  await clickInPage('.t:nth-child(3)');
  check(await until(async () => (await inPage<number>('window.pageClicks')) === clicks0 + 1 && await inPage<boolean>(`document.querySelectorAll('.pane')[2].classList.contains('on')`)), 'its tabs still switch, and are told');

  console.log('\n-- a long document');
  check(await open(big), 'opened a table of 600 rows');
  const lastCell = (await elements()).filter((e) => e.tag === 'td').at(-1)!;
  await select(lastCell.id);
  check(await until(async () => b.eval<boolean>(`!!document.querySelector('.code-line .sel')`)), 'its last cell is found in the code');
  const drawn = await b.eval<number>(`document.querySelectorAll('.code-line').length`);
  const total = (await code()).source.split('\n').length;
  check(drawn < 200 && total > 600, `only the lines in view are drawn (${drawn} of ${total})`);
  writeFileSync(join(OUT, 'code.png'), await b.screenshot());
  check(b.errors.length === 0, `no page errors${b.errors.length ? `: ${b.errors.join(' | ')}` : ''}`);
} catch (e) {
  console.error(e);
  failures++;
} finally {
  b.close();
  await app.close();
  rmSync(tmp, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} code panel checks failed` : '\nall code panel checks passed');
process.exit(failures ? 1 : 0);
