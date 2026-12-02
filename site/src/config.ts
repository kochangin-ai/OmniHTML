export const CONFIG: Record<'repoUrl' | 'studioUrl', string> = {
  repoUrl: 'https://github.com/kochangin-ai/OmniHTML',
  /** Public site: the "run it locally" steps. */
  studioUrl: '#start',
};

/** Where the real editor lives when this site is served by the local OmniHTML server. */
export const LOCAL_STUDIO_URL = '/studio/';

export type ConfigKey = keyof typeof CONFIG;

export const C = { orange: '#E44D26', bright: '#F16529', black: '#0A0A0A', white: '#F2F1EB', charcoal: '#1B1B1B' } as const;
export const DISPLAY = '"Space Grotesk", "Arial Narrow", Arial, sans-serif';
export const UI = 'Inter, system-ui, sans-serif';
export const MONO = 'ui-monospace, Consolas, monospace';
export const COPY = {
  support: 'The Universal Visual Canvas & DOM Patch Engine for AI Agents.',
  motto: 'AI generates. Humans refine. HTML connects everything.',
  cta1: 'Open Studio ↗',
  cta2: 'Read the Manifesto →',
  tag: 'BUILD / CODE / CREATE / ANYWHERE',
  code: '<main data-eid="e-01"> … </main>',
} as const;
