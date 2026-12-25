import { defineConfig } from 'vite';

export default defineConfig({
  base: './', // works on any path: GitHub Pages serves the site from /VerSlicer/
  build: { target: 'es2022', chunkSizeWarningLimit: 1200 },
  worker: { format: 'es' },
});
