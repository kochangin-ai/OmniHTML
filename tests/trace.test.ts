import { describe, expect, it } from 'vitest';
import { EditError, EditSession } from '@omnihtml/server';
import { recordFor, tokenize, trace } from '../server/src/trace.ts';

const PAGE = `<!doctype html><html><head><title>t</title></head><body>
<h2 id="title"></h2>
<div id="chart"></div>
<script type="application/json" id="data">{"title": "분기별 매출", "unit": "억 원", "series": [{"label": "Q1", "value": 12}, {"label": "Q2", "value": 18}]}</script>
<script>
  const data = JSON.parse(document.getElementById('data').textContent);
  document.getElementById('title').textContent = \`\${data.title} (\${data.unit})\`;
  const stats = [{ name: 'Revenue', amount: 1284, up: true }, { name: 'Profit', amount: 168, up: false }];
  const note = 'Updated weekly — don\\'t edit by hand';
</script>
</body></html>`;

const idOf = (s: EditSession, pred: (attrs: Record<string, string>, tag: string) => boolean) => {
  const i = s.nodes.findIndex((n) => pred(Object.fromEntries(n.attrs.map((a) => [a.name, a.value])), n.tagName));
  return s.idAt(i);
};

describe('tokenizer', () => {
  it('finds literals with exact offsets, skipping comments and template expressions', () => {
    const src = "// 'not this'\nconst a = 'x\\'y'; /* \"no\" */ let b = `pre ${a + 'z'} post`; f(12.5, true)";
    const toks = tokenize(src).filter((t) => t.type !== 'punct' && t.type !== 'word' || typeof t.value === 'boolean');
    // Expressions inside ${…} are skipped: data rarely lives there.
    expect(toks.map((t) => t.value)).toEqual(["x'y", 'pre ', ' post', 12.5, true]);
    const q = toks[0]!;
    expect(src.slice(q.start, q.end)).toBe("'x\\'y'");
  });
});

describe('tracing script-drawn text', () => {
  it('maps an edit of a composed heading to the data string', () => {
    const s = new EditSession(PAGE);
    const h2 = idOf(s, (a) => a.id === 'title');
    const c = trace(s, h2, '분기별 매출 (억 원)', '분기별 이익 (억 원)');
    expect(c[0]).toMatchObject({ value: '분기별 이익' });
    s.apply({ kind: 'replace_literal', id: c[0]!.block, start: c[0]!.start, end: c[0]!.end, value: c[0]!.value });
    expect(s.source).toContain('"title": "분기별 이익"');
    expect(s.source.length).toBe(PAGE.length);
  });

  it('maps a formatted number to its number literal', () => {
    const s = new EditSession(PAGE);
    const c = trace(s, null, 'Revenue 1,284억', 'Revenue 1,300억');
    expect(c[0]).toMatchObject({ value: 1300 });
    s.apply({ kind: 'replace_literal', id: c[0]!.block, start: c[0]!.start, end: c[0]!.end, value: 1300 });
    expect(s.source).toContain('amount: 1300, up: true');
  });

  it('keeps quoting valid inside scripts', () => {
    const s = new EditSession(PAGE);
    const c = trace(s, null, "Updated weekly — don't edit by hand", "Updated daily — don't edit by hand");
    s.apply({ kind: 'replace_literal', id: c[0]!.block, start: c[0]!.start, end: c[0]!.end, value: c[0]!.value });
    expect(s.source).toContain("const note = 'Updated daily — don\\'t edit by hand';");
  });

  it('refuses values that break the script or change type', () => {
    const s = new EditSession(PAGE);
    const c = trace(s, null, '1284', '1300')[0]!;
    expect(() => s.apply({ kind: 'replace_literal', id: c.block, start: c.start, end: c.end, value: 'many' })).toThrow(EditError);
  });

  it('finds the record behind a chart item', () => {
    const s = new EditSession(PAGE);
    const r = recordFor(s, idOf(s, (a) => a.id === 'chart'), 'Q2')!;
    expect(r.fields.map((f) => [f.key, f.value])).toEqual([['label', 'Q2'], ['value', 18]]);
    const value = r.fields.find((f) => f.key === 'value')!;
    s.apply({ kind: 'replace_literal', id: r.block, start: value.start, end: value.end, value: 25 });
    expect(s.source).toContain('{"label": "Q2", "value": 25}');
    s.undo();
    expect(s.source).toBe(PAGE);
  });
});

describe('override stylesheet', () => {
  it('creates, updates and empties rules for run-time elements', () => {
    const s = new EditSession(PAGE);
    const chart = idOf(s, (a) => a.id === 'chart');
    const n = s.elements.length;
    const c1 = s.apply({ kind: 'set_rule', id: chart, selector: '#chart > div:nth-of-type(2)', prop: 'background-color', value: '#2563EB' })!;
    expect(c1.kind).toBe('insert');
    expect(s.elements.length).toBe(n + 1);
    expect(s.source).toContain('<style data-omni-overrides>\n#chart > div:nth-of-type(2) { background-color: #2563EB }\n</style>\n</head>');
    const c2 = s.apply({ kind: 'set_rule', id: chart, selector: '#chart > div:nth-of-type(2)', prop: 'color', value: 'white' })!;
    expect(c2).toEqual({ kind: 'content', id: c1.id });
    expect(s.source).toContain('{ background-color: #2563EB; color: white }');
    s.apply({ kind: 'set_rule', id: chart, selector: '#chart > div:nth-of-type(2)', prop: 'color', value: null });
    s.apply({ kind: 'set_rule', id: chart, selector: '#chart > div:nth-of-type(2)', prop: 'background-color', value: null });
    expect(s.source).toContain('<style data-omni-overrides>\n\n</style>');
    while (s.undo());
    expect(s.source).toBe(PAGE);
  });

  it('rejects selectors that could escape the rule', () => {
    const s = new EditSession(PAGE);
    expect(() => s.apply({ kind: 'set_rule', id: s.idAt(0), selector: 'a{} body', prop: 'color', value: 'red' })).toThrow(EditError);
  });
});
