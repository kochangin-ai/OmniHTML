// Records the README's demos: the studio driven by a script on a sample page, with a pointer drawn
// over it (a screenshot has none). Each scene's frames go to .e2e/readme/<scene>/, and gif.py
// turns them into .github/assets/<scene>.gif.
// Run: npm run build && node scripts/readme/record.ts [scene ...] && python scripts/readme/gif.py
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp, DocStore } from '@omnihtml/server';
import { Browser, sleep } from '../../tests/e2e/cdp.ts';

const ROOT = join(import.meta.dirname, '..', '..');
const OUT = join(ROOT, '.e2e', 'readme');
const W = 1280, H = 800;
/** What the top bar shows for the file: not the temporary folder, which names the user. */
const SHOWN_PATH = '~/aster/launch-brief.html';

const tmp = mkdtempSync(join(tmpdir(), 'omni-readme-'));
const app = await createApp({
  port: 5392,
  store: new DocStore(join(tmp, 'state')),
  sdkFile: join(ROOT, 'sdk', 'dist', 'omni-sdk.js'),
  clientDir: join(ROOT, 'client', 'dist'),
});
await app.listen();
const b = await Browser.launch(9362);
await b.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
await b.send('Emulation.setLocaleOverride', { locale: 'en-US' });

// ---------------------------------------------------------------- the pointer

/** A pointer and click rings over everything, moved by the script; it takes no events. */
const POINTER = `(() => {
  if (document.getElementById('demo-pointer')) return true;
  const style = document.createElement('style');
  style.textContent = \`
    #demo-pointer { position: fixed; left: 0; top: 0; z-index: 2147483647; pointer-events: none; width: 22px; height: 28px; filter: drop-shadow(0 2px 3px rgb(0 0 0 / 0.35)); }
    .demo-ring { position: fixed; z-index: 2147483646; pointer-events: none; width: 34px; height: 34px; margin: -17px 0 0 -17px; border: 3px solid #E44D26; border-radius: 50%; animation: demo-ring 0.5s ease-out forwards; }
    @keyframes demo-ring { from { transform: scale(0.3); opacity: 1; } to { transform: scale(1.5); opacity: 0; } }
    .demo-path { position: fixed; z-index: 5; pointer-events: none; display: flex; align-items: center; padding: 0 9px; font: 12px ui-monospace, Consolas, monospace; color: #e8e6e0; }
  \`;
  document.head.append(style);
  const p = document.createElement('div');
  p.id = 'demo-pointer';
  p.innerHTML = '<svg viewBox="0 0 22 28" width="22" height="28"><path d="M2 2 L2 22 L7.5 17 L11 25.5 L14.5 24 L11 15.8 L18.5 15.8 Z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
  p.style.transform = 'translate(${W + 40}px, ${H * 0.6}px)';
  document.body.append(p);
  window.demoAt = { x: ${W + 40}, y: ${H * 0.6} };
  window.demoMove = (x, y, ms) => new Promise((done) => {
    const from = { ...window.demoAt }, t0 = performance.now();
    const ease = (t) => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    const step = (now) => {
      const t = Math.min(1, (now - t0) / ms), k = ease(t);
      window.demoAt = { x: from.x + (x - from.x) * k, y: from.y + (y - from.y) * k };
      p.style.transform = 'translate(' + (window.demoAt.x - 2) + 'px,' + (window.demoAt.y - 2) + 'px)';
      if (t < 1) requestAnimationFrame(step); else done(true);
    };
    requestAnimationFrame(step);
  });
  window.demoRing = (x, y) => {
    const r = document.createElement('div');
    r.className = 'demo-ring';
    r.style.left = x + 'px'; r.style.top = y + 'px';
    document.body.append(r);
    setTimeout(() => r.remove(), 600);
    return true;
  };
  return true;
})()`;

/** The file's path in the top bar, as SHOWN_PATH: the real one is hidden under it. */
const HIDE_PATH = `(() => {
  const input = document.querySelector('.open-bar input');
  if (!input || document.querySelector('.demo-path')) return !!input;
  input.style.color = 'transparent';
  const r = input.getBoundingClientRect();
  const label = document.createElement('div');
  label.className = 'demo-path';
  Object.assign(label.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
  label.textContent = ${JSON.stringify(SHOWN_PATH)};
  document.body.append(label);
  return true;
})()`;

let at = { x: W + 40, y: H * 0.6 };

/** Move the pointer there, the page hearing it on the way (for hover). */
async function moveTo(x: number, y: number, ms = 650): Promise<void> {
  const from = at;
  const moving = b.eval(`window.demoMove(${x}, ${y}, ${ms})`);
  const steps = Math.max(2, Math.round(ms / 70));
  for (let i = 1; i <= steps; i++) {
    const k = i / steps;
    await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from.x + (x - from.x) * k, y: from.y + (y - from.y) * k });
    await sleep(ms / steps);
  }
  await moving;
  at = { x, y };
}

async function click(x: number, y: number, count = 1): Promise<void> {
  await moveTo(x, y);
  await sleep(120);
  await b.eval(`window.demoRing(${x}, ${y})`);
  for (let c = 1; c <= count; c++) {
    await b.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: c });
    await b.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: c });
    if (c < count) await sleep(60);
  }
  await sleep(180);
}

/** Press, move and let go: a slider's knob, or anything dragged. */
async function drag(x1: number, y1: number, x2: number, y2: number, ms = 900): Promise<void> {
  await moveTo(x1, y1);
  await sleep(120);
  await b.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x1, y: y1, button: 'left', buttons: 1, clickCount: 1 });
  const moving = b.eval(`window.demoMove(${x2}, ${y2}, ${ms})`);
  const steps = Math.round(ms / 50);
  for (let i = 1; i <= steps; i++) {
    const k = i / steps;
    await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x1 + (x2 - x1) * k, y: y1 + (y2 - y1) * k, button: 'left', buttons: 1 });
    await sleep(ms / steps);
  }
  await moving;
  await b.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x2, y: y2, button: 'left', buttons: 0, clickCount: 1 });
  at = { x: x2, y: y2 };
  await sleep(200);
}

async function type(text: string, perChar = 55): Promise<void> {
  for (const ch of text) {
    await b.send('Input.insertText', { text: ch });
    await sleep(perChar);
  }
}

const key = async (k: string, code: string, vk: number, modifiers = 0) => {
  await b.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers });
  await b.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers });
};

/** Scroll what is under the pointer, a few notches. */
async function wheel(x: number, y: number, dy: number, notches = 6): Promise<void> {
  await moveTo(x, y, 400);
  for (let i = 0; i < notches; i++) {
    await b.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY: dy / notches });
    await sleep(60);
  }
  await sleep(250);
}

// ---------------------------------------------------------------- where things are

interface Box { x: number; y: number; w: number; h: number; cx: number; cy: number }
const box = (r: { x: number; y: number; w: number; h: number }): Box => ({ ...r, cx: r.x + r.w / 2, cy: r.y + r.h / 2 });

/** An element of the editor itself, by selector and (optionally) its text, all of it or (partial) in it. */
async function ui(selector: string, text?: string, partial = false): Promise<Box> {
  const r = await b.eval<{ x: number; y: number; w: number; h: number } | null>(`(() => {
    const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => ${text ? (partial ? `e.textContent.includes(${JSON.stringify(text)})` : `e.textContent.trim() === ${JSON.stringify(text)}`) : 'true'});
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  })()`);
  if (!r) throw new Error(`no ${selector} ${text ?? ''}`);
  return box(r);
}

/** An element of the page shown, in the editor's coordinates; scrolled to by the wheel when out of sight. */
async function inPage(selector: string, nth = 0): Promise<Box> {
  const measure = () => b.evalInFrame<{ x: number; y: number; w: number; h: number; view: number }>('/doc/', `(() => {
    const r = document.querySelectorAll(${JSON.stringify(selector)})[${nth}].getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height, view: innerHeight };
  })()`);
  const frame = () => b.eval<{ x: number; y: number; w: number; h: number; s: number }>(`(() => { const i = document.querySelector('.canvas iframe'); const r = i.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, s: r.width / i.offsetWidth }; })()`);
  let r = await measure();
  if (r.y < 30 || r.y + Math.min(r.h, 120) > r.view - 30) {
    const f = await frame();
    await wheel(f.x + f.w * 0.5, f.y + f.h * 0.5, (r.y - r.view * 0.3) * f.s, 8);
    await sleep(300);
    r = await measure();
  }
  const f = await frame();
  return box({ x: f.x + r.x * f.s, y: f.y + r.y * f.s, w: r.w * f.s, h: r.h * f.s });
}

const omni = () => b.eval<{ ready: boolean; selectedId: string | null; editingId: string | null; state?: { dirty: boolean } }>('({ ...window.__omni, select: undefined, selectSelector: undefined })');
async function until(fn: () => Promise<boolean>, ms = 8000): Promise<boolean> {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(80)) if (await fn().catch(() => false)) return true;
  return false;
}

// ---------------------------------------------------------------- recording

/** Screenshots as fast as they come while the scene plays, each with when it was taken. */
async function record(scene: string, play: () => Promise<void>): Promise<void> {
  const dir = join(OUT, scene);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const frames: { t: number; png: Buffer }[] = [];
  let on = true;
  const t0 = Date.now();
  const loop = (async () => {
    while (on) {
      const t = Date.now() - t0;
      frames.push({ t, png: await b.screenshot() });
    }
  })();
  try {
    await play();
  } finally {
    on = false;
    await loop;
    // Kept even when the scene failed, to see where.
    frames.forEach((f, i) => writeFileSync(join(dir, `${String(i).padStart(4, '0')}.png`), f.png));
    writeFileSync(join(dir, 'times.json'), JSON.stringify(frames.map((f) => f.t)));
    console.log(`${scene}: ${frames.length} frames over ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  }
}

/** A fresh copy of the sample page opened in the studio, saved as it is edited. */
async function open(): Promise<void> {
  const file = join(tmp, 'launch-brief.html');
  copyFileSync(join(import.meta.dirname, 'demo.html'), file);
  await b.goto(`${app.uiOrigin}/studio/?open=${encodeURIComponent(file)}`);
  await until(async () => (await omni()).ready);
  await b.eval(`(() => { const c = document.querySelector('.autosave input'); if (c && !c.checked) c.click(); return true; })()`);
  await b.eval(POINTER);
  await b.eval(HIDE_PATH);
  at = { x: W + 40, y: H * 0.6 };
  await sleep(900);
}

// ---------------------------------------------------------------- scenes

const SCENES: Record<string, () => Promise<void>> = {
  /** Click a heading, retype it in place: saved into the file, the code showing where. */
  async edit() {
    await open();
    await record('edit', async () => {
      await sleep(500);
      const h1 = await inPage('h1');
      await click(h1.x + h1.w * 0.3, h1.cy);
      await sleep(900);
      await click(h1.x + h1.w * 0.3, h1.cy, 2);
      await until(async () => (await omni()).editingId !== null);
      await sleep(300);
      await key('a', 'KeyA', 65, 2);
      await sleep(250);
      await type('Aster 2.0 ships on Monday.');
      await sleep(400);
      await key('Enter', 'Enter', 13);
      await until(async () => !(await omni()).state?.dirty);
      await moveTo(W - 200, H - 120, 700);
      await sleep(1800);
    });
  },

  /** The Design panel: fill, corners and shadow, live on the page. */
  async design() {
    await open();
    await record('design', async () => {
      await sleep(400);
      // The card itself: its empty right side, not the number in it.
      const stat = await inPage('.stat', 0);
      await click(stat.x + stat.w * 0.86, stat.y + stat.h * 0.3);
      await sleep(700);
      const fill = await swatchIn('Background', ['#FDEBE4', '#E4572E']);
      await click(fill.cx, fill.cy);
      await sleep(600);
      const corners = await rowSlider('Corners');
      await drag(corners.x + corners.w * 0.22, corners.cy, corners.x + corners.w * 0.6, corners.cy);
      await sleep(400);
      const strong = await ui('.d-section .segmented button', 'Strong');
      await click(strong.cx, strong.cy);
      await sleep(500);
      const padding = await rowSlider('Padding');
      await drag(padding.x + padding.w * 0.22, padding.cy, padding.x + padding.w * 0.36, padding.cy, 700);
      await sleep(1600);
    });
  },

  /** The code follows the selection, HTML or the CSS rule; and a click in the code selects on the page. */
  async code() {
    await open();
    await record('code', async () => {
      await sleep(400);
      const h2 = await inPage('h2', 1);
      await click(h2.x + 40, h2.cy);
      await sleep(1100);
      const card = await inPage('.feature', 1);
      await click(card.x + card.w * 0.8, card.y + 22);
      await sleep(1100);
      const css = await ui('.code-kind button', 'CSS');
      await click(css.cx, css.cy);
      await sleep(1600);
      await click(css.cx, css.cy);
      await sleep(700);
      // From the code to the page: a click on a line picks what it writes.
      const line = await ui('.code-line', '<h2>Sign-ups by week</h2>', true);
      await click(line.x + 70, line.cy);
      await sleep(1800);
    });
  },

  /** A phone's width: the page reflows, and a change made there is for that width only. */
  async responsive() {
    await open();
    await record('responsive', async () => {
      await sleep(400);
      const phone = await ui('.width-bar button', 'Phone');
      await click(phone.cx, phone.cy);
      await sleep(1300);
      const h1 = await inPage('h1');
      await click(h1.x + h1.w * 0.3, h1.cy);
      await sleep(700);
      await slideTo('Size', 30, 900);
      await sleep(1300);
      // Wider again: the heading as it was there. (The bar's buttons have moved: a note joined them.)
      const fit = await ui('.width-bar button', 'Fit');
      await click(fit.cx, fit.cy);
      await sleep(1700);
      const again = await ui('.width-bar button', 'Phone');
      await click(again.cx, again.cy);
      await sleep(1700);
    });
  },

  /** Motion presets: tiles that play on hover, one picked, its cards then one after another. */
  async animation() {
    await open();
    await record('animation', async () => {
      await sleep(400);
      const card = await inPage('.feature', 0);
      await click(card.x + card.w * 0.8, card.y + 22);
      await sleep(600);
      // Up to the grid of cards, from the path under the page.
      const crumb = await b.eval<{ x: number; y: number; w: number; h: number }>(`(() => {
        const el = [...document.querySelectorAll('.crumbs button')].find((x) => x.textContent.startsWith('section'));
        const r = el.getBoundingClientRect();
        return { x: r.left, y: r.top, w: r.width, h: r.height };
      })()`);
      await click(crumb.x + crumb.w / 2, crumb.y + crumb.h / 2);
      await sleep(600);
      await b.eval(`document.querySelector('.fx-presets').scrollIntoView({ block: 'center' }); true`);
      await sleep(500);
      for (const kind of ['fade', 'zoom', 'shake']) {
        const tile = await ui(`.fx-tile.fx-${kind}`);
        await moveTo(tile.cx, tile.cy, 450);
        await sleep(700);
      }
      const slide = await ui('.fx-tile.fx-slide');
      await click(slide.cx, slide.cy);
      await sleep(1400);
      await b.eval(`document.querySelector('.anim-list').scrollIntoView({ block: 'start' }); true`);
      await sleep(400);
      const check = await ui('.fx-check input');
      await click(check.cx, check.cy);
      await sleep(1900);
      const again = await ui('.d-section button.wide', '↻ Play again');
      await click(again.cx, again.cy);
      await sleep(2000);
    });
  },
};

/** Drag the slider of the Design panel row with this label from where it is to this value. */
async function slideTo(label: string, value: number, ms = 800): Promise<void> {
  const r = await rowSlider(label);
  const range = await b.eval<{ min: number; max: number; value: number }>(`(() => {
    const row = [...document.querySelectorAll('.d-row')].find((r) => r.querySelector('.d-label')?.textContent === ${JSON.stringify(label)});
    const i = row.querySelector('input[type=range]');
    return { min: Number(i.min), max: Number(i.max), value: Number(i.value) };
  })()`);
  // The knob's centre runs from half a knob in from each end.
  const knob = 14;
  const xOf = (v: number) => r.x + knob / 2 + ((v - range.min) / (range.max - range.min)) * (r.w - knob);
  await drag(xOf(range.value), r.cy, xOf(value), r.cy, ms);
}

/** A swatch of the Design panel row with this label: the first of these colors it offers. */
async function swatchIn(label: string, colors: string[]): Promise<Box> {
  const r = await b.eval<{ x: number; y: number; w: number; h: number }>(`(() => {
    const row = [...document.querySelectorAll('.d-row')].find((r) => r.querySelector('.d-label')?.textContent === ${JSON.stringify(label)});
    row.scrollIntoView({ block: 'center' });
    const all = [...row.querySelectorAll('.swatch')];
    const el = ${JSON.stringify(colors)}.map((c) => all.find((s) => s.title === c)).find(Boolean) ?? all[3];
    const r = el.getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  })()`);
  await sleep(300);
  return box(r);
}

/** The range input of the Design panel row with this label, scrolled into view first. */
async function rowSlider(label: string): Promise<Box> {
  await b.eval(`(() => { const row = [...document.querySelectorAll('.d-row')].find((r) => r.querySelector('.d-label')?.textContent === ${JSON.stringify(label)}); row.scrollIntoView({ block: 'center' }); return true; })()`);
  await sleep(300);
  const r = await b.eval<{ x: number; y: number; w: number; h: number }>(`(() => {
    const row = [...document.querySelectorAll('.d-row')].find((r) => r.querySelector('.d-label')?.textContent === ${JSON.stringify(label)});
    const r = row.querySelector('input[type=range]').getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  })()`);
  return box(r);
}

try {
  const wanted = process.argv.slice(2);
  for (const [name, scene] of Object.entries(SCENES)) if (!wanted.length || wanted.includes(name)) await scene();
} finally {
  b.close();
  await app.close();
  rmSync(tmp, { recursive: true, force: true });
}
