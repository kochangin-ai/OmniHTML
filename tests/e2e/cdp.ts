// Minimal Chrome DevTools Protocol driver for E2E scenarios. No dependencies.
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Every suite saves its screenshots under .e2e/, and any of them may run first (CI runs only those a
// change needs): the folder is made here, in the one module they all load.
mkdirSync(join(import.meta.dirname, '..', '..', '.e2e'), { recursive: true });

const CANDIDATES = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
];

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class Browser {
  #proc: ChildProcess;
  #profile: string;
  #ws!: WebSocket;
  #id = 0;
  #pending = new Map<number, (m: { result?: unknown; error?: { message: string } }) => void>();
  readonly errors: string[] = [];

  private constructor(proc: ChildProcess, profile: string) {
    this.#proc = proc;
    this.#profile = profile;
  }

  static async launch(port = 9335): Promise<Browser> {
    const chrome = CANDIDATES.find((p) => p && existsSync(p));
    if (!chrome) throw new Error('Chrome not found; set CHROME_PATH');
    const profile = mkdtempSync(join(tmpdir(), 'omni-e2e-'));
    const proc = spawn(chrome, [
      '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
      '--no-first-run', '--no-sandbox', '--window-size=1280,900', 'about:blank',
    ], { stdio: 'ignore' });
    const b = new Browser(proc, profile);
    type Target = { type: string; webSocketDebuggerUrl: string };
    let target: Target | undefined;
    // A fresh CI machine can take well over 10 seconds to bring Chrome up the first time.
    for (let i = 0; i < 300 && !target; i++) {
      await sleep(200);
      try {
        const list = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as Target[];
        target = list.find((t) => t.type === 'page');
      } catch { /* not up yet */ }
    }
    if (!target) throw new Error('Chrome did not expose a page target');
    await b.#connect(target.webSocketDebuggerUrl);
    return b;
  }

  async #connect(url: string): Promise<void> {
    this.#ws = new WebSocket(url);
    await new Promise((r) => this.#ws.addEventListener('open', r, { once: true }));
    this.#ws.addEventListener('message', (e) => {
      const m = JSON.parse(String(e.data));
      if (m.id) this.#pending.get(m.id)?.(m);
      if (m.method === 'Runtime.exceptionThrown') this.errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    });
    await this.send('Runtime.enable');
    await this.send('Page.enable');
  }

  send<T = unknown>(method: string, params: object = {}, sessionId?: string): Promise<T> {
    const id = ++this.#id;
    return new Promise((resolve, reject) => {
      this.#pending.set(id, (m) => {
        this.#pending.delete(id);
        if (m.error) reject(new Error(`${method}: ${m.error.message}`));
        else resolve(m.result as T);
      });
      this.#ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }

  async eval<T>(expression: string): Promise<T> {
    const r = await this.send<{ result: { value: T } }>('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    return r.result.value;
  }

  /**
   * Evaluate inside an iframe that runs in its own process (the document being edited), found by its URL.
   * Commands in `first` (emulation, say) go to that frame just before, and end with the evaluation.
   */
  async evalInFrame<T>(urlPart: string, expression: string, first: [string, object][] = []): Promise<T> {
    const { targetInfos } = await this.send<{ targetInfos: { targetId: string; type: string; url: string }[] }>('Target.getTargets');
    const target = targetInfos.find((t) => t.type === 'iframe' && t.url.includes(urlPart));
    if (!target) throw new Error(`no frame at ${urlPart}`);
    const { sessionId } = await this.send<{ sessionId: string }>('Target.attachToTarget', { targetId: target.targetId, flatten: true });
    try {
      for (const [method, params] of first) await this.send(method, params, sessionId);
      const r = await this.send<{ result: { value: T } }>('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
      return r.result.value;
    } finally {
      await this.send('Target.detachFromTarget', { sessionId }).catch(() => undefined);
    }
  }

  async goto(url: string): Promise<void> {
    this.errors.length = 0;
    await this.send('Page.navigate', { url });
    for (let i = 0; i < 50; i++) {
      if ((await this.eval<string>('document.readyState')) === 'complete') return;
      await sleep(100);
    }
  }

  async screenshot(): Promise<Buffer> {
    const r = await this.send<{ data: string }>('Page.captureScreenshot', { format: 'png' });
    return Buffer.from(r.data, 'base64');
  }

  close(): void {
    this.#ws?.close();
    this.#proc.kill();
    try { rmSync(this.#profile, { recursive: true, force: true }); } catch { /* Chrome may still hold files */ }
  }
}
