import { describe, expect, it } from 'vitest';
import { sampleCell } from './sampling';
import { makeBuffer, setPixel } from './test-helpers';
import type { SamplingMode } from './types';

const RED: [number, number, number, number] = [200, 0, 0, 255];
const BLUE: [number, number, number, number] = [0, 0, 200, 255];

/** 4x4 cell: 10 red pixels, 6 blue pixels. */
function twoColourCell() {
  const buf = makeBuffer(4, 4, RED);
  for (const [x, y] of [
    [0, 0],
    [1, 0],
    [2, 0],
    [3, 0],
    [0, 1],
    [1, 1],
  ]) {
    setPixel(buf, x, y, BLUE);
  }
  return buf;
}

const sample = (buf: ReturnType<typeof makeBuffer>, mode: SamplingMode, x0 = 0, y0 = 0, size = 4, alphaThreshold = 128) =>
  sampleCell(buf.data, buf.width, buf.height, x0, y0, size, mode, alphaThreshold);

describe('sampleCell', () => {
  describe('mode', () => {
    it('returns the dominant colour, ignoring the minority', () => {
      expect(sample(twoColourCell(), 'mode')).toEqual([200, 0, 0, 255]);
    });

    it('merges near-identical colours in the same 5-bit bucket and averages them', () => {
      const buf = makeBuffer(2, 2, [100, 100, 100, 255]);
      setPixel(buf, 0, 0, [102, 100, 100, 255]);
      setPixel(buf, 1, 0, [101, 100, 100, 255]);
      setPixel(buf, 1, 1, [0, 255, 0, 255]);
      // 3 pixels fall into one bucket (r: 100,102,101 / 100) -> mean r = 100.75 -> 101
      expect(sample(buf, 'mode', 0, 0, 2)).toEqual([101, 100, 100, 255]);
    });
  });

  describe('center', () => {
    it('reads the pixel at the cell centre', () => {
      const buf = makeBuffer(4, 4, RED);
      setPixel(buf, 2, 2, BLUE);
      expect(sample(buf, 'center')).toEqual([0, 0, 200, 255]);
    });

    it('snaps alpha to 0 or 255 against the threshold', () => {
      const buf = makeBuffer(4, 4, [10, 20, 30, 127]);
      expect(sample(buf, 'center', 0, 0, 4, 128)[3]).toBe(0);
      expect(sample(buf, 'center', 0, 0, 4, 127)[3]).toBe(255);
    });
  });

  describe('median', () => {
    it('takes the per-channel median (upper median for even counts)', () => {
      const buf = makeBuffer(2, 2);
      setPixel(buf, 0, 0, [10, 0, 0, 255]);
      setPixel(buf, 1, 0, [20, 0, 0, 255]);
      setPixel(buf, 0, 1, [30, 0, 0, 255]);
      setPixel(buf, 1, 1, [250, 0, 0, 255]);
      expect(sample(buf, 'median', 0, 0, 2)).toEqual([30, 0, 0, 255]);
    });

    it('is robust to a single outlier', () => {
      const buf = makeBuffer(3, 3, [50, 60, 70, 255]);
      setPixel(buf, 1, 1, [255, 255, 255, 255]);
      expect(sample(buf, 'median', 0, 0, 3)).toEqual([50, 60, 70, 255]);
    });
  });

  describe('average', () => {
    it('takes the rounded per-channel mean', () => {
      expect(sample(twoColourCell(), 'average')).toEqual([Math.round((10 * 200) / 16), 0, Math.round((6 * 200) / 16), 255]);
    });
  });

  describe('transparency', () => {
    it.each(['mode', 'median', 'average'] as const)('%s: a mostly transparent cell is transparent', mode => {
      const buf = makeBuffer(4, 4, [0, 0, 0, 0]);
      for (let x = 0; x < 4; x++) for (let y = 0; y < 1; y++) setPixel(buf, x, y, RED); // 4/16 opaque
      expect(sample(buf, mode)).toEqual([0, 0, 0, 0]);
    });

    it.each(['mode', 'median', 'average'] as const)('%s: only opaque pixels contribute when a majority is opaque', mode => {
      const buf = makeBuffer(4, 4, [0, 0, 0, 0]);
      for (let y = 0; y < 3; y++) for (let x = 0; x < 4; x++) setPixel(buf, x, y, RED); // 12/16 opaque
      expect(sample(buf, mode)).toEqual([200, 0, 0, 255]);
    });

    it('treats exactly half-opaque cells as opaque', () => {
      const buf = makeBuffer(2, 2, [0, 0, 0, 0]);
      setPixel(buf, 0, 0, RED);
      setPixel(buf, 1, 0, RED);
      expect(sample(buf, 'average', 0, 0, 2)).toEqual([200, 0, 0, 255]);
    });
  });

  describe('bounds', () => {
    it('returns transparent for cells fully outside the image', () => {
      const buf = makeBuffer(4, 4, RED);
      expect(sample(buf, 'mode', 10, 10)).toEqual([0, 0, 0, 0]);
      expect(sample(buf, 'center', 4, 0)).toEqual([0, 0, 0, 0]);
    });

    it('clips cells that overhang the image edge', () => {
      const buf = makeBuffer(4, 4, RED);
      expect(sample(buf, 'average', 2, 2, 4)).toEqual([200, 0, 0, 255]);
    });
  });
});
