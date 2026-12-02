// Bundle the extension and copy in the editor it serves: the built client and SDK (npm run build).
// --open: then start VS Code with it (Extension Development Host).
import { spawn } from 'node:child_process';
import { cpSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'esbuild';

const here = import.meta.dirname;
const root = join(here, '..');
const dist = join(here, 'dist');

for (const need of [join(root, 'client', 'dist', 'index.html'), join(root, 'sdk', 'dist', 'omni-sdk.js')]) {
  if (!existsSync(need)) {
    console.error(`${need} is missing. Run \`npm run build\` first.`);
    process.exit(1);
  }
}

rmSync(dist, { recursive: true, force: true });
const node = { bundle: true, platform: 'node', format: 'cjs', target: 'node22', logLevel: 'info' } as const;
await build({
  ...node,
  entryPoints: [join(here, 'src', 'extension.ts')],
  outfile: join(dist, 'extension.js'),
  // vite: only the app's --dev mode loads it.
  external: ['vscode', 'vite'],
  sourcemap: true,
});
cpSync(join(root, 'client', 'dist'), join(dist, 'client'), { recursive: true });
cpSync(join(root, 'sdk', 'dist', 'omni-sdk.js'), join(dist, 'omni-sdk.js'));

if (process.argv.includes('--open')) {
  // `code` is a .cmd on Windows: run it through the shell, with the path quoted.
  spawn(`code --extensionDevelopmentPath="${here}"`, { shell: true, stdio: 'ignore', detached: true }).unref();
}
