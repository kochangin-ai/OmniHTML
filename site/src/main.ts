// OmniHTML — HTML is the new Black.
// The WebGL hero is a progressive enhancement: every piece of content and every control
// lives in the DOM. The hero module (and Three.js with it) loads on demand.
import './style.css';
import { CONFIG, LOCAL_STUDIO_URL, type ConfigKey } from './config.ts';
import { initStudio } from './studio.ts';
import { $, $$, root } from './util.ts';
import { createView } from './view.ts';

const applyConfig = () => $$<HTMLAnchorElement>('[data-config-href]').forEach((a) => {
  const key = a.dataset.configHref as ConfigKey;
  if (key in CONFIG) a.href = CONFIG[key];
});
applyConfig();
void detectLocalStudio();

/** Served by the local OmniHTML server? Then "Open Studio" goes to the real editor. */
async function detectLocalStudio(): Promise<void> {
  if (!['localhost', '127.0.0.1'].includes(location.hostname)) return;
  try {
    const res = await fetch('/api/recent', { headers: { Accept: 'application/json' } });
    if (!res.ok || !res.headers.get('content-type')?.includes('json')) return;
  } catch {
    return;
  }
  CONFIG.studioUrl = LOCAL_STUDIO_URL;
  applyConfig();
  $$('[data-local-only]').forEach((el) => { el.hidden = false; });
}

const nav = $('#nav');
const onScroll = () => nav.classList.toggle('is-solid', window.scrollY > 40);
addEventListener('scroll', onScroll, { passive: true });
onScroll();

document.querySelector('#eidToggle')?.addEventListener('click', (e) => {
  const btn = e.currentTarget as HTMLElement;
  const on = btn.getAttribute('aria-pressed') !== 'true';
  btn.setAttribute('aria-pressed', String(on));
  $('#htmlPanel').classList.toggle('show-eid', on);
});

const view = createView();
$$('[data-action="manifesto"]').forEach((b) => b.addEventListener('click', () => view.open()));
$('#backBtn').addEventListener('click', () => view.close());
addEventListener('keydown', (e) => { if (e.key === 'Escape' && view.state === 'manifesto') view.close(); });

initStudio();
void bootHero();

async function bootHero(): Promise<void> {
  try {
    if (!hasWebGL()) throw new Error('WebGL unavailable');
    const [{ createHero }] = await Promise.all([import('./hero.ts'), loadFonts()]);
    root.classList.add('has-webgl');
    view.setHero(createHero());
  } catch (err) {
    console.warn('[OmniHTML] static hero:', (err as Error).message);
    root.classList.remove('has-webgl');
    root.classList.add('no-webgl');
    $('#backBtn').classList.add('is-plain');
  }
}

function hasWebGL(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch { return false; }
}

async function loadFonts(): Promise<void> {
  if (!document.fonts) return;
  const wanted = ['700 100px "Space Grotesk"', '500 20px "Space Grotesk"', '500 20px Inter', '600 20px Inter'];
  await Promise.race([
    Promise.all(wanted.map((f) => document.fonts.load(f).catch(() => null))),
    new Promise((r) => setTimeout(r, 2500)),
  ]);
}
