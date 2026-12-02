// Offsets between the visual editor's source and the code editor's text. They are the same text
// while the file is saved, except for a byte order mark, which VS Code does not show.

export interface Span { start: number; end: number }

const bomOf = (source: string) => (source.charCodeAt(0) === 0xfeff ? 1 : 0);
const same = (text: string, source: string, bom: number) => text.length === source.length - bom && text === source.slice(bom);

/** Where the code of the source's [start, end) is in the text, if it is there. */
export function spanInText(text: string, source: string, start: number, end: number): Span | null {
  const bom = bomOf(source);
  if (same(text, source, bom)) return { start: Math.max(0, start - bom), end: Math.max(0, end - bom) };
  // Edited in the code editor since: the same code, nearest to where it was.
  const code = source.slice(start, end);
  if (!code) return null;
  let best = -1;
  for (let i = text.indexOf(code); i >= 0; i = text.indexOf(code, i + 1)) {
    if (best < 0 || Math.abs(i - start) < Math.abs(best - start)) best = i;
    if (i > start) break;
  }
  return best < 0 ? null : { start: best, end: best + code.length };
}

/** The source offset of an offset in the text, while the two are the same text. */
export function offsetInSource(text: string, source: string, offset: number): number | null {
  const bom = bomOf(source);
  return same(text, source, bom) ? offset + bom : null;
}

/** The innermost element whose code holds the offset. */
export function innermost(ranges: Iterable<readonly [string, number, number]>, offset: number): string | null {
  let best: readonly [string, number, number] | null = null;
  for (const r of ranges) if (r[1] <= offset && offset < r[2] && (!best || r[2] - r[1] <= best[2] - best[1])) best = r;
  return best?.[0] ?? null;
}
