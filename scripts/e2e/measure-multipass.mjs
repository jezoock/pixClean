// Quality and speed of the multi-pass grid on the e2e fixtures, engine only (no browser): the figures of the PR tables.
//
//   node scripts/e2e/measure-multipass.mjs [--json <out.json>]
//
// For each fixture (the non-uniform sprite with blur + noise + JPEG, the `-soft` one with blur + noise, the clean x8
// one), each tolerance (0.95, 0.75) and each mode (uniform, multi-pass lines, multi-pass free cells, keep-all and
// preserve-ratio), starting from the auto-detected grid as the editor does:
// - grid: columns x rows (preserve-ratio: inserted columns / rows);
// - edges: mean and largest distance (px) between the grid lines and the true ones (`sprite-truth.json`), the lines
//   inserted by preserve-ratio left out; when the counts differ, the distance of every line to the nearest one of the
//   other set;
// - exact: share of the 48 x 48 cells whose colour is the truth's (nearest truth colour, transparency included), when
//   the grid (without inserted lines) is 48 x 48;
// - centre: the same, read at the centre of every true cell, for a grid of any size (the clean x8 sprite has the same
//   48 x 48 map, with cells of 8 px);
// - mixed: `uncleanCells` (multi-pass) and the recount of `countUncleanCells` on the returned geometry (all modes);
// - ms: median time of 5 runs.
// Then the median time of 7 runs on a 512 x 512 resampling of the JPEG fixture (period 512 / 48).
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { createServer as createViteServer } from 'vite';

const root = resolve(fileURLToPath(import.meta.url), '../../..');
const fixturesDir = join(root, 'test/fixtures/e2e');
const args = process.argv.slice(2);
const jsonPath = args.includes('--json') ? resolve(args[args.indexOf('--json') + 1]) : undefined;

const vite = await createViteServer({ root, configFile: false, logLevel: 'error', appType: 'custom', server: { middlewareMode: true } });
const { countUncleanCells } = await vite.ssrLoadModule('/src/engine/multipass.ts');
const { getMetric } = await vite.ssrLoadModule('/src/engine/color-metric.ts');
const { processPixelArt } = await vite.ssrLoadModule('/src/engine/pipeline.ts');
const { autoDetectGrid } = await vite.ssrLoadModule('/src/engine/grid-detect.ts');

const truth = JSON.parse(await readFile(join(fixturesDir, 'sprite-truth.json'), 'utf8'));
const decode = async name => {
  const png = PNG.sync.read(await readFile(join(fixturesDir, name)));
  return { width: png.width, height: png.height, data: new Uint8ClampedArray(png.data) };
};
const x8 = Array.from({ length: truth.size + 1 }, (_, k) => 8 * k);
const fixtures = [
  { name: 'nonuniform (blur+noise+JPEG)', source: await decode('sprite-nonuniform.png'), edges: truth },
  { name: 'nonuniform-soft (blur+noise)', source: await decode('sprite-nonuniform-soft.png'), edges: truth },
  { name: 'uniform x8 (clean)', source: await decode('sprite-uniform.png'), edges: { xs: x8, ys: x8 } },
];

function edgeError(xs, ys, edges) {
  const errors = [];
  if (xs.length === edges.xs.length && ys.length === edges.ys.length) {
    xs.forEach((x, i) => errors.push(Math.abs(x - edges.xs[i])));
    ys.forEach((y, i) => errors.push(Math.abs(y - edges.ys[i])));
  } else {
    const nearest = (list, v) => Math.min(...list.map(e => Math.abs(e - v)));
    for (const [got, want] of [
      [xs, edges.xs],
      [ys, edges.ys],
    ]) {
      for (const v of want) errors.push(nearest(got, v));
      for (const v of got) errors.push(nearest(want, v));
    }
  }
  return { mean: errors.reduce((a, b) => a + b, 0) / errors.length, max: Math.max(...errors) };
}

function letterOf(data, i) {
  if (data[i + 3] < 128) return '.';
  let best = '';
  let bestDistance = Infinity;
  truth.colors.forEach(([r, g, b], k) => {
    const distance = (data[i] - r) ** 2 + (data[i + 1] - g) ** 2 + (data[i + 2] - b) ** 2;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = truth.colorLetters[k];
    }
  });
  return best;
}

/** The result without the copies of preserve-ratio. */
function withoutInserted(r) {
  const { insertedColumns, insertedRows } = r.grid;
  const keepX = [...Array(r.gridWidth).keys()].filter(x => !insertedColumns.includes(x));
  const keepY = [...Array(r.gridHeight).keys()].filter(y => !insertedRows.includes(y));
  const data = new Uint8ClampedArray(keepX.length * keepY.length * 4);
  keepY.forEach((y, j) => keepX.forEach((x, i) => data.set(r.image.data.subarray((y * r.gridWidth + x) * 4, (y * r.gridWidth + x) * 4 + 4), (j * keepX.length + i) * 4)));
  return {
    width: keepX.length,
    height: keepY.length,
    data,
    xs: r.grid.xs.filter((_, i) => !insertedColumns.includes(i)),
    ys: r.grid.ys.filter((_, i) => !insertedRows.includes(i)),
  };
}

function exactAccuracy(core) {
  if (core.width !== truth.size || core.height !== truth.size) return null;
  let good = 0;
  for (let y = 0; y < truth.size; y++) for (let x = 0; x < truth.size; x++) if (letterOf(core.data, (y * truth.size + x) * 4) === truth.map[y][x]) good++;
  return good / truth.size ** 2;
}

function centreAccuracy(r, edges) {
  const cellOf = (bounds, v) => Math.max(0, Math.min(bounds.length - 2, bounds.findIndex(b => b > v) - 1));
  let good = 0;
  for (let y = 0; y < truth.size; y++)
    for (let x = 0; x < truth.size; x++) {
      const gx = cellOf(r.grid.xs, (edges.xs[x] + edges.xs[x + 1]) / 2);
      const gy = cellOf(r.grid.ys, (edges.ys[y] + edges.ys[y + 1]) / 2);
      if (letterOf(r.image.data, (gy * r.gridWidth + gx) * 4) === truth.map[y][x]) good++;
    }
  return good / truth.size ** 2;
}

const percent = v => (v === null ? 'n/a' : `${(100 * v).toFixed(2)} %`);
const rows = [];
for (const { name, source, edges } of fixtures) {
  const { pixelSize, offsetX, offsetY } = autoDetectGrid(source);
  const metric = getMetric('redmean');
  for (const tolerance of [0.95, 0.75]) {
    for (const [mode, grid] of [
      ['uniform', { recompute: 'uniform' }],
      ['lines', { recompute: 'multipass', multipass: { adapt: 'lines', tolerance, extra: 'keep-all' } }],
      ['cells', { recompute: 'multipass', multipass: { adapt: 'cells', tolerance, extra: 'keep-all' } }],
      ['lines preserve-ratio', { recompute: 'multipass', multipass: { adapt: 'lines', tolerance, extra: 'preserve-ratio' } }],
      ['cells preserve-ratio', { recompute: 'multipass', multipass: { adapt: 'cells', tolerance, extra: 'preserve-ratio' } }],
    ]) {
      const times = [];
      let r;
      for (let i = 0; i < 5; i++) {
        const start = performance.now();
        r = processPixelArt(source, { pixelSize, offsetX, offsetY, grid });
        times.push(performance.now() - start);
      }
      times.sort((a, b) => a - b);
      const core = withoutInserted(r);
      const error = edgeError(core.xs, core.ys, edges);
      rows.push({
        fixture: name,
        tolerance,
        mode,
        grid: `${r.gridWidth}x${r.gridHeight}`,
        inserted: `${r.grid.insertedColumns.length}/${r.grid.insertedRows.length}`,
        edgeMean: Number(error.mean.toFixed(2)),
        edgeMax: error.max,
        exact: percent(exactAccuracy(core)),
        centre: percent(centreAccuracy(r, edges)),
        reported: r.grid.uncleanCells,
        recount: countUncleanCells(source, r.grid, tolerance, metric, 128),
        passes: r.grid.passes,
        ms: Math.round(times[2]),
      });
    }
  }
}
console.table(rows);

// 512 x 512: the JPEG fixture resampled (nearest), period 512 / 48, as in run-e2e.mjs.
const source = fixtures[0].source;
const big = new Uint8ClampedArray(512 * 512 * 4);
for (let y = 0; y < 512; y++)
  for (let x = 0; x < 512; x++) {
    const sx = Math.min(source.width - 1, Math.floor((x * source.width) / 512));
    const sy = Math.min(source.height - 1, Math.floor((y * source.height) / 512));
    big.set(source.data.subarray((sy * source.width + sx) * 4, (sy * source.width + sx) * 4 + 4), (y * 512 + x) * 4);
  }
const timing = {};
for (const [name, grid] of Object.entries({
  'uniform': { recompute: 'uniform' },
  'multipass lines keep-all': { recompute: 'multipass', multipass: { adapt: 'lines', extra: 'keep-all' } },
  'multipass lines preserve-ratio': { recompute: 'multipass', multipass: { adapt: 'lines', extra: 'preserve-ratio' } },
  'multipass cells keep-all': { recompute: 'multipass', multipass: { adapt: 'cells', extra: 'keep-all' } },
  'multipass cells preserve-ratio, 32 passes, 99%': { recompute: 'multipass', multipass: { adapt: 'cells', extra: 'preserve-ratio', maxPasses: 32, tolerance: 0.99 } },
})) {
  const runs = [];
  for (let i = 0; i < 7; i++) {
    const start = performance.now();
    processPixelArt({ width: 512, height: 512, data: big }, { pixelSize: 512 / 48, offsetX: 0, offsetY: 0, grid });
    runs.push(performance.now() - start);
  }
  runs.sort((a, b) => a - b);
  timing[name] = { median: Math.round(runs[3]), min: Math.round(runs[0]), max: Math.round(runs[6]) };
}
console.log('512 x 512 (ms):', JSON.stringify(timing));
if (jsonPath) await writeFile(jsonPath, `${JSON.stringify({ rows, timing512: timing }, null, 2)}\n`);
await vite.close();
