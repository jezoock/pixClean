import { describe, expect, it } from 'vitest';
import { processPixelArt } from '../../engine';
import type { GridGeometry, PixelBuffer, Rgb } from '../../engine';
import { bandAt, cellAt, cellRect, isIrregular, meanBand, nearestBand, nearestCell, placeGridImage, visibleBounds } from './grid-geometry';
import { gridImageOf } from './pixel-buffer';

const geometry = (overrides: Partial<GridGeometry> = {}): GridGeometry => ({
  kind: 'lines',
  xs: [2, 7, 13, 20],
  ys: [0, 6, 13],
  cells: null,
  insertedColumns: [],
  insertedRows: [],
  passes: 2,
  uncleanCells: 0,
  ...overrides,
});

const COLORS: Rgb[] = [
  [220, 40, 40],
  [40, 170, 60],
  [40, 70, 220],
  [240, 220, 50],
  [30, 30, 40],
  [235, 235, 235],
];

/** A sprite whose logical pixels are `widths` x `heights` source pixels (not all the same size), its colours `color(gx, gy)`. */
function variableSprite(widths: number[], heights: number[], color: (gx: number, gy: number) => Rgb, shift: (gy: number) => number = () => 0): PixelBuffer {
  const width = widths.reduce((a, b) => a + b, 0);
  const height = heights.reduce((a, b) => a + b, 0);
  const data = new Uint8ClampedArray(width * height * 4);
  let y0 = 0;
  heights.forEach((h, gy) => {
    let x0 = shift(gy);
    widths.forEach((w, gx) => {
      const [r, g, b] = color(gx, gy);
      for (let y = y0; y < y0 + h; y++) for (let x = Math.max(0, x0); x < Math.min(width, x0 + w); x++) data.set([r, g, b, 255], (y * width + x) * 4);
      x0 += w;
    });
    // The strip a shifted row leaves on its left takes the colour of its first pixel.
    for (let y = y0; y < y0 + h; y++) for (let x = 0; x < shift(gy); x++) data.set([...color(0, gy), 255], (y * width + x) * 4);
    y0 += h;
  });
  return { width, height, data };
}

const pixel = (buffer: PixelBuffer, x: number, y: number) => Array.from(buffer.data.subarray((y * buffer.width + x) * 4, (y * buffer.width + x) * 4 + 4));

describe('bandAt / nearestBand', () => {
  const bounds = [2, 7, 7, 13, 20];

  it('finds the band of a value by binary search, skipping empty bands', () => {
    expect(bandAt(bounds, 2)).toBe(0);
    expect(bandAt(bounds, 6.99)).toBe(0);
    // [7, 7) is empty: 7 belongs to the band after it.
    expect(bandAt(bounds, 7)).toBe(2);
    expect(bandAt(bounds, 12.5)).toBe(2);
    expect(bandAt(bounds, 13)).toBe(3);
    expect(bandAt(bounds, 19.9)).toBe(3);
  });

  it('is -1 outside the bounds (or without a band)', () => {
    expect(bandAt(bounds, 1.99)).toBe(-1);
    expect(bandAt(bounds, 20)).toBe(-1);
    expect(bandAt(bounds, Number.NaN)).toBe(-1);
    expect(bandAt([3], 3)).toBe(-1);
    expect(bandAt([], 0)).toBe(-1);
  });

  it('agrees with a linear scan on every value', () => {
    const xs = [0, 5, 11, 18, 18, 24, 31, 36];
    for (let x = -2; x < 40; x += 0.5) {
      const linear = x < xs[0] || x >= xs[xs.length - 1] ? -1 : xs.findIndex((start, k) => k < xs.length - 1 && start <= x && x < xs[k + 1]);
      expect(bandAt(xs, x)).toBe(linear);
    }
  });

  it('clamps to the first or last band outside', () => {
    expect(nearestBand(bounds, -10)).toBe(0);
    expect(nearestBand(bounds, 99)).toBe(3);
    expect(nearestBand(bounds, 8)).toBe(2);
    expect(nearestBand([1], 0)).toBe(-1);
  });
});

describe('cells of a multi-pass grid', () => {
  it('only takes the multi-pass kinds', () => {
    expect(isIrregular(geometry())).toBe(true);
    expect(isIrregular(geometry({ kind: 'cells' }))).toBe(true);
    expect(isIrregular(geometry({ kind: 'uniform' }))).toBe(false);
    expect(isIrregular(geometry({ xs: [0] }))).toBe(false);
    expect(isIrregular(null)).toBe(false);
  });

  it('maps a point to its column and row (lines)', () => {
    const g = geometry();
    expect(cellAt(g, { x: 2, y: 0 })).toEqual({ x: 0, y: 0 });
    expect(cellAt(g, { x: 12.9, y: 6 })).toEqual({ x: 1, y: 1 });
    expect(cellAt(g, { x: 19.5, y: 12.5 })).toEqual({ x: 2, y: 1 });
    expect(cellAt(g, { x: 1, y: 3 })).toBeNull();
    expect(cellAt(g, { x: 20, y: 3 })).toBeNull();
    expect(cellRect(g, 1, 1)).toEqual({ x0: 7, y0: 6, x1: 13, y1: 13 });
    expect(nearestCell(g, { x: 50, y: -3 })).toEqual({ x: 2, y: 0 });
  });

  it('maps a point to the free cell painted last over it', () => {
    // 2 x 1 lattice [0, 4, 8] x [0, 4]; the second cell's rectangle reaches 1 px into the first one.
    const g = geometry({ kind: 'cells', xs: [0, 4, 8], ys: [0, 4], cells: Int32Array.from([0, 0, 4, 4, 3, 0, 9, 4]) });
    expect(cellAt(g, { x: 2, y: 1 })).toEqual({ x: 0, y: 0 });
    expect(cellAt(g, { x: 3.5, y: 1 })).toEqual({ x: 1, y: 0 });
    // Outside the lattice but inside a rectangle.
    expect(cellAt(g, { x: 8.5, y: 1 })).toEqual({ x: 1, y: 0 });
    expect(cellAt(g, { x: 9, y: 1 })).toBeNull();
    expect(cellRect(g, 1, 0)).toEqual({ x0: 3, y0: 0, x1: 9, y1: 4 });
  });

  it('lists the visible bounds, without duplicates, and none when too dense', () => {
    expect(visibleBounds([0, 5, 5, 11, 18], 4, 12)).toEqual([5, 11]);
    expect(visibleBounds([0, 1, 2, 3], 0, 3, 3)).toEqual([]);
    expect(meanBand([0, 5, 11, 18])).toBe(6);
    expect(meanBand([3])).toBe(0);
  });
});

describe('placeGridImage', () => {
  it('paints every cell on its span, transparent outside the grid', () => {
    const image: PixelBuffer = { width: 2, height: 1, data: Uint8ClampedArray.from([255, 0, 0, 255, 0, 0, 255, 255]) };
    const placed = placeGridImage(image, geometry({ xs: [1, 3, 6], ys: [0, 2] }), 7, 3);
    expect([placed.width, placed.height]).toEqual([7, 3]);
    expect(pixel(placed, 0, 0)).toEqual([0, 0, 0, 0]);
    expect(pixel(placed, 1, 0)).toEqual([255, 0, 0, 255]);
    expect(pixel(placed, 2, 1)).toEqual([255, 0, 0, 255]);
    expect(pixel(placed, 3, 0)).toEqual([0, 0, 255, 255]);
    expect(pixel(placed, 5, 1)).toEqual([0, 0, 255, 255]);
    expect(pixel(placed, 6, 0)).toEqual([0, 0, 0, 0]);
    expect(pixel(placed, 3, 2)).toEqual([0, 0, 0, 0]);
  });

  it('paints free cells over the lattice in row-major order', () => {
    const image: PixelBuffer = { width: 2, height: 1, data: Uint8ClampedArray.from([255, 0, 0, 255, 0, 0, 255, 255]) };
    const placed = placeGridImage(image, geometry({ kind: 'cells', xs: [0, 4, 8], ys: [0, 4], cells: Int32Array.from([0, 0, 4, 4, 3, 0, 9, 4]) }), 10, 4);
    expect(pixel(placed, 2, 0)).toEqual([255, 0, 0, 255]);
    expect(pixel(placed, 3, 0)).toEqual([0, 0, 255, 255]);
    expect(pixel(placed, 8, 3)).toEqual([0, 0, 255, 255]);
    expect(pixel(placed, 9, 3)).toEqual([0, 0, 0, 0]);
  });
});

describe('with a real multi-pass result', () => {
  const widths = [5, 6, 7, 5, 6, 7, 5, 6, 7, 5];
  const heights = [6, 7, 5, 6, 7, 5, 6, 7];
  const color = (gx: number, gy: number): Rgb => COLORS[(gx * 2 + gy * 3) % COLORS.length];

  for (const adapt of ['lines', 'cells'] as const) {
    it(`maps every source pixel to the cell of its colour (${adapt})`, () => {
      const source = variableSprite(widths, heights, color);
      const result = processPixelArt(source, { pixelSize: 6, maxColors: COLORS.length, grid: { recompute: 'multipass', multipass: { adapt } } });
      expect(result.grid.kind).toBe(adapt);
      expect(result.grid.uncleanCells).toBe(0);
      const image = gridImageOf(result);
      const { xs, ys } = result.grid;
      // The whole sprite but a partial edge cell, which the grid does not sample.
      expect(xs[xs.length - 1] - xs[0]).toBeGreaterThan(source.width - 6);
      expect(ys[ys.length - 1] - ys[0]).toBeGreaterThan(source.height - 6);
      for (let y = ys[0]; y < ys[ys.length - 1]; y++) {
        for (let x = xs[0]; x < xs[xs.length - 1]; x++) {
          const cell = cellAt(result.grid, { x: x + 0.5, y: y + 0.5 });
          expect(cell).not.toBeNull();
          expect(pixel(image, cell!.x, cell!.y)).toEqual(pixel(source, x, y));
        }
      }
    });
  }

  it('places the result exactly where the engine renders it in source mode', () => {
    // Rows of the bottom half shifted by 2 px: free cells are needed.
    const source = variableSprite([6, 6, 6, 6, 6, 6], [6, 6, 6, 6, 6, 6], color, gy => (gy >= 3 ? 2 : 0));
    const options = { pixelSize: 6, maxColors: COLORS.length, grid: { recompute: 'multipass' as const, multipass: { adapt: 'cells' as const } } };
    const result = processPixelArt(source, options);
    const rendered = processPixelArt(source, { ...options, output: { mode: 'source', scale: 1 } }).image;
    const placed = placeGridImage(gridImageOf(result), result.grid, source.width, source.height);
    const { xs, ys } = result.grid;
    // Inside the grid (the engine extends the edge cells to the border; the view leaves that strip empty).
    for (let y = ys[0]; y < ys[ys.length - 1]; y++) for (let x = xs[0]; x < xs[xs.length - 1]; x++) expect(pixel(placed, x, y)).toEqual(pixel(rendered, x, y));
  });
});
