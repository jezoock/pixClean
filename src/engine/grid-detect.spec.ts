import { describe, expect, it } from 'vitest';
import { autoDetectGrid } from './grid-detect';
import { fromRows, makeBuffer, upscale } from './test-helpers';

const PALETTE = { R: [200, 30, 30], G: [30, 180, 60], B: [40, 60, 220], Y: [240, 220, 40] } as Record<string, [number, number, number]>;
const LOGICAL = fromRows(['RRGGBB..', 'RGGBBY..', 'GGBBYYRR', 'GBBYYRRG', '..YYRRGG', '..RRGGBB', 'RRGGBBYY', 'RGBYRGBY'], PALETTE);

describe('autoDetectGrid', () => {
  it('returns a neutral grid for images too small to analyse', () => {
    expect(autoDetectGrid(makeBuffer(5, 5))).toEqual({ pixelSize: 1, offsetX: 0, offsetY: 0 });
  });

  it('returns a neutral-ish, in-range result for a flat image', () => {
    const r = autoDetectGrid(makeBuffer(64, 64, [10, 10, 10, 255]));
    expect(r.pixelSize).toBeGreaterThanOrEqual(2);
    expect(r.pixelSize).toBeLessThanOrEqual(16);
  });

  it('is deterministic and does not mutate the source', () => {
    const src = upscale(LOGICAL, 8, 3, 2, 5);
    const before = src.data.slice();
    expect(autoDetectGrid(src)).toEqual(autoDetectGrid(src));
    expect(src.data).toEqual(before);
  });

  it('recovers the phase offset of a clean synthetic grid (current behaviour)', () => {
    const r = autoDetectGrid(upscale(LOGICAL, 8, 3, 2, 5));
    expect(r.offsetX).toBe(3);
    expect(r.offsetY).toBe(2);
  });

  // KNOWN BUG, to be fixed in E-2 (grid detection): the autocorrelation picks the 16 px harmonic
  // instead of the fundamental 8 px period. `it.fails` turns green->red the day E-2 fixes it, so
  // this marker cannot be forgotten: switch it to a plain `it` then.
  it.fails('E-2: detects the fundamental 8 px period on a clean synthetic grid', () => {
    expect(autoDetectGrid(upscale(LOGICAL, 8, 3, 2, 5)).pixelSize).toBe(8);
  });

  // KNOWN BUG, to be fixed in E-2: on the canvas demo sprite (`src/demo/sample-sprite.ts`: 8 px
  // cells, offset 3/2, gradients + blur + mixels) detection returns 32 px instead of 8 px. The
  // sprite is drawn with a 2D canvas, which is unavailable in Node, so this needs a pure
  // generator or a committed pixel fixture from E-2 before it can run here.
  it.todo('E-2: detects 8 px (offset 3, 2) on the demo sprite instead of 32 px');
});
