import type { Config } from '@stencil/core';
import { sass } from '@stencil/sass';

export const config: Config = {
  namespace: 'pixelclean',
  srcDir: 'src',
  // The Stencil build compiles the components only (tsconfig.build.json): the engine and its tests are type-checked by
  // `npm run typecheck` and run by Vitest.
  tsconfig: 'tsconfig.build.json',
  // Compile only the dot-stash components the editor renders (imported in its files), not the whole collection.
  excludeUnusedDependencies: true,
  outputTargets: [
    // Lazy loader (dist/, loader/) and the Stencil collection (dist/collection/) for other Stencil projects.
    {
      type: 'dist',
      esmLoaderPath: '../loader',
    },
    // One standalone module per component (dist/components/<tag>.js), for hosts built with a bundler (Vite, webpack…).
    {
      type: 'dist-custom-elements',
      customElementsExportBehavior: 'default',
      externalRuntime: true,
      generateTypeDeclarations: true,
    },
    // Generated readme next to each component (properties, events, custom properties, dependencies).
    {
      type: 'docs-readme',
      footer: '',
    },
    // The development page (src/index.html), served by `npm start` and used by the browser tests.
    {
      type: 'www',
      serviceWorker: null,
    },
  ],
  plugins: [
    sass({
      // Load path for the dot-stash SCSS engine (`@use 'dot-stash/scss/engine'`): @stencil/sass compiles with the legacy
      // Sass API, which has no `pkg:` importer.
      includePaths: ['node_modules'],
      silenceDeprecations: ['legacy-js-api'],
    }),
  ],
};
