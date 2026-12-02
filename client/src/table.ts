// Table editing: rows and columns of the table around a selected cell, turned into engine ops.
import type { EditOp, ElementId, ElementInfo } from '@omnihtml/shared';

export interface TableCtx {
  table: ElementInfo;
  rows: ElementInfo[];
  /** Cells per row (td/th children). */
  cells: ElementInfo[][];
  row: ElementInfo;
  rowIndex: number;
  cell: ElementInfo | null;
  col: number;
  /** Column operations need a plain grid (no merged cells). */
  simple: boolean;
}

const isCell = (e: ElementInfo | undefined) => e?.tag === 'td' || e?.tag === 'th';
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
const cls = (e: ElementInfo) => (e.attrs.class ? ` class="${esc(e.attrs.class)}"` : '');
/** A new row's cell sits in the same column, so it also takes the cell's inline style (alignment, padding). */
const look = (e: ElementInfo) => cls(e) + (e.attrs.style ? ` style="${esc(e.attrs.style)}"` : '');

/** The table, row and cell around an element, or null when it is not in a table. */
export function tableContext(id: ElementId | null, byId: ReadonlyMap<ElementId, ElementInfo>): TableCtx | null {
  let cell: ElementInfo | null = null, row: ElementInfo | null = null, table: ElementInfo | null = null;
  for (let e = id ? byId.get(id) : undefined; e; e = e.parent ? byId.get(e.parent) : undefined) {
    if (!cell && !row && isCell(e)) cell = e;
    else if (!row && e.tag === 'tr') row = e;
    else if (e.tag === 'table') { table = e; break; }
  }
  if (!table || !row) return null;
  const rows: ElementInfo[] = [];
  const walk = (e: ElementInfo) => {
    for (const c of e.children) {
      const child = byId.get(c);
      if (!child || child.tag === 'table') continue;
      if (child.tag === 'tr') rows.push(child);
      else walk(child);
    }
  };
  walk(table);
  const cells = rows.map((r) => r.children.map((c) => byId.get(c)!).filter(isCell));
  const simple = cells.every((r) => r.every((c) => !c.attrs.colspan && !c.attrs.rowspan));
  const rowIndex = rows.indexOf(row);
  return { table, rows, cells, row, rowIndex, cell, col: cell ? cells[rowIndex]!.indexOf(cell) : -1, simple };
}

/** An empty copy of a row: same cell kinds, classes and styles, no text. */
export function blankRow(t: TableCtx, from: number): string {
  const row = t.rows[from]!;
  return `<tr${cls(row)}>${t.cells[from]!.map((c) => `<${c.tag}${look(c)}></${c.tag}>`).join('')}</tr>`;
}

export function addRowOp(t: TableCtx, below: boolean): EditOp {
  return { kind: 'insert_html', id: t.row.id, position: below ? 'after' : 'before', html: blankRow(t, t.rowIndex) };
}

export function addColumnOp(t: TableCtx, right: boolean): EditOp {
  const ops: EditOp[] = t.cells.flatMap((cells) => {
    const ref = cells[Math.min(t.col, cells.length - 1)];
    if (!ref) return [];
    return [{ kind: 'insert_html' as const, id: ref.id, position: right ? 'after' as const : 'before' as const, html: `<${ref.tag}${cls(ref)}></${ref.tag}>` }];
  });
  return { kind: 'batch', id: t.table.id, ops };
}

export function deleteColumnOp(t: TableCtx): EditOp {
  return { kind: 'batch', id: t.table.id, ops: t.cells.flatMap((cells) => (cells[t.col] ? [{ kind: 'remove' as const, id: cells[t.col]!.id }] : [])) };
}

export function moveColumnOp(t: TableCtx, dir: -1 | 1): EditOp | null {
  const to = t.col + dir;
  if (to < 0 || t.cells.some((cells) => !cells[to] || !cells[t.col])) return null;
  return {
    kind: 'batch', id: t.table.id,
    ops: t.cells.map((cells) => ({ kind: 'move' as const, id: cells[t.col]!.id, target: cells[to]!.id, position: dir < 0 ? 'before' as const : 'after' as const })),
  };
}

/** The cell Tab (or Shift+Tab) moves to, reading left to right, top to bottom. */
export function nextCell(t: TableCtx, back: boolean): ElementInfo | null {
  const flat = t.cells.flat();
  const i = t.cell ? flat.indexOf(t.cell) : -1;
  return flat[i + (back ? -1 : 1)] ?? null;
}
