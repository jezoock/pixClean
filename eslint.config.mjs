// @ts-check
import eslint from '@eslint/js';
import { defineConfig } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig(
  {
    // Build outputs, and the typings Stencil generates.
    ignores: ['dist/', 'loader/', 'www/', 'demo-dist/', '.stencil/', 'node_modules/', 'coverage/', 'test-results/', 'src/components.d.ts'],
  },
  eslint.configs.recommended,
  tseslint.configs.recommended,
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: {
      globals: globals.browser,
    },
  },
  {
    // `h` is the JSX factory of Stencil (tsconfig.json `jsxFactory`): the compiled JSX calls it.
    files: ['src/**/*.tsx'],
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { varsIgnorePattern: '^h$' }],
    },
  },
  {
    // Configuration files, the build and release scripts, and the browser tests: run by Node.
    files: ['*.mjs', '*.mts', '*.ts', 'scripts/**/*.mjs', 'test/**/*.{js,mjs,ts}'],
    languageOptions: {
      globals: globals.node,
    },
  },
  {
    // The demo pages (demo/), run in the browser; demo/vite.config.mjs runs in Node.
    files: ['demo/**/*.js'],
    languageOptions: {
      globals: globals.browser,
    },
  },
  {
    files: ['demo/**/*.mjs'],
    languageOptions: {
      globals: globals.node,
    },
  },
  {
    // The browser tests and the e2e driver also run functions in the page (page.evaluate()), and the fixtures are pages.
    files: ['test/browser/**/*.{js,mjs,ts}', 'scripts/e2e/run-e2e.mjs'],
    languageOptions: {
      globals: { ...globals.node, ...globals.browser },
    },
  },
);
