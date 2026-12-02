// Built-in samples and effects. The server writes these itself, so unlike pasted HTML they may carry
// a script (charts draw themselves from their data block) and a style sheet (effects).
import {
  BLOCKS, CALLOUTS, CHARTS, EASES, EFFECT_TIMING, EFFECTS, FX_SIDES, FX_STAGGER, FX_VARS, FX_VIEW, TABLE_LIMITS, effectClass, effectState, effectVar, fromClass,
  type BlockKind, type ChartKind, type EffectFrom, type EffectInfo, type EffectKind, type EffectOptions, type MotionState, type SampleSpec,
} from '@omnihtml/shared';
import { EditError, escapeAttr, escapeText, type Splice } from './edit.ts';
import { attrValue, updateStyle } from './rich.ts';
import type { SourceDoc } from './source.ts';

// ---------------------------------------------------------------- samples

type Spec<K> = Extract<SampleSpec, { sample: K }>;

/** HTML for a sample. nl is the line break and indentation of the line it starts on. */
export function sampleHtml(spec: SampleSpec, nl: string): string {
  switch (spec.sample) {
    case 'table': return tableHtml(checkedTable(spec), nl);
    case 'callout': return calloutHtml(spec);
    case 'stats': case 'cards': case 'timeline': case 'faq': return blockHtml(checkedBlock(spec), nl);
    default: return chartHtml(checkedChart(spec), nl);
  }
}

const whole = (n: number, min: number, max: number, what: string) => {
  if (!Number.isInteger(n) || n < min || n > max) throw new EditError(`${what} must be a whole number from ${min} to ${max}.`);
  return n;
};

/** #RGB or #RRGGBB, as #RRGGBB (so an alpha can be added). */
function hex(color: unknown): string {
  if (typeof color !== 'string' || !/^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(color)) throw new EditError('Invalid color.');
  return (color.length === 4 ? `#${[...color.slice(1)].map((c) => c + c).join('')}` : color).toUpperCase();
}

function checkedTable(spec: Extract<SampleSpec, { sample: 'table' }>) {
  whole(spec.rows, 1, TABLE_LIMITS.rows, 'Rows');
  whole(spec.columns, 1, TABLE_LIMITS.columns, 'Columns');
  if (spec.className !== null && (typeof spec.className !== 'string' || spec.className.length > 200)) throw new EditError('Invalid class.');
  return spec;
}

function checkedChart(spec: Spec<ChartKind>) {
  if (!Object.hasOwn(CHARTS, spec.sample)) throw new EditError('Unknown sample.');
  const chart = CHARTS[spec.sample];
  whole(spec.count, 1, chart.max, chart.items);
  whole(spec.series, 1, chart.series, 'Series');
  if (typeof spec.title !== 'string' || spec.title.length > 200) throw new EditError('The title is too long.');
  return { ...spec, color: hex(spec.color) };
}

function checkedBlock(spec: Spec<BlockKind>) {
  const block = BLOCKS[spec.sample];
  whole(spec.count, 1, block.max, block.items);
  return { ...spec, color: hex(spec.color) };
}

const CELL = 'border: 1px solid #D9D9D9; padding: 8px 12px; height: 1.4em';

function tableHtml(spec: Extract<SampleSpec, { sample: 'table' }>, nl: string): string {
  const cols = Array.from({ length: spec.columns }, (_, i) => i);
  const plain = spec.className !== null;
  const cell = (tag: 'th' | 'td', text: string) => `<${tag}${plain ? '' : ` style="${CELL}${tag === 'th' ? '; background: #F5F5F5; text-align: left' : ''}"`}>${text}</${tag}>`;
  const lines = [
    plain ? `<table class="${escapeAttr(spec.className!)}">` : '<table style="width: 100%; border-collapse: collapse; margin: 16px 0">',
    ...(spec.header ? ['  <thead>', `    <tr>${cols.map((i) => cell('th', `Column ${i + 1}`)).join('')}</tr>`, '  </thead>'] : []),
    '  <tbody>',
    ...Array.from({ length: spec.rows }, () => `    <tr>${cols.map(() => cell('td', '')).join('')}</tr>`),
    '  </tbody>',
    '</table>',
  ];
  return lines.join(nl);
}

const COLORS = ['#F59E0B', '#2563EB', '#16A34A', '#7C3AED', '#EC4899', '#0EA5E9', '#84CC16'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const START: Record<ChartKind, number[]> = {
  bar: [12, 19, 8, 24, 15, 28, 11, 21, 17, 26, 9, 23],
  line: [10, 14, 12, 18, 16, 22, 19, 25, 23, 28, 26, 31],
  hbar: [42, 35, 28, 21, 17, 12, 9, 6, 4, 3, 2, 1],
  donut: [40, 25, 20, 15, 10, 8, 6, 5],
  progress: [72, 45, 90, 30, 60, 85, 50, 20, 65, 40],
};
/** Names and sizes of the extra series, compared with the first. */
const SERIES: [string, number][] = [['This year', 1], ['Last year', 0.8], ['Goal', 1.15], ['Other', 0.6]];

function chartRows(kind: ChartKind, count: number, series: number) {
  return Array.from({ length: count }, (_, i) => {
    const label = kind === 'line' ? (count <= 12 ? MONTHS[i]! : String(i + 1)) : `${kind === 'donut' ? 'Part' : kind === 'progress' ? 'Task' : 'Item'} ${i + 1}`;
    const start = START[kind];
    const value = start[i % start.length]! + (kind === 'line' ? 6 * Math.floor(i / start.length) : 0);
    return series === 1 ? { label, value } : { label, ...Object.fromEntries(SERIES.slice(0, series).map(([name, k]) => [name, Math.round(value * k)])) };
  });
}

function chartHtml(spec: Spec<ChartKind>, nl: string): string {
  const data = {
    type: spec.sample,
    unit: spec.sample === 'progress' ? '%' : '',
    ...(spec.sample === 'progress' ? { max: 100 } : {}),
    colors: [spec.color, ...COLORS.filter((c) => c !== spec.color)],
    rows: chartRows(spec.sample, spec.count, spec.series),
  };
  // "<" in JSON is the same character as <, and it cannot end the script element.
  const json = JSON.stringify(data, null, 2).replace(/</g, '\\u003c');
  const lines = [
    '<figure class="omni-chart" style="margin: 24px 0">',
    ...(spec.title.trim() ? [`  <figcaption style="margin-bottom: 8px; font-weight: 600">${escapeText(spec.title.trim())}</figcaption>`] : []),
    '  <div class="omni-chart-plot"></div>',
    '  <script type="application/json">',
    ...json.split('\n').map((l) => `  ${l}`),
    '  </script>',
    '  <script>',
    ...CHART_SCRIPT.split('\n').map((l) => (l ? `  ${l}` : l)),
    '  </script>',
    '</figure>',
  ];
  return lines.join(nl);
}

const LINE = '#E5E5E5';
const STATS = [
  { label: 'Revenue', value: '$1.2M', change: '▲ 12% vs last month', up: true },
  { label: 'New users', value: '8,420', change: '▲ 5% vs last month', up: true },
  { label: 'Conversion', value: '3.4%', change: '▼ 0.3 pt vs last month', up: false },
  { label: 'Active teams', value: '126', change: '▲ 9 vs last month', up: true },
  { label: 'Average order', value: '$58', change: '▲ 2% vs last month', up: true },
  { label: 'Satisfaction', value: '4.6 / 5', change: '▲ 0.2 vs last month', up: true },
];
const FEATURES: [string, string][] = [['⚡', 'Fast to start'], ['🔒', 'Safe by default'], ['📈', 'Grows with you'], ['🤝', 'Works together'], ['🧩', 'Fits your tools'], ['🎯', 'Clear results']];
const STEPS = ['Plan', 'Design', 'Build', 'Test', 'Launch', 'Measure', 'Improve', 'Expand', 'Review', 'Wrap up'];
const QUESTIONS = [
  'How does it work?', 'What does it cost?', 'Can I cancel at any time?', 'Is my data safe?', 'How do I get help?',
  'Can my team use it too?', 'Does it work with the tools I use?', 'What happens to my data if I leave?', 'Is there a free trial?', 'Who is it for?',
];

/** Plain HTML pieces with inline styles: their text and numbers are edited in place like any other. */
function blockHtml(spec: Spec<BlockKind>, nl: string): string {
  const c = spec.color;
  const each = <T>(list: T[]) => list.slice(0, spec.count);
  const lines = (() => {
    switch (spec.sample) {
      case 'stats': return [
        '<div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 16px; margin: 24px 0">',
        ...each(STATS).flatMap((s) => [
          `  <div style="padding: 16px 20px; border: 1px solid ${LINE}; border-radius: 12px">`,
          `    <div style="font-size: 13px; opacity: 0.7">${s.label}</div>`,
          `    <div style="margin-top: 4px; font-size: 32px; font-weight: 700; line-height: 1.2; color: ${c}">${s.value}</div>`,
          `    <div style="margin-top: 4px; font-size: 13px; color: ${s.up ? '#16A34A' : '#DC2626'}">${s.change}</div>`,
          '  </div>',
        ]),
        '</div>',
      ];
      case 'cards': return [
        '<div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 16px; margin: 24px 0">',
        ...each(FEATURES).flatMap(([icon, title]) => [
          `  <div style="padding: 20px; border: 1px solid ${LINE}; border-radius: 12px">`,
          `    <div style="display: grid; place-items: center; width: 44px; height: 44px; border-radius: 12px; background: ${c}1A; font-size: 22px">${icon}</div>`,
          `    <h3 style="margin: 14px 0 6px; font-size: 18px">${title}</h3>`,
          '    <p style="margin: 0; opacity: 0.8">One or two sentences on what this means for the reader.</p>',
          '  </div>',
        ]),
        '</div>',
      ];
      case 'timeline': return [
        '<ol style="list-style: none; margin: 24px 0; padding: 0 0 0 6px">',
        ...each(STEPS).flatMap((step, i) => [
          // The line runs down the left border; the last step ends it.
          `  <li style="position: relative; padding: 0 0 ${i === spec.count - 1 ? 0 : 24}px 28px; border-left: 2px solid ${LINE}">`,
          `    <span aria-hidden="true" style="position: absolute; left: -7px; top: 5px; width: 12px; height: 12px; border-radius: 50%; background: ${c}"></span>`,
          `    <div style="font-size: 13px; font-weight: 600; color: ${c}">Phase ${i + 1}</div>`,
          `    <div style="font-weight: 600">${step}</div>`,
          '    <div style="opacity: 0.8">What happens in this step, and who does it.</div>',
          '  </li>',
        ]),
        '</ol>',
      ];
      case 'faq': return [
        `<div style="margin: 24px 0; border-top: 1px solid ${LINE}">`,
        ...each(QUESTIONS).flatMap((q, i) => [
          `  <details${i === 0 ? ' open' : ''} style="padding: 12px 0; border-bottom: 1px solid ${LINE}">`,
          `    <summary style="cursor: pointer; font-weight: 600">${q}</summary>`,
          '    <p style="margin: 8px 0 0">Write the answer here.</p>',
          '  </details>',
        ]),
        '</div>',
      ];
    }
  })();
  return lines.join(nl);
}

function calloutHtml(spec: Spec<'callout'>): string {
  if (!Object.hasOwn(CALLOUTS, spec.tone)) throw new EditError('Unknown kind of callout.');
  const tone = CALLOUTS[spec.tone];
  return `<div style="margin: 24px 0; padding: 14px 18px; border-left: 4px solid ${tone.color}; border-radius: 8px; background: ${tone.color}14"><strong style="color: ${tone.color}">${tone.label}:</strong> ${tone.text}</div>`;
}

/** Runs in the page: draws its chart as SVG from the data block next to it. */
const CHART_SCRIPT = String.raw`(() => {
  // Draws this chart from the data above. Change the data, not the drawing.
  const figure = document.currentScript.closest('figure');
  const data = JSON.parse(figure.querySelector('script[type="application/json"]').textContent);
  const rows = (data.rows || []).filter((r) => r && typeof r === 'object');
  // Every number column is a series: "value" alone, or several side by side ("This year", "Last year").
  const series = [...new Set(rows.flatMap((r) => Object.keys(r)))].filter((k) => k !== 'label' && k !== 'color' && rows.some((r) => typeof r[k] === 'number'));
  if (!series.length) series.push('value');
  const at = (r, k) => Math.max(0, Number(r[k]) || 0);
  const values = rows.map((r) => at(r, series[0]));
  const colors = data.colors && data.colors.length ? data.colors : ['#E44D26'];
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  const fill = (i, cycle) => esc(rows[i].color || colors[cycle ? i % colors.length : 0]);
  const tint = (s) => esc(colors[s % colors.length]);
  const num = (v) => v.toLocaleString(undefined, { maximumFractionDigits: 2 }) + (data.unit || '');
  const label = (x, y, s, more) => '<text x="' + x + '" y="' + y + '" fill="currentColor" ' + (more || '') + '>' + esc(s == null ? '' : s) + '</text>';
  const W = 640;
  let H = 300;
  let svg = '';
  if (data.type === 'donut') {
    const total = values.reduce((a, v) => a + v, 0) || 1;
    const c = 2 * Math.PI * 80;
    let done = 0;
    H = Math.max(240, 40 + rows.length * 32);
    rows.forEach((row, i) => {
      const part = values[i] / total;
      svg += '<circle cx="120" cy="120" r="80" fill="none" stroke="' + fill(i, true) + '" stroke-width="36" stroke-dasharray="' + part * c + ' ' + c + '" stroke-dashoffset="' + -done * c + '" transform="rotate(-90 120 120)"/>';
      svg += '<rect x="280" y="' + (30 + i * 32) + '" width="14" height="14" rx="3" fill="' + fill(i, true) + '"/>';
      svg += label(304, 42 + i * 32, row.label) + label(W, 42 + i * 32, Math.round(part * 100) + '%', 'text-anchor="end"');
      done += part;
    });
  } else if (data.type === 'progress' || data.type === 'hbar') {
    // Progress fills a track up to its max; ranking bars are measured against the longest.
    const progress = data.type === 'progress';
    const max = progress ? Number(data.max) || 100 : Math.max(0, ...values) || 1;
    H = rows.length * 44;
    rows.forEach((row, i) => {
      const y = i * 44, w = 400 * Math.min(1, values[i] / max);
      svg += label(0, y + 27, row.label);
      if (progress) svg += '<rect x="160" y="' + (y + 14) + '" width="400" height="16" rx="8" fill="currentColor" opacity="0.1"/>';
      svg += '<rect x="160" y="' + (y + (progress ? 14 : 8)) + '" width="' + w + '" height="' + (progress ? 16 : 28) + '" rx="' + (progress ? 8 : 4) + '" fill="' + fill(i) + '"/>';
      svg += progress ? label(W, y + 27, num(values[i]), 'text-anchor="end"') : label(168 + w, y + 27, num(values[i]));
    });
  } else {
    const many = series.length > 1;
    const left = 48, bottom = H - 36, height = bottom - 16 - (many ? 32 : 0);
    const step = (W - left) / Math.max(1, rows.length);
    // Grid lines a round step apart (1, 2 or 5 times a power of ten), at most six of them.
    const peak = Math.max(0, ...rows.flatMap((r) => series.map((k) => at(r, k)))) || 1;
    let tick = 10 ** Math.floor(Math.log10(peak / 6));
    for (const m of [1, 2, 5, 10]) if (Math.ceil(peak / (tick * m)) <= 6) { tick *= m; break; }
    const lines = Math.ceil(peak / tick);
    const top = tick * lines;
    const x = (i) => left + step * (i + 0.5);
    const y = (v) => bottom - (v / top) * height;
    for (let k = 0; k <= lines; k++) {
      const v = tick * k;
      svg += '<line x1="' + left + '" x2="' + W + '" y1="' + y(v) + '" y2="' + y(v) + '" stroke="currentColor" opacity="' + (k ? 0.12 : 0.4) + '"/>';
      svg += label(left - 8, y(v) + 4, num(v), 'text-anchor="end" opacity="0.6" font-size="12"');
    }
    if (many) series.forEach((k, s) => { svg += '<rect x="' + (left + s * 140) + '" y="0" width="12" height="12" rx="3" fill="' + tint(s) + '"/>' + label(left + s * 140 + 18, 11, k, 'font-size="13"'); });
    if (data.type === 'line') {
      series.forEach((k, s) => {
        svg += '<polyline points="' + rows.map((r, i) => x(i) + ',' + y(at(r, k))).join(' ') + '" fill="none" stroke="' + tint(s) + '" stroke-width="3" stroke-linejoin="round"/>';
        rows.forEach((r, i) => { svg += '<circle cx="' + x(i) + '" cy="' + y(at(r, k)) + '" r="5" fill="' + tint(s) + '"/>' + (many ? '' : label(x(i), y(at(r, k)) - 12, num(at(r, k)), 'text-anchor="middle" font-size="12"')); });
      });
    } else {
      // Each item gets a group of bars, one per series.
      const group = step * 0.7, w = group / series.length;
      rows.forEach((r, i) => series.forEach((k, s) => {
        const v = at(r, k), bx = x(i) - group / 2 + s * w;
        svg += '<rect x="' + (bx + w * 0.06) + '" y="' + y(v) + '" width="' + w * 0.88 + '" height="' + (bottom - y(v)) + '" rx="4" fill="' + (many ? tint(s) : fill(i)) + '"/>';
        if (rows.length * series.length <= 24) svg += label(bx + w / 2, y(v) - 8, num(v), 'text-anchor="middle" font-size="12"');
      }));
    }
    rows.forEach((row, i) => { svg += label(x(i), H - 12, row.label, 'text-anchor="middle"'); });
  }
  const title = figure.querySelector('figcaption');
  figure.querySelector('.omni-chart-plot').innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" aria-label="' + esc(title ? title.textContent : 'Chart') + '" style="display: block; overflow: visible; font-size: 14px">' + svg + '</svg>';
})();`;

// ---------------------------------------------------------------- effects

/** Marks the style sheet that holds the CSS of the effects in use. */
export const EFFECTS_ATTR = 'data-omni-effects';

const MOTION = '@media (prefers-reduced-motion: no-preference)';
/** What plays a motion: the element, or with its children one after another, each child instead. */
const playing = (cls: string) => `:is(.${cls}:not(.${FX_STAGGER}), .${FX_STAGGER}.${cls} > *)`;
/** The side it comes in from, as a direction: from below unless a class says otherwise. */
const X = 'var(--omni-fx-x, 0)';
const Y = 'var(--omni-fx-y, 1)';

const FRAMES: Record<EffectKind, (amount: string) => string> = {
  fade: () => 'from { opacity: 0; }',
  slide: (a) => `from { opacity: 0; translate: calc(${X} * ${a} * 1px) calc(${Y} * ${a} * 1px); }`,
  zoom: (a) => `from { opacity: 0; scale: calc(${a} / 100); }`,
  // Uncovered from the side it comes in from: the far side is cut away at first.
  wipe: () => `from { clip-path: inset(calc(max(0, ${Y}) * 100%) calc(max(0, -1 * ${X}) * 100%) calc(max(0, -1 * ${Y}) * 100%) calc(max(0, ${X}) * 100%)); } to { clip-path: inset(0); }`,
  blur: (a) => `from { opacity: 0; filter: blur(calc(${a} * 1px)); }`,
  pulse: (a) => `50% { scale: calc(1 + ${a} / 100); opacity: 0.85; }`,
  float: (a) => `50% { translate: 0 calc(${a} * -1px); }`,
  // A short wiggle, then still for the rest of the round.
  shake: (a) => `0%, 40%, 100% { rotate: 0deg; } 8% { rotate: calc(${a} * -1deg); } 16% { rotate: calc(${a} * 1deg); } 24% { rotate: calc(${a} * -0.6deg); } 32% { rotate: calc(${a} * 0.6deg); }`,
  blink: (a) => `50% { opacity: calc(${a} / 100); }`,
  spin: () => 'to { rotate: 1turn; }',
  lift: () => '',
  grow: () => '',
};

/**
 * A motion's CSS. Its timing comes from the element's custom properties, else the effect's own. The
 * keyframes move with translate, scale and rotate, so a transform of the page's own (or a hover
 * effect's) still adds to them. An appearing element is hidden through its delay, then left as it was.
 * It plays in place of an animation the page gives the element, even one set in its style attribute
 * and changed in the editor: taken off, that one plays again as it was.
 */
function motionCss(e: EffectInfo): string[] {
  const cls = effectClass(e.kind);
  const timing = [
    `calc(var(${FX_VARS.time}, ${e.time}) * 1s)`,
    `var(${FX_VARS.ease}, ${EASES[e.ease].css})`,
    `calc((var(${FX_VARS.delay}, 0) + var(--omni-fx-order, 0) * var(${FX_VARS.stagger}, ${EFFECT_TIMING.stagger.value})) * 1s)`,
    `var(${FX_VARS.repeat}, ${e.repeat ?? 'infinite'})`,
  ].join(' ');
  const amount = e.amount ? `var(${effectVar(e.kind)}, ${e.amount.value})` : '';
  return [
    `${MOTION} { ${playing(cls)} { animation: ${cls} ${timing}${e.sort === 'appear' ? ' backwards' : ''} !important; } }`,
    `@keyframes ${cls} { ${FRAMES[e.kind](amount)} }`,
  ];
}

const HOVER_CSS: Partial<Record<EffectKind, string[]>> = {
  lift: [
    '.omni-fx-lift { transition: transform 0.2s ease, box-shadow 0.2s ease; }',
    '.omni-fx-lift:hover { transform: translateY(calc(var(--omni-fx-lift, 6) * -1px)); box-shadow: 0 12px 28px rgb(0 0 0 / 0.18); }',
  ],
  grow: [
    '.omni-fx-grow { transition: transform 0.2s ease; }',
    '.omni-fx-grow:hover { transform: scale(calc(1 + var(--omni-fx-grow, 5) / 100)); }',
  ],
};

/**
 * Custom properties are inherited: an element with an effect of its own starts from the effect's
 * timing, not its parent's. Its own style attribute still sets them, and children playing one after
 * another (no effect class of their own) take their parent's.
 */
const RESET_CSS = `:where([class*="omni-fx-"]) { ${[...Object.values(FX_VARS), '--omni-fx-order', '--omni-fx-x', '--omni-fx-y'].map((v) => `${v}: initial;`).join(' ')} }`;
const FROM_CSS: Record<Exclude<EffectFrom, 'bottom'>, string> = {
  top: `.${fromClass('top')} { --omni-fx-x: 0; --omni-fx-y: -1; }`,
  left: `.${fromClass('left')} { --omni-fx-x: -1; --omni-fx-y: 0; }`,
  right: `.${fromClass('right')} { --omni-fx-x: 1; --omni-fx-y: 0; }`,
};
/** Children one after another: each its place in line, up to a dozen (the rest come with the last). */
const STAGGER_CSS = [
  ...Array.from({ length: 11 }, (_, i) => `.${FX_STAGGER} > :nth-child(${i + 2}) { --omni-fx-order: ${i + 1}; }`),
  `.${FX_STAGGER} > :nth-child(n+13) { --omni-fx-order: 12; }`,
].join(' ');
/**
 * In view: the motion follows the scroll as the element comes in, children a little after one
 * another. Browsers without scroll-driven animations play it as the page opens.
 */
const VIEW_CSS = `@supports (animation-timeline: view()) { ${MOTION} { ${playing(FX_VIEW)} { animation-timeline: view() !important; animation-duration: auto !important; animation-delay: 0s !important; animation-iteration-count: 1 !important; animation-range: entry calc(var(--omni-fx-order, 0) * 6%) cover calc(30% + var(--omni-fx-order, 0) * 6%) !important; } } }`;

/** Index of the document's effects style sheet (<style data-omni-effects>), or -1. */
export function effectsIndex(doc: SourceDoc): number {
  return doc.elements.findIndex((e, i) => e.tagName === 'style' && attrValue(doc.nodes[i]!, EFFECTS_ATTR) !== null);
}

const isHover = (c: string) => EFFECTS.some((e) => e.group === 'hover' && c === effectClass(e.kind));
const isMotion = (c: string) => EFFECTS.some((e) => e.group === 'motion' && c === effectClass(e.kind))
  || FX_SIDES.some((s) => c === fromClass(s)) || c === FX_VIEW || c === FX_STAGGER;
const MOTION_VARS = [...EFFECTS.filter((e) => e.group === 'motion' && e.amount).map((e) => effectVar(e.kind)), ...Object.values(FX_VARS)];

/** The classes without those dropped, and these put where the first of them was (else at the end). */
function place(classes: string[], drop: (c: string) => boolean, add: string[]): string[] {
  const at = classes.findIndex(drop);
  const kept = classes.filter((c) => !drop(c));
  kept.splice(at < 0 ? kept.length : at, 0, ...add);
  return kept;
}

const stepped = (v: number, r: { min: number; max: number; step: number }) => Number((Math.round(Math.min(r.max, Math.max(r.min, v)) / r.step) * r.step).toFixed(3));

function checkOptions(o: EffectOptions): void {
  const num = (v: unknown) => v === undefined || v === null || (typeof v === 'number' && Number.isFinite(v));
  if (o.from !== undefined && !FX_SIDES.includes(o.from)) throw new EditError('Unknown side.');
  if (o.view !== undefined && typeof o.view !== 'boolean') throw new EditError('Invalid start.');
  if (!num(o.time) || !num(o.delay) || !num(o.stagger)) throw new EditError('Invalid timing.');
  if (o.repeat !== undefined && o.repeat !== null && o.repeat !== 'forever' && !(typeof o.repeat === 'number' && Number.isFinite(o.repeat))) throw new EditError('Invalid repeat.');
  if (o.ease !== undefined && o.ease !== null && !Object.hasOwn(EASES, o.ease)) throw new EditError('Unknown curve.');
}

/** A motion as written: in range, and what is the effect's own left out (null). */
function settled(s: MotionState, e: EffectInfo): MotionState {
  const time = s.time === null ? null : stepped(s.time, EFFECT_TIMING.time);
  const delay = s.delay === null ? null : stepped(s.delay, EFFECT_TIMING.delay);
  const repeat = s.repeat === null || s.repeat === 'forever' ? s.repeat : Math.round(Math.min(EFFECT_TIMING.repeat.max, Math.max(EFFECT_TIMING.repeat.min, s.repeat)));
  return {
    ...s,
    time: time === e.time ? null : time,
    delay: delay || null,
    repeat: repeat === (e.repeat ?? 'forever') ? null : repeat,
    ease: s.ease === e.ease ? null : s.ease,
    stagger: s.stagger === null ? null : stepped(s.stagger, EFFECT_TIMING.stagger),
  };
}

/**
 * Class and style attributes with an effect turned on (taking the place of the other one of its group)
 * or off. A motion's options change only those given; moving to another motion keeps its delay, start
 * and children, and its side where it has one.
 */
export function withEffect(attrs: { class: string | null; style: string | null }, effect: EffectKind, value: number | null, options: EffectOptions = {}): { class: string | null; style: string | null } {
  const info = EFFECTS.find((e) => e.kind === effect);
  if (!info) throw new EditError('Unknown effect.');
  if (value !== null && !Number.isFinite(value)) throw new EditError('Invalid amount.');
  checkOptions(options);
  let classes = (attrs.class ?? '').split(/\s+/).filter(Boolean);
  let style = attrs.style ?? '';
  const amount = value !== null && info.amount ? stepped(value, info.amount) : null;

  if (info.group === 'hover') {
    classes = place(classes, isHover, value === null ? [] : [effectClass(effect)]);
    for (const e of EFFECTS) if (e.group === 'hover') style = updateStyle(style, effectVar(e.kind), e.kind === effect && amount !== null ? String(amount) : null);
    return { class: classes.join(' ') || null, style: style || null };
  }

  if (value === null) {
    classes = place(classes, isMotion, []);
    for (const v of MOTION_VARS) style = updateStyle(style, v, null);
    return { class: classes.join(' ') || null, style: style || null };
  }
  const prev = effectState(attrs).motion;
  const same = prev?.kind === effect;
  const s = settled({
    kind: effect,
    amount,
    from: info.sides ? options.from ?? prev?.from ?? 'bottom' : 'bottom',
    view: info.sort === 'appear' && (options.view ?? prev?.view ?? false),
    time: options.time !== undefined ? options.time : same ? prev.time : null,
    delay: options.delay !== undefined ? options.delay : prev?.delay ?? null,
    repeat: options.repeat !== undefined ? options.repeat : same ? prev.repeat : null,
    ease: options.ease !== undefined ? options.ease : same ? prev.ease : null,
    stagger: options.stagger !== undefined ? options.stagger : prev?.stagger ?? null,
  }, info);
  classes = place(classes, isMotion, [
    effectClass(effect),
    ...(s.from !== 'bottom' ? [fromClass(s.from)] : []),
    ...(s.view ? [FX_VIEW] : []),
    ...(s.stagger !== null ? [FX_STAGGER] : []),
  ]);
  for (const e of EFFECTS) if (e.group === 'motion' && e.amount) style = updateStyle(style, effectVar(e.kind), e.kind === effect ? String(s.amount) : null);
  style = updateStyle(style, FX_VARS.time, s.time === null ? null : String(s.time));
  style = updateStyle(style, FX_VARS.delay, s.delay === null ? null : String(s.delay));
  style = updateStyle(style, FX_VARS.repeat, s.repeat === null ? null : s.repeat === 'forever' ? 'infinite' : String(s.repeat));
  style = updateStyle(style, FX_VARS.ease, s.ease === null ? null : EASES[s.ease].css);
  style = updateStyle(style, FX_VARS.stagger, s.stagger === null || s.stagger === EFFECT_TIMING.stagger.value ? null : String(s.stagger));
  return { class: classes.join(' ') || null, style: style || null };
}

/** The effect classes some element uses, given the new class of the element being changed. */
export function effectsUsed(doc: SourceDoc, changed: number, classOfChanged: string | null): Set<string> {
  const used = new Set<string>();
  doc.elements.forEach((_, i) => {
    const classes = (i === changed ? classOfChanged : attrValue(doc.nodes[i]!, 'class')) ?? '';
    for (const c of classes.split(/\s+/)) if (c.startsWith('omni-fx-')) used.add(c);
  });
  return used;
}

/** The CSS for these effect classes: what they share first, the effects in their order, the starts last. */
export function effectsCss(used: Set<string>): string[] {
  const effects = EFFECTS.filter((e) => used.has(effectClass(e.kind)));
  const motion = effects.some((e) => e.group === 'motion');
  return [
    ...(motion ? [RESET_CSS] : []),
    ...(motion ? FX_SIDES.flatMap((s) => (s !== 'bottom' && used.has(fromClass(s)) ? [FROM_CSS[s]] : [])) : []),
    ...effects.flatMap((e) => (e.group === 'motion' ? motionCss(e) : HOVER_CSS[e.kind] ?? [])),
    ...(motion && used.has(FX_STAGGER) ? [STAGGER_CSS] : []),
    ...(motion && used.has(FX_VIEW) ? [VIEW_CSS] : []),
  ];
}

/** The splice that leaves the effects sheet holding the CSS of exactly these effects, or takes it out when none is left. */
export function planEffectsSheet(doc: SourceDoc, used: Set<string>): Splice | null {
  const at = effectsIndex(doc);
  const sheet = at >= 0 ? doc.elements[at]! : null;
  const css = effectsCss(used);
  if (!css.length) {
    if (!sheet) return null;
    // It was put in on a line of its own; take that line break with it.
    const end = doc.source.startsWith('\r\n', sheet.end) ? sheet.end + 2 : doc.source[sheet.end] === '\n' ? sheet.end + 1 : sheet.end;
    return { start: sheet.start, end, text: '' };
  }
  const text = `\n${css.join('\n')}\n`;
  if (sheet) return doc.source.slice(sheet.inner.start, sheet.inner.end) === text ? null : { start: sheet.inner.start, end: sheet.inner.end, text };
  const head = doc.elements.find((e) => e.tagName === 'head');
  const pos = head ? head.inner.end : (doc.elements.find((e) => e.tagName === 'html')?.inner.start ?? 0);
  return { start: pos, end: pos, text: `<style ${EFFECTS_ATTR}>${text}</style>\n` };
}
