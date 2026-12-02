import { describe, expect, it } from 'vitest';
import { autoDetectGrid } from './grid-detect';
import type { GridDetection, PixelBuffer } from './types';
import { addNoise, demoSprite, diagonalGradient, fromRows, gaussianBlur, makeBuffer, randomLogical, renderGrid, seededRandom, setPixel, upscale } from './test-helpers';

const PALETTE = { R: [200, 30, 30], G: [30, 180, 60], B: [40, 60, 220], Y: [240, 220, 40] } as Record<string, [number, number, number]>;
const LOGICAL = fromRows(['RRGGBB..', 'RGGBBY..', 'GGBBYYRR', 'GBBYYRRG', '..YYRRGG', '..RRGGBB', 'RRGGBBYY', 'RGBYRGBY'], PALETTE);

/** Random logical art (`cells` x `cells`) with ~30 % transparent cells when `holes`. */
function art(cells: number, seed: number, holes = false): PixelBuffer {
  const logical = randomLogical(cells, cells, 8, seed);
  if (holes) {
    const rand = seededRandom(seed + 1000);
    for (let y = 0; y < cells; y++) for (let x = 0; x < cells; x++) if (rand() < 0.3) setPixel(logical, x, y, [0, 0, 0, 0]);
  }
  return logical;
}

interface GridCase {
  name: string;
  image: () => PixelBuffer;
  scaleX: number;
  scaleY?: number;
  offsetX: number;
  offsetY: number;
}

/** Square grid of `cells` cells at `scale`, origin (ox, oy), plus a few pixels of margin. */
function grid(cells: number, scale: number, ox: number, oy: number, seed: number, extra: Partial<Parameters<typeof renderGrid>[1]> & { holes?: boolean } = {}): PixelBuffer {
  return renderGrid(art(cells, seed, extra.holes), {
    scaleX: scale,
    scaleY: scale,
    offsetX: ox,
    offsetY: oy,
    width: Math.ceil(ox + cells * scale + 5),
    height: Math.ceil(oy + cells * scale + 3),
    ...extra,
  });
}

/** Circular distance between two phases of period `t`. */
function phaseDistance(a: number, b: number, t: number): number {
  const d = (((a - b) % t) + t) % t;
  return Math.min(d, t - d);
}

const INTEGER_CASES: GridCase[] = [
  { name: 'the demo sprite (8 px, offset 3/2, gradients, mixels, 0.6 px blur)', image: demoSprite, scaleX: 8, offsetX: 3, offsetY: 2 },
  { name: 'the small 8x8 sprite with 2-cell runs (8 px, offset 3/2)', image: () => upscale(LOGICAL, 8, 3, 2, 5), scaleX: 8, offsetX: 3, offsetY: 2 },
  { name: '2 px, offset 1/0', image: () => grid(48, 2, 1, 0, 1), scaleX: 2, offsetX: 1, offsetY: 0 },
  { name: '3 px, offset 2/1', image: () => grid(40, 3, 2, 1, 2), scaleX: 3, offsetX: 2, offsetY: 1 },
  { name: '4 px, offset 0/3', image: () => grid(40, 4, 0, 3, 3), scaleX: 4, offsetX: 0, offsetY: 3 },
  { name: '5 px, offset 4/2, transparent cells', image: () => grid(36, 5, 4, 2, 4, { holes: true }), scaleX: 5, offsetX: 4, offsetY: 2 },
  { name: '6 px, offset 5/5', image: () => grid(32, 6, 5, 5, 5), scaleX: 6, offsetX: 5, offsetY: 5 },
  { name: '8 px, offset 7/1, transparent cells', image: () => grid(30, 8, 7, 1, 6, { holes: true }), scaleX: 8, offsetX: 7, offsetY: 1 },
  { name: '12 px, offset 11/6', image: () => grid(24, 12, 11, 6, 7), scaleX: 12, offsetX: 11, offsetY: 6 },
  { name: '16 px, offset 9/15', image: () => grid(18, 16, 9, 15, 8), scaleX: 16, offsetX: 9, offsetY: 15 },
  { name: '24 px, offset 13/2', image: () => grid(14, 24, 13, 2, 9), scaleX: 24, offsetX: 13, offsetY: 2 },
  { name: '32 px, offset 20/31', image: () => grid(12, 32, 20, 31, 10), scaleX: 32, offsetX: 20, offsetY: 31 },
  { name: '40 px, offset 3/17', image: () => grid(10, 40, 3, 17, 11), scaleX: 40, offsetX: 3, offsetY: 17 },
  // Robustness: blur, noise, gradient background behind transparent cells.
  { name: '8 px blurred (1 px)', image: () => gaussianBlur(grid(30, 8, 5, 1, 12), 1), scaleX: 8, offsetX: 5, offsetY: 1 },
  { name: '4 px blurred (0.7 px)', image: () => gaussianBlur(grid(40, 4, 1, 2, 13), 0.7), scaleX: 4, offsetX: 1, offsetY: 2 },
  { name: '8 px with strong noise (+/-40)', image: () => addNoise(grid(30, 8, 2, 6, 14), 40, 1), scaleX: 8, offsetX: 2, offsetY: 6 },
  { name: '6 px blurred and noisy (JPEG-ish)', image: () => addNoise(gaussianBlur(grid(36, 6, 4, 3, 15), 0.8), 20, 2), scaleX: 6, offsetX: 4, offsetY: 3 },
  {
    name: '10 px, gradient background behind transparent cells, blurred',
    image: () => gaussianBlur(grid(24, 10, 6, 8, 16, { holes: true, background: diagonalGradient(250, 250, [24, 26, 40], [34, 27, 54]) }), 0.6),
    scaleX: 10,
    offsetX: 6,
    offsetY: 8,
  },
  {
    name: '8 px sprite in a wide transparent border',
    image: () => renderGrid(art(16, 17, true), { scaleX: 8, scaleY: 8, offsetX: 77, offsetY: 61, width: 300, height: 260 }),
    scaleX: 8,
    offsetX: 77 % 8,
    offsetY: 61 % 8,
  },
  // Independent X / Y periods.
  {
    name: '6 x 9 px (X != Y)',
    image: () => renderGrid(art(30, 18), { scaleX: 6, scaleY: 9, offsetX: 2, offsetY: 4, width: 190, height: 280 }),
    scaleX: 6,
    scaleY: 9,
    offsetX: 2,
    offsetY: 4,
  },
  {
    name: '8 x 16 px (X != Y, integer ratio)',
    image: () => renderGrid(art(24, 19), { scaleX: 8, scaleY: 16, offsetX: 3, offsetY: 11, width: 200, height: 400 }),
    scaleX: 8,
    scaleY: 16,
    offsetX: 3,
    offsetY: 11,
  },
];

const FRACTIONAL_CASES: GridCase[] = [
  { name: '2.5 px', image: () => grid(48, 2.5, 1.7, 0.4, 20), scaleX: 2.5, offsetX: 1.7, offsetY: 0.4 },
  { name: '3.33 px', image: () => grid(40, 3.33, 0.5, 2.1, 21), scaleX: 3.33, offsetX: 0.5, offsetY: 2.1 },
  { name: '5.5 px', image: () => grid(40, 5.5, 3.2, 4.9, 22), scaleX: 5.5, offsetX: 3.2, offsetY: 4.9 },
  { name: '7.5 px (resized screenshot)', image: () => grid(32, 7.5, 6.1, 0.8, 23), scaleX: 7.5, offsetX: 6.1, offsetY: 0.8 },
  { name: '7.5 px blurred (0.5 px)', image: () => gaussianBlur(grid(32, 7.5, 2.4, 5.5, 24), 0.5), scaleX: 7.5, offsetX: 2.4, offsetY: 5.5 },
  { name: '9.6 px', image: () => grid(32, 9.6, 4.4, 8.3, 25), scaleX: 9.6, offsetX: 4.4, offsetY: 8.3 },
  { name: '12.25 px with noise', image: () => addNoise(grid(24, 12.25, 10.5, 3, 26), 15, 3), scaleX: 12.25, offsetX: 10.5, offsetY: 3 },
  {
    name: '4.5 x 6.25 px (X != Y)',
    image: () => renderGrid(art(36, 27), { scaleX: 4.5, scaleY: 6.25, offsetX: 1, offsetY: 2.5, width: 170, height: 230 }),
    scaleX: 4.5,
    scaleY: 6.25,
    offsetX: 1,
    offsetY: 2.5,
  },
];

function expectGrid(r: GridDetection, c: GridCase, periodTolerance: number, offsetTolerance: number): void {
  const sx = c.scaleX;
  const sy = c.scaleY ?? c.scaleX;
  expect(Math.abs(r.pixelSizeX - sx)).toBeLessThanOrEqual(periodTolerance);
  expect(Math.abs(r.pixelSizeY - sy)).toBeLessThanOrEqual(periodTolerance);
  expect(phaseDistance(r.offsetX, c.offsetX, sx)).toBeLessThanOrEqual(offsetTolerance);
  expect(phaseDistance(r.offsetY, c.offsetY, sy)).toBeLessThanOrEqual(offsetTolerance);
  expect(r.confidence).toBeGreaterThanOrEqual(0.5);
  if (sx === sy) expect(r.pixelSize).toBe(r.pixelSizeX);
}

describe('autoDetectGrid', () => {
  describe('integer scales: exact period and offset', () => {
    it.each(INTEGER_CASES)('$name', c => {
      const r = autoDetectGrid(c.image());
      expectGrid(r, c, 0, 0);
      expect(Number.isInteger(r.offsetX) && Number.isInteger(r.offsetY)).toBe(true);
    });
  });

  describe('non-integer scales: period within 1 %, offset within 1/2 px', () => {
    it.each(FRACTIONAL_CASES)('$name', c => expectGrid(autoDetectGrid(c.image()), c, c.scaleX * 0.01, 0.5));
  });

  it('gives the demo sprite 8 px at offset (3, 2), as GridParams', () => {
    const r = autoDetectGrid(demoSprite());
    expect({ pixelSize: r.pixelSize, offsetX: r.offsetX, offsetY: r.offsetY }).toEqual({ pixelSize: 8, offsetX: 3, offsetY: 2 });
  });

  describe('images that are not pixel art: low confidence', () => {
    it.each([
      { name: 'random colour noise (1 px "cells")', image: () => randomLogical(256, 256, 64, 9) },
      { name: 'grey with strong noise', image: () => addNoise(makeBuffer(200, 200, [128, 128, 128, 255]), 60, 4) },
      { name: 'blurred noise (photo-like texture)', image: () => gaussianBlur(randomLogical(160, 160, 64, 10), 1.5) },
    ])('$name', ({ image }) => {
      expect(autoDetectGrid(image()).confidence).toBeLessThan(0.3);
    });

    it.each([
      { name: 'a flat image', image: () => makeBuffer(64, 64, [10, 10, 10, 255]) },
      { name: 'a fully transparent image', image: () => makeBuffer(64, 64) },
      {
        name: 'a smooth gradient',
        image: () => {
          const g = diagonalGradient(256, 256, [0, 0, 0], [255, 200, 100]);
          const b = makeBuffer(256, 256);
          for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) setPixel(b, x, y, g(x, y));
          return b;
        },
      },
      { name: 'an image too small to analyse', image: () => makeBuffer(5, 5, [200, 0, 0, 255]) },
    ])('neutral grid for $name', ({ image }) => {
      expect(autoDetectGrid(image())).toEqual({ pixelSize: 1, offsetX: 0, offsetY: 0, pixelSizeX: 1, pixelSizeY: 1, confidence: 0 });
    });
  });

  it('honours maxPixelSize / minPixelSize', () => {
    const img = grid(12, 32, 0, 0, 30);
    expect(autoDetectGrid(img).pixelSize).toBe(32);
    expect(autoDetectGrid(img, { maxPixelSize: 20 }).pixelSize).toBeLessThanOrEqual(20);
    expect(autoDetectGrid(grid(40, 4, 1, 1, 31), { minPixelSize: 6 }).pixelSize).toBeGreaterThanOrEqual(6);
  });

  it('is deterministic, does not mutate the source and returns plain JSON', () => {
    const src = demoSprite();
    const before = src.data.slice();
    const r = autoDetectGrid(src);
    expect(autoDetectGrid(src)).toEqual(r);
    expect(src.data).toEqual(before);
    expect(JSON.parse(JSON.stringify(r))).toEqual(r);
  });

  it('analyses a 512x512 image quickly', () => {
    const img = addNoise(grid(64, 8, 0, 0, 40), 10, 5);
    autoDetectGrid(img); // warm-up (JIT)
    const start = performance.now();
    const r = autoDetectGrid(img);
    // ~10 ms on a laptop; the bound is loose so that slow CI runners do not flake.
    expect(performance.now() - start).toBeLessThan(250);
    expect(r.pixelSize).toBe(8);
  });
});
