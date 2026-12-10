// Multi-pass grid on the realistic fixtures of the end-to-end pass (test/fixtures/e2e, scripts/e2e/make-fixtures.mjs):
// a 48 x 48 sprite upscaled with source pixels of 6 to 8 px, blurred and noised (`-soft`), plus JPEG-like artefacts (the
// plain one), and the same sprite cleanly upscaled x8. `sprite-truth.json` holds the real cell edges and the 48 x 48 map.
// The starting grid is the auto-detected one, as in the editor.
import { readFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { REDMEAN_METRIC } from './color-metric';
import { autoDetectGrid } from './grid-detect';
import { countUncleanCells } from './multipass';
import { processPixelArt } from './pipeline';
import type { GridAdapt, GridExtra, PixelBuffer, ProcessResult } from './types';

interface Truth {
  size: number;
  xs: number[];
  ys: number[];
  colors: [number, number, number][];
  colorLetters: string[];
  map: string[];
}

const fixtureUrl = (name: string): URL => new URL(`../../test/fixtures/e2e/${name}`, import.meta.url);
const truth = JSON.parse(readFileSync(fixtureUrl('sprite-truth.json'), 'utf8')) as Truth;

function load(name: string): PixelBuffer {
  const png = PNG.sync.read(readFileSync(fixtureUrl(name)));
  return { width: png.width, height: png.height, data: new Uint8ClampedArray(png.data) };
}

const DEGRADED = load('sprite-nonuniform.png');
const SOFT = load('sprite-nonuniform-soft.png');
const CLEAN = load('sprite-uniform.png');
const NON_UNIFORM = [
  ['soft (blur, noise)', SOFT],
  ['degraded (blur, noise, JPEG)', DEGRADED],
] as const;

function run(source: PixelBuffer, adapt: GridAdapt | 'uniform', tolerance = 0.95, extra: GridExtra = 'keep-all'): ProcessResult {
  const { pixelSize, offsetX, offsetY } = autoDetectGrid(source);
  const grid = adapt === 'uniform' ? { recompute: 'uniform' as const } : { recompute: 'multipass' as const, multipass: { adapt, tolerance, extra } };
  return processPixelArt(source, { pixelSize, offsetX, offsetY, grid });
}

/** Mean and largest distance (px) between the result's edges and the true ones (both axes, outer edges included). */
function edgeError(r: ProcessResult): { mean: number; max: number } {
  expect(r.grid.xs.length).toBe(truth.xs.length);
  expect(r.grid.ys.length).toBe(truth.ys.length);
  const errors = [...r.grid.xs.map((x, i) => Math.abs(x - truth.xs[i])), ...r.grid.ys.map((y, i) => Math.abs(y - truth.ys[i]))];
  return { mean: errors.reduce((a, b) => a + b, 0) / errors.length, max: Math.max(...errors) };
}

/** The truth letter of an RGBA colour: '.' when transparent, else the nearest colour of the truth's palette. */
function letterOf(data: ArrayLike<number>, i: number): string {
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

/** Share of the 48 x 48 cells whose output colour is the truth's (nearest truth colour, transparency included). */
function accuracy(r: ProcessResult): number {
  expect([r.gridWidth, r.gridHeight]).toEqual([truth.size, truth.size]);
  let good = 0;
  for (let y = 0; y < truth.size; y++) for (let x = 0; x < truth.size; x++) if (letterOf(r.image.data, (y * truth.size + x) * 4) === truth.map[y][x]) good++;
  return good / truth.size ** 2;
}

/** Same, read at the centre of every true cell, for a grid of any size (the uniform grid cannot be 48 x 48 here). */
function centreAccuracy(r: ProcessResult): number {
  const cellOf = (bounds: number[], v: number): number => Math.max(0, Math.min(bounds.length - 2, bounds.findIndex(b => b > v) - 1));
  let good = 0;
  for (let y = 0; y < truth.size; y++) {
    for (let x = 0; x < truth.size; x++) {
      const gx = cellOf(r.grid.xs, (truth.xs[x] + truth.xs[x + 1]) / 2);
      const gy = cellOf(r.grid.ys, (truth.ys[y] + truth.ys[y + 1]) / 2);
      if (letterOf(r.image.data, (gy * r.gridWidth + gx) * 4) === truth.map[y][x]) good++;
    }
  }
  return good / truth.size ** 2;
}

const recount = (source: PixelBuffer, r: ProcessResult, tolerance: number): number => countUncleanCells(source, r.grid, tolerance, REDMEAN_METRIC, 128);

describe('multi-pass grid on the e2e fixtures: grid size and edges', () => {
  it('the uniform grid cannot fit these images (one pixel size for columns of 6 to 8 px)', () => {
    expect([run(DEGRADED, 'uniform').gridWidth, run(DEGRADED, 'uniform').gridHeight]).toEqual([47, 48]);
    expect([run(SOFT, 'uniform').gridWidth, run(SOFT, 'uniform').gridHeight]).toEqual([48, 50]);
  });

  for (const [name, source] of NON_UNIFORM) {
    it(`finds the 48 x 48 grid of the ${name} image, its edges within 2 px of the true ones (mean under 0.25 px)`, () => {
      for (const adapt of ['lines', 'cells'] as const) {
        const r = run(source, adapt);
        expect([r.gridWidth, r.gridHeight]).toEqual([48, 48]);
        expect(r.grid).toMatchObject({ insertedColumns: [], insertedRows: [] });
        const { mean, max } = edgeError(r);
        expect(mean).toBeLessThan(0.25);
        expect(max).toBeLessThanOrEqual(2);
      }
    });
  }

  it('gets the same lines from any reasonable starting pixel size and offsets', () => {
    for (const [, source] of NON_UNIFORM) {
      const reference = run(source, 'lines').grid;
      for (const [pixelSize, offsetX, offsetY] of [
        [6.3, 0, 0],
        [7, 3, 5],
        [7.5, 0, 0],
        [8, 2, 1],
      ]) {
        const r = processPixelArt(source, { pixelSize, offsetX, offsetY, grid: { recompute: 'multipass' } });
        expect(r.grid.xs).toEqual(reference.xs);
        expect(r.grid.ys).toEqual(reference.ys);
      }
    }
  });

  it('finds the exact x8 grid of the clean sprite, every cell clean', () => {
    for (const adapt of ['lines', 'cells'] as const) {
      const r = run(CLEAN, adapt);
      expect(r.grid.xs).toEqual(Array.from({ length: 49 }, (_, k) => 8 * k));
      expect(r.grid.ys).toEqual(r.grid.xs);
      expect(r.grid.uncleanCells).toBe(0);
    }
  });
});

describe('multi-pass grid on the e2e fixtures: fidelity', () => {
  it('reproduces the 48 x 48 map of the soft image (at least 99.5 % of the cells)', () => {
    for (const adapt of ['lines', 'cells'] as const) expect(accuracy(run(SOFT, adapt))).toBeGreaterThanOrEqual(0.995);
  });

  it('reproduces at least 98.5 % of the map of the JPEG image (the rest: outline and pupil, two near-identical darks)', () => {
    for (const adapt of ['lines', 'cells'] as const) expect(accuracy(run(DEGRADED, adapt))).toBeGreaterThanOrEqual(0.985);
  });

  it('is more faithful than the uniform grid, cell centre by cell centre', () => {
    for (const [, source] of NON_UNIFORM) {
      const uniform = centreAccuracy(run(source, 'uniform'));
      for (const adapt of ['lines', 'cells'] as const) expect(centreAccuracy(run(source, adapt))).toBeGreaterThan(uniform);
    }
  });
});

describe('multi-pass grid on the e2e fixtures: mixed cells', () => {
  it('counts no cell of the true geometry as mixed (blur fringe, noise and JPEG do not count)', () => {
    for (const [, source] of NON_UNIFORM) {
      for (const tolerance of [0.95, 0.75]) expect(countUncleanCells(source, { xs: truth.xs, ys: truth.ys, cells: null }, tolerance, REDMEAN_METRIC, 128)).toBe(0);
    }
  });

  it('counts a 1 px overflow: the true geometry with its inner columns shifted by 1 px', () => {
    for (const [, source] of NON_UNIFORM) {
      const xs = truth.xs.map((x, i) => (i === 0 || i === truth.size ? x : x + 1));
      expect(countUncleanCells(source, { xs, ys: truth.ys, cells: null }, 0.95, REDMEAN_METRIC, 128)).toBeGreaterThan(150);
    }
  });

  it('leaves at most one mixed cell at 0.95 (none with free cells), where the uniform grid leaves hundreds', () => {
    for (const [, source] of NON_UNIFORM) {
      expect(recount(source, run(source, 'uniform'), 0.95)).toBeGreaterThan(250);
      expect(run(source, 'lines').grid.uncleanCells).toBeLessThanOrEqual(1);
      expect(run(source, 'cells').grid.uncleanCells).toBe(0);
      expect(run(source, 'lines', 0.75).grid.uncleanCells).toBe(0);
    }
  });

  it('reports exactly the recount on the final geometry, preserve-ratio duplicates included', () => {
    for (const source of [SOFT, DEGRADED, CLEAN]) {
      for (const adapt of ['lines', 'cells'] as const) {
        for (const extra of ['keep-all', 'preserve-ratio'] as const) {
          for (const tolerance of [0.95, 0.75]) {
            const r = run(source, adapt, tolerance, extra);
            expect(r.grid.uncleanCells).toBe(recount(source, r, tolerance));
          }
        }
      }
    }
  });
});

describe('multi-pass grid on the e2e fixtures: preserve-ratio', () => {
  it('adds the rows the source ratio asks for, and nothing else', () => {
    for (const [, source] of NON_UNIFORM) {
      const keep = run(source, 'lines');
      const r = run(source, 'lines', 0.95, 'preserve-ratio');
      // 332 x 342 px: 48 columns want round(48 * 342 / 332) = 49 rows.
      expect([r.gridWidth, r.gridHeight]).toEqual([48, Math.round((48 * source.height) / source.width)]);
      expect(r.grid.insertedColumns).toEqual([]);
      expect(r.grid.insertedRows.length).toBe(r.gridHeight - keep.gridHeight);
      // Without the inserted lines, the grid is the keep-all one.
      expect(r.grid.ys.filter((_, i) => !r.grid.insertedRows.includes(i))).toEqual(keep.grid.ys);
      expect(r.grid.xs).toEqual(keep.grid.xs);
      // Every inserted row copies the row above it.
      for (const row of r.grid.insertedRows) {
        const at = (y: number): number[] => Array.from(r.indices.subarray(y * r.gridWidth, (y + 1) * r.gridWidth));
        expect(at(row)).toEqual(at(row - 1));
      }
    }
  });

  it('inserts nothing when the grid found already has the source ratio', () => {
    for (const adapt of ['lines', 'cells'] as const) {
      const r = run(CLEAN, adapt, 0.95, 'preserve-ratio');
      expect([r.gridWidth, r.gridHeight]).toEqual([48, 48]);
      expect(r.grid).toMatchObject({ insertedColumns: [], insertedRows: [] });
    }
  });
});
