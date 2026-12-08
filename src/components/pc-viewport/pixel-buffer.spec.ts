import { describe, expect, it } from 'vitest';
import { processPixelArt } from '../../engine';
import { gridImageOf } from './pixel-buffer';

const source = (() => {
  const width = 8;
  const height = 8;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(x < 4 ? [200, 0, 0, 255] : [0, 0, 200, 255], (y * width + x) * 4);
  return { width, height, data };
})();

describe('gridImageOf', () => {
  it('is the image itself in grid mode', () => {
    const result = processPixelArt(source, { pixelSize: 2, maxColors: 2 });
    expect(gridImageOf(result)).toBe(result.image);
  });

  it('gives one pixel per cell whatever the output size', () => {
    const grid = processPixelArt(source, { pixelSize: 2, maxColors: 2 });
    for (const output of [{ mode: 'scale', scale: 3 }, { mode: 'source' }] as const) {
      const result = processPixelArt(source, { pixelSize: 2, maxColors: 2, output });
      expect(result.image.width).not.toBe(result.gridWidth);
      const image = gridImageOf(result);
      expect([image.width, image.height]).toEqual([4, 4]);
      expect(Array.from(image.data)).toEqual(Array.from(grid.image.data));
    }
  });
});
