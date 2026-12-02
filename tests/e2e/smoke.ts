// E2E smoke: every fixture loads in headless Chrome and renders. Screenshots go to .e2e/.
// Run: npm run e2e
import { createServer } from 'node:http';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, normalize, sep } from 'node:path';
import { Browser } from './cdp.ts';

const ROOT = normalize(join(import.meta.dirname, '..', '..', 'fixtures'));
const OUT = join(import.meta.dirname, '..', '..', '.e2e');
mkdirSync(OUT, { recursive: true });

const server = createServer((req, res) => {
  const file = normalize(join(ROOT, decodeURIComponent((req.url ?? '/').split('?')[0]!)));
  if (!file.startsWith(ROOT + sep)) return void res.writeHead(403).end();
  let body: Buffer;
  try {
    body = readFileSync(file);
  } catch {
    return void res.writeHead(404).end();
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(body);
}).listen(0);
const port = (server.address() as { port: number }).port;

const fixtures = ['real', 'external', 'edge'].flatMap((g) =>
  readdirSync(join(ROOT, g)).filter((f) => f.endsWith('.html')).map((f) => `${g}/${f}`));

const browser = await Browser.launch();
let failed = 0;
try {
  for (const name of fixtures) {
    await browser.goto(`http://127.0.0.1:${port}/${name}`);
    const elements = await browser.eval<number>('document.querySelectorAll("body *").length');
    writeFileSync(join(OUT, name.replace('/', '__') + '.png'), await browser.screenshot());
    const ok = elements > 0;
    if (!ok) failed++;
    const errs = browser.errors.length ? ` (page errors: ${browser.errors.length})` : '';
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} — ${elements} elements${errs}`);
  }
} finally {
  browser.close();
  server.close();
}
console.log(`\n${fixtures.length - failed}/${fixtures.length} fixtures rendered. Screenshots: ${OUT}`);
process.exit(failed ? 1 : 0);
