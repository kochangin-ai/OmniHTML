import { C, COPY, DISPLAY, MONO, UI } from './config.ts';
import { clamp, ctx2d, rng } from './util.ts';

interface Rect { x: number; y: number; w: number; h: number }
interface Button extends Rect { size: number }
interface TextBlock { x: number; y: number; w: number; size: number; lh: number; lines: string[]; dark?: boolean }

export interface Layout {
  W: number;
  H: number;
  portrait: boolean;
  pad: number;
  wordmark: Rect & { size: number; icon: number; gap: number };
  panel: Rect;
  html: { size: number; x: number; base: number };
  stack: { size: number; lh: number; lines: string[]; x: number; w: number; base: number };
  black: { size: number; x: number; base: number };
  motto: TextBlock;
  support: TextBlock;
  cta1: Button;
  cta2: Button;
  tag: { x: number; y: number; size: number };
  /** Vertical code string along the torn edge (landscape only). */
  code?: { x: number; y: number; size: number };
  /** The orange field's torn edge. Shared by the fill and the two-tone "BLACK." clip. */
  panelPath: Path2D;
}

// ---------------------------------------------------------------- noise textures

interface Noise { grain: HTMLCanvasElement; dust: HTMLCanvasElement; erode: HTMLCanvasElement }
let noise: Noise | null = null;

function noiseCanvases(): Noise {
  if (noise) return noise;
  const make = (size: number, draw: (g: CanvasRenderingContext2D, s: number) => void) => {
    const c = document.createElement('canvas'); c.width = c.height = size; draw(ctx2d(c), size); return c;
  };
  noise = {
    // Multiply grain: mostly white with darker specks (paper / screen-print tooth).
    grain: make(256, (g, s) => {
      const r = rng(3), img = g.createImageData(s, s);
      for (let i = 0; i < img.data.length; i += 4) {
        const v = 255 - Math.pow(r(), 3) * 110;
        img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = 255;
      }
      g.putImageData(img, 0, 0);
    }),
    // Light dust for black areas.
    dust: make(256, (g, s) => {
      const r = rng(5);
      g.fillStyle = '#fff';
      for (let i = 0; i < 260; i++) { g.globalAlpha = 0.15 + r() * 0.5; g.fillRect(r() * s, r() * s, 0.6 + r() * 1.4, 0.6 + r() * 1.4); }
    }),
    // Ink breakup: holes punched into the display type.
    erode: make(384, (g, s) => {
      const r = rng(9);
      g.fillStyle = '#000';
      for (let i = 0; i < 1500; i++) {
        g.globalAlpha = 0.35 + r() * 0.65;
        g.beginPath(); g.arc(r() * s, r() * s, 0.25 + Math.pow(r(), 4) * 3.2, 0, Math.PI * 2); g.fill();
      }
      for (let i = 0; i < 90; i++) { // scratches
        g.globalAlpha = 0.25 + r() * 0.4;
        g.fillRect(r() * s, r() * s, 4 + r() * 18, 0.5 + r() * 0.7);
      }
    }),
  };
  return noise;
}

const pattern = (g: CanvasRenderingContext2D, img: HTMLCanvasElement) => g.createPattern(img, 'repeat')!;

// ---------------------------------------------------------------- text measurement

const measure = ctx2d(document.createElement('canvas'));
export function textWidth(text: string, font: string): number { measure.font = font; return measure.measureText(text).width; }
function wrapText(text: string, font: string, maxW: number): string[] {
  const words = text.split(' '); const lines: string[] = []; let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (textWidth(test, font) > maxW && line) { lines.push(line); line = w; } else line = test;
  }
  if (line) lines.push(line);
  return lines;
}

// ---------------------------------------------------------------- layout

export function computeLayout(W: number, H: number, portrait: boolean): Layout {
  const pad = Math.round(Math.min(W, H) * (portrait ? 0.07 : 0.065));
  const fit = (text: string, targetW: number, max: number) => Math.min(max, (targetW / textWidth(text, `700 100px ${DISPLAY}`)) * 100);

  const wm = Math.round(clamp(Math.min(W, H) * 0.042, 14, 34));
  const icon = Math.round(wm * 1.2);
  const gap = Math.round(wm * 0.42);
  const wordmark = { x: pad, y: pad, size: wm, icon, gap, w: icon + gap + textWidth('OmniHTML', `700 ${wm}px ${DISPLAY}`), h: icon };

  let L: Omit<Layout, 'panelPath'>;
  if (!portrait) {
    const px = Math.round(W * 0.6);
    const panel = { x: px, y: 0, w: W - px, h: H };
    const hs = fit('HTML', W * 0.56, H * 0.47);
    const html = { size: hs, x: pad - hs * 0.05, base: wordmark.y + wordmark.h + hs * 0.86 };

    const ss = Math.round(clamp(H * 0.056, 14, 46));
    const lines = ['is', 'the', 'new'];
    const stackW = Math.max(...lines.map((l) => textWidth(l, `700 ${ss}px ${DISPLAY}`)));
    const bx = pad + stackW + pad * 0.45;
    const bs = fit('BLACK.', W - bx - pad * 0.5, H * 0.34);
    const black = { size: bs, x: bx, base: H - pad * 0.75 };
    const stack = { size: ss, lh: ss * 0.94, lines, x: pad, w: stackW, base: black.base };

    const blackTop = black.base - bs * 0.74;
    // The motto sits inside the lower-right shard, clear of the drifting cut lines.
    const ms = Math.round(clamp(H * 0.019, 12, 16));
    const mottoW = W * 0.22;
    const motto = { x: Math.round(W * 0.75), y: Math.round(H * 0.615), size: ms, lh: ms * 1.4, w: mottoW, dark: true, lines: wrapText(COPY.motto, `500 ${ms}px ${UI}`, mottoW) };

    const cx = px + pad * 0.8, cw = panel.w - pad * 1.6;
    const tag = { x: cx, y: pad + wm * 0.2, size: Math.round(clamp(H * 0.016, 10, 13)) };
    const fs = Math.round(clamp(H * 0.031, 14, 26));
    const support = { x: cx, y: Math.round(H * 0.2), w: cw, size: fs, lh: fs * 1.3, lines: wrapText(COPY.support, `500 ${fs}px ${UI}`, cw) };
    const bh = Math.round(clamp(H * 0.078, 40, 60)), bf = Math.round(bh * 0.34);
    const by = Math.round(support.y + support.lines.length * support.lh + pad * 0.6);
    const w1 = textWidth(COPY.cta1, `600 ${bf}px ${UI}`) + bh * 0.9;
    const w2 = textWidth(COPY.cta2, `600 ${bf}px ${UI}`) + bh * 0.9;
    const cta1 = { x: cx, y: by, w: w1, h: bh, size: bf };
    const cta2 = w1 + w2 + pad * 0.35 <= cw
      ? { x: cx + w1 + pad * 0.35, y: by, w: w2, h: bh, size: bf }
      : { x: cx, y: by + bh + pad * 0.3, w: w2, h: bh, size: bf };
    const code = { x: px + pad * 0.42, y: Math.round(Math.min(blackTop - pad * 0.4, H * 0.66)), size: Math.round(clamp(H * 0.015, 9, 12)) };
    L = { W, H, portrait, pad, wordmark, panel, html, stack, black, motto, support, cta1, cta2, tag, code };
  } else {
    const py = Math.round(H * 0.6);
    const panel = { x: 0, y: py, w: W, h: H - py };
    const hs = fit('HTML', W - pad * 1.6, H * 0.24);
    const html = { size: hs, x: pad - hs * 0.04, base: wordmark.y + wordmark.h + hs * 0.9 };
    const ss = Math.round(clamp(H * 0.036, 13, 30));
    const stack = { size: ss, lh: ss, lines: ['is the new'], x: pad, base: html.base + ss * 1.35, w: textWidth('is the new', `700 ${ss}px ${DISPLAY}`) };
    // Narrow measure keeps the motto left of the drifting vertical seam.
    const ms = Math.round(clamp(H * 0.02, 12, 16));
    const mottoW = W * 0.58 - pad;
    const motto = { x: pad, y: Math.round(stack.base + ss * 1.1), size: ms, lh: ms * 1.4, w: mottoW, lines: wrapText(COPY.motto, `500 ${ms}px ${UI}`, mottoW) };
    const bs = fit('BLACK.', W - pad * 2, H * 0.2);
    const black = { size: bs, x: pad, base: py + bs * 0.36 };
    const fs = Math.round(clamp(H * 0.023, 13, 18));
    const supportW = W - pad * 2;
    const support = { x: pad, y: Math.round(black.base + pad * 1.5), w: supportW, size: fs, lh: fs * 1.3, lines: wrapText(COPY.support, `500 ${fs}px ${UI}`, supportW) };
    const bh = Math.round(clamp(H * 0.062, 40, 52)), bf = Math.round(bh * 0.36);
    const by = Math.round(support.y + support.lines.length * support.lh + pad * 0.7);
    const cta1 = { x: pad, y: by, w: W - pad * 2, h: bh, size: bf };
    const cta2 = { x: pad, y: by + bh + pad * 0.32, w: W - pad * 2, h: bh, size: bf };
    const tag = { x: pad, y: H - pad * 0.75, size: Math.round(clamp(H * 0.014, 9, 12)) };
    L = { W, H, portrait, pad, wordmark, panel, html, stack, black, motto, support, cta1, cta2, tag };
  }
  return { ...L, panelPath: panelPath(L) };
}

function panelPath(L: Pick<Layout, 'W' | 'H' | 'portrait' | 'panel'>): Path2D {
  const r = rng(11), p = new Path2D(), steps = 64;
  const jit = (i: number) => (r() - 0.5) * Math.min(L.W, L.H) * 0.012 + Math.sin(i * 0.9) * Math.min(L.W, L.H) * 0.003;
  if (!L.portrait) {
    p.moveTo(L.W + 4, -4); p.lineTo(L.panel.x, -4);
    for (let i = 0; i <= steps; i++) p.lineTo(L.panel.x + jit(i), (i / steps) * L.H);
    p.lineTo(L.panel.x, L.H + 4); p.lineTo(L.W + 4, L.H + 4);
  } else {
    p.moveTo(-4, L.H + 4); p.lineTo(-4, L.panel.y);
    for (let i = 0; i <= steps; i++) p.lineTo((i / steps) * L.W, L.panel.y + jit(i));
    p.lineTo(L.W + 4, L.panel.y); p.lineTo(L.W + 4, L.H + 4);
  }
  p.closePath();
  return p;
}

// ---------------------------------------------------------------- painting

function drawMark(g: CanvasRenderingContext2D, x: number, y: number, s: number, color: string): void {
  const k = s / 100;
  g.save(); g.translate(x, y); g.scale(k, k); g.fillStyle = color;
  g.fill(new Path2D('M0 0H44V18H20V82H44V100H0Z M56 0H100V100H56V82H80V18H56Z M50 34H66V82H50Z'));
  g.restore();
}

function roundRectPath(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  g.beginPath();
  g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}

export function paintPoster(L: Layout, k: number): HTMLCanvasElement {
  const N = noiseCanvases();
  const cv = document.createElement('canvas');
  cv.width = Math.round(L.W * k); cv.height = Math.round(L.H * k);
  const g = ctx2d(cv);
  g.setTransform(k, 0, 0, k, 0, 0);
  const r = rng(21);

  // Ground: deep black with dust.
  g.fillStyle = C.black; g.fillRect(0, 0, L.W, L.H);
  g.globalAlpha = 0.5; g.fillStyle = pattern(g, N.dust); g.fillRect(0, 0, L.W, L.H); g.globalAlpha = 1;

  // Orange field with torn edge.
  const pg = L.portrait ? g.createLinearGradient(0, L.panel.y, 0, L.H) : g.createLinearGradient(L.panel.x, 0, L.W, L.H);
  pg.addColorStop(0, C.orange); pg.addColorStop(0.55, C.bright); pg.addColorStop(1, C.orange);
  g.fillStyle = pg; g.fill(L.panelPath);

  // Selective halftone in the orange field's far corner.
  g.save(); g.clip(L.panelPath); g.fillStyle = C.black;
  const sp = Math.max(6, Math.min(L.W, L.H) * 0.013);
  const ox = L.W, oy = L.portrait ? L.H : 0, reach = Math.min(L.W, L.H) * 0.42;
  for (let y = 0; y < L.H; y += sp) for (let x = 0; x < L.W; x += sp) {
    const d = Math.hypot(x - ox, y - oy) / reach;
    if (d >= 1) continue;
    g.globalAlpha = 0.2; g.beginPath(); g.arc(x, y, sp * 0.46 * (1 - d), 0, Math.PI * 2); g.fill();
  }
  g.restore(); g.globalAlpha = 1;

  // Ink flecks: black on orange, orange on black.
  for (let i = 0; i < 70; i++) {
    const x = r() * L.W, y = r() * L.H, rad = 0.4 + Math.pow(r(), 5) * 3.5;
    g.fillStyle = g.isPointInPath(L.panelPath, x * k, y * k) ? 'rgba(10,10,10,.55)' : 'rgba(228,77,38,.45)';
    g.beginPath(); g.arc(x, y, rad, 0, Math.PI * 2); g.fill();
  }

  // Display typography on its own layer so the ink breakup only eats the type.
  const t = document.createElement('canvas'); t.width = cv.width; t.height = cv.height;
  const tg = ctx2d(t); tg.setTransform(k, 0, 0, k, 0, 0);
  tg.textBaseline = 'alphabetic';

  tg.font = `700 ${L.html.size}px ${DISPLAY}`; tg.letterSpacing = `${-0.03 * L.html.size}px`;
  tg.fillStyle = C.orange; tg.fillText('HTML', L.html.x, L.html.base);

  tg.font = `700 ${L.stack.size}px ${DISPLAY}`; tg.letterSpacing = `${-0.01 * L.stack.size}px`;
  tg.fillStyle = C.white;
  L.stack.lines.forEach((line, i) => tg.fillText(line, L.stack.x, L.stack.base - (L.stack.lines.length - 1 - i) * L.stack.lh));

  tg.font = `700 ${L.black.size}px ${DISPLAY}`; tg.letterSpacing = `${-0.035 * L.black.size}px`;
  tg.fillStyle = C.white; tg.fillText('BLACK.', L.black.x, L.black.base);
  tg.save(); tg.clip(L.panelPath); tg.fillStyle = C.black; tg.fillText('BLACK.', L.black.x, L.black.base); tg.restore();

  const w = L.wordmark;
  drawMark(tg, w.x, w.y, w.icon, C.orange);
  tg.font = `700 ${w.size}px ${DISPLAY}`; tg.letterSpacing = `${-0.01 * w.size}px`;
  const tx = w.x + w.icon + w.gap, ty = w.y + w.icon * 0.82;
  tg.fillStyle = C.white; tg.fillText('Omni', tx, ty);
  tg.fillStyle = C.orange; tg.fillText('HTML', tx + tg.measureText('Omni').width, ty);

  tg.setTransform(1, 0, 0, 1, 0, 0);
  tg.globalCompositeOperation = 'destination-out';
  const ep = pattern(tg, N.erode);
  ep.setTransform(new DOMMatrix().scale(k * 0.9));
  tg.fillStyle = ep; tg.fillRect(0, 0, t.width, t.height);
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.drawImage(t, 0, 0);
  g.setTransform(k, 0, 0, k, 0, 0);

  // Interface typography stays crisp.
  g.letterSpacing = '0px';
  g.textBaseline = 'top';
  g.font = `500 ${L.motto.size}px ${UI}`; g.fillStyle = L.motto.dark ? 'rgba(10,10,10,.78)' : 'rgba(242,241,235,.62)';
  L.motto.lines.forEach((line, i) => g.fillText(line, L.motto.x, L.motto.y + i * L.motto.lh));

  g.font = `500 ${L.support.size}px ${UI}`; g.fillStyle = C.black;
  L.support.lines.forEach((line, i) => g.fillText(line, L.support.x, L.support.y + i * L.support.lh));

  const btn = (b: Button, label: string, filled: boolean) => {
    roundRectPath(g, b.x, b.y, b.w, b.h, 6);
    if (filled) { g.fillStyle = C.black; g.fill(); } else { g.lineWidth = 2.5; g.strokeStyle = C.black; g.stroke(); }
    g.font = `600 ${b.size}px ${UI}`; g.fillStyle = filled ? C.white : C.black; g.textBaseline = 'middle'; g.textAlign = 'center';
    g.fillText(label, b.x + b.w / 2, b.y + b.h / 2 + 1);
    g.textAlign = 'left'; g.textBaseline = 'top';
  };
  btn(L.cta1, COPY.cta1, true);
  btn(L.cta2, COPY.cta2, false);

  g.font = `600 ${L.tag.size}px ${UI}`; g.letterSpacing = `${L.tag.size * 0.22}px`; g.fillStyle = C.black;
  g.fillText(COPY.tag, L.tag.x, L.tag.y);
  g.letterSpacing = '0px';

  if (L.code) {
    g.save(); g.translate(L.code.x, L.code.y); g.rotate(-Math.PI / 2);
    g.font = `500 ${L.code.size}px ${MONO}`; g.fillStyle = 'rgba(10,10,10,.6)'; g.textBaseline = 'middle';
    g.fillText(COPY.code, 0, 0);
    g.restore();
  }

  // Screen-print tooth over everything.
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalCompositeOperation = 'multiply'; g.globalAlpha = 0.55;
  g.fillStyle = pattern(g, N.grain); g.fillRect(0, 0, cv.width, cv.height);
  g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
  return cv;
}

export function paintBack(w: number, h: number, k: number): HTMLCanvasElement {
  const N = noiseCanvases();
  const cv = document.createElement('canvas');
  cv.width = Math.round(w * k); cv.height = Math.round(h * k);
  const g = ctx2d(cv); g.setTransform(k, 0, 0, k, 0, 0);
  g.fillStyle = C.orange; g.fillRect(0, 0, w, h);
  g.font = `600 ${Math.round(h * 0.33)}px ${UI}`; g.fillStyle = C.black;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('← Back', w / 2, h / 2 + 1);
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalCompositeOperation = 'multiply'; g.globalAlpha = 0.5;
  g.fillStyle = pattern(g, N.grain); g.fillRect(0, 0, cv.width, cv.height);
  return cv;
}
