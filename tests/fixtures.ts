import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export interface Fixture {
  name: string;
  bytes: Buffer;
  source: string;
}

const ROOT = join(import.meta.dirname, '..', 'fixtures');

export function loadFixtures(): Fixture[] {
  const out: Fixture[] = [];
  for (const group of ['real', 'external', 'edge']) {
    for (const file of readdirSync(join(ROOT, group)).filter((f) => f.endsWith('.html')).sort()) {
      const bytes = readFileSync(join(ROOT, group, file));
      out.push({ name: `${group}/${file}`, bytes, source: bytes.toString('utf8') });
    }
  }
  return out;
}

/** A ~2 MB document built from real fixtures, for size and speed checks. */
export function hugeFixture(fixtures: Fixture[]): Fixture {
  const bodies = fixtures
    .filter((f) => f.name.startsWith('real/'))
    .map((f) => /<body[^>]*>([\s\S]*)<\/body>/i.exec(f.source)?.[1] ?? '');
  let body = '';
  while (body.length < 2_000_000) body += bodies.join('\n<hr>\n');
  const source = `<!doctype html>\n<html lang="ko">\n<head>\n<meta charset="utf-8">\n<title>huge</title>\n</head>\n<body>\n${body}\n</body>\n</html>\n`;
  return { name: 'generated/huge.html', bytes: Buffer.from(source, 'utf8'), source };
}

/** Deterministic PRNG (mulberry32) so spike runs are reproducible. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
