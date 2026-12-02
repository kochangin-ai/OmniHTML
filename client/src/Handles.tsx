import type { BoxHandle, Rect, ShapeKind } from '@omnihtml/shared';

const CORNERS: BoxHandle[] = ['nw', 'ne', 'se', 'sw'];
const EDGES: BoxHandle[] = ['n', 'e', 's', 'w'];
/** Compass bearing of each handle, to pick a resize cursor once the element is rotated. */
const BEARING: Record<BoxHandle, number> = { n: 0, ne: 45, e: 90, se: 135, s: 180, sw: 225, w: 270, nw: 315 };
const CURSORS = ['ns-resize', 'nesw-resize', 'ew-resize', 'nwse-resize'];
/** Below this size, edge handles would sit on top of the corners. */
const EDGES_FROM = 30;
const ROTATE_GAP = 22;

/** Several elements selected: they resize, turn and move together. */
export type ShapeTarget = ShapeKind | 'group';

/** A grid's cells and rows, and the page, only grow from their far side; the layout places the rest. */
const FIXED: Partial<Record<ShapeTarget, BoxHandle[]>> = { cell: ['e', 's', 'se'], row: ['s'], page: ['e'] };

/** Inline text takes no size or rotation until it is an inline-block; pictures do. */
export const needsBox = (display: string, tag: string) => display === 'inline' && !/^(img|video|canvas|svg)$/.test(tag);

function cursorFor(h: BoxHandle, angle: number): string {
  const a = (((BEARING[h] + angle) % 180) + 180) % 180;
  return CURSORS[Math.round(a / 45) % 4]!;
}

/** Where to draw an element's outline: its own box, turned, when it is rotated. */
export function frameOf(rect: Rect): React.CSSProperties {
  const t = rect.turned;
  if (!t) return { left: rect.x, top: rect.y, width: rect.w, height: rect.h };
  return { left: rect.x + rect.w / 2 - t.w / 2, top: rect.y + rect.h / 2 - t.h / 2, width: t.w, height: t.h, transform: `rotate(${t.angle}deg)` };
}

/** Resize and rotate handles around the selection, like a slide editor. */
export function Handles({ rect, boundsH, kind, onResize, onRotate }: {
  rect: Rect; boundsH: number; kind: ShapeTarget;
  onResize(h: BoxHandle, e: React.PointerEvent): void;
  onRotate(e: React.PointerEvent): void;
}) {
  const w = rect.turned?.w ?? rect.w, h = rect.turned?.h ?? rect.h, angle = rect.turned?.angle ?? 0;
  const edges = EDGES.filter((e) => (kind === 'media' ? e === 'e' || e === 'w' : true) && ((e === 'n' || e === 's') ? w : h) >= EDGES_FROM);
  const handles = FIXED[kind] ?? [...CORNERS, ...edges];
  // Tall elements: keep the rotate handle on screen.
  const below = rect.turned ? h + ROTATE_GAP : Math.min(h + ROTATE_GAP, boundsH - rect.y - 16);
  // The page fills the view and is taller than the screen: its handle stays inside it.
  const pageHandle = kind === 'page' ? { top: boundsH / 2 - rect.y, left: rect.w - 10 } : undefined;
  return (
    <div className="xf" style={frameOf(rect)}>
      {handles.map((handle) => (
        <span
          key={handle} className={`xf-h xf-${handle}`} title={kind === 'page' ? 'Drag to change the page width' : 'Drag to resize. Hold Shift on a corner to keep the shape.'}
          style={{ cursor: cursorFor(handle, angle), ...pageHandle }} onPointerDown={(e) => onResize(handle, e)}
        />
      ))}
      {!FIXED[kind] && (
        <>
          <span className="xf-stem" style={{ height: Math.max(0, below - h) }} />
          <span className="xf-rotate" title="Drag to rotate. Hold Shift for 15° steps." style={{ top: below }} onPointerDown={onRotate}>↻</span>
        </>
      )}
    </div>
  );
}
