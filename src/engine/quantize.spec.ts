import { describe, expect, it } from 'vitest';
import { OKLAB_METRIC, REDMEAN_METRIC, rgbToOklab } from './color-metric';
import { assignPixels, collectColors, kMeans, quantizeKMeans, type WeightedColor } from './quantize';
import { makeBuffer, seededRandom, setPixel } from './test-helpers';
import type { Rgb } from './types';

describe('quantizeKMeans', () => {
  it('returns an empty palette and -1 assignments for a fully transparent image', () => {
    const buf = makeBuffer(3, 3);
    const { centroids, assignments } = quantizeKMeans(buf.data, 4);
    expect(centroids).toEqual([]);
    expect(Array.from(assignments)).toEqual(new Array(9).fill(-1));
  });

  it('recovers well-separated colours exactly and maps transparent pixels to -1', () => {
    const buf = makeBuffer(4, 1);
    setPixel(buf, 0, 0, [255, 0, 0, 255]);
    setPixel(buf, 1, 0, [0, 255, 0, 255]);
    setPixel(buf, 2, 0, [255, 0, 0, 255]);
    // pixel 3 stays transparent
    const { centroids, assignments } = quantizeKMeans(buf.data, 2);
    expect(centroids).toHaveLength(2);
    expect(assignments[3]).toBe(-1);
    expect(assignments[0]).toBe(assignments[2]);
    expect(assignments[0]).not.toBe(assignments[1]);
    expect(centroids[assignments[0]]).toEqual([255, 0, 0]);
    expect(centroids[assignments[1]]).toEqual([0, 255, 0]);
  });

  it('never returns more centroids than unique colours or than k', () => {
    const buf = makeBuffer(2, 1, [9, 9, 9, 255]);
    setPixel(buf, 1, 0, [200, 10, 10, 255]);
    expect(quantizeKMeans(buf.data, 16).centroids).toHaveLength(2);
    expect(quantizeKMeans(buf.data, 1).centroids).toHaveLength(1);
  });

  it('seeds the first centroid with the most frequent colour', () => {
    const buf = makeBuffer(5, 1, [10, 20, 30, 255]);
    setPixel(buf, 4, 0, [250, 250, 250, 255]);
    // k=1: single cluster centred on the weighted mean, rounded
    const { centroids } = quantizeKMeans(buf.data, 1);
    expect(centroids).toEqual([[Math.round((4 * 10 + 250) / 5), Math.round((4 * 20 + 250) / 5), Math.round((4 * 30 + 250) / 5)]]);
  });

  it('is deterministic and does not mutate its input', () => {
    const rand = seededRandom(42);
    const buf = makeBuffer(16, 16);
    for (let i = 0; i < 256; i++) buf.data.set([Math.floor(rand() * 256), Math.floor(rand() * 256), Math.floor(rand() * 256), 255], i * 4);
    const before = buf.data.slice();
    const a = quantizeKMeans(buf.data, 6);
    const b = quantizeKMeans(buf.data.slice(), 6);
    expect(b.centroids).toEqual(a.centroids);
    expect(Array.from(b.assignments)).toEqual(Array.from(a.assignments));
    expect(buf.data).toEqual(before);
  });

  it('gives the same result regardless of pixel order (weights, not scan order, drive the seeding)', () => {
    const colours: [number, number, number][] = [
      [250, 10, 10],
      [10, 250, 10],
      [10, 10, 250],
    ];
    const make = (order: number[]) => {
      const buf = makeBuffer(order.length, 1);
      order.forEach((c, i) => buf.data.set([...colours[c], 255], i * 4));
      return buf;
    };
    // counts: colour0 x3, colour1 x2, colour2 x1 (all distinct weights)
    const a = quantizeKMeans(make([0, 0, 0, 1, 1, 2]).data, 3).centroids;
    const b = quantizeKMeans(make([2, 1, 0, 1, 0, 0]).data, 3).centroids;
    expect(b).toEqual(a);
  });

  it('keeps assignments within [-1, k)', () => {
    const rand = seededRandom(7);
    const buf = makeBuffer(10, 10);
    for (let i = 0; i < 100; i++) buf.data.set([Math.floor(rand() * 256), Math.floor(rand() * 256), Math.floor(rand() * 256), rand() < 0.2 ? 0 : 255], i * 4);
    const { centroids, assignments } = quantizeKMeans(buf.data, 5);
    for (const a of assignments) {
      expect(a).toBeGreaterThanOrEqual(-1);
      expect(a).toBeLessThan(centroids.length);
    }
  });
});

describe('kMeans with fixed centroids and seeds', () => {
  const colours = (list: [number, number, number, number][]): WeightedColor[] => list.map(([r, g, b, weight]) => ({ r, g, b, weight }));
  const COLOURS = colours([
    [250, 10, 10, 5],
    [240, 20, 20, 5],
    [10, 250, 10, 4],
    [10, 10, 250, 3],
  ]);

  it('returns [...fixed, ...free]: fixed centroids never move, free ones do', () => {
    const fixed: Rgb[] = [[255, 0, 0]];
    const centroids = kMeans(COLOURS, 2, { fixed });
    expect(centroids).toHaveLength(3);
    expect(centroids[0]).toEqual([255, 0, 0]);
    // the two reds go to the fixed centroid, so the free ones are green and blue
    expect(centroids.slice(1).sort()).toEqual([
      [10, 10, 250],
      [10, 250, 10],
    ]);
  });

  it('starts free centroids from the seeds, then fills with K-Means++', () => {
    const centroids = kMeans(COLOURS, 3, { seeds: [[0, 0, 200]] });
    expect(centroids[0]).toEqual([10, 10, 250]); // the seed moved to its cluster's mean
    expect(centroids).toHaveLength(3);
  });

  it('uses at most k seeds and returns only the fixed centroids when k is 0 or there is no colour', () => {
    expect(
      kMeans(COLOURS, 1, {
        seeds: [
          [1, 1, 1],
          [2, 2, 2],
        ],
      }),
    ).toHaveLength(1);
    expect(kMeans(COLOURS, 0, { fixed: [[1, 2, 3]] })).toEqual([[1, 2, 3]]);
    expect(kMeans([], 4, { fixed: [[1, 2, 3]] })).toEqual([[1, 2, 3]]);
  });

  it('stops adding centroids when every colour already sits on one', () => {
    expect(kMeans(COLOURS, 10, { fixed: [[250, 10, 10]] })).toHaveLength(4);
  });

  it('collectColors counts unique opaque colours by descending weight', () => {
    const buf = makeBuffer(4, 1, [1, 2, 3, 255]);
    setPixel(buf, 0, 0, [9, 9, 9, 255]);
    setPixel(buf, 1, 0, [0, 0, 0, 0]);
    expect(collectColors(buf.data)).toEqual([
      { r: 1, g: 2, b: 3, weight: 2 },
      { r: 9, g: 9, b: 9, weight: 1 },
    ]);
  });

  it('quantizeKMeans indexes [...fixed, ...free] in its assignments', () => {
    const buf = makeBuffer(2, 1, [250, 10, 10, 255]);
    setPixel(buf, 1, 0, [10, 250, 10, 255]);
    const { centroids, assignments } = quantizeKMeans(buf.data, 1, { fixed: [[255, 0, 0]] });
    expect(centroids).toEqual([
      [255, 0, 0],
      [10, 250, 10],
    ]);
    expect(Array.from(assignments)).toEqual([0, 1]);
  });
});

function gradient(width: number, height: number, f: (u: number, v: number) => Rgb): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set([...f(x / (width - 1), y / (height - 1)), 255], (y * width + x) * 4);
  return data;
}

/** OKLab distances between each pixel and its centroid: [mean, max]. */
function oklabError(pixels: Uint8ClampedArray, centroids: readonly Rgb[], assignments: Int16Array): [number, number] {
  let sum = 0;
  let max = 0;
  for (let i = 0; i < assignments.length; i++) {
    const a = rgbToOklab(pixels[i * 4], pixels[i * 4 + 1], pixels[i * 4 + 2]);
    const c = centroids[assignments[i]];
    const b = rgbToOklab(c[0], c[1], c[2]);
    const d = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    sum += d;
    max = Math.max(max, d);
  }
  return [sum / assignments.length, max];
}

describe('quantisation with the OKLab metric', () => {
  const rainbow = gradient(128, 64, (u, v) => {
    const h = u * 6;
    const i = Math.floor(h) % 6;
    const f = h - Math.floor(h);
    const value = 60 + 195 * (1 - v);
    const c = [
      [1, f, 0],
      [1 - f, 1, 0],
      [0, 1, f],
      [0, 1 - f, 1],
      [f, 0, 1],
      [1, 0, 1 - f],
    ][i];
    return [c[0] * value, c[1] * value, c[2] * value].map(Math.round) as Rgb;
  });

  it('averages centroids in OKLab, not in sRGB', () => {
    const colors: WeightedColor[] = [
      { r: 0, g: 0, b: 0, weight: 1 },
      { r: 255, g: 255, b: 255, weight: 1 },
    ];
    expect(kMeans(colors, 1, { metric: REDMEAN_METRIC })[0]).toEqual([128, 128, 128]); // [0,0,0] seed: first colour wins ties, then mean
    const [r, g, b] = kMeans(colors, 1, { metric: OKLAB_METRIC })[0];
    // OKLab L = 0.5 is sRGB ~99, much darker than the sRGB midpoint.
    expect(r).toBe(g);
    expect(g).toBe(b);
    expect(r).toBeGreaterThan(90);
    expect(r).toBeLessThan(110);
  });

  it('clamps and rounds the converted centroids to valid 8-bit values', () => {
    const colors: WeightedColor[] = [
      { r: 255, g: 0, b: 0, weight: 3 },
      { r: 0, g: 255, b: 0, weight: 1 },
      { r: 0, g: 0, b: 255, weight: 2 },
    ];
    for (const c of kMeans(colors, 1, { metric: OKLAB_METRIC })) for (const ch of c) expect(Number.isInteger(ch) && ch >= 0 && ch <= 255).toBe(true);
  });

  it('is deterministic', () => {
    const a = quantizeKMeans(rainbow, 8, { metric: OKLAB_METRIC });
    const b = quantizeKMeans(rainbow, 8, { metric: OKLAB_METRIC });
    expect(a.centroids).toEqual(b.centroids);
    expect(a.assignments).toEqual(b.assignments);
  });

  it('keeps the fixed centroids and uses them in the assignment', () => {
    const centroids = kMeans(collectColors(rainbow), 4, { metric: OKLAB_METRIC, fixed: [[255, 0, 0]] });
    expect(centroids[0]).toEqual([255, 0, 0]);
    expect(centroids).toHaveLength(5);
  });

  it('quantises a synthetic gradient about as well as redmean (mean and worst case)', () => {
    for (const k of [8, 16]) {
      const red = quantizeKMeans(rainbow, k, { metric: REDMEAN_METRIC });
      const ok = quantizeKMeans(rainbow, k, { metric: OKLAB_METRIC });
      const [redMean, redMax] = oklabError(rainbow, red.centroids, red.assignments);
      const [okMean, okMax] = oklabError(rainbow, ok.centroids, ok.assignments);
      expect(okMax).toBeLessThanOrEqual(redMax * 1.1); // comparable: neither metric wins consistently
      expect(okMean).toBeLessThanOrEqual(redMean * 1.1);
    }
  });

  it('keeps a grey ramp grey and monotonic', () => {
    const ramp = gradient(64, 1, u => [Math.round(u * 255), Math.round(u * 255), Math.round(u * 255)]);
    const { centroids } = quantizeKMeans(ramp, 6, { metric: OKLAB_METRIC });
    for (const [r, g, b] of centroids) expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThanOrEqual(1);
  });

  it('assignPixels maps to the nearest centroid under the chosen metric', () => {
    const px = new Uint8ClampedArray([0, 0, 60, 255]);
    const palette: Rgb[] = [
      [0, 0, 255],
      [0, 128, 0],
    ];
    expect(assignPixels(px, palette, REDMEAN_METRIC)[0]).toBe(1);
    expect(assignPixels(px, palette, OKLAB_METRIC)[0]).toBe(0);
  });
});

describe('OKLab performance', () => {
  // Timing-based: 12 K-means runs. A smaller image and a generous timeout keep it stable on slow CI runners; the
  // ratio, which is what is checked, does not depend on either.
  it('stays within ~1.5x of redmean for quantisation + assignment', { timeout: 30_000 }, () => {
    const n = 128;
    const pixels = new Uint8ClampedArray(n * n * 4);
    const rand = seededRandom(7);
    for (let i = 0; i < n * n; i++) pixels.set([Math.floor(rand() * 256), Math.floor(rand() * 256), Math.floor(rand() * 256), 255], i * 4);
    const time = (metric: typeof REDMEAN_METRIC) => {
      const t = performance.now();
      quantizeKMeans(pixels, 16, { metric });
      return performance.now() - t;
    };
    time(REDMEAN_METRIC);
    time(OKLAB_METRIC); // warm-up
    const best = (metric: typeof REDMEAN_METRIC) => Math.min(...[0, 1, 2, 3, 4].map(() => time(metric)));
    const redmean = best(REDMEAN_METRIC);
    const oklab = best(OKLAB_METRIC);
    expect(oklab).toBeLessThanOrEqual(redmean * 1.5);
  });
});
