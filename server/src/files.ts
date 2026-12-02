// Ways to find a document on disk: an in-app folder listing, a native "Open"
// dialog, and locating a file the browser only knows by name/size/time (drag and drop).
import { execFile } from 'node:child_process';
import { existsSync, readdirSync, statSync, type Dirent } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, parse, resolve } from 'node:path';
import type { BrowseResult, Place } from '@omnihtml/shared';

const HTML = /\.html?$/i;
const SKIP_DIR = /^(\.|node_modules$|AppData$|Library$|\$Recycle\.Bin$|System Volume Information$)/;

export function places(recentDirs: string[]): Place[] {
  const home = homedir();
  const out: Place[] = [
    { label: 'Home', path: home },
    { label: 'Desktop', path: join(home, 'Desktop') },
    { label: 'Documents', path: join(home, 'Documents') },
    { label: 'Downloads', path: join(home, 'Downloads') },
    { label: 'Server folder', path: process.cwd() },
    ...recentDirs.map((d) => ({ label: basename(d) || d, path: d, recent: true })),
  ];
  const seen = new Set<string>();
  return out.filter((p) => {
    const key = resolve(p.path).toLowerCase();
    if (seen.has(key) || !isDir(p.path)) return false;
    seen.add(key);
    return true;
  });
}

/** Subfolders and HTML files of one folder. Other files are not listed. */
export function browse(dir: string, recentDirs: string[]): BrowseResult {
  const abs = resolve(dir);
  let entries: Dirent[];
  try {
    entries = readdirSync(abs, { withFileTypes: true });
  } catch (e) {
    throw new Error(`cannot read folder: ${(e as Error).message}`);
  }
  const list: BrowseResult['entries'] = [];
  for (const e of entries) {
    if (e.name.startsWith('.')) continue;
    const path = join(abs, e.name);
    if (e.isDirectory()) list.push({ name: e.name, path, kind: 'dir' });
    else if (e.isFile() && HTML.test(e.name)) {
      try {
        const st = statSync(path);
        list.push({ name: e.name, path, kind: 'html', size: st.size, mtime: st.mtimeMs });
      } catch { /* vanished */ }
    }
  }
  list.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name, undefined, { numeric: true }) : a.kind === 'dir' ? -1 : 1));
  const parent = dirname(abs);
  return { dir: abs, parent: parent === abs ? null : parent, root: parse(abs).root, entries: list, places: places(recentDirs) };
}

/**
 * Find a dropped file. The browser gives only name, size and modification time,
 * so search likely folders (recent ones first) for a file matching all three.
 */
export function locate(file: { name: string; size: number; lastModified: number }, recentDirs: string[], budget = 40_000): string | null {
  if (!HTML.test(file.name) || file.name.includes('/') || file.name.includes('\\')) return null;
  const home = homedir();
  const roots = [...recentDirs, process.cwd(), join(home, 'Desktop'), join(home, 'Downloads'), join(home, 'Documents'), home];
  const visited = new Set<string>();
  const matches = (path: string) => {
    try {
      const st = statSync(path);
      return st.isFile() && st.size === file.size && Math.abs(st.mtimeMs - file.lastModified) < 2000;
    } catch {
      return false;
    }
  };
  // Breadth-first per root, so shallow matches win and deep trees cannot starve the search.
  for (const root of roots) {
    const queue: [string, number][] = [[resolve(root), 0]];
    while (queue.length && budget > 0) {
      const [dir, depth] = queue.shift()!;
      const key = dir.toLowerCase();
      if (visited.has(key)) continue;
      visited.add(key);
      const candidate = join(dir, file.name);
      if (matches(candidate)) return candidate;
      if (depth >= 5) continue;
      let entries: Dirent[];
      try { entries = readdirSync(dir, { withFileTypes: true }); } catch { continue; }
      budget -= entries.length;
      for (const e of entries) if (e.isDirectory() && !SKIP_DIR.test(e.name)) queue.push([join(dir, e.name), depth + 1]);
    }
  }
  return null;
}

/** Native "Open file" dialog on the machine running the server. null = cancelled; undefined = no dialog available. */
export function pickFile(startDir: string | null): Promise<string | null | undefined> {
  const start = startDir && isDir(startDir) ? startDir : join(homedir(), 'Desktop');
  if (process.platform === 'win32') {
    const ps = [
      '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
      'Add-Type -AssemblyName System.Windows.Forms',
      // An invisible topmost owner keeps the dialog in front of the browser.
      '$owner = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false; WindowState = "Minimized" }',
      '$d = New-Object System.Windows.Forms.OpenFileDialog',
      '$d.Title = "Open HTML — OmniHTML"',
      '$d.Filter = "HTML files (*.html;*.htm)|*.html;*.htm|All files (*.*)|*.*"',
      `$d.InitialDirectory = ${psString(start)}`,
      'if ($d.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { $d.FileName }',
    ].join('; ');
    return run('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-Command', ps]);
  }
  if (process.platform === 'darwin') {
    const script = `POSIX path of (choose file with prompt "Open HTML — OmniHTML" of type {"public.html"} default location (POSIX file ${JSON.stringify(start)}))`;
    return run('osascript', ['-e', script]);
  }
  return run('zenity', ['--file-selection', '--title=Open HTML — OmniHTML', `--filename=${start}/`, '--file-filter=HTML | *.html *.htm']);
}

/** Native "Save as" dialog. Overwriting is confirmed by the dialog itself. null = cancelled; undefined = none available. */
export function pickSaveFile(startDir: string | null, name: string): Promise<string | null | undefined> {
  const start = startDir && isDir(startDir) ? startDir : join(homedir(), 'Desktop');
  if (process.platform === 'win32') {
    const ps = [
      '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
      'Add-Type -AssemblyName System.Windows.Forms',
      '$owner = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false; WindowState = "Minimized" }',
      '$d = New-Object System.Windows.Forms.SaveFileDialog',
      '$d.Title = "Save as — OmniHTML"',
      '$d.Filter = "HTML files (*.html;*.htm)|*.html;*.htm"',
      '$d.OverwritePrompt = $true',
      `$d.InitialDirectory = ${psString(start)}`,
      `$d.FileName = ${psString(name)}`,
      'if ($d.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { $d.FileName }',
    ].join('; ');
    return run('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-Command', ps]);
  }
  if (process.platform === 'darwin') {
    const script = `POSIX path of (choose file name with prompt "Save as — OmniHTML" default name ${JSON.stringify(name)} default location (POSIX file ${JSON.stringify(start)}))`;
    return run('osascript', ['-e', script]);
  }
  return run('zenity', ['--file-selection', '--save', '--confirm-overwrite', '--title=Save as — OmniHTML', `--filename=${join(start, name)}`]);
}

const psString = (s: string) => `'${s.replace(/'/g, "''")}'`;

function run(cmd: string, args: string[]): Promise<string | null | undefined> {
  return new Promise((ok) => {
    execFile(cmd, args, { timeout: 10 * 60_000, windowsHide: true, encoding: 'utf8' }, (err, stdout) => {
      const out = stdout.trim();
      if (out) return ok(out);
      // Missing tool → no dialog; non-zero exit with no output → user cancelled.
      ok(err && (err as NodeJS.ErrnoException).code === 'ENOENT' ? undefined : null);
    });
  });
}

function isDir(p: string): boolean {
  try { return existsSync(p) && statSync(p).isDirectory(); } catch { return false; }
}
