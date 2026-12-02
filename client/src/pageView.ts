// The document's screen on the canvas. A chosen width sits in the middle, and one too wide to fit is
// shrunk: the page still lays itself out for that width, while the controls around it keep their size.
import type { Rect } from '@omnihtml/shared';

export const WIDTHS = [
  { name: 'Desktop', width: 1440 },
  { name: 'Tablet', width: 768 },
  { name: 'Phone', width: 390 },
];
export const clampWidth = (v: number) => Math.round(Math.min(3840, Math.max(240, v)));

export interface PageView {
  /** The document's viewport. */
  w: number;
  h: number;
  /** Where its left edge falls on the canvas. */
  left: number;
  scale: number;
}

/** width: null fills the canvas. */
export function pageView(width: number | null, area: { w: number; h: number }): PageView {
  if (width === null) return { w: area.w, h: area.h, left: 0, scale: 1 };
  const scale = Math.min(1, area.w / width);
  return { w: width, h: area.h / scale, left: Math.round((area.w - width * scale) / 2), scale };
}

/** A box in the document's viewport, as drawn over the canvas. */
export function onCanvas(r: Rect, v: PageView): Rect {
  const box = { x: r.x * v.scale + v.left, y: r.y * v.scale, w: r.w * v.scale, h: r.h * v.scale };
  return r.turned ? { ...box, turned: { ...r.turned, w: r.turned.w * v.scale, h: r.turned.h * v.scale } } : box;
}

/** A point on the canvas, in the document's viewport. */
/** Whether a point lies on a box: on its own outline when it is turned, not the bounds around it. */
export function holds(r: Rect, x: number, y: number): boolean {
  const a = ((r.turned?.angle ?? 0) * Math.PI) / 180;
  const dx = x - (r.x + r.w / 2), dy = y - (r.y + r.h / 2);
  const along = dx * Math.cos(a) + dy * Math.sin(a), across = dy * Math.cos(a) - dx * Math.sin(a);
  return Math.abs(along) <= (r.turned?.w ?? r.w) / 2 && Math.abs(across) <= (r.turned?.h ?? r.h) / 2;
}

export const inDocument =(x: number, y: number, v: PageView) => ({ x: (x - v.left) / v.scale, y: y / v.scale });
