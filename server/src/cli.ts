// omnihtml [file.html] [--port 5317] [--dev] [--no-open]
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { createApp } from './app.ts';

const ROOT = join(import.meta.dirname, '..', '..');

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    port: { type: 'string', default: '5317' },
    dev: { type: 'boolean', default: false },
    'no-open': { type: 'boolean', default: false },
  },
});

const sdkFile = join(ROOT, 'sdk', 'dist', 'omni-sdk.js');
if (!existsSync(sdkFile)) {
  console.error('SDK bundle missing. Run `npm run build:sdk` first.');
  process.exit(1);
}

const port = Number(values.port);
const app = await createApp({
  port,
  sdkFile,
  clientDir: join(ROOT, 'client', 'dist'),
  siteDir: join(ROOT, 'site', 'dist'),
  dev: values.dev ? { clientRoot: join(ROOT, 'client') } : undefined,
});
await app.listen();

const file = positionals[0] ? resolve(positionals[0]) : null;
const url = file ? `${app.uiOrigin}/studio/?open=${encodeURIComponent(file)}` : `${app.uiOrigin}/studio/`;
console.log(`OmniHTML ${values.dev ? '(dev) ' : ''}studio → ${url}`);
console.log(`         landing → ${app.uiOrigin}/`);

if (!values['no-open']) openBrowser(url);

function openBrowser(target: string): void {
  const [cmd, args] =
    process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', target]]
    : process.platform === 'darwin' ? ['open', [target]]
    : ['xdg-open', [target]];
  spawn(cmd, args as string[], { stdio: 'ignore', detached: true }).on('error', () => { /* print-only is fine */ }).unref();
}

for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => { void app.close().then(() => process.exit(0)); });
