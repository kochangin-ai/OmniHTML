import { defineConfig } from 'vite';

export default defineConfig({
  // Relative asset paths so the build works from any sub-path (e.g. GitHub Pages).
  base: './',
  // The hero chunk (Three.js) is lazy-loaded after first paint.
  build: { chunkSizeWarningLimit: 600 },
});
