import { defineConfig } from 'vite';

// One classic script, no imports: it is injected into arbitrary documents.
export default defineConfig({
  build: {
    lib: { entry: 'src/index.ts', formats: ['iife'], name: 'OmniSdk', fileName: () => 'omni-sdk.js' },
    outDir: 'dist',
    emptyOutDir: true,
    minify: true,
  },
});
