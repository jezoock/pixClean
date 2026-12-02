import { describe, expect, it } from 'vitest';
import { redmeanDistSq } from './color';
import { DEFAULT_METRIC, OKLAB_METRIC, REDMEAN_METRIC, getMetric, nearestIndex, oklabToRgb, rgbDistSq, rgbToOklab, type ColorMetric } from './color-metric';
import type { Rgb } from './types';

describe('colour metric', () => {
  it('defaults to redmean', () => {
    expect(DEFAULT_METRIC).toBe(REDMEAN_METRIC);
    expect(REDMEAN_METRIC.distSq(1, 2, 3, 40, 50, 60)).toBe(redmeanDistSq(1, 2, 3, 40, 50, 60));
    expect(rgbDistSq(REDMEAN_METRIC, [1, 2, 3], [40, 50, 60])).toBe(redmeanDistSq(1, 2, 3, 40, 50, 60));
    expect(Object.isFrozen(REDMEAN_METRIC)).toBe(true);
  });

  it('nearestIndex picks the nearest centroid, the lowest index on ties, and honours the filter', () => {
    const centroids: Rgb[] = [
      [0, 0, 0],
      [100, 100, 100],
      [100, 100, 100],
    ];
    expect(nearestIndex(REDMEAN_METRIC, 90, 90, 90, centroids)).toBe(1);
    expect(nearestIndex(REDMEAN_METRIC, 90, 90, 90, centroids, i => i !== 1)).toBe(2);
    expect(nearestIndex(REDMEAN_METRIC, 90, 90, 90, centroids, () => false)).toBe(-1);
    expect(nearestIndex(REDMEAN_METRIC, 90, 90, 90, [])).toBe(-1);
  });

  it('is swappable: any metric with the same shape works', () => {
    const euclid: ColorMetric = { name: 'euclid', distSq: (r1, g1, b1, r2, g2, b2) => (r1 - r2) ** 2 + (g1 - g2) ** 2 + (b1 - b2) ** 2, matchThresholdSq: 1 };
    // Pure green vs pure blue at the same Euclidean distance: redmean weighs green more, Euclid does not.
    const centroids: Rgb[] = [
      [0, 40, 0],
      [0, 0, 40],
    ];
    expect(nearestIndex(euclid, 0, 0, 0, centroids)).toBe(0);
    expect(nearestIndex(REDMEAN_METRIC, 0, 0, 0, centroids)).toBe(1);
  });
});

describe('OKLab conversion', () => {
  const lab = (r: number, g: number, b: number) => Array.from(rgbToOklab(r, g, b));
  const close = (actual: number[], expected: number[]) => expected.forEach((e, i) => expect(actual[i]).toBeCloseTo(e, 3));

  it('matches the reference values of white, black and the sRGB primaries', () => {
    close(lab(255, 255, 255), [1, 0, 0]);
    close(lab(0, 0, 0), [0, 0, 0]);
    close(lab(255, 0, 0), [0.628, 0.2249, 0.1258]);
    close(lab(0, 255, 0), [0.8664, -0.2339, 0.1795]);
    close(lab(0, 0, 255), [0.452, -0.0325, -0.3115]);
  });

  it('keeps greys achromatic', () => {
    for (const v of [1, 64, 128, 200, 254]) {
      const [, a, b] = lab(v, v, v);
      expect(Math.abs(a)).toBeLessThan(1e-4);
      expect(Math.abs(b)).toBeLessThan(1e-4);
    }
  });

  it('round-trips every grey and a sample of colours back to the same 8-bit value', () => {
    for (let v = 0; v < 256; v++) expect(oklabToRgb(...(lab(v, v, v) as [number, number, number]))).toEqual([v, v, v]);
    for (let r = 0; r < 256; r += 17)
      for (let g = 0; g < 256; g += 17) for (let b = 0; b < 256; b += 17) expect(oklabToRgb(...(lab(r, g, b) as [number, number, number]))).toEqual([r, g, b]);
  });

  it('clamps out-of-gamut colours when converting back', () => {
    expect(oklabToRgb(1.2, 0.3, 0.3).every(c => c >= 0 && c <= 255)).toBe(true);
    expect(oklabToRgb(-0.5, 0, 0)).toEqual([0, 0, 0]);
    expect(oklabToRgb(2, 0, 0)).toEqual([255, 255, 255]);
  });
});

describe('OKLab metric', () => {
  const samples: Rgb[] = [];
  for (const r of [0, 90, 255]) for (const g of [0, 130, 255]) for (const b of [0, 60, 200, 255]) samples.push([r, g, b]);

  it('is a metric on sampled colours: zero on identity, symmetric, triangle inequality', () => {
    const d = (a: Rgb, b: Rgb) => Math.sqrt(rgbDistSq(OKLAB_METRIC, a, b));
    for (const a of samples) {
      expect(rgbDistSq(OKLAB_METRIC, a, a)).toBe(0);
      for (const b of samples) {
        expect(d(a, b)).toBeCloseTo(d(b, a), 12);
        if (a !== b) expect(d(a, b)).toBeGreaterThan(0);
        for (const c of samples.filter((_, i) => i % 5 === 0)) expect(d(a, c)).toBeLessThanOrEqual(d(a, b) + d(b, c) + 1e-12);
      }
    }
  });

  it('is the Euclidean distance between the OKLab coordinates; black to white is 1', () => {
    expect(OKLAB_METRIC.distSq(0, 0, 0, 255, 255, 255)).toBeCloseTo(1, 6);
    const [a, b] = [rgbToOklab(10, 200, 30), rgbToOklab(250, 20, 90)];
    expect(OKLAB_METRIC.distSq(10, 200, 30, 250, 20, 90)).toBeCloseTo((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2, 12);
  });

  it('is deterministic whatever the state of its conversion cache', () => {
    const first = samples.map(a => samples.map(b => rgbDistSq(OKLAB_METRIC, a, b)));
    for (let i = 0; i < 20000; i++) OKLAB_METRIC.distSq(i % 256, (i * 7) % 256, (i * 13) % 256, 1, 2, 3); // thrash the cache
    expect(samples.map(a => samples.map(b => rgbDistSq(OKLAB_METRIC, a, b)))).toEqual(first);
  });

  it('is frozen, named, and selectable by name', () => {
    expect(Object.isFrozen(OKLAB_METRIC)).toBe(true);
    expect(OKLAB_METRIC.name).toBe('oklab');
    expect(getMetric('oklab')).toBe(OKLAB_METRIC);
    expect(getMetric('redmean')).toBe(REDMEAN_METRIC);
  });

  it('judges dark navy closer to blue than to green, unlike redmean', () => {
    const palette: Rgb[] = [
      [0, 0, 255],
      [0, 128, 0],
      [128, 128, 128],
    ];
    expect(nearestIndex(REDMEAN_METRIC, 0, 0, 60, palette)).toBe(1);
    expect(nearestIndex(OKLAB_METRIC, 0, 0, 60, palette)).toBe(0);
  });
});
