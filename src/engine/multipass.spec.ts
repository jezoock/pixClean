import { describe, expect, it } from 'vitest';
import { REDMEAN_METRIC } from './color-metric';
import { countUncleanCells, ratioTarget } from './multipass';
import { DEFAULT_GRID_OPTIONS, DEFAULT_MULTIPASS_OPTIONS, DEFAULT_OPTIONS, LIMITS, normalizeOptions } from './options';
import { processPixelArt } from './pipeline';
import { addNoise, gaussianBlur, getPixel, makeBuffer, seededRandom, setPixel } from './test-helpers';
import type { EngineOptionsInput, GridGeometry, MultipassOptions, PixelBuffer, ProcessResult, Rgb } from './types';

/** Well-separated colours, so that every logical pixel differs clearly from a neighbour of another colour. */
const COLORS: Rgb[] = [
  [220, 40, 40],
  [40, 170, 60],
  [40, 70, 220],
  [240, 220, 50],
  [30, 30, 40],
  [235, 235, 235],
];

/** A logical image of `cols x rows` colour indices (reproducible), no two horizontal or vertical neighbours equal. */
function logicalIndices(cols: number, rows: number, seed: number): number[][] {
  const rand = seededRandom(seed);
  const grid: number[][] = [];
  for (let y = 0; y < rows; y++) {
    const row: number[] = [];
    for (let x = 0; x < cols; x++) {
      let c: number;
      do c = Math.floor(rand() * COLORS.length);
      while ((x > 0 && c === row[x - 1]) || (y > 0 && c === grid[y - 1][x]));
      row.push(c);
    }
    grid.push(row);
  }
  return grid;
}

/** Cumulative boundaries of a list of sizes: `[0, s0, s0 + s1, ...]`. */
const boundsOf = (sizes: number[]): number[] => sizes.reduce((acc, s) => [...acc, acc[acc.length - 1] + s], [0]);

/** Sizes cycling through `cycle`, `count` of them. */
const cycled = (cycle: number[], count: number): number[] => Array.from({ length: count }, (_, i) => cycle[i % cycle.length]);

/** Renders logical colours with explicit source sizes per column and per row (nearest-neighbour, non-uniform). */
function renderVariable(logical: number[][], widths: number[], heights: number[]): PixelBuffer {
  const xs = boundsOf(widths);
  const ys = boundsOf(heights);
  const out = makeBuffer(xs[xs.length - 1], ys[ys.length - 1]);
  for (let gy = 0; gy < heights.length; gy++) {
    for (let gx = 0; gx < widths.length; gx++) {
      const [r, g, b] = COLORS[logical[gy][gx]];
      for (let y = ys[gy]; y < ys[gy + 1]; y++) for (let x = xs[gx]; x < xs[gx + 1]; x++) setPixel(out, x, y, [r, g, b, 255]);
    }
  }
  return out;
}

/** The colour a cell renders to. */
function cellRgb(r: ProcessResult, gx: number, gy: number): Rgb | null {
  const idx = r.indices[gy * r.gridWidth + gx];
  return idx < 0 ? null : r.palette[idx].rgb;
}

const near = (a: Rgb | null, b: Rgb, tolerance = 24): boolean => a !== null && a.every((v, i) => Math.abs(v - b[i]) <= tolerance);

const unclean = (source: PixelBuffer, geometry: Pick<GridGeometry, 'xs' | 'ys' | 'cells'>, tolerance = 0.95): number =>
  countUncleanCells(source, geometry, tolerance, REDMEAN_METRIC, 128);

const multipass = (multipassOptions: Partial<MultipassOptions> = {}, rest: EngineOptionsInput = {}): EngineOptionsInput => ({
  maxColors: COLORS.length,
  ...rest,
  grid: { recompute: 'multipass', multipass: multipassOptions },
});

// 12 x 12 logical pixels, columns 5/6/7 px wide and rows 6/7/5 px tall: 72 x 72, average period 6.
const LOGICAL = logicalIndices(12, 12, 7);
const WIDTHS = cycled([5, 6, 7], 12);
const HEIGHTS = cycled([6, 7, 5], 12);
const TRUE_XS = boundsOf(WIDTHS);
const TRUE_YS = boundsOf(HEIGHTS);
const CRISP = renderVariable(LOGICAL, WIDTHS, HEIGHTS);
/** Anti-aliased edges (a light blur) and +/-6 noise on every channel. */
const SOFT = addNoise(gaussianBlur(CRISP, 0.5), 6, 11);

describe('grid options (v5 -> v6 migration)', () => {
  it('defaults to the uniform grid, i.e. the v5 behaviour', () => {
    expect(DEFAULT_GRID_OPTIONS).toEqual({ recompute: 'uniform', wholePixels: false, multipass: { adapt: 'lines', tolerance: 0.95, maxPasses: 6, extra: 'keep-all' } });
    expect(DEFAULT_OPTIONS.grid).toEqual(DEFAULT_GRID_OPTIONS);
    expect(DEFAULT_MULTIPASS_OPTIONS).toBe(DEFAULT_GRID_OPTIONS.multipass);
    expect(Object.isFrozen(DEFAULT_GRID_OPTIONS)).toBe(true);
    expect(Object.isFrozen(DEFAULT_MULTIPASS_OPTIONS)).toBe(true);
  });

  it('adds the default group to v5 (and older) options, keeping the rest', () => {
    const v5 = { version: 5, pixelSize: 6, offsetX: 2, maxColors: 9, cleanup: { pixelPerfect: true }, output: { mode: 'source' as const, scale: 2 } };
    const o = normalizeOptions(v5);
    expect(o.version).toBe(7);
    expect(o.grid).toEqual(DEFAULT_GRID_OPTIONS);
    expect(o).toEqual({ ...normalizeOptions({ ...v5, version: 7 }), grid: DEFAULT_GRID_OPTIONS });
    expect(o.pixelSize).toBe(6);
    expect(o.cleanup.pixelPerfect).toBe(true);
    expect(normalizeOptions({ version: 1 }).grid).toEqual(DEFAULT_GRID_OPTIONS);
    expect(normalizeOptions({ version: 4, maxColors: 3 }).grid).toEqual(DEFAULT_GRID_OPTIONS);
  });

  it('accepts every value and falls back to the defaults for anything else', () => {
    const o = normalizeOptions({ grid: { recompute: 'multipass', multipass: { adapt: 'cells', tolerance: 0.8, maxPasses: 3, extra: 'preserve-ratio' } } });
    expect(o.grid).toEqual({ recompute: 'multipass', wholePixels: false, multipass: { adapt: 'cells', tolerance: 0.8, maxPasses: 3, extra: 'preserve-ratio' } });
    const garbage = { grid: { recompute: 'magic', multipass: { adapt: 'free', tolerance: '0.9', maxPasses: null, extra: 'pad' } } } as unknown as EngineOptionsInput;
    expect(normalizeOptions(garbage).grid).toEqual(DEFAULT_GRID_OPTIONS);
    expect(normalizeOptions({ grid: 'multipass' } as unknown as EngineOptionsInput).grid).toEqual(DEFAULT_GRID_OPTIONS);
    expect(normalizeOptions({ grid: { multipass: [] } } as unknown as EngineOptionsInput).grid).toEqual(DEFAULT_GRID_OPTIONS);
    expect(normalizeOptions({ grid: { recompute: 'multipass' } }).grid).toEqual({ recompute: 'multipass', wholePixels: false, multipass: DEFAULT_MULTIPASS_OPTIONS });
  });

  it('clamps the tolerance to 0.5..1 and the passes to an integer in 1..32', () => {
    expect(LIMITS.multipassTolerance).toEqual({ min: 0.5, max: 1 });
    expect(LIMITS.multipassPasses).toEqual({ min: 1, max: 32 });
    const mp = (multipassInput: Partial<MultipassOptions>): MultipassOptions => normalizeOptions({ grid: { multipass: multipassInput } }).grid.multipass;
    expect(mp({ tolerance: 0.1 }).tolerance).toBe(0.5);
    expect(mp({ tolerance: 2 }).tolerance).toBe(1);
    expect(mp({ tolerance: 0.875 }).tolerance).toBe(0.875);
    expect(mp({ tolerance: Number.NaN }).tolerance).toBe(0.95);
    expect(mp({ maxPasses: 0 }).maxPasses).toBe(1);
    expect(mp({ maxPasses: 100 }).maxPasses).toBe(32);
    expect(mp({ maxPasses: 2.6 }).maxPasses).toBe(3);
  });

  it('is idempotent and survives JSON', () => {
    const once = normalizeOptions({ grid: { recompute: 'multipass', multipass: { adapt: 'cells', tolerance: 0.3, maxPasses: 40, extra: 'preserve-ratio' } } });
    expect(normalizeOptions(once)).toEqual(once);
    expect(JSON.parse(JSON.stringify(once))).toEqual(once);
  });
});

describe('uniform grid geometry', () => {
  it('reports the uniform boundaries, with no refinement', () => {
    const r = processPixelArt(CRISP, { pixelSize: 6, maxColors: 6 });
    expect(r.grid.kind).toBe('uniform');
    expect(r.grid.xs).toEqual(Array.from({ length: 13 }, (_, k) => 6 * k));
    expect(r.grid.ys).toEqual(r.grid.xs);
    expect(r.grid).toMatchObject({ cells: null, insertedColumns: [], insertedRows: [], passes: 0, uncleanCells: null });
  });

  it('rounds fractional periods and offsets like the sampler, clamped to the image', () => {
    const r = processPixelArt(makeBuffer(20, 10, [9, 9, 9, 255]), { pixelSize: 2.5, offsetX: 1.25, offsetY: 0.5 });
    expect(r.gridWidth).toBe(7);
    expect(r.grid.xs).toEqual([1, 4, 6, 9, 11, 14, 16, 19]);
    expect(r.grid.ys).toEqual([1, 3, 6, 8]);
  });
});

describe('multi-pass grid: lines', () => {
  it('uniform cells mix colours on source pixels of 5/6/7 px, the refined lines do not', () => {
    for (const source of [CRISP, SOFT]) {
      const uniform = processPixelArt(source, { pixelSize: 6, maxColors: 6 });
      expect(unclean(source, uniform.grid)).toBeGreaterThan(40);

      const r = processPixelArt(source, { pixelSize: 6, ...multipass() });
      expect(r.grid.kind).toBe('lines');
      expect(r.grid.uncleanCells).toBe(0);
      expect(unclean(source, r.grid)).toBe(0);
      expect(r.grid.passes).toBeGreaterThanOrEqual(2); // at least one pass that moves, one that confirms
      expect(r.grid.passes).toBeLessThanOrEqual(DEFAULT_MULTIPASS_OPTIONS.maxPasses);
    }
  });

  it('snaps the lines onto the source pixel boundaries and recovers every logical colour', () => {
    for (const source of [CRISP, SOFT]) {
      const r = processPixelArt(source, { pixelSize: 6, ...multipass() });
      expect(r.gridWidth).toBe(12);
      expect(r.gridHeight).toBe(12);
      expect(r.grid.xs).toEqual(TRUE_XS);
      expect(r.grid.ys).toEqual(TRUE_YS);
      for (let gy = 0; gy < 12; gy++) for (let gx = 0; gx < 12; gx++) expect(near(cellRgb(r, gx, gy), COLORS[LOGICAL[gy][gx]])).toBe(true);
    }
  });

  it('starts from a shifted grid too (offsets, fractional period)', () => {
    const r = processPixelArt(SOFT, { pixelSize: 6.2, offsetX: 1.5, offsetY: 2, ...multipass() });
    expect(unclean(SOFT, r.grid)).toBe(0);
    expect(r.grid.uncleanCells).toBe(0);
  });

  it('a stricter tolerance can only flag more cells', () => {
    const loose = processPixelArt(SOFT, { pixelSize: 6, ...multipass({ tolerance: 0.5, maxPasses: 1 }) });
    const strict = processPixelArt(SOFT, { pixelSize: 6, ...multipass({ tolerance: 1, maxPasses: 1 }) });
    expect(strict.grid.uncleanCells).toBeGreaterThanOrEqual(loose.grid.uncleanCells ?? 0);
  });

  it('splits too-wide columns: 4 px source pixels read with a 6 px period', () => {
    const logical = logicalIndices(12, 12, 3);
    const source = renderVariable(logical, cycled([4], 12), cycled([4], 12));
    const uniform = processPixelArt(source, { pixelSize: 6, maxColors: 6 });
    expect(uniform.gridWidth).toBe(8);
    const r = processPixelArt(source, { pixelSize: 6, ...multipass() });
    expect(r.gridWidth).toBe(12);
    expect(r.gridHeight).toBe(12);
    expect(r.grid.xs).toEqual(boundsOf(cycled([4], 12)));
    expect(r.grid.uncleanCells).toBe(0);
    for (let gy = 0; gy < 12; gy++) for (let gx = 0; gx < 12; gx++) expect(near(cellRgb(r, gx, gy), COLORS[logical[gy][gx]])).toBe(true);
  });
});

describe('multi-pass grid: cells', () => {
  // 8 x 8 logical pixels, 6 x 6 px, but the bottom half is shifted 2 px to the right (first column 8 px, last 4 px):
  // no straight vertical line fits both halves.
  const logical = logicalIndices(8, 8, 5);
  const top = boundsOf(cycled([6], 8));
  const bottom = [0, ...top.slice(1, 8).map(x => x + 2), 48];
  const source = makeBuffer(48, 48);
  for (let gy = 0; gy < 8; gy++) {
    const xs = gy < 4 ? top : bottom;
    for (let gx = 0; gx < 8; gx++) {
      const [r, g, b] = COLORS[logical[gy][gx]];
      for (let y = gy * 6; y < gy * 6 + 6; y++) for (let x = xs[gx]; x < xs[gx + 1]; x++) setPixel(source, x, y, [r, g, b, 255]);
    }
  }
  const soft = addNoise(gaussianBlur(source, 0.5), 5, 3);

  it('fixes the cells the lines cannot, keeping rows x columns', () => {
    for (const image of [source, soft]) {
      const lines = processPixelArt(image, { pixelSize: 6, ...multipass({ adapt: 'lines' }) });
      expect(lines.grid.uncleanCells).toBeGreaterThan(0);
      const cells = processPixelArt(image, { pixelSize: 6, ...multipass({ adapt: 'cells' }) });
      expect(cells.grid.kind).toBe('cells');
      expect([cells.gridWidth, cells.gridHeight]).toEqual([lines.gridWidth, lines.gridHeight]);
      expect(cells.grid.xs).toEqual(lines.grid.xs);
      expect(cells.grid.ys).toEqual(lines.grid.ys);
      expect(cells.grid.cells).toBeInstanceOf(Int32Array);
      expect(cells.grid.cells!.length).toBe(cells.gridWidth * cells.gridHeight * 4);
      expect(cells.grid.uncleanCells).toBe(0);
      expect(unclean(image, cells.grid)).toBe(0);
      for (let gy = 0; gy < 8; gy++) for (let gx = 0; gx < 8; gx++) expect(near(cellRgb(cells, gx, gy), COLORS[logical[gy][gx]])).toBe(true);
    }
  });

  it('renders every cell over its own rectangle in source mode', () => {
    const r = processPixelArt(source, { pixelSize: 6, ...multipass({ adapt: 'cells' }, { output: { mode: 'source', scale: 1 } }) });
    for (let y = 0; y < 48; y++) {
      const xs = y < 24 ? top : bottom;
      for (let x = 0; x < 48; x++) {
        const gx = xs.findIndex((_, k) => x < xs[k + 1]);
        const [R, G, B] = getPixel(r.image, x, y);
        expect(near([R, G, B], COLORS[logical[Math.floor(y / 6)][gx]])).toBe(true);
      }
    }
  });

  it('leaves clean cells on the lattice', () => {
    const r = processPixelArt(CRISP, { pixelSize: 6, ...multipass({ adapt: 'cells' }) });
    const rects = r.grid.cells!;
    for (let gy = 0; gy < r.gridHeight; gy++) {
      for (let gx = 0; gx < r.gridWidth; gx++) {
        const o = (gy * r.gridWidth + gx) * 4;
        expect([rects[o], rects[o + 1], rects[o + 2], rects[o + 3]]).toEqual([r.grid.xs[gx], r.grid.ys[gy], r.grid.xs[gx + 1], r.grid.ys[gy + 1]]);
      }
    }
  });
});

describe('multi-pass grid: mixed-cell criterion', () => {
  const RED: Rgb = [220, 40, 40];
  const BLUE: Rgb = [40, 70, 220];
  const GREEN: Rgb = [40, 170, 60];
  // Two darks 53 apart in redmean: separate main colours, but less than two thirds of the match threshold apart.
  const OUTLINE: Rgb = [26, 22, 45];
  const PUPIL: Rgb = [13, 12, 19];

  /** 4 x 1 cells of 8 x 8 px: `colors[i]` fills cell i; `paint` then changes single pixels. */
  function strip(colors: Rgb[], paint: [number, number, Rgb][] = []): PixelBuffer {
    const out = makeBuffer(8 * colors.length, 8);
    colors.forEach(([r, g, b], i) => {
      for (let y = 0; y < 8; y++) for (let x = 8 * i; x < 8 * i + 8; x++) setPixel(out, x, y, [r, g, b, 255]);
    });
    for (const [x, y, [r, g, b]] of paint) setPixel(out, x, y, [r, g, b, 255]);
    return out;
  }
  const lattice = (cells: number, moved: Record<number, number> = {}): Pick<GridGeometry, 'xs' | 'ys' | 'cells'> => ({
    xs: Array.from({ length: cells + 1 }, (_, k) => moved[k] ?? 8 * k),
    ys: [0, 8],
    cells: null,
  });
  const column = (x: number, color: Rgb): [number, number, Rgb][] => Array.from({ length: 8 }, (_, y) => [x, y, color]);

  it('counts a strip of the neighbouring source pixel, even 1 px wide', () => {
    const source = strip([RED, BLUE, GREEN, RED]);
    expect(unclean(source, lattice(4))).toBe(0);
    // Line 1 one pixel to the right: cell 0 takes a column of blue (8 of 72 px).
    expect(unclean(source, lattice(4, { 1: 9 }))).toBe(1);
    expect(unclean(source, lattice(4, { 1: 9 }), 0.85)).toBe(0);
    // Two lines off by 1 px: two mixed cells.
    expect(unclean(source, lattice(4, { 1: 9, 3: 23 }))).toBe(2);
  });

  it('does not count the blur fringe of a well-placed edge: a ring of another colour than the neighbour', () => {
    // Cell 1 (blue) has a column of green against the red cell 0: not red, so not an overflow from cell 0.
    const fringe = strip([RED, BLUE, GREEN, RED], column(8, GREEN));
    expect(unclean(fringe, lattice(4))).toBe(0);
    // The same column in red is a strip of cell 0's colour: an overflow.
    const overflow = strip([RED, BLUE, GREEN, RED], column(8, RED));
    expect(unclean(overflow, lattice(4))).toBe(1);
    // Inside the cell (not on its ring), a column of green counts.
    expect(unclean(strip([RED, BLUE, GREEN, RED], column(11, GREEN)), lattice(4))).toBe(1);
  });

  it('does not count isolated mislabelled pixels, but counts a blob', () => {
    const isolated = strip(
      [RED, BLUE, GREEN, RED],
      [
        [10, 2, RED],
        [13, 2, RED],
        [10, 5, RED],
        [13, 5, RED],
      ],
    );
    expect(unclean(isolated, lattice(4), 1)).toBe(0);
    const blob = strip(
      [RED, BLUE, GREEN, RED],
      [
        [11, 3, RED],
        [12, 3, RED],
        [11, 4, RED],
        [12, 4, RED],
      ],
    );
    expect(unclean(blob, lattice(4))).toBe(1); // 4 of 64 px is more than 5 %
    expect(unclean(blob, lattice(4), 0.9)).toBe(0);
  });

  it('treats two near-identical colours as one (noise swaps them pixel by pixel)', () => {
    // Dominoes (not isolated pixels) of the other dark: 12 of 64 px.
    const swaps: [number, number, Rgb][] = [];
    for (const y of [1, 3, 5]) swaps.push([9, y, PUPIL], [10, y, PUPIL], [13, y + 1, PUPIL], [14, y + 1, PUPIL]);
    expect(unclean(strip([PUPIL, OUTLINE, GREEN, RED], swaps), lattice(4), 1)).toBe(0);
    // The same pattern in a clearly different colour is mixed.
    const mixed: [number, number, Rgb][] = swaps.map(([x, y]) => [x, y, RED]);
    expect(unclean(strip([PUPIL, OUTLINE, GREEN, RED], mixed), lattice(4))).toBe(1);
  });

  it('keeps the meaning of the tolerance: share of the cell in its main colour', () => {
    // A 2 x 8 blob of green inside the blue cell: 16 of 64 px, 75 % blue.
    const blob: [number, number, Rgb][] = [...column(11, GREEN), ...column(12, GREEN)];
    const source = strip([RED, BLUE, GREEN, RED], blob);
    expect(unclean(source, lattice(4), 0.75)).toBe(0);
    expect(unclean(source, lattice(4), 0.76)).toBe(1);
  });
});

describe('multi-pass grid: lines without edges', () => {
  it('fills a blank margin with the fewest cells no wider than the widest cell of the content, evenly spaced', () => {
    // 10 x 10 logical pixels of 6, 7 and 8 px, behind a transparent margin of 30 px on the left and 50 px on top.
    const logical = logicalIndices(10, 10, 12);
    const widths = cycled([6, 7, 8], 10);
    const content = renderVariable(logical, widths, widths);
    const source = makeBuffer(content.width + 30, content.height + 50);
    for (let y = 0; y < content.height; y++) for (let x = 0; x < content.width; x++) setPixel(source, x + 30, y + 50, getPixel(content, x, y));
    const r = processPixelArt(source, { pixelSize: 7, ...multipass() });
    // ceil(30 / 8) = 4 columns of 7.5 px, ceil(50 / 8) = 7 rows of about 7.1 px.
    expect(r.grid.xs).toEqual([0, 8, 15, 23, ...boundsOf(widths).map(x => x + 30)]);
    expect(r.grid.ys).toEqual([0, 7, 14, 21, 29, 36, 43, ...boundsOf(widths).map(y => y + 50)]);
    expect(r.grid.uncleanCells).toBe(0);
  });

  it('puts a line between two identical rows halfway between its neighbours', () => {
    const logical = logicalIndices(8, 8, 2);
    logical[4] = [...logical[3]];
    const heights = [7, 6, 8, 6, 8, 7, 6, 8];
    const r = processPixelArt(renderVariable(logical, cycled([7], 8), heights), { pixelSize: 7, ...multipass() });
    const ys = boundsOf(heights);
    // Rows 3 and 4 show the same colours: no edge at ys[4] = 27; it lands halfway between ys[3] = 21 and ys[5] = 35.
    expect(r.grid.ys).toEqual([...ys.slice(0, 4), 28, ...ys.slice(5)]);
  });

  it('runs one pass per line placement, plus one that confirms; maxPasses 1 keeps the first', () => {
    const one = processPixelArt(SOFT, { pixelSize: 6, ...multipass({ maxPasses: 1 }) });
    expect(one.grid.passes).toBe(1);
    expect(one.grid.xs).toEqual(TRUE_XS);
    const full = processPixelArt(SOFT, { pixelSize: 6, ...multipass() });
    expect(full.grid.passes).toBe(2);
  });
});

describe('multi-pass grid: extra pixels', () => {
  it('aims at the ratio of the source area the grid covers, within rounding, and only adds', () => {
    // 48 x 48 cells over 332 x 342 px: 48 columns want round(48 * 342 / 332) = 49 rows.
    expect(ratioTarget(48, 48, 332, 342)).toEqual({ cols: 48, rows: 49 });
    expect(ratioTarget(48, 48, 342, 332)).toEqual({ cols: 49, rows: 48 });
    // Already the right ratio (within rounding): nothing to add.
    expect(ratioTarget(48, 48, 384, 384)).toEqual({ cols: 48, rows: 48 });
    expect(ratioTarget(47, 48, 332, 342)).toEqual({ cols: 47, rows: 48 });
    expect(ratioTarget(48, 49, 332, 342)).toEqual({ cols: 48, rows: 49 });
    // Never more lines than source pixels.
    expect(ratioTarget(2, 1, 3, 100)).toEqual({ cols: 2, rows: 67 });
    expect(ratioTarget(1, 50, 4, 10)).toEqual({ cols: 4, rows: 50 });
  });

  // 6 x 7 logical pixels: columns 6, 6, 9, 9, 6, 6 px wide, rows 6 px: 42 x 42. The 6 px uniform grid has 7 x 7 cells,
  // one column too many: refinement merges the two slivers of the first 9 px column.
  const logical = logicalIndices(6, 7, 9);
  const wide = renderVariable(logical, [6, 6, 9, 9, 6, 6], cycled([6], 7));

  it('keep-all keeps the refined columns (the output is narrower than the uniform grid)', () => {
    const uniform = processPixelArt(wide, { pixelSize: 6, maxColors: 6 });
    expect([uniform.gridWidth, uniform.gridHeight]).toEqual([7, 7]);
    const r = processPixelArt(wide, { pixelSize: 6, ...multipass({ extra: 'keep-all' }) });
    expect([r.gridWidth, r.gridHeight]).toEqual([6, 7]);
    expect(r.grid.xs).toEqual([0, 6, 12, 21, 30, 36, 42]);
    expect(r.grid).toMatchObject({ insertedColumns: [], insertedRows: [], uncleanCells: 0 });
    expect(r.image.width).toBe(6);
    for (let gy = 0; gy < 7; gy++) for (let gx = 0; gx < 6; gx++) expect(near(cellRgb(r, gx, gy), COLORS[logical[gy][gx]])).toBe(true);
  });

  it('preserve-ratio duplicates the widest column to get the ratio back', () => {
    const r = processPixelArt(wide, { pixelSize: 6, ...multipass({ extra: 'preserve-ratio' }) });
    expect([r.gridWidth, r.gridHeight]).toEqual([7, 7]);
    expect(r.grid.insertedColumns).toEqual([3]);
    expect(r.grid.insertedRows).toEqual([]);
    // The first 9 px column [12, 21) is split in two parts, both with its colours.
    expect(r.grid.xs).toEqual([0, 6, 12, 17, 21, 30, 36, 42]);
    for (let gy = 0; gy < 7; gy++) {
      expect(cellRgb(r, 3, gy)).toEqual(cellRgb(r, 2, gy));
      for (let gx = 0; gx < 7; gx++) expect(near(cellRgb(r, gx, gy), COLORS[logical[gy][gx < 3 ? gx : gx - 1]])).toBe(true);
    }
    expect(r.grid.uncleanCells).toBe(0);
  });

  it('preserve-ratio adds rows when rows went missing', () => {
    const tall = renderVariable(logicalIndices(7, 6, 9), cycled([6], 7), [6, 6, 9, 9, 6, 6]);
    const keep = processPixelArt(tall, { pixelSize: 6, ...multipass({ extra: 'keep-all' }) });
    expect([keep.gridWidth, keep.gridHeight]).toEqual([7, 6]);
    const r = processPixelArt(tall, { pixelSize: 6, ...multipass({ extra: 'preserve-ratio' }) });
    expect([r.gridWidth, r.gridHeight]).toEqual([7, 7]);
    expect(r.grid.insertedRows).toEqual([3]);
    expect(r.grid.insertedColumns).toEqual([]);
    for (let gx = 0; gx < 7; gx++) expect(cellRgb(r, gx, 3)).toEqual(cellRgb(r, gx, 2));
  });

  it('preserve-ratio matches the ratio within rounding, and adds nothing when nothing changed', () => {
    const split = renderVariable(logicalIndices(12, 9, 4), cycled([4], 12), cycled([6], 9));
    // Columns: 4 px pixels read at 6 px are split back to 12; rows (6 px) stay 9. Uniform: 8 x 9.
    const keep = processPixelArt(split, { pixelSize: 6, ...multipass({ extra: 'keep-all' }) });
    expect([keep.gridWidth, keep.gridHeight]).toEqual([12, 9]);
    const r = processPixelArt(split, { pixelSize: 6, ...multipass({ extra: 'preserve-ratio' }) });
    expect(r.gridWidth / r.gridHeight).toBeCloseTo(8 / 9, 1);
    expect(Math.abs(r.gridHeight - Math.round((12 * 9) / 8))).toBe(0);
    expect(r.grid.insertedRows.length).toBe(r.gridHeight - 9);
    const same = processPixelArt(SOFT, { pixelSize: 6, ...multipass({ extra: 'preserve-ratio' }) });
    expect([same.gridWidth, same.gridHeight]).toEqual([12, 12]);
    expect(same.grid).toMatchObject({ insertedColumns: [], insertedRows: [] });
  });

  it('works with free cells: duplicates split their rectangles', () => {
    const r = processPixelArt(wide, { pixelSize: 6, ...multipass({ adapt: 'cells', extra: 'preserve-ratio' }) });
    expect([r.gridWidth, r.gridHeight]).toEqual([7, 7]);
    const rects = r.grid.cells!;
    for (let gy = 0; gy < 7; gy++) {
      const o = (gy * 7 + 2) * 4;
      expect(rects[o + 2]).toBe(rects[o + 4]); // the original's right edge is the duplicate's left edge
      expect(cellRgb(r, 3, gy)).toEqual(cellRgb(r, 2, gy));
    }
  });
});

describe('multi-pass grid: output and coherence', () => {
  it('renders the cells at their real source rectangles in source mode', () => {
    for (const adapt of ['lines', 'cells'] as const) {
      const r = processPixelArt(SOFT, { pixelSize: 6, ...multipass({ adapt }, { output: { mode: 'source', scale: 1 } }) });
      expect([r.image.width, r.image.height]).toEqual([72, 72]);
      for (let y = 0; y < 72; y++) {
        for (let x = 0; x < 72; x++) {
          const gx = TRUE_XS.findIndex((_, k) => x < TRUE_XS[k + 1]);
          const gy = TRUE_YS.findIndex((_, k) => y < TRUE_YS[k + 1]);
          const [R, G, B, A] = getPixel(r.image, x, y);
          expect(A).toBe(255);
          expect([R, G, B]).toEqual(cellRgb(r, gx, gy));
          expect(near([R, G, B], COLORS[LOGICAL[gy][gx]])).toBe(true);
        }
      }
    }
  });

  it('extends the outer cells to the border and keeps grid / scale modes one block per cell', () => {
    const r = processPixelArt(SOFT, { pixelSize: 6, offsetX: 3, ...multipass({}, { output: { mode: 'source', scale: 1 } }) });
    expect([r.image.width, r.image.height]).toEqual([72, 72]);
    expect(getPixel(r.image, 0, 0)[3]).toBe(255);
    expect(getPixel(r.image, 71, 71)[3]).toBe(255);
    const scaled = processPixelArt(SOFT, { pixelSize: 6, ...multipass({}, { output: { mode: 'scale', scale: 3 } }) });
    expect([scaled.image.width, scaled.image.height]).toEqual([scaled.gridWidth * 3, scaled.gridHeight * 3]);
    const [R, G, B] = getPixel(scaled.image, 3 * 5 + 1, 3 * 7 + 2);
    expect([R, G, B]).toEqual(cellRgb(scaled, 5, 7));
  });

  it('locates the background point on the refined grid', () => {
    // (11, 0) is in column 2 of the refined grid ([11, 18)) but in column 1 of the uniform one ([6, 12)).
    const point = { x: 11, y: 0 };
    const r = processPixelArt(CRISP, { pixelSize: 6, ...multipass({}, { background: { mode: 'point', point, connectedOnly: false, tolerance: 4 } }) });
    expect(r.background.colors.length).toBe(1);
    expect(near(r.background.colors[0], COLORS[LOGICAL[0][2]])).toBe(true);
  });

  it('is deterministic and its geometry is plain data', () => {
    for (const adapt of ['lines', 'cells'] as const) {
      const options = { pixelSize: 6, ...multipass({ adapt, extra: 'preserve-ratio' }) };
      const a = processPixelArt(SOFT, options);
      const b = processPixelArt(SOFT, options);
      expect(b).toEqual(a);
      const json = JSON.parse(JSON.stringify({ ...a.grid, cells: a.grid.cells && Array.from(a.grid.cells) }));
      expect(json.xs).toEqual(a.grid.xs);
      expect(structuredClone(a.grid)).toEqual(a.grid);
    }
  });

  it('does not mutate the source and handles degenerate images', () => {
    const copy = SOFT.data.slice();
    processPixelArt(SOFT, { pixelSize: 6, ...multipass({ adapt: 'cells' }) });
    expect(SOFT.data).toEqual(copy);
    for (const image of [makeBuffer(1, 1), makeBuffer(3, 2, [10, 20, 30, 255]), makeBuffer(40, 40)]) {
      for (const adapt of ['lines', 'cells'] as const) {
        const r = processPixelArt(image, { pixelSize: 8, offsetX: 5, ...multipass({ adapt, extra: 'preserve-ratio' }, { output: { mode: 'source', scale: 1 } }) });
        expect(r.gridWidth).toBeGreaterThanOrEqual(1);
        expect(r.grid.xs.length).toBe(r.gridWidth + 1);
        expect(r.grid.ys.length).toBe(r.gridHeight + 1);
        expect(r.image.width).toBe(image.width);
      }
    }
  });
});

describe('multi-pass grid: performance', () => {
  // Timing-based sanity check only: a generous bound, so slow CI runners do not flake. Interactive use is far below it.
  it('stays interactive on a 512 x 512 source', { timeout: 120_000 }, () => {
    const logical = logicalIndices(85, 85, 1);
    const sizes = [...cycled([5, 6, 7], 84), 8];
    const source = addNoise(gaussianBlur(renderVariable(logical, sizes, sizes), 0.5), 6, 2);
    expect([source.width, source.height]).toEqual([512, 512]);
    const timings: Record<string, number> = {};
    for (const [name, options] of [
      ['lines', { pixelSize: 6, ...multipass({ adapt: 'lines', extra: 'preserve-ratio' }) }],
      ['cells', { pixelSize: 6, ...multipass({ adapt: 'cells', extra: 'preserve-ratio' }) }],
      ['cells, period 1', { pixelSize: 1, ...multipass({ adapt: 'cells' }) }],
      ['lines, period 2', { pixelSize: 2, ...multipass({ adapt: 'lines' }) }],
    ] as const) {
      const t = performance.now();
      const r = processPixelArt(source, options);
      timings[name] = performance.now() - t;
      expect(r.gridWidth).toBeGreaterThan(0);
      if (options.pixelSize === 6) expect(r.grid.uncleanCells).toBe(0);
    }
    for (const ms of Object.values(timings)) expect(ms).toBeLessThan(15_000);
  });
});
