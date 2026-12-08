// The demo app (`npm run demo`, `npm run demo:build`): the two pages, built by Vite from the custom elements of the
// package (dist/components/: run `npm run build` first), as a host application does.
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const root = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  root,
  base: './',
  build: {
    outDir: resolve(root, '../demo-dist'),
    emptyOutDir: true,
    target: 'es2022',
    rollupOptions: { input: { index: resolve(root, 'index.html'), host: resolve(root, 'host.html') } },
  },
});
