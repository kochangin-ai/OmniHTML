import { describe, expect, it } from 'vitest';
import { clampWidth, holds, inDocument, onCanvas, pageView } from '../client/src/pageView.ts';

const area = { w: 720, h: 600 };

describe('the page on the canvas', () => {
  it('fills the canvas when no width is chosen', () => {
    expect(pageView(null, area)).toEqual({ w: 720, h: 600, left: 0, scale: 1 });
  });

  it('centers a width that fits, at full size', () => {
    expect(pageView(390, area)).toEqual({ w: 390, h: 600, left: 165, scale: 1 });
  });

  it('shrinks a width that does not fit, and still fills the height', () => {
    const v = pageView(1440, area);
    expect(v).toEqual({ w: 1440, h: 1200, left: 0, scale: 0.5 });
  });

  it('lands on a whole pixel, so text stays sharp', () => {
    expect(pageView(391, area).left).toBe(165);
  });

  it('maps boxes and points both ways', () => {
    const v = pageView(1440, area);
    expect(onCanvas({ x: 100, y: 40, w: 200, h: 60 }, v)).toEqual({ x: 50, y: 20, w: 100, h: 30 });
    expect(inDocument(50, 20, v)).toEqual({ x: 100, y: 40 });

    const narrow = pageView(390, area);
    const r = onCanvas({ x: 10, y: 40, w: 20, h: 20 }, narrow);
    expect(r.x).toBe(175);
    expect(inDocument(r.x, r.y, narrow)).toEqual({ x: 10, y: 40 });
  });

  it('keeps the angle of a turned box and scales its size', () => {
    const r = onCanvas({ x: 0, y: 0, w: 100, h: 100, turned: { w: 80, h: 40, angle: 30 } }, pageView(1440, area));
    expect(r.turned).toEqual({ w: 40, h: 20, angle: 30 });
  });

  it('finds a point on a box', () => {
    const r = { x: 100, y: 100, w: 60, h: 40 };
    expect(holds(r, 100, 100)).toBe(true);
    expect(holds(r, 130, 120)).toBe(true);
    expect(holds(r, 99, 120)).toBe(false);
    expect(holds(r, 130, 141)).toBe(false);
  });

  it('goes by the outline of a turned box, not the bounds around it', () => {
    // 100 by 20, a quarter turn: it stands upright inside bounds of 20 by 100.
    const upright = { x: 40, y: 0, w: 20, h: 100, turned: { w: 100, h: 20, angle: 90 } };
    expect(holds(upright, 50, 5)).toBe(true);
    expect(holds(upright, 5, 50)).toBe(false);
    // On a diagonal the corners of the bounds are empty.
    const diagonal = { x: 0, y: 0, w: 100, h: 100, turned: { w: 120, h: 20, angle: 45 } };
    expect(holds(diagonal, 10, 10)).toBe(true);
    expect(holds(diagonal, 90, 10)).toBe(false);
  });

  it('keeps typed widths in a usable range', () => {
    expect(clampWidth(100)).toBe(240);
    expect(clampWidth(500.4)).toBe(500);
    expect(clampWidth(9000)).toBe(3840);
  });
});
