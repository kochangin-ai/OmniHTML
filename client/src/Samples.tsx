import { useState } from 'react';
import { BLOCKS, CALLOUTS, CHARTS, TABLE_LIMITS, type BlockKind, type CalloutTone, type ChartKind, type SampleKind, type SampleSpec } from '@omnihtml/shared';

const FALLBACK = '#E44D26';

/** The document's most colorful color that is neither too light nor too dark, for a new chart. */
export function accentOf(palette: string[]): string {
  let best = FALLBACK, score = 0.3;
  for (const hex of palette) {
    const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
    if (!m) continue;
    const [r, g, b] = m.slice(1).map((h) => parseInt(h, 16) / 255) as [number, number, number];
    const max = Math.max(r, g, b), min = Math.min(r, g, b), light = (max + min) / 2;
    const saturation = max === min ? 0 : (max - min) / (1 - Math.abs(2 * light - 1));
    if (light > 0.2 && light < 0.8 && saturation > score) { best = hex.toUpperCase(); score = saturation; }
  }
  return best;
}

const isChart = (kind: SampleKind): kind is ChartKind => Object.hasOwn(CHARTS, kind);
const isBlock = (kind: SampleKind): kind is BlockKind => Object.hasOwn(BLOCKS, kind);

/** Choose the numbers of a sample before it goes in: rows and columns, how many bars, which color. */
export function SampleDialog({ kind, palette, tableClass, onAdd, onCancel }: {
  kind: SampleKind; palette: string[]; tableClass: string; onAdd(spec: SampleSpec): void; onCancel(): void;
}) {
  const chart = isChart(kind) ? CHARTS[kind] : null;
  const block = isBlock(kind) ? BLOCKS[kind] : null;
  const [rows, setRows] = useState(3);
  const [columns, setColumns] = useState(3);
  const [header, setHeader] = useState(true);
  const [count, setCount] = useState(chart?.count ?? block?.count ?? 0);
  const [series, setSeries] = useState(1);
  const [title, setTitle] = useState('Chart title');
  const [color, setColor] = useState(() => accentOf(palette));
  const [tone, setTone] = useState<CalloutTone>('note');
  const clamp = (v: number, max: number) => Math.min(max, Math.max(1, Math.round(v) || 1));
  const name = chart?.label ?? block?.label ?? (kind === 'table' ? 'Table' : 'Callout');
  const add = () => onAdd(
    kind === 'table' ? { sample: 'table', rows: clamp(rows, TABLE_LIMITS.rows), columns: clamp(columns, TABLE_LIMITS.columns), header, className: tableClass || null }
      : chart ? { sample: kind as ChartKind, count: clamp(count, chart.max), series: clamp(series, chart.series), title, color }
      : block ? { sample: kind as BlockKind, count: clamp(count, block.max), color }
      : { sample: 'callout', tone },
  );
  const colorField = (
    <label className="field-col">
      <span>Color</span>
      <span className="sample-color"><input type="color" value={color} onChange={(e) => setColor(e.target.value.toUpperCase())} /><code>{color}</code></span>
    </label>
  );
  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onCancel(); }}>
      <form
        className="sample-dialog" role="dialog" aria-modal="true" aria-label={`Add ${name.toLowerCase()}`}
        onKeyDown={(e) => { if (e.key === 'Escape') onCancel(); }}
        onSubmit={(e) => { e.preventDefault(); add(); }}
      >
        <strong>Add {name.toLowerCase()}</strong>
        {kind === 'table' && (
          <>
            <div className="sample-grid">
              <Count label="Rows" value={rows} max={TABLE_LIMITS.rows} onChange={setRows} autoFocus />
              <Count label="Columns" value={columns} max={TABLE_LIMITS.columns} onChange={setColumns} />
            </div>
            <label className="check"><input type="checkbox" checked={header} onChange={(e) => setHeader(e.target.checked)} />Header row</label>
            {tableClass && <p className="muted small">Styled like the other tables in this page.</p>}
          </>
        )}
        {chart && (
          <>
            <div className="sample-grid">
              <Count label={chart.items} value={count} max={chart.max} onChange={setCount} autoFocus />
              {chart.series > 1 && <Count label="Series" value={series} max={chart.series} onChange={setSeries} />}
            </div>
            {chart.series > 1 && <p className="muted small">Two or more series put this year and last year side by side.</p>}
            <label className="field-col"><span>Title</span><input className="attr-input" value={title} onChange={(e) => setTitle(e.target.value)} /></label>
            {colorField}
            <p className="muted small">It starts with example numbers. Change them with Edit data, or click a label in the chart.</p>
          </>
        )}
        {block && (
          <>
            <Count label={block.items} value={count} max={block.max} onChange={setCount} autoFocus />
            {block.color && colorField}
            <p className="muted small">It starts with example text. Double-click any of it to change it.</p>
          </>
        )}
        {kind === 'callout' && (
          <label className="field-col">
            <span>Kind</span>
            <select className="select" aria-label="Kind" value={tone} autoFocus onChange={(e) => setTone(e.target.value as CalloutTone)} style={{ borderLeft: `4px solid ${CALLOUTS[tone].color}` }}>
              {Object.entries(CALLOUTS).map(([t, c]) => <option key={t} value={t}>{c.label}</option>)}
            </select>
          </label>
        )}
        <footer>
          <button type="button" className="ghost" onClick={onCancel}>Cancel</button>
          <button type="submit" className="primary">Add</button>
        </footer>
      </form>
    </div>
  );
}

function Count({ label, value, max, onChange, autoFocus }: { label: string; value: number; max: number; onChange(v: number): void; autoFocus?: boolean }) {
  return (
    <label className="field-col">
      <span>{label} <small className="muted">(1–{max})</small></span>
      <input className="attr-input" type="number" min={1} max={max} value={value} autoFocus={autoFocus} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}
