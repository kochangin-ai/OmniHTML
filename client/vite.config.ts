import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  // Served by the OmniHTML server under /studio/ (the landing page owns /).
  base: '/studio/',
  plugins: [react()],
});
