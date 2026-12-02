// E2E for adding things: new elements from the + menu, pictures (small, big with the
// light/original choice, replace, resize, description), links and attributes.
// Run: npm run build && npm run e2e:media
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ElementInfo } from '@omnihtml/shared';
import { createApp, DocStore } from '@omnihtml/server';
import { Browser, sleep } from './cdp.ts';

const ROOT = join(import.meta.dirname, '..', '..');
const tmp = mkdtempSync(join(tmpdir(), 'omni-media-'));
const file = join(tmp, 'report.html');
copyFileSync(join(ROOT, 'fixtures', 'real', 'q3-report.html'), file);
// A tiny PNG (2×2) for the "small picture goes straight in" path.
const smallPng = join(tmp, 'small-dot.png');
writeFileSync(smallPng, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR42mP8z8BQz0AEYBxVSF8FAP5FBAHo0GmUAAAAAElFTkSuQmCC', 'base64'));

const app = await createApp({
  port: 5389,
  store: new DocStore(join(tmp, 'state')),
  sdkFile: join(ROOT, 'sdk', 'dist', 'omni-sdk.js'),
  clientDir: join(ROOT, 'client', 'dist'),
});
await app.listen();
const b = await Browser.launch(9342);
await b.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

let failures = 0;
const check = (ok: boolean, msg: string) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) failures++; };
interface Omni { ready: boolean; selectedId: string | null; editingId: string | null; state: { dirty: boolean; cursor: number; canUndo: boolean } | null }
const omni = () => b.eval<Omni>('({ ...window.__omni, select: undefined, selectSelector: undefined })');
async function until(fn: () => Promise<boolean>, ms = 8000): Promise<boolean> {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(80)) if (await fn().catch(() => false)) return true;
  return false;
}
const read = () => readFileSync(file, 'utf8');
const elements = () => b.eval<ElementInfo[]>(`fetch('/api/doc/' + window.__omni.docId).then((r) => r.json()).then((d) => d.elements)`);
const select = async (id: string) => { await b.eval(`window.__omni.select(${JSON.stringify(id)})`); await until(async () => b.eval<boolean>(`!!document.querySelector('.box.selected')`)); };
/** Run an action and wait until it is in the history and written to the file. */
async function step(fn: () => Promise<unknown>): Promise<boolean> {
  const before = (await omni()).state?.cursor;
  await fn();
  return until(async () => { const s = (await omni()).state; return !!s && s.cursor !== before && !s.dirty; }, 10000);
}
const click = (selector: string, text?: string) => b.eval(`(() => {
  const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((x) => ${text ? `x.textContent.includes(${JSON.stringify(text)})` : 'true'});
  if (!el) throw new Error('no ' + ${JSON.stringify(selector)});
  el.click(); return true;
})()`);
const setInput = (selector: string, value: string) => b.eval(`(() => {
  const input = document.querySelector(${JSON.stringify(selector)});
  input.focus();
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)});
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.blur();
  return true;
})()`);
const key = (k: string, code: string, vk: number) => b.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk });
/** Paste a generated picture (noise, so it does not compress to nothing) into the editor. */
const pasteBigPicture = (w: number, h: number) => b.eval<number>(`(async () => {
  const c = new OffscreenCanvas(${w}, ${h}); const g = c.getContext('2d'); const img = g.createImageData(${w}, ${h});
  for (let i = 0; i < img.data.length; i++) img.data[i] = (i % 4 === 3) ? 255 : (Math.random() * 255) | 0;
  g.putImageData(img, 0, 0);
  const blob = await c.convertToBlob({ type: 'image/png' });
  const dt = new DataTransfer(); dt.items.add(new File([blob], 'noise-photo.png', { type: 'image/png' }));
  window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }));
  return blob.size;
})()`);

try {
  const original = read();
  await b.goto(`${app.uiOrigin}/studio/?open=${encodeURIComponent(file)}`);
  check(await until(async () => (await omni()).ready), 'opened');
  await b.eval(`(() => { const c = document.querySelector('.autosave input'); if (c && !c.checked) c.click(); return true; })()`);
  let els = await elements();
  const para = els.find((e) => e.tag === 'p' && e.text.length > 20)!;

  // 1. + Add → Heading: lands after the paragraph, uses the page's heading class, and is ready to type into.
  await select(para.id);
  check(await step(async () => {
    await click('.add-menu.in-top > button');
    await click('.add-pop button', 'Heading');
    check(await until(async () => !!(await omni()).editingId), 'new heading opens for typing');
    await b.send('Input.insertText', { text: '추가한 제목' });
    await key('Enter', 'Enter', 13);
  }), 'heading saved');
  // The new heading copies the class the page's own h2s use (this report's h2s have none).
  const h2Class = /<h2 class="([^"]+)"/.exec(original)?.[1];
  const h2Open = h2Class ? `<h2 class="${h2Class}">` : '<h2>';
  check(new RegExp(`</p>\\s*${h2Open}추가한 제목</h2>`).test(read()), `heading added right after the paragraph as ${h2Open}`);

  // 2. A small picture goes straight in (no question asked).
  check(await step(async () => {
    const { root } = await b.send<{ root: { nodeId: number } }>('DOM.getDocument', {});
    const { nodeId } = await b.send<{ nodeId: number }>('DOM.querySelector', { nodeId: root.nodeId, selector: 'input[type=file]' });
    await b.send('DOM.setFileInputFiles', { nodeId, files: [smallPng] });
  }), 'small picture inserted');
  check(/<img src="data:image\/png;base64,[^"]+" alt="small dot" style="max-width: 100%; height: auto">/.test(read()), 'small picture embedded as is, named from the file');

  // 3. A big picture asks: light or original. Light → WebP, much smaller.
  els = await elements();
  await select(els.find((e) => e.tag === 'p' && e.text.length > 20)!.id);
  const bigBytes = await pasteBigPicture(900, 700);
  check(await until(async () => b.eval<boolean>(`!!document.querySelector('.image-choice')`)), `big picture (${Math.round(bigBytes / 1024)} KB) asks how to put it in`);
  check(await b.eval<boolean>(`document.querySelector('.image-choice').textContent.includes('Make it light') && document.querySelector('.image-choice').textContent.includes('Keep the original')`), 'both choices explained');
  check(await step(() => click('.image-choice .choice', 'Make it light')), 'light picture inserted');
  const lightImg = /<img src="data:image\/webp;base64,([^"]+)"/.exec(read());
  check(!!lightImg && (lightImg[1]!.length * 3) / 4 < bigBytes, 'embedded as a smaller WebP');

  // 4. With that picture selected, pasting another one replaces it; keep the original this time.
  check(await until(async () => b.eval<boolean>(`!!document.querySelector('.xf-se')`)), 'inserted picture is selected, with resize handles');
  await pasteBigPicture(420, 320);
  await until(async () => b.eval<boolean>(`!!document.querySelector('.image-choice')`));
  check(await step(() => click('.image-choice .choice', 'Keep the original')), 'picture replaced');
  check(!/data:image\/webp/.test(read()) && (read().match(/<img src="data:image\/png/g) ?? []).length === 2, 'the light picture was swapped for the original PNG');

  // 5. Resize by dragging the corner handle, and with the width slider; describe the picture.
  const [hx, hy] = await b.eval<[number, number]>(`(() => { const r = document.querySelector('.xf-se').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
  check(await step(async () => {
    await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: hx, y: hy });
    await b.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: hx, y: hy, button: 'left', buttons: 1, clickCount: 1 });
    for (const dx of [-30, -80, -150]) await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: hx + dx, y: hy, button: 'left', buttons: 1 });
    await b.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: hx - 150, y: hy, button: 'left', clickCount: 1 });
  }), 'resize saved');
  check(/<img src="data:image\/png;base64,[^"]+" alt="noise photo" style="max-width: 100%; height: auto; width: \d+px">/.test(read()), 'width written, height follows');
  check(await step(() => setInput('.d-section .slider .num', '200')), 'width slider saved');
  check(/alt="noise photo" style="max-width: 100%; height: auto; width: 200px">/.test(read()), 'typed width written');
  check(await step(() => setInput('.field-col input', '노이즈 패턴 사진')), 'description saved');
  check(read().includes('alt="노이즈 패턴 사진"'), 'alt text written');

  // 6. + Add → Button, then make it a real link that opens in a new tab.
  check(await step(async () => {
    await click('.add-menu.in-top > button');
    await click('.add-pop button', 'Button');
    await until(async () => !!(await omni()).editingId);
    await b.send('Input.insertText', { text: '자세히 보기' });
    await key('Enter', 'Enter', 13);
  }), 'button added');
  await until(async () => b.eval<boolean>(`[...document.querySelectorAll('.d-section h3')].some((h) => h.textContent === 'Link')`));
  check(await step(() => setInput('.field-col input', 'example.com/report')), 'link address saved');
  check(await step(() => click('.check input')), 'new-tab option saved');
  check(/<a [^>]*href="https:\/\/example\.com\/report"[^>]*target="_blank" rel="noopener"[^>]*>자세히 보기<\/a>/.test(read()), 'link normalized and opens in a new tab');

  // 7. Attributes in the Info tab: add, change, remove.
  await click('.tabs-bar button', 'Info');
  await until(async () => b.eval<boolean>(`!!document.querySelector('.new-attr')`));
  check(await step(async () => {
    await b.eval(`(() => {
      const [n, v] = document.querySelectorAll('.new-attr input');
      const set = (el, val) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, val); el.dispatchEvent(new Event('input', { bubbles: true })); };
      set(n, 'data-track'); set(v, 'cta-1');
      return true;
    })()`);
    await sleep(50);
    await click('.new-attr button');
  }), 'attribute added');
  check(read().includes('data-track="cta-1"'), 'attribute written');
  check(await step(() => b.eval(`[...document.querySelectorAll('.attrs tr')].find((r) => r.querySelector('th').textContent === 'data-track').querySelector('.icon-btn').click()`)), 'attribute removed');
  check(!read().includes('data-track'), 'attribute gone from the file');

  // 8. Undo everything: back to the original bytes.
  await click('.tabs-bar button', 'Design');
  for (let i = 0; i < 40 && (await omni()).state?.canUndo; i++) {
    await b.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true })); true`);
    await until(async () => !(await omni()).state?.dirty, 4000);
  }
  check(await until(async () => read() === original, 6000), 'undoing every step restores the original file byte for byte');

  writeFileSync(join(ROOT, '.e2e', 'media.png'), await b.screenshot());
} catch (e) {
  failures++;
  console.error(e);
} finally {
  b.close();
  await app.close();
  rmSync(tmp, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} failure(s)` : '\nall adding checks passed');
process.exit(failures ? 1 : 0);
