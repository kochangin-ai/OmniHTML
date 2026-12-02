// HTTP server. The editor UI lives on http://localhost:PORT and documents on
// http://127.0.0.1:PORT, so document scripts never share the editor's origin (D3).
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import type { DocEvent, DocInfo, EditOp, ElementId, OpResult } from '@omnihtml/shared';
import { DocStore, SaveError, type OpenDoc } from './docs.ts';
import { EditError } from './edit.ts';
import { browse, locate, pickFile, pickSaveFile } from './files.ts';
import { patchFor } from './patches.ts';
import { elementInfos, renderCopy } from './render.ts';
import { textSpot } from './source.ts';
import { recordFor, trace } from './trace.ts';
import type { Change } from './session.ts';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.wav': 'audio/wav',
  '.txt': 'text/plain; charset=utf-8', '.csv': 'text/csv; charset=utf-8', '.pdf': 'application/pdf',
};

export interface AppOptions {
  port: number;
  store?: DocStore;
  /** Built editor UI (client/dist), served under /studio/. */
  clientDir?: string;
  /** Built landing page (site/dist), served at /. */
  siteDir?: string;
  /** Built SDK bundle. */
  sdkFile: string;
  /** Serve the UI through Vite with HMR instead of clientDir. */
  dev?: { clientRoot: string };
  /** Replace the native file dialogs (tests). */
  pickFile?: typeof pickFile;
  pickSaveFile?: typeof pickSaveFile;
}

export interface App {
  server: Server;
  uiOrigin: string;
  docOrigin: string;
  listen(): Promise<void>;
  close(): Promise<void>;
}

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function createApp(opts: AppOptions): Promise<App> {
  const store = opts.store ?? new DocStore();
  const uiHost = `localhost:${opts.port}`;
  const docHost = `127.0.0.1:${opts.port}`;
  const uiOrigin = `http://${uiHost}`;
  const docOrigin = `http://${docHost}`;

  const info = (doc: OpenDoc): DocInfo => ({
    docId: doc.docId,
    path: doc.path,
    name: doc.name,
    // The generation busts the iframe cache when the file is reloaded from disk.
    renderUrl: `${docOrigin}/doc/${doc.renderKey}/${encodeURIComponent(doc.name)}?g=${doc.generation}`,
    docOrigin,
    elements: elementInfos(doc.session),
    state: doc.state(),
  });

  /** Run an edit and describe its effect for the UI. */
  const run = (doc: OpenDoc, fn: () => Change | null): OpResult => {
    const idsBefore = doc.session.ids;
    let change: Change | null;
    try {
      change = fn();
    } catch (e) {
      if (e instanceof EditError) throw new HttpError(422, e.message);
      throw e;
    }
    const s = doc.session;
    if (!change) return { state: doc.state() };
    doc.touch();
    const sameIds = idsBefore.length === s.ids.length && idsBefore.every((id, i) => id === s.ids[i]);
    const result: OpResult = { patch: patchFor(s, change), state: doc.state() };
    if (sameIds && s.has(change.id)) {
      // Text previews of the element and its ancestors may have changed.
      const indices: number[] = [];
      for (let i: number | null = s.element(change.id).index; i !== null; i = s.elements[i]!.parent) indices.push(i);
      result.updated = elementInfos(s, indices);
    } else {
      result.elements = elementInfos(s);
    }
    result.focus = change.kind === 'remove' ? null : change.id;
    return result;
  };

  const sse = new Set<ServerResponse>();

  const server = createServer();
  let picking = false;
  let vite: { middlewares: (req: IncomingMessage, res: ServerResponse, next: () => void) => void; close(): Promise<void> } | null = null;
  if (opts.dev) {
    const { createServer: createVite } = await import('vite');
    vite = await createVite({
      root: opts.dev.clientRoot,
      appType: 'spa',
      base: STUDIO,
      server: { middlewareMode: true, hmr: { server } },
    });
  }

  server.on('request', async (req, res) => {
    try {
      await route(req, res);
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500;
      if (status === 500) console.error(err);
      if (!res.headersSent) res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: (err as Error).message }));
    }
  });

  async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const host = req.headers.host ?? '';
    // Only our two hostnames: guards against DNS rebinding.
    if (host !== uiHost && host !== docHost) throw new HttpError(421, 'unknown host');
    const url = new URL(req.url ?? '/', `http://${host}`);
    const path = url.pathname;

    if (host === docHost) {
      if (path === '/__omni/sdk.js') return sendFile(res, opts.sdkFile, { cors: true });
      const m = /^\/doc\/([0-9a-f]{32})\/(.*)$/.exec(path);
      if (!m) throw new HttpError(404, 'not found');
      const doc = store.rendered(m[1]!);
      if (!doc) throw new HttpError(404, 'document is not open');
      const rel = decodeURIComponent(m[2]!);
      if (rel === doc.name) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(renderCopy(doc.session, { sdkSrc: '/__omni/sdk.js' }));
        return;
      }
      // Sibling assets of the document, never outside its folder.
      const file = normalize(join(doc.dir, rel));
      if (!file.startsWith(doc.dir + sep)) throw new HttpError(403, 'outside the document folder');
      return sendFile(res, file, { cors: true });
    }

    if (path.startsWith('/api/')) {
      // A document page can't reach the API: other origin, and JSON bodies need a CORS preflight we never grant.
      const origin = req.headers.origin;
      if (origin && origin !== uiOrigin) throw new HttpError(403, 'cross-origin request');
      const recentDirs = () => [...new Set(store.recent().map((r) => dirname(r.path)))];
      if (req.method === 'GET' && path === '/api/recent') return sendJson(res, store.recent());
      if (req.method === 'GET' && path === '/api/browse') {
        const dir = url.searchParams.get('dir') || recentDirs()[0] || homedir();
        try { return sendJson(res, browse(dir, recentDirs())); } catch (e) { throw new HttpError(404, (e as Error).message); }
      }
      if (req.method === 'POST' && path === '/api/pick') {
        const body = await readJson<{ startDir?: unknown }>(req);
        const start = typeof body.startDir === 'string' ? body.startDir : recentDirs()[0] ?? null;
        if (picking) throw new HttpError(409, 'a file dialog is already open');
        picking = true;
        try {
          const picked = await (opts.pickFile ?? pickFile)(start);
          return sendJson(res, { supported: picked !== undefined, path: picked ?? null });
        } finally {
          picking = false;
        }
      }
      if (req.method === 'POST' && path === '/api/locate') {
        const body = await readJson<{ name?: unknown; size?: unknown; lastModified?: unknown }>(req);
        if (typeof body.name !== 'string' || typeof body.size !== 'number' || typeof body.lastModified !== 'number') throw new HttpError(400, 'name, size and lastModified are required');
        return sendJson(res, { path: locate({ name: body.name, size: body.size, lastModified: body.lastModified }, recentDirs()) });
      }
      if (req.method === 'POST' && path === '/api/open') {
        const body = await readJson<{ path?: unknown }>(req);
        if (typeof body.path !== 'string' || !body.path.trim()) throw new HttpError(400, 'path is required');
        let doc: OpenDoc;
        try {
          doc = store.open(body.path.trim().replace(/^"(.*)"$/, '$1'));
        } catch (e) {
          throw new HttpError(404, (e as Error).message);
        }
        return sendJson(res, info(doc));
      }
      const m = /^\/api\/doc\/([0-9a-f]{8})(\/[a-z-]+)?(?:\/([a-z0-9]+))?$/.exec(path);
      if (m) {
        const doc = store.get(m[1]!);
        if (!doc) throw new HttpError(404, 'document is not open');
        const action = m[2] ?? '';
        if (req.method === 'GET' && action === '') return sendJson(res, info(doc));
        if (req.method === 'GET' && action === '/events') return streamEvents(req, res, doc);
        if (req.method === 'GET' && action === '/source' && m[3]) {
          // Raw content of one element (JSON data blocks for the data editor).
          if (!doc.session.has(m[3])) throw new HttpError(404, 'unknown element');
          const el = doc.session.element(m[3]);
          const outer = url.searchParams.get('outer') === '1';
          return sendJson(res, { text: doc.session.source.slice(outer ? el.start : el.inner.start, outer ? el.end : el.inner.end) });
        }
        if (req.method === 'GET' && action === '/code') {
          // The whole source as it is now (unsaved edits too), and where each element starts and ends in it.
          const s = doc.session;
          return sendJson(res, { source: s.source, ranges: s.elements.map((e, i) => [s.idAt(i), e.start, e.end]) });
        }
        if (req.method === 'GET' && action === '/spot' && m[3]) {
          // Where in the source the character a click landed on is written (child node and offset in it).
          if (!doc.session.has(m[3])) throw new HttpError(404, 'unknown element');
          const n = (name: string) => Math.max(0, Math.floor(Number(url.searchParams.get(name)) || 0));
          return sendJson(res, { spot: textSpot(doc.session.doc, doc.session.element(m[3]), n('child'), n('offset')) });
        }
        if (req.method === 'POST' && action === '/trace') {
          // Where does this script-drawn text come from? Candidates to write the change into.
          const body = await readJson<{ anchor?: string | null; old?: unknown; new?: unknown }>(req);
          if (typeof body.old !== 'string' || typeof body.new !== 'string') throw new HttpError(400, 'old and new text are required');
          const anchor = typeof body.anchor === 'string' && doc.session.has(body.anchor) ? body.anchor : null;
          return sendJson(res, { candidates: trace(doc.session, anchor, body.old, body.new) });
        }
        if (req.method === 'POST' && action === '/record') {
          // The data record behind a script-drawn item (e.g. {label, value} of a chart bar).
          const body = await readJson<{ anchor?: string | null; text?: unknown }>(req);
          if (typeof body.text !== 'string') throw new HttpError(400, 'text is required');
          const anchor = typeof body.anchor === 'string' && doc.session.has(body.anchor) ? body.anchor : null;
          return sendJson(res, { record: recordFor(doc.session, anchor, body.text) });
        }
        if (req.method === 'POST' && action === '/op') {
          // Ops can carry embedded images.
          const body = await readJson<{ op?: EditOp; coalesce?: string }>(req, 40 << 20);
          if (!body.op || typeof body.op !== 'object' || typeof body.op.kind !== 'string') throw new HttpError(400, 'op is required');
          const op = body.op;
          const s = doc.session;
          if (!s.has(op.id)) throw new HttpError(422, 'That element no longer exists. The view may be out of date.');
          const [target] = elementInfos(s, [s.element(op.id).index]);
          const label = target ? describe(target) : op.kind;
          return sendJson(res, run(doc, () => s.apply(op, { coalesce: body.coalesce, label, quote: target?.text ?? '' })));
        }
        if (req.method === 'POST' && action === '/undo') return sendJson(res, run(doc, () => doc.session.undo()));
        if (req.method === 'POST' && action === '/redo') return sendJson(res, run(doc, () => doc.session.redo()));
        if (req.method === 'POST' && action === '/save') {
          try { return sendJson(res, { state: doc.save() }); } catch (e) {
            if (e instanceof SaveError) throw new HttpError(e.status, e.message);
            throw e;
          }
        }
        if (req.method === 'POST' && action === '/discard') {
          doc.discard();
          return sendJson(res, { doc: info(doc) });
        }
        if (req.method === 'POST' && action === '/draft') {
          const body = await readJson<{ action?: unknown }>(req);
          if (body.action !== 'restore' && body.action !== 'drop') throw new HttpError(400, 'action must be restore or drop');
          doc.resolveDraft(body.action);
          return sendJson(res, { doc: info(doc) });
        }
        if (req.method === 'POST' && action === '/pick-save') {
          // Native "Save as" dialog; { supported: false } when there is none (then the UI asks for a path).
          if (picking) throw new HttpError(409, 'a file dialog is already open');
          picking = true;
          try {
            const suggested = doc.name.replace(/(\.html?)$/i, '-copy$1');
            const picked = await (opts.pickSaveFile ?? pickSaveFile)(doc.dir, suggested);
            return sendJson(res, { supported: picked !== undefined, path: picked ?? null });
          } finally {
            picking = false;
          }
        }
        if (req.method === 'POST' && action === '/save-as') {
          const body = await readJson<{ path?: unknown; overwrite?: unknown }>(req);
          if (typeof body.path !== 'string' || !body.path.trim()) throw new HttpError(400, 'path is required');
          try {
            const next = store.saveAs(doc, body.path.trim().replace(/^"(.*)"$/, '$1'), body.overwrite === true);
            return sendJson(res, { doc: info(next) });
          } catch (e) {
            if (e instanceof SaveError) throw new HttpError(e.status, e.message);
            throw e;
          }
        }
        if (req.method === 'POST' && action === '/resolve') {
          const body = await readJson<{ action?: unknown }>(req);
          if (body.action !== 'reload' && body.action !== 'reapply' && body.action !== 'keep') throw new HttpError(400, 'action must be reload, reapply or keep');
          const r = doc.resolve(body.action);
          doc.touch();
          return sendJson(res, { doc: info(doc), skipped: r.skipped });
        }
      }
      throw new HttpError(404, 'unknown API route');
    }

    if (path === '/studio') return redirect(res, `${STUDIO}${url.search}`);
    if (path.startsWith(STUDIO)) {
      if (vite) return vite.middlewares(req, res, () => { res.writeHead(404).end(); });
      if (!opts.clientDir || !existsSync(opts.clientDir)) {
        res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Editor UI is not built. Run `npm run build` or start with --dev.');
        return;
      }
      return sendStatic(res, opts.clientDir, path.slice(STUDIO.length), true);
    }
    // Everything else is the landing page; without a built one, go straight to the editor.
    if (!opts.siteDir || !existsSync(join(opts.siteDir, 'index.html'))) return redirect(res, STUDIO);
    return sendStatic(res, opts.siteDir, path.slice(1), false);
  }

  /** Server-sent events for one document: saves, outside changes, conflicts. */
  function streamEvents(req: IncomingMessage, res: ServerResponse, doc: OpenDoc): void {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    res.write('retry: 2000\n\n');
    sse.add(res);
    const send = (e: DocEvent) => res.write(`data: ${JSON.stringify(e)}\n\n`);
    const unsubscribe = doc.subscribe(send);
    const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
    req.on('close', () => { clearInterval(ping); unsubscribe(); sse.delete(res); });
  }

  return {
    server,
    uiOrigin,
    docOrigin,
    listen: () => new Promise((ok, fail) => {
      server.once('error', fail);
      // Loopback only. "localhost" may resolve to ::1, so listen on both stacks.
      server.listen(opts.port, '127.0.0.1', () => {
        const v6 = createServer((req, res) => server.emit('request', req, res));
        v6.on('error', () => { /* no IPv6 loopback: fine */ });
        v6.listen(opts.port, '::1');
        server.once('close', () => v6.close());
        ok();
      });
    }),
    close: async () => {
      for (const r of sse) r.end();
      store.closeAll();
      await vite?.close();
      await new Promise<void>((ok) => { server.close(() => ok()); server.closeAllConnections(); });
    },
  };
}

const STUDIO = '/studio/';

/** History label, same shape the UI uses: "p #2 · under “Results”". */
function describe(el: { tag: string; nth: number; heading: string }): string {
  return [el.tag + (el.nth ? ` #${el.nth}` : ''), el.heading && `under “${el.heading}”`].filter(Boolean).join(' · ');
}

export type { ElementId };

function redirect(res: ServerResponse, location: string): void {
  res.writeHead(302, { Location: location }).end();
}

/** A file from a built app folder; unknown paths fall back to its index.html when spa is set. */
function sendStatic(res: ServerResponse, dir: string, rel: string, spa: boolean): void {
  const root = resolve(dir);
  const file = normalize(join(root, decodeURIComponent(rel) || 'index.html'));
  const found = file.startsWith(root + sep) && existsSync(file) && statSync(file).isFile();
  if (found) return sendFile(res, file, {});
  if (spa || rel === '') return sendFile(res, join(root, 'index.html'), {});
  throw new HttpError(404, 'not found');
}

function sendJson(res: ServerResponse, data: unknown): void {
  res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

function sendFile(res: ServerResponse, file: string, { cors }: { cors?: boolean }): void {
  let body: Buffer;
  try {
    if (!statSync(file).isFile()) throw new Error('not a file');
    body = readFileSync(file);
  } catch {
    throw new HttpError(404, 'not found');
  }
  const headers: Record<string, string> = { 'Content-Type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream' };
  // Sandboxed documents have an opaque origin; fonts and module scripts need CORS to load.
  if (cors) headers['Access-Control-Allow-Origin'] = '*';
  res.writeHead(200, headers);
  res.end(body);
}

async function readJson<T>(req: IncomingMessage, limit?: number): Promise<T> {
  // JSON bodies force a CORS preflight, which a document page can never pass.
  if (!String(req.headers['content-type']).startsWith('application/json')) throw new HttpError(415, 'expected JSON');
  try {
    return JSON.parse(await readBody(req, limit)) as T;
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(400, 'invalid JSON');
  }
}

function readBody(req: IncomingMessage, limit = 1 << 20): Promise<string> {
  return new Promise((ok, fail) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > limit) { fail(new HttpError(413, 'body too large')); req.destroy(); }
      else chunks.push(c);
    });
    req.on('end', () => ok(Buffer.concat(chunks).toString('utf8')));
    req.on('error', fail);
  });
}
