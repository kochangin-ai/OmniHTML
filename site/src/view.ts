// Hero ⇄ manifesto state machine. Works with or without the WebGL hero.
import type { Hero } from './hero.ts';
import { $, prefersReducedMotion } from './util.ts';

export type ViewState = 'hero' | 'opening' | 'manifesto' | 'closing';

export interface View {
  open(): void;
  close(): void;
  setHero(h: Hero): void;
  readonly state: ViewState;
}

export function createView(): View {
  const manifesto = $('#manifesto');
  const back = $('#backBtn');
  const heroUI = $('#heroUI');
  let hero: Hero | null = null;
  let state: ViewState = 'hero';

  const focusSoon = (el: HTMLElement | null) => { setTimeout(() => el?.focus({ preventScroll: true }), 30); };

  function open(): void {
    if (state !== 'hero') return;
    state = 'opening';
    window.scrollTo({ top: 0, behavior: 'instant' });
    document.body.classList.add('is-manifesto');
    manifesto.hidden = false;
    manifesto.scrollTop = 0;
    heroUI.inert = true;
    requestAnimationFrame(() => manifesto.classList.add('is-visible'));
    const done = () => {
      state = 'manifesto';
      back.hidden = false;
      hero?.showBack(true);
      focusSoon(document.querySelector<HTMLElement>('#manifestoTitle'));
    };
    if (hero && !prefersReducedMotion()) hero.shatter(done);
    else { hero?.fade(true); setTimeout(done, 260); }
  }

  function close(): void {
    if (state !== 'manifesto') return;
    state = 'closing';
    hero?.showBack(false);
    back.hidden = true;
    manifesto.classList.remove('is-visible');
    const done = () => {
      state = 'hero';
      manifesto.hidden = true;
      heroUI.inert = false;
      document.body.classList.remove('is-manifesto');
      focusSoon(document.querySelector<HTMLElement>('[data-slot="cta2"]'));
    };
    if (hero && !prefersReducedMotion()) hero.assemble(done);
    else { hero?.fade(false); setTimeout(done, 280); }
  }

  return {
    open, close,
    setHero(h) { hero = h; },
    get state() { return state; },
  };
}
