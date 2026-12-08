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
    // The demo pages, served by `npm start` and used by the browser tests: the standalone editor (src/index.html) and a
    // simulated host that opens it as a plugin (src/host.html, demo/host-app.js), with dot-stash for the host's own ds-modal.
    {
      type: 'www',
      serviceWorker: null,
      copy: [
        { src: 'host.html' },
        { src: '../demo/host-app.js', dest: 'host-app.js' },
        { src: '../demo/host.css', dest: 'host.css' },
        { src: '../node_modules/dot-stash/dist/dot-stash', dest: 'dot-stash' },
        { src: '../node_modules/dot-stash/dist/css/default.css', dest: 'dot-stash/default.css' },
      ],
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
