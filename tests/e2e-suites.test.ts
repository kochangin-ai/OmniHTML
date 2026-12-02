import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SUITES, suitesFor } from './e2e/suites.ts';

describe('the e2e suites a change needs', () => {
  it('takes the quick core when the shared code changes', () => {
    for (const file of ['client/src/App.tsx', 'sdk/src/index.ts', 'shared/src/index.ts', 'server/src/app.ts', 'client/src/editor.css']) {
      expect(suitesFor([file])).toEqual(['smoke', 'edit']);
    }
  });

  it('takes the suite that owns a file', () => {
    expect(suitesFor(['client/src/Handles.tsx'])).toEqual(['shape']);
    expect(suitesFor(['client/src/table.ts'])).toEqual(['power']);
    expect(suitesFor(['server/src/trace.ts'])).toEqual(['live', 'responsive']);
    expect(suitesFor(['shared/src/responsive.ts'])).toEqual(['shape', 'width', 'responsive']);
    expect(suitesFor(['fixtures/real/q3-report.html'])).toEqual(['smoke', 'app']);
    expect(suitesFor(['vscode/src/webview.ts'])).toEqual(['embed']);
  });

  it('takes a suite when its own test changes', () => {
    expect(suitesFor(['tests/e2e/sweep.ts'])).toEqual(['sweep']);
  });

  it('takes nothing for what no suite runs', () => {
    expect(suitesFor(['README.md', 'tests/sweep.test.ts', 'site/src/main.tsx', 'package.json'])).toEqual([]);
  });

  it('takes everything when the way the suites run changes', () => {
    for (const file of ['tests/e2e/cdp.ts', 'tests/e2e/changed.ts', 'tests/e2e/suites.ts', 'package-lock.json', '.github/workflows/ci.yml']) {
      expect(suitesFor(['README.md', file])).toEqual(SUITES);
    }
  });

  it('adds up what several files need, once each', () => {
    expect(suitesFor(['tests/e2e/sweep.ts', 'client/src/App.tsx', 'sdk/src/index.ts'])).toEqual(['smoke', 'edit', 'sweep']);
  });

  it('skips a suite that was deleted', () => {
    expect(suitesFor(['tests/e2e/gone.ts'])).toEqual([]);
  });

  it('knows every suite in the folder', () => {
    const helpers = ['cdp.ts', 'changed.ts', 'suites.ts'];
    const files = readdirSync(join(import.meta.dirname, 'e2e')).filter((f) => !helpers.includes(f));
    expect(files.toSorted()).toEqual(SUITES.map((suite) => `${suite}.ts`).toSorted());
  });
});
