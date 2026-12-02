import { redmeanDistSq } from './color';
import type { Rgb } from './types';

/**
 * Colour distance used by quantisation, nearest-colour mapping and palette matching.
 * Everything that compares colours goes through a `ColorMetric`, so the metric can be swapped
 * (e.g. OKLab) in one place. Only squared distances are compared, never summed across metrics.
 */
export interface ColorMetric {
  readonly name: string;
  distSq(r1: number, g1: number, b1: number, r2: number, g2: number, b2: number): number;
  /**
   * Largest squared distance at which two colours still count as "the same palette entry" across
   * recomputes (edit anchors, previous palette). Expressed in this metric's units.
   */
  readonly matchThresholdSq: number;
}

/** Redmean: about 3 units per level of uniform grey shift, so 96 is ~32 levels on every channel. */
export const REDMEAN_METRIC: ColorMetric = Object.freeze({
  name: 'redmean',
  distSq: redmeanDistSq,
  matchThresholdSq: 96 * 96,
});

export const DEFAULT_METRIC: ColorMetric = REDMEAN_METRIC;

export function rgbDistSq(metric: ColorMetric, a: Rgb, b: Rgb): number {
  return metric.distSq(a[0], a[1], a[2], b[0], b[1], b[2]);
}

/**
 * Index of the centroid nearest to (r, g, b), lowest index on ties; -1 if none is allowed.
 * `allowed(i)` restricts the candidates.
 */
export function nearestIndex(metric: ColorMetric, r: number, g: number, b: number, centroids: readonly Rgb[], allowed?: (i: number) => boolean): number {
  let best = -1;
  let bestD = Infinity;
  for (let j = 0; j < centroids.length; j++) {
    if (allowed && !allowed(j)) continue;
    const c = centroids[j];
    const d = metric.distSq(r, g, b, c[0], c[1], c[2]);
    if (d < bestD) {
      bestD = d;
      best = j;
    }
  }
  return best;
}
