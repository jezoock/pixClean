import { describe, expect, it } from 'vitest';
import { redmeanDistSq } from './color';
import { DEFAULT_METRIC, REDMEAN_METRIC, nearestIndex, rgbDistSq, type ColorMetric } from './color-metric';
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
