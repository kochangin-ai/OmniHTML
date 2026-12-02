import type { TableCtx } from './table.ts';

export interface TableActions {
  addRow(below: boolean): void;
  deleteRow(): void;
  addColumn(right: boolean): void;
  deleteColumn(): void;
  moveColumn(dir: -1 | 1): void;
}

/** Row and column buttons for the table around the selection. */
export function TableTools({ t, a }: { t: TableCtx; a: TableActions }) {
  const cols = Math.max(...t.cells.map((r) => r.length));
  const colOk = t.simple && t.col >= 0;
  return (
    <div className="table-tools">
      <p className="muted small">{t.rows.length} rows × {cols} columns · row {t.rowIndex + 1}{t.col >= 0 ? `, column ${t.col + 1}` : ''}</p>
      <div className="tt-grid">
        <button type="button" onClick={() => a.addRow(false)}>Row above</button>
        <button type="button" onClick={() => a.addRow(true)}>Row below</button>
        <button type="button" className="danger" onClick={a.deleteRow}>Delete row</button>
        <button type="button" disabled={!colOk} onClick={() => a.addColumn(false)}>Column left</button>
        <button type="button" disabled={!colOk} onClick={() => a.addColumn(true)}>Column right</button>
        <button type="button" className="danger" disabled={!colOk} onClick={a.deleteColumn}>Delete column</button>
        <button type="button" disabled={!colOk || t.col === 0} onClick={() => a.moveColumn(-1)}>← Move column</button>
        <button type="button" disabled={!colOk || t.col >= (t.cells[t.rowIndex]?.length ?? 0) - 1} onClick={() => a.moveColumn(1)}>Move column →</button>
      </div>
      {!t.simple && <p className="muted small">This table has merged cells, so columns can't be changed here.</p>}
      <p className="muted small">Tip: while typing in a cell, Tab goes to the next cell; at the last cell it adds a row.</p>
    </div>
  );
}
