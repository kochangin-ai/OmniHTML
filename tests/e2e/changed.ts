// Runs the e2e suites needed since the given commit, or all of them without one or when git can't
// compare against it. --local: what changed since the last push, uncommitted and new files included.
// One failing suite doesn't stop the others.
// Run: npm run e2e:changed -- <commit>   ·   npm run check (locally)
import { execFileSync, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { SUITES, suitesFor } from './suites.ts';

const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const lines = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean);

/** Where the last push left this branch: its upstream, else origin/main, else the last commit. */
function pushed(): string {
  for (const ref of ['@{upstream}', 'origin/main']) {
    try { return git('merge-base', 'HEAD', ref); } catch { /* no such ref here */ }
  }
  return 'HEAD';
}

function needed(arg: string | undefined): string[] {
  if (!arg) return SUITES;
  try {
    if (arg !== '--local') return suitesFor(lines(git('diff', '--name-only', arg, 'HEAD')));
    return suitesFor([...lines(git('diff', '--name-only', pushed())), ...lines(git('ls-files', '--others', '--exclude-standard'))]);
  } catch {
    return SUITES;
  }
}

const suites = needed(process.argv[2]);
console.log(`e2e: ${suites.join(', ') || 'nothing to run'}`);

// GitHub folds each suite's output; a terminal gets a line per suite instead.
const ci = !!process.env.GITHUB_ACTIONS;
const results = suites.map((suite) => {
  console.log(ci ? `::group::${suite}` : `\n── ${suite}`);
  const t0 = Date.now();
  const { status } = spawnSync(process.execPath, [join(import.meta.dirname, `${suite}.ts`)], { stdio: 'inherit' });
  if (ci) console.log('::endgroup::');
  return { suite, ok: status === 0, seconds: Math.round((Date.now() - t0) / 1000) };
});

if (!ci && results.length) console.log(`\n${results.map((r) => `${r.ok ? 'ok  ' : 'FAIL'} ${r.suite} (${r.seconds}s)`).join('\n')}`);
const failed = results.filter((r) => !r.ok).map((r) => r.suite);
if (failed.length) {
  console.error(`e2e failed: ${failed.join(', ')}`);
  process.exit(1);
}
