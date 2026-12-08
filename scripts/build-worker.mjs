// Bundles the worker entry (and the engine it uses) into one self-contained module, dist/worker/engine.worker.js
// (`pixelclean/worker`). Run after `stencil build` (which empties dist/), by `npm run build`.
//
// The client resolves its default worker as `./worker/engine.worker.js` next to the module that holds it, and Stencil
// puts that module in several places: copy the worker next to each.
import { cpSync } from 'node:fs';
import { build } from 'vite';

await build({
  configFile: false,
  logLevel: 'warn',
  publicDir: false,
  build: {
    outDir: 'dist/worker',
    emptyOutDir: true,
    minify: true,
    target: 'es2022',
    lib: { entry: 'src/worker/engine.worker.ts', formats: ['es'], fileName: () => 'engine.worker.js' },
  },
});

for (const dir of ['dist/esm', 'dist/components', 'dist/pixelclean', 'www/build']) cpSync('dist/worker', `${dir}/worker`, { recursive: true });
