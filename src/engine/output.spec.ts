import { describe, expect, it } from 'vitest';
import { DEFAULT_OPTIONS, DEFAULT_OUTPUT_OPTIONS, LIMITS, normalizeOptions } from './options';
import { planOutput } from './render';
import { processPixelArt } from './pipeline';
import { fromRows, getPixel, makeBuffer, randomLogical, setPixel, upscale } from './test-helpers';
import type { EngineOptionsInput, PixelBuffer, ProcessResult, Rgb } from './types';

type Rgba = [number, number, number, number];

const PALETTE: Record<string, Rgb> = { R: [200, 30, 30], G: [30, 180, 60], B: [40, 60, 220], Y: [240, 220, 40] };
const ROWS = ['RRGGBB..', 'RGGBBY..', 'GGBBYYRR', 'GBBYYRRG', '..YYRRGG', '..RRGGBB', 'RRGGBBYY', 'RGBYRGBY'];
const LOGICAL = fromRows(ROWS, PALETTE);

/** The 8x8 sprite upscaled by 8 at offset (3, 2), with a 5 px margin on the right and bottom: 72 x 71. */
const SOURCE = upscale(LOGICAL, 8, 3, 2, 5);
const SOURCE_OPTIONS = { pixelSize: 8, offsetX: 3, offsetY: 2, maxColors: 4 };

/** The RGBA value a cell renders to in the result (transparent cells are 0,0,0,0). */
function cellRgba(r: ProcessResult, gx: number, gy: number): Rgba {
  const idx = r.indices[gy * r.gridWidth + gx];
  if (idx < 0) return [0, 0, 0, 0];
  const [R, G, B] = r.palette[idx].rgb;
  return [R, G, B, 255];
}

function expectImageSize(r: ProcessResult, width: number, height: number): void {
  expect(r.image.width).toBe(width);
  expect(r.image.height).toBe(height);
  expect(r.image.data.length).toBe(width * height * 4);
  expect(r.output.width).toBe(width);
  expect(r.output.height).toBe(height);
}

describe('output options normalisation', () => {
  it('defaults to grid mode with scale 1', () => {
    expect(DEFAULT_OUTPUT_OPTIONS).toEqual({ mode: 'grid', scale: 1 });
    expect(DEFAULT_OPTIONS.output).toEqual({ mode: 'grid', scale: 1 });
    expect(normalizeOptions().output).toEqual({ mode: 'grid', scale: 1 });
  });

  it('accepts the three modes and falls back to grid for anything else', () => {
    expect(normalizeOptions({ output: { mode: 'source' } }).output.mode).toBe('source');
    expect(normalizeOptions({ output: { mode: 'scale', scale: 4 } }).output).toEqual({ mode: 'scale', scale: 4 });
    expect(normalizeOptions({ output: { mode: 'original' as never } }).output.mode).toBe('grid');
    expect(normalizeOptions({ output: 'scale' as never }).output).toEqual({ mode: 'grid', scale: 1 });
  });

  it('clamps and rounds the scale to an integer in 1..64', () => {
    expect(LIMITS.outputScale).toEqual({ min: 1, max: 64 });
    expect(normalizeOptions({ output: { scale: 0 } }).output.scale).toBe(1);
    expect(normalizeOptions({ output: { scale: 100 } }).output.scale).toBe(64);
    expect(normalizeOptions({ output: { scale: 2.4 } }).output.scale).toBe(2);
    expect(normalizeOptions({ output: { scale: 2.5 } }).output.scale).toBe(3);
    expect(normalizeOptions({ output: { scale: Number.NaN } }).output.scale).toBe(1);
    expect(normalizeOptions({ output: { scale: '8' as never } }).output.scale).toBe(1);
  });

  it('is idempotent and survives JSON', () => {
    const once = normalizeOptions({ output: { mode: 'scale', scale: 300 } });
    expect(once.output).toEqual({ mode: 'scale', scale: 64 });
    expect(normalizeOptions(once)).toEqual(once);
    expect(JSON.parse(JSON.stringify(once))).toEqual(once);
    expect(normalizeOptions(JSON.parse(JSON.stringify(once)))).toEqual(once);
  });
});

describe('v3 -> v4 migration (output group)', () => {
  const v3: EngineOptionsInput = {
    version: 3,
    pixelSize: 6,
    offsetX: 2,
    maxColors: 9,
    samplingMode: 'median',
    background: { mode: 'auto', tolerance: 10, connectedOnly: false },
    palette: { source: 'host', hostColors: [[1, 2, 3]], limitHostColors: true },
  };

  it('adds the default grid output and keeps every other field', () => {
    const o = normalizeOptions(v3);
    expect(o.version).toBe(7);
    expect(o.output).toEqual({ mode: 'grid', scale: 1 });
    expect(o.pixelSize).toBe(6);
    expect(o.offsetX).toBe(2);
    expect(o.maxColors).toBe(9);
    expect(o.samplingMode).toBe('median');
    expect(o.background).toEqual({ mode: 'auto', colors: [], point: null, tolerance: 10, connectedOnly: false });
    expect(o.palette.source).toBe('host');
    expect(o.palette.hostColors).toEqual([{ id: 'host-0', rgb: [1, 2, 3] }]);
  });

  it('renders a v3 document exactly as before: one pixel per cell', () => {
    const fromV3 = processPixelArt(SOURCE, v3 as EngineOptionsInput);
    const explicit = processPixelArt(SOURCE, { ...v3, output: { mode: 'grid', scale: 1 } });
    expect(fromV3).toEqual(explicit);
    expectImageSize(fromV3, fromV3.gridWidth, fromV3.gridHeight);
  });

  it('is applied to v1 and v2 documents too (no output group, grid rendering)', () => {
    expect(normalizeOptions({ version: 1, maxColors: 8 }).output).toEqual({ mode: 'grid', scale: 1 });
    expect(normalizeOptions({ version: 2, maxColors: 4 }).output).toEqual({ mode: 'grid', scale: 1 });
  });

  it('is idempotent on a migrated document and survives JSON', () => {
    const o = normalizeOptions(v3);
    expect(normalizeOptions(o)).toEqual(o);
    expect(normalizeOptions(JSON.parse(JSON.stringify(o)))).toEqual(o);
  });
});

describe('planOutput', () => {
  const grid = { width: 8, height: 8 };
  const align = { pixelSize: 8, offsetX: 3, offsetY: 2 };

  it('grid: the grid size, scale 1, no offset', () => {
    expect(planOutput({ mode: 'grid', scale: 9 }, grid, { width: 72, height: 71 }, align)).toEqual({
      mode: 'grid',
      width: 8,
      height: 8,
      scale: 1,
      offsetX: 0,
      offsetY: 0,
    });
  });

  it('source: the source size, the grid pixel size and offsets', () => {
    expect(planOutput({ mode: 'source', scale: 1 }, grid, { width: 72, height: 71 }, align)).toEqual({
      mode: 'source',
      width: 72,
      height: 71,
      scale: 8,
      offsetX: 3,
      offsetY: 2,
    });
  });

  it('scale: grid size times the scale', () => {
    expect(planOutput({ mode: 'scale', scale: 5 }, grid, { width: 72, height: 71 }, align)).toEqual({
      mode: 'scale',
      width: 40,
      height: 40,
      scale: 5,
      offsetX: 0,
      offsetY: 0,
    });
  });

  it('scale: lowers the scale so that no side exceeds LIMITS.outputSide', () => {
    const big = planOutput({ mode: 'scale', scale: 64 }, { width: 400, height: 300 }, { width: 400, height: 300 }, align);
    expect(big.scale).toBe(Math.floor(LIMITS.outputSide / 400));
    expect(big.width).toBe(400 * big.scale);
    expect(big.width).toBeLessThanOrEqual(LIMITS.outputSide);
    const huge = planOutput({ mode: 'scale', scale: 64 }, { width: 20000, height: 2 }, { width: 20000, height: 2 }, align);
    expect(huge.scale).toBe(1);
    expect(huge.width).toBe(20000);
  });
});

describe('grid and scale output', () => {
  const grid = processPixelArt(SOURCE, SOURCE_OPTIONS);

  it('grid (default): one pixel per cell, the same as before the output option', () => {
    expect(grid.output).toEqual({ mode: 'grid', width: 8, height: 8, scale: 1, offsetX: 0, offsetY: 0 });
    expectImageSize(grid, 8, 8);
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) expect(getPixel(grid.image, x, y)).toEqual(cellRgba(grid, x, y));
    }
    expect(getPixel(grid.image, 6, 0)[3]).toBe(0); // '.' cell stays transparent
  });

  it('scale: each cell is a scale x scale block, indices and palette unchanged', () => {
    const scaled = processPixelArt(SOURCE, { ...SOURCE_OPTIONS, output: { mode: 'scale', scale: 3 } });
    expect(scaled.output).toEqual({ mode: 'scale', width: 24, height: 24, scale: 3, offsetX: 0, offsetY: 0 });
    expectImageSize(scaled, 24, 24);
    expect(scaled.indices).toEqual(grid.indices);
    expect(scaled.palette).toEqual(grid.palette);
    expect(scaled.gridWidth).toBe(8);
    for (let y = 0; y < 24; y++) {
      for (let x = 0; x < 24; x++) {
        expect(getPixel(scaled.image, x, y), `pixel ${x},${y}`).toEqual(getPixel(grid.image, Math.floor(x / 3), Math.floor(y / 3)));
      }
    }
  });

  it('scale 1 is the grid output', () => {
    const one = processPixelArt(SOURCE, { ...SOURCE_OPTIONS, output: { mode: 'scale', scale: 1 } });
    expect(one.image.data).toEqual(grid.image.data);
  });

  it('scale: at the maximum of 64 the image is 64 times the grid', () => {
    const r = processPixelArt(SOURCE, { ...SOURCE_OPTIONS, output: { mode: 'scale', scale: 64 } });
    expectImageSize(r, 512, 512);
    expect(getPixel(r.image, 511, 511)).toEqual(getPixel(grid.image, 7, 7));
  });

  it('scale: the image is not affected by the grid mode of the same options', () => {
    const a = processPixelArt(SOURCE, { ...SOURCE_OPTIONS, output: { mode: 'scale', scale: 2 } });
    const b = processPixelArt(SOURCE, { ...SOURCE_OPTIONS, output: { mode: 'scale', scale: 2 } });
    expect(a).toEqual(b);
  });
});

describe('source output', () => {
  it('has the source size; cells are blocks on the grid, the edge cells extend to the border', () => {
    const r = processPixelArt(SOURCE, { ...SOURCE_OPTIONS, output: { mode: 'source' } });
    expect(r.output).toEqual({ mode: 'source', width: 72, height: 71, scale: 8, offsetX: 3, offsetY: 2 });
    expectImageSize(r, 72, 71);
    expect(r.gridWidth).toBe(8);
    expect(r.gridHeight).toBe(8);

    // Every rendered pixel shows the colour of the cell it falls in. Columns 0..2 (before the grid offset)
    // belong to the first cell and the margin after the last cell belongs to it too.
    for (let y = 0; y < 71; y++) {
      const gy = Math.min(7, Math.max(0, Math.floor((y - 2) / 8)));
      for (let x = 0; x < 72; x++) {
        const gx = Math.min(7, Math.max(0, Math.floor((x - 3) / 8)));
        expect(getPixel(r.image, x, y), `pixel ${x},${y}`).toEqual(cellRgba(r, gx, gy));
      }
    }
  });

  it('keeps a transparent (background) cell transparent across its whole block', () => {
    const r = processPixelArt(SOURCE, { ...SOURCE_OPTIONS, output: { mode: 'source' } });
    // The transparent cell of the sprite: row 0, column 6 ('.').
    for (let y = 2; y < 10; y++) {
      for (let x = 3 + 6 * 8; x < 3 + 7 * 8; x++) expect(getPixel(r.image, x, y)[3]).toBe(0);
    }
  });

  it('partial edge cells: a fractional pixel size and offset are filled, with the rounding the sampler uses', () => {
    const PX = 7.5;
    const OX = 2.25;
    const OY = 0.5;
    const W = 61;
    const H = 52;
    const cols = Math.floor((W - OX) / PX); // 7
    const rows = Math.floor((H - OY) / PX); // 6
    const logical = randomLogical(cols, rows, 4, 11);
    setPixel(logical, 2, 1, [0, 0, 0, 0]);
    setPixel(logical, 5, 4, [0, 0, 0, 0]);
    // Cell edges as `sampleCell` rounds them: cell k covers [edge(k), edge(k + 1)).
    const edgeX = (k: number): number => Math.round(OX + k * PX);
    const edgeY = (k: number): number => Math.round(OY + k * PX);
    const MAGENTA: Rgba = [255, 0, 255, 255];

    const source = makeBuffer(W, H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const inCell = x >= edgeX(0) && x < edgeX(cols) && y >= edgeY(0) && y < edgeY(rows);
        if (!inCell) {
          setPixel(source, x, y, MAGENTA); // outside the grid: must not reach the output
          continue;
        }
        let gx = 0;
        let gy = 0;
        for (let k = 1; k < cols; k++) if (x >= edgeX(k)) gx = k;
        for (let k = 1; k < rows; k++) if (y >= edgeY(k)) gy = k;
        const c = logical.data.slice((gy * cols + gx) * 4, (gy * cols + gx) * 4 + 4);
        setPixel(source, x, y, [c[0], c[1], c[2], c[3]]);
      }
    }

    const r = processPixelArt(source, { pixelSize: PX, offsetX: OX, offsetY: OY, maxColors: 16, output: { mode: 'source' } });
    expect(r.gridWidth).toBe(cols);
    expect(r.gridHeight).toBe(rows);
    expect(r.output).toEqual({ mode: 'source', width: W, height: H, scale: PX, offsetX: OX, offsetY: OY });
    expectImageSize(r, W, H);

    // Mapping reported in `output` (exact rule, see OutputInfo): boundaries round(offset + k * scale).
    const cellX = (x: number): number => {
      let gx = 0;
      for (let k = 1; k < cols; k++) if (x >= Math.round(r.output.offsetX + k * r.output.scale)) gx = k;
      return gx;
    };
    const cellY = (y: number): number => {
      let gy = 0;
      for (let k = 1; k < rows; k++) if (y >= Math.round(r.output.offsetY + k * r.output.scale)) gy = k;
      return gy;
    };
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const got = getPixel(r.image, x, y);
        expect(got, `pixel ${x},${y}`).not.toEqual(MAGENTA);
        expect(got, `pixel ${x},${y}`).toEqual(cellRgba(r, cellX(x), cellY(y)));
      }
    }
    // Sampled cells are the fixture's colours: the transparent cells stay transparent.
    expect(getPixel(r.image, edgeX(2) + 1, edgeY(1) + 1)[3]).toBe(0);
    expect(getPixel(r.image, edgeX(5) + 1, edgeY(4) + 1)[3]).toBe(0);
  });

  it('the rendered image of a source output keeps the source size even when the grid is smaller', () => {
    const r = processPixelArt(makeBuffer(10, 10, [9, 9, 9, 255]), { pixelSize: 4, output: { mode: 'source' } });
    expect(r.gridWidth).toBe(2);
    expectImageSize(r, 10, 10);
    expect(getPixel(r.image, 9, 9)).toEqual([9, 9, 9, 255]);
  });
});

describe('ProcessResult with output', () => {
  it('is structured-cloneable and identical across calls in every mode', () => {
    for (const output of [
      { mode: 'grid' as const, scale: 1 },
      { mode: 'scale' as const, scale: 2 },
      { mode: 'source' as const, scale: 1 },
    ]) {
      const a = processPixelArt(SOURCE, { ...SOURCE_OPTIONS, output });
      expect(structuredClone(a)).toEqual(a);
      expect(processPixelArt(SOURCE, { ...SOURCE_OPTIONS, output })).toEqual(a);
    }
  });

  it('does not change the palette or the indices when only the output changes', () => {
    const base = processPixelArt(SOURCE, SOURCE_OPTIONS);
    const src = processPixelArt(SOURCE, { ...SOURCE_OPTIONS, output: { mode: 'source' } });
    expect(src.indices).toEqual(base.indices);
    expect(src.palette).toEqual(base.palette);
  });

  it('the image type is a plain PixelBuffer', () => {
    const r = processPixelArt(SOURCE, { ...SOURCE_OPTIONS, output: { mode: 'scale', scale: 2 } });
    const image: PixelBuffer = r.image;
    expect(image.data).toBeInstanceOf(Uint8ClampedArray);
  });
});
