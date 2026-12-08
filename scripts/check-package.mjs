// Packs the package and checks the archive (`npm run check:package`, after `npm run build`). The pack skips the prepack
// build (--ignore-scripts): dist/ must already be built. The checks:
//   - every target of `exports` (and `main`, `module`, `types`, `collection`) matches a file of the archive;
//   - the entry points a host loads are in the archive;
//   - no test, fixture, source file (except the theme) or development folder is in the archive.
// Like `npm pack`, the archive is written to the package root (*.tgz is git-ignored).
import { execSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

if (!existsSync('dist/index.js')) {
  console.error('dist/ is not built: run `npm run build` before `npm run check:package`.');
  process.exit(1);
}

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const [info] = JSON.parse(execSync('npm pack --ignore-scripts --json', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }));
const packed = info.files.map(file => file.path);
const problems = [];

const escapeRegExp = text => text.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
const toRegExp = target => new RegExp(`^${target.replace(/^\.\//, '').split('*').map(escapeRegExp).join('.*')}$`);
const resolves = target => packed.some(path => toRegExp(target).test(path));

// 1. Every export target (and the top-level path fields) resolves to a packed file.
const targets = value => (typeof value === 'string' ? [value] : Object.values(value ?? {}).flatMap(targets));
const pathFields = ['main', 'module', 'types', 'collection', 'collection:main'].filter(key => pkg[key]).map(key => pkg[key]);
for (const target of [...targets(pkg.exports), ...pathFields.map(path => `./${path}`)]) {
  if (!resolves(target)) problems.push(`no file of the archive matches "${target}" (exports or path field)`);
}

// 2. The entry points documented in the README.
const required = [
  'package.json',
  'README.md',
  'CHANGELOG.md',
  'dist/index.js',
  'dist/index.cjs.js',
  'dist/types/index.d.ts',
  'dist/components/index.js',
  'dist/components/pc-editor.js',
  'dist/engine/index.js',
  'dist/worker/engine.worker.js',
  'loader/index.js',
  'loader/index.cjs.js',
  'src/themes/pixelclean/index.scss',
];
for (const path of required) {
  if (!packed.includes(path)) problems.push(`missing entry point: ${path}`);
}

// 3. Nothing that is not shipped: tests, fixtures, the source (but the theme), the development folders.
const forbidden = [
  [/(^|\/)(__tests__|__fixtures__|fixtures?|tests?)\//, 'a test or fixture folder'],
  [/\.(spec|test)\.[^/]+$/, 'a test file'],
  [/^src\/(?!themes\/)/, 'a source file outside src/themes/'],
  [/^(www|\.stencil|node_modules|scripts|test)\//, 'a development folder'],
];
for (const path of packed) {
  const found = forbidden.find(([pattern]) => pattern.test(path));
  if (found) problems.push(`${found[1]} is in the archive: ${path}`);
}

if (problems.length > 0) {
  for (const problem of problems) console.error(`- ${problem}`);
  console.error(`check:package failed: ${problems.length} problem(s) in ${info.filename}.`);
  process.exit(1);
}

console.log(`${info.filename}: ${packed.length} files, ${(info.size / 1024).toFixed(1)} KiB. Package contents OK.`);
