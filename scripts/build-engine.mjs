// Bundles the engine (src/engine, DOM-free) into one ES module, dist/engine/index.js (`pixelclean/engine`). Run after
// `stencil build` (which empties dist/), by `npm run build`. Its typings come from Stencil's type declarations, in
// dist/types/engine/.
import { build } from 'vite';

await build({
  configFile: false,
  logLevel: 'warn',
  publicDir: false,
  build: {
    outDir: 'dist/engine',
    emptyOutDir: true,
    minify: true,
    target: 'es2022',
    lib: { entry: 'src/engine/index.ts', formats: ['es'], fileName: () => 'index.js' },
  },
});
