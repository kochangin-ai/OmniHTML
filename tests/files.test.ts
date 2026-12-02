import { mkdirSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp, DocStore } from '@omnihtml/server';
import { browse, locate } from '../server/src/files.ts';

const root = mkdtempSync(join(tmpdir(), 'omni-files-'));
mkdirSync(join(root, 'reports', 'q3', 'charts'), { recursive: true });
mkdirSync(join(root, 'node_modules', 'pkg'), { recursive: true });
writeFileSync(join(root, 'a.html'), '<p>a</p>');
writeFileSync(join(root, 'notes.txt'), 'not html');
writeFileSync(join(root, '.hidden.html'), '<p>hidden</p>');
writeFileSync(join(root, 'reports', 'q3', 'charts', 'deep.html'), '<p>deep</p>');
writeFileSync(join(root, 'node_modules', 'pkg', 'deep.html'), '<p>decoy</p>');
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('browse', () => {
  it('lists folders first, then HTML files only', () => {
    const r = browse(root, []);
    expect(r.entries.map((e) => `${e.kind}:${e.name}`)).toEqual(['dir:node_modules', 'dir:reports', 'html:a.html']);
    expect(r.parent).not.toBeNull();
    expect(r.places.some((p) => p.label === 'Home')).toBe(true);
  });

  it('fails clearly for a missing folder', () => {
    expect(() => browse(join(root, 'nope'), [])).toThrow(/cannot read folder/);
  });
});

describe('locate', () => {
  const deep = join(root, 'reports', 'q3', 'charts', 'deep.html');
  const st = statSync(deep);

  it('finds a dropped file by name, size and time', () => {
    expect(locate({ name: 'deep.html', size: st.size, lastModified: st.mtimeMs }, [root])).toBe(deep);
  });

  it('does not match a different file with the same name', () => {
    utimesSync(join(root, 'node_modules', 'pkg', 'deep.html'), st.atime, st.mtime);
    expect(locate({ name: 'deep.html', size: st.size + 1, lastModified: st.mtimeMs }, [root])).toBeNull();
  });

  it('rejects names that are not plain HTML file names', () => {
    expect(locate({ name: '../a.html', size: 1, lastModified: 0 }, [root])).toBeNull();
    expect(locate({ name: 'notes.txt', size: 8, lastModified: 0 }, [root])).toBeNull();
  });
});

describe('file APIs', () => {
  it('browse, pick and locate over HTTP', async () => {
    const picked: (string | null)[] = [];
    const app = await createApp({
      port: 5391,
      store: new DocStore(join(root, '.state')),
      sdkFile: join(root, 'a.html'),
      pickFile: async (start) => { picked.push(start); return join(root, 'a.html'); },
    });
    await app.listen();
    try {
      const json = (path: string, body?: unknown) => fetch(`${app.uiOrigin}${path}`, body === undefined ? {} : {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      }).then(async (r) => ({ status: r.status, body: await r.json() }));

      const b = await json(`/api/browse?dir=${encodeURIComponent(root)}`);
      expect(b.status).toBe(200);
      expect(b.body.entries.map((e: { name: string }) => e.name)).toContain('a.html');

      const p = await json('/api/pick', { startDir: root });
      expect(p.body).toEqual({ supported: true, path: join(root, 'a.html') });
      expect(picked).toEqual([root]);

      const deep = statSync(join(root, 'reports', 'q3', 'charts', 'deep.html'));
      await json('/api/open', { path: join(root, 'a.html') }); // makes root a recent folder
      const l = await json('/api/locate', { name: 'deep.html', size: deep.size, lastModified: deep.mtimeMs });
      expect(l.body.path).toBe(join(root, 'reports', 'q3', 'charts', 'deep.html'));

      // Form posts (no preflight) are refused.
      const form = await fetch(`${app.uiOrigin}/api/pick`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{}' });
      expect(form.status).toBe(415);
    } finally {
      await app.close();
    }
  });

  it('serves a document\'s folder only to whoever holds its render URL', async () => {
    const app = await createApp({ port: 5392, store: new DocStore(join(root, '.state-render')), sdkFile: join(root, 'a.html') });
    await app.listen();
    try {
      const open = (path: string) => fetch(`${app.uiOrigin}/api/open`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path }),
      }).then((r) => r.json());
      const a = await open(join(root, 'a.html'));
      const deep = await open(join(root, 'reports', 'q3', 'charts', 'deep.html'));
      const folder = a.renderUrl.slice(0, a.renderUrl.lastIndexOf('/'));

      expect(folder).not.toContain(a.docId);
      expect(deep.renderUrl).not.toContain(folder);
      expect((await fetch(a.renderUrl)).status).toBe(200);
      const sibling = await fetch(`${folder}/notes.txt`);
      expect(await sibling.text()).toBe('not html');

      // The id comes from the path, so it proves nothing.
      expect((await fetch(`${app.docOrigin}/doc/${a.docId}/notes.txt`)).status).toBe(404);
      expect((await fetch(`${app.docOrigin}/doc/${'0'.repeat(32)}/notes.txt`)).status).toBe(404);
      expect((await fetch(`${folder}/..%2f${encodeURIComponent(root.split(/[\\/]/).pop()!)}x`)).status).toBe(403);
    } finally {
      await app.close();
    }
  });
});
